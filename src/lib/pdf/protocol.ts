// Messages between the main thread and the PDFium worker, plus the plain data
// types they carry. Everything here must survive structured cloning.

import type { PageRef } from './pagerefs';
import type { WatermarkSpec } from './watermark';
import type { OcrWord } from '../ocr/layout';
import type { StandardFont } from '../edit/fontplan';
import type { PageStampStyle } from './pagestamp';
import type { Slot } from '../edit/pagetext';
import type { AttachmentInfo, MetaKey } from './docdata';
import type { PageGeometry } from './coords';

export interface PageSize {
  width: number; // PDF points (1/72 inch), as displayed (after /Rotate)
  height: number;
  /** The page's printed number from the PDF ("iv", "A-3"), if it has one. */
  label?: string;
}

/** A rectangle in PDF user space. */
export interface PdfRect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface LinkInfo {
  rects: PdfRect[];
  /** Internal destination. */
  page?: number;
  /** Destination point on that page (user space), when the link names one. */
  y?: number;
  /** External link. */
  uri?: string;
  /** Set for link annotations (not plain-text web addresses): the id to edit or remove it by. */
  id?: string;
}

export interface DocInfo {
  attachments: AttachmentInfo[];
  meta: Partial<Record<MetaKey, string>>;
  /** Document-level JavaScript actions (can't be removed here). */
  scripts: number;
}

/** A link annotation to create, or one read back for undo. Coordinates are PDF user space. */
export interface LinkSpec {
  /** Stored as /NM. */
  id: string;
  rect: PdfRect;
  /** A web address; or else */
  uri?: string;
  /** a page index, and optionally the y on it to scroll to. */
  page?: number;
  y?: number;
}

/** Text, geometry and links of one page, loaded lazily for visible pages. */
export interface PageData {
  geometry: PageGeometry;
  /** One UTF-16 unit per PDFium character, so text[i] matches boxes[i*4..]. */
  text: string;
  /** Loose char boxes as [left, bottom, right, top] per char. Zero-size = generated char. */
  boxes: Float32Array;
  links: LinkInfo[];
}

export interface OutlineItem {
  title: string;
  page: number; // -1 if the bookmark has no destination in this document
  y?: number;
  children: OutlineItem[];
}

export interface SearchMatch {
  page: number;
  start: number; // char index
  length: number;
  /** A little surrounding text for the results list. */
  context: string;
  contextStart: number; // index of the match within context
}

export type MarkupSubtype = 'highlight' | 'underline' | 'strikeout' | 'squiggly';
export type ShapeSubtype = 'square' | 'circle' | 'line' | 'polygon' | 'polyline';
export type AnnotSubtype = MarkupSubtype | ShapeSubtype | 'text' | 'freetext' | 'ink' | 'stamp' | 'other';
export type EditableSubtype = Exclude<AnnotSubtype, 'other'>;

export type RGB = [number, number, number]; // 0-255

/** A font as used by text already on a page (M8 content editing). */
export interface FontInfo {
  name: string;
  family: string;
  flags: number;
  embedded: boolean;
  subset: boolean;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
}

/** One text object on a page. `id` is its index in the page's object list at listing time. */
export interface TextRun {
  id: number;
  text: string;
  /** From the glyph outlines, not the advance box, so it starts slightly right of the origin. */
  bounds: PdfRect;
  /** Where the text starts, from the object matrix. PDF points. */
  baseline: { x: number; y: number };
  /** Radians counter-clockwise from the page's x axis. */
  angle: number;
  /** Size on the page in points: the font size times the object matrix's scale. */
  fontSize: number;
  font: FontInfo;
  color: RGB;
  /**
   * Union of the characters' advance boxes (PDFium's loose char boxes): where the text really
   * starts and ends along the baseline, side bearings included. The gap between two runs is
   * measured on these; outline bounds would count a wide side bearing ("1", "l") as a space.
   */
  advance?: PdfRect;
  /** Width of the font's own space at this size on the page, in points (0 or absent: unknown). */
  spaceWidth?: number;
  /** Bold drawn by stroking the glyph outlines as well as filling them (render mode 2). */
  fakeBold?: boolean;
  /** Italic drawn by slanting an upright font through the object matrix. */
  fakeItalic?: boolean;
}

