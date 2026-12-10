# CaretView

<img src="src-tauri/icons/128x128@2x.png" width="112" align="right" alt="CaretView logo">

**The PDF reader that stays smooth, with a full editor underneath.**

Read, mark up, sign, fill in, organize and even reword your PDFs.<br>
Fast, quiet, and private: nothing leaves your computer.

<br>

![CaretView with a document open and page thumbnails on the right](docs/screenshots/hero.png)

<p align="center">
  <a href="#why-caretview">Why</a> ·
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/Sooeeren/CaretView/releases/latest"><img src="https://img.shields.io/github/v/release/Sooeeren/CaretView?label=release&color=e13b3b" alt="Latest release"></a>
  <a href="https://github.com/Sooeeren/CaretView/releases"><img src="https://img.shields.io/github/downloads/Sooeeren/CaretView/total?color=131a22" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Sooeeren/CaretView?color=6c7888" alt="MIT license"></a>
</p>

## Why CaretView

Most PDF apps make you pick: a reader that is fast, or an editor that can do things. CaretView is
both. Pages render in the background, so scrolling through a thousand-page document never waits,
and every tool is one key away when you need it.

|  |  |
| --- | --- |
| ⚡ **Scrolling comes first** | The window only draws finished pages. Rendering, search and saving run in the background, and work for pages you scrolled past is dropped. |
| 🔒 **Private by default** | No account and no telemetry. The only network request is an optional, once-a-day check for a new version. |
| 📄 **Standard PDFs** | Marks, notes, signatures and form entries are saved as ordinary PDF annotations, so Edge, Acrobat and every other reader show them too. |
| ↩️ **Everything can be undone** | Every change is one step in the undo history, and autosave keeps your work if the app closes unexpectedly. |

## Features

### Reading

- **Smooth continuous scrolling** with sharp pages at any zoom: fit width, fit page, or **fit
  text**, which zooms to the printed area and ignores the white margins.
