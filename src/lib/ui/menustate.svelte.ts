// The right-click menu: one menu on screen at a time. Whatever was clicked builds its own
// item list and calls showContextMenu; ContextMenu.svelte draws it.
import type { IconName } from './Icon.svelte';

export type CtxItem =
  | { label: string; run?: () => void; kbd?: string; icon?: IconName; checked?: boolean; disabled?: boolean; danger?: boolean }
  | { label: string; submenu: CtxItem[]; icon?: IconName; disabled?: boolean }
  | { sep: true }
  | { heading: string };

export const ctx = $state({ open: false, x: 0, y: 0, items: [] as CtxItem[] });

export function showContextMenu(e: MouseEvent, items: CtxItem[]) {
  e.preventDefault();
  e.stopPropagation(); // so the window's fallback doesn't also handle it
  ctx.items = tidy(items);
  ctx.x = e.clientX;
  ctx.y = e.clientY;
  ctx.open = ctx.items.length > 0;
}

export function closeContextMenu() {
  ctx.open = false;
}

/** Drops separators and headings that end up first, last, doubled or alone. */
function tidy(items: CtxItem[]): CtxItem[] {
  const out: CtxItem[] = [];
  items.forEach((it, i) => {
    if ('heading' in it) {
      const next = items[i + 1];
      if (!next || 'sep' in next || 'heading' in next) return;
      if (out.length && !('sep' in out[out.length - 1])) out.push({ sep: true });
    }
    if ('sep' in it && (!out.length || 'sep' in out[out.length - 1])) return;
    out.push('submenu' in it ? { ...it, submenu: tidy(it.submenu) } : it);
  });
  while (out.length && 'sep' in out[out.length - 1]) out.pop();
  return out;
}
