// Active tool and per-tool settings (colour, width, font…), remembered between sessions.

import { CATEGORIES, findVariant } from './features';
import { safeSet } from './storage';
import type { FontSpec, RGB } from './pdf/protocol';

export interface Swatch {
  name: string;
  rgb: RGB;
}

/** Bright colours for highlighting. */
export const SWATCHES: Swatch[] = [
  { name: 'Yellow', rgb: [255, 226, 74] },
  { name: 'Green', rgb: [124, 214, 120] },
  { name: 'Blue', rgb: [104, 186, 255] },
  { name: 'Pink', rgb: [255, 138, 200] },
  { name: 'Orange', rgb: [255, 166, 77] },
  { name: 'Red', rgb: [240, 84, 84] },
];

/** Dark colours for writing, drawing and shapes. */
export const INK_SWATCHES: Swatch[] = [
  { name: 'Black', rgb: [24, 24, 27] },
  { name: 'Blue', rgb: [37, 99, 235] },
  { name: 'Red', rgb: [220, 38, 38] },
  { name: 'Green', rgb: [22, 163, 74] },
  { name: 'Orange', rgb: [234, 88, 12] },
  { name: 'Purple', rgb: [147, 51, 234] },
];

const BRIGHT = new Set(['highlight', 'area', 'underline', 'strikeout', 'squiggly', 'highlighter', 'note']);
export const swatchesFor = (variant: string) => (BRIGHT.has(variant) ? SWATCHES : INK_SWATCHES);

const DEFAULT_COLORS: Record<string, RGB> = {
  highlight: SWATCHES[0].rgb,
  area: SWATCHES[0].rgb,
  underline: SWATCHES[2].rgb,
  strikeout: SWATCHES[5].rgb,
  squiggly: SWATCHES[1].rgb,
  highlighter: SWATCHES[0].rgb,
  note: SWATCHES[0].rgb,
  rect: INK_SWATCHES[2].rgb,
  ellipse: INK_SWATCHES[2].rgb,
  line: INK_SWATCHES[2].rgb,
  arrow: INK_SWATCHES[2].rgb,
  polygon: INK_SWATCHES[2].rgb,
  cloud: INK_SWATCHES[2].rgb,
};

export interface ToolOptions {
  /** Stroke width in points; for the eraser, its radius. */
  width: number;
  opacity: number;
  /** Shapes: fill with a light tint of the colour. */
  fill: boolean;
  dash: boolean;
  font: FontSpec;
  /** Text boxes: white background and a thin border. */
  boxed: boolean;
  eraser: 'stroke' | 'precise';
  /** Which built-in stamp to place. */
  stamp: string;
  /** Index into the signature library. */
  signature: number;
}

const BASE: ToolOptions = {
  width: 2,
  opacity: 1,
  fill: false,
  dash: false,
  font: { family: 'helvetica', size: 12 },
  // Text boxes start transparent and borderless, like typed text; "White background" adds both.
  boxed: false,
  eraser: 'stroke',
  stamp: 'approved',
  signature: 0,
};

const DEFAULTS: Record<string, Partial<ToolOptions>> = {
  pen: { width: 1.5 },
  highlighter: { width: 12, opacity: 0.55 },
  eraser: { width: 6 },
  typewriter: { boxed: false },
  callout: { boxed: true },
};

export interface PenPreset {
  color: RGB;
  width: number;
}

const DEFAULT_PRESETS: PenPreset[] = [
  { color: INK_SWATCHES[0].rgb, width: 1.5 },
  { color: INK_SWATCHES[1].rgb, width: 1.5 },
  { color: INK_SWATCHES[2].rgb, width: 3 },
];

const KEY = 'pdfreader.tools';

interface Saved {
  variant: Record<string, string>;
  colors: Record<string, RGB>;
  opts: Record<string, Partial<ToolOptions>>;
  presets: PenPreset[];
}

function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { variant: v.variant ?? {}, colors: v.colors ?? {}, opts: v.opts ?? {}, presets: v.presets ?? DEFAULT_PRESETS };
  } catch {
    return { variant: {}, colors: {}, opts: {}, presets: DEFAULT_PRESETS };
  }
}

class ToolState {
  /** The active variant id ('select', 'hand', 'highlight', …). */
  active = $state('select');
  /** Last-used variant per category, so the rail button returns to it. */
  lastVariant = $state<Record<string, string>>({});
  colors = $state<Record<string, RGB>>({});
  opts = $state<Record<string, Partial<ToolOptions>>>({});
  presets = $state<PenPreset[]>(DEFAULT_PRESETS);

  constructor() {
    if (typeof localStorage === 'undefined') return;
    const saved = load();
    this.lastVariant = saved.variant;
    this.colors = saved.colors;
    this.opts = saved.opts;
    this.presets = saved.presets;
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
    return this.colors[variantId] ?? DEFAULT_COLORS[variantId] ?? (BRIGHT.has(variantId) ? SWATCHES[0].rgb : INK_SWATCHES[0].rgb);
  }

  setColor(rgb: RGB, variantId = this.active) {
    this.colors = { ...this.colors, [variantId]: rgb };
    this.persist();
  }

  opt<K extends keyof ToolOptions>(key: K, variantId = this.active): ToolOptions[K] {
    return (this.opts[variantId]?.[key] ?? DEFAULTS[variantId]?.[key] ?? BASE[key]) as ToolOptions[K];
  }

  setOpt<K extends keyof ToolOptions>(key: K, value: ToolOptions[K], variantId = this.active) {
    this.opts = { ...this.opts, [variantId]: { ...this.opts[variantId], [key]: value } };
    this.persist();
  }

  applyPreset(i: number) {
    const p = this.presets[i];
    if (!p) return;
    this.select('pen');
    this.setColor(p.color, 'pen');
    this.setOpt('width', p.width, 'pen');
  }

  savePreset(i: number) {
    this.presets = this.presets.map((p, k) => (k === i ? { color: this.color('pen'), width: this.opt('width', 'pen') } : p));
    this.persist();
  }

  setPreset(i: number, preset: PenPreset) {
    this.presets = this.presets.map((p, k) => (k === i ? preset : p));
    this.persist();
  }

  resetPresets() {
    this.presets = DEFAULT_PRESETS;
    this.persist();
  }

  private persist() {
    safeSet(KEY, JSON.stringify({ variant: this.lastVariant, colors: this.colors, opts: this.opts, presets: this.presets }));
  }
}

export const tools = new ToolState();

export const rgbCss = (c: RGB | null, alpha = 1) => (c ? `rgb(${c[0]} ${c[1]} ${c[2]} / ${alpha})` : 'transparent');
export const hexToRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
export const rgbToHex = (c: RGB) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** A light tint of a colour, for shape fills and the like. */
export const tint = (c: RGB, k = 0.8): RGB => c.map((v) => Math.round(v + (255 - v) * k)) as RGB;
