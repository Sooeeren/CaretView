use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, UNIX_EPOCH};

#[cfg(target_os = "android")]
mod android;
#[cfg(desktop)]
mod appicon;
mod fonts;

use serde::Serialize;
#[cfg(desktop)]
use tauri::Emitter;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

/// Reads a file the user picked and returns its raw bytes.
/// `Response` skips JSON encoding, so large PDFs arrive as an ArrayBuffer quickly.
#[tauri::command]
async fn read_file(path: String) -> Result<Response, String> {
    #[cfg(target_os = "android")]
    if android::is_uri(&path) {
        return android::read_uri(&path).await.map(Response::new);
    }
    check_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || std::fs::read(&path))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
        .map_err(|e| e.to_string())
}

/// Raw request body plus a percent-encoded header value (headers are ASCII-only).
fn body_and_header(request: &Request<'_>, header: &str) -> Result<(Vec<u8>, String), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let value = request
        .headers()
        .get(header)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing {header} header"))?;
    Ok((bytes.clone(), percent_decode(value)))
}

/// Distinguishes temp files of concurrent writes within one process.
static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Windows reports a rename onto a file that antivirus, the search indexer or another
/// reader has open as access denied (5) or a sharing/lock violation (32, 33). These
/// usually clear within milliseconds, so they are worth a few retries.
fn is_transient_rename_error(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::PermissionDenied
        || matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// Writes all bytes or nothing: a uniquely named temporary file next to the target, flushed
/// to disk, then a rename, so a crash or full disk can never leave a half-written PDF
/// behind. The name is unique so two saves (or two app windows) can't trample each other.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(
        ".{}-{}.tmp",
        std::process::id(),
        TMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let tmp = PathBuf::from(tmp);

    let result = (|| {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        // Without this a power cut after the rename could leave an empty file in place of
        // the user's document.
        file.sync_all()?;
        drop(file);
        let mut attempt = 0;
        loop {
            match std::fs::rename(&tmp, path) {
                Err(e) if attempt < 5 && is_transient_rename_error(&e) => {
                    attempt += 1;
                    std::thread::sleep(Duration::from_millis(30 * attempt));
                }
                other => break other,
            }
        }
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// File types the app saves: PDFs, plus the Markdown and Anki text exports.
const WRITABLE_EXTENSIONS: [&str; 3] = ["pdf", "md", "txt"];

/// The frontend only passes paths from native dialogs or drag and drop, but the commands are
/// reachable from any script in the page, so the Rust side refuses what no dialog yields:
/// Windows device namespaces (`\\.\` and `\\?\`), which reach raw devices and skip path
/// normalisation.
fn check_path(path: &str) -> Result<(), String> {
    let p = path.replace('/', "\\");
    if p.starts_with(r"\\.\") || p.starts_with(r"\\?\") {
        return Err("That kind of path isn't supported.".into());
    }
    if path.is_empty() || path.contains('\0') {
        return Err("That isn't a valid file path.".into());
    }
    Ok(())
}

/// Saving is limited to the file types the app produces, so a stray call can't overwrite
/// an executable or a document of some other kind.
fn check_writable(path: &str) -> Result<(), String> {
    check_path(path)?;
    let ext_ok = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| {
            WRITABLE_EXTENSIONS
                .iter()
                .any(|w| e.eq_ignore_ascii_case(w))
        });
    if ext_ok {
        Ok(())
    } else {
        Err("CaretView only saves .pdf, .md and .txt files.".into())
    }
}

/// Saves a PDF to a path the user picked (or the file's own path, for Save).
#[tauri::command]
async fn write_file(request: Request<'_>) -> Result<(), String> {
    let (bytes, path) = body_and_header(&request, "x-path")?;
    check_writable(&path)?;
    tauri::async_runtime::spawn_blocking(move || write_atomic(Path::new(&path), &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Couldn't save the file: {e}"))
}

// ---- autosave recovery -------------------------------------------------------------------
// While a document has unsaved changes, the app writes a copy here every 30 seconds.
// Files are named by a key the frontend derives from the document's path.

fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("recovery");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn recovery_path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid recovery key".into());
    }
    Ok(recovery_dir(app)?.join(format!("{key}.pdf")))
}

/// Lies beside a recovery copy while the document is being overwritten from it (Android, where
/// that can't be done in one step). Still there at the next start: the document is incomplete.
fn writing_marker(copy: &Path) -> PathBuf {
    copy.with_extension("writing")
}

fn modified_ms(path: &PathBuf) -> Option<u64> {
    let t = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

#[tauri::command]
async fn recovery_write(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let (bytes, key) = body_and_header(&request, "x-key")?;
    let path = recovery_path(&app, &key)?;
    tauri::async_runtime::spawn_blocking(move || write_atomic(&path, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct RecoveryInfo {
    saved_ms: u64,
    /// When the original file last changed, if it still exists.
    original_ms: Option<u64>,
}

/// Is there a recovery copy for this document that is newer than the file itself?
#[tauri::command]
async fn recovery_info(
    app: AppHandle,
    key: String,
    original: Option<String>,
) -> Result<Option<RecoveryInfo>, String> {
    let path = recovery_path(&app, &key)?;
    #[cfg(target_os = "android")]
    if let Some(uri) = original.as_deref().filter(|p| android::is_uri(p)) {
        let Some(saved_ms) = modified_ms(&path) else {
            return Ok(None);
        };
        let original_ms = if writing_marker(&path).exists() {
            None
        } else {
            android::modified_ms(uri).await
        };
        return Ok(Some(RecoveryInfo {
            saved_ms,
            original_ms,
        }));
    }
    // The original may sit on a slow network drive, so none of this belongs on the IPC thread.
    tauri::async_runtime::spawn_blocking(move || {
        let saved_ms = modified_ms(&path)?;
        let original_ms = original.and_then(|p| modified_ms(&PathBuf::from(p)));
        Some(RecoveryInfo {
            saved_ms,
            original_ms,
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn recovery_read(app: AppHandle, key: String) -> Result<Response, String> {
    let path = recovery_path(&app, &key)?;
    tauri::async_runtime::spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn recovery_clear(app: AppHandle, key: String) -> Result<(), String> {
    let path = recovery_path(&app, &key)?;
    let _ = std::fs::remove_file(writing_marker(&path));
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// The Windows (or Unix) account name, used as the author of new annotations.
#[tauri::command]
fn user_name() -> String {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default()
}

// ---- opening files from Windows --------------------------------------------------------------
// Explorer passes the file to open as an argument. A second launch hands its arguments to
// the running window and exits. Paths wait in a queue because on a cold start they arrive
// before the page is listening.

#[derive(Default)]
struct OpenRequests(Mutex<Vec<String>>);

/// The existing PDF files among a launch's arguments (the first one is the program).
fn pdf_args(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .skip(1)
        .map(|a| cwd.join(a)) // leaves absolute paths as they are
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) && p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
fn take_open_requests(requests: State<'_, OpenRequests>) -> Vec<String> {
    std::mem::take(&mut *requests.0.lock().unwrap_or_else(|e| e.into_inner()))
}

fn queue_open(requests: &OpenRequests, paths: Vec<String>) {
    requests
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .extend(paths);
}

/// Windows doesn't let an app make itself the default, so open the page where the user can.
#[tauri::command]
fn open_default_apps() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:defaultapps")
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Couldn't open Windows settings: {e}"))
    }
    // Every Linux desktop keeps this setting somewhere else, so point the way instead.
    #[cfg(not(windows))]
    Err(
        "Choose CaretView for PDF files under Default Applications in your system settings, \
         or right-click a PDF and pick Open With."
            .into(),
    )
}

/// Tell Windows a file was opened, so it shows under Recent in the taskbar's jump list
/// (Windows fills that list itself for apps registered to open the file type).
#[tauri::command]
fn add_recent_doc(path: String) {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Shell::{SHARD_PATHW, SHAddToRecentDocs};
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: `wide` is a NUL-terminated UTF-16 path that outlives the call.
        unsafe { SHAddToRecentDocs(SHARD_PATHW.0 as u32, Some(wide.as_ptr().cast())) };
    }
    #[cfg(not(windows))]
    let _ = path;
}

/// Headers are ASCII-only, so the frontend percent-encodes paths and keys.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What only a computer has: a second launch to catch, an installer to update with, windows.
#[cfg(desktop)]
fn with_desktop_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        // Must stay the first plugin, so a second launch exits before anything else starts.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths = pdf_args(args.into_iter().map(OsString::from), Path::new(&cwd));
            queue_open(&app.state::<OpenRequests>(), paths);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit("open-requested", ());
        }))
        // Update checks (only when the user turned them on; the frontend decides) and the
        // relaunch after installing one.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Reopen the main window at the size, place and maximized state it was closed with.
        // Only "main": windows that tabs are moved into ("doc-…") get a fresh label each time,
        // so tracking them would only pile up entries that are never used again. Visibility
        // and decorations stay with tauri.conf.json, so a bad saved state can't hide the window.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .with_filter(|label| label == "main")
                .build(),
        )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let requests = OpenRequests::default();
    let cwd = std::env::current_dir().unwrap_or_default();
    queue_open(&requests, pdf_args(std::env::args_os(), &cwd));

    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = with_desktop_plugins(builder);
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());

    builder
        .manage(requests)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            recovery_write,
            recovery_info,
            recovery_read,
            recovery_clear,
            user_name,
            take_open_requests,
            open_default_apps,
            add_recent_doc,
            #[cfg(desktop)]
            appicon::set_app_icon,
            fonts::system_fonts,
            fonts::read_font,
            #[cfg(target_os = "android")]
            android::upload_piece,
            #[cfg(target_os = "android")]
            android::upload_to_recovery,
            #[cfg(target_os = "android")]
            android::write_from_recovery,
            #[cfg(target_os = "android")]
            android::android_pick,
            #[cfg(target_os = "android")]
            android::android_create,
            #[cfg(target_os = "android")]
            android::android_open_requests,
            #[cfg(target_os = "android")]
            android::android_describe,
            #[cfg(target_os = "android")]
            android::android_print,
            #[cfg(target_os = "android")]
            android::android_share,
            #[cfg(target_os = "android")]
            android::android_bars,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_existing_pdfs_and_resolves_relative_paths() {
        let dir = std::env::temp_dir().join("pdfreader-args-test");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.PDF"), b"x").unwrap();
        std::fs::write(dir.join("b.txt"), b"x").unwrap();
        let args = ["app.exe", "a.PDF", "b.txt", "missing.pdf", "--flag"].map(OsString::from);
        assert_eq!(
            pdf_args(args, &dir),
            vec![dir.join("a.PDF").to_string_lossy().into_owned()]
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("caretview-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_atomic_replaces_the_file_and_leaves_no_temp_files() {
        let dir = scratch("atomic-ok");
        let target = dir.join("doc.pdf");
        std::fs::write(&target, b"old").unwrap();
        write_atomic(&target, b"new contents").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new contents");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            1,
            "temp file left behind"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_atomic_cleans_up_when_the_rename_fails() {
        let dir = scratch("atomic-fail");
        // A non-empty directory can't be replaced by a file, so the rename fails after the write.
        let target = dir.join("taken.pdf");
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("child"), b"x").unwrap();
        assert!(write_atomic(&target, b"data").is_err());
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(leftovers, 0, "temp file left behind");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_atomic_fails_cleanly_when_the_folder_is_missing() {
        let dir = scratch("atomic-nodir");
        assert!(write_atomic(&dir.join("nope").join("a.pdf"), b"x").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_device_paths_and_odd_extensions() {
        assert!(check_path(r"\\.\PhysicalDrive0").is_err());
        assert!(check_path(r"\\?\C:\a.pdf").is_err());
        assert!(check_path("//?/C:/a.pdf").is_err());
        assert!(check_path(r"C:\docs\a.pdf").is_ok());
        assert!(check_path(r"\\server\share\a.pdf").is_ok());
        assert!(check_writable(r"C:\docs\A.PDF").is_ok());
        assert!(check_writable(r"C:\docs\notes.md").is_ok());
        assert!(check_writable(r"C:\docs\cards.txt").is_ok());
        assert!(check_writable(r"C:\Windows\evil.exe").is_err());
        assert!(check_writable(r"C:\docs\noext").is_err());
    }
}
