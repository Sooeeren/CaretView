//! The app icon in the colour picked in Preferences: on every window and, on Windows, on the
//! shortcuts that start the app. A pinned app's taskbar button shows its shortcut's icon, so
//! changing only the windows would leave the taskbar as it was.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// The colours in icons/colors, in step with APP_ICONS in src/lib/appicon.ts (a test checks).
const ICONS: [&str; 7] = ["red", "ink", "green", "violet", "blue", "yellow", "classic"];

/// The icon built into the program itself.
#[cfg(windows)]
const DEFAULT: &str = "red";

fn icon_file(app: &AppHandle, id: &str, ext: &str) -> Result<PathBuf, String> {
    // The id becomes part of a path, so only known ones get through.
    if !ICONS.contains(&id) {
        return Err("There is no app icon with that name.".into());
    }
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let file = dir.join("icons/colors").join(format!("{id}.{ext}"));
    if !file.is_file() {
        return Err(format!("The icon file {} is missing.", file.display()));
    }
    Ok(plain_path(&file))
}

/// Explorer can't load an icon from a `\\?\` path, which Tauri may return. Rebuilding the
/// path from its parts also turns `/` into `\`.
fn plain_path(path: &Path) -> PathBuf {
    let path: PathBuf = path.components().collect();
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(p) if !p.starts_with("UNC") => PathBuf::from(p),
        _ => path,
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn set_app_icon(app: AppHandle, id: String) -> Result<(), String> {
    let file = icon_file(&app, &id, "png")?;
    let image = tauri::image::Image::from_path(file).map_err(|e| e.to_string())?;
    for window in app.webview_windows().values() {
        window.set_icon(image.clone()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(windows)]
#[tauri::command]
pub async fn set_app_icon(app: AppHandle, id: String) -> Result<(), String> {
    use std::sync::Mutex;
    /// One change at a time, so quick clicks can't leave shortcuts in different colours.
    static CHANGING: Mutex<()> = Mutex::new(());

    let file = icon_file(&app, &id, "ico")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _one = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        for window in app.webview_windows().values() {
            // A window that is just closing has no handle any more; the others still count.
            if let Ok(hwnd) = window.hwnd() {
                win::set_window_icon(hwnd, &file)?;
            }
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let icon = (id != DEFAULT).then_some(file.as_path());
        win::set_shortcut_icons(&win::shortcut_folders(), &plain_path(&exe), icon)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod win {
    use std::collections::HashMap;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
        CoTaskMemFree, CoUninitialize, IPersistFile, STGM_READ,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::Shell::{
        FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_RoamingAppData, IShellLinkW, KF_FLAG_DEFAULT,
        SHCNE_ASSOCCHANGED, SHCNE_UPDATEITEM, SHCNF_IDLIST, SHCNF_PATHW, SHChangeNotify,
        SHGetKnownFolderPath, ShellLink,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE, LoadImageW, SM_CXICON, SM_CXSMICON,
        SendMessageW, WM_SETICON,
    };
    use windows::core::{Interface, PCWSTR};

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain([0]).collect()
    }

    fn from_wide(buf: &[u16]) -> PathBuf {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        std::ffi::OsString::from_wide(&buf[..len]).into()
    }

    /// Loads an icon at one size. A window goes on using the handle it was given, so handles
    /// are kept and reused instead of freed; there are only a few colours and sizes.
    fn load_icon(file: &Path, size: i32) -> Result<isize, String> {
        static LOADED: Mutex<Option<HashMap<(PathBuf, i32), isize>>> = Mutex::new(None);
        let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
        let loaded = loaded.get_or_insert_default();
        let key = (file.to_path_buf(), size);
        if let Some(&icon) = loaded.get(&key) {
            return Ok(icon);
        }
        let name = wide(file);
        // SAFETY: `name` is NUL-terminated and outlives the call.
        let icon = unsafe {
            LoadImageW(
                None,
                PCWSTR(name.as_ptr()),
                IMAGE_ICON,
                size,
                size,
                LR_LOADFROMFILE,
            )
        }
        .map_err(|e| format!("Couldn't load the icon: {e}"))?
        .0 as isize;
        loaded.insert(key, icon);
        Ok(icon)
    }

    /// Sets the title bar size and the larger one that the taskbar and Alt+Tab use. (Tauri's
    /// `set_icon` only sets the small one.)
    pub fn set_window_icon(hwnd: HWND, file: &Path) -> Result<(), String> {
        // SAFETY: plain calls on a window handle; a stale handle makes them do nothing.
        let dpi = match unsafe { GetDpiForWindow(hwnd) } {
            0 => 96,
            dpi => dpi,
        };
        for (kind, metric) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
            let icon = load_icon(file, unsafe { GetSystemMetricsForDpi(metric, dpi) })?;
            unsafe {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(kind as usize)),
                    Some(LPARAM(icon)),
                )
            };
        }
        Ok(())
    }

    /// Where the user's own shortcuts to the app can be: Start menu, desktop, taskbar pins.
    pub fn shortcut_folders() -> Vec<PathBuf> {
        let known = |id| {
            // SAFETY: the returned string is copied, then freed as the API asks.
            unsafe {
                let raw = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
                let path = PathBuf::from(std::ffi::OsString::from_wide(raw.as_wide()));
                CoTaskMemFree(Some(raw.0.cast()));
                Some(path)
            }
        };
        let pinned = r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar";
        [
            known(&FOLDERID_Programs),
            known(&FOLDERID_Desktop),
            known(&FOLDERID_RoamingAppData).map(|p| p.join(pinned)),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    /// Gives the shortcuts in `folders` that start `exe` this icon, or the program's own for
    /// `None`. Shortcuts to anything else, and ones already right, are left alone.
    pub fn set_shortcut_icons(
        folders: &[PathBuf],
        exe: &Path,
        icon: Option<&Path>,
    ) -> Result<(), String> {
        // SAFETY: paired with CoUninitialize below; the COM objects are gone by then.
        let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let mut changed = false;
        let mut failed = None;
        for folder in folders {
            for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
                let link = entry.path();
                if !link
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
                {
                    continue;
                }
                match set_shortcut_icon(&link, exe, icon) {
                    Ok(c) => changed |= c,
                    Err(e) => failed = Some(format!("{}: {e}", link.display())),
                }
            }
        }
        if changed {
            // Explorer caches icons; this has it look again.
            unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
        }
        if com.is_ok() {
            unsafe { CoUninitialize() };
        }
        failed.map_or(Ok(()), Err)
    }

    /// Returns whether the shortcut was changed. It is loaded and saved rather than made anew,
    /// which keeps its other properties (the app id that taskbar grouping relies on).
    fn set_shortcut_icon(
        link: &Path,
        exe: &Path,
        icon: Option<&Path>,
    ) -> windows::core::Result<bool> {
        let name = wide(link);
        // SAFETY: COM is initialized by the caller; every string is NUL-terminated and
        // outlives its call, and the buffers' lengths are passed along.
        unsafe {
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            let file: IPersistFile = shell.cast()?;
            // Other programs' shortcuts may be unreadable; they are none of our business.
            if file.Load(PCWSTR(name.as_ptr()), STGM_READ).is_err() {
                return Ok(false);
            }
            let mut buf = [0u16; 1024];
            if shell.GetPath(&mut buf, std::ptr::null_mut(), 0).is_err()
                || !from_wide(&buf).as_os_str().eq_ignore_ascii_case(exe)
            {
                return Ok(false);
            }
            let mut index = 0;
            buf.fill(0);
            shell.GetIconLocation(&mut buf, &mut index)?;
            let now = from_wide(&buf);
            let wanted = icon.unwrap_or(Path::new(""));
            // The installer leaves the icon empty, which means the program's own.
            let own =
                |p: &Path| p.as_os_str().is_empty() || p.as_os_str().eq_ignore_ascii_case(exe);
            if index == 0 && (now == wanted || (own(&now) && own(wanted))) {
                return Ok(false);
            }
            let wanted = wide(wanted);
            shell.SetIconLocation(PCWSTR(wanted.as_ptr()), 0)?;
            file.Save(PCWSTR(name.as_ptr()), true)?;
            SHChangeNotify(
                SHCNE_UPDATEITEM,
                SHCNF_PATHW,
                Some(name.as_ptr().cast()),
                None,
            );
            Ok(true)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn with_link<T>(link: &Path, f: impl FnOnce(&IShellLinkW, &IPersistFile) -> T) -> T {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let shell: IShellLinkW =
                    CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
                let file: IPersistFile = shell.cast().unwrap();
                if link.exists() {
                    file.Load(PCWSTR(wide(link).as_ptr()), STGM_READ).unwrap();
                }
                f(&shell, &file)
            }
        }

        fn make_link(link: &Path, target: &Path) {
            with_link(link, |shell, file| unsafe {
                shell.SetPath(PCWSTR(wide(target).as_ptr())).unwrap();
                shell
                    .SetArguments(PCWSTR(wide(Path::new("--kept")).as_ptr()))
                    .unwrap();
                file.Save(PCWSTR(wide(link).as_ptr()), true).unwrap();
            });
        }

        fn icon_of(link: &Path) -> PathBuf {
            with_link(link, |shell, _| unsafe {
                let (mut buf, mut index) = ([0u16; 1024], 0);
                shell.GetIconLocation(&mut buf, &mut index).unwrap();
                from_wide(&buf)
            })
        }

        #[test]
        fn changes_only_shortcuts_to_this_program_and_back() {
            let dir = std::env::temp_dir().join(format!("caretview-links-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let (exe, other) = (dir.join("Ours.exe"), dir.join("Other.exe"));
            std::fs::write(&exe, b"").unwrap();
            std::fs::write(&other, b"").unwrap();
            let (ours, theirs) = (dir.join("ours.lnk"), dir.join("theirs.lnk"));
            make_link(&ours, &exe);
            make_link(&theirs, &other);
            std::fs::write(dir.join("broken.lnk"), b"not a shortcut").unwrap();

            let ico = Path::new(env!("CARGO_MANIFEST_DIR")).join("icons\\colors\\violet.ico");
            let folders = [dir.clone(), dir.join("missing")];
            set_shortcut_icons(&folders, &exe, Some(&ico)).unwrap();
            assert_eq!(icon_of(&ours), ico);
            assert_eq!(icon_of(&theirs), PathBuf::new());
            with_link(&ours, |shell, _| unsafe {
                let mut buf = [0u16; 64];
                shell.GetArguments(&mut buf).unwrap();
                assert_eq!(from_wide(&buf), PathBuf::from("--kept"));
            });
            // Right already: not written again.
            assert!(!set_shortcut_icon(&ours, &exe, Some(&ico)).unwrap());

            set_shortcut_icons(&folders, &exe, None).unwrap();
            assert_eq!(icon_of(&ours), PathBuf::new());
            assert!(!set_shortcut_icon(&ours, &exe, None).unwrap());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn every_colour_loads_at_window_sizes() {
            for id in super::super::ICONS {
                let file = Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("icons\\colors")
                    .join(format!("{id}.ico"));
                for size in [16, 32, 48] {
                    assert_ne!(load_icon(&file, size).unwrap(), 0);
                }
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn drops_the_verbatim_prefix() {
        let plain = PathBuf::from(r"C:\App\icons\colors\red.ico");
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\App\icons/colors\red.ico")),
            plain
        );
        assert_eq!(plain_path(&plain), plain);
    }
}
