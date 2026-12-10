// Incremental save keeps a digital signature valid: the signed bytes must come out unchanged.
import { beforeAll, describe, expect, it } from 'vitest';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { loadPdfium, openDoc, withWide } from './testkit';
import { docMdp, saveIncremental } from './save';
import { docSafety } from './pageobjects';

let m: WrappedPdfiumModule;
beforeAll(async () => {
  m = await loadPdfium();
});

/** A one-page PDF with a text field and a signature field whose /V is a (fake) signature dictionary. */
export function signedPdf(docmdp?: 1 | 2 | 3): Uint8Array {
  const sigRef = docmdp
    ? `/Reference [<< /Type /SigRef /TransformMethod /DocMDP /TransformParams << /Type /TransformParams /P ${docmdp} /V /1.2 >> >>]`
    : '';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /SigFlags 3 >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [4 0 R 5 0 R] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Sig1) /Rect [10 10 110 50] /F 4 /P 3 0 R /V 6 0 R >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /Rect [10 100 200 130] /F 4 /P 3 0 R /DA (/Helv 12 Tf 0 g) >>',
    `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 0 0 0] /Contents <${'00'.repeat(32)}> ${sigRef} >>`,
  ];
  let s = '%PDF-1.7\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(s.length);
    s += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(s);
}

describe('incremental save', () => {
  it('sees the signature in the fixture', () => {
    const d = openDoc(m, signedPdf());
    expect(docSafety(m, d.doc).signatures).toBe(1);
    d.close();
  });

  it('keeps the original bytes and keeps the edits', () => {
    const input = signedPdf();
    const d = openDoc(m, input);
    const page = m.FPDF_LoadPage(d.doc, 0);
    const before = m.FPDFPage_GetAnnotCount(page);
    const annot = m.FPDFPage_CreateAnnot(page, 9); // highlight
    expect(annot).toBeTruthy();
    m.FPDFPage_CloseAnnot(annot);
    m.FPDF_ClosePage(page);

    const out = saveIncremental(m, d.doc);
    d.close();
    expect(out.length).toBeGreaterThan(input.length);
    expect(Buffer.compare(out.subarray(0, input.length), input)).toBe(0);

    const re = openDoc(m, out);
    expect(docSafety(m, re.doc).signatures).toBe(1);
    const p2 = m.FPDF_LoadPage(re.doc, 0);
    expect(m.FPDFPage_GetAnnotCount(p2)).toBe(before + 1);
    m.FPDF_ClosePage(p2);
    re.close();
  });

  it('keeps the original bytes when a form field is filled', () => {
    const input = signedPdf();
    const d = openDoc(m, input);
    const page = m.FPDF_LoadPage(d.doc, 0);
    let filled = false;
    for (let i = 0; i < m.FPDFPage_GetAnnotCount(page); i++) {
      const a = m.FPDFPage_GetAnnot(page, i);
      if (m.FPDFAnnot_GetSubtype(a) === 20) {
        if (withWide(m, 'Ada', (p) => m.FPDFAnnot_SetStringValue(a, 'V', p))) filled = true;
      }
      m.FPDFPage_CloseAnnot(a);
    }
    m.FPDF_ClosePage(page);
    expect(filled).toBe(true);
    const out = saveIncremental(m, d.doc);
    d.close();
    expect(Buffer.compare(out.subarray(0, input.length), input)).toBe(0);
    expect(new TextDecoder('latin1').decode(out.subarray(input.length))).toContain('Ada');
  });

  it('reads the certification level of a DocMDP signature', () => {
    for (const p of [1, 2, 3] as const) {
      const d = openDoc(m, signedPdf(p));
      expect(docMdp(m, d.doc)).toBe(p);
      d.close();
    }
    const plain = openDoc(m, signedPdf());
    expect(docMdp(m, plain.doc)).toBe(0);
    plain.close();
  });
});
