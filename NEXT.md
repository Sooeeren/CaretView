# Next session

Where work stopped on 5 Dec 2026. PLAN.md has the details under M6.

## Done

- Earlier on 5 Dec: the three requests from testing M3–M5, double-click fixes, and from M6 the command palette, recent files, form filling and flattened export, the `.pdf` file association, and tabs.
- Later on 5 Dec: Preferences (Edit → Preferences…, Ctrl+,): your name for comments, default zoom, reopening where you left off, theme, pen presets and memory for rendered pages.

## Next

Working through 14 features the user approved on 5 Dec (one commit each):

- Done: back/forward, printing, page labels, search options, fit text, link preview, copy with source, page bookmarks, Anki export, reopen last session, pinch zoom, note margins, jump list, move tab to new window.
- Not yet run in the desktop app (the user stopped the build on 5 Dec; build another time): reopening last session's tabs, move tab to new window, and the jump list. Start with `npm run tauri dev` (stop the browser preview first: both use port 1420). Test files can be opened by running `src-tauri/target/debug/pdf-reader.exe <path>` while the app is open.

Then the rest of M6: night reading, presentation mode, other page layouts, document properties, bookmark editing, annotation layers, image export, keyboard shortcuts help, and anything else still marked *M6* in the menus.

## To check by hand

- Ctrl+Tab, Ctrl+W, Ctrl+, and Ctrl+P with a real keyboard in the desktop app, and the mouse's back/forward buttons.
- Printing to a real printer and to "Microsoft Print to PDF", including a landscape page.
- In the desktop app, Preferences shows your Windows name as the default author.
- Filled forms and marks in Edge and Acrobat.
- Touch scrolling and tapping on a touch screen.
- Building the installer, installing it, double-clicking a PDF, and Help → Set as Default PDF App.

## Working on this machine

The default Rust toolchain (`gnullvm`) has no linker. Use MSVC:

```powershell
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'; npm run tauri dev
```

The same prefix works for `npm run tauri build`. For Rust checks, run `cargo +stable-x86_64-pc-windows-msvc fmt` (or `build`, `test`) in `src-tauri/`.

`.claude/launch.json` starts `npm run dev` for the browser preview. To open a PDF there without a file dialog, set a `File` on the hidden `input[type=file]` and dispatch `change`.

## AI attribution

Fifteen commits from 5 Dec went out without their `Co-Authored-By` trailer: twelve by Claude Sonnet 5.5 (`bc278f2` to `4774fb7`) and three by Claude Opus 5.5 (`2420236` to `e6fb605`). They are listed under `missingTrailers` in `ai-authors.json`, so the About page counts them correctly. Every commit must carry the trailer from now on.
