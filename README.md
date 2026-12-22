# CaretView

<img src="docs/logo.png" width="112" align="right" alt="CaretView logo">

**The PDF reader that stays smooth, with a full editor underneath.**

Read, mark up, sign, fill in, organize and even reword your PDFs.<br>
Fast, quiet, and private: nothing leaves your device. For Windows, Linux and Android.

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

Most PDF apps make you pick: a reader that is fast, or an editor that can do things.
**CaretView is both.** Pages render in the background, so scrolling through a thousand-page
document never waits, and every tool is one key away when you need it.

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>⚡ Scrolling comes first</h3>
      The window only draws finished pages. Rendering, search and saving run in the
      background, and work for pages you scrolled past is dropped.
    </td>
    <td width="50%" valign="top">
      <h3>🔒 Private by default</h3>
      No account and no telemetry. The only network request is an optional, once-a-day
      check for a new version.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📄 Standard PDFs</h3>
      Marks, notes, signatures and form entries are saved as ordinary PDF annotations, so
      Edge, Acrobat and every other reader show them too.
    </td>
    <td width="50%" valign="top">
      <h3>↩️ Everything can be undone</h3>
      Every change is one step in the undo history, and autosave keeps your work if the app
      closes unexpectedly.
    </td>
  </tr>
</table>

## Features

<table>
  <tr>
    <td width="45%" valign="top">
      <h3>📖 Reading</h3>
      <ul>
        <li><b>Smooth continuous scrolling</b> with sharp pages at any zoom: fit width, fit
        page, or <b>fit text</b>, which zooms to the printed area and ignores the margins.</li>
        <li><b>Thumbnails, outline and bookmarks</b>, page labels and link previews on hover.</li>
        <li><b>Back and forward</b> through links, also with your mouse's side buttons.</li>
        <li><b>Search</b> with match case and whole words, across every open tab.</li>
        <li><b>Tabs</b> and recent files with previews. Documents reopen where you left off.</li>
        <li><b>Copy with source</b> adds the file name and page number to copied text.</li>
      </ul>
    </td>
    <td width="55%" valign="middle">
      <img src="docs/screenshots/dark.png" alt="The Ink theme with the document outline">
      <p align="center"><sub>The Ink theme, with the document outline</sub></p>
    </td>
  </tr>
  <tr>
    <td width="55%" valign="middle">
      <img src="docs/screenshots/markup.png" alt="Highlights listed in the Comments panel">
      <p align="center"><sub>Highlights, quoted in the Comments panel</sub></p>
    </td>
    <td width="45%" valign="top">
      <h3>🖍️ Marking and notes</h3>
      <ul>
        <li><b>Highlight, underline, strikethrough and squiggly</b> on text, plus area
        highlights.</li>
        <li><b>A note on any mark</b>, with replies.</li>
        <li>A <b>Comments panel</b> that lists every note and exports to Markdown or
        <b>Anki flashcards</b>.</li>
        <li><b>Note margins</b> widen a page to make room for your own notes beside the
        text.</li>
      </ul>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>✒️ Pen, text and shapes</h3>
      <ul>
        <li><b>Pen and highlighter</b> with pressure, smoothing and palm rejection.</li>
        <li>An <b>eraser</b>, a <b>lasso</b> and your own <b>presets</b>.</li>
        <li><b>Text boxes, typewriter, sticky notes and callouts</b> in Latin, Greek and
        Cyrillic scripts.</li>
        <li><b>Rectangles, ellipses, lines and arrows</b> with snapping.</li>
      </ul>
    </td>
    <td width="33%" valign="top">
      <h3>📝 Forms and pages</h3>
      <ul>
        <li><b>Fill in forms</b>, or <b>flatten</b> them so the answers can't change.</li>
        <li><b>Signatures</b> drawn once and reused, plus stamps and images.</li>
        <li><b>Organize pages:</b> reorder, rotate, delete, duplicate, crop and insert.</li>
        <li><b>Merge</b> PDFs or <b>split</b> one into parts.</li>
        <li><b>Print</b> with the app's own dialog.</li>
      </ul>
    </td>
    <td width="33%" valign="top">
      <h3>🎨 Make it yours</h3>
      <ul>
        <li><b>Four themes:</b> Paper, Ink, Sepia and Slate, or match your system.</li>
        <li>An <b>accent colour</b> of your choice.</li>
        <li>Seven colours for the <b>app icon</b>, so it stands out in your taskbar.</li>
        <li>A <b>setup assistant</b> on first start.</li>
        <li><b>Preferences</b> for your name on comments, the default zoom, pen presets and
        memory use.</li>
        <li>A <b>command palette</b> with every command in the app.</li>
      </ul>
    </td>
  </tr>