/**
 * One non-text object at the top level of a page (an image, a drawing, a shading or a form
 * XObject). `id` is its index in the page's object list at listing time, as for TextRun.
 */
export interface PageObjectInfo {
  id: number;
  kind: 'image' | 'path' | 'shading' | 'form';
  /** Page user space, like TextRun.bounds. */
  bounds: PdfRect;
  /** A form XObject with text in it: that text can't be edited (yet), so the UI says so. */
  hasText?: boolean;
}

export type FontFamily = 'helvetica' | 'times' | 'courier';
export interface FontSpec {
  family: FontFamily;
  size: number; // points
  bold?: boolean;
  italic?: boolean;
}

/** Image data for a stamp: encoded bytes as inserted, or raw pixels read back from a PDF. */
export type StampImage =
  | { kind: 'png' | 'jpeg'; bytes: Uint8Array }
  | { kind: 'rgba'; pixels: Uint8Array; width: number; height: number };

/**
 * Everything needed to create an annotation, and what the worker reads back from one
 * it understands. Coordinates are PDF user space. Which fields apply depends on the
 * subtype; unused ones are left out.
 */
export interface AnnotSpec {
  /** Stored as /NM. */
  id: string;
  page: number;
  subtype: EditableSubtype;
  /** Stroke or text colour. */
  color: RGB;
  opacity: number; // 0-1
  contents: string;
  author: string;
  /** freetext, text (note), square, circle, stamp. Other types derive it. */
  rect?: PdfRect;
  /** Text markup: 8 numbers per quad (UL, UR, LL, LR). */
  quads?: number[];
  /** Ink: one flat [x, y, x, y, …] array per stroke. */
  ink?: number[][];
  /** Stroke width in points (ink, shapes, text box border). */
  width?: number;
  /** Interior colour of shapes, background of text boxes. */
  fill?: RGB | null;
  dash?: boolean;
  /** Cloudy border (square, circle, polygon). */
  cloud?: boolean;
  /** line: x1, y1, x2, y2. */
  line?: [number, number, number, number];
  /** line: arrowheads at the start and end. */
  arrows?: [boolean, boolean];
  /** polygon, polyline: flat [x, y, …]. */
  vertices?: number[];
  font?: FontSpec;
  align?: 0 | 1 | 2; // left, centre, right
  /** Multiply blending, for the highlighter pen. */
  multiply?: boolean;
  /** stamp: the picture. Required to create one; never sent back with annotation lists. */
  image?: StampImage;
  /** Set on a deleted annotation, for undo: its pop-up window's rectangle. */
  popup?: PdfRect;
  /** Set on a deleted annotation, for undo: the replies (/IRT) deleted with it. */
  replies?: AnnotSpec[];
}

export interface AnnotInfo {
  /** /NM if present, otherwise `obj:<object number>`. */
  id: string;
  page: number;
  subtype: AnnotSubtype;
  rect: PdfRect;
  /** Quad points (8 numbers per quad: UL, UR, LL, LR) for text markup. */
  quads: number[];
  color: RGB | null;
  opacity: number; // 0-1
  contents: string;
  author: string;
  modified: string; // PDF date string or ''
  /** Whether this app can delete and recreate it exactly (needed for undo). */
  editable: boolean;
  /** The full description when editable (without stamp images). */
  spec?: AnnotSpec;
}

export type FieldKind = 'text' | 'checkbox' | 'radio' | 'combo' | 'list';

