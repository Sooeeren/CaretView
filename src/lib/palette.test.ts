import { describe, expect, it } from 'vitest';
import { searchCommands } from './palette';

const list = [
  { id: 'rotate_right', label: 'Rotate Page Right', group: 'Document' },
  { id: 'split', label: 'Split Document…', group: 'Document' },
  { id: 'tool_rect', label: 'Rectangle', group: 'Tools' },
  { id: 'zoom_in', label: 'Zoom In', group: 'View' },
];
const ids = (q: string) => searchCommands(list, q).map((c) => c.id);

describe('searchCommands', () => {
  it('lists everything for an empty query', () => {
    expect(ids('  ')).toHaveLength(4);
  });

  it('matches every typed word, in any order and case', () => {
    expect(ids('right ROTATE')).toEqual(['rotate_right']);
  });

  it('matches the menu name too', () => {
    expect(ids('view zoom')).toEqual(['zoom_in']);
  });

  it('puts labels that start with the query first', () => {
    expect(ids('r')[0]).toBe('rotate_right');
    expect(ids('re')[0]).toBe('tool_rect');
  });

  it('returns nothing when nothing matches', () => {
    expect(ids('xyz')).toEqual([]);
  });

  it('ignores accents on both sides', () => {
    const accented = [{ id: 'cafe', label: 'Café mode', group: 'View' }, { id: 'plain', label: 'Naive', group: 'View' }];
    expect(searchCommands(accented, 'cafe').map((c) => c.id)).toEqual(['cafe']);
    expect(searchCommands(accented, 'café').map((c) => c.id)).toEqual(['cafe']);
    expect(searchCommands(accented, 'naïve').map((c) => c.id)).toEqual(['plain']);
  });
});
