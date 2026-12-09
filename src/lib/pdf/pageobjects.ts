// Reading the objects already on a page. Worker-side code: it takes the PDFium module as a
// parameter and must never be imported from the main thread.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { EditOp, FontInfo, LineStyle, RGBA, TextRun } from './protocol';
import { createMem, type WasmMem } from './wasmmem';
import { outsideWinAnsi, planFont, standardFontFor, type StandardFont } from '../edit/fontplan';

const OBJ_TEXT = 1;
const RENDER_INVISIBLE = 3;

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
  return {
    name,
    family,
    flags,
    embedded: !!m.FPDFFont_GetIsEmbedded(font),
    subset: /^[A-Z]{6}\+/.test(name),
    bold: (flags & FLAG_FORCE_BOLD) !== 0 || /bold|black|heavy/i.test(name),
    italic: (flags & FLAG_ITALIC) !== 0 || /italic|oblique/i.test(name),
    serif: (flags & FLAG_SERIF) !== 0 || (/times|serif|georgia|garamond|palatino|minion|cambria/i.test(label) && !/sans/i.test(label)),
    mono: (flags & FLAG_FIXED_PITCH) !== 0 || /courier|mono|consolas|fixed/i.test(label),
  };
}

/**
 * The text each object on the page holds, from one pass over a text page. Spaces and line
 * breaks PDFium infers between two objects are left out: they belong to the layout, not the
 * object, and change with whatever is next to it.
 */
function objectTexts(m: WrappedPdfiumModule, page: number): Map<number, string> {
  const out = new Map<number, string>();
  const tp = m.FPDFText_LoadPage(page);
  try {
    const n = m.FPDFText_CountChars(tp);
    // Generated characters are held back until the next real one: inside an object they are
    // word spaces drawn as a gap (`[(Hello) -1000 (world)] TJ`) and belong to its text.
    let last = 0;
    let held = '';
    for (let i = 0; i < n; i++) {
      const ch = String.fromCodePoint(m.FPDFText_GetUnicode(tp, i));
      if (m.FPDFText_IsGenerated(tp, i) === 1) {
        held += ch;
        continue;
      }
      const obj = m.FPDFText_GetTextObject(tp, i);
      if (!obj) continue;
      out.set(obj, (out.get(obj) ?? '') + (obj === last ? held : '') + ch);
      last = obj;
      held = '';
    }
  } finally {
    m.FPDFText_ClosePage(tp);
  }
  return out;
}

