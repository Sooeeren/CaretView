//! Android: the bridge to CaretViewPlugin.kt (gen/android). Documents there are `content://`
//! links, not paths. The plugin opens one as a file descriptor and this side reads or writes it,
//! so a large PDF never passes through JSON on its way in. On its way out it must: Tauri can't
//! receive raw bytes from the page on Android, so files to save arrive as base64 pieces.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::fd::FromRawFd;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use base64::Engine;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

static HANDLE: OnceLock<PluginHandle<Wry>> = OnceLock::new();

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("caretview")
        .setup(|_app, api| {
            let handle =
                api.register_android_plugin("io.github.sooeeren.caretview", "CaretViewPlugin")?;
            let _ = HANDLE.set(handle);
            Ok(())
        })
        .build()
}

async fn call<T: DeserializeOwned>(command: &str, args: Value) -> Result<T, String> {
    HANDLE
        .get()
        .ok_or("CaretView's Android part didn't start.")?
        .run_mobile_plugin_async::<T>(command, args)
        .await
        .map_err(|e| match e {
            // The plugin's own words, without Tauri's prefix.
            tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => {
                r.message.unwrap_or_else(|| "Android refused.".into())
            }
            other => other.to_string(),
        })
}

pub fn is_uri(path: &str) -> bool {
    path.starts_with("content://")
}

#[derive(Deserialize)]
struct Fd {
    fd: i32,
}

async fn open(uri: &str, write: bool) -> Result<File, String> {
    let Fd { fd } = call("openFd", json!({ "uri": uri, "write": write })).await?;
    // SAFETY: the plugin detached this descriptor for us, so nothing else owns or closes it.
    Ok(unsafe { File::from_raw_fd(fd) })
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

pub async fn read_uri(uri: &str) -> Result<Vec<u8>, String> {
    let mut file = open(uri, false).await?;
    blocking(move || {
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        Ok(bytes)
    })
    .await
}

/// When the document last changed, if its provider says so.
pub async fn modified_ms(uri: &str) -> Option<u64> {
    let info: Value = call("describe", json!({ "uri": uri })).await.ok()?;
    info["modified"].as_u64()
}

// ---- files to save ------------------------------------------------------------------------------

/// Where the pieces of one file are collected. The id comes from the page, so it is checked.
fn upload_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid upload id".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("upload");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(id))
}

/// Add a piece to a file being handed over; `first` starts it afresh.
#[tauri::command]
pub async fn upload_piece(
    app: AppHandle,
    id: String,
    first: bool,
    data: String,
) -> Result<(), String> {
    let path = upload_path(&app, &id)?;
    blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|e| e.to_string())?;
        let mut options = std::fs::OpenOptions::new();
        options.create(true);
        if first {
            // Uploads that never finished (the app was ended) would otherwise pile up.
            clear_old(path.parent());
            options.write(true).truncate(true);
        } else {
            options.append(true);
        }
        options
            .open(&path)
            .and_then(|mut f| f.write_all(&bytes))
            .map_err(|e| e.to_string())
    })
    .await
}

fn clear_old(dir: Option<&Path>) {
    let Some(entries) = dir.and_then(|d| std::fs::read_dir(d).ok()) else {
        return;
    };
    for entry in entries.flatten() {
        let age = entry.metadata().and_then(|m| m.modified()).ok();
        if age
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|a| a.as_secs() > 24 * 3600)
        {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// The uploaded file becomes a document's recovery copy.
#[tauri::command]
pub async fn upload_to_recovery(app: AppHandle, id: String, key: String) -> Result<(), String> {
    let from = upload_path(&app, &id)?;
    let to = crate::recovery_path(&app, &key)?;
    blocking(move || {
        File::open(&from)
            .and_then(|f| f.sync_all())
            .and_then(|()| std::fs::rename(&from, &to))
            .map_err(|e| e.to_string())
    })
    .await
}

/// Write a document from its recovery copy. A `content://` file can't be swapped in one step, so
/// if the app ends halfway the document is damaged; the marker says so, and the copy, which is
/// complete, is offered at the next start whatever the document's date.
#[tauri::command]
pub async fn write_from_recovery(app: AppHandle, key: String, uri: String) -> Result<(), String> {
    if !is_uri(&uri) {
        return Err("That isn't a document CaretView can save to.".into());
    }
    let copy = crate::recovery_path(&app, &key)?;
    let marker = crate::writing_marker(&copy);
    let mut out = open(&uri, true).await?;
    let result = {
        let (copy, marker) = (copy.clone(), marker.clone());
        blocking(move || {
            let mut from = File::open(&copy).map_err(|e| e.to_string())?;
            File::create(&marker)
                .and_then(|m| m.sync_all())
                .map_err(|e| e.to_string())?;
            // Providers backed by a pipe can't seek or truncate; they start empty anyway.
            let _ = out.seek(SeekFrom::Start(0));
            let written = std::io::copy(&mut from, &mut out)
                .map_err(|e| format!("Couldn't save the file: {e}"))?;
            let _ = out.set_len(written);
            // Ignored for the same reason: a pipe has no disk to sync to.
            let _ = out.sync_all();
            Ok(())
        })
        .await
    };
    if result.is_ok() {
        let _ = std::fs::remove_file(marker);
    }
    result
}

// ---- pickers and other apps -----------------------------------------------------------------------

#[tauri::command]
pub async fn android_pick(mime: String, multiple: bool) -> Result<Value, String> {
    call(
        "pickDocuments",
        json!({ "mime": mime, "multiple": multiple }),
    )
    .await
}

#[tauri::command]
pub async fn android_create(name: String, mime: String) -> Result<Value, String> {
    call("createDocument", json!({ "name": name, "mime": mime })).await
}

#[tauri::command]
pub async fn android_open_requests() -> Result<Value, String> {
    call("takeOpenRequests", json!({})).await
}

#[tauri::command]
pub async fn android_describe(uri: String) -> Result<Value, String> {
    call("describe", json!({ "uri": uri })).await
}

/// Move an uploaded PDF where the print service or another app can read it, under a real name.
fn hand_over(app: &AppHandle, id: &str, name: &str) -> Result<PathBuf, String> {
    let from = upload_path(app, id)?;
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("shared");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    clear_old(Some(&dir));
    let clean: String = name
        .chars()
        .map(|c| {
            if c == '/' || c == '\\' || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .take(80)
        .collect();
    let to = dir.join(if clean.to_lowercase().ends_with(".pdf") {
        clean
    } else {
        format!("{clean}.pdf")
    });
    std::fs::rename(&from, &to).map_err(|e| e.to_string())?;
    Ok(to)
}

#[tauri::command]
pub async fn android_print(app: AppHandle, id: String, name: String) -> Result<(), String> {
    let path = hand_over(&app, &id, &format!("print-{name}"))?;
    call::<Value>("print", json!({ "path": path, "name": name }))
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn android_share(app: AppHandle, id: String, name: String) -> Result<(), String> {
    let path = hand_over(&app, &id, &name)?;
    call::<Value>("share", json!({ "path": path }))
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn android_bars(color: String, dark: bool) -> Result<(), String> {
    call::<Value>("bars", json!({ "color": color, "dark": dark }))
        .await
        .map(|_| ())
}
