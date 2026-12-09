# Editing Page Content (M8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let people reword the text already on a PDF page, and move, resize and delete its images and drawings, with full undo.

**Architecture:** PDFium's page-object API runs in the worker, in a new module that takes the PDFium module as a parameter so Vitest can drive it in Node. New `EditOp`s carry every change through `History`. Grouping text objects into editable lines and choosing a replacement font are pure modules on the main thread. A new *Edit Text* tool and a content layer give the UI.

**Tech Stack:** `@embedpdf/pdfium` (page-object API is present: `FPDFPage_GetObject`, `FPDFTextObj_GetText`, `FPDFText_SetText`, `FPDFText_LoadStandardFont`, `FPDFPage_RemoveObject`, `FPDFPage_InsertObjectAtIndex`, `FPDFPage_GenerateContent`), Svelte 5 runes, TypeScript strict, Vitest.

**Spec:** [PLAN.md §10](../../../PLAN.md) (written with this plan).

## Global Constraints

- PDFium runs only in the worker (`src/lib/pdf/pdfium.worker.ts`); never on the main thread.
- At most about 4 ms of main-thread work per scroll or animation frame.
- Every change is an `EditOp` through `src/lib/edit/history.ts`; the worker returns the inverse.
- PDF to screen conversions go through `src/lib/pdf/coords.ts` only.
- Offline: no network requests, no telemetry.
- Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`); no `export let`. TypeScript strict.
- This feature is the one deliberate exception to "edits are saved as annotations": it edits page content streams. AGENTS.md's architecture rule needs a one-line note (Task 11).
- Before each commit: `npm run check` and `npm test`. One commit per task, with the `Co-Authored-By` trailer from AGENTS.md rule 1.

## Review Focus

Each line names the task that owns its test.

1. **Typed character missing from a subset-embedded font** must never draw blanks or wrong glyphs: the line falls back to a standard font, or the edit is refused with the characters named. (Tasks 3, 4)
2. **Rotated pages and rotated text** (page `/Rotate 90`, text at 90°): outlines, editor and result line up. (Tasks 1, 6, 7)
3. **Signed or modify-locked documents**: warn before the first content edit; the tool is off when modifying is not permitted. (Task 10)
4. **Identity-H / CID fonts and ligatures**, where `FPDFText_SetText` can silently encode garbage: a read-back check rejects it and falls back. (Task 4)
5. **Stale ids**: object indices shift after any edit, so an op whose `expect` text doesn't match is rejected instead of corrupting the page. Also: empty text deletes the line, and a page with no text objects (a scan) says so. (Tasks 4, 6)

---

### Task 0: Spike: confirm what PDFium does, and build the Node test kit

The rest of the plan assumes three PDFium behaviours. Check them first; the answers fix the rules in Tasks 3 and 4.

**Files:**
- Create: `src/lib/pdf/testkit.ts`, `src/lib/pdf/fixtures/subset.pdf`, `src/lib/pdf/spike.test.ts`

**Interfaces:**
- Produces: `loadPdfium(): Promise<WrappedPdfiumModule>`; `makeTextDoc(m, lines: { text: string; x: number; y: number; font: string; size: number }[]): number` returning an open `FPDF_DOCUMENT` pointer with one 612×792 page; `saveDoc(m, doc): Uint8Array`.

- [ ] **Step 1:** `loadPdfium` in `testkit.ts`: `init({ wasmBinary })` with the file read from `node_modules/@embedpdf/pdfium/dist/pdfium.wasm`, then `PDFiumExt_Init()`. `makeTextDoc` builds text objects with `FPDFPageObj_NewTextObj` and `FPDFText_LoadStandardFont`.
- [ ] **Step 2:** Commit `fixtures/subset.pdf` (under 30 KB): print one line, "Hello world", to PDF from Word or LibreOffice so it has a subset-embedded TrueType font.
- [ ] **Step 3:** Write three tests in `spike.test.ts` that record the behaviour as assertions:
  - `standard font SetText round-trips`: set "Hello" to "Héllo wörld", save, reopen, `FPDFTextObj_GetText` returns the same string.
  - `subset font: SetText with a glyph outside the subset`: set "Hello world" to "Hello xyzq"; assert what `FPDFTextObj_GetText` returns and whether `FPDFFont_GetGlyphWidth` or a render shows the glyph. Write the observed result as the assertion.
  - `InsertObjectAtIndex keeps z-order`: remove object 0, reinsert at 0, `FPDFPage_GetObject(page, 0)` is the same object.
- [ ] **Step 4:** Run `npx vitest run src/lib/pdf/spike.test.ts`. Expected: PASS, with the observed behaviour written in a comment above each test.
- [ ] **Step 5:** Decide from the second test. If the subset glyph is silently wrong while read-back still matches, Task 3 uses the **known-characters rule** (a subset font may only reuse characters already printed in it). If PDFium reports the missing glyph, use that instead and drop the rule. Record the decision at the top of `fontplan.ts` in Task 3.
- [ ] **Step 6:** Commit: `test: PDFium text-object spike and Node test kit`.

---

### Task 1: Read text objects from a page

**Files:**
- Create: `src/lib/pdf/wasmmem.ts`, `src/lib/pdf/pageobjects.ts`, `src/lib/pdf/pageobjects.test.ts`
- Modify: `src/lib/pdf/pdfium.worker.ts` (use `wasmmem` instead of its inline helpers), `src/lib/pdf/protocol.ts`

**Interfaces:**
- Produces (protocol.ts):
  ```ts
  export interface FontInfo { name: string; family: string; flags: number; embedded: boolean; subset: boolean; bold: boolean; italic: boolean; serif: boolean; mono: boolean }
  export interface TextRun { id: number; text: string; bounds: PdfRect; baseline: { x: number; y: number }; angle: number; fontSize: number; font: FontInfo; color: RGB }
  ```
  `id` is the object's index in the page's object list at listing time; `angle` is radians counter-clockwise from the page's x axis, taken from the object matrix.
- Produces (wasmmem.ts): `createMem(m: WrappedPdfiumModule): { malloc(n: number): number; free(p: number): void; scratch<T>(bytes: number, fn: (p: number) => T): T; utf16(ptr: number, chars: number): string }`.
- Produces (pageobjects.ts): `listTextRuns(m, page: number): TextRun[]`, skipping invisible text (render mode 3) and empty strings.

- [ ] **Step 1:** Extract the worker's `malloc`, `free`, `scratch` and UTF-16 helpers into `wasmmem.ts`; the worker imports them. Run `npm test`; expected: all existing tests still pass.
- [ ] **Step 2:** Failing tests in `pageobjects.test.ts` using `makeTextDoc`: `lists two runs with text, bounds and font size`; `reports bold and serif for Times-Bold`; `reads fill colour`; `skips invisible text`; `reports angle of a text object rotated 90 degrees` (apply `FPDFPageObj_Transform` in the test).
- [ ] **Step 3:** Implement `listTextRuns` over `FPDFPage_CountObjects` / `FPDFPage_GetObject` / `FPDFPageObj_GetType` (text = 1) / `FPDFTextObj_GetText` / `FPDFPageObj_GetBounds` / `FPDFPageObj_GetMatrix` / `FPDFTextObj_GetFontSize` / `FPDFPageObj_GetFillColor`. Font: `FPDFTextObj_GetFont`, `FPDFFont_GetBaseFontName`, `FPDFFont_GetFamilyName`, `FPDFFont_GetFlags`, `FPDFFont_GetIsEmbedded`. `subset` is true when the base name matches `/^[A-Z]{6}\+/`.
- [ ] **Step 4:** Run `npx vitest run src/lib/pdf/pageobjects.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: read text objects from a page in the worker`.

---

### Task 2: Group runs into editable lines

**Files:**
- Create: `src/lib/edit/textlines.ts`, `src/lib/edit/textlines.test.ts`

**Interfaces:**
- Consumes: `TextRun` (Task 1).
- Produces:
  ```ts
  export interface TextLine { runIds: number[]; text: string; bounds: PdfRect; baseline: { x: number; y: number }; angle: number; fontSize: number; font: FontInfo; color: RGB }
  export function groupRuns(runs: TextRun[]): TextLine[]
  export function lineAt(lines: TextLine[], x: number, y: number, slop?: number): TextLine | undefined
  ```

- [ ] **Step 1:** Failing tests, each with the numbers in the assertion: `joins two runs on one baseline with a gap under 0.6 em`; `a gap of 1 em or more starts a new line`; `different font size or colour never joins`; `baselines more than 20% of the size apart stay separate`; `90 degree text groups along its own axis`; `inserts a space where the gap is between 0.15 and 0.6 em and the text has none`; `lineAt finds the topmost line within slop`.
- [ ] **Step 2:** Implement `groupRuns`: sort by position along the baseline direction, then merge greedily. Rotation: project each baseline onto the run's own angle before comparing. `lineAt` hit-tests rotated bounds in the line's own frame.
- [ ] **Step 3:** Run `npx vitest run src/lib/edit/textlines.test.ts`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat: group text runs into editable lines`.

