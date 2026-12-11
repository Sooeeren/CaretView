import { describe, expect, it } from 'vitest';
import { addAttachment, freeName, getMeta, listAttachments, readAttachment, removeAttachment, setMeta } from './docdata';
import { loadPdfium, makeTextDoc, openDoc, saveDoc } from './testkit';

describe('attachments', () => {
  it('add, list, read back after saving, remove', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, []);
    const data = new TextEncoder().encode('hello attachment');
    addAttachment(m, doc, 'notes.txt', data);
    expect(() => addAttachment(m, doc, 'notes.txt', data)).toThrow();
    const re = openDoc(m, saveDoc(m, doc));
    expect(listAttachments(m, re.doc)).toEqual([{ name: 'notes.txt', size: data.length }]);
    expect(new TextDecoder().decode(readAttachment(m, re.doc, 'notes.txt'))).toBe('hello attachment');
    expect(removeAttachment(m, re.doc, 'notes.txt')).toEqual(data);
    expect(listAttachments(m, re.doc)).toEqual([]);
    re.close();
    m.FPDF_CloseDocument(doc);
  });

  it('finds a free name', () => {
    expect(freeName(['a.txt'], 'b.txt')).toBe('b.txt');
    expect(freeName(['a.txt', 'a (2).txt'], 'a.txt')).toBe('a (3).txt');
    expect(freeName(['README'], 'README')).toBe('README (2)');
  });
});

describe('metadata', () => {
  it('sets and clears Info entries, returning the old values', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, []);
    expect(setMeta(m, doc, { Title: 'Plan', Author: 'Someone' })).toEqual({ Title: '', Author: '' });
    const re = openDoc(m, saveDoc(m, doc));
    expect(getMeta(m, re.doc)).toMatchObject({ Title: 'Plan', Author: 'Someone' });
    expect(setMeta(m, re.doc, { Author: '' })).toEqual({ Author: 'Someone' });
    expect(getMeta(m, re.doc).Author).toBeUndefined();
    re.close();
    m.FPDF_CloseDocument(doc);
  });
});
