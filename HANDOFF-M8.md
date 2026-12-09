# M8 (PDF content editing) — where things stand (2026-12-09)

Branch: `m8-content-editing` (pushed). Plan: `docs/superpowers/plans/2026-12-09-pdf-content-editing.md`, spec PLAN.md §10.

## Done (each reviewed, all tests pass)
Tasks 0–11: text runs/lines, font fallback, line edit + undo, Edit Text tool (X), inline editor,
move/resize/delete images and drawings, signed/locked document safety, style panel (colour/size),
Edit menu / right-click "Edit This Text" / palette. Task 12: QA table in
`docs/superpowers/plans/2026-12-09-content-editing-qa.md` with a headless round-trip test for Chrome and Word PDFs.

## Still open
1. Task 12 remaining rows: LaTeX, LibreOffice, `/Rotate 90`, signed PDF, CJK reword; Edge + Acrobat checks by hand.
2. Final whole-branch review (most capable model). Deferred minor findings to triage are in the
   ledger `.superpowers/sdd/2026-12-09-pdf-content-editing/progress.md` (git-ignored, this machine only). Main ones:
   - Task 10: rapid typing in a signed doc opens several confirms, only last survives
   - Task 9: touch tap dropped during object commit; full-page selection blocks finger scroll
   - Task 7: rotated-page editor placement and baseline alignment not hand-checked
3. AGENTS.md wording needs your OK: "Edits are saved as annotations, except Edit Text and object changes, which are page content".
4. Merge `m8-content-editing` into `main` (your call).
5. Your request: add a way to close the right sidebar.
