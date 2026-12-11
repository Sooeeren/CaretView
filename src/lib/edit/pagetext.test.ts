import { describe, expect, it } from 'vitest';
import { batesNumber, fillTemplates } from './pagetext';
import type { PageSize } from '../pdf/protocol';

const pages: PageSize[] = Array.from({ length: 5 }, (_, i) => ({ width: 612, height: 792, ...(i < 2 ? { label: ['i', 'ii'][i] } : {}) }));

describe('fillTemplates', () => {
  it('fills page, count, label, file and date per page', () => {
    const out = fillTemplates({ slots: { bc: 'Page {page} of {pages}', tl: '{file} {date}', tr: '{label}' } }, [0, 3], pages, 'report', '2026-12-11');
    expect(out[0]).toEqual({ bc: 'Page 1 of 5', tl: 'report 2026-12-11', tr: 'i' });
    expect(out[1].bc).toBe('Page 4 of 5');
    expect(out[1].tr).toBe('4');
  });
  it('leaves out empty slots', () => {
    expect(fillTemplates({ slots: { bc: ' ', br: '' } }, [0], pages, 'f', 'd')).toEqual([{}]);
  });
  it('runs Bates numbers on across the chosen pages', () => {
    const t = { slots: { br: '{bates}' }, bates: { prefix: 'ABC-', start: 9, digits: 6, suffix: '' } };
    expect(fillTemplates(t, [1, 2, 4], pages, 'f', 'd').map((s) => s.br)).toEqual(['ABC-000009', 'ABC-000010', 'ABC-000011']);
  });
});

describe('batesNumber', () => {
  it('pads but never cuts', () => {
    expect(batesNumber({ prefix: '', start: 123456, digits: 3, suffix: '-X' }, 0)).toBe('123456-X');
  });
});