- **Thumbnails, outline and bookmarks** in the side panel, page labels, link previews on hover,
  and back and forward through links (also with your mouse's side buttons).
- **Search** with match case and whole words, across every open tab.
- **Tabs** and recent files with page previews. Documents reopen where you left off.
- **Copy with source** adds the file name and page number under copied text.

### Marking and notes

- **Highlight, underline, strikethrough and squiggly** on text, area highlights, and a note on
  any mark.
- A **Comments panel** that lists every note and exports to Markdown or **Anki flashcards**.
- **Note margins** widen a page to make room for your own notes beside the text.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/markup.png" alt="Highlights listed in the Comments panel"></td>
    <td width="50%"><img src="docs/screenshots/dark.png" alt="The Ink theme with the document outline"></td>
  </tr>
  <tr>
    <td align="center"><sub>Highlights, quoted in the Comments panel</sub></td>
    <td align="center"><sub>The Ink theme, with the document outline</sub></td>
  </tr>
</table>

### Pen, text and shapes

- **Pen and highlighter** with pressure and smoothing, palm rejection for pen tablets, an
  eraser, a lasso and your own presets.
- **Text boxes, a typewriter tool, sticky notes and callouts**, in Latin, Greek and Cyrillic
  scripts.
- **Rectangles, ellipses, lines and arrows** with snapping.

### Forms, signatures and pages

- **Fill in forms** and save them, or **flatten** them so the answers can't be changed.
- **Signatures** drawn once and reused, plus stamps and images.
- **Organize pages:** reorder, rotate, delete, duplicate and crop; insert blank pages or pages
  from another PDF; **merge** several PDFs or **split** one into parts.
- **Print**, with the app's own dialog.

### Edit Text <sub>experimental</sub>

Press `X` to reword the text already printed on a page: click a line, type, press Enter. The
line keeps its font, size and colour where it can. Images and drawings on the page can be
moved, resized and deleted the same way, and every change is one undo step.

It's new and still rough around the edges, so the app says so the first time you use it. Keep a
copy of important files before saving over them.

![Rewording a heading with Edit Text, its colour and size in the tool panel](docs/screenshots/edit-text.png)

### Make it yours

- **Four themes**, Paper, Ink, Sepia and Slate, or match Windows, plus an **accent colour**.
- A **setup assistant** on first start, and **Preferences** for your name on comments, the
  default zoom, pen presets and memory use.
- A **command palette** (`Ctrl+K`) with every command in the app.

## Install

Download one of these from the [latest release](https://github.com/Sooeeren/CaretView/releases/latest):

| File | For |
| --- | --- |
| `CaretView_*_x64-setup.exe` | Most people. Installs for you and adds **Open with CaretView** to PDF files. |
| `CaretView_*_x64_en-US.msi` | Managed installs across many computers. |
| `CaretView_*_amd64.AppImage` | Linux (any distro). Make it executable and run it. |
| `CaretView_*_amd64.deb` | Debian / Ubuntu |
| `CaretView-*.x86_64.rpm` | Fedora / RHEL / openSUSE |
| `caretview-*-x86_64.pkg.tar.zst` | Arch / Manjaro (`sudo pacman -U` the file) |

To make CaretView your default PDF app, choose **Help → Set as Default PDF App**. To open just
one file, right-click it and choose **Open with CaretView** (on Windows 11 it's under **Show
more options**).

CaretView checks for updates only if you turn that on. It then asks once a day and shows
what's new before installing.

CaretView runs on Windows 10 and 11 and on 64-bit Linux. It's built on
[Tauri](https://tauri.app), which also runs on macOS, so that version may follow.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+O` · `Ctrl+S` · `Ctrl+Shift+S` | Open, save, save as |
| `Ctrl+P` | Print |
| `Ctrl+F` · `F3` · `Shift+F3` | Find, next match, previous match |
| `Ctrl+K` | Command palette |
| `Ctrl+,` | Preferences |
| `Ctrl+Z` · `Ctrl+Y` | Undo, redo |
| `Ctrl+C` · `Ctrl+Shift+C` | Copy, copy with source |
| `Ctrl+=` · `Ctrl+−` | Zoom in, zoom out |
| `Ctrl+0` · `Ctrl+1` · `Ctrl+2` · `Ctrl+3` | Fit width, actual size, fit page, fit text |
| `Ctrl+]` · `Ctrl+[` | Rotate right, rotate left |
| `Ctrl+Shift+O` | Organize pages |
| `Ctrl+D` | Bookmark the page |
| `Alt+←` · `Alt+→` | Back, forward through links |
| `Ctrl+Tab` · `Ctrl+Shift+Tab` | Next tab, previous tab |
| `Ctrl+W` | Close tab |
| `F4` | Show or hide the side panel |
| `Space` (hold) | Drag the page |
| `Esc` | Deselect and go back to the Select tool |
| `Delete` | Delete the selected mark |

**Tools:** `V` select · `H` highlight · `U` underline · `K` strikeout · `P` pen · `E` eraser ·
`T` text box · `N` sticky note · `I` image · `S` signature · `R` rectangle · `O` ellipse ·
`L` line · `X` Edit Text. Each tool's key is also shown on its button.

## Contributing

Bug reports and ideas are welcome in the [issue tracker](https://github.com/Sooeeren/CaretView/issues).
So are pull requests: keep each one to a single change, and run `npm run check` and `npm test`
before sending it.

CaretView is written almost entirely by AI coding assistants, steered and tested by its
maintainer. **Help → About** shows how many lines each model wrote, counted from the git
history. To work on it, with or without an AI assistant, start with [AGENTS.md](AGENTS.md). It
covers the setup commands, the architecture rules and how commits credit the model.
[PLAN.md](PLAN.md) has the feature plan and what's next.

## License

[MIT](LICENSE) © Sooeeren. Text boxes use [IBM Plex Sans](https://github.com/IBM/plex)
(SIL Open Font License).