/** All visible, non-empty text objects on the page, in content order. */
export function listTextRuns(m: WrappedPdfiumModule, page: number): TextRun[] {
  const mem = createMem(m);
  const runs: TextRun[] = [];
  const texts = objectTexts(m, page);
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
    // font size times the matrix's vertical scale. hypot(c, d) is the length of the y axis
    // vector, which stays correct under rotation (unlike using d alone).
    const fontSize = rawSize * Math.hypot(matrix[2], matrix[3]);
    const color = mem.scratch(16, (p) => {
      if (!m.FPDFPageObj_GetFillColor(obj, p, p + 4, p + 8, p + 12)) return [0, 0, 0] as [number, number, number];
      const u = mem.u32(p, 3);
      return [u[0], u[1], u[2]] as [number, number, number];
    });
    const fontPtr = m.FPDFTextObj_GetFont(obj);

    runs.push({
      id,
      text,
      bounds,
      baseline: { x: matrix[4], y: matrix[5] },
      angle: Math.atan2(matrix[1], matrix[0]),
      fontSize,
      font: readFont(m, fontPtr),
      color,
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
// Objects taken off a page by an edit are owned by the worker until undo puts them back. They
// live in a "trash" map (id to handles, in ascending original index order) and must be
// destroyed with emptyObjectTrash before their document closes.

type SetLineText = Extract<EditOp, { type: 'setLineText' }>;
type RestoreLine = Extract<EditOp, { type: 'restoreLine' }>;
export type ObjectTrash = Map<number, number[]>;
export type LineOp = SetLineText | RestoreLine;

const STALE = 'The page changed since this text was read. Try again.';
// Ids only ever grow, so an old undo step can never pick up someone else's objects.
let nextTrashId = 1;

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

const getFill = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): RGBA =>
  mem.scratch(16, (p) => {
    if (!m.FPDFPageObj_GetFillColor(obj, p, p + 4, p + 8, p + 12)) return [0, 0, 0, 255] as RGBA;
    const u = mem.u32(p, 4);
    return [u[0], u[1], u[2], u[3]] as RGBA;
  });

const setFill = (m: WrappedPdfiumModule, obj: number, c: RGBA) => m.FPDFPageObj_SetFillColor(obj, c[0], c[1], c[2], c[3]);

const rawSize = (m: WrappedPdfiumModule, mem: WasmMem, obj: number): number =>
  mem.scratch(4, (p) => (m.FPDFTextObj_GetFontSize(obj, p) ? mem.f32(p, 1)[0] : 0));

/** Where the object at `id` ends up once the objects at `removed` are gone. */
const shifted = (id: number, removed: number[]) => id - removed.filter((r) => r < id).length;

/** The text object at `id`, or null if there is none (the page changed). */
function textObjectAt(m: WrappedPdfiumModule, page: number, id: number): number | null {
  if (!Number.isInteger(id) || id < 0 || id >= m.FPDFPage_CountObjects(page)) return null;
  const obj = m.FPDFPage_GetObject(page, id);
  return obj && m.FPDFPageObj_GetType(obj) === OBJ_TEXT ? obj : null;
}

/** Take objects off the page (highest index first, so lower indices stay valid) into the trash. */
function trashObjects(m: WrappedPdfiumModule, page: number, ids: number[], trash: ObjectTrash): { id: number; at: number[] } {
  if (!ids.length) return { id: -1, at: [] };
  const at = [...ids].sort((a, b) => a - b);
  const objs = at.map((i) => m.FPDFPage_GetObject(page, i));
  for (let k = at.length - 1; k >= 0; k--) {
    if (!m.FPDFPage_RemoveObject(page, objs[k])) throw new Error("Couldn't change the text on this page");
  }
  const id = nextTrashId++;
  trash.set(id, objs);
  return { id, at };
}

/**
 * Set the text of a line made of the text objects `op.runIds`. Throws, changing nothing, when
 * the page no longer matches `op.expect` or the font can't show the text. `known` is the set of
 * characters printed in the first run's font on this page (read from the page if omitted).
 */
export function applySetLineText(
  m: WrappedPdfiumModule,
  doc: number,
  page: number,
  op: SetLineText,
  trash: ObjectTrash,
  known?: ReadonlySet<string>,
): { inverse: EditOp } {
  const mem = createMem(m);

  // Every check runs before the page is touched, so a refused edit changes nothing.
  if (!op.runIds.length || new Set(op.runIds).size !== op.runIds.length) throw new Error(STALE);
  const objs = op.runIds.map((id) => textObjectAt(m, page, id));
  const first = objs[0];
  if (objs.some((o) => o === null) || first === null || readText(m, page, first) !== op.expect) throw new Error(STALE);

  const font = readFont(m, m.FPDFTextObj_GetFont(first));
  const knownChars = known ?? new Set(knownCharsOf(listTextRuns(m, page))[font.name] ?? '');
  const plan = planFont(font, op.text, knownChars);
  if (plan.kind === 'unsupported') throw new Error("These characters can't be used in this font: " + plan.chars.join(' '));

  const firstId = op.runIds[0];
  const matrix = getMatrix(m, mem, first);
  const color = getFill(m, mem, first);
  const pageSize = rawSize(m, mem, first) * Math.hypot(matrix[2], matrix[3]);
  const style = op.style;
  const target = style?.fontSize && style.fontSize > 0 ? style.fontSize : pageSize;
  const newColor: RGBA = style?.color ? [...style.color, color[3]] : color;
  const base = {
    type: 'restoreLine' as const,
    page: op.page,
    text: op.expect,
    runIds: op.runIds,
    ...(style ? { style } : {}),
  };

  const finish = (inverse: EditOp) => {
    m.FPDFPage_GenerateContent(page);
    return { inverse };
  };

  if (op.text === '') {
    const t = trashObjects(m, page, op.runIds, trash);
    return finish({ ...base, remove: -1, trash: t.id, at: t.at, expect: '' });
  }

  let fallback: StandardFont | null = plan.kind === 'standard' ? plan.font : null;
  if (plan.kind === 'keep') {
    setText(m, mem, first, op.text);
    // SetText succeeds even when the font lacks a glyph; only reading the text back shows it.
    if (readText(m, page, first) === op.text) {
      // Scale about the object's own origin (its baseline start), so the line stays put.
      const k = target / (pageSize || target);
      if (k !== 1) setMatrix(m, mem, first, [matrix[0] * k, matrix[1] * k, matrix[2] * k, matrix[3] * k, matrix[4], matrix[5]]);
      if (style?.color) setFill(m, first, newColor);
      const others = op.runIds.slice(1);
      const t = trashObjects(m, page, others, trash);
      return finish({
        ...base,
        remove: -1,
        trash: t.id,
        at: t.at,
        expect: op.text,
        kept: { at: shifted(firstId, others), matrix, color },
      });
    }
    setText(m, mem, first, op.expect);
    const bad = outsideWinAnsi(op.text);
    if (bad.length) throw new Error("These characters can't be used in this font: " + bad.join(' '));
    fallback = standardFontFor(font);
  }

  // Replace: a new object in a standard font, placed and coloured like the first run.
  const std = m.FPDFText_LoadStandardFont(doc, fallback!);
  const obj = std ? m.FPDFPageObj_CreateTextObj(doc, std, target) : 0;
  if (std) m.FPDFFont_Close(std);
  if (!obj) throw new Error("Couldn't change the text on this page");
  setText(m, mem, obj, op.text);
  // Keep rotation and any horizontal stretch, but move the size into the font size so the
  // object's matrix has a unit-length y axis.
  const u = Math.hypot(matrix[2], matrix[3]) || 1;
  setMatrix(m, mem, obj, [matrix[0] / u, matrix[1] / u, matrix[2] / u, matrix[3] / u, matrix[4], matrix[5]]);
  setFill(m, obj, newColor);
  const mode = m.FPDFTextObj_GetTextRenderMode(first);
  if (mode > 0) m.FPDFTextObj_SetTextRenderMode(obj, mode);

  const t = trashObjects(m, page, op.runIds, trash);
  const at = shifted(firstId, op.runIds);
  if (!m.FPDFPage_InsertObjectAtIndex(page, obj, at)) {
    m.FPDFPageObj_Destroy(obj);
    restoreObjects(m, page, t.at, trash.get(t.id)!);
    trash.delete(t.id);
    throw new Error("Couldn't change the text on this page");
  }
  return finish({
    ...base,
    remove: at,
    trash: t.id,
    at: t.at,
    expect: readText(m, page, obj),
  });
}

function restoreObjects(m: WrappedPdfiumModule, page: number, at: number[], objs: number[]) {
  at.forEach((i, k) => m.FPDFPage_InsertObjectAtIndex(page, objs[k], i));
}

/** Undo a setLineText: puts the original objects back exactly where they were. */
export function applyRestoreLine(m: WrappedPdfiumModule, page: number, op: RestoreLine, trash: ObjectTrash): { inverse: EditOp } {
  const mem = createMem(m);
  const edited = op.kept ? op.kept.at : op.remove;
  const obj = edited >= 0 ? textObjectAt(m, page, edited) : null;
  if (edited >= 0 && (obj === null || readText(m, page, obj) !== op.expect)) throw new Error(STALE);
  const objs = op.trash >= 0 ? trash.get(op.trash) : [];
  if (!objs || objs.length !== op.at.length) throw new Error("This edit can't be undone any more");

  if (op.kept && obj) {
    setText(m, mem, obj, op.text);
    setMatrix(m, mem, obj, op.kept.matrix);
    setFill(m, obj, op.kept.color);
  } else if (obj) {
    m.FPDFPage_RemoveObject(page, obj);
    m.FPDFPageObj_Destroy(obj);
  }
  restoreObjects(m, page, op.at, objs);
  trash.delete(op.trash);
  m.FPDFPage_GenerateContent(page);
  return {
    inverse: {
      type: 'setLineText',
      page: op.page,
      runIds: op.runIds,
      expect: op.text,
      text: op.expect,
      ...(op.style ? { style: op.style } : {}),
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
): { inverse: EditOp } {
  return op.type === 'setLineText' ? applySetLineText(m, doc, page, op, trash, known) : applyRestoreLine(m, page, op, trash);
}
