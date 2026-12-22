# CaretView on Android: design and plan

**Why.** 0.5.0 should also be a real, usable Android app built from this repository: open a PDF,
read, mark up, fill in, save, reopen, on a phone or a tablet.

**Agreed (22 Dec 2026).** On phones the tools sit at the bottom, with the active tool's options
right above them (layout A). The Android application id is `io.github.sooeeren.caretview` and can
never change after the first release. The desktop identifier stays `com.local.pdfreader`, so
nobody's data moves. Distribution is a signed APK on GitHub.

**Not in 0.5.0:** the Play Store, an in-app updater, several windows, changing the icon's colour
on Android (the launcher icon is always Crimson), iOS.

## Approaches

| Question | Considered | Chosen, and why |
|---|---|---|
| Phone layout | A tools at the bottom; B page only, with a pen button; C the desktop's rail | A: one tap to every tool, near the thumb |
| Files | "All files access" and paths, as CaretFlow; Android's own picker and `content://` links | The picker: a PDF reader has no reason to see every file |
| Interface | A second page for touch; the same page with other chrome | The same page: every feature stays shared, only bars, sheets and gestures differ |
| Printing | `window.print()`; handing Android the PDF | The PDF: the WebView can't print by itself |

## How it works

- **Platform.** `src/lib/platform.ts` says `isDesktop`, `isAndroid` and `touchUi`. Desktop-only
  plugins (single instance, updater, process, window state) are neither compiled nor permitted on Android.
- **Files.** A small Kotlin plugin opens Android's pickers with lasting access, takes "Open with" and
  Share, and hands Rust a file descriptor, so a large PDF is never copied through JSON. The page can't
  send raw bytes to Rust on Android (Tauri limitation), so saves go over in base64 pieces.
- **Saving safely.** A `content://` file can't be replaced in one step. The new bytes are first stored
  as the recovery copy with a "writing" marker, then written to the document, then the marker and
  copy go. If Android kills the app in between, the next start restores them.
- **Read-only files.** When the other app gave no write access, Save becomes Save As. Files without
  lasting access stay out of Recent and out of the saved session.
- **Identity.** `content://` links are case-sensitive and have no readable name, so the display name is
  remembered beside them (`src/lib/docnames.ts`).
- **Leaving the app.** Unsaved work is written to its recovery copy as soon as the app is hidden, and
  restored without a question next time.
- **Tabs.** Each open tab has its own PDFium worker. Android keeps at most three; others "sleep" and
  open again when tapped.
- **Touch.** Long press selects a word, handles extend the selection. One finger scrolls (or draws, in
  a drawing tool), two fingers always move and zoom. After a pen has been used, fingers only scroll.
- **Layout.** Under 700 px wide: top bar, page, options strip, bottom tools. Wider (tablets, a phone on
  its side): top bar with the desktop's rail and panels, larger. Tapping the page hides the bars.
- **Back** closes the topmost thing (menu, dialog, sheet, panel, tool), then leaves the app.
- **Memory.** Page pictures get 120, 240 or 400 MB instead of 400, 800 or 1200.

## Plan

1. Android project with the final id, desktop code gated, desktop still builds.
2. Kotlin plugin, `android.rs`, `files.ts`: open, edit, save, reopen on the emulator.
3. Sessions, recents, recovery, sleeping tabs.
4. Phone and tablet chrome, sheets, dialogs, setup assistant.
5. Selection by touch, two-finger gestures, Back, keyboard, printing, sharing.
6. Launcher icon from `scripts/make-icons.ts`.
7. Test a signed release build on the emulator at phone and tablet size; desktop checks.
8. Release workflow, README, PLAN, release notes, version 0.5.0.
