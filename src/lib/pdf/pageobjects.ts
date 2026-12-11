// Reading the objects already on a page. Worker-side code: it takes the PDFium module as a
// parameter and must never be imported from the main thread.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { EditOp, FontInfo, LineStyle, PageObjectInfo, PdfRect, RGBA, TextRun, TextSpan } from './protocol';
import { createMem, type WasmMem } from './wasmmem';
import { outsideWinAnsi, planFont, standardFontFor, type FontPlan, type StandardFont } from '../edit/fontplan';
import { wrapWords } from '../edit/paragraphs';

const OBJ_TEXT = 1;
const OBJ_FORM = 5;
const RENDER_FILL = 0;
const RENDER_FILL_STROKE = 2;
const RENDER_INVISIBLE = 3;
/** Slant of a faked italic: 12 degrees, about what oblique standard fonts use. */
const ITALIC_SLANT = Math.tan((12 * Math.PI) / 180);
/** Outline stroke of a faked bold, as a share of the size on the page. */
const BOLD_STROKE_EM = 0.03;
/** A y axis leaning at least this much (cosine to the x axis, about 6 degrees) is a slant. */
const SLANTED = 0.1;

// Weight and slant are often only in the name, abbreviated: Arial-BoldMT, MinionPro-It,
// NimbusRomNo9L-Medi (URW's bold Times), and TeX's CMBX10 (bold), CMTI10 (italic), CMSL10.
const BOLD_NAME = /bold|black|heavy|semibold|demi|[-,](bd|medi|blk|sb)\b|\bcmbx|\bcmb\d|\bsfbx|\blmroman\d*-dunh/i;
const ITALIC_NAME = /italic|oblique|slanted|kursiv|[-,](it|ital|obl|sl)\b|\bcm(ti|sl|mi|bxti|bxsl)\d|\bsf(ti|sl)\d/i;

/** Cosine of the angle between the matrix's x and y axes: 0 upright, more when slanted. */
export function slantOf(mx: number[]): number {
  const nx = Math.hypot(mx[0], mx[1]);
  const ny = Math.hypot(mx[2], mx[3]);
  return nx && ny ? (mx[0] * mx[2] + mx[1] * mx[3]) / (nx * ny) : 0;
}

/**
 * The matrix's scale across the baseline: its area over the length of its x axis. Unlike the
 * length of the y axis, a slant (faked italic) doesn't change it.
 */
export function verticalScale(mx: number[]): number {
  const nx = Math.hypot(mx[0], mx[1]);
  return nx ? Math.abs(mx[0] * mx[3] - mx[1] * mx[2]) / nx : Math.hypot(mx[2], mx[3]);
}

// Font descriptor flags from the PDF spec (table "Font flags").
const FLAG_FIXED_PITCH = 1;
const FLAG_SERIF = 2;
const FLAG_ITALIC = 64;
const FLAG_FORCE_BOLD = 1 << 18;

function readFont(m: WrappedPdfiumModule, font: number): FontInfo {
  const mem = createMem(m);
  const str = (fn: (buf: number, len: number) => number): string => {
    const n = fn(0, 0);
    if (n <= 1) return '';
    return mem.scratch(n, (p) => {
      fn(p, n);
      return m.pdfium.UTF8ToString(p);
    });
  };
  const name = str((b, l) => m.FPDFFont_GetBaseFontName(font, b, l));
  const family = str((b, l) => m.FPDFFont_GetFamilyName(font, b, l));
  const rawFlags = m.FPDFFont_GetFlags(font);
  const flags = rawFlags < 0 ? 0 : rawFlags; // -1 means "no descriptor"
  // Many fonts leave these flags unset and only say so in the name (Arial-BoldMT, Foo-Oblique).
  // The 14 standard fonts have no descriptor at all (PDFium reports just "nonsymbolic"), so
  // Times and Courier would otherwise look sans and proportional. PDFium maps them to a
  // substitute family named "... Serif" / "... Fixed", so the name and family are checked too.
  const label = `${name} ${family}`;
  // The descriptor's stem width and /ItalicAngle: some producers set only these, with a
  // neutral name and no flags. PDFium's weight is estimated from /StemV (-1 when unknown) and
  // runs low (Arial-BoldMT reads 380, body text 200 to 300), so only a heavy stem counts.
  const weight = m.FPDFFont_GetWeight(font);
  const angle = mem.scratch(4, (p) => (m.FPDFFont_GetItalicAngle(font, p) ? new Int32Array(mem.u32(p, 1).buffer, p, 1)[0] : 0));
  return {
    name,
    family,
    flags,
    embedded: !!m.FPDFFont_GetIsEmbedded(font),
    subset: /^[A-Z]{6}\+/.test(name),
    bold: (flags & FLAG_FORCE_BOLD) !== 0 || weight >= 700 || BOLD_NAME.test(name),
    italic: (flags & FLAG_ITALIC) !== 0 || Math.abs(angle) >= 4 || ITALIC_NAME.test(name),
    serif: (flags & FLAG_SERIF) !== 0 || (/times|serif|georgia|garamond|palatino|minion|cambria/i.test(label) && !/sans/i.test(label)),
    mono: (flags & FLAG_FIXED_PITCH) !== 0 || /courier|mono|consolas|fixed/i.test(label),
  };
}

/**
 * The text each object on the page holds, from one pass over a text page. Spaces and line
 * breaks PDFium infers between two objects are left out: they belong to the layout, not the
 * object, and change with whatever is next to it.
 */
function objectTexts(m: WrappedPdfiumModule, page: number, boxes?: Map<number, PdfRect>): Map<number, string> {
  const out = new Map<number, string>();
  const tp = m.FPDFText_LoadPage(page);
  const mem = createMem(m);
  try {
    const n = m.FPDFText_CountChars(tp);
    // Generated characters are held back until the next real one: inside an object they are
    // word spaces drawn as a gap (`[(Hello) -1000 (world)] TJ`) and belong to its text.
    let last = 0;
    let lastIndex = -1;
    let held = '';
    for (let i = 0; i < n; i++) {
      const ch = safeChar(m.FPDFText_GetUnicode(tp, i));
      if (m.FPDFText_IsGenerated(tp, i) === 1) {
        held += ch;
        continue;
      }
      const obj = m.FPDFText_GetTextObject(tp, i);
      if (!obj) continue;
      const inside = obj === last && !(held.trim() === '' && held && kerningGap(m, mem, tp, obj, lastIndex, i));
      out.set(obj, (out.get(obj) ?? '') + (inside ? held : '') + ch);
      if (boxes) growBox(m, mem, tp, i, obj, boxes);
      last = obj;
      lastIndex = i;
      held = '';
    }
  } finally {
    m.FPDFText_ClosePage(tp);
  }
  return out;
}

/** Add character `i`'s advance box (left, top, right, bottom floats) to its object's box. */
function growBox(m: WrappedPdfiumModule, mem: WasmMem, tp: number, i: number, obj: number, boxes: Map<number, PdfRect>) {
  mem.scratch(16, (p) => {
    if (!m.FPDFText_GetLooseCharBox(tp, i, p)) return;
    const [l, t, r, b] = mem.f32(p, 4);
    const left = Math.min(l, r), right = Math.max(l, r), bottom = Math.min(t, b), top = Math.max(t, b);
    const have = boxes.get(obj);
    if (!have) return void boxes.set(obj, { left, bottom, right, top });
    have.left = Math.min(have.left, left);
    have.right = Math.max(have.right, right);
    have.bottom = Math.min(have.bottom, bottom);
    have.top = Math.max(have.top, top);
  });
}

/**
 * Whether the gap between characters `a` and `b` of one text object is kerning rather than a
 * word space. PDFium reports a space for any gap over about 0.12 to 0.15 em, whatever the
 * font, so a tightly kerned `[(Hel) -150 (lo)] TJ` reads "Hel lo", and an edit would write
 * that space for real. A word gap is at least half the font's own space; less is kerning.
 * Only for horizontal text, where the gap is plain to measure; otherwise PDFium decides.
 */
