// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // WebKitGTK's DMABUF renderer makes touchpad scrolling and pinch choppy or very slow
    // on many Linux machines, NVIDIA laptops above all, and can leave the window blank.
    // Tauri's docs recommend turning it off. A value the user set themselves wins.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // SAFETY: nothing else is running yet, so no other thread can read the
        // environment while it changes.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }

    pdf_reader_lib::run()
}
