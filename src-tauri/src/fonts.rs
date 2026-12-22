//! Installed fonts, for Edit Text. A PDF usually embeds only the letters it uses, so typing a
//! new one needs the whole font: this finds the same font on the computer by the names inside
//! the font file (file names don't match: arial.ttf is "ArialMT", Office's cloud fonts are
//! numbers). Only TrueType-outline fonts that allow embedding are listed, since PDFium embeds
//! them as TrueType and a font's licence can forbid that.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Serialize;
use tauri::ipc::Response;

/// One face of an installed font.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FontFace {
    /// PostScript name, which is what a PDF's BaseFont normally holds (e.g. "Arial-BoldMT").
    pub postscript: String,
    /// Family, the typographic one where the font has it ("Aptos", not "Aptos SemiBold").
    pub family: String,
    pub bold: bool,
    pub italic: bool,
    pub path: String,
}

/// Fonts bigger than this (whole CJK fonts run 10-20 MB) would bloat every edited PDF.
const MAX_FONT_BYTES: u64 = 12 * 1024 * 1024;

fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(windows)]
    {
        if let Some(win) = std::env::var_os("WINDIR") {
            dirs.push(PathBuf::from(win).join("Fonts"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let local = PathBuf::from(local);
            dirs.push(local.join(r"Microsoft\Windows\Fonts"));
            // Office downloads Aptos and its other cloud fonts here.
            dirs.push(local.join(r"Microsoft\FontCache\4\CloudFonts"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        dirs.push("/System/Library/Fonts".into());
        dirs.push("/Library/Fonts".into());
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(home).join("Library/Fonts"));
        }
    }
    #[cfg(target_os = "android")]
    dirs.push("/system/fonts".into());
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        dirs.push("/usr/share/fonts".into());
        dirs.push("/usr/local/share/fonts".into());
        if let Some(home) = std::env::var_os("HOME") {
            let home = PathBuf::from(home);
            dirs.push(home.join(".local/share/fonts"));
            dirs.push(home.join(".fonts"));
        }
    }
    dirs
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() && depth < 4 {
            walk(&path, depth + 1, out);
        } else if kind.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            // Collections (.ttc) hold several faces; PDFium needs one face's own file.
            if ext == "ttf" || ext == "otf" {
                out.push(path);
            }
        }
    }
}

fn name(face: &ttf_parser::Face, id: u16) -> Option<String> {
    face.names()
        .into_iter()
        .filter(|n| n.name_id == id)
        .find_map(|n| n.to_string())
        .filter(|s| !s.is_empty())
}

/// The face in one font file, if it can be used.
pub fn describe(path: &Path, data: &[u8]) -> Option<FontFace> {
    let face = ttf_parser::Face::parse(data, 0).ok()?;
    // CFF-outline fonts (.otf) would be embedded with the wrong font type.
    face.tables().glyf?;
    if matches!(
        face.permissions(),
        Some(ttf_parser::Permissions::Restricted)
    ) {
        return None;
    }
    let family = name(&face, ttf_parser::name_id::TYPOGRAPHIC_FAMILY)
        .or_else(|| name(&face, ttf_parser::name_id::FAMILY))?;
    let postscript = name(&face, ttf_parser::name_id::POST_SCRIPT_NAME)
        .unwrap_or_else(|| family.replace(' ', ""));
    Some(FontFace {
        postscript,
        family,
        bold: face.is_bold() || face.weight().to_number() >= 600,
        italic: face.is_italic() || face.is_oblique(),
        path: path.to_string_lossy().into_owned(),
    })
}

fn scan() -> Vec<FontFace> {
    let mut files = Vec::new();
    for dir in font_dirs() {
        walk(&dir, 0, &mut files);
    }
    let mut faces: Vec<FontFace> = files
        .iter()
        .filter(|p| {
            std::fs::metadata(p)
                .map(|m| m.len() <= MAX_FONT_BYTES)
                .unwrap_or(false)
        })
        .filter_map(|p| describe(p, &std::fs::read(p).ok()?))
        .collect();
    // Office keeps several versions of a cloud font; one face of each name is enough.
    faces.sort_by(|a, b| a.postscript.cmp(&b.postscript));
    faces.dedup_by(|a, b| a.postscript == b.postscript);
    faces
}

static FACES: OnceLock<Vec<FontFace>> = OnceLock::new();

/// Every usable installed face. Read once per run: scanning takes a moment.
#[tauri::command]
pub async fn system_fonts() -> Result<Vec<FontFace>, String> {
    tauri::async_runtime::spawn_blocking(|| FACES.get_or_init(scan).clone())
        .await
        .map_err(|e| e.to_string())
}

/// The bytes of one listed font file; any other path is refused.
#[tauri::command]
pub async fn read_font(path: String) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let faces = FACES.get_or_init(scan);
        if !faces.iter().any(|f| f.path == path) {
            return Err("That font isn't one of the installed fonts.".to_string());
        }
        std::fs::read(&path)
            .map(Response::new)
            .map_err(|e| format!("Couldn't read the font: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_fonts() {
        assert!(describe(Path::new("x.ttf"), b"not a font").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn reads_arial_names() {
        let dir = PathBuf::from(std::env::var_os("WINDIR").unwrap()).join("Fonts");
        let path = dir.join("arial.ttf");
        let Ok(data) = std::fs::read(&path) else {
            return;
        };
        let f = describe(&path, &data).expect("arial is usable");
        assert_eq!(f.postscript, "ArialMT");
        assert_eq!(f.family, "Arial");
        assert!(!f.bold && !f.italic);
    }
}
