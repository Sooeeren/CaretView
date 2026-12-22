# PDF Reader & Editor: Full Plan

This is the complete plan for turning the current viewer into a reader and editor. It covers what it does, how it's built, the order to build it in, and how we'll know each part is done.

**Priority tags**
- **P0**: required for the first real release.
- **P1**: makes it great.
- **P2**: nice to have, or needs research first.

---

## 1. Principles

These rules decide the trade-offs further down.

1. **Smooth first.** Scrolling, zooming and drawing never drop frames. Anything slow runs in the worker, and nothing on the UI thread may take more than about 4 ms per frame.
2. **Edits are real PDF.** Highlights, ink, text and stamps are saved as standard PDF annotations with appearance streams. Other apps (Acrobat, Edge, Chrome, Preview, phone readers) must show them correctly.
3. **Nothing is lost.** Every change can be undone. The app autosaves a recovery copy, never overwrites the original until you press Save, and offers "Save as copy" everywhere.
4. **Pen-native.** It should feel as good with a Surface pen or drawing tablet as with a mouse. Pen pressure, tilt, palm rejection and the pen's eraser end all work.
5. **Offline and private.** No accounts, no telemetry, and nothing is uploaded. OCR and every other feature run on the device. The only request is an opt-in, once-a-day update check against GitHub releases.
6. **Keyboard reachable.** Every tool has a shortcut, and a command palette (Ctrl+K) finds everything.

---

## 2. Feature catalogue

### 2.1 Reading and navigation

| Feature | Notes | Pri |
|---|---|---|
| Tiled rendering at high zoom | Render only the visible 512 px tiles once a page would exceed the 16 MP cap, so text stays sharp up to 800% | P0 |
| Thumbnail sidebar | Virtualized and built from the preview bitmaps already in the cache | P0 |
| Outline / bookmarks panel | Read from `FPDFBookmark_*`, click to jump | P0 |
| Text selection and copy | Glyph boxes from `FPDFText_*`; double-click selects a word, triple-click a line; a drag (or Shift+click) carries on over page breaks, scrolling at the window edge, and copied code keeps its indentation | P0 |
| Search | Find bar with live highlights of every hit, match count, and search running in the worker | P0 |
| Search options | Match case, whole words only, and search every open tab at once (results grouped by tab; clicking one switches to it) | P1 |
| Internal and external links | Clickable link annotations. External URLs open in the system browser after a confirmation | P0 |
| Remember position | Reopening a file returns to the same page and zoom | P0 |
| Link preview | Resting the mouse on an internal link ("see Figure 3", a citation) shows where it goes in a small popup, without leaving your place | P1 |
| Fit text | Ctrl+3 zooms so the text block, not the page with its white margins, fills the window, and centres it. The file isn't changed | P1 |
| Page labels | Show the numbers the book prints on its pages (i, ii, iii, then 1, 2, 3); the page box accepts a label or a page number | P1 |
| Back and forward | Alt+← / Alt+→ and the mouse's side buttons return to where you were before following a link, bookmark, search hit, thumbnail or typed page number | P1 |
| Move tab to new window | File → Move Tab to New Window puts the shown document in a window of its own | P2 |
| Tabs | Several documents at once. Each tab has its own document in the shared worker | P1 |
| Page layouts | Continuous, single page, two-page spread (with a cover-page option), and horizontal scroll | P1 |
| Night reading | Inverts page colours but keeps images natural (smart invert), or applies a sepia tint | P1 |
| Rotate view | Rotates the view only, leaving the file unchanged | P1 |
| Presentation mode | Full screen, one page at a time, plus a laser pointer and temporary ink that fades out | P1 |
| Minimap scrollbar | The scrollbar shows tick marks where highlights, comments and search hits are | P1 |
| Pinch to zoom | Two fingers on a touch screen zoom the document around their midpoint instead of zooming the whole window | P1 |
| Magnifier loupe | Hold Z to see a 3× lens under the cursor | P2 |
| Reading ruler | A dimmed overlay with a clear band that follows the cursor or the arrow keys, for focused reading | P2 |
| Split view | The same document in two panes, to compare page 3 with page 40 | P2 |
| Read aloud | Uses Windows speech synthesis and highlights the current sentence | P2 |

### 2.2 Marking (text markup)

| Feature | Notes | Pri |
|---|---|---|
| Highlight | Drag across text and the highlight snaps to the glyph boxes. Saved as `/Highlight` with QuadPoints | P0 |
| Underline, strikeout, squiggly | Same selection logic as highlight, saved as their own annotation types | P0 |
| Area highlight | Drag a rectangle, for scans and images that have no text layer | P0 |
| Colour palette | Six preset colours plus custom ones. Each tool remembers its last colour | P0 |
| Note on a mark | Click any mark to attach a comment. It appears in the Comments panel | P0 |
| Quick-mark mode | With the highlighter active, every text selection is marked immediately, with no extra click | P1 |
| Colour tags | Give each colour a meaning (for example yellow = important, red = question), then filter the Comments panel by tag | P1 |
| Smart highlighter pen | A freehand highlighter that snaps to the line of text it crosses, so marks look neat even when drawn quickly | P1 |
| Anki flashcards | Export highlights and notes as an Anki import file: the quote on the front, the note and page on the back | P2 |
| Copy with source | Ctrl+Shift+C (or the quote button on the selection) copies “the text” (Document, p. 12), ready to cite | P1 |
| Export highlights | Export every mark and comment to Markdown or plain text, with page numbers and the highlighted text quoted | P1 |

### 2.3 Pen and drawing

| Feature | Notes | Pri |
|---|---|---|
| Pen | Pressure-sensitive strokes, smoothed live, drawn on a GPU overlay canvas at full frame rate. Saved as `/Ink` | P0 |
| Highlighter pen | Translucent and multiply-blended, so text stays readable underneath | P0 |
| Eraser | Stroke eraser (removes whole strokes) and a precise eraser (splits strokes). The pen's eraser end switches to it automatically | P0 |
| Pen presets | Three customizable pens with colour, width and opacity, plus a quick-switch row | P0 |
| Lasso select | Circle strokes to move, resize, recolour, duplicate or delete them | P1 |
| Shape recognition | Hold still at the end of a stroke and it snaps to a clean line, arrow, rectangle, ellipse or triangle | P1 |
| Palm rejection | In pen-only mode touch input scrolls and only the pen draws | P1 |
| Ruler and protractor | An on-page ruler to draw straight lines along, which can be rotated | P2 |
| Tilt shading | Pencil-like strokes that use the pen's tilt angle | P2 |

### 2.4 Text

| Feature | Notes | Pri |
|---|---|---|
| Text box | Click to place, type, and edit in place. Font, size, colour, bold/italic, alignment, and optional background and border. Saved as `/FreeText` | P0 |
| Typewriter mode | Click anywhere and type, with no visible box. Made for filling paper forms that have no fields | P0 |
| Sticky notes | A small icon that opens a comment. Saved as `/Text` | P0 |
| Callout | A text box with a leader arrow pointing at something | P1 |
| Fonts | The 14 standard PDF fonts without embedding, plus any installed font, embedded as a subset so the file stays small | P1 |
| Spellcheck | Uses WebView2's built-in spellchecker inside text boxes | P1 |
| Date and auto-text | Insert today's date, the page number or the file name | P2 |

