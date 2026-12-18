// "Copy with source": the selected text with where it came from, ready to quote.

/**
 * “text” (Document name, p. 12), or “text” (Document name, pp. 12–13) for a quote that
 * runs over a page break. Line breaks inside the selection become spaces.
 */
export function citeText(text: string, fileName: string, pageLabel: string, lastPageLabel?: string) {
  const quote = text.replace(/\s+/g, ' ').trim();
  const name = fileName.replace(/\.pdf$/i, '');
  const where = lastPageLabel && lastPageLabel !== pageLabel ? `pp. ${pageLabel}–${lastPageLabel}` : `p. ${pageLabel}`;
  return `“${quote}” (${name ? `${name}, ` : ''}${where})`;
}
