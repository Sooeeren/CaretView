// Messages between the main thread and the PDFium worker, plus the plain data
// types they carry. Everything here must survive structured cloning.

import type { PageGeometry } from './coords';

export interface PageSize {
  width: number; // PDF points (1/72 inch), as displayed (after /Rotate)
  height: number;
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
export type AnnotSubtype = MarkupSubtype | 'text' | 'freetext' | 'ink' | 'square' | 'circle' | 'line' | 'stamp' | 'other';

export type RGB = [number, number, number]; // 0-255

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
}

/** Document edits. Applying one returns its inverse (see src/lib/edit/history.ts). */
export type EditOp =
  | {
      type: 'addAnnot';
      annot: {
        id: string;
        page: number;
        subtype: MarkupSubtype;
        quads: number[];
        color: RGB;
        opacity: number;
        contents: string;
        author: string;
      };
    }
  | { type: 'removeAnnot'; page: number; id: string }
  | {
      type: 'updateAnnot';
      page: number;
      id: string;
      changes: { color?: RGB; opacity?: number; contents?: string };
    };

export type ToWorker =
  | { type: 'open'; reqId: number; data: ArrayBuffer }
  | { type: 'unlock'; reqId: number; password: string }
  | { type: 'close' }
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
  | { type: 'allAnnots'; reqId: number }
  | { type: 'outline'; reqId: number }
  | { type: 'search'; reqId: number; query: string; caseSensitive: boolean; limit: number }
  | { type: 'apply'; reqId: number; op: EditOp }
  | { type: 'save'; reqId: number };

export type FromWorker =
  | { type: 'opened'; reqId: number; pages: PageSize[] }
  | { type: 'rendered'; reqId: number; page: number; bitmap: ImageBitmap }
  | { type: 'pageData'; reqId: number; data: PageData }
  | { type: 'annots'; reqId: number; annots: AnnotInfo[] }
  | { type: 'outline'; reqId: number; items: OutlineItem[] }
  /** Search streams results; `done` marks the last message. */
  | { type: 'searchProgress'; reqId: number; matches: SearchMatch[]; pagesDone: number; done: boolean }
  | { type: 'applied'; reqId: number; inverse: EditOp; pages: number[] }
  | { type: 'saved'; reqId: number; data: ArrayBuffer }
  | { type: 'error'; reqId: number; message: string; code?: 'password' };
