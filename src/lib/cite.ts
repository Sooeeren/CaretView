// "Copy with source": the selected text with where it came from, ready to quote.

/** “text” (Document name, p. 12). Line breaks inside the selection become spaces. */
export function citeText(text: string, fileName: string, pageLabel: string) {
  const quote = text.replace(/\s+/g, ' ').trim();
  const name = fileName.replace(/\.pdf$/i, '');
  return `“${quote}” (${name ? `${name}, ` : ''}p. ${pageLabel})`;
}
