use std::path::PathBuf;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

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
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("recovery");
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
fn recovery_info(app: AppHandle, key: String, original: Option<String>) -> Result<Option<RecoveryInfo>, String> {
    let path = recovery_path(&app, &key)?;
    let Some(saved_ms) = modified_ms(&path) else { return Ok(None) };
    let original_ms = original.and_then(|p| modified_ms(&PathBuf::from(p)));
    Ok(Some(RecoveryInfo { saved_ms, original_ms }))
}

#[tauri::command]
async fn recovery_read(app: AppHandle, key: String) -> Result<Response, String> {
    let path = recovery_path(&app, &key)?;
    std::fs::read(path).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn recovery_clear(app: AppHandle, key: String) -> Result<(), String> {
    let path = recovery_path(&app, &key)?;
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// The Windows (or Unix) account name, used as the author of new annotations.
#[tauri::command]
fn user_name() -> String {
    std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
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
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            recovery_write,
            recovery_info,
            recovery_read,
            recovery_clear,
            user_name
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
