# PDF Reader

A desktop PDF reader and basic editor. It's built for smooth scrolling.

**Stack:** Tauri 2 (Rust shell, WebView2 on Windows), SvelteKit + Svelte 5 + TypeScript, and PDFium compiled to WebAssembly (`@embedpdf/pdfium`), which runs in a Web Worker.

## Run it

```powershell
npm install
npm run tauri dev      # desktop app
npm run dev            # browser only, at http://localhost:1420 (uses a file input instead of native dialogs)
npm run tauri build    # installer in src-tauri/target/release/bundle
npm test               # unit tests (Vitest)
npm run check          # type-check
```

AI agents: read [AGENTS.md](AGENTS.md) first. [PLAN.md](PLAN.md) has the full feature plan and milestones.

## How smooth scrolling works

| Piece | File |
|---|---|
| PDFium runs in a worker with a priority queue of render jobs that can be cancelled. It returns `ImageBitmap`s by transfer, without copying. | `src/lib/pdf/pdfium.worker.ts` |
| Promise API for the main thread: `open`, `render`, `cancel`, `save` | `src/lib/pdf/engine.ts` |
| Memory-bounded LRU caches of bitmaps: about 160 MB of previews and 384 MB of sharp pages | `src/lib/pdf/cache.ts` |
| Virtualized continuous scroll, low-res-then-sharp rendering, zoom anchored to the cursor | `src/lib/Viewer.svelte` |
| Native open/save dialogs, raw-byte file IO (no JSON), drag and drop | `src/lib/files.ts`, `src-tauri/src/lib.rs` |

- **Scrolling is native.** The UI thread never renders. It only blits finished bitmaps into canvases.
- **Only pages within about one screen of the viewport** exist in the DOM.
- **Each page first gets a preview** at 0.5 px/pt, which takes about 8 ms. During fast flings (over 3000 px/s) only previews are requested. Sharp bitmaps are requested once scrolling slows or stops.
- **Zooming stretches the existing bitmaps immediately** and re-renders them in the background. Bitmaps are capped at 16 MP each, so above roughly 400% zoom they start to blur. Tiling is the fix (see the roadmap).
- **Off-screen work is cancelled** when pages scroll away or the zoom changes.

## Shortcuts

Ctrl+O open · Ctrl+Shift+S save a copy · Ctrl+Z / Ctrl+Y undo/redo · Ctrl+= / Ctrl+− zoom · Ctrl+0 fit width · Ctrl+wheel zoom at the cursor

## Roadmap

1. Viewer: tiled rendering at high zoom, a thumbnail sidebar, text selection and search (`FPDFText_*`), and a pool of two or three render workers.
2. Editing: highlight, ink, text-box and shape annotations (`FPDFAnnot_*`), form filling (`FORM_*`), and rotating, deleting and reordering pages (`FPDFPage_*`). Saving already goes through `PDFiumExt_SaveAsCopy`.
3. Polish: tabs, recent files, and registering as the `.pdf` handler (`bundle.fileAssociations`).

To make a 300-page test PDF: `node samples/make-test-pdf.mjs samples/test-300-pages.pdf`