function kerningGap(m: WrappedPdfiumModule, mem: WasmMem, tp: number, obj: number, a: number, b: number): boolean {
  if (a < 0 || Math.abs(m.FPDFText_GetCharAngle(tp, b)) > 0.01) return false;
  return mem.scratch(24, (p) => {
    if (!m.FPDFText_GetLooseCharBox(tp, a, p)) return false;
    const right = mem.f32(p, 4)[2];
    if (!m.FPDFText_GetLooseCharBox(tp, b, p)) return false;
    const gap = mem.f32(p, 4)[0] - right;
    // The space's width at the object's size, scaled by its matrix as the boxes are.
    const size = rawSize(m, mem, obj);
    if (!(size > 0) || !m.FPDFFont_GetGlyphWidth(m.FPDFTextObj_GetFont(obj), 32, size, p)) return false;
    const space = mem.f32(p, 1)[0];
    const mx = getMatrix(m, mem, obj);
    const spacePage = space * Math.hypot(mx[0], mx[1]);
    return spacePage > 0 && gap < 0.5 * spacePage;
  });
}

/** All visible, non-empty text objects on the page, in content order. */
export function listTextRuns(m: WrappedPdfiumModule, page: number): TextRun[] {
  const mem = createMem(m);
  const runs: TextRun[] = [];
  const boxes = new Map<number, PdfRect>();
  const texts = objectTexts(m, page, boxes);
  const count = m.FPDFPage_CountObjects(page);
  for (let id = 0; id < count; id++) {
    const obj = m.FPDFPage_GetObject(page, id);
    if (m.FPDFPageObj_GetType(obj) !== OBJ_TEXT) continue;
    if (m.FPDFTextObj_GetTextRenderMode(obj) === RENDER_INVISIBLE) continue;
    const text = texts.get(obj);
    if (!text) continue;

    const bounds = mem.scratch(16, (p) => {
      if (!m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12)) return null;
      const [left, bottom, right, top] = mem.f32(p, 4);
      return { left, bottom, right, top };
    });
    if (!bounds) continue;
    const matrix = mem.scratch(24, (p) => (m.FPDFPageObj_GetMatrix(obj, p) ? [...mem.f32(p, 6)] : [1, 0, 0, 1, 0, 0]));
    const rawSize = mem.scratch(4, (p) => (m.FPDFTextObj_GetFontSize(obj, p) ? mem.f32(p, 1)[0] : 0));
    // Many PDFs set `/F1 1 Tf` and scale through the matrix, so the size on the page is the
    // font size times the matrix's vertical scale (correct under rotation and slant alike).
    const fontSize = rawSize * verticalScale(matrix);
    const color = mem.scratch(16, (p) => {
      if (!m.FPDFPageObj_GetFillColor(obj, p, p + 4, p + 8, p + 12)) return [0, 0, 0] as [number, number, number];
      const u = mem.u32(p, 3);
      return [u[0], u[1], u[2]] as [number, number, number];
    });
    const fontPtr = m.FPDFTextObj_GetFont(obj);
    // The space glyph's advance at this size, along the baseline. Subset fonts often have no
    // space at all; then it's left unknown and grouping falls back to a share of the size.
    const space = mem.scratch(4, (p) => (rawSize > 0 && m.FPDFFont_GetGlyphWidth(fontPtr, 32, rawSize, p) ? mem.f32(p, 1)[0] : 0));
    const spaceWidth = space > 0 ? space * Math.hypot(matrix[0], matrix[1]) : 0;
    const advance = boxes.get(obj);

    runs.push({
      id,
      text,
      bounds,
      baseline: { x: matrix[4], y: matrix[5] },
      angle: Math.atan2(matrix[1], matrix[0]),
      fontSize,
      font: readFont(m, fontPtr),
      color,
      ...(advance ? { advance } : {}),
      ...(spaceWidth > 0 ? { spaceWidth } : {}),
      ...(m.FPDFTextObj_GetTextRenderMode(obj) === RENDER_FILL_STROKE ? { fakeBold: true } : {}),
      ...(slantOf(matrix) > SLANTED ? { fakeItalic: true } : {}),
    });
  }
  return runs;
}

/** Subset font base name to the distinct characters printed in it (what planFont may reuse). */
export function knownCharsOf(runs: TextRun[]): Record<string, string> {
  const sets = new Map<string, Set<string>>();
  for (const r of runs) {
    if (!r.font.subset) continue;
    let set = sets.get(r.font.name);
    if (!set) sets.set(r.font.name, (set = new Set()));
    for (const ch of r.text) set.add(ch);
  }
  return Object.fromEntries([...sets].map(([name, set]) => [name, [...set].join('')]));
}

// ---- editing lines of text -------------------------------------------------------------
//
// An edit never changes an original object: it takes the line's objects off the page and
// inserts one new object in their place, so undo can put the untouched originals back with
// their exact glyph positions (TJ kerning, justification). Objects taken off a page are owned
// by the worker until then. They live in a "trash" map (id to handles, in ascending original
// index order) and must be destroyed with emptyObjectTrash before their document closes.

type SetLineText = Extract<EditOp, { type: 'setLineText' }>;
type RestoreLine = Extract<EditOp, { type: 'restoreLine' }>;
export type ObjectTrash = Map<number, number[]>;
export type LineOp = SetLineText | RestoreLine;

const STALE = 'The page changed since this text was read. Try again.';
const FAILED = "Couldn't change the text on this page";
/** Error code for an undo whose kept objects are gone; the engine maps it to UndoGoneError. */
export const UNDO_GONE = 'undoGone';
// Ids only ever grow, so an old undo step can never pick up someone else's objects.
let nextTrashId = 1;

const unsupported = (chars: string[]) => new Error("These characters can't be used in this font: " + chars.join(' '));

/** Distinct characters of `wanted` that occur fewer times in `got` (what an encode dropped). */
function lostChars(wanted: string, got: string): string[] {
  const left = new Map<string, number>();
  for (const c of got) left.set(c, (left.get(c) ?? 0) + 1);
  const lost: string[] = [];
  for (const c of wanted) {
    const n = left.get(c) ?? 0;
    if (n > 0) left.set(c, n - 1);
    else if (!/\s/.test(c) && !lost.includes(c)) lost.push(c);
  }
  return lost;
}

export function emptyObjectTrash(m: WrappedPdfiumModule, trash: ObjectTrash) {
  for (const objs of trash.values()) for (const obj of objs) m.FPDFPageObj_Destroy(obj);
  trash.clear();
}

/** Text of one object, read back through a fresh text page (see objectTexts). */
const readText = (m: WrappedPdfiumModule, page: number, obj: number): string => objectTexts(m, page).get(obj) ?? '';

function setText(m: WrappedPdfiumModule, mem: WasmMem, obj: number, text: string) {
  const bytes = (text.length + 1) * 2;
  mem.scratch(bytes, (p) => {
    m.pdfium.stringToUTF16(text, p, bytes);
    m.FPDFText_SetText(obj, p);
  });
}

const getMatrix = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): number[] =>
  mem.scratch(24, (p) => (m.FPDFPageObj_GetMatrix(obj, p) ? [...mem.f32(p, 6)] : [1, 0, 0, 1, 0, 0]));

function setMatrix(m: WrappedPdfiumModule, mem: WasmMem, obj: number, mx: number[]) {
  mem.scratch(24, (p) => {
    mem.f32(p, 6).set(mx);
    m.FPDFPageObj_SetMatrix(obj, p);
  });
}

/** Fill or stroke colour as RGBA; null if the object has none set. */
const getColor = (mem: WasmMem, get: (r: number, g: number, b: number, a: number) => boolean): RGBA | null =>
  mem.scratch(16, (p) => {
    if (!get(p, p + 4, p + 8, p + 12)) return null;
    const u = mem.u32(p, 4);
    return [u[0], u[1], u[2], u[3]] as RGBA;
  });

const rawSize = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): number =>
  mem.scratch(4, (p) => (m.FPDFTextObj_GetFontSize(obj, p) ? mem.f32(p, 1)[0] : 0));

/** The matrix with its y axis stood up straight again (a faked slant taken out). */
function upright(mx: number[]): number[] {
  const n2 = mx[0] * mx[0] + mx[1] * mx[1];
  if (!n2) return mx;
  const along = (mx[0] * mx[2] + mx[1] * mx[3]) / n2;
  return [mx[0], mx[1], mx[2] - along * mx[0], mx[3] - along * mx[1], mx[4], mx[5]];
}

/** Where the object at `id` ends up once the objects at `removed` are gone. */
const shifted = (id: number, removed: number[]) => id - removed.filter((r) => r < id).length;