---

### Task 3: Choose the font for new text

**Files:**
- Create: `src/lib/edit/fontplan.ts`, `src/lib/edit/fontplan.test.ts`

**Interfaces:**
- Consumes: `FontInfo`.
- Produces:
  ```ts
  export type StandardFont = 'Helvetica' | 'Helvetica-Bold' | 'Helvetica-Oblique' | 'Helvetica-BoldOblique' | 'Times-Roman' | 'Times-Bold' | 'Times-Italic' | 'Times-BoldItalic' | 'Courier' | 'Courier-Bold' | 'Courier-Oblique' | 'Courier-BoldOblique';
  export type FontPlan = { kind: 'keep' } | { kind: 'standard'; font: StandardFont } | { kind: 'unsupported'; chars: string[] };
  export function planFont(font: FontInfo, newText: string, knownChars: ReadonlySet<string>): FontPlan
  export const WIN_ANSI: ReadonlySet<string>
  ```
  The decision from Task 0 step 5 is written as a comment at the top of the file.

- [ ] **Step 1:** Failing tests: `non-embedded font keeps`; `embedded full font keeps`; `subset font keeps when every character is already known`; `subset font with a new character picks the standard font by flags` (serif → Times, mono → Courier, else Helvetica; bold/italic carry over); `a character outside WinAnsi with a subset font is unsupported and listed`; `an empty string keeps`.
- [ ] **Step 2:** Implement `planFont` as a pure function. `WIN_ANSI` is the Windows-1252 character set.
- [ ] **Step 3:** Run `npx vitest run src/lib/edit/fontplan.test.ts`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat: pick a replacement font for edited text`.

---

### Task 4: Worker edit operations for text (with undo)

**Files:**
- Modify: `src/lib/pdf/pageobjects.ts`, `src/lib/pdf/protocol.ts`, `src/lib/pdf/pdfium.worker.ts`, `src/lib/pdf/engine.ts`, `src/lib/pdf/pageobjects.test.ts`

**Interfaces:**
- Consumes: `planFont`, `TextRun`, the worker's `apply(op): Applied` and its trash-map pattern (see `deletePages`/`restorePages`).
- Produces (protocol.ts): added to `EditOp`:
  ```ts
  | { type: 'setLineText'; page: number; runIds: number[]; expect: string; text: string; style?: { color?: RGB; fontSize?: number } }
  | { type: 'restoreLine'; page: number; remove: number; trash: number; at: number[]; expect: string; text: string }
  ```
  New request `{ type: 'textRuns'; reqId; page }` answered by `{ type: 'textRuns'; reqId; runs: TextRun[]; knownChars: string }` (`knownChars` is the characters printed in each subset font on the page, for `planFont`). `PdfEngine.textRuns(page): Promise<{ runs: TextRun[]; knownChars: Map<string, Set<string>> }>`. `'setLineText'` is added to the set of ops that mark `pages: [page]` as changed.
- Produces (pageobjects.ts): `applySetLineText(m, page, op, trash): { inverse: EditOp }`, throwing `Error("The page changed since this text was read. Try again.")` when the object at `runIds[0]` doesn't have the `expect` text, and `Error("These characters can't be used in this font: …")` for `unsupported`.

- [ ] **Step 1:** Failing tests, all through `applySetLineText` on `makeTextDoc` documents:
  - `in place: standard font text changes, inverse restores it`.
  - `empty text removes the line, inverse puts the original back at the same index` (z-order test from Task 0).
  - `several runs become one object; undo restores all of them with their fonts`.
  - `subset font with an unknown character replaces the object with a standard font`, using `fixtures/subset.pdf`.
  - `unsupported character throws and changes nothing`.
  - `stale expect throws and changes nothing`.
  - `redo after undo reproduces the edit` (apply inverse, apply its inverse).
  - `read-back mismatch after SetText reverts and falls back` (Review Focus 4; use a CID font fixture or a stub that corrupts the read-back).
  - `colour and fontSize style apply to the result`.
- [ ] **Step 2:** Implement the in-place path (`FPDFText_SetText` with UTF-16 in scratch memory, read-back check) and the replace path (new text object from `FPDFText_LoadStandardFont`, same matrix, fill colour and size, `FPDFPage_InsertObjectAtIndex` at the first run's index; originals removed with `FPDFPage_RemoveObject` and stored in the trash under `trash`). Always end with `FPDFPage_GenerateContent`.
- [ ] **Step 3:** Wire the worker: `case 'textRuns'`, and `'setLineText'` / `'restoreLine'` in `apply()`; add `PdfEngine.textRuns`. Free trashed objects when the document closes or is reopened.
- [ ] **Step 4:** Run `npx vitest run src/lib/pdf`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: edit the text of page lines, with undo`.

