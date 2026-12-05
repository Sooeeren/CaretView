# Next session

Where work stopped on 5 Dec 2026. PLAN.md has the details under M6.

## Done

- Earlier on 5 Dec: the three requests from testing M3–M5, double-click fixes, and from M6 the command palette, recent files, form filling and flattened export, the `.pdf` file association, and tabs.
- Later on 5 Dec: Preferences (Edit → Preferences…, Ctrl+,): your name for comments, default zoom, reopening where you left off, theme, pen presets and memory for rendered pages.

## Next

The rest of M6: night reading, presentation mode, other page layouts, document properties, bookmark editing, annotation layers, image export, keyboard shortcuts help, and anything else still marked *M6* in the menus.

## To check by hand

- Ctrl+Tab, Ctrl+W and Ctrl+, with a real keyboard in the desktop app.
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

The commits from 5 Dec (Claude Sonnet 5.5, then Claude Opus 5.5 for Preferences) have no `Co-Authored-By` trailer, although AGENTS.md asks for one, because the session's instructions ruled it out. The About page therefore counts those lines as human-written, and neither model has an entry in `ai-authors.json`.
