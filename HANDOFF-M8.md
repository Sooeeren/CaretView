# M8 (PDF content editing) — where things stand (2026-12-09)

Branch: `m8-content-editing` (pushed). Plan: `docs/superpowers/plans/2026-12-09-pdf-content-editing.md`, spec PLAN.md §10.

## Done (each reviewed, all tests pass)
Tasks 0–11: text runs/lines, font fallback, line edit + undo, Edit Text tool (X), inline editor,
move/resize/delete images and drawings, signed/locked document safety, style panel (colour/size),
Edit menu / right-click "Edit This Text" / palette. Task 12: QA table in
`docs/superpowers/plans/2026-12-09-content-editing-qa.md` with a headless round-trip test for Chrome and Word PDFs.

## 9 Dec, evening session
- Side panel: a › button in its header hides it, and the choice is remembered (your request).
- Japanese lines: grouping no longer makes up a space between CJK runs (every reword was refused);
  a refusal names only the characters the font lost. PDFium can't encode 日 back into Chrome's font.
- Rotated pages: `src/lib/pdf/rotated.test.ts` checks outlines and editor placement against PDFium for every /Rotate.
- Signed documents: one shared question for edits made while it is open (was: one dialog per edit, only the last survived).
- Touch: a tap during an object commit is no longer dropped; a finger scrolls over a selected
  object that fills half the page or more.
- Reviewed against the plan's five Review Focus items: each has tests.

## Still open
1. By hand: a real signed PDF; saved files in Edge and Acrobat; LaTeX and LibreOffice exports
   (neither is installed on the dev machine).
2. Merged into `main` and released as v0.1.0 on 9 Dec (Windows .msi and setup .exe, built by `.github/workflows/release.yml`
   on a pushed `v*` tag). Edit Text shows a one-time "experimental" notice before first use.

Settled 9 Dec: AGENTS.md now states the page-content exception to the annotations rule, and that the
Co-Authored-By trailer goes on every commit even when an agent's settings say otherwise. The evening
session's seven commits went out without it and are listed under `missingTrailers` in `ai-authors.json`.
