# M8 content editing — real-world check (Task 12)

Fixtures come from `scripts/make-qa-pdfs.ps1` (offline; uses only producers installed on the machine).
The round trip (reword a line → save → reopen → undo → redo) runs headless in `src/lib/pdf/realworld.test.ts`.

| Source | Reword + save + reopen (this app) | Undo / redo | Edge | Acrobat | Notes |
|---|---|---|---|---|---|
| Chrome "Save as PDF" (`fixtures/real/chrome.pdf`) | ✅ | ✅ | manual | manual | Subset font kept (letters reused) |
| Word export (`fixtures/real/word.pdf`) | ✅ | ✅ | manual | manual | Subset font kept |
| LaTeX | not run | – | – | – | No pdflatex on the dev machine (checked 9 Dec); run `scripts/make-qa-pdfs.ps1` where it is installed |
| LibreOffice | not run | – | – | – | No LibreOffice on the dev machine (checked 9 Dec) |
| Scan (image only) | n/a by design | – | – | – | "No editable text on this page" |
| `/Rotate` 0/90/180/270 (generated, `rotated.test.ts`) | ✅ | – | manual | manual | Outlines and editor placement checked against PDFium's own `FPDF_PageToDevice`; a reworded line keeps baseline, angle and size. By hand in the browser preview at /Rotate 90: outline on the text, editor turned 90° over the cover (within 2 px), result lands in place |
| Signed PDF | not run | – | – | – | Confirm logic unit-tested (one shared question, `doc.svelte.test.ts`); still needs a real signed PDF by hand |
| CJK Identity-H (in chrome.pdf) | ✅ | – | manual | manual | Two bugs found and fixed: grouping made up a space between the two objects (every reword was refused), and a refusal blamed the whole line. PDFium can't encode 日 back into this font, so a line using it is refused, naming 日 |

"manual" = open the saved file in that viewer by hand. The 日 encoding gap is added to PLAN.md §10 Limits.
