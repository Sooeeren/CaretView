# M8 content editing — real-world check (Task 12)

Fixtures come from `scripts/make-qa-pdfs.ps1` (offline; uses only producers installed on the machine).
The round trip (reword a line → save → reopen → undo → redo) runs headless in `src/lib/pdf/realworld.test.ts`.

| Source | Reword + save + reopen (this app) | Undo / redo | Edge | Acrobat | Notes |
|---|---|---|---|---|---|
| Chrome "Save as PDF" (`fixtures/real/chrome.pdf`) | ✅ | ✅ | manual | manual | Subset font kept (letters reused) |
| Word export (`fixtures/real/word.pdf`) | ✅ | ✅ | manual | manual | Subset font kept |
| LaTeX | not run | – | – | – | pdflatex not checked yet |
| LibreOffice | not run | – | – | – | soffice not checked yet |
| Scan (image only) | n/a by design | – | – | – | "No editable text on this page" |
| `/Rotate 90` | not run | – | – | – | rotated-page editor placement still unverified |
| Signed PDF | not run | – | – | – | needs a signed PDF; check the confirm dialog |
| CJK Identity-H (in chrome.pdf) | not run | – | – | – | CJK line present in fixture, not yet reworded |

"manual" = open the saved file in that viewer by hand. No failures found so far, so nothing added to PLAN.md Limits.
