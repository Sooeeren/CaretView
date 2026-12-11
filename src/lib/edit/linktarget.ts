// What the Link tool's one input box means. People type either a web address or a page
// ("12", "p. 12", "page iv"), so one field covers both and the hint says which it understood.
import { findPage, pageLabel } from '../pagelabels';
import type { LinkInfo, PageSize } from '../pdf/protocol';

export type LinkTarget = { uri: string } | { page: number };

const PAGE_WORD = /^(?:page|pg\.?|p\.?)\s*/i;

/** The target typed into the Link box, or null if it is neither a page nor an address. */
export function parseLinkTarget(input: string, pages: PageSize[]): LinkTarget | null {
  const s = input.trim();
  if (!s) return null;
  const pageText = s.replace(PAGE_WORD, '');
  const page = findPage(pages, pageText);
  // "page 12" is always a page; a bare "12" or label is a page when the document has one.
  if (page !== null && (pageText !== s || !s.includes('.'))) return { page };
  if (PAGE_WORD.test(s)) return null; // "page 99" in a 10-page document
  if (/\s/.test(s)) return null; // addresses have no spaces
  // Something address-like: a scheme, or a dot between word characters (example.com).
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || /\w\.\w/.test(s)) return { uri: s };
  return null;
}

/** How to show an existing link in the box, so editing starts from what it does now. */
export function linkInput(link: Pick<LinkInfo, 'uri' | 'page'>, pages: PageSize[]): string {
  if (link.uri) return link.uri;
  return link.page !== undefined ? `page ${pageLabel(pages, link.page)}` : '';
}

/** A short line under the box saying what a click on the link will do. */
export function describeTarget(t: LinkTarget | null, pages: PageSize[]): string {
  if (!t) return 'Type a web address or a page number';
  if ('uri' in t) return `Opens ${t.uri} in your browser`;
  return `Goes to page ${pageLabel(pages, t.page)}`;
}