/** The text object at `id`, or null if there is none (the page changed). */
function textObjectAt(m: WrappedPdfiumModule, page: number, id: number): number | null {
  if (!Number.isInteger(id) || id < 0 || id >= m.FPDFPage_CountObjects(page)) return null;
  const obj = m.FPDFPage_GetObject(page, id);
  return obj && m.FPDFPageObj_GetType(obj) === OBJ_TEXT ? obj : null;
}

/**
 * Put objects back at their indices, ascending. All or nothing: if PDFium refuses one, the
 * ones already back are taken off again (the caller still owns every handle) and it throws.
 */
function insertAll(m: WrappedPdfiumModule, page: number, at: number[], objs: number[]) {
  for (let k = 0; k < at.length; k++) {
    if (m.FPDFPage_InsertObjectAtIndex(page, objs[k], at[k])) continue;
    for (let j = k - 1; j >= 0; j--) m.FPDFPage_RemoveObject(page, objs[j]);
    throw new Error(FAILED);
  }
}

/** Take objects off the page (highest index first, so lower indices stay valid) into the trash. */
function trashObjects(m: WrappedPdfiumModule, page: number, ids: number[], trash: ObjectTrash): { id: number; at: number[] } {
  const at = [...ids].sort((a, b) => a - b);
  const objs = at.map((i) => m.FPDFPage_GetObject(page, i));
  for (let k = at.length - 1; k >= 0; k--) {
    if (m.FPDFPage_RemoveObject(page, objs[k])) continue;
    insertAll(m, page, at.slice(k + 1), objs.slice(k + 1));
    throw new Error(FAILED);
  }
  const id = nextTrashId++;
  trash.set(id, objs);
  return { id, at };
}

/** Put a trash entry back on the page and forget it (used to roll back a refused edit). */
function untrash(m: WrappedPdfiumModule, page: number, t: { id: number; at: number[] }, trash: ObjectTrash) {
  insertAll(m, page, t.at, trash.get(t.id)!);
  trash.delete(t.id);
}

// ---- what an edited line must carry over ---------------------------------------------------
//
// place() makes a fresh object, so anything attached to the original has to be copied by hand.

const MARK_BUF = 512;
const OBJ_BOOLEAN = 1;
const OBJ_NUMBER = 2;
const OBJ_STRING = 3;
const OBJ_NAME = 4;

/** A UTF-16 string PDFium writes through `(buf, len, outLen*)`; null if it can't be read. */
function wideOut(m: WrappedPdfiumModule, mem: WasmMem, call: (buf: number, len: number, out: number) => boolean): string | null {
  return mem.scratch(MARK_BUF + 8, (p) => {
    if (!call(p + 8, MARK_BUF, p)) return null;
    const n = mem.u32(p, 1)[0];
    return n > 2 && n <= MARK_BUF ? m.pdfium.UTF16ToString(p + 8) : n === 2 ? '' : null;
  });
}

export const markName = (m: WrappedPdfiumModule, mem: WasmMem, mark: number): string | null =>
  wideOut(m, mem, (b, l, o) => m.FPDFPageObjMark_GetName(mark, b, l, o));

/** Why this object can't be re-created without losing something, or null if it can. */
function cannotRecreate(m: WrappedPdfiumModule, mem: WasmMem, obj: number): string | null {
  for (let i = 0, n = m.FPDFPageObj_CountMarks(obj); i < n; i++) {
    // A layer is referred to by its object in the file. A copy written inline would not be
    // switched on or off with the layer, so text on a hidden layer could show up.
    if (markName(m, mem, m.FPDFPageObj_GetMark(obj, i)) === 'OC') {
      return "This text belongs to a layer (optional content), and editing it would take it off that layer. It can't be edited here.";
    }
  }
  // Clip paths are not handled: this PDFium build reports no clip for text objects (GetClipPath
  // finds none) and drops it from every text object when the page is regenerated, edited or
  // not, so there is nothing to detect or copy here.
  return null;
}

/** Copy the marked-content marks (and their simple parameters) of `from` onto `to`. */
function copyMarks(m: WrappedPdfiumModule, mem: WasmMem, doc: number, from: number, to: number) {
  for (let i = 0, n = m.FPDFPageObj_CountMarks(from); i < n; i++) {
    const src = m.FPDFPageObj_GetMark(from, i);
    const name = markName(m, mem, src);
    if (!name) continue;
    const dst = m.FPDFPageObj_AddMark(to, name);
    if (!dst) continue;
    for (let k = 0, np = m.FPDFPageObjMark_CountParams(src); k < np; k++) {
      const key = wideOut(m, mem, (b, l, o) => m.FPDFPageObjMark_GetParamKey(src, k, b, l, o));
      // ActualText is read back as the object's text, so the old wording would override the edit.
      if (!key || key === 'ActualText') continue;
      const type = m.FPDFPageObjMark_GetParamValueType(src, key);
      if (type === OBJ_NUMBER || type === OBJ_BOOLEAN) {
        const v = mem.scratch(4, (p) => (m.FPDFPageObjMark_GetParamIntValue(src, key, p) ? new Int32Array(mem.u32(p, 1).buffer, p, 1)[0] : null));
        if (v !== null) m.FPDFPageObjMark_SetIntParam(doc, to, dst, key, v);
      } else if (type === OBJ_STRING || type === OBJ_NAME) {
        const v = wideOut(m, mem, (b, l, o) => m.FPDFPageObjMark_GetParamStringValue(src, key, b, l, o));
        if (v !== null) m.FPDFPageObjMark_SetStringParam(doc, to, dst, key, v);
      }
    }
  }
}

const boundsWidth = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): number =>
  mem.scratch(16, (p) => {
    if (!m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12)) return 0;
    const [l, , r] = mem.f32(p, 4);
    return r - l;
  });

/**
 * Set the text of a line made of the text objects `op.runIds`. Throws, changing nothing, when
 * the page no longer matches `op.expect` or the font can't show the text. `known` is the set of
 * characters printed in the first run's font on this page (read from the page if omitted).
 */
/**
 * The installed face of a PDF font in a style, loaded into the document (embedded whole, CID),
 * or null. The worker loads each face once per document; see src/lib/edit/sysfonts.ts.
 */
export type FontLookup = (pdfFontName: string, bold: boolean, italic: boolean) => number | null;