</table>

### ✏️ Edit Text <sup><code>experimental</code></sup>

Press <kbd>X</kbd> to reword the text already printed on a page: click a line, type, press
<kbd>Enter</kbd>. The line keeps its font, size and colour where it can. Images and drawings on
the page can be moved, resized and deleted the same way, and every change is one undo step.

![Rewording a heading with Edit Text, its colour and size in the tool panel](docs/screenshots/edit-text.png)

> [!WARNING]
> Edit Text is new and still rough around the edges, so the app says so the first time you use
> it. Keep a copy of important files before saving over them.

## On your phone and tablet

The Android app is the same reader and editor, laid out for fingers.

<p align="center">
  <img src="docs/screenshots/android-mark.png" width="24%" alt="Reading on a phone with text selected: copy, highlight, underline and note below it">
  <img src="docs/screenshots/android-draw.png" width="24%" alt="Drawing on a phone: pens, eraser and colours above the tools">
  <img src="docs/screenshots/android-pages.png" width="24%" alt="Organizing pages on a phone">
  <img src="docs/screenshots/android-dark.png" width="24%" alt="The menu in the dark theme on a phone">
</p>

- **One finger** scrolls or uses the tool you picked; **two fingers** always move and zoom.
- **Press and hold** a word to select it, then drag the handles.
- **Tap the page** to hide the bars, **tap twice** to zoom in.
- PDFs open from your files, from **Open with** and from **Share**, and save back into the same file.

## Install

