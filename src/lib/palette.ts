// Search for the command palette.

export interface PaletteCommand {
  id: string;
  label: string;
  /** The menu it's listed under. */
  group: string;
  kbd?: string;
}

/** Commands containing every typed word; those whose label starts with the query come first. */
export function searchCommands<T extends PaletteCommand>(commands: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const starts = (c: T) => (c.label.toLowerCase().startsWith(q) ? 0 : 1);
  return commands
    .filter((c) => {
      const text = `${c.group} ${c.label}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => starts(a) - starts(b));
}