### 2.5 Images, signatures and stamps

| Feature | Notes | Pri |
|---|---|---|
| Insert image | From a file, the clipboard (Ctrl+V) or drag and drop. Move, resize with locked aspect, rotate. Saved as a page image object, so it's real page content | P0 |
| Signatures | Draw with the pen, type in a script font, or import an image (background removed automatically). Saved to a signature library. Placing a signature takes one click | P0 |
| Stamps | Built-in Approved, Draft, Confidential, Paid and Reviewed stamps, a date stamp, and custom stamps from any image | P1 |
| Crop image | Crop images after inserting them | P1 |
| Screenshot to image | Drag a region of any page to copy it as a PNG or paste it elsewhere in the document | P1 |
| Image opacity | Watermark-style transparency | P2 |

### 2.6 Shapes and measuring

| Feature | Notes | Pri |
|---|---|---|
| Rectangle, ellipse, line, arrow | Stroke and fill colour, width, dash style and arrowheads. Saved as `/Square`, `/Circle`, `/Line` | P0 |
| Polygon, polyline, cloud | The cloud shape is the classic markup used on plans and drawings | P1 |
| Snapping and guides | Alignment guides to page edges, page centre and other objects. Shift keeps proportions | P1 |
| Measure | Distance, perimeter and area, with scale calibration ("this line is 5 m") for floor plans | P2 |

### 2.7 Pages

| Feature | Notes | Pri |
|---|---|---|
| Page organizer | A full-screen grid of thumbnails. Drag to reorder and select several pages with Ctrl/Shift | P0 |
| Rotate, delete, duplicate | Works on a single page or a selection | P0 |
| Insert pages | A blank page (choosing size and lines/grid/dots), or pages from another PDF or from an image | P0 |
| Extract and split | Save the selected pages as a new PDF, or split every N pages or by bookmarks | P1 |
| Merge | Drop several PDFs and reorder them before saving | P1 |
| Note margin | Widen a page (or all pages) with blank space on the right for handwritten notes, as note-taking apps do. Undoable | P1 |
| Crop pages | Drag the crop box, or auto-trim white margins | P1 |
| Page numbers and headers | Stamp "Page X of Y", a title and the date on every page | P2 |

### 2.8 Forms

| Feature | Notes | Pri |
|---|---|---|
| Fill AcroForm fields | Text, checkbox, radio, dropdown and list fields, with Tab order. Uses PDFium's form-fill environment | P0 |
| Flatten | Bake fields and annotations into page content when exporting | P1 |
| Remember entries | Offer values typed into earlier forms, such as name and address | P2 |
| Create fields | Draw new text fields and checkboxes | P2 |

### 2.9 Document tools

| Feature | Notes | Pri |
|---|---|---|
| Comments panel | Lists every annotation by page with filters for type, colour and author. Click one to jump to it | P0 |
| Annotation layers | Show or hide all annotations, or only ink, only highlights and so on | P1 |
| Properties | View and edit the title, author, subject and keywords | P1 |
| Your page bookmarks | Ctrl+D marks the page you're on. Marked pages get a ribbon in the thumbnails and a list at the top of the Outline panel. Kept in the app, not the PDF | P1 |
| Edit bookmarks | Add, rename and drag bookmarks in the outline panel | P1 |
| Export pages as images | PNG or JPEG at a chosen DPI | P1 |
| OCR ✅ | Tools → Recognize Text (OCR). `tesseract.js` (WASM) adds an invisible text layer to scanned pages so they can be searched, selected and highlighted (see "Notes on OCR" below) | P2 |
| True redaction | Permanently removes the content under a box, not just covers it. Needs research (see §8) | P2 |
| Compare two PDFs | A visual diff overlay that tints changed pixels | P2 |
| Password open | Open encrypted PDFs (PDFium already supports this) | P1 |
| Password protect | Needs a separate encryption library, because PDFium doesn't write encryption (see §8) | P2 |

### 2.10 App and polish

| Feature | Notes | Pri |
|---|---|---|
| Undo and redo | Unlimited, per document, including page operations. Ctrl+Z / Ctrl+Y | P0 |
| Save, Save As, autosave recovery | Signed PDFs are saved as an incremental update (§3.5), so annotations and form filling keep the signature valid where the signature allows them; page and content changes, a strict certification (DocMDP) or a save that can't be incremental get a warning first. Other files are rewritten whole. A recovery file is written every 30 s while there are unsaved edits | P0 |
| Print | Ctrl+P. Choose pages before anything is drawn, with or without marks, at 150 or 300 dpi. Each page prints on a sheet of its own size | P0 |
| Unsaved-changes guard | Warns before a tab or the window closes with unsaved edits | P0 |
| Command palette | Ctrl+K searches every command and tool | P1 |
| Default PDF app | `.pdf` file association, plus "Open with" from Explorer | P1 |
| Reopen last session | The tabs open when the app closed come back on the next start, in front the one that was in front. A switch in Preferences turns it off | P1 |
| Taskbar jump list | Right-click the taskbar icon to reopen a recent file | P2 |
| Recent files | Shown on the start screen with thumbnails | P1 |
| Settings | Theme, default zoom, author name for comments, pen presets, and memory limits | P1 |
| Light and dark app theme | Follows Windows by default | P1 |
| Edit history timeline | Scrub back through the session's edits visually | P2 |
| **About page** | See §5 | P0 |

### 2.11 Document editing tools (M9)

| Feature | Notes | Pri |
|---|---|---|
| Links | Add, edit and remove links to a web address or a page. Saved as `/Link` annotations | P1 |
| Copy and paste objects | Copy annotations, pictures and shapes, then paste on another page or in another tab. Also Duplicate | P1 |
| Find and replace | Replace words in the page's own text across the document, with a preview of every hit first. One undo step | P1 |
| Watermark | Text or an image on all pages or a range, with opacity, size and angle. Written as page content | P1 |
| Paragraph reflow | Edit Text works on a whole paragraph, and lines re-wrap within its width | P1 |
| More text styling | Colour, size, letter and line spacing, underline and strikethrough for page text | P1 |
| Add page text | A new paragraph that becomes page content rather than a text-box annotation | P2 |
| Format painter | Copy the style of one piece of text or object and apply it to another | P2 |
| Lists | Bullets and numbering when editing a block of text | P2 |
| Align and distribute | Line up or evenly space several selected objects | P1 |
| Replace image | Swap a picture for another, keeping its place and size | P1 |
| Group and lock | Lock objects so they can't be moved by accident | P2 |
| Bates numbering | Numbers like ABC-000123 on every page, with prefix, suffix, start and digits | P2 |
| Page size | Convert pages between sizes (A4, Letter, …), scaling the content to fit | P1 |
| Booklet and N-up | 2 or 4 pages per sheet, or booklet order for printing, as a new document | P2 |
| Table of contents page | A clickable contents page built from the bookmarks | P2 |
| Attachments | Add files to the PDF, list and save the ones inside it | P1 |
| Shrink file size | Downsample large images and drop unused objects when saving a copy | P1 |
| Remove hidden data | Strip metadata, JavaScript, hidden layers and old revisions before sharing | P1 |
| Export text | Save the document as Markdown or plain text, keeping headings and lists | P1 |
| Markdown to PDF | Create a new PDF from Markdown, using the same inline formatting as Edit Text | P2 |
| Straighten scans | Detect the tilt of scanned pages and rotate them straight | P2 |

