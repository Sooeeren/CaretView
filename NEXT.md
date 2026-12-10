# Next session

Where work stopped on 5 Dec 2026, with later notes below. PLAN.md is the current status: M6 is still in progress (night reading, presentation mode), M8 (Edit Text) is built and waits for hand checks, and the 10 Dec QA leftovers are in PLAN.md §11. HANDOFF-M8.md has the M8 detail.

## Done

- Earlier on 5 Dec: the three requests from testing M3–M5, double-click fixes, and from M6 the command palette, recent files, form filling and flattened export, the `.pdf` file association, and tabs.
- Later on 5 Dec: Preferences (Edit → Preferences…, Ctrl+,): your name for comments, default zoom, reopening where you left off, theme, pen presets and memory for rendered pages.

- 8 Dec: the A2 redesign (PLAN.md section 4). It brings a new palette and bundled IBM Plex, tabs and search in the title bar, the tool options docked beside the tool rail, page and zoom in the status bar, underlined side panel tabs, a start page instead of the centred card, and no planned-feature badges in the UI. It was checked in the browser preview only, in light and dark and in a narrow window.

## Next

Working through 14 features the user approved on 5 Dec (one commit each):

- Done: back/forward, printing, page labels, search options, fit text, link preview, copy with source, page bookmarks, Anki export, reopen last session, pinch zoom, note margins, jump list, move tab to new window.
- Not yet run in the desktop app (the user stopped the build on 5 Dec; build another time): reopening last session's tabs, move tab to new window, and the jump list. Start with `npm run tauri dev` (stop the browser preview first: both use port 1420). Test files can be opened by running `src-tauri/target/debug/pdf-reader.exe <path>` while the app is open.

Then the rest of M6: night reading, presentation mode, other page layouts, document properties, bookmark editing, annotation layers, image export, keyboard shortcuts help, and anything else still marked *M6* in the menus.

## To check by hand

In the desktop app (`npm run tauri dev`), first:

- The A2 title bar. Dragging the window by the empty part of the bar and double-clicking it to maximize. Tabs, the + button and the search field should not drag. Also check the window buttons, and that IBM Plex loads (no fallback font).

- That it builds at all: the capability now allows `doc-*` windows and creating windows, which is only checked at build time.
- Move Tab to New Window with a saved tab and with a changed one; closing windows; Exit with two windows open.
- Reopening last session's tabs on the next start.
- After building and installing: the jump list, double-clicking a PDF, and Help → Set as Default PDF App.

With a real keyboard, mouse and touch screen:

- Ctrl+Tab, Ctrl+W, Ctrl+, , Ctrl+P, Ctrl+3, Ctrl+D and Ctrl+Shift+C (in `tauri dev` the developer tools may take Ctrl+Shift+C first), and the mouse's back/forward buttons.
- Pinching on a touch screen, also with a drawing tool active; touch scrolling and tapping.

Output in other programs:

- Printing to a real printer and to "Microsoft Print to PDF", including a landscape page. Check that neither the app's Print dialog nor its dark backdrop shows in the printout.
- Importing the Anki flashcards file into Anki.
- Filled forms and marks in Edge and Acrobat.

## Working on this machine

The default Rust toolchain (`gnullvm`) has no linker. Use MSVC:

```powershell
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'; npm run tauri dev
```

The same prefix works for `npm run tauri build`. For Rust checks, run `cargo +stable-x86_64-pc-windows-msvc fmt` (or `build`, `test`) in `src-tauri/`.

`.claude/launch.json` starts `npm run dev` for the browser preview. To open a PDF there without a file dialog, set a `File` on the hidden `input[type=file]` and dispatch `change`.

## AI attribution

Fifteen commits from 5 Dec went out without their `Co-Authored-By` trailer: twelve by Claude Sonnet 5.5 (`bc278f2` to `4774fb7`) and three by Claude Opus 5.5 (`2420236` to `e6fb605`). They are listed under `missingTrailers` in `ai-authors.json`, so the About page counts them correctly. Every commit must carry the trailer from now on.