export function applySetLineText(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  op: SetLineText,
  trash: ObjectTrash,
  known?: ReadonlySet<string>,
  fonts?: FontLookup,
): { inverse: EditOp } {
  const mem = createMem(m);

  // Every check runs before the page is touched, so a refused edit changes nothing.
  const ids = op.runIds;
  if (!ids.length || new Set(ids).size !== ids.length || op.expect.length !== ids.length) throw new Error(STALE);
  const objs = ids.map((id) => textObjectAt(m, page, id));
  const texts = objectTexts(m, page);
  if (objs.some((o, k) => o === null || (texts.get(o) ?? '') !== op.expect[k])) throw new Error(STALE);
  const first = objs[0]!;
  for (const o of objs) {
    const why = cannotRecreate(m, mem, o!);
    if (why) throw new Error(why);
  }
  // No-break space and soft hyphen can't be encoded in a standard font (PDFium writes 0xFF,
  // drawn as a y with a diaeresis), and pasted web or Word text is full of them.
  const norm = (t: string) => t.replace(/\u00a0/g, ' ').replace(/\u00ad/g, '-');
  const text = norm(op.text);
  // Spans (inline **bold**, *italic*, `code`) are drawn one object each; without, one object.
  const spans = op.spans?.length ? op.spans.map((sp) => ({ ...sp, text: norm(sp.text) })) : null;
  if (spans && spans.map((sp) => sp.text).join('') !== text) throw new Error(FAILED);

  const fontPtr = m.FPDFTextObj_GetFont(first);
  const font = readFont(m, fontPtr);
  const style = op.style;
  const knownChars = known ?? new Set(op.planKnown ?? knownCharsOf(listTextRuns(m, page))[font.name] ?? '');

  const original = getMatrix(m, mem, first);
  const fill = getColor(mem, (r, g, b, a) => m.FPDFPageObj_GetFillColor(first, r, g, b, a));
  const oldStroke = getColor(mem, (r, g, b, a) => m.FPDFPageObj_GetStrokeColor(first, r, g, b, a));
  const oldMode = m.FPDFTextObj_GetTextRenderMode(first);
  const oldStrokeWidth = mem.scratch(4, (p) => (m.FPDFPageObj_GetStrokeWidth(first, p) ? mem.f32(p, 1)[0] : 0));
  const raw = rawSize(m, mem, first) || 1;
  const scale = verticalScale(original) || 1;
  // Size on the page, and the factor the edit changes it by.
  const target = style?.fontSize && style.fontSize > 0 ? style.fontSize : raw * scale;
  const k = target / (raw * scale);
  const color: RGBA | null = style?.color ? [...style.color, fill?.[3] ?? 255] : fill;
  // Faked styles. The text is laid out upright (the spacing correction measures upright
  // widths) and slanted at the end; bold is drawn by also stroking the outlines in the fill
  // colour, which keeps the line's own font, so it works for any script the font has.
  const slanted = slantOf(original) > SLANTED;
  const matrix = slanted ? upright(original) : original;
  const strokeBold = oldMode === RENDER_FILL_STROKE;

  // Bold faked by drawing the text twice, a hair apart: the copy goes with the line and the
  // edit draws it again. PDFium's text reading drops such a copy, so it's never in the line.
  const bold = fakeBoldCopies(m, mem, page, first, new Set(ids), raw * scale);
  const lineBold = font.bold || strokeBold || !!bold.shift;
  const lineItalic = font.italic || slanted;

  /** How one piece is drawn, from its own bold/italic (undefined: as the line is). */
  const lookOf = (pieceText: string, wantBold: boolean | undefined, wantItalic: boolean | undefined, code: boolean) => {
    if (code) {
      // Inline code: Courier, with a real bold or oblique face where the code is meant to be.
      const std = standardFontFor({ ...font, mono: true, serif: false, bold: wantBold ?? lineBold, italic: wantItalic ?? lineItalic });
      const bad = outsideWinAnsi(pieceText);
      if (bad.length) throw unsupported(bad);
      return { plan: { kind: 'standard', font: std } as FontPlan, face: font, mode: RENDER_FILL, stroke: color, strokeWidth: 0, slant: false, copy: false };
    }
    // Turning off a real bold or italic face needs another font: the installed face if there
    // is one, else the closest standard one.
    let face: FontInfo = { ...font, bold: font.bold && wantBold !== false, italic: font.italic && wantItalic !== false };
    // A paragraph edit decides from all its text, so its lines don't end up in different fonts.
    let plan = planFont(face, !spans && op.planText ? norm(op.planText) : pieceText, knownChars);
    const styleOff = face.bold !== font.bold || face.italic !== font.italic;
    // Turning bold or italic on is faked (outline stroke, slant) unless a real face is installed.
    // A line already faking bold keeps faking it, so its unchanged text looks as before.
    const boldOn = wantBold === true && !font.bold && !strokeBold && !bold.shift;
    const italicOn = wantItalic === true && !font.italic;
    if (fonts && pieceText !== '' && (plan.kind !== 'keep' || styleOff || boldOn || italicOn)) {
      const want = { bold: face.bold || boldOn, italic: face.italic || italicOn };
      const sys = fonts(font.name, want.bold, want.italic);
      if (sys) {
        plan = { kind: 'system', font: sys };
        face = { ...face, ...want };
      }
    }
    if (plan.kind === 'unsupported') throw unsupported(plan.chars);
    if (plan.kind !== 'system' && styleOff && pieceText !== '') {
      const bad = outsideWinAnsi(pieceText);
      if (bad.length) throw unsupported(bad);
      plan = { kind: 'standard', font: standardFontFor(face) };
    }
    let mode = oldMode;
    let stroke = oldStroke;
    let strokeWidth = oldStrokeWidth * k;
    if (wantBold === false && strokeBold) mode = RENDER_FILL;
    if (wantBold === true && !face.bold && !strokeBold && !bold.shift && oldMode === RENDER_FILL) {
      mode = RENDER_FILL_STROKE;
      stroke = color;
      strokeWidth = BOLD_STROKE_EM * target;
    } else if (style?.color && strokeBold && oldStroke && fill && oldStroke.every((v, i) => v === fill[i])) {
      // A stroke that thickens the fill follows the new colour, or a red line would keep a black rim.
      stroke = color;
    }
    const slant = wantItalic === undefined ? slanted : wantItalic && !face.italic;
    // Bold turned off: the overprinted copies go with the line and aren't drawn again.
    return { plan, face, mode, stroke, strokeWidth, slant, copy: !!bold.shift && wantBold !== false };
  };

  // Every piece's font is settled (or refused) before the page is touched.
  const pieces = (spans ?? [{ text } as TextSpan]).map((sp) => ({
    text: sp.text,
    look: lookOf(sp.text, sp.bold ?? style?.bold, sp.italic ?? style?.italic, !!sp.code),
  }));

  const base = {
    type: 'restoreLine' as const,
    page: op.page,
    runTexts: op.expect,
    runIds: ids,
    ...(style ? { style } : {}),
    ...(spans ? { spans: op.spans } : {}),
    ...(op.planText ? { planText: op.planText } : {}),
    ...(op.planKnown !== undefined ? { planKnown: op.planKnown } : {}),
  };
  // PDFium can read neither character spacing (Tc) nor word spacing (Tw) and has no setter, so
  // a re-created object loses them and shrinks. Measure the original now to put the width back.
  const oldWidth = boundsWidth(m, mem, first);
  const oldText = op.expect[0];
  // On the original: a slanted one measures wider than its upright replacement would.
  const axisAligned = Math.abs(original[1]) < 1e-3 && Math.abs(original[2]) < 1e-3;
  const removed = [...ids, ...bold.ids];
  const t = trashObjects(m, page, removed, trash);
  if (text === '') {
    m.FPDFPage_GenerateContent(page);
    return { inverse: { ...base, remove: -1, trash: t.id, at: t.at, expect: '' } };
  }

  const at = shifted(ids[0], removed);
  /** Objects placed so far, in page order from `at`: taken off again if a later one is refused. */
  const placed: number[] = [];
  const fail = (e: Error): never => {
    for (let n = placed.length - 1; n >= 0; n--) {
      m.FPDFPage_RemoveObject(page, placed[n]);
      m.FPDFPageObj_Destroy(placed[n]);
    }
    untrash(m, page, t, trash);
    throw e;
  };

  type Look = (typeof pieces)[number]['look'];
  /** A new object in `fontHandle` with the first run's look, inserted next in line; null if refused. */
  const place = (fontHandle: number, size: number, mx: number[], s: string, look: Look): number | null => {
    const obj = m.FPDFPageObj_CreateTextObj(doc, fontHandle, size);
    if (!obj) return null;
    setText(m, mem, obj, s);
    copyMarks(m, mem, doc, first, obj);
    setMatrix(m, mem, obj, mx);
    if (color) m.FPDFPageObj_SetFillColor(obj, ...color);
    if (look.stroke) m.FPDFPageObj_SetStrokeColor(obj, ...look.stroke);
    if (look.strokeWidth > 0) m.FPDFPageObj_SetStrokeWidth(obj, look.strokeWidth);
    if (look.mode > 0) m.FPDFTextObj_SetTextRenderMode(obj, look.mode);
    if (m.FPDFPage_InsertObjectAtIndex(page, obj, at + placed.length)) return obj;
    m.FPDFPageObj_Destroy(obj);
    return null;
  };

  /**
   * Stretch the new object sideways by what the lost spacing used to add. The extra width per
   * character is read off the first run (its width against the same text in the new object),
   * then applied to the new text; for unchanged text that restores the width exactly. Glyphs
   * get a little wider than the original (spacing can't be set), but the layout holds.
   */
  const keepSpacing = (obj: number) => {
    const n0 = [...oldText].length;
    if (!axisAligned || n0 < 2 || !(oldWidth > 0)) return;
    const mx = getMatrix(m, mem, obj);
    const newWidth = boundsWidth(m, mem, obj);
    let probe = newWidth;
    if (oldText !== text) {
      setText(m, mem, obj, oldText);
      probe = boundsWidth(m, mem, obj);
      setText(m, mem, obj, text);
      setMatrix(m, mem, obj, mx);
    }
    const lost = oldWidth * k - probe;
    // Under 1% is measurement noise, not spacing.
    if (!(probe > 0) || !(newWidth > 0) || Math.abs(lost) < 0.01 * probe) return;
    const f = (newWidth + (lost / (n0 - 1)) * ([...text].length - 1)) / newWidth;
    if (!(f > 0.4 && f < 3)) return;
    setMatrix(m, mem, obj, [mx[0] * f, mx[1] * f, mx[2], mx[3], mx[4], mx[5]]);
  };

  /** Draw one piece with its origin at (x, y); the object, or a thrown error (page put back). */
  const drawPiece = (s: string, look: Look, x: number, y: number): number => {
    const mx = [matrix[0], matrix[1], matrix[2], matrix[3], x, y];
    let fallback: StandardFont | null = look.plan.kind === 'standard' ? look.plan.font : null;
    let installed = look.plan.kind === 'system' ? look.plan.font : 0;
    let obj: number | null = null;
    if (look.plan.kind === 'keep') {
      // Same font, same matrix; only the font size carries a size change.
      obj = place(fontPtr, raw * k, mx, s, look);
      // SetText succeeds even when the font lacks a glyph; only reading the text back shows it.
      const back = obj !== null ? readText(m, page, obj) : '';
      if (obj !== null && back !== s) {
        m.FPDFPage_RemoveObject(page, obj);
        m.FPDFPageObj_Destroy(obj);
        obj = null;
        // The installed font has the glyphs the subset lacks; without one, a standard font.
        installed = fonts?.(font.name, look.face.bold, look.face.italic) ?? 0;
        if (!installed && outsideWinAnsi(s).length) {
          // Name what the font lost, not every non-Latin character: a font can print a character
          // PDFium can't encode back (seen with 日 in a Chrome CID subset) while the rest work.
          const lost = lostChars(s, back);
          fail(unsupported(lost.length ? lost : outsideWinAnsi(s)));
        }
        if (!installed) fallback = standardFontFor(look.face);
      } else if (obj === null) {
        fail(new Error(FAILED));
      }
    }
    if (obj === null) {
      // The installed font, or a standard one: keep rotation and any horizontal stretch, but
      // move the size into the font size so the matrix has a unit-length y axis. An installed
      // font's handle belongs to the worker's cache and stays open.
      const std = installed ? 0 : m.FPDFText_LoadStandardFont(doc, fallback!);
      const use = installed || std;
      obj = use ? place(use, target, [mx[0] / scale, mx[1] / scale, mx[2] / scale, mx[3] / scale, x, y], s, look) : null;
      if (std) m.FPDFFont_Close(std);
      if (obj === null) return fail(new Error(FAILED));
      // The standard-font path had no read-back check: PDFium writes a wrong code (0xFF) for
      // characters it can't encode and still reports success.
      const back = readText(m, page, obj);
      if (back !== s) {
        m.FPDFPage_RemoveObject(page, obj);
        m.FPDFPageObj_Destroy(obj);
        const lost = lostChars(s, back);
        return fail(unsupported(lost.length ? lost : outsideWinAnsi(s).length ? outsideWinAnsi(s) : ['?']));
      }
    } else if (!spans && !gapWords) {
      // Matches the whole line's old width: only for a line drawn as one object.
      keepSpacing(obj);
    }
    placed.push(obj);
    return obj;
  };

  /** Slant (if the look asks) and add the fake-bold copy right after the object. */
  const finishPiece = (obj: number, s: string, look: Look) => {
    if (look.slant) {
      const mx = getMatrix(m, mem, obj);
      setMatrix(m, mem, obj, [mx[0], mx[1], mx[2] + ITALIC_SLANT * mx[0], mx[3] + ITALIC_SLANT * mx[1], mx[4], mx[5]]);
    }
    if (!look.copy || !bold.shift) return;
    const c = m.FPDFPageObj_CreateTextObj(doc, m.FPDFTextObj_GetFont(obj), rawSize(m, mem, obj) || 1);
    if (!c) return;
    setText(m, mem, c, s);
    copyMarks(m, mem, doc, obj, c);
    const mx = getMatrix(m, mem, obj);
    setMatrix(m, mem, c, [mx[0], mx[1], mx[2], mx[3], mx[4] + bold.shift[0], mx[5] + bold.shift[1]]);
    if (color) m.FPDFPageObj_SetFillColor(c, ...color);
    if (look.stroke) m.FPDFPageObj_SetStrokeColor(c, ...look.stroke);
    if (look.strokeWidth > 0) m.FPDFPageObj_SetStrokeWidth(c, look.strokeWidth);
    if (look.mode > 0) m.FPDFTextObj_SetTextRenderMode(c, look.mode);
    if (m.FPDFPage_InsertObjectAtIndex(page, c, at + placed.length)) placed.push(c);
    else m.FPDFPageObj_Destroy(c);
  };

  // The line keeps its own subset font. Such a subset often can't draw a space it is given:
  // Word's, for one, has the space's width but no glyph mapped for it, so a typed space draws
  // as a box (seen on fixtures/real/word.pdf). The font's known characters can't tell, since
  // the line reads back with spaces either way. So in a subset, words are drawn one object
  // each with a gap of the font's space between, which is also how most producers write them.
  // Only when the kept font draws every word: if it can't, the line falls back to a standard
  // font as one object (which has a space), rather than mixing two fonts word by word.
  /** Width of `s` drawn in the kept font, and whether it reads back as `s`; the probe is removed. */
  const tryKept = (s: string): { ok: boolean; width: number } => {
    const probe = place(fontPtr, raw * k, matrix, s, pieces[0].look);
    if (probe === null) return { ok: false, width: 0 };
    const ok = readText(m, page, probe) === s;
    const width = boundsWidth(m, mem, probe);
    m.FPDFPage_RemoveObject(page, probe);
    m.FPDFPageObj_Destroy(probe);
    return { ok, width };
  };
  /**
   * The word gap the line was really drawn with: its old width less the same text without its
   * spaces, per space. That includes any word spacing (Tw) and justification, which the font's
   * own space width doesn't, and some subsets report a space far wider than they draw.
   */
  let wordGap = 0;
  const keepsWords = () => {
    if (!tryKept(text.replace(/\s+/g, '')).ok) return false;
    const oldSpaces = (oldText.match(/\s/g) ?? []).length;
    if (op.expect.length === 1 && oldSpaces && axisAligned) {
      const tight = tryKept(oldText.replace(/\s/g, ''));
      const gap = (oldWidth * k - tight.width) / oldSpaces;
      if (tight.ok && gap > 0.05 * target && gap < target) wordGap = gap;
    }
    return true;
  };
  const gapWords = !spans && font.subset && pieces[0].look.plan.kind === 'keep' && /\S\s+\S/.test(text) && keepsWords();
  const drawn = gapWords ? text.split(/(?<=\s)(?=\S)/).map((w) => ({ text: w, look: pieces[0].look })) : pieces;

  if (!spans && !gapWords) {
    const obj = drawPiece(text, pieces[0].look, matrix[4], matrix[5]);
    finishPiece(obj, text, pieces[0].look);
    m.FPDFPage_GenerateContent(page);
    // The copy, if any, sits right after the line, where undo looks for it (restoreLine.copy).
    return { inverse: { ...base, remove: at, ...(placed.length > 1 ? { copy: true } : {}), trash: t.id, at: t.at, expect: readText(m, page, obj) } };
  }

  // Pieces one after the other along the baseline. Spaces at a piece's ends become a gap of the
  // font's own space instead of a glyph: a subset font often has no space glyph to draw, and
  // a gap is how producers write word spaces anyway (grouping reads it back as one).
  const ux = matrix[0] / (Math.hypot(matrix[0], matrix[1]) || 1);
  const uy = matrix[1] / (Math.hypot(matrix[0], matrix[1]) || 1);
  const space = mem.scratch(4, (p) => (m.FPDFFont_GetGlyphWidth(fontPtr, 32, raw * k, p) ? mem.f32(p, 1)[0] : 0)) * Math.hypot(matrix[0], matrix[1]);
  // Text reading (textlines.ts isSpace) counts a gap as a space from half the font's claimed
  // space on, so the measured gap never goes below a little over that, or the words would read
  // back run together.
  const spaceWidth = wordGap ? Math.max(wordGap, space > 0 ? 0.55 * space : 0) : space > 0 ? space : 0.278 * target;
  let pen = 0;
  for (const piece of drawn) {
    const lead = piece.text.length - piece.text.trimStart().length;
    const body = piece.text.trim();
    pen += lead * spaceWidth;
    if (body) {
      const obj = drawPiece(body, piece.look, matrix[4] + pen * ux, matrix[5] + pen * uy);
      pen += advanceOf(m, page, obj, matrix[4] + pen * ux, matrix[5] + pen * uy, ux, uy);
      finishPiece(obj, body, piece.look);
    }
    pen += (piece.text.length - lead - body.length) * spaceWidth;
  }
  if (!placed.length) fail(new Error(FAILED));
  m.FPDFPage_GenerateContent(page);
  return {
    inverse: { ...base, remove: at, count: placed.length, texts: placed.map((o) => readText(m, page, o)), trash: t.id, at: t.at, expect: text },
  };
}

