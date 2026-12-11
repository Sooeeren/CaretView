import { describe, expect, it } from 'vitest';
import { addPageStamps, fromShown } from './pagestamp';
import { removeWatermark } from './watermark';
import { groupRuns } from '../edit/textlines';
import { listTextRuns } from './pageobjects';
import { loadPdfium, makeTextDoc, openDoc, saveDoc } from './testkit';

const style = { id: 'hf', font: 'Helvetica' as const, size: 10, color: [0, 0, 0] as [number, number, number], margin: 36 };
const box = { left: 0, bottom: 0, right: 612, top: 792 };

describe('fromShown', () => {
  it('maps the shown bottom-left corner for every rotation', () => {
    expect(fromShown(box, 0, 0, 0)).toEqual({ u: 0, v: 0, angle: 0 });
    expect(fromShown(box, 1, 0, 0)).toEqual({ u: 612, v: 0, angle: 90 });
    expect(fromShown(box, 2, 0, 0)).toEqual({ u: 612, v: 792, angle: 180 });
    expect(fromShown(box, 3, 0, 0)).toEqual({ u: 0, v: 792, angle: 270 });
  });
});

describe('addPageStamps', () => {
  it('puts a footer centred near the bottom and a header at the top right; undo removes both', async () => {
    const m = await loadPdfium();
    const doc = makeTextDoc(m, [{ text: 'Body', x: 72, y: 400, font: 'Helvetica', size: 12 }]);
    let page = m.FPDF_LoadPage(doc, 0);
    addPageStamps(m, doc, page, style, { bc: 'Page 1 of 3', tr: 'ABC-000001' });
    m.FPDF_ClosePage(page);
    const re = openDoc(m, saveDoc(m, doc));
    page = m.FPDF_LoadPage(re.doc, 0);
    const lines = groupRuns(listTextRuns(m, page));
    const footer = lines.find((l) => l.text === 'Page 1 of 3')!;
    const header = lines.find((l) => l.text === 'ABC-000001')!;
    expect(footer.baseline.y).toBeCloseTo(36, 0);
    expect((footer.bounds.left + footer.bounds.right) / 2).toBeCloseTo(306, -1);
    expect(header.bounds.right).toBeLessThanOrEqual(612 - 36 + 1);
    expect(header.bounds.top).toBeGreaterThan(740);
    expect(removeWatermark(m, page, 'hf')).toBe(2);
    expect(groupRuns(listTextRuns(m, page)).map((l) => l.text)).toEqual(['Body']);
    m.FPDF_ClosePage(page);
    re.close();
    m.FPDF_CloseDocument(doc);
  });
});
