package io.github.sooeeren.caretview

// CaretView's Android side, called only from src-tauri/src/android.rs. Android names documents
// by content:// links, so this opens its pickers with lasting access, reports what a link allows
// and hands Rust a file descriptor for the actual reading and writing. It also takes "Open with"
// and Share, prints, shares, and colours the system bars.

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/** Marks an intent whose documents were already taken. */
internal const val HANDLED = "io.github.sooeeren.caretview.handled"
private const val READ = Intent.FLAG_GRANT_READ_URI_PERMISSION
private const val WRITE = Intent.FLAG_GRANT_WRITE_URI_PERMISSION

@TauriPlugin
class CaretViewPlugin(private val activity: Activity) : Plugin(activity) {
  private var web: WebView? = null
  private val pending = mutableListOf<Uri>()

  override fun load(webView: WebView) {
    super.load(webView)
    web = webView
    remember(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    if (remember(intent)) activity.runOnUiThread {
      web?.evaluateJavascript("window.dispatchEvent(new Event('caretview-open'))", null)
    }
  }

  /** Queue the documents another app handed over. Each intent counts once: Android gives a
   *  recreated activity, and one reopened from the recent apps, its first intent again. */
  @Suppress("DEPRECATION")
  private fun remember(intent: Intent?): Boolean {
    if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
    if (intent.getBooleanExtra(HANDLED, false)) return false
    val uris = when (intent.action) {
      Intent.ACTION_VIEW, Intent.ACTION_EDIT -> listOfNotNull(intent.data)
      Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
      Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: listOf()
      else -> listOf()
    }.filter { it.scheme == "content" } // a file:// link could point at the app's own data
    if (uris.isEmpty()) return false
    synchronized(pending) { pending.addAll(uris) }
    intent.putExtra(HANDLED, true)
    return true
  }

  /** File work off the UI thread; errors go back to the caller as the message. */
  private fun bg(invoke: Invoke, work: () -> Unit) {
    Thread {
      try {
        work()
      } catch (e: SecurityException) {
        invoke.reject("CaretView no longer has access to this file. Open it again from its folder.")
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }.start()
  }

  private fun ui(invoke: Invoke, work: () -> Unit) {
    activity.runOnUiThread {
      try {
        work()
      } catch (e: ActivityNotFoundException) {
        invoke.reject("No app on this device can do that.")
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  // ---- documents ----------------------------------------------------------------------------

  private fun <T> Cursor.value(column: String, get: Cursor.(Int) -> T): T? {
    val i = getColumnIndex(column)
    return if (i >= 0 && !isNull(i)) get(i) else null
  }

  private fun describe(uri: Uri): JSObject {
    val r = JSObject()
    var name: String? = null
    var modified: Long? = null
    var flags: Int? = null
    var exists = false
    try {
      activity.contentResolver.query(uri, null, null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          exists = true
          name = c.value(OpenableColumns.DISPLAY_NAME) { getString(it) }
          modified = c.value(DocumentsContract.Document.COLUMN_LAST_MODIFIED) { getLong(it) }
          flags = c.value(DocumentsContract.Document.COLUMN_FLAGS) { getInt(it) }
        }
      }
    } catch (e: Exception) {
      // Some providers can't be asked, only read; the file may still open.
    }
    val kept = activity.contentResolver.persistedUriPermissions.find { it.uri == uri }
    val granted = kept?.isWritePermission == true ||
      activity.checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(), WRITE) == PackageManager.PERMISSION_GRANTED
    // Granted isn't enough: a provider can still say the document itself is read-only.
    val supports = flags?.let { it and DocumentsContract.Document.FLAG_SUPPORTS_WRITE != 0 } ?: true
    r.put("uri", uri.toString())
    r.put("name", name ?: uri.lastPathSegment?.substringAfterLast('/') ?: "Document.pdf")
    r.put("exists", exists)
    modified?.let { r.put("modified", it) }
    r.put("writable", granted && supports)
    r.put("lasting", kept != null)
    return r
  }

  /** Keep access after a restart, where the provider allows it. */
  private fun keep(uri: Uri) {
    // Asking for both fails as a whole when only reading was granted, so then ask for reading.
    for (flags in intArrayOf(READ or WRITE, READ)) {
      try {
        activity.contentResolver.takePersistableUriPermission(uri, flags)
        return
      } catch (e: Exception) {
      }
    }
  }

  private fun answer(invoke: Invoke, uris: List<Uri>) = bg(invoke) {
    uris.forEach { keep(it) }
    val r = JSObject()
    r.put("files", JSArray(uris.map { describe(it) }))
    invoke.resolve(r)
  }

  /** Where the picker starts. Left alone it starts in "Recent", whose files Android lends for
   *  reading only, so Save couldn't write them. In a folder they can be written. */
  private fun startFolder(): Uri {
    val storage = "com.android.externalstorage.documents"
    return activity.contentResolver.persistedUriPermissions
      .filter { it.uri.authority == storage }
      .maxByOrNull { it.persistedTime }?.uri
      ?: DocumentsContract.buildDocumentUri(storage, "primary:Download")
  }

  @Command
  fun pickDocuments(invoke: Invoke) {
    val args = invoke.getArgs()
    val type = args.getString("mime")
    val multiple = args.optBoolean("multiple")
    ui(invoke) {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        this.type = type
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        if (type == "application/pdf") putExtra(DocumentsContract.EXTRA_INITIAL_URI, startFolder())
        addFlags(READ or WRITE or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
      }
      startActivityForResult(invoke, intent, "picked")
    }
  }

  @Command
  fun createDocument(invoke: Invoke) {
    val args = invoke.getArgs()
    val name = args.getString("name")
    val type = args.getString("mime")
    ui(invoke) {
      val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        this.type = type
        putExtra(Intent.EXTRA_TITLE, name)
        putExtra(DocumentsContract.EXTRA_INITIAL_URI, startFolder())
        addFlags(READ or WRITE or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
      }
      startActivityForResult(invoke, intent, "picked")
    }
  }

  @ActivityCallback
  fun picked(invoke: Invoke, result: ActivityResult) {
    val data = if (result.resultCode == Activity.RESULT_OK) result.data else null
    val clip = data?.clipData
    val uris = if (clip != null) (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } else listOfNotNull(data?.data)
    answer(invoke, uris)
  }

  /** The documents other apps asked CaretView to open, handed out once. */
  @Command
  fun takeOpenRequests(invoke: Invoke) {
    val uris = synchronized(pending) { pending.toList().also { pending.clear() } }
    answer(invoke, uris)
  }

  @Command
  fun describe(invoke: Invoke) {
    val uri = Uri.parse(invoke.getArgs().getString("uri"))
    bg(invoke) { invoke.resolve(describe(uri)) }
  }

  /** A file descriptor that Rust owns from here on and closes. */
  @Command
  fun openFd(invoke: Invoke) {
    val args = invoke.getArgs()
    val uri = Uri.parse(args.getString("uri"))
    val write = args.optBoolean("write")
    bg(invoke) {
      val cr = activity.contentResolver
      val pfd = if (!write) cr.openFileDescriptor(uri, "r")
      // "rwt" isn't known to every provider; Rust truncates after writing either way.
      else try {
        cr.openFileDescriptor(uri, "rwt")
      } catch (e: SecurityException) {
        throw e
      } catch (e: Exception) {
        cr.openFileDescriptor(uri, "wt")
      }
      val r = JSObject()
      r.put("fd", (pfd ?: throw Exception("The file could not be opened.")).detachFd())
      invoke.resolve(r)
    }
  }

  // ---- printing and sharing --------------------------------------------------------------------

  /** Android's print dialog for a PDF file in the cache folder. */
  @Command
  fun print(invoke: Invoke) {
    val args = invoke.getArgs()
    val file = File(args.getString("path"))
    val name = args.getString("name")
    ui(invoke) {
      val pm = activity.getSystemService(Activity.PRINT_SERVICE) as PrintManager
      pm.print(name, object : PrintDocumentAdapter() {
        override fun onLayout(old: PrintAttributes?, new: PrintAttributes?, cancel: CancellationSignal?, cb: LayoutResultCallback, extras: Bundle?) {
          if (cancel?.isCanceled == true) return cb.onLayoutCancelled()
          val info = PrintDocumentInfo.Builder(name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build()
          cb.onLayoutFinished(info, old != new)
        }

        override fun onWrite(pages: Array<out PageRange>?, out: ParcelFileDescriptor, cancel: CancellationSignal?, cb: WriteResultCallback) {
          Thread {
            try {
              FileInputStream(file).use { i -> FileOutputStream(out.fileDescriptor).use { o -> i.copyTo(o) } }
              cb.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
            } catch (e: Exception) {
              cb.onWriteFailed(e.message)
            }
          }.start()
        }

        override fun onFinish() {
          file.delete()
        }
      }, null)
      invoke.resolve()
    }
  }

  @Command
  fun share(invoke: Invoke) {
    val file = File(invoke.getArgs().getString("path"))
    ui(invoke) {
      val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/pdf"
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(null, uri) // carries the read grant through the chooser
        addFlags(READ)
      }
      val chooser = Intent.createChooser(send, null)
      // CaretView opens shared PDFs too, but not to itself.
      chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(activity.componentName))
      activity.startActivity(chooser)
      invoke.resolve()
    }
  }

  // ---- look -----------------------------------------------------------------------------------

  @Command
  fun bars(invoke: Invoke) {
    val args = invoke.getArgs()
    val color = Color.parseColor(args.getString("color"))
    val dark = args.optBoolean("dark")
    ui(invoke) {
      val win = activity.window
      // The padding around the page, which is what lies under the bars (MainActivity).
      activity.findViewById<android.view.View>(android.R.id.content).setBackgroundColor(color)
      WindowInsetsControllerCompat(win, win.decorView).apply {
        isAppearanceLightStatusBars = !dark
        isAppearanceLightNavigationBars = !dark
      }
      invoke.resolve()
    }
  }
}
