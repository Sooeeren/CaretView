// Highlights and notes as Anki flashcards: a tab-separated text file with Anki's file
// headers (Anki 2.1.54+, see docs.ankiweb.net/importing/text-files.html). Fields are
// HTML: line breaks become <br>, and tabs and quote marks are escaped so no field can
// break its row or be mistaken for a quoted field.

export interface Card {
  /** The highlighted text, if the mark covers text. */
  quote: string | null;
  /** The comment written on the mark. */
  note: string;
  pageLabel: string;
}

const html = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\t\v\f]/g, ' ')
    // Every kind of line end becomes <br>: a lone CR, U+2028/2029 or U+0085 would
    // otherwise split the row in Anki or in other readers of the file.
    .replace(/\r\n|[\n\r\u0085\u2028\u2029]/g, '<br>')
    // Anki reads a line starting with # as a file header or comment, never as a card.
    .replace(/^#/, '&#35;');

/** A tag Anki accepts: no spaces (they separate tags). */
const tag = (s: string) => s.trim().replace(/\.pdf$/i, '').replace(/\s+/g, '_') || 'pdf';

/**
 * Front: the quote (or the note when nothing is quoted). Back: the note, if any, and
 * where it came from. Marks with neither text nor a note are left out.
 */
export function ankiFile(cards: Card[], docName: string): string {
  const name = docName.replace(/\.pdf$/i, '');
  const rows = cards
    .filter((c) => c.quote?.trim() || c.note.trim())
    .map((c) => {
      const quote = c.quote?.trim() ?? '';
      const note = c.note.trim();
      const front = quote ? html(quote) : html(note);
      const source = `<small>${html(name)}, p. ${html(c.pageLabel)}</small>`;
      const back = quote && note ? `${html(note)}<br>${source}` : source;
      return [front, back, tag(docName)].join('\t');
    });
  return ['#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags', ...rows].join('\n') + '\n';
}