---

### Task 5: Line cache in the document state

**Files:**
- Modify: `src/lib/doc.svelte.ts`
- Test: `src/lib/doc.svelte.test.ts` (new, with a stub engine)

**Interfaces:**
- Consumes: `PdfEngine.textRuns`, `groupRuns`.
- Produces on `DocState`: `textLines = $state(new Map<number, { lines: TextLine[]; knownChars: Map<string, Set<string>> }>())`; `ensureTextLines(page: number): void`; `canEditContent = $state(true)` (set in Task 10).

- [ ] **Step 1:** Failing tests with a stub engine: `ensureTextLines loads a page once`; `an edit on a page drops its cached lines`; `reset() clears every page`.
- [ ] **Step 2:** Implement alongside `ensureAnnots`, using the same change-listener that already invalidates annotations (`engine.onChange`).
- [ ] **Step 3:** Run `npx vitest run src/lib/doc.svelte.test.ts`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat: cache editable text lines per page`.

---

### Task 6: The Edit Text tool and the content layer

**Files:**
- Create: `src/lib/viewer/ContentLayer.svelte`
- Modify: `src/lib/features.ts` (new category *Content* with variant `edit_text`, key `E`), `src/lib/viewer/Viewer.svelte` (mount the layer next to `EditLayer`), `src/lib/ui/Icon.svelte` (icon `editText`)

**Interfaces:**
- Consumes: `doc.ensureTextLines`, `lineAt`, `pageRectToView` and `viewToPage` from `coords.ts`, `tools.active`.
- Produces: `ContentLayer` props `{ doc: DocState; page: number; width: number; height: number; hand: boolean }`; sets `doc.selectedLine = { page, runIds } | null`. When the tool is active and the page has no text objects, it flashes "No editable text on this page" once per page.

- [ ] **Step 1:** Register the tool and icon; confirm it appears in the tool rail and Tools menu (`npm run check`).
- [ ] **Step 2:** `ContentLayer`: while `edit_text` is active, outline every line on hover (1 px accent line, rotated for rotated text) and select on click. Pointer events pass through when the tool is not active.
- [ ] **Step 3:** Verify in `npm run dev` with a Word-made PDF and a page with `/Rotate 90`: outlines sit on the text, hover and click work, and a scanned PDF shows the message (Review Focus 2 and 5, by hand).
- [ ] **Step 4:** Commit: `feat: Edit Text tool outlines and selects lines`.

---

### Task 7: Inline editor

**Files:**
- Create: `src/lib/viewer/TextLineEditor.svelte`, `src/lib/edit/pagebg.ts`, `src/lib/edit/pagebg.test.ts`
- Modify: `src/lib/viewer/ContentLayer.svelte`

**Interfaces:**
- Consumes: `TextLine`, `planFont`, `doc.edit(label, op)`.
- Produces: `sampleBackground(bitmap: ImageData, rect: { x: number; y: number; width: number; height: number }): RGB`, the most common colour on the rect's border pixels; `TextLineEditor` props `{ line: TextLine; page: number; scale: number; geo: PageGeometry; doc: DocState; onclose: () => void }`.

- [ ] **Step 1:** Failing tests for `sampleBackground`: `white page returns white`; `tinted band returns the tint`; `text pixels inside the rect are ignored`.
- [ ] **Step 2:** Implement `sampleBackground`, then the editor: an input over the line with the sampled background so the old text is hidden, font family chosen from `font.serif/mono`, size `fontSize * scale`, text colour from `color`, rotated with the line. It does not change the PDF while typing.
- [ ] **Step 3:** Behaviour: Enter commits `{ type: 'setLineText', page, runIds, expect: line.text, text }` via `doc.edit('Edit text', …)`; Esc cancels; a blank commit deletes the line after a confirmation flash; while typing, `planFont` runs and shows an inline note: "Uses Helvetica for this line" or "Can't use: ñ ж" (the latter blocks Enter). Unchanged text commits nothing.
- [ ] **Step 4:** Verify by hand: reword, undo, redo; a subset-font line with a new letter falls back with the note; a rotated page edit lands where expected (Review Focus 1 and 2).
- [ ] **Step 5:** Commit: `feat: edit a line of text in place`.

---

### Task 8: Move, resize and delete images and drawings (worker)

**Files:**
- Modify: `src/lib/pdf/pageobjects.ts`, `src/lib/pdf/protocol.ts`, `src/lib/pdf/pdfium.worker.ts`, `src/lib/pdf/engine.ts`, `src/lib/pdf/pageobjects.test.ts`

**Interfaces:**
- Produces (protocol.ts):
  ```ts
  export interface PageObjectInfo { id: number; kind: 'image' | 'path' | 'shading' | 'form'; bounds: PdfRect }
  // EditOp additions
  | { type: 'transformObjects'; page: number; ids: number[]; from: PdfRect; to: PdfRect }
  | { type: 'deleteObjects'; page: number; ids: number[] }
  | { type: 'restoreObjects'; page: number; trash: number; at: number[] }
  ```
  Request `{ type: 'pageObjects'; reqId; page }` returns `PageObjectInfo[]`; `PdfEngine.pageObjects(page)`.
- Produces (pageobjects.ts): `listObjects(m, page): PageObjectInfo[]` (non-text, top level) and the three appliers. `transformObjects` maps each object's matrix so `from` becomes `to` (a scale about `from`'s corner plus a translation), with the inverse being the same op with `from` and `to` swapped.

- [ ] **Step 1:** Failing tests: `lists an image and a rectangle with bounds`; `transform moves and scales bounds as asked and the inverse restores the matrix`; `delete then restore puts objects back at their indices`; `stale ids are rejected` (object count or kind differs).
- [ ] **Step 2:** Implement with `FPDFPageObj_GetMatrix` / `FPDFPageObj_SetMatrix` or `FPDFPageObj_Transform`, `FPDFPage_RemoveObject` into the same trash map, `FPDFPage_InsertObjectAtIndex`, then `FPDFPage_GenerateContent`.
- [ ] **Step 3:** Run `npx vitest run src/lib/pdf`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat: move, resize and delete page objects in the worker`.