---

## 3. Architecture for editing

### 3.1 Layers on each page

```
┌──────────────────────────────┐
│ Interaction layer (DOM)      │  handles, selection boxes, text-box editor, cursor
│ Live ink layer (canvas)      │  the stroke being drawn, at full frame rate, never via PDFium
│ Page bitmap (canvas)         │  PDFium render, including committed annotations
└──────────────────────────────┘
```

While you draw or drag, only the top two layers change, which keeps it instant. When an edit is committed, the worker writes it into the PDF and re-renders only the area that changed. Until that render arrives, the overlay keeps showing the edit, so it never flickers.

### 3.2 Edit operations

Every change is a serializable **operation**, for example `AddAnnot`, `UpdateAnnot`, `DeleteAnnot`, `AddImage`, `MovePage` or `RotatePage`:

- Undo and redo are a stack of operations, each paired with its inverse.
- The worker applies operations to the PDFium document. The main thread never edits the PDF itself.
- Autosave writes the operation log to the recovery file. Replaying it on the original rebuilds the session after a crash.
- Each annotation gets a stable id stored in its `/NM` entry, so later operations can find it again.

### 3.3 Coordinates

One module converts between **PDF user space** (points, origin at bottom-left, affected by `/Rotate` and the crop box) and **CSS pixels** on screen. Page rotation is the classic source of bugs, so this module is unit-tested on its own.

### 3.4 Worker additions

- New messages: `applyOps`, `hitTest`, `getText`, `search`, `getAnnots` and `renderRegion` (for tiles and partial re-renders).
- A pool of two or three workers for **rendering**. One "owner" worker holds the editable document. After each edit it sends the changes to the render workers so they stay in sync.
- Every annotation gets an appearance stream built for it, so other PDF readers display it the same way.

### 3.5 Saving

- **Save** rewrites the whole file, except for signed documents. Those are saved as an incremental update (`src/lib/pdf/save.ts`): `FPDF_SaveAsCopy` with `FPDF_INCREMENTAL` and our own `FPDF_FILEWRITE` callback, since the wrapper's `PDFiumExt_SaveAsCopy` takes no flags. The original bytes, which the signature hashes, come out unchanged. After undoing a page delete in a form PDF the document is a reloaded snapshot, so the save falls back to a rewrite and warns. Unsigned files stay full rewrites so they don't grow with every save. There is no `.bak` copy.
- **Autosave** writes a recovery copy to the app data folder every 30 s while there are unsaved changes. The next time the file is opened, the app offers to restore it.
- **Save As** writes a fresh copy.
- **Export flattened** bakes annotations into the page content.
- Files are written to a temporary file and then renamed into place, so a crash can never leave a half-written PDF.

---

## 4. Interface

The look follows design **A2 ("Unified")**, chosen on 8 Dec 2026 from the concepts on the design canvas. A white outer frame (the title bar with its tabs, and the tool rail) surrounds light docked panels. There is one deep-green accent, kept to a few places (primary buttons, the current page, focus, the unsaved dot, the drop target). Selected rows and toggles use a neutral fill rather than an accent tint, controls have 4px corners and popovers and dialogs 6px. IBM Plex is bundled so Windows and Linux look the same. Paper, Ink, Sepia and Slate keep this structure in their own colours.