/** One widget of a form field on a page. A field can have several, on several pages. */
export interface FieldInfo {
  /** Object number of the widget. */
  id: number;
  /** Full field name; widgets sharing it share a value. */
  name: string;
  kind: FieldKind;
  rect: PdfRect;
  /** The text, the chosen option's stored value, or a button group's on value ('Off' if none). */
  value: string;
  /** checkbox, radio: this widget is on, and the value that turns it on. */
  checked: boolean;
  onValue: string;
  /** combo, list: option labels and which are chosen. */
  options: string[];
  selected: number[];
  readOnly: boolean;
  multiline: boolean;
  password: boolean;
  /** combo: accepts typed text as well. */
  custom: boolean;
  /** list: several options can be chosen. */
  multiple: boolean;
  maxLength: number; // 0 = no limit
}

/** A field's new value: text (or a button's on value), or the chosen option indices. */
export type FieldValue = string | number[];

export type PagePattern = 'blank' | 'lines' | 'grid' | 'dots';

/** Document edits. Applying one returns its inverse (see src/lib/edit/history.ts). */
export type EditOp =
  | { type: 'addAnnot'; annot: AnnotSpec }
  | { type: 'removeAnnot'; page: number; id: string }
  | {
      type: 'updateAnnot';
      page: number;
      id: string;
      changes: { color?: RGB; opacity?: number; contents?: string };
    }
  /** Replace an annotation with a new description (move, resize, restyle, edit text). */
  | { type: 'setAnnot'; page: number; id: string; annot: AnnotSpec }
  /** Fill in a form field, wherever its widgets are. */
  | { type: 'setField'; name: string; value: FieldValue }
  // ---- pages ----
  | { type: 'rotatePages'; pages: number[]; quarterTurns: 1 | 2 | 3 }
  /** order[i] is the current index of the page that should end up at position i. */
  | { type: 'reorderPages'; order: number[] }
  | { type: 'deletePages'; pages: number[] }
  /** Put back pages kept by deletePages (`trash` ids), each at its old index. */
  /** refs: bookmarks, named destinations and links to re-aim at the restored pages. */
  | { type: 'restorePages'; items: { trash: number; at: number }[]; refs?: PageRef[] }
  | { type: 'duplicatePages'; pages: number[] }
  /** Undo of deletePages in a document with a form: go back to the whole saved document. */
  | { type: 'restoreSnapshot'; id: number; deleted: number[] }
  | { type: 'insertBlankPages'; at: number; count: number; width: number; height: number; pattern: PagePattern }
  /** Insert pages from a document loaded with loadSource. */
  | { type: 'insertPages'; at: number; source: number; pages: number[] }
  /** Set (or with null, reset to the media box) each page's crop box. */
  | { type: 'cropPages'; pages: number[]; boxes: (PdfRect | null)[] }
  /** Add blank space on the right of each page for notes, `fraction` of its width. */
  | { type: 'widenPages'; pages: number[]; fraction: number }
  /** Set each page's media and crop boxes (the inverse of widenPages). */
  | { type: 'setPageBoxes'; pages: number[]; media: PdfRect[]; crop: (PdfRect | null)[] }
  // ---- page content (M8) ----
  /**
   * Replace the text of one line made of the text objects `runIds` (object indices from
   * textRuns; `runIds[0]` is the run the line starts with, and the new text takes its place in
   * the z-order). `expect[i]` is the current text of `runIds[i]` (TextRun.text): if any differs,
   * the page changed and nothing is done. Empty text removes the line. With `spans` (whose
   * texts join to `text`), each span is drawn as its own object, one after the other.
   * `planText` (a paragraph edit) picks the font from all of the paragraph's text instead of
   * this line's, so every line of it falls back to the same font or none does; `planKnown` is
   * the characters the font had printed on the page before the paragraph edit began (its other
   * lines may already have been rewritten without some of them).
   */
  | {
      type: 'setLineText';
      page: number;
      runIds: number[];
      expect: string[];
      text: string;
      style?: LineStyle;
      spans?: TextSpan[];
      planText?: string;
      planKnown?: string;
    }
  /** Undo of setLineText (built by the worker, never by the UI). */
  | {
      type: 'restoreLine';
      page: number;
      /** Index of the new text object the edit inserted, deleted on undo; -1 if none (empty text). */
      remove: number;
      /** A fake-bold copy of it sits at remove + 1 and goes too. */
      copy?: boolean;
      /**
       * For an edit drawn in spans: how many objects it inserted from `remove` on (copies
       * included), and the text each reads back as (the stale-page check). `expect` is then
       * the whole text set, and `spans` the spans, so a redo draws them again.
       */
      count?: number;
      texts?: string[];
      spans?: TextSpan[];
      /** Worker-side id of the untouched original objects the edit took off the page. */
      trash: number;
      /** Those objects' original indices, ascending; each goes back exactly there. */
      at: number[];
      /** Text the object at `remove` has now: a stale-page check, and the text a redo sets. '' if none. */
      expect: string;
      /** The forward edit's runIds, their texts and style, so undoing this (redo) repeats it exactly. */
      runIds: number[];
      runTexts: string[];
      style?: LineStyle;
      planText?: string;
      planKnown?: string;
    }
  /**
   * Re-wrap a paragraph (paragraphs.ts): its lines (runIds and their texts, as in setLineText,
   * top to bottom) are redrawn with `text` wrapped from `firstLeft` (first line) and `left`
   * (the rest) to `right`, `leading` apart. Lines it no longer needs go; extra ones are added
   * below in the last line's look. The worker turns it into a batch of line ops.
   */
  | {
      type: 'reflowParagraph';
      page: number;
      lines: { runIds: number[]; expect: string[] }[];
      text: string;
      firstLeft: number;
      left: number;
      right: number;
      leading: number;
    }
  /** Several ops on one page applied in order as one; the inverse of a reflow. */
  | { type: 'batch'; page: number; ops: EditOp[] }
  /**
   * A new text object in the look of the object `like` (whose text is `likeText`), reading
   * `likeText`, with its baseline start at (x, y); marked with `id`. A paragraph edit then sets
   * its text with setLineText. Its inverse removes what carries `id`.
   */
  | { type: 'addTextLine'; page: number; like: number; likeText: string; x: number; y: number; id: string }
  | { type: 'removeTextLine'; page: number; like: number; likeText: string; x: number; y: number; id: string }
  /**
   * New text on the page itself (Edit Text: double-click an empty spot), as one text object with
   * its baseline start at (x, y), level as the page is shown. `font` is a standard font; text it
   * can't encode is written in the bundled Plex, embedded. Marked with `id`; the inverse removes it.
   */
  | { type: 'addPageText'; page: number; x: number; y: number; text: string; font: StandardFont; size: number; color: RGB; id: string }
  | { type: 'removePageText'; page: number; x: number; y: number; text: string; font: StandardFont; size: number; color: RGB; id: string }
  /**
   * Move and resize the objects `ids` (from pageObjects) together, so the box `from` becomes
   * `to`. `kinds[i]` is the kind pageObjects listed for `ids[i]`: if the page no longer has
   * that, it changed and nothing is done. Its inverse is the same op with `from` and `to` swapped.
   */
  | { type: 'transformObjects'; page: number; ids: number[]; kinds: PageObjectInfo['kind'][]; from: PdfRect; to: PdfRect }
  /** Delete the objects `ids` (from pageObjects); `kinds` as for transformObjects. */
  | { type: 'deleteObjects'; page: number; ids: number[]; kinds: PageObjectInfo['kind'][] }
  /** Undo of deleteObjects (built by the worker): put the kept objects `trash` back at `at`, ascending. */
  | { type: 'restoreObjects'; page: number; trash: number; at: number[] }
  /** Remove the link `remove` and/or add `add`, as one step (an edit is both). */
  | { type: 'setLink'; page: number; remove?: string; add?: LinkSpec }
  /** Draw a watermark on pages as page content (watermark.ts); its inverse removes it by id. */
  | { type: 'addWatermark'; pages: number[]; spec: WatermarkSpec }
  | { type: 'removeWatermark'; pages: number[]; spec: WatermarkSpec }
  /**
   * OCR's invisible text layer (ocrtext.ts): words[i] goes on pages[i]. The words travel with
   * the op so redo doesn't recognise the pages again; the inverse removes the layer by id.
   */
  | { type: 'addOcrText'; id: string; pages: number[]; words: OcrWord[][] }
  | { type: 'removeOcrText'; id: string; pages: number[]; words: OcrWord[][] }
  /** Page numbers, headers, footers, Bates numbers (pagestamp.ts): texts[i] goes on pages[i]. */
  | { type: 'addPageStamps'; pages: number[]; style: PageStampStyle; texts: Partial<Record<Slot, string>>[] }
  | { type: 'removePageStamps'; pages: number[]; style: PageStampStyle; texts: Partial<Record<Slot, string>>[] }
  /** Attached files, found by name (docdata.ts). */
  | { type: 'addAttachment'; name: string; data: Uint8Array }
  | { type: 'removeAttachment'; name: string }
  /** Info entries ('' clears one); the inverse sets the old values back. */
  | { type: 'setMeta'; values: Partial<Record<MetaKey, string>> };

