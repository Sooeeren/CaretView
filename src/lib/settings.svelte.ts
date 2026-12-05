// Preferences that aren't remembered elsewhere. The theme stays in ui/theme.ts (the page
// reads it before first paint) and pen presets stay with the tools, so the menus and the
// options bar never disagree with the Preferences dialog.

export const ZOOM_CHOICES = [
  { id: 'fit_width', label: 'Fit width' },
  { id: 'fit_page', label: 'Fit page' },
  { id: '100', label: '100%' },
  { id: '125', label: '125%' },
  { id: '150', label: '150%' },
  { id: '200', label: '200%' },
] as const;
export type ZoomChoice = (typeof ZOOM_CHOICES)[number]['id'];

/** How much rendered pages each tab may keep in memory, as a factor of the normal size. */
export const MEMORY_CHOICES = [
  { id: 'low', label: 'Low (about 400 MB per tab)', factor: 0.5 },
  { id: 'normal', label: 'Normal (about 800 MB per tab)', factor: 1 },
  { id: 'high', label: 'High (about 1.6 GB per tab)', factor: 2 },
] as const;
export type MemoryChoice = (typeof MEMORY_CHOICES)[number]['id'];

export interface Settings {
  /** Name written on new comments and stamps. Empty means the Windows account name. */
  authorName: string;
  /** Zoom for documents opened for the first time. */
  defaultZoom: ZoomChoice;
  /** Reopen documents at the page and zoom they were left at. */
  rememberPosition: boolean;
  memory: MemoryChoice;
}

export const DEFAULT_SETTINGS: Settings = { authorName: '', defaultZoom: 'fit_width', rememberPosition: true, memory: 'normal' };

/** Settings from storage: anything missing, unknown or malformed falls back to its default. */
export function parseSettings(stored: string | null): Settings {
  let v: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(stored ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed;
  } catch {}
  const pick = <T extends string>(x: unknown, ok: readonly { id: T }[], d: T): T => (ok.some((c) => c.id === x) ? (x as T) : d);
  return {
    authorName: typeof v.authorName === 'string' ? v.authorName.slice(0, 100) : DEFAULT_SETTINGS.authorName,
    defaultZoom: pick(v.defaultZoom, ZOOM_CHOICES, DEFAULT_SETTINGS.defaultZoom),
    rememberPosition: typeof v.rememberPosition === 'boolean' ? v.rememberPosition : DEFAULT_SETTINGS.rememberPosition,
    memory: pick(v.memory, MEMORY_CHOICES, DEFAULT_SETTINGS.memory),
  };
}

/** The author for new marks: the chosen name, or else the account name. */
export const effectiveAuthor = (s: Settings, accountName: string) => s.authorName.trim() || accountName;

/** What the viewer should do with a document opened without a remembered position. */
export function zoomFor(choice: ZoomChoice): { fit: 'width' | 'page' } | { zoom: number } {
  if (choice === 'fit_width') return { fit: 'width' };
  if (choice === 'fit_page') return { fit: 'page' };
  return { zoom: Number(choice) / 100 };
}

export const memoryFactor = (choice: MemoryChoice) => MEMORY_CHOICES.find((c) => c.id === choice)!.factor;

const KEY = 'pdfreader.settings';

class SettingsState {
  value = $state<Settings>(typeof localStorage === 'undefined' ? DEFAULT_SETTINGS : parseSettings(localStorage.getItem(KEY)));

  set<K extends keyof Settings>(key: K, v: Settings[K]) {
    this.value = { ...this.value, [key]: v };
    localStorage.setItem(KEY, JSON.stringify(this.value));
  }
}

export const settings = new SettingsState();
