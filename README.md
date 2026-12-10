# CaretView

<img src="src-tauri/icons/128x128@2x.png" width="96" align="right" alt="CaretView logo">

**The PDF reader that stays smooth.** Fast and quiet on the surface, with a full editor underneath:
mark up and annotate, sign and fill in forms, organize pages, and even reword the text already on a
page. For Windows. Private by default: everything stays on your computer.

<br>

![CaretView with a document open and page thumbnails on the right](docs/screenshots/hero.png)

<p align="center">
  <a href="https://github.com/Sooeeren/CaretView/releases/latest"><b>Download</b></a> ·
  <a href="#install">Install</a> ·
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#building-from-source">Building</a>
</p>

<p align="center">
  <a href="https://github.com/Sooeeren/CaretView/releases/latest"><img src="https://img.shields.io/github/v/release/Sooeeren/CaretView?label=release&color=3b82f6" alt="Latest release"></a>
  <a href="https://github.com/Sooeeren/CaretView/releases"><img src="https://img.shields.io/github/downloads/Sooeeren/CaretView/total?color=1f293b" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Sooeeren/CaretView?color=64748b" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-Windows-64748b" alt="Windows">
</p>

## Why CaretView

Most PDF apps make you choose between a reader that is fast and an editor that can do things.
CaretView is both. Pages render in a background worker, so scrolling through a thousand-page
document never waits for anything, and every editing tool is one key away when you need it.

It is built around a few simple ideas:

- **Scrolling comes first.** The window only draws finished pages; rendering, search and saving run
  in the background, and work for pages you scrolled past is cancelled.
- **Private by default.** No accounts and no telemetry, and your files never leave your computer.
  The only network request is an update check that asks GitHub for the newest version, once a
  day, and only if you turn it on.
- **Standard PDFs.** Marks, notes, signatures and form entries are saved as ordinary PDF annotations,
  so they look the same in Edge, Acrobat and every other reader.
- **Everything can be undone.** Every change is one step in the undo history, and an autosave keeps
  your work if the app closes unexpectedly.

## Features

### Reading

- **Smooth continuous scrolling** with sharp tiles at any zoom, fit width, fit page and **fit text**
  (zooms to the printed area, ignoring the white margins).
