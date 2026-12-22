# App icon colours: design and plan

**Why.** CaretView's icon (light tile, grey and dark rings, small dot) is easy to mistake for
CaretFlow's, the Markdown editor. Same shape, different colours, and the user picks one.

**What was agreed (22 Dec 2026).** Seven colours of the same drawing: Crimson (the new default, id `red`),
Ink, Green, Violet, Blue, Yellow and Classic (the old icon). No orange: CaretNotes has it.
The picker is in Preferences → Appearance and applies at once. The default
is `#B01E3C` with a soft gold dot, picked from six reds shown in the owner's taskbar; plainer
reds (`#C9302C`, `#E13B3B`) looked cheap. The
logo inside the app, in the title bar, has no tile and always keeps the theme's colours.

**Limits.** The program file in Explorer and the "Open with CaretView" menu entry keep the
default colour. On Linux only the window icon changes, and some desktops ignore it.

## Approaches

1. **Window icon and shortcuts (chosen).** A pinned app's taskbar button shows its shortcut's
   icon, so the shortcuts have to change as well.
2. Window icon only. Simpler, but nothing changes for a pinned app.
3. One build per colour. Complicates installing and updating.

## Plan

1. `src/lib/appicon.ts` holds the palette and draws the SVG; `scripts/make-icons.ts` renders it
   to `src-tauri/icons/colors/<id>.ico` and `.png`, and the default to `src-tauri/icons/` and
   `static/favicon.png`.
2. `appIcon` in the settings (unknown values fall back to Crimson), and a radio group in Preferences.
3. `src-tauri/src/appicon.rs`, command `set_app_icon(id)`: sets the small and big icon of every
   window (Tauri's own `set_icon` only sets the small one on Windows), then points the Start
   menu, desktop and pinned shortcuts **that start this program** at the colour's `.ico`. Each
   colour has its own file name because Explorer caches icons by path. The page calls it on
   start too, which covers new windows and updates that recreate a shortcut.
4. Tests: palette and settings in Vitest; a Rust test that changes a real `.lnk` in a temporary
   folder and leaves another program's alone.