---

### Task 9: Handles for images and drawings (UI)

**Files:**
- Modify: `src/lib/viewer/ContentLayer.svelte`, `src/lib/doc.svelte.ts` (`pageObjects` cache like Task 5)

**Interfaces:**
- Consumes: `resizeFromCorner` from `src/lib/edit/geometry.ts` (already built and tested), `unionRects`, `PdfEngine.pageObjects`.
- Produces: with the Edit Text tool active, clicking an image or drawing that is not under a text line selects it (box and four corner handles, the same look as annotation handles); drag moves, corners resize (images keep their shape unless Shift, as with annotation images), Delete removes. Each commit is one `transformObjects` or `deleteObjects` op.

- [ ] **Step 1:** Add the `pageObjects` cache and invalidation, with tests added to `doc.svelte.test.ts`: `pageObjects loads once and is dropped by an edit`.
- [ ] **Step 2:** Implement selection and the drag, reusing the corner logic through `resizeFromCorner` (no new resize maths).
- [ ] **Step 3:** Verify by hand: move and resize an image in a PDF with several images; undo; a full-page background image selects only when clicked outside any text line.
- [ ] **Step 4:** Commit: `feat: handles for images and drawings`.

---

### Task 10: Safety for signed and locked documents

**Files:**
- Modify: `src/lib/pdf/pdfium.worker.ts` (report `signatures` and `canModify` on open), `src/lib/pdf/protocol.ts`, `src/lib/doc.svelte.ts`, `src/lib/viewer/ContentLayer.svelte`, `src/lib/ui/ToolPanel.svelte`
- Test: `src/lib/pdf/pageobjects.test.ts`