export type RGBA = [number, number, number, number]; // 0-255

/**
 * Style changes for an edited line. `fontSize` is the size on the page, in points. `bold` and
 * `italic` turn the style on or off for the whole line: on is drawn in the line's own font
 * (stroked outlines, a slant), off a real bold or italic face needs a standard font.
 */
export interface LineStyle {
  color?: RGB;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
}

/**
 * A stretch of an edited line in one look. Text set with spans is drawn as one object per span,
 * one after the other along the baseline. `code` is set in Courier (inline code typed as
 * `backticks`); `bold` and `italic` as for LineStyle, absent meaning "as the line is".
 */
export interface TextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

/** Ops that change the number, order or size of pages. */
export const PAGE_OPS = new Set<EditOp['type']>([
  'rotatePages',
  'reorderPages',
  'deletePages',
  'restorePages',
  'restoreSnapshot',
  'duplicatePages',
  'insertBlankPages',
  'insertPages',
  'cropPages',
  'widenPages',
  'setPageBoxes',
]);

/**
 * How the next save will be written. A signed document is saved as an incremental update,
 * which leaves the signed bytes untouched, unless its document handle was replaced since it
 * was opened (undoing a page delete in a form PDF reloads a snapshot). The change kinds say
 * what has been done since opening, so the app can tell whether a signature still allows it.
 */
