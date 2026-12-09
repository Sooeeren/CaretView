use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};

/// Reads a file the user picked and returns its raw bytes.
/// `Response` skips JSON encoding, so large PDFs arrive as an ArrayBuffer quickly.
#[tauri::command]
async fn read_file(path: String) -> Result<Response, String> {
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

/// Writes all bytes or nothing: a temporary file next to the target, then a rename,
/// so a crash or full disk can never leave a half-written PDF behind.
fn write_atomic(path: &PathBuf, bytes: &[u8]) -> std::io::Result<()> {
    let mut tmp = path.clone().into_os_string();
    tmp.push(".pdfreader-tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Saves a PDF to a path the user picked (or the file's own path, for Save).
#[tauri::command]
async fn write_file(request: Request<'_>) -> Result<(), String> {
    let (bytes, path) = body_and_header(&request, "x-path")?;
    tauri::async_runtime::spawn_blocking(move || write_atomic(&PathBuf::from(path), &bytes))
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
fn recovery_info(
    app: AppHandle,
    key: String,
    original: Option<String>,
) -> Result<Option<RecoveryInfo>, String> {
    let path = recovery_path(&app, &key)?;
    let Some(saved_ms) = modified_ms(&path) else {
        return Ok(None);
    };
    let original_ms = original.and_then(|p| modified_ms(&PathBuf::from(p)));
    Ok(Some(RecoveryInfo {
        saved_ms,
        original_ms,
    }))
}

#[tauri::command]
async fn recovery_read(app: AppHandle, key: String) -> Result<Response, String> {
    let path = recovery_path(&app, &key)?;
    std::fs::read(path)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn recovery_clear(app: AppHandle, key: String) -> Result<(), String> {
    let path = recovery_path(&app, &key)?;
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// TEMPORARY: appends a line to a log in the temp folder (input-event diagnosis).
#[tauri::command]
fn debug_log(line: String) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("pdfreader-events.log"))
    {
        let _ = writeln!(f, "{line}");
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
    std::process::Command::new("explorer.exe")
        .arg("ms-settings:defaultapps")
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Couldn't open Windows settings: {e}"))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let requests = OpenRequests::default();
    let cwd = std::env::current_dir().unwrap_or_default();
    queue_open(&requests, pdf_args(std::env::args_os(), &cwd));

    tauri::Builder::default()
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
            debug_log,
            take_open_requests,
            open_default_apps,
            add_recent_doc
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
}
