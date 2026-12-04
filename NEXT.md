# Next session

Where work stopped on 5 Dec 2026. PLAN.md has the details under M6.

## Done this session

- The three requests from testing M3–M5: touch scrolling in Select, double-click to mark a word, and easier text box editing.
- Fixed double-clicks, which had never worked (word and line selection, editing text boxes).
- M6: command palette, recent files, form filling and flattened export, opening PDFs from Windows with the `.pdf` file association, and tabs.
- Formatted the Rust code with rustfmt.

## Next

Settings (not started; suggested, not yet confirmed): author name for comments, default zoom, theme, pen presets, memory limits.

Then the rest of M6: night reading, presentation mode, other page layouts, document properties, bookmark editing, annotation layers, image export and anything else still marked *M6* in the menus.

## To check by hand

- Ctrl+Tab and Ctrl+W with a real keyboard in the desktop app.
- Filled forms and marks in Edge and Acrobat.
- Touch scrolling and tapping on a touch screen.
- Building the installer, installing it, double-clicking a PDF, and Help → Set as Default PDF App.

## Working on this machine

The default Rust toolchain (`gnullvm`) has no linker. Use MSVC:

```powershell
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-msvc'; npm run tauri dev
```

The same prefix works for `npm run tauri build`. For Rust checks, run `cargo +stable-x86_64-pc-windows-msvc fmt` (or `build`, `test`) in `src-tauri/`.

## AI attribution

This session's commits (Claude Sonnet 5.5) have no `Co-Authored-By` trailer, although AGENTS.md asks for one, because the session's instructions ruled it out. The About page therefore counts those lines as human-written.