/** How far along the baseline (ux, uy) from (x, y) the object's characters advance. */
function advanceOf(m: WrappedPdfiumModule, page: number, obj: number, x: number, y: number, ux: number, uy: number): number {
  const boxes = new Map<number, PdfRect>();
  objectTexts(m, page, boxes);
  const b = boxes.get(obj);
  if (!b) return 0;
  let far = 0;
  for (const [cx, cy] of [[b.left, b.bottom], [b.right, b.bottom], [b.left, b.top], [b.right, b.top]]) far = Math.max(far, (cx - x) * ux + (cy - y) * uy);
  return far;
}

/**
 * Fake-bold copies of `first`: other text objects (not in `skip`) in the same font, size and
 * shape, drawn the same width with their origin within a tenth of the font size. Their text
 * can't be compared, as PDFium's text reading leaves the overlapping copy out. `shift` is
 * where the first copy sits relative to `first`.
 */
function fakeBoldCopies(m: WrappedPdfiumModule, mem: WasmMem, page: number, first: number, skip: Set<number>, size: number): { ids: number[]; shift: [number, number] | null } {
  const a = getMatrix(m, mem, first);
  const font = m.FPDFTextObj_GetFont(first);
  const fontName = readFont(m, font).name;
  const raw = rawSize(m, mem, first);
  const width = boundsWidth(m, mem, first);
  const ids: number[] = [];
  let shift: [number, number] | null = null;
  for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) {
    if (skip.has(i)) continue;
    const obj = m.FPDFPage_GetObject(page, i);
    if (m.FPDFPageObj_GetType(obj) !== OBJ_TEXT) continue;
    const f = m.FPDFTextObj_GetFont(obj);
    // Usually the very same font; a copy may also load it again under another resource name.
    if (f !== font && readFont(m, f).name !== fontName) continue;
    if (Math.abs(rawSize(m, mem, obj) - raw) > 1e-3 * raw) continue;
    const b = getMatrix(m, mem, obj);
    if ([0, 1, 2, 3].some((k) => Math.abs(b[k] - a[k]) > 1e-3)) continue;
    const dx = b[4] - a[4];
    const dy = b[5] - a[5];
    if (!(dx || dy) || Math.hypot(dx, dy) > 0.1 * size) continue;
    if (Math.abs(boundsWidth(m, mem, obj) - width) > 0.01 * width + 0.01) continue;
    ids.push(i);
    shift ??= [dx, dy];
  }
  return { ids, shift };
}