export type SaveMode = {
  incremental: boolean;
  /** Pages added, removed, moved, rotated or cropped, or page content edited. */
  pages: boolean;
  annots: boolean;
  forms: boolean;
  /** Strictest DocMDP permission of a certification signature, or 0. */
  mdp: 0 | 1 | 2 | 3;
};

export type ToWorker =
  | { type: 'open'; reqId: number; data: ArrayBuffer }
  | { type: 'unlock'; reqId: number; password: string }
  | { type: 'close' }
  /** An installed font face for Edit Text, under sysfonts.ts faceKey; no reply. */
  | { type: 'addFont'; key: string; data: Uint8Array }
  /** Free what undo no longer needs (see edit/resources.ts). No reply. */
  | { type: 'release'; pages: number[]; snapshots: number[]; objects: number[]; images: string[] }
  | {
      type: 'render';
      reqId: number;
      page: number;
      /** Output bitmap size in device pixels. */
      width: number;
      height: number;
      /** For tiles: the full page size in device pixels and this tile's offset in it. */
      region?: { x: number; y: number; fullWidth: number; fullHeight: number };
      /** Lower number renders first. */
      priority: number;
    }
  | { type: 'cancel'; reqIds: number[] }
  | { type: 'pageData'; reqId: number; page: number }
  | { type: 'annots'; reqId: number; page: number }
  /** The visible text objects on a page, for editing page content. */
  | { type: 'textRuns'; reqId: number; page: number }
  /** The images and drawings on a page, for moving, resizing and deleting them. */
  | { type: 'pageObjects'; reqId: number; page: number }
  | { type: 'allAnnots'; reqId: number }
  /** Full descriptions (pictures included) of annotations, for copy and paste. */
  | { type: 'annotSpecs'; reqId: number; page: number; ids: string[] }
  | { type: 'fields'; reqId: number; page: number }
  /** A copy of the document with fields and annotations baked into the pages. */
  | { type: 'flatten'; reqId: number }
  | { type: 'outline'; reqId: number }
  | { type: 'search'; reqId: number; query: string; caseSensitive: boolean; wholeWord: boolean; limit: number }
  | { type: 'apply'; reqId: number; op: EditOp }
  | { type: 'save'; reqId: number }
  | { type: 'saveMode'; reqId: number }
  /** Load another PDF to insert pages from; replies with a source id. */
  | { type: 'loadSource'; reqId: number; data: ArrayBuffer }
  /** Copy pages into a new PDF and return its bytes (extract, split). */
  | { type: 'extract'; reqId: number; pages: number[] }
  /** A new PDF with the pages laid out `cols` × `rows` per sheet, in `order` (-1: a blank). */
  /** Attachments, metadata and how many document scripts there are. */
  | { type: 'docInfo'; reqId: number }
  | { type: 'attachment'; reqId: number; name: string }
  | { type: 'impose'; reqId: number; order: number[]; cols: number; rows: number; width: number; height: number }
  /** A copy with every page scaled onto one paper size (resize.ts). */
  | { type: 'resize'; reqId: number; width: number; height: number }
  /** The box around everything drawn on each page (for trimming margins); null if blank. */
  | { type: 'contentBoxes'; reqId: number; pages: number[] }
  /** How many body text objects each page has (0 for a scan without a text layer). */
  | { type: 'textCounts'; reqId: number; pages: number[] }
  /** A whole page as an encoded picture, for printing and image export. */
  | { type: 'pageImage'; reqId: number; page: number; scale: number; annots: boolean; format: 'image/png' | 'image/jpeg'; quality?: number };

