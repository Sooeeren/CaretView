// Page numbers, headers, footers and Bates numbers: one line of text per page edge position,
// filled in per page from a template. Pure: the worker only draws the finished strings.
import { pageLabel } from '../pagelabels';
import type { PageSize } from '../pdf/protocol';

export type Slot = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';

export interface PageTextTemplate {
  /** Template per position; empty ones are left out. */
  slots: Partial<Record<Slot, string>>;
  /** Bates numbering: {bates} becomes prefix + zero-padded number + suffix. */
  bates?: { prefix: string; start: number; digits: number; suffix: string };
}

/** The tokens a template can use, for the dialog's hint. */
export const TOKENS = ['{page}', '{pages}', '{label}', '{date}', '{file}', '{bates}'] as const;

/** A Bates number: prefix, the number padded to `digits`, suffix. */
export function batesNumber(b: NonNullable<PageTextTemplate['bates']>, i: number): string {
  return `${b.prefix}${String(b.start + i).padStart(b.digits, '0')}${b.suffix}`;
}

/**
 * The text for each chosen page and slot. {page} counts within the chosen pages' document
 * (its position, from 1), {pages} the document's page count, {label} the printed label,
 * {bates} runs on across the chosen pages in order, from the start number.
 */
export function fillTemplates(t: PageTextTemplate, chosen: number[], pages: PageSize[], file: string, date: string): Partial<Record<Slot, string>>[] {
  return chosen.map((p, k) => {
    const out: Partial<Record<Slot, string>> = {};
    for (const [slot, tpl] of Object.entries(t.slots) as [Slot, string][]) {
      if (!tpl?.trim()) continue;
      out[slot] = tpl.replace(/\{(page|pages|label|date|file|bates)\}/g, (_, key: string) => {
        switch (key) {
          case 'page':
            return String(p + 1);
          case 'pages':
            return String(pages.length);
          case 'label':
            return pageLabel(pages, p);
          case 'date':
            return date;
          case 'file':
            return file;
          default:
            return t.bates ? batesNumber(t.bates, k) : '';
        }
      });
    }
    return out;
  });
}