/** Undo a setLineText: deletes the edited line and puts the untouched originals back where they were. */
export function applyRestoreLine(m: WrappedPdfiumModule, page: number, op: RestoreLine, trash: ObjectTrash): { inverse: EditOp } {
  const objs = trash.get(op.trash);
  if (!objs || objs.length !== op.at.length) throw Object.assign(new Error("This edit can't be undone any more"), { code: UNDO_GONE });
  const mem = createMem(m);
  /** The objects the edit inserted, in page order from op.remove. */
  let made: number[] = [];
  if (op.remove >= 0 && op.count !== undefined) {
    // Drawn in spans: every object must still be there and read as it did.
    for (let k = 0; k < op.count; k++) {
      const o = textObjectAt(m, page, op.remove + k);
      if (o === null || readText(m, page, o) !== (op.texts?.[k] ?? '')) throw new Error(STALE);
      made.push(o);
    }
  } else if (op.remove >= 0) {
    const obj = textObjectAt(m, page, op.remove);
    if (obj === null || readText(m, page, obj) !== op.expect) throw new Error(STALE);
    made = [obj];
    // A fake-bold copy, right after the line. Text reading drops it as an overlap, so it's
    // recognised by shape: the same width in the same font.
    if (op.copy) {
      const copy = textObjectAt(m, page, op.remove + 1);
      if (copy === null || m.FPDFTextObj_GetFont(copy) !== m.FPDFTextObj_GetFont(obj) || Math.abs(boundsWidth(m, mem, copy) - boundsWidth(m, mem, obj)) > 0.01)
        throw new Error(STALE);
      made.push(copy);
    }
  }

  // Last first, so the indices before stay valid; put back in order if PDFium refuses one.
  for (let k = made.length - 1; k >= 0; k--) {
    if (m.FPDFPage_RemoveObject(page, made[k])) continue;
    for (let j = k + 1; j < made.length; j++) m.FPDFPage_InsertObjectAtIndex(page, made[j], op.remove + j);
    throw new Error(FAILED);
  }
  try {
    insertAll(m, page, op.at, objs);
  } catch (e) {
    made.forEach((o, j) => m.FPDFPage_InsertObjectAtIndex(page, o, op.remove + j));
    throw e;
  }
  for (const o of made) m.FPDFPageObj_Destroy(o);
  trash.delete(op.trash);
  m.FPDFPage_GenerateContent(page);
  return {
    inverse: {
      type: 'setLineText',
      page: op.page,
      runIds: op.runIds,
      expect: op.runTexts,
      text: op.expect,
      ...(op.style ? { style: op.style } : {}),
      ...(op.spans ? { spans: op.spans } : {}),
      ...(op.planText ? { planText: op.planText } : {}),
      ...(op.planKnown !== undefined ? { planKnown: op.planKnown } : {}),
    },
  };
}

/** Apply either line op (the worker and tests share this). */
export function applyLineOp(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  op: LineOp,
  trash: ObjectTrash,
  known?: ReadonlySet<string>,
  fonts?: FontLookup,
): { inverse: EditOp } {
  return op.type === 'setLineText' ? applySetLineText(m, doc, page, op, trash, known, fonts) : applyRestoreLine(m, page, op, trash);
}

// ---- paragraphs ----------------------------------------------------------------------
//
// A paragraph edit (reflowParagraph) is planned here as ordinary line ops: setLineText for each
// existing line (empty for the ones no longer needed), and for extra lines first an addTextLine
// that copies the last line's look, then a setLineText on it. Every font decision, fallback and
// spacing fix stays in applySetLineText; this only decides what each line says.

type AddTextLine = Extract<EditOp, { type: 'addTextLine' }>;
type RemoveTextLine = Extract<EditOp, { type: 'removeTextLine' }>;
type ReflowParagraph = Extract<EditOp, { type: 'reflowParagraph' }>;
const LINE_ID_KEY = 'CaretViewId';

/** Whether any of the object's marks carries `id` (an object can carry an old one copied along). */
function carriesId(m: WrappedPdfiumModule, mem: WasmMem, obj: number, id: string): boolean {
  for (let i = 0, n = m.FPDFPageObj_CountMarks(obj); i < n; i++) {
    const mk = m.FPDFPageObj_GetMark(obj, i);
    if (wideOut(m, mem, (b, l, o) => m.FPDFPageObjMark_GetParamStringValue(mk, LINE_ID_KEY, b, l, o)) === id) return true;
  }
  return false;
}

export function applyAddTextLine(m: WrappedPdfiumModule, doc: number, page: number, op: AddTextLine): { inverse: EditOp } {
  const mem = createMem(m);
  const like = textObjectAt(m, page, op.like);
  if (like === null || readText(m, page, like) !== op.likeText) throw new Error(STALE);
  const obj = m.FPDFPageObj_CreateTextObj(doc, m.FPDFTextObj_GetFont(like), rawSize(m, mem, like) || 1);
  if (!obj) throw new Error(FAILED);
  setText(m, mem, obj, op.likeText);
  copyMarks(m, mem, doc, like, obj);
  const mx = getMatrix(m, mem, like);
  setMatrix(m, mem, obj, [mx[0], mx[1], mx[2], mx[3], op.x, op.y]);
  const fill = getColor(mem, (r, g, b, a) => m.FPDFPageObj_GetFillColor(like, r, g, b, a));
  const stroke = getColor(mem, (r, g, b, a) => m.FPDFPageObj_GetStrokeColor(like, r, g, b, a));
  if (fill) m.FPDFPageObj_SetFillColor(obj, ...fill);
  if (stroke) m.FPDFPageObj_SetStrokeColor(obj, ...stroke);
  const sw = mem.scratch(4, (p) => (m.FPDFPageObj_GetStrokeWidth(like, p) ? mem.f32(p, 1)[0] : 0));
  if (sw > 0) m.FPDFPageObj_SetStrokeWidth(obj, sw);
  const mode = m.FPDFTextObj_GetTextRenderMode(like);
  if (mode > 0) m.FPDFTextObj_SetTextRenderMode(obj, mode);
  const mk = m.FPDFPageObj_AddMark(obj, 'Span');
  if (mk) m.FPDFPageObjMark_SetStringParam(doc, obj, mk, LINE_ID_KEY, op.id);
  m.FPDFPage_InsertObject(page, obj);
  if (readText(m, page, obj) !== op.likeText) {
    m.FPDFPage_RemoveObject(page, obj);
    m.FPDFPageObj_Destroy(obj);
    throw new Error(FAILED);
  }
  m.FPDFPage_GenerateContent(page);
  return { inverse: { ...op, type: 'removeTextLine' } };
}

