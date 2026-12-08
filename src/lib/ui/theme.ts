// Themes, shared with CaretFlow's look: Paper (light), Ink (dark), Sepia and Slate.
// The palette lives in src/app.css; this module only picks and remembers one.
// src/app.html applies the saved theme before first paint so there is no flash.

export const THEMES = [
  { id: 'system', label: 'Match system' },
  { id: 'paper', label: 'Paper' },
  { id: 'ink', label: 'Ink' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'slate', label: 'Slate' },
] as const;

export type ThemeChoice = (typeof THEMES)[number]['id'];

const KEY = 'pdfreader.theme';
const dark = () => matchMedia('(prefers-color-scheme: dark)');

export function savedTheme(): ThemeChoice {
  const v = localStorage.getItem(KEY);
  return THEMES.some((t) => t.id === v) ? (v as ThemeChoice) : 'system';
}

function resolve(choice: ThemeChoice) {
  return choice === 'system' ? (dark().matches ? 'ink' : 'paper') : choice;
}

let unwatch: (() => void) | null = null;

export function applyTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  document.documentElement.dataset.theme = resolve(choice);
  unwatch?.();
  unwatch = null;
  if (choice === 'system') {
    const mq = dark();
    const on = () => (document.documentElement.dataset.theme = resolve('system'));
    mq.addEventListener('change', on);
    unwatch = () => mq.removeEventListener('change', on);
  }
}

export function isDarkTheme() {
  const t = document.documentElement.dataset.theme;
  return t === 'ink' || t === 'slate';
}

// The accent colour, chosen separately from the theme (in the setup assistant or
// Preferences). app.css holds a light and a dark shade of each; `swatch` is the light one
// and `dark` the one on Ink and Slate, so pickers show the colour actually in use.
// app.html applies the saved accent before first paint, like the theme.
export const ACCENTS = [
  { id: 'green', label: 'Green', swatch: '#1d6b5a', dark: '#6cc0a8' },
  { id: 'brick', label: 'Brick', swatch: '#b4441e', dark: '#e8896a' },
  { id: 'blue', label: 'Blue', swatch: '#1f62b8', dark: '#7fb0e6' },
  { id: 'graphite', label: 'Graphite', swatch: '#3a3e46', dark: '#c8ccd4' },
] as const;

export type AccentChoice = (typeof ACCENTS)[number]['id'];

const ACCENT_KEY = 'pdfreader.accent';

/** A stored accent, or green when it is missing or unknown. */
export const parseAccent = (v: string | null): AccentChoice =>
  ACCENTS.some((a) => a.id === v) ? (v as AccentChoice) : 'green';

export const savedAccent = () => parseAccent(localStorage.getItem(ACCENT_KEY));

export function applyAccent(choice: AccentChoice) {
  localStorage.setItem(ACCENT_KEY, choice);
  document.documentElement.dataset.accent = choice;
}
