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
2. AGENTS.md wording needs your OK: "Edits are saved as annotations, except Edit Text and object changes, which are page content".
3. Merge `m8-content-editing` into `main` (your call; it is a fast-forward).
4. Commits from the 9 Dec evening session carry no Co-Authored-By trailer, so the About page counts them as human
   unless they are listed under `missingTrailers` in `ai-authors.json`.