export type FromWorker =
  /** encrypted: the source is password-protected; extract/split output is NOT (PDFium drops the encryption). */
  | { type: 'opened'; reqId: number; pages: PageSize[]; signatures: number; canModify: boolean; encrypted: boolean }
  | { type: 'rendered'; reqId: number; page: number; bitmap: ImageBitmap }
  | { type: 'pageData'; reqId: number; data: PageData }
  | { type: 'annots'; reqId: number; annots: AnnotInfo[] }
  | { type: 'annotSpecs'; reqId: number; specs: AnnotSpec[] }
  | { type: 'docInfo'; reqId: number; info: DocInfo }
  | { type: 'attachment'; reqId: number; data: Uint8Array }
  /** knownChars: subset font base name to the distinct characters printed in it on that page. */
  | { type: 'textRuns'; reqId: number; runs: TextRun[]; knownChars: Record<string, string> }
  | { type: 'pageObjects'; reqId: number; objects: PageObjectInfo[] }
  | { type: 'outline'; reqId: number; items: OutlineItem[] }
  | { type: 'fields'; reqId: number; fields: FieldInfo[] }
  /** Search streams results; `done` marks the last message. */
  | { type: 'searchProgress'; reqId: number; matches: SearchMatch[]; pagesDone: number; done: boolean }
  /**
   * `layout` is present when pages were added, removed, reordered or resized. `content` is
   * true when the pages' own content (not just annotations) changed, so their text is stale.
   */
  | { type: 'applied'; reqId: number; inverse: EditOp; pages: number[]; layout?: PageSize[]; content?: boolean }
  | { type: 'source'; reqId: number; id: number; pages: number }
  | { type: 'rects'; reqId: number; rects: (PdfRect | null)[] }
  | { type: 'counts'; reqId: number; counts: number[] }
  | { type: 'saved'; reqId: number; data: ArrayBuffer }
  | ({ type: 'saveMode'; reqId: number } & SaveMode)
  | { type: 'image'; reqId: number; blob: Blob; width: number; height: number }
  /** code: 'password' = a password is needed; 'undoGone' = the undo step can't be applied any more. */
  | { type: 'error'; reqId: number; message: string; code?: 'password' | 'undoGone' };