export function applyRemoveTextLine(m: WrappedPdfiumModule, page: number, op: RemoveTextLine): { inverse: EditOp } {
  const mem = createMem(m);
  let removed = 0;
  for (let i = m.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
    const obj = m.FPDFPage_GetObject(page, i);
    if (!carriesId(m, mem, obj, op.id) || !m.FPDFPage_RemoveObject(page, obj)) continue;
    m.FPDFPageObj_Destroy(obj);
    removed++;
  }
  if (!removed) throw new Error(STALE);
  m.FPDFPage_GenerateContent(page);
  return { inverse: { ...op, type: 'addTextLine' } };
}

type AddPageText = Extract<EditOp, { type: 'addPageText' }>;
type RemovePageText = Extract<EditOp, { type: 'removePageText' }>;

/**
 * Write new text on the page. `unicodeFont` gives the embedded Unicode font for text the standard
 * font can't encode (null when there is none); its handle belongs to the caller.
 */
export function applyAddPageText(m: WrappedPdfiumModule, doc: number, page: number, op: AddPageText, unicodeFont: () => number | null): { inverse: EditOp } {
  const mem = createMem(m);
  const text = op.text.replace(/\u00a0/g, ' ');
  if (!text.trim() || !(op.size > 0)) throw new Error(FAILED);
  const wide = outsideWinAnsi(text).length > 0;
  const uni = wide ? unicodeFont() : 0;
  if (wide && !uni) throw unsupported(outsideWinAnsi(text));
  const std = wide ? 0 : m.FPDFText_LoadStandardFont(doc, op.font);
  try {
    const obj = m.FPDFPageObj_CreateTextObj(doc, uni || std, op.size);
    if (!obj) throw new Error(FAILED);
    setText(m, mem, obj, text);
    // /Rotate turns the page clockwise on screen: turn the text with it so it reads level.
    const r = (m.FPDFPage_GetRotation(page) & 3) * (Math.PI / 2);
    const c = Math.round(Math.cos(r));
    const s = Math.round(Math.sin(r));
    setMatrix(m, mem, obj, [c, s, -s, c, op.x, op.y]);
    m.FPDFPageObj_SetFillColor(obj, op.color[0], op.color[1], op.color[2], 255);
    const mk = m.FPDFPageObj_AddMark(obj, 'Span');
    if (mk) m.FPDFPageObjMark_SetStringParam(doc, obj, mk, LINE_ID_KEY, op.id);
    m.FPDFPage_InsertObject(page, obj);
    const back = readText(m, page, obj);
    if (back !== text) {
      m.FPDFPage_RemoveObject(page, obj);
      m.FPDFPageObj_Destroy(obj);
      const lost = lostChars(text, back);
      throw unsupported(lost.length ? lost : ['?']);
    }
    m.FPDFPage_GenerateContent(page);
    return { inverse: { ...op, type: 'removePageText' } };
  } finally {
    if (std) m.FPDFFont_Close(std);
  }
}

export function applyRemovePageText(m: WrappedPdfiumModule, page: number, op: RemovePageText): { inverse: EditOp } {
  applyRemoveTextLine(m, page, { type: 'removeTextLine', page: op.page, like: -1, likeText: '', x: op.x, y: op.y, id: op.id });
  return { inverse: { ...op, type: 'addPageText' } };
}

/**
 * The line ops that redraw a paragraph with `op.text`, in the order they must run: added lines
 * first (appended after every object), then each line's new text from the highest object
 * index down, so no edit moves the objects a later one names. Throws, changing nothing, when
 * the page no longer matches or the lines' objects interleave.
 */
export function planReflow(m: WrappedPdfiumModule, doc: number, page: number, op: ReflowParagraph, newId: () => string): EditOp[] {
  const mem = createMem(m);
  if (op.lines.length < 1 || !(op.leading > 0) || !(op.right > op.left)) throw new Error(FAILED);
  const texts = objectTexts(m, page);
  for (const l of op.lines) {
    if (!l.runIds.length || l.runIds.length !== l.expect.length) throw new Error(STALE);
    l.runIds.forEach((id, k) => {
      const o = textObjectAt(m, page, id);
      if (o === null || (texts.get(o) ?? '') !== l.expect[k]) throw new Error(STALE);
    });
  }
  // Each line's objects must form a block of indices apart from the others' (they almost
  // always do: producers write a paragraph line by line).
  const spans = op.lines.map((l) => [Math.min(...l.runIds), Math.max(...l.runIds)]).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++)
    if (spans[i][0] <= spans[i - 1][1]) throw new Error("This paragraph's lines are stored mixed together, so it can't be re-wrapped. Edit its lines one at a time.");

  // Measure words in the first line's font, size and stretch, the way the edit will draw them.
  const first = textObjectAt(m, page, op.lines[0].runIds[0])!;
  const font = m.FPDFTextObj_GetFont(first);
  const size = rawSize(m, mem, first) || 1;
  const mx = getMatrix(m, mem, first);
  const probe = m.FPDFPageObj_CreateTextObj(doc, font, size);
  if (!probe) throw new Error(FAILED);
  const widths = new Map<string, number>();
  const measure = (s: string) => {
    let w = widths.get(s);
    if (w !== undefined) return w;
    setText(m, mem, probe, s);
    setMatrix(m, mem, probe, [mx[0], mx[1], mx[2], mx[3], 0, 0]);
    w = boundsWidth(m, mem, probe);
    widths.set(s, w);
    return w;
  };
  let lines: string[];
  try {
    // Bounds cover ink, not advances. A word drawn twice in a row measures one advance more than
    // once, with no other letter involved (a subset font may lack any letter used as a probe).
    const advance = (w: string) => Math.max(0, measure(w + w) - measure(w));
    // The space as the paragraph was printed: a line's width less its words. Subsets often have
    // no space glyph to measure (Word's draws word gaps as positioning), so this is the only
    // reliable source, and it is the gap the line editor keeps when it redraws a line.
    const em = size * Math.hypot(mx[2], mx[3]);
    let space = 0;
    let best = 0;
    for (const l of op.lines) {
      const text = l.expect.join(' ');
      const spaces = (text.trim().match(/\s+/g) ?? []).length;
      if (spaces <= best) continue;
      const boxes = l.runIds.map((id) => textObjectAt(m, page, id)!).map((o) => boundsOf(m, mem, o)).filter((r): r is PdfRect => !!r);
      if (!boxes.length) continue;
      const width = Math.max(...boxes.map((r) => r.right)) - Math.min(...boxes.map((r) => r.left));
      const words = text.split(/\s+/).filter(Boolean);
      const inked = words.reduce((sum, w, i) => sum + (i < words.length - 1 ? advance(w) : measure(w)), 0);
      const gap = (width - inked) / spaces;
      if (gap > 0.1 * em && gap < 0.8 * em) [space, best] = [gap, spaces];
    }
    if (!space) space = 0.25 * em;
    lines = wrapWords(op.text, advance, space, op.right - op.firstLeft, op.right - op.left);
  } finally {
    m.FPDFPageObj_Destroy(probe);
  }
  if (lines.length === 1 && !lines[0]) lines = [];

  const planText = lines.join(' ');
  // The letters the font has printed, read once now: the line edits run one after another, and
  // a letter moved from a lower line to the first would otherwise look unknown by then.
  const fontName = listTextRuns(m, page).find((r) => r.id === op.lines[0].runIds[0])?.font.name ?? '';
  const planKnown = knownCharsOf(listTextRuns(m, page))[fontName] ?? '';
  const ops: EditOp[] = [];
  const old = op.lines;
  const last = old[old.length - 1];
  const lastY = getMatrix(m, mem, textObjectAt(m, page, last.runIds[0])!)[5];
  const extra = Math.max(0, lines.length - old.length);
  const count = m.FPDFPage_CountObjects(page);
  const lineOps: { at: number; op: EditOp }[] = [];
  for (let j = 0; j < extra; j++) {
    const id = newId();
    ops.push({ type: 'addTextLine', page: op.page, like: last.runIds[0], likeText: last.expect[0], x: op.left, y: lastY - op.leading * (j + 1), id });
    lineOps.push({ at: count + j, op: { type: 'setLineText', page: op.page, runIds: [count + j], expect: [last.expect[0]], text: lines[old.length + j], planText, planKnown } });
  }
  old.forEach((l, i) => {
    lineOps.push({ at: Math.min(...l.runIds), op: { type: 'setLineText', page: op.page, runIds: l.runIds, expect: l.expect, text: lines[i] ?? '', ...(planText ? { planText, planKnown } : {}) } });
  });
  lineOps.sort((a, b) => b.at - a.at);
  return [...ops, ...lineOps.map((x) => x.op)];
}