**Interfaces:**
- Produces: the open reply carries `{ signatures: number; canModify: boolean }`; `FPDF_GetSignatureCount` and `FPDF_GetDocPermissions` (bit 4, "modify contents"). `DocState.canEditContent` is false when `canModify` is false; `DocState.contentEditWarned` records that the signed-document dialog was accepted.

- [ ] **Step 1:** Failing tests: `reports zero signatures for a plain document`; `reports canModify false for a document with the modify bit cleared` (make one with `FPDF_SaveAsCopy` and a permissions-restricted fixture, or stub `FPDF_GetDocPermissions`).
- [ ] **Step 2:** Implement the reads. In `ContentLayer`, when `canEditContent` is false show "This document doesn't allow changing its content" and ignore clicks; when it has signatures, the first edit shows a confirm dialog ("Changing this page will invalidate the document's signature. Continue?") through the existing `Dialog`.
- [ ] **Step 3:** Run `npx vitest run src/lib/pdf`, then check by hand with a signed PDF (Review Focus 3).
- [ ] **Step 4:** Commit: `feat: warn before editing signed documents, respect locked ones`.

---

### Task 11: Style panel, menus, right-click, docs

**Files:**
- Modify: `src/lib/ui/ToolPanel.svelte` (colour and size for the selected line, sending `setLineText` with `style`), `src/routes/+page.svelte` (Edit menu item *Edit Text*, right-click item *Edit This Text* in `pageMenu`, palette entry), `PLAN.md` (mark M8 items done as they ship), `AGENTS.md` (architecture rule: "Edits are saved as annotations, except Edit Text and object changes, which are page content")

