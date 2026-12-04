// Active tool and per-tool colours, remembered between sessions.

import { CATEGORIES, findVariant } from './features';
import type { RGB } from './pdf/protocol';

export const SWATCHES: { name: string; rgb: RGB }[] = [
  { name: 'Yellow', rgb: [255, 226, 74] },
  { name: 'Green', rgb: [124, 214, 120] },
  { name: 'Blue', rgb: [104, 186, 255] },
  { name: 'Pink', rgb: [255, 138, 200] },
  { name: 'Orange', rgb: [255, 166, 77] },
  { name: 'Red', rgb: [240, 84, 84] },
];

const DEFAULT_COLORS: Record<string, RGB> = {
  highlight: SWATCHES[0].rgb,
  area: SWATCHES[0].rgb,
  underline: SWATCHES[2].rgb,
  strikeout: SWATCHES[5].rgb,
  squiggly: SWATCHES[1].rgb,
};

const KEY = 'pdfreader.tools';

function load(): { variant: Record<string, string>; colors: Record<string, RGB> } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { variant: v.variant ?? {}, colors: v.colors ?? {} };
  } catch {
    return { variant: {}, colors: {} };
  }
}

class ToolState {
  /** The active variant id ('select', 'hand', 'highlight', …). */
  active = $state('select');
  /** Last-used variant per category, so the rail button returns to it. */
  lastVariant = $state<Record<string, string>>({});
  colors = $state<Record<string, RGB>>({});

  constructor() {
    if (typeof localStorage === 'undefined') return;
    const saved = load();
    this.lastVariant = saved.variant;
    this.colors = saved.colors;
  }

  get category() {
    return findVariant(this.active)?.category.id ?? 'select';
  }

  select(variantId: string) {
    const found = findVariant(variantId);
    if (!found || found.variant.comingIn) return;
    this.active = variantId;
    this.lastVariant = { ...this.lastVariant, [found.category.id]: variantId };
    this.persist();
  }

  /** Rail click: activate the category's last-used (or first available) variant. */
  selectCategory(categoryId: string) {
    const c = CATEGORIES.find((x) => x.id === categoryId);
    if (!c) return;
    const last = c.variants.find((v) => v.id === this.lastVariant[categoryId] && !v.comingIn);
    const first = c.variants.find((v) => !v.comingIn);
    if (last ?? first) this.select((last ?? first)!.id);
  }

  color(variantId = this.active): RGB {
    return this.colors[variantId] ?? DEFAULT_COLORS[variantId] ?? SWATCHES[0].rgb;
  }

  setColor(rgb: RGB, variantId = this.active) {
    this.colors = { ...this.colors, [variantId]: rgb };
    this.persist();
  }

  private persist() {
    localStorage.setItem(KEY, JSON.stringify({ variant: this.lastVariant, colors: this.colors }));
  }
}

export const tools = new ToolState();

export const rgbCss = (c: RGB | null, alpha = 1) => (c ? `rgb(${c[0]} ${c[1]} ${c[2]} / ${alpha})` : 'transparent');
export const hexToRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
export const rgbToHex = (c: RGB) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
