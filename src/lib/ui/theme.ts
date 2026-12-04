// Themes, shared with CaretFlow's look: Paper (light), Ink (dark), Sepia and Slate.
// The palette lives in src/app.css; this module only picks and remembers one.
// src/app.html applies the saved theme before first paint so there is no flash.

export const THEMES = [
  { id: 'system', label: 'Match Windows' },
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
