package io.github.sooeeren.caretview

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  // The page decides what Back closes; the WebView's own history has nothing to go back to.
  override val handleBackNavigation: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    // Brought back after Android ended the app: the intent is the one it first started with, and
    // that document returns with the session. A new request arrives in onNewIntent.
    if (savedInstanceState != null) intent?.putExtra(HANDLED, true)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Keep the page clear of the system bars, camera cutouts and the keyboard: it shrinks
    // instead of hiding a field being typed in. The bars take the theme's colour (CaretViewPlugin.bars).
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { v, insets ->
      val b = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      v.setPadding(b.left, b.top, b.right, b.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("!!(window.__caretviewBack && window.__caretviewBack())") { handled ->
          // Nothing left to close: go to the background, so open documents are still there on return.
          if (handled != "true") moveTaskToBack(true)
        }
      }
    })
  }
}