Grab the file for your system from the
**[latest release](https://github.com/Sooeeren/CaretView/releases/latest)**.

<table>
  <tr>
    <th width="50%">🪟 Windows 10 and 11</th>
    <th width="50%">🐧 Linux (64-bit)</th>
  </tr>
  <tr>
    <td valign="top">
      <b><code>CaretView_*_x64-setup.exe</code></b><br>
      For most people. Installs for you and adds <b>Open with CaretView</b> to PDF files.
      <br><br>
      <b><code>CaretView_*_x64_en-US.msi</code></b><br>
      For managed installs across many computers.
    </td>
    <td valign="top">
      <b><code>CaretView_*_amd64.AppImage</code></b><br>
      Any distro: make it executable and run it.
      <br><br>
      <b><code>CaretView_*_amd64.deb</code></b><br>
      Debian, Ubuntu, Mint
      <br><br>
      <b><code>CaretView-*.x86_64.rpm</code></b><br>
      Fedora, RHEL, openSUSE
      <br><br>
      <b><code>caretview-*-x86_64.pkg.tar.zst</code></b><br>
      Arch, Manjaro: <code>sudo pacman -U</code> the file
    </td>
  </tr>
</table>

**📱 Android 7 or newer:** download **`CaretView_*_android.apk`** on the phone and open it. Android asks
once whether your browser may install apps. It fits phones and tablets with a 64-bit ARM processor,
which is nearly all of them. To update, install the newer file over it; your settings stay.

**Make it your default PDF app** with **Help → Set as Default PDF App**. To open just one file,
right-click it and choose **Open with CaretView** (on Windows 11 it's under **Show more
options**).

> [!TIP]
> CaretView checks for updates only if you turn that on. It then asks once a day and shows
> what's new before installing. On Arch, update by installing the new package instead.

CaretView is built on [Tauri](https://tauri.app), which also runs on macOS, so a Mac version
may follow.

## Keyboard shortcuts

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>Files and tabs</h4>
      <table>
        <tr><td><kbd>Ctrl</kbd>+<kbd>O</kbd></td><td>Open</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>S</kbd></td><td>Save</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd></td><td>Save as</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>P</kbd></td><td>Print</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Tab</kbd> · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd></td><td>Next, previous tab</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>W</kbd></td><td>Close tab</td></tr>
      </table>
      <h4>Find and move</h4>
      <table>
        <tr><td><kbd>Ctrl</kbd>+<kbd>F</kbd></td><td>Find</td></tr>
        <tr><td><kbd>F3</kbd> · <kbd>Shift</kbd>+<kbd>F3</kbd></td><td>Next, previous match</td></tr>
        <tr><td><kbd>Alt</kbd>+<kbd>←</kbd> · <kbd>Alt</kbd>+<kbd>→</kbd></td><td>Back, forward through links</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>D</kbd></td><td>Bookmark the page</td></tr>
        <tr><td><kbd>Space</kbd> (hold)</td><td>Drag the page</td></tr>
      </table>
    </td>
    <td width="50%" valign="top">
      <h4>View</h4>
      <table>
        <tr><td><kbd>Ctrl</kbd>+<kbd>=</kbd> · <kbd>Ctrl</kbd>+<kbd>−</kbd></td><td>Zoom in, out</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>0</kbd></td><td>Fit width</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>1</kbd></td><td>Actual size</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>2</kbd></td><td>Fit page</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>3</kbd></td><td>Fit text</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>]</kbd> · <kbd>Ctrl</kbd>+<kbd>[</kbd></td><td>Rotate right, left</td></tr>
        <tr><td><kbd>F4</kbd></td><td>Show or hide the side panel</td></tr>
      </table>
      <h4>Editing</h4>
      <table>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd></td><td>Undo, redo</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>C</kbd> · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd></td><td>Copy, copy with source</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd></td><td>Organize pages</td></tr>
        <tr><td><kbd>Delete</kbd></td><td>Delete the selected mark</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Deselect, back to the Select tool</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>K</kbd> · <kbd>Ctrl</kbd>+<kbd>,</kbd></td><td>Command palette, Preferences</td></tr>
      </table>
    </td>
  </tr>
</table>

<details>
<summary><b>Tool keys</b> (each one is also shown on its button)</summary>
<br>

| Key | Tool | Key | Tool | Key | Tool |
| :---: | --- | :---: | --- | :---: | --- |
| <kbd>V</kbd> | Select | <kbd>E</kbd> | Eraser | <kbd>S</kbd> | Signature |
| <kbd>H</kbd> | Highlight | <kbd>T</kbd> | Text box | <kbd>R</kbd> | Rectangle |
| <kbd>U</kbd> | Underline | <kbd>N</kbd> | Sticky note | <kbd>O</kbd> | Ellipse |
| <kbd>K</kbd> | Strikeout | <kbd>I</kbd> | Image | <kbd>L</kbd> | Line |
| <kbd>P</kbd> | Pen | <kbd>X</kbd> | Edit Text | | |

</details>

## Contributing

Bug reports and ideas are welcome in the
[issue tracker](https://github.com/Sooeeren/CaretView/issues). So are pull requests: keep each
one to a single change, and run `npm run check` and `npm test` before sending it.

> [!NOTE]
> CaretView is written almost entirely by AI coding assistants, steered and tested by its
> maintainer. **Help → About** shows how many lines each model wrote, counted from the git
> history.

To work on it, with or without an AI assistant, start with [AGENTS.md](AGENTS.md): it covers
the setup commands, the architecture rules and how commits credit the model.
[PLAN.md](PLAN.md) has the feature plan and what's next.

## License

[MIT](LICENSE) © Sooeeren. Text boxes use [IBM Plex Sans](https://github.com/IBM/plex)
(SIL Open Font License). Recognize Text uses [Tesseract](https://github.com/tesseract-ocr/tesseract)
through [tesseract.js](https://github.com/naptha/tesseract.js), with their language data
(Apache-2.0).