// ---- images and drawings ---------------------------------------------------------------
//
// Moving, resizing and deleting the non-text objects on a page. Deleting uses the same trash
// as line edits, so undo puts back the very objects that were removed, not copies.

type TransformObjects = Extract<EditOp, { type: 'transformObjects' }>;
type DeleteObjects = Extract<EditOp, { type: 'deleteObjects' }>;
type RestoreObjects = Extract<EditOp, { type: 'restoreObjects' }>;
export type ObjectOp = TransformObjects | DeleteObjects | RestoreObjects;

const OBJECT_STALE = 'The page changed since this was read. Try again.';
const OBJECT_FAILED = "Couldn't change this page";
// FPDF_PAGEOBJ_* values; text (1) is edited as lines instead, so it is not listed here.
const KINDS: Record<number, PageObjectInfo['kind']> = { 2: 'path', 3: 'image', 4: 'shading', 5: 'form' };

const boundsOf = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): PdfRect | null =>
  mem.scratch(16, (p) => {
    if (!m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12)) return null;
    const [left, bottom, right, top] = mem.f32(p, 4);
    return { left, bottom, right, top };
  });

/** The non-text objects at the top level of the page, in content order. */
export function listObjects(m: WrappedPdfiumModule, page: number): PageObjectInfo[] {
  const mem = createMem(m);
  const out: PageObjectInfo[] = [];
  const count = m.FPDFPage_CountObjects(page);
  for (let id = 0; id < count; id++) {
    const obj = m.FPDFPage_GetObject(page, id);
    const kind = KINDS[m.FPDFPageObj_GetType(obj)];
    if (!kind) continue;
    const bounds = boundsOf(m, mem, obj);
    if (!bounds) continue;
    out.push(kind === 'form' && formHasText(m, obj) ? { id, kind, bounds, hasText: true } : { id, kind, bounds });
  }
  return out;
}

/** Whether a form XObject draws any text, nested forms included (a few levels deep). */
function formHasText(m: WrappedPdfiumModule, form: number, depth = 0): boolean {
  if (depth > 8) return false;
  for (let i = 0, n = m.FPDFFormObj_CountObjects(form); i < n; i++) {
    const obj = m.FPDFFormObj_GetObject(form, i);
    const type = m.FPDFPageObj_GetType(obj);
    if (type === OBJ_TEXT || (type === OBJ_FORM && formHasText(m, obj, depth + 1))) return true;
  }
  return false;
}

/**
 * The objects `ids` if each is still there with the kind it was listed with; throws otherwise.
 * Indices are all the op carries, so a kind mismatch or a missing index is how a page that
 * changed underneath it shows (an object count that grew without changing any kind can't be
 * told apart, but then the indices still point at objects of the kind the user picked).
 */
function objectsAt(m: WrappedPdfiumModule, page: number, ids: number[], kinds: PageObjectInfo['kind'][]): number[] {
  if (!ids.length || ids.length !== kinds.length || new Set(ids).size !== ids.length) throw new Error(OBJECT_STALE);
  const count = m.FPDFPage_CountObjects(page);
  return ids.map((id, k) => {
    if (!Number.isInteger(id) || id < 0 || id >= count) throw new Error(OBJECT_STALE);
    const obj = m.FPDFPage_GetObject(page, id);
    if (!obj || KINDS[m.FPDFPageObj_GetType(obj)] !== kinds[k]) throw new Error(OBJECT_STALE);
    return obj;
  });
}

const usable = (r: PdfRect) =>
  [r.left, r.bottom, r.right, r.top].every(Number.isFinite) && r.right - r.left > 0 && r.top - r.bottom > 0;

/** Map the objects so the box `from` becomes `to`: scale about from's corner, then move it onto to's. */
export function applyTransformObjects(m: WrappedPdfiumModule, page: number, op: TransformObjects): { inverse: EditOp } {
  const { from, to } = op;
  // A flat box would scale the objects to nothing, and its inverse would divide by zero.
  if (!usable(from) || !usable(to)) throw new Error("An object can't be made that small");
  const objs = objectsAt(m, page, op.ids, op.kinds);
  const sx = (to.right - to.left) / (from.right - from.left);
  const sy = (to.top - to.bottom) / (from.top - from.bottom);
  // Transform left-multiplies, so this applies after whatever the object's matrix already does.
  for (const obj of objs) m.FPDFPageObj_Transform(obj, sx, 0, 0, sy, to.left - from.left * sx, to.bottom - from.bottom * sy);
  m.FPDFPage_GenerateContent(page);
  return { inverse: { ...op, from: to, to: from } };
}

/** Take the objects `ids` off the page into the trash. */
export function applyDeleteObjects(m: WrappedPdfiumModule, page: number, op: DeleteObjects, trash: ObjectTrash): { inverse: EditOp } {
  objectsAt(m, page, op.ids, op.kinds);
  const t = trashObjects(m, page, op.ids, trash);
  m.FPDFPage_GenerateContent(page);
  return { inverse: { type: 'restoreObjects', page: op.page, trash: t.id, at: t.at } };
}

/** Undo of deleteObjects: the kept objects go back exactly where they were. */
export function applyRestoreObjects(m: WrappedPdfiumModule, page: number, op: RestoreObjects, trash: ObjectTrash): { inverse: EditOp } {
  const objs = trash.get(op.trash);
  if (!objs || objs.length !== op.at.length) throw Object.assign(new Error("This edit can't be undone any more"), { code: UNDO_GONE });
  const kinds = objs.map((o) => KINDS[m.FPDFPageObj_GetType(o)]);
  if (kinds.some((k) => !k)) throw new Error(OBJECT_FAILED);
  insertAll(m, page, op.at, objs);
  trash.delete(op.trash);
  m.FPDFPage_GenerateContent(page);
  return { inverse: { type: 'deleteObjects', page: op.page, ids: op.at, kinds } };
}

/** Apply any of the object ops (the worker and tests share this). */
export function applyObjectOp(m: WrappedPdfiumModule, page: number, op: ObjectOp, trash: ObjectTrash): { inverse: EditOp } {
  switch (op.type) {
    case 'transformObjects':
      return applyTransformObjects(m, page, op);
    case 'deleteObjects':
      return applyDeleteObjects(m, page, op, trash);
    case 'restoreObjects':
      return applyRestoreObjects(m, page, op, trash);
  }
}

// ---- signatures and permissions ----------------------------------------------------------

/**
 * What the document says about being changed. Editing content invalidates a signature, and a
 * document whose permissions drop "modify contents" (bit 3, value 4) asks not to be edited.
 * PDFium returns all ones for an unencrypted file, which has the bit set, so it's allowed.
 */
export function docSafety(m: WrappedPdfiumModule, doc: number): { signatures: number; canModify: boolean } {
  const count = m.FPDF_GetSignatureCount(doc);
  return {
    // -1 means the count couldn't be read: no signature we know of.
    signatures: count > 0 ? count : 0,
    canModify: (m.FPDF_GetDocPermissions(doc) & 4) !== 0,
  };
}

/** PDFium can return values that are not code points (negative, surrogates, > 0x10FFFF); fromCodePoint would throw. */
export function safeChar(cp: number): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '�';
}
