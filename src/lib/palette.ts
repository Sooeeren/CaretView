// Search for the command palette.

export interface PaletteCommand {
  id: string;
  label: string;
  /** The menu it's listed under. */
  group: string;
  kbd?: string;
}

/** Lower case with accents removed, so "cafe" finds "Café". Only used for comparing. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Commands containing every typed word; those whose label starts with the query come first. */
export function searchCommands<T extends PaletteCommand>(commands: T[], query: string): T[] {
  const q = fold(query.trim());
  const words = q.split(/\s+/).filter(Boolean);
  const starts = (c: T) => (fold(c.label).startsWith(q) ? 0 : 1);
  return commands
    .filter((c) => {
      const text = fold(`${c.group} ${c.label}`);
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => starts(a) - starts(b));
}
