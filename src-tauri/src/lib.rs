use tauri::ipc::Response;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Wry};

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

/// Writes bytes to a path the user picked in a save dialog.
/// The body is sent as raw bytes; the target path travels in a header.
#[tauri::command]
async fn write_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let path = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-path header")?;
    let path = urlencoding_decode(path);
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&path, bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Headers are ASCII-only, so the frontend percent-encodes the path.
fn urlencoding_decode(s: &str) -> String {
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

/// Native menu bar. Items only emit a `menu` event with their id; the frontend owns
/// the shortcuts (so Ctrl+Z can mean text undo inside a text box), which is why the
/// key hints are part of the label instead of registered accelerators.
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let sep = || PredefinedMenuItem::separator(app);
    let file = Submenu::with_items(
        app,
        "&File",
        true,
        &[
            &item("open", "&Open…	Ctrl+O")?,
            &item("save_as", "Save &As…	Ctrl+Shift+S")?,
            &sep()?,
            &item("exit", "E&xit")?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "&Edit",
        true,
        &[&item("undo", "&Undo	Ctrl+Z")?, &item("redo", "&Redo	Ctrl+Y")?],
    )?;
    let view = Submenu::with_items(
        app,
        "&View",
        true,
        &[
            &item("zoom_in", "Zoom &In	Ctrl+=")?,
            &item("zoom_out", "Zoom &Out	Ctrl+-")?,
            &item("fit_width", "&Fit Width	Ctrl+0")?,
        ],
    )?;
    let help = Submenu::with_items(app, "&Help", true, &[&item("about", "&About PDF Reader")?])?;
    Menu::with_items(app, &[&file, &edit, &view, &help])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let menu = build_menu(app.handle())?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| match event.id().as_ref() {
                "exit" => app.exit(0),
                id => {
                    let _ = app.emit("menu", id);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![read_file, write_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