```
┌ ▤ File Edit View … │ report.pdf × │ notes.pdf × │ + ───── [⌕ Search  Ctrl F] ─ ☐ ✕ ┐
├────┬──────────────┬───────────────────────────────────┬─────────────────────────┤
│ ↖  │ Mark text  ‹ │                                   │ Pages Outline Search …  │
│ ✋ │▌Highlight  H │                                   │ ─────                   │
│ ── │ Underline  U │        grey canvas + pages        │   thumbnails            │
│[🖍]│ Strikeout  K │                                   │                         │
│ ✎  │ ──────────── │                                   │                         │
│ T  │ Colour ●●●●● │                                   │                         │
│ …  │ hint         │                                   │                         │
├────┴──────────────┴───────────────────────────────────┴─────────────────────────┤
│ Docs / report.pdf        A4 · 210 × 297 mm │ Page [3] of 42 │ Fit width − ━●━ + 125% ▣ ☾ │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **Tools and their options stay together on the left.** The active tool's rail button joins a 176px tool panel holding its variants, shortcut keys, colour, width, font, signatures or stamps. Select and Hand have nothing to set up, so they get no panel; every other tool's panel has the same width. The panel's ‹ button or View › Tool Options hides it, and clicking the active tool brings it back.
- **Tabs live in the title bar.** Search sits on the right of the bar and opens the Search panel.
- **Page and zoom live in the status bar.** Nothing floats over the document.
- **Only shipped features are shown.** Planned tools and menu items keep their `comingIn` milestone in code but stay hidden until they ship. The roadmap lives here, not in the UI.

- **Modes:** Read is the default. Each editing mode shows its own small sub-toolbar. Esc always returns to Read.
- **Properties panel:** shows the settings of the current tool, or of the selected object.
- **Shortcuts:**

  | Key | Action |
  |---|---|
  | V | Select |
  | H | Highlight |
  | U | Underline |
  | P | Pen |
  | Shift+P | Highlighter pen |
  | E | Eraser |
  | T | Text |
  | N | Note |
  | I | Image |
  | S | Signature |
  | R | Rectangle |
  | O | Ellipse |
  | L | Line / arrow |
  | 1–6 | Colour |
  | [ / ] | Pen width |

- **Context menu** on an annotation: Edit, Colour, Comment, Duplicate, Bring to front, Delete.

---

## 5. About page

Opened from **Help → About** in the menu or from the command palette. It shows:

- The app name, version and a short description.
- The tech stack: Tauri, Svelte, PDFium (via EmbedPDF), and other libraries with their licences.
- **AI authorship:**
  - The AI used: **Claude (model Opus 5.5, id `claude-opus-5-5`) by Anthropic, working through Claude Code**.
  - **Lines written by AI** and **lines written by people**, as totals and as a share of the code.
  - The AI models used, with their lines and commits, and the date the numbers were generated. (A breakdown by area was dropped on 8 Dec 2026 at the user's request.)
- Open-source licence notices (generated, see below).

### How the line count works (so it stays honest)

The numbers are measured from version control. Nobody types them in.

1. **Every AI is listed.** `ai-authors.json` lists every AI that has contributed and the exact `Co-Authored-By` trailer each one uses. [AGENTS.md](AGENTS.md) requires every AI agent to commit with itself as co-author, push to GitHub, and add itself to that list before its first commit.
2. **Put the project in git.** The first commit is the untouched `create-tauri-app` template, credited to a "template" author, so template code isn't counted as AI-written. Every commit Claude makes ends with the `Co-Authored-By: Claude …` line.
3. **A script runs before every build.** `scripts/ai-stats.ts` runs `git blame --line-porcelain` on every source file. A line counts as **AI** if the commit that last changed it carries the Claude trailer, and as **human** otherwise. The script writes `src/lib/about/stats.json`, which the About page reads.
4. **Only hand-written source is counted.** Lockfiles, generated files, icons, the PDFium `.wasm` binary, `node_modules` and `target/` are excluded. Code and docs are reported separately.
5. **Limitation:** blame credits the last person or AI to touch a line. If you edit a line Claude wrote, it becomes yours. That is intended.

The About page always shows the current numbers. At the end of M0, Claude had written about 92% of the counted lines and the starter template the rest.

Licence notices come from `license-checker` (npm) and `cargo-about` (Rust) at build time and are bundled into the About page.

---

## 6. Milestones

Each milestone ends with a usable app.

| # | Milestone | Contents | Done when |
|---|---|---|---|
| **M0** ✅ | Foundations | git setup with the template-first commit, the About page with live AI stats, the operation and undo system, the coordinate module, Vitest tests, a menu bar | The About page shows real numbers, and undo/redo works for a dummy operation |
| **M1** ✅ | Reader complete | Tiles, thumbnails, outline, text selection, search, links, remembered position, password open | A 1,000-page PDF stays smooth, and search finds text in under 1 s |
| **M2** ✅ | Marking and notes | Highlight, underline, strikeout, squiggly, area highlight, colours, notes, Comments panel, Save/Save As/autosave | Marks made here appear identically in Edge and Acrobat |
| **M3** ✅ | Pen | Pen, highlighter pen, eraser, presets, pressure and smoothing, palm rejection, lasso | Writing with a Surface pen has no visible lag |
| **M4** ✅ | Text, images, signatures | Text box, typewriter, sticky notes, image insert, signatures, stamps, callouts | A paper form can be filled in and signed in under a minute |
| **M5** ✅ | Shapes and pages | Shapes, snapping, page organizer, insert/extract/merge/split, crop | 3 PDFs can be merged and reordered without leaving the app |
| **M6** 🚧 | Forms and polish | AcroForm fill and flatten, tabs, command palette, settings, file association, recent files, themes, night reading, presentation mode | Ready for daily use as the default PDF app |
| **M7** 🚧 | Extras | OCR ✅, measuring, compare, read aloud, reading ruler, split view, redaction research, history timeline | Picked from based on what turns out most useful |
| **M8** ✅ | Edit page content | Edit the words already on a page, restyle a line, move, resize and delete images and drawings (§10). All built; checked on Word and Chrome PDFs (Japanese included) and rotated pages. LaTeX, LibreOffice, a real signed PDF, Edge and Acrobat are still to check | A sentence in a Word-made PDF can be reworded and saved, and it looks the same in Edge and Acrobat |
| **M9** 🚧 | Document editing tools | Everything in §2.11, built in this order: links, copy and paste, find and replace, watermark, paragraph reflow, then the rest. Also the planned drag-to-crop, headers and page numbers, field creation and redaction | Each tool works in the desktop app and its result looks the same in Edge |

**Only shipped features appear in the interface** (see §4). Planned tools stay declared in `src/lib/features.ts` with a `comingIn` milestone and planned menu items stay declared in `src/routes/+page.svelte` with a badge, but neither is shown until it ships. `features.ts` is the source of truth for the tools.

**Notes on M1 and M2:**

- Text selection works within one page. Selecting across pages is left for later.
- Saving is a full rewrite (see §3.5).
- Checked in the browser build: 1,000 pages open and jump instantly, search runs while you read, and tiles stay sharp at 800%. Still to check by hand: scrolling smoothness on real hardware, and marks opening in Edge and Acrobat.
- PDFium's `FPDFAnnot_GetColor`/`SetColor` refuse annotations that already have an appearance stream, so the worker uses EmbedPDF's `EPDFAnnot_GetColor`/`SetColor`/`SetOpacity` instead.

**Notes on M3, M4 and M5:**

- Every edit is a standard PDF annotation with an appearance stream, stored as an `AnnotSpec` the worker can write and read back. Undo and restyling remove the annotation and write it again.
- Ink is saved at one width per annotation. Pressure shapes the live stroke only; the saved stroke has no varying width.
- Strokes started within 1.5 s and 60 pt of the last one join it, so a handwritten word is one annotation.
- Images, signatures and stamps are Stamp annotations holding an image, not page content, so they can be moved, resized and deleted. Pictures can't be duplicated yet.
- A callout is a text box plus an arrow line, added in one undo step, because PDFium doesn't draw FreeText callout lines.
- In a FreeText annotation, `/C` is the background colour and the border width comes from `/BS`. A "boxed" text box is a white background with a 1 pt border.
- Text boxes on rotated pages aren't rotated with the page yet.
- Shape recognition and snapping guides are deferred. Shift snaps lines to 15° steps, and polygons close on the first point.
- Deleted pages move to a hidden "trash" document so undo can bring them back with their annotations.
- Crop has *Trim margins* (to the rendered content) and *Reset crop*. There's no drag-to-crop tool yet.
- Checked in the browser build: pen, joining and undo, eraser, highlighter snapping, all shapes, moving and resizing, text box, typewriter, callout, editing text, sticky note, dropped images, signatures, stamps, date stamp, lasso with recolour/duplicate/delete, and the organizer (rotate, duplicate, delete, blank page, reorder, trim, undo). Still to check by hand: insert from PDF, extract, split and merge through the desktop file dialogs, and pen latency on a Surface.

**Changes after testing M3–M5:**

- In the Select tool a finger scrolls the document; a tap still picks annotations and links.
- Double-clicking a word marks it in the marking tools.
- Text boxes have edge handles as well as corner handles, grow to fit their text, and their popover sets size, font, bold, italic, box and alignment.
- Still to check by hand: touch scrolling and tapping on a real touch screen.

**Notes on M6 (in progress):**

- Done: the themes, the command palette (Ctrl+K, every menu command that is available) and recent files (start screen and File menu, desktop app only).
- Done: opening PDFs from Explorer and "Open with" (after installing), and Help → Set as Default PDF App, which opens the Windows setting. Launching the app again brings the running window forward.
- Checked with the debug build: cold start with a path, second launches (also with a relative path), and launches while the unsaved-changes prompt is open.
- Still to check by hand: building the installer, installing it and double-clicking a PDF, and the default-app menu item.
- Done: tabs. Opening a file adds a tab (or switches to it if already open); Ctrl+W closes, Ctrl+Tab and Ctrl+PageUp/PageDown switch.
- Still to check by hand: the Ctrl+Tab and Ctrl+W shortcuts with a real keyboard in the desktop app.
- Each tab has its own PDFium worker. Background tabs keep no rendered pages, so switching renders again, and you return to the start of the page you were on.
- The installed app and `tauri dev` share an identifier, so with the installed copy running, a dev launch hands over to it and exits.
- Done: filling AcroForm fields (text, checkbox, radio, dropdown, list) with undo and Tab order, and exporting a flattened copy.
- Fields are real controls over the page; a value is written when you leave the field, as one undo step.
- JavaScript actions and calculations don't run, and XFA-only forms aren't supported.
- Pages with form fields can't be duplicated. Pages inserted or extracted from a form keep the look of their fields, but may not stay fillable.
- Undoing a page delete in a form restores a copy of the whole document, because re-importing a page disconnects its fields.
- The first value filled in scans every page for the field, which may pause rendering briefly on very large forms.
- On a rotated page the box you type in isn't rotated with the field.
- Still to check by hand: filled forms opening in Edge and Acrobat.
- Recent files have no thumbnails yet.
- Done: Preferences (Edit → Preferences…, Ctrl+,). It sets your name for new comments, highlights and stamps (empty means the Windows account name), the zoom for documents opened for the first time, whether to reopen at the remembered page and zoom, the theme, the three pen presets, and how much memory rendered pages of the document on screen may use (Low, Normal or High: 400 MB, 800 MB or 1.2 GB, so High stays under the 1.5 GB cap in §7).
- Done: setup assistant. It opens on first launch (Help → Setup Assistant… opens it again) and walks through five short screens: welcome, theme, accent colour, your name, and how documents open, then a done screen with Open a PDF…. Every choice applies at once, so the real window behind the card is the preview; theme and accent changes cross-fade where the webview supports view transitions. It sits below the title bar instead of being a modal dialog, so the window can still be moved and closed, and Esc or Skip finishes it. Motion uses only transform and opacity and turns off with reduced motion.
- Done: app icon colours (Preferences → Appearance). Seven colours of the same drawing, Crimson by default, so CaretView isn't mistaken for CaretFlow. The choice applies to every window's icon and, on Windows, the Start menu, desktop and pinned shortcuts that start this program (`src-tauri/src/appicon.rs`). The logo in the title bar has no tile and keeps the theme's colours. The program file itself and the "Open with CaretView" menu entry keep the default. On Linux only the window icon changes.
- Changes apply and are saved at once, with no OK button. Theme and pen presets are still stored where they were, so the View menu and the options bar stay in step with the dialog.
- Checked in the browser build: the name on a new sticky note, Fit page for a new document, a remembered zoom winning over the default, the theme changing, presets and memory saved, and everything kept after a reload.
- Done: back and forward (View menu, Alt+←/→, mouse side buttons). Each tab keeps its own history; scrolling and the page arrows aren't jumps. Moving or deleting pages clears it, because page numbers then point elsewhere.
- Done: printing (File → Print…, Ctrl+P). The worker draws each chosen page as a PNG, encoded off the main thread; the pages go into a print-only part of the window and the system print dialog prints only that. Form values always print; comments, highlights and drawings are optional.
- Printing draws pages as pictures, so text in the printout can't be selected in a "Print to PDF" copy. Very long documents at 300 dpi use a lot of memory while the dialog is open.
- Still to check by hand: printing to a real printer and to "Microsoft Print to PDF" from the desktop app, including a landscape page.
- Done: page labels, read from the PDF with the page sizes. The status bar shows "iii (3 of 10)", thumbnails show the label, and the page box takes a label first, then a page number. Print ranges still use page numbers.
- Done: search options. Whole words skips matches inside longer words (letters and digits in any script count as word characters). "All tabs" runs the same search in every tab's own worker and lists up to 50 hits per other tab.
- Done: Fit Text (View menu, Ctrl+3). A one-off zoom like Fit Page, measured from the content box of the page in view and anchored at the top of the window so the line being read stays put. A blank page falls back to Fit Width.
- Done: link previews. After 300 ms on an internal link, a 380 px strip of the target page appears near the pointer, drawn by the worker's region render at the link's destination. Scrolling or moving off hides it; the last 12 previews per document are kept until the document changes. Mouse only, not touch or pen.
- Done: Copy with Source (Edit menu, Ctrl+Shift+C, quote button on the selection toolbar). Uses the page label and the file name without ".pdf". In `tauri dev` WebView2's developer tools may take Ctrl+Shift+C first; release builds have no developer tools.
- Done: your own page bookmarks (Document → Bookmark This Page, Ctrl+D). Stored in the app by page number for each document, so the PDF isn't changed. After moving or deleting pages, a bookmark keeps its page number and may point at a different page.
- Done: File → Export → Highlights as Anki Flashcards. A tab-separated text file with Anki's file headers (Anki 2.1.54 or later): front is the highlighted text (or the note if nothing is quoted), back is the note with "Document, p. 12", and each card is tagged with the document name. Marks with no text and no note are left out.
- Still to check by hand: importing the file in Anki.
- Done: reopening last session's tabs (desktop app; on by default, Preferences → Opening documents). The list is saved whenever tabs open, close or switch, so a crash keeps it. Missing files are skipped silently. A file opened from Explorer at startup opens after the restored tabs and ends up in front. Tabs without a file path (opened in the browser build) aren't remembered.
- Done: pinch to zoom on touch screens. The viewer handles two-finger touches itself (the scroller allows only panning to the webview) and applies at most one zoom step per frame; sharp pages render when the fingers stop. Checked with simulated touches in the browser build.
- Still to check by hand: pinching on a real touch screen, including while a drawing tool is active.
- Done: note margins (Document → Add Note Margin to This Page / to All Pages). Adds half the page's width on the side shown on the right, whatever the page's rotation, by growing both the media box and the crop box (readers clip the crop box to the media box). Existing content and marks keep their coordinates. Undo restores both boxes; Reset Crop doesn't remove a margin.
- Done: recent files in the taskbar jump list. Each opened file is reported to Windows with `SHAddToRecentDocs`; Windows keeps the Recent list itself for apps registered to open PDFs, so it only works in the installed app.
- Still to check by hand: the jump list after installing.
- Written but not yet run in the desktop app: File → Move Tab to New Window. The new window (label `doc-…`, allowed by the capability) opens the file by path; unsaved changes travel as a recovery copy and open as restored, without their undo history. Only the main window remembers the session. Files from Explorer go to the main window, or to another window once the main one is closed. Exit closes every window, each asking about its own unsaved changes. Settings and theme follow changes made in another window; pen presets and tool options don't until restart. No drag-out yet. Opening a file that is already open in another window opens a second copy (each window only knows its own tabs), and the two copies' saves can overwrite each other.
- Still to check in the desktop app: moving a clean and a changed tab, closing windows, reopening last session's tabs, and the jump list after installing.
- Still to do (so M6 is in progress, not ticked): night reading, presentation mode and the other items still declared as *M6* in `src/routes/+page.svelte` (hidden in the menus until built).
- Checked in the desktop debug build: saving in place with several tabs, and reopening from recent files.

**Notes on OCR (M7, done):**

- Tools → Recognize Text (OCR)…, also in the command palette. It offers the pages without text (or the current page, or a range). Pages that already have text are read for the words in their pictures (diagram labels, screenshots): words lying on the page's own text are left out (`onExistingText` in `layout.ts`, a third of the word's box on existing char boxes), so search never finds a word twice and a second run adds nothing and the languages to read: English, German, French, Spanish, Italian, Portuguese and Dutch are bundled (the accurate `best_int` models, about 13 MB). The computer's language is ticked along with English the first time.
- Each page is drawn at 300 dpi by the PDF worker (capped at 40 megapixels) and read by tesseract.js in one or two Web Workers of its own (LSTM engine, `user_defined_dpi` 300). Its worker, engine (SIMD build, or the plain one where wasm SIMD is missing) and models are copied from `node_modules` to `static/ocr/` by `scripts/copy-ocr.ts` before dev, build, check and test, so nothing is fetched at run time.
- The words are laid over the page as invisible text (render mode 3), one text object per word, stretched to the word's box on the scan and sized from the line's height, with a space after each word but the last on a line (`src/lib/ocr/layout.ts`, `src/lib/pdf/ocrtext.ts`). Helvetica for WinAnsi text, the bundled Plex as an embedded CID font for other letters. Each object carries our id in a `/Span` mark (not `/Artifact`, which screen readers skip), so the run is one undo step that removes exactly its objects. Very low-confidence words without letters or digits (specks, rules, photos) are dropped.
- Stop keeps the pages already read and adds those. Off for documents that don't allow modifying.
- "Pages without text" counts body text only: text marked as an artifact (our watermarks, page numbers and Bates numbers, and Acrobat's) doesn't count, so a stamped scan can still be read. Text inside form XObjects counts.
- Checked in the browser on the production build (`vite preview`) as well as the dev server. Still to check by hand: OCR in the desktop app (its CSP; tesseract.js's only `Function(...)` calls are fallbacks for when `globalThis` is missing), and on real scans (noise, grey paper, slight skew, phone photos): the tests use clean renders.
- Reading pictures on text pages was checked on a 9-page born-digital study sheet whose diagrams are images: 284 words added on 7 pages, the diagram labels became searchable, hits on the real text stayed the same, a second run adds nothing, undo restores the counts.
- Tested end to end in Vitest (`ocrtext.test.ts`): a Word page rasterised to a scan reads back word for word, search hits cover the printed words, the page renders identically, the text survives save and reopen, undo removes every object, and the same on a scan stored sideways with /Rotate 90. Checked in the browser build: OCR on a two-page scan, search, undo, redo; no request leaves the app.
- Not done yet: automatic straightening of skewed scans (deskew, listed under M9), detecting pages scanned upside down, languages beyond the bundled seven, and redoing OCR on pages that already have a text layer.
- The search panel now searches again when a page's text changes (OCR, Edit Text, watermarks, their undo); before, its list went stale until the query changed.

**M9 still to build** (tick off here as each one lands):

- [x] Paragraph reflow: edit a whole paragraph and re-wrap its lines
- [ ] More text styling for page text: colour, size, underline, strikethrough
- [x] Add new text to the page itself (not as an annotation)
- [ ] Format painter: copy one annotation's style onto others
- [ ] Bulleted and numbered lists in text boxes
- [ ] Group and lock annotations
- [ ] Table of contents page made from the outline
- [ ] Shrink file size (recompress images, drop unused objects)
- [ ] Markdown to PDF
- [ ] Straighten scanned pages (deskew)
- [ ] Drag-to-crop pages
- [ ] Create form fields
- [ ] Redaction (removes the content underneath, not just covers it)
- [ ] Check by hand in the desktop app: printing a booklet double-sided, Replace Picture, Ctrl+V pasting annotations

Done so far: paragraph reflow, new page text, links, copy and paste, find and replace, watermarks, page numbers/headers/Bates, 2 or 4 pages per sheet and booklets, document properties and attachments, remove hidden data, text export, align and distribute, replace picture, resize to A4 or Letter.

**Notes on M9 (in progress):**

- Done: paragraph reflow (Edit Text → right-click a line → Edit Paragraph, or Shift+double-click). Paragraphs are inferred (`src/lib/edit/paragraphs.ts`): consecutive level lines of one font, size, colour and style at a steady leading, sharing a left edge (the first may be indented up to 4 em); a list item starts its own. The editor shows the text wrapped to the paragraph's width; Enter applies, Shift+Enter forces a line break. The worker (`planReflow` in `pageobjects.ts`) measures words in the line's own font between two x's (so side bearings and spaces count), wraps greedily, and turns the edit into ordinary line ops applied as one batch and one undo step: each existing line gets its new text (empty for lines no longer needed), and extra lines are added below in the last line's look at the same leading, then filled in. All font choices go through Edit Text's `applySetLineText`, deciding from the whole paragraph's text so no single line falls back alone.
- Done: new text on the page itself (Edit Text → double-click an empty spot, type, Enter). One text object (`addPageText`) in the standard font closest to the nearest line's look, at its size and colour (12 pt black Helvetica on a page without text), level as the page is shown; text outside Windows-1252 goes into the bundled Plex, embedded. It is then ordinary page text, so Edit Text changes, restyles or deletes it. One undo step. Checked in the browser build on the Word fixture: add, edit, undo; covered by tests in `reflow.test.ts` (rotated page, Polish letters).
- Reflow on subset fonts (checked on the Word fixture in `reflow.test.ts`): words are measured as one advance of themselves (a word twice less once, so no probe letter the subset may lack), the space from the paragraph's own printed width (subsets like Word's have no space glyph), and the font's known letters are read once before any line changes, so a letter moved up from a lower line doesn't look missing and force a fallback. Word writes a line's trailing space as a separate whitespace-only object that isn't part of the line; an edit leaves it where it was (invisible), and paragraph detection steps over such objects.
- Limits of paragraph reflow: justified paragraphs come out ragged-right; paragraphs with mixed styles inside are separate lines and aren't offered; only level text on upright pages; lines whose objects are stored interleaved are refused; extra lines don't push the text below down (the editor warns when they would run into it); the preview's wrap uses the browser's font, so the result can break a word earlier or later.
- Checked in the browser build: a three-line Times paragraph made longer (two lines added) and undone, Shift+double-click, the overlap warning. Covered by tests (`reflow.test.ts`): longer, shorter, undo, redo, save and reopen, refusals.

- Fixed: Edit Text kept a line's font only while every letter typed was already in the PDF's embedded subset; one new letter switched the whole line to Helvetica/Times/Courier. Now the same font installed on the computer is used: `src-tauri/src/fonts.rs` lists installed TrueType fonts by the names inside them (Windows and Office cloud fonts such as Aptos, macOS and Linux font folders; `.ttc`, CFF `.otf`, fonts over 12 MB and fonts whose licence forbids embedding are skipped), `src/lib/edit/sysfonts.ts` matches the PDF's font by PostScript stem (so Arial Bold, not Arial Black), and the worker embeds each face once per document as a CID font. Turning bold or italic on uses the real face when installed instead of faking it. Cost: the whole font file is embedded, typically 0.3-1 MB per face used. Only when the font isn't installed does the old fallback apply. A face stays in the file after its edit is undone. The browser build has no installed-font access and keeps the old behaviour.

- Done: links (Content → Link). Drag a box (or click for a line-sized one), type a web address or a page ("12", "p. 12", "page iv"); click an existing link to change or remove it. Each is one undo step (`setLink`: remove and/or add). Links are borderless `/Link` annotations with a URI or GoTo/XYZ action (`src/lib/pdf/linkannots.ts`). Changing a link from another app rewrites it, so its border style and quad points aren't kept. Plain-text web addresses are shown but can't be edited, since they aren't annotations.
- Checked in the browser build: add, edit to a page, undo, remove.
- Done: copy and paste of annotations (Edit menu; Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+Shift+D to duplicate). Copies are kept in the app as full descriptions with their pictures, so they paste into other pages and other tabs; the system clipboard gets a short text, so a picture copied later wins and one copied earlier doesn't. Pasting onto the page it came from moves each paste 12 pt down and right, kept on the page; text markup keeps its place. Page content objects (M8) can't be copied yet.
- Checked in the browser build: copy, paste from the menu, duplicate, the Comments panel count. Still to check in the desktop app: Ctrl+V's paste event.
- Done: find and replace in the page text (Search panel, the pen button opens the Replace row). It lists every line it would change first, with a tick box each, then makes the chosen changes as one undo step through Edit Text's line edits. Matching follows the search options; with Match case off a capitalised or all-caps match keeps its case. Matches that run across two lines can't be replaced and are counted. Asks Edit Text's experimental notice first.
- Checked in the browser build: replace on the Word fixture, its spacing, undo.
- Done: watermarks (Document → Add Watermark…). Text in a standard font, or a picture, with colour, opacity, size (share of the band across the page), angle and "behind the content", on all, the current or chosen pages, with a live preview. Drawn as page content marked `/Artifact` with Subtype `/Watermark` as Acrobat does, plus our id, so undo removes exactly those objects (`src/lib/pdf/watermark.ts`). Rotated pages get it upright as seen. A picture's opacity goes into its own alpha. There is no "remove watermarks" for watermarks made by other apps yet.
- Checked in the browser build: text watermark, preview against result, undo.
- Done: page numbers, headers and footers, and Bates numbers (Document → Page Numbers, Headers and Bates…), which also covers §2.7's "Page numbers and headers". Six positions along the top and bottom edges, each a template with {page}, {pages}, {label}, {date}, {file} and {bates} (prefix, start, digits, suffix; it counts on across the chosen pages). Drawn as page content in a standard font, marked as Header or Footer artifacts with our id, along the shown edges of rotated pages; one undo step.
- Checked in the browser build: Bates number on the Word fixture.
- Done: 2 and 4 pages per sheet and booklets (Document → Pages → Save … per Sheet / Save as Booklet…), saved as a new PDF on A4 or Letter (whichever the document uses). Booklets are in saddle-stitch order, padded with blanks to a multiple of four. Annotations aren't carried onto the sheets (PDFium's ImportNPagesToOne draws page content only): flatten first to keep them.
- Not yet checked by hand: printing a booklet double-sided.
- Done: Document Properties (File menu), which also covers §2.9's "Properties": edit title, author, subject and keywords; attach files, save them out, remove them; and "Remove hidden data", which clears the Info metadata and every attachment in one undo step. Limits, said in the dialog: the XMP copy of the metadata and document scripts can't be removed with PDFium's calls. Old revisions go anyway, since saving rewrites the file (except signed PDFs, saved as an update).
- Checked in the browser build: editing the title, Remove hidden data on the Word fixture. Attaching is covered by tests (the browser build can't pick files from a script).
- Done: export the document's text (File → Export → Text as Markdown… / Plain Text…). Lines are joined into paragraphs by their spacing, lines clearly larger than the body text become headings (three levels), bullets and numbered items become list items, and words hyphenated at a line end are joined. Columns and tables come out in line order, not as tables. Pages without text (scans) need OCR first.
- Checked in the browser build: the Word fixture exports as a heading and two paragraphs.
- Done: align and distribute (the lasso group's toolbar → align button): left, centre, right, top, middle, bottom, and space evenly across or down (three or more; the outermost stay put). Worked out on screen, so "left" means left on a rotated page too. One undo step. The group's Duplicate now uses copy and paste, so pictures duplicate too.
- Done: Replace Picture… (right-click a picture): the new picture fits inside the old one's box, centred, keeping its own proportions; note, replies and opacity carry over.
- Checked in the browser build: align left on two rectangles. Replace Picture needs the file picker, so it's covered by the existing setAnnot image path rather than a click-through.
- Done: page size conversion (Document → Pages → Save Resized to A4… / Letter…), a copy with every page scaled to fit and centred, the paper turned to match most of the pages. Each page is placed as a Form XObject (`resize.ts`); FPDF_ImportNPagesToOne can't be used because with a 1 × 1 grid PDFium copies pages unchanged. Rotated pages keep their /Rotate on a turned sheet. Annotations aren't carried over, as with N-up.
- Checked in the browser build: the A4 Word fixture saved as Letter opens at 8.5 × 11 in with its text in place.

---

## 7. Quality bar

- **Performance budgets.** These are targets, checked by hand on real hardware. No automated test enforces them; only the bitmap cache's memory cap is covered by a unit test (`src/lib/pdf/cache.test.ts`):
  - main-thread work per scroll frame under 4 ms
  - a preview appears within 50 ms of a page scrolling into view
  - a sharp page within 150 ms of scrolling stopping
  - pen input-to-pixel delay under 1 frame
  - opening a 100 MB PDF in under 1.5 s
- **Unit tests (Vitest):** coordinate maths for all four rotations, the operation log and undo, the bitmap cache, and the AI-stats script.
- **Round-trip tests:** create every annotation type, save, reopen in PDFium and check it. Also check by hand in Edge and Acrobat once per milestone.
- **Render snapshots:** a small set of tricky PDFs (rotated pages, odd crop boxes, CJK text, transparency, forms) compared against reference images.
- **Contrast:** `src/lib/ui/theme.test.ts` reads the palette in `src/app.css` and checks input borders (3:1) and error text (4.5:1) in every theme.
- **Memory:** caches are capped. A 2,000-page document must stay under 1.5 GB.

---

## 8. Risks and open questions

| Risk | Plan |
|---|---|
| **Appearance streams.** Some PDF readers ignore annotations that have no appearance stream | PDFium creates them for most annotation types. For ink and free text we write our own and test in Edge and Acrobat at M2 |
| **Fonts in text boxes.** Non-Latin text needs an embedded font | Use the standard fonts for Latin text; other text is drawn with the outlines of the bundled IBM Plex Sans (see §11) |
| **True redaction.** PDFium has no ready-made "remove the content under this box" | Research in M7: remove text objects and clip images in that area, then re-check with text extraction. Until it's proven, the feature is labelled "cover only", never "redact" |
| **Writing encryption.** PDFium can't write encrypted PDFs | P2: add `qpdf` (Apache-2.0) on the Rust side for password protection |
| **WASM memory.** About 4 GB at most per worker | Load very large files from disk in pieces through a Rust command instead of copying the whole file into memory |
| **Edits while several render workers run** | One owner worker holds the editable document and sends its changes to the render workers. Fall back to a single worker if they drift apart |

**Known risk: Move Tab to New Window.** Each window only knows its own tabs, so a file open in two windows opens as two copies whose saves can overwrite each other.

---

## 9. Not planned

- **Reflowing paragraphs live.** Edit Paragraph (M9) re-wraps a paragraph when the edit is applied; re-wrapping as you type is not planned, because a PDF has no paragraphs, only positioned lines, and the preview uses the browser's font, not the PDF's.
- Cloud sync, accounts, collaboration.
- An iPhone and iPad app. Android has one since 0.5.0 (§12).

---

## 10. Editing page content (M8)

The one place the app changes what a page is made of, rather than adding an annotation on top. Plan: [docs/superpowers/plans/2026-12-09-pdf-content-editing.md](docs/superpowers/plans/2026-12-09-pdf-content-editing.md).

**What it does**

| Feature | Detail | Priority | Status |
|---|---|---|---|
| Edit text | The *Edit Text* tool (key X, also in the Edit menu and the command palette) outlines the lines of text on a page. Click one, retype it in place, press Enter. Empty text deletes the line. In that tool, right-clicking a line offers *Edit This Text* | P0 | ✅ |
| Keeps the look | The line keeps its font, size, colour and position. When the font can't draw a new character (a subset-embedded font without it), the whole line switches to the closest standard font, and says so | P0 | ✅ |
| Text style | Change a line's colour and size from the tool panel (ink swatches or a custom colour; size in points, 4 to 200). Quick changes to one line undo as one step | P1 | ✅ |
| Bold and italic | **B** and **I** in the tool panel, or Ctrl+B / Ctrl+I on the selected line or while typing in it. On is drawn in the line's own font (outlines stroked in the fill colour; a 12° slant), so it works for any script the font has. Off on a faked style takes it away; off on a real bold or italic face switches the line to the closest standard font | P1 | ✅ |
| Inline formatting | While typing in a line, **bold**, *italic*, ***both*** and `code` style part of it, the way chat and Markdown write it; Ctrl+B / Ctrl+I wrap the selected words in the markers (or take them off), and with nothing selected toggle the whole line. On Enter the markers go and each stretch is drawn as its own object along the baseline: code in Courier (Markdown's monospace), bold and italic in the line's font as above. A backslash keeps a marker literal; page text that would read as markup opens escaped | P1 | ✅ |
| Keeps the spacing | A gap between two text objects counts as a space only when it is at least half the font's own space, measured between advance boxes (not glyph outlines, whose side bearings looked like spaces). An edit starts at the run where the words first change: every run before it keeps its exact position, and the rest of the line is redrawn after the new text (left in place, it would be run into or leave a hole) | P0 | ✅ |
| Move, resize, delete | Images and drawings on the page get the same handles as annotations | P1 | ✅ |
| Safe | Warns before changing a signed document, and is off for documents that don't allow modifying | P0 | ✅ |
| Undo | Every change is one undo step | P0 | ✅ |

**How it works.** PDFium's page-object API (read text objects, `FPDFText_SetText`, `FPDFPage_GenerateContent`) in the worker, behind new edit operations. Runs of text on one baseline are grouped into editable *lines* on the main thread by a pure module. Removed objects are kept in a worker-side trash so undo puts back the original, font and all.

**Limits, stated up front.** No reflow; a longer line is not wrapped and may overlap what is next to it. Standard-font fallback covers Western European text only; other scripts are refused with a message until system-font embedding is added. An embedded font can print a character that PDFium can't write back into it (seen with 日 in a Chrome-made Japanese PDF); the line editor finds out only when Enter is pressed, and the edit is refused naming that character. Scanned pages have no text objects, so the tool says so. Text inside form XObjects is not editable in the first version; double-clicking it says so. An edit rewrites the runs from the first changed one to the end of the line as one text object in the first of them's font, colour and size; a style change (colour, size, bold, italic) rewrites the whole line that way. Inline formatting is drawn one object per styled stretch, with the spaces between stretches left as gaps; reopened, each stretch in another font or style is a line of its own (lines group runs of one look). Underline and strikethrough are not offered: they would be separate path objects that a later edit of the line doesn't know to move or remove; the Underline and Strikeout markup tools (U, K) cover them as annotations. If the grouping merged a neighbouring run into the line (a word in another colour, say), editing or restyling the line gives that run the line's look too; Ctrl+Z puts it back.

**Done when:** a sentence in PDFs made by Word, LaTeX and Chrome can be reworded; saved files open identically in Edge and Acrobat; Ctrl+Z restores the exact original; signed and locked documents are handled as described above.

---

## 11. Deferred from QA 10 Dec 2026

Found in the 10 Dec review. Done on branch `fix/qa-2026-12-10`:

- **Screen-reader text layer.** Every mounted page has a hidden region of its text, one paragraph per line, built when the browser is idle.
- **Freeing worker memory.** `History` reports the operations it lets go of (`onDiscard`); the worker frees the deleted pages, snapshots, kept text objects and stamp pictures that only those named (`edit/resources.ts`). Each deleted page now has its own small trash document, so one can be closed alone.
- **Unicode text boxes.** Text outside WinAnsi is drawn with the outlines of the bundled IBM Plex Sans (OFL, `src/lib/pdf/fonts/`): Latin, Cyrillic and Greek. See `unicodetext.ts` for why outlines (FreeText refuses `FPDFAnnot_AppendObject`; `EPDFAnnot_SetAppearanceFromPage` loses an embedded font). About 600 bytes a character; moving a box no longer rebuilds it.
- **Incremental save for signed PDFs** (§2.10, §3.5).
- **Named destinations, bookmarks and links to deleted pages.** A page delete records them with their exact view and undo aims them at the restored page again (`pagerefs.ts`).
- **/IRT replies and pop-ups.** They go with their annotation and come back on undo.
- **A deleted annotation's text stayed in the saved file.** Removal now uses `EPDFPage_RemoveAnnot`, which drops the dictionary of an annotation made this session.
- **Fake-bold.** An edit finds the overprinted copy by shape (PDFium's text reading drops it), removes it with the line and draws the new text twice.
- **TJ kerning gap read as a space.** Inside one object a gap counts as a space only when it is at least half the font's own space.
- **Text inside form XObjects.** Still not editable, but double-clicking it now says why.

Still open:

- **Splitting a line still measures between glyph outlines.** Spaces are now read between advance boxes, but whether two runs are one line or two (a gap of 0.6 em) is still decided on outlines, so a wide side bearing can split a line early (Helvetica "1" then "1" half an em apart become two lines). Same fix as for spaces; left alone because it changes which runs an edit takes.

- **Editing text inside form XObjects.** Needs editing the form's own content stream (`FPDFFormObj_*` can read objects but there is no generate-content call for a form).
- **Clipped text can spill after an Edit Text change.** PDFium's `FPDFPage_GenerateContent` drops the clip path of every text object on the page, and `FPDFPageObj_GetClipPath` reports none for text, so a clip can be neither read nor written back. Needs content-stream patching.
- **Form fields with non-Latin text.** Widget appearances are generated from `/DA` alone, so the bundled font can't be used there; such values are still refused.
- **Unicode text box limits.** Bold and italic are faked from the regular weight; CJK is refused (Plex has none); `/DA` still names Helvetica, so a reader that redraws the box shows it in Helvetica. A restyle still leaves the old appearance stream (without its text) in the file.
- **Old-style named destinations.** Entries in the catalog `/Dests` dictionary (PDF 1.1) can't be removed with this PDFium, so after a page delete they point nowhere until undo. `/Names` tree entries are removed.

---

## 12. Android (0.5.0)

Design: [docs/superpowers/specs/2026-12-22-android-design.md](docs/superpowers/specs/2026-12-22-android-design.md). One page serves every platform; `src/lib/platform.ts` says what applies.

- **Phones** (narrower than 700 px) have the tools at the bottom, options in a strip above them, menus and options as sheets, and panels over the page. **Tablets** keep the tool rail and panels at the sides. The parts are in `src/lib/touch/`.
- **Fingers:** one finger scrolls or uses the tool, two fingers always move and zoom, a long press selects a word or opens the menu, a tap hides the bars, a double tap zooms.
- **Files** are `content://` links. `CaretViewPlugin.kt` asks for them, `src-tauri/src/android.rs` reads and writes them. A write can't be atomic there, so the recovery copy holds the new version until the document does.
- **Android ends apps in the background**, so unsaved work is stored when the app is hidden and comes back without a question. At most three documents stay loaded.
- **Not on Android:** several windows, the update check, the icon colour picker, setting the default app.
- **Releases** hold one APK for 64-bit ARM. It must always be signed with the same key: Android refuses an update signed with another.
- **Pictures in the launcher** come from `scripts/make-icons.ts`, like the desktop ones.

Still open: pen pressure and palm rejection need a try on a tablet with a real pen; the Play Store; iPhone and iPad.
