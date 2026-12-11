// Files attached to the document, and its metadata (the Info dictionary). Kept out of the
// worker so tests can drive it. Attachments are found by name for undo: PDF keeps them in a
// name tree, so the name is their identity.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { createMem } from './wasmmem';

export interface AttachmentInfo {
  name: string;
  size: number;
}

/** The standard Info keys this app reads and can clear. */
export const META_KEYS = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'] as const;
export type MetaKey = (typeof META_KEYS)[number];

const heap = (m: WrappedPdfiumModule) => (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;

function nameOf(m: WrappedPdfiumModule, att: number): string {
  const mem = createMem(m);
  const n = m.FPDFAttachment_GetName(att, 0, 0);
  if (n <= 2) return '';
  return mem.scratch(n, (p) => (m.FPDFAttachment_GetName(att, p, n), m.pdfium.UTF16ToString(p)));
}

function fileOf(m: WrappedPdfiumModule, att: number): Uint8Array {
  const mem = createMem(m);
  const len = mem.scratch(4, (p) => (m.FPDFAttachment_GetFile(att, 0, 0, p) ? mem.u32(p, 1)[0] : 0));
  if (!len) return new Uint8Array(0);
  return mem.scratch(len + 4, (p) => {
    if (!m.FPDFAttachment_GetFile(att, p + 4, len, p)) throw new Error("Couldn't read the attached file");
    return heap(m).slice(p + 4, p + 4 + len);
  });
}

export function listAttachments(m: WrappedPdfiumModule, doc: number): AttachmentInfo[] {
  const out: AttachmentInfo[] = [];
  for (let i = 0, n = m.FPDFDoc_GetAttachmentCount(doc); i < n; i++) {
    const att = m.FPDFDoc_GetAttachment(doc, i);
    if (!att) continue;
    out.push({ name: nameOf(m, att), size: fileOf(m, att).length });
  }
  return out;
}

function indexOf(m: WrappedPdfiumModule, doc: number, name: string): number {
  for (let i = 0, n = m.FPDFDoc_GetAttachmentCount(doc); i < n; i++) {
    const att = m.FPDFDoc_GetAttachment(doc, i);
    if (att && nameOf(m, att) === name) return i;
  }
  return -1;
}

export function readAttachment(m: WrappedPdfiumModule, doc: number, name: string): Uint8Array {
  const i = indexOf(m, doc, name);
  if (i < 0) throw new Error('That attachment is no longer in the document');
  return fileOf(m, m.FPDFDoc_GetAttachment(doc, i));
}

/** A name not yet used: "notes.txt", then "notes (2).txt", … */
export function freeName(taken: string[], name: string): string {
  if (!taken.includes(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let k = 2; ; k++) if (!taken.includes(`${stem} (${k})${ext}`)) return `${stem} (${k})${ext}`;
}

export function addAttachment(m: WrappedPdfiumModule, doc: number, name: string, data: Uint8Array): void {
  const mem = createMem(m);
  if (indexOf(m, doc, name) >= 0) throw new Error(`There is already an attachment called ${name}`);
  const bytes = (name.length + 1) * 2;
  const att = mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(name, p, bytes), m.FPDFDoc_AddAttachment(doc, p)));
  if (!att) throw new Error("Couldn't attach the file");
  const ok = mem.scratch(Math.max(1, data.length), (p) => {
    heap(m).set(data, p);
    return m.FPDFAttachment_SetFile(att, doc, p, data.length);
  });
  if (!ok) {
    m.FPDFDoc_DeleteAttachment(doc, indexOf(m, doc, name));
    throw new Error("Couldn't attach the file");
  }
}

/** Remove an attachment; returns its bytes for undo. */
export function removeAttachment(m: WrappedPdfiumModule, doc: number, name: string): Uint8Array {
  const i = indexOf(m, doc, name);
  if (i < 0) throw new Error('That attachment is no longer in the document');
  const data = fileOf(m, m.FPDFDoc_GetAttachment(doc, i));
  if (!m.FPDFDoc_DeleteAttachment(doc, i)) throw new Error("Couldn't remove the attachment");
  return data;
}

export function getMeta(m: WrappedPdfiumModule, doc: number): Partial<Record<MetaKey, string>> {
  const mem = createMem(m);
  const out: Partial<Record<MetaKey, string>> = {};
  for (const key of META_KEYS) {
    const n = m.FPDF_GetMetaText(doc, key, 0, 0);
    if (n <= 2) continue;
    const v = mem.scratch(n, (p) => (m.FPDF_GetMetaText(doc, key, p, n), m.pdfium.UTF16ToString(p)));
    if (v) out[key] = v;
  }
  return out;
}

/** Set (or with '' clear) Info entries; returns the old values of the keys given, for undo. */
export function setMeta(m: WrappedPdfiumModule, doc: number, values: Partial<Record<MetaKey, string>>): Partial<Record<MetaKey, string>> {
  const mem = createMem(m);
  const old = getMeta(m, doc);
  const before: Partial<Record<MetaKey, string>> = {};
  for (const [key, value] of Object.entries(values) as [MetaKey, string][]) {
    before[key] = old[key] ?? '';
    const bytes = (value.length + 1) * 2;
    mem.scratch(bytes, (p) => (m.pdfium.stringToUTF16(value, p, bytes), m.EPDF_SetMetaText(doc, key, p)));
  }
  return before;
}

/** Document-level scripts, which this app can't remove (PDFium has no call for it). */
export const scriptCount = (m: WrappedPdfiumModule, doc: number): number => Math.max(0, m.FPDFDoc_GetJavaScriptActionCount(doc));