**Interfaces:**
- Consumes: `TextLine`, `planFont`, `command('tool_edit_text')`.

- [ ] **Step 1:** Style panel: colour swatches and a size stepper act on `doc.selectedLine`, each change one undo step, merged with `mergeKey` while dragging the stepper.
- [ ] **Step 2:** Right-click on text: `PageOverlay`'s `context` hit gains `line?: TextLine`, and `pageMenu` adds "Edit This Text" first when it is set.
- [ ] **Step 3:** Update `AGENTS.md` only after the user has agreed to the wording; update `PLAN.md` §10 and the milestone row.
- [ ] **Step 4:** Run `npm run check` and `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat: text style, menu and right-click entries for Edit Text`.

---

### Task 12: Real-world check

**Files:**
- Create: `docs/superpowers/plans/2026-12-09-content-editing-qa.md` (the results table)

- [ ] **Step 1:** For each source (Word export, LaTeX, Chrome "Save as PDF", LibreOffice, a scan, a PDF with `/Rotate 90`, a signed PDF, an Identity-H CJK document): reword a line, save, reopen in this app, Edge and Acrobat; undo and redo; record pass or fail and what fell back.
- [ ] **Step 2:** For every fail, either add a test and fix it, or add it to PLAN.md §10 "Limits".
- [ ] **Step 3:** Commit: `docs: results of editing real PDFs`.

---

## Self-review

- **Spec coverage:** edit text (2, 4, 6, 7), keeps the look and font fallback (3, 4, 7), text style (11), move/resize/delete (8, 9), safe for signed/locked (10), undo (4, 8), limits and done-when (12). Menus and right-click (11).
- **Types:** `TextRun` (1) → `TextLine` (2) → `planFont` input `FontInfo` (3) → `setLineText` and `restoreLine` (4) → `doc.textLines` (5) → layer and editor (6, 7). `PageObjectInfo` (8) → `doc.pageObjects` (9). `canEditContent` is created in 5 and set in 10.
- **Order risk:** Task 0 can change Tasks 3 and 4; do it first and update them from its result.