- **Thumbnails, outline and bookmarks** in the side panel, page labels, back and forward through
  links (also with your mouse's side buttons), and link previews on hover.
- **Search** with match case, whole words and results across every open tab.
- **Tabs**, recent files with page previews, and it reopens where you left off.
- **Copy with source** puts the file name and page number under copied text.

### Marking and notes

- **Highlight, underline, strikethrough and squiggly** on text, area highlights, and notes on any mark.
- A **Comments panel** that lists every note, and exports to Markdown or **Anki flashcards**.
- **Note margins**: widen a page to make room for your own notes beside the text.

### Pen, text and shapes

- **Pen and highlighter** with pressure and smoothing, palm rejection for pen tablets, an eraser,
  a lasso and your own presets.
- **Text boxes, a typewriter tool, sticky notes and callouts.**
- **Rectangles, ellipses, lines and arrows** with snapping.

<table>
  <tr>
    <td><img src="docs/screenshots/markup.png" alt="Highlights listed in the Comments panel"></td>
    <td><img src="docs/screenshots/dark.png" alt="The Ink theme"></td>
  </tr>
  <tr>
    <td align="center">Highlights in the Comments panel</td>
    <td align="center">The Ink theme</td>
  </tr>
</table>

### Forms, signatures and pages

- **Fill in forms** and save them, or **flatten** them so the answers can't be changed.
- **Signatures** drawn once and reused, plus stamps and images.
- **Organize pages**: reorder, rotate, delete, duplicate and crop, insert blank pages or pages from
  another PDF, **merge** several PDFs and **split** one into parts.
- **Print**, with the app's own dialog.

### Edit Text <sub>experimental</sub>

Press `X` to reword the text that is already printed on a page: click a line, type, press Enter.
The line keeps its font, size and colour where it can. Images and drawings on the page can be moved,
resized and deleted the same way. Every change is one undo step.

This is new and still rough around the edges, so the app says so the first time you use it. Keep a
copy of important files before saving over them.

![Rewording a heading with Edit Text, with its colour and size in the tool panel](docs/screenshots/edit-text.png)

### Make it yours

- **Themes** (Paper, Ink, Sepia and Slate, or match Windows) and an **accent colour** of your choice.
- A **setup assistant** on first start, and **Preferences** for your name on comments, the default
  zoom, pen presets and memory use.
- A **command palette** (`Ctrl+K`) with every command in the app.

## Install

Download a file from the [latest release](https://github.com/Sooeeren/CaretView/releases/latest):

| Platform | File | How |
| --- | --- | --- |
| Windows 10/11 | `CaretView_*_x64-setup.exe` | Installer; adds **Open with CaretView** to PDF files |
| Windows 10/11 | `CaretView_*_x64_en-US.msi` | For managed installs |

To make CaretView your default PDF app, use **Help → Set as Default PDF App**. Right-click any PDF
and choose **Open with CaretView** to open just that one (on Windows 11 it is under **Show more
options**).

There is no macOS or Linux build at the moment. Tauri supports both, so they may come once the app
can be built and tested there.

## Keyboard shortcuts

| | |
| --- | --- |
| `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` | Open, save, save as |
| `Ctrl+P` | Print |
| `Ctrl+F` / `F3` / `Shift+F3` | Find, next match, previous match |
| `Ctrl+K` | Command palette |
| `Ctrl+,` | Preferences |
| `Ctrl+Z` / `Ctrl+Y` | Undo, redo |
| `Ctrl+C` / `Ctrl+Shift+C` | Copy selected text, copy with source |
| `Ctrl+=` / `Ctrl+−` | Zoom in, zoom out |
| `Ctrl+0` / `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Fit width, actual size, fit page, fit text |
| `Ctrl+]` / `Ctrl+[` | Rotate right, rotate left |
| `Ctrl+Shift+O` | Organize pages |
| `Ctrl+D` | Bookmark the page |
| `Alt+←` / `Alt+→` | Back, forward through links |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next tab, previous tab (also `Ctrl+PageDown` / `Ctrl+PageUp`) |
| `Ctrl+W` | Close tab |
| `F4` | Show or hide the side panel |
| `Space` (hold) | Drag the page |
| `Esc` | Deselect and go back to the Select tool |
| `Delete` | Delete the selected mark |
| `V` `H` `U` `K` `P` `E` | Select, highlight, underline, strikeout, pen, eraser |
| `T` `N` `I` `S` | Text box, sticky note, image, signature |
| `R` `O` `L` `X` | Rectangle, ellipse, line, Edit Text |

Every tool's key is shown on its button in the tool panel.

## Building from source

CaretView is a [Tauri 2](https://tauri.app) app: a small Rust shell for files and windows, and a
[SvelteKit](https://svelte.dev) frontend with Svelte 5 and TypeScript. PDFs are read, rendered and
edited by [PDFium](https://pdfium.googlesource.com/pdfium/) compiled to WebAssembly
([`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium)), which runs in a Web Worker.

```powershell
npm install
npm run tauri dev      # the app with hot reload (needs Rust)
npm run dev            # browser only, at http://localhost:1420
npm test               # unit tests (Vitest)
npm run tauri build    # an installer in src-tauri/target/release/bundle
```

`tauri build` also signs the update files, so it needs the update signing key in
`TAURI_SIGNING_PRIVATE_KEY`. Without the key, leave the update files out:
`npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'`.

Releases are built by GitHub Actions: write the notes in `docs/releases/vX.Y.Z.md` (the app's
update popup shows them as "What's new"), then push a tag like `v0.2.0`.
[`.github/workflows/release.yml`](.github/workflows/release.yml) builds, signs and publishes the
installers and the `latest.json` that installed copies check for updates.
The signing key is the repository secret `TAURI_SIGNING_PRIVATE_KEY` (no password), so a
release can be tagged from any machine; the app checks updates against the public key in
`src-tauri/tauri.conf.json`.
[PLAN.md](PLAN.md) has the full feature plan and milestones.

## Contributing

Bug reports and feature ideas are welcome in the
[issue tracker](https://github.com/Sooeeren/CaretView/issues). Pull requests are too: keep them
focused on one change, and run `npm run check` and `npm test` before sending one.

CaretView is written almost entirely by AI coding assistants, steered and tested by its maintainer.
**Help → About** shows how many lines each model wrote, counted from the git history. If you work
on it with an AI assistant, start with [AGENTS.md](AGENTS.md): it explains the project, its goals
and conventions, and how to credit the model in commits.

## License

[MIT](LICENSE) © Sooeeren
