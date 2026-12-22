// Preferences that aren't remembered elsewhere. The theme stays in ui/theme.ts (the page
// reads it before first paint) and pen presets stay with the tools, so the menus and the
// options bar never disagree with the Preferences dialog.

import { APP_ICONS, DEFAULT_APP_ICON, type AppIconId } from './appicon';
import { touchUi } from './platform';
import { safeSet } from './storage';

export const ZOOM_CHOICES = [
  { id: 'fit_width', label: 'Fit width' },
  { id: 'fit_page', label: 'Fit page' },
  { id: '100', label: '100%' },
  { id: '125', label: '125%' },
  { id: '150', label: '150%' },
  { id: '200', label: '200%' },
] as const;
export type ZoomChoice = (typeof ZOOM_CHOICES)[number]['id'];

/**
 * How much memory rendered pages of the document on screen may use, as a factor of the
 * normal 800 MB (background tabs keep none). High stays within PLAN.md's 1.5 GB cap.
 */
export const MEMORY_CHOICES = [
  { id: 'low', label: 'Low (up to 400 MB)', factor: 0.5 },
  { id: 'normal', label: 'Normal (up to 800 MB)', factor: 1 },
  { id: 'high', label: 'High (up to 1.2 GB)', factor: 1.5 },
] as const;
/** Android ends apps that use much memory, so there the same three choices are smaller. */
const MEMORY_SCALE = touchUi ? 0.3 : 1;
export const memoryLabel = (c: (typeof MEMORY_CHOICES)[number]) => (touchUi ? `${c.label.split(' ')[0]} (up to ${Math.round(800 * c.factor * MEMORY_SCALE)} MB)` : c.label);
export type MemoryChoice = (typeof MEMORY_CHOICES)[number]['id'];

/**
 * Whether CaretView asks GitHub for new versions. 'unasked' counts as off: nothing goes over
 * the network until the user has said yes, in the setup assistant or when asked once.
 */
export const UPDATE_CHOICES = [{ id: 'unasked' }, { id: 'on' }, { id: 'off' }] as const;
export type UpdateChoice = (typeof UPDATE_CHOICES)[number]['id'];

export interface Settings {
  /** Name written on new comments and stamps. Empty means the Windows account name. */
  authorName: string;
  /** Zoom for documents opened for the first time. */
  defaultZoom: ZoomChoice;
  /** Reopen documents at the page and zoom they were left at. */
  rememberPosition: boolean;
  /** Reopen the tabs that were open when the app closed (desktop app). */
  restoreTabs: boolean;
  memory: MemoryChoice;
  /** Check for a new version once a day (desktop app). */
  updateChecks: UpdateChoice;
  /** Colour of the app's icon. */
  appIcon: AppIconId;
}

export const DEFAULT_SETTINGS: Settings = { authorName: '', defaultZoom: 'fit_width', rememberPosition: true, restoreTabs: true, memory: 'normal', updateChecks: 'unasked', appIcon: DEFAULT_APP_ICON };

/** Settings from storage: anything missing, unknown or malformed falls back to its default. */
export function parseSettings(stored: string | null): Settings {
  let v: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(stored ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed;
  } catch {}
  const pick = <T extends string>(x: unknown, ok: readonly { id: T }[], d: T): T => (ok.some((c) => c.id === x) ? (x as T) : d);
  return {
    authorName: typeof v.authorName === 'string' ? Array.from(v.authorName).slice(0, 100).join('') : DEFAULT_SETTINGS.authorName,
    defaultZoom: pick(v.defaultZoom, ZOOM_CHOICES, DEFAULT_SETTINGS.defaultZoom),
    rememberPosition: typeof v.rememberPosition === 'boolean' ? v.rememberPosition : DEFAULT_SETTINGS.rememberPosition,
    restoreTabs: typeof v.restoreTabs === 'boolean' ? v.restoreTabs : DEFAULT_SETTINGS.restoreTabs,
    memory: pick(v.memory, MEMORY_CHOICES, DEFAULT_SETTINGS.memory),
    updateChecks: pick(v.updateChecks, UPDATE_CHOICES, DEFAULT_SETTINGS.updateChecks),
    appIcon: pick(v.appIcon, APP_ICONS, DEFAULT_SETTINGS.appIcon),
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

export const memoryFactor = (choice: MemoryChoice) => MEMORY_CHOICES.find((c) => c.id === choice)!.factor * MEMORY_SCALE;

const KEY = 'pdfreader.settings';

class SettingsState {
  value = $state<Settings>(typeof localStorage === 'undefined' ? DEFAULT_SETTINGS : parseSettings(localStorage.getItem(KEY)));

  /** Read again after another window changed them. */
  reload() {
    this.value = parseSettings(localStorage.getItem(KEY));
  }

  set<K extends keyof Settings>(key: K, v: Settings[K]) {
    this.value = { ...this.value, [key]: v };
    safeSet(KEY, JSON.stringify(this.value));
  }
}

export const settings = new SettingsState();
