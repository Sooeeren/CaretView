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

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isRgb = (x: unknown): x is RGB => Array.isArray(x) && x.length === 3 && x.every((c) => isNum(c) && c >= 0 && c <= 255);
const FAMILIES = ['helvetica', 'times', 'courier'];

/** Keep only the options whose value has the right type and range; the rest fall back to defaults. */
function cleanOpts(o: unknown): Partial<ToolOptions> {
  if (!isObj(o)) return {};
  const out: Partial<ToolOptions> = {};
  if (isNum(o.width) && o.width > 0) out.width = o.width;
  if (isNum(o.opacity) && o.opacity >= 0 && o.opacity <= 1) out.opacity = o.opacity;
  for (const k of ['fill', 'dash', 'boxed'] as const) if (typeof o[k] === 'boolean') out[k] = o[k];
  if (o.eraser === 'stroke' || o.eraser === 'precise') out.eraser = o.eraser;
  if (typeof o.stamp === 'string') out.stamp = o.stamp;
  if (isNum(o.signature) && Number.isInteger(o.signature) && o.signature >= 0) out.signature = o.signature;
  const f = o.font;
  if (isObj(f) && typeof f.family === 'string' && FAMILIES.includes(f.family) && isNum(f.size) && f.size > 0) {
    out.font = { family: f.family as FontSpec['family'], size: f.size };
    if (typeof f.bold === 'boolean') out.font.bold = f.bold;
    if (typeof f.italic === 'boolean') out.font.italic = f.italic;
  }
  return out;
}

/** Saved tool settings: wrong shapes are dropped here, so later code can trust what it reads. */
export function parseSaved(stored: string | null): Saved {
  let v: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(stored ?? '{}');
    if (isObj(parsed)) v = parsed;
  } catch {}
  const variant: Record<string, string> = {};
  if (isObj(v.variant)) for (const [k, x] of Object.entries(v.variant)) if (typeof x === 'string') variant[k] = x;
  const colors: Record<string, RGB> = {};
  if (isObj(v.colors)) for (const [k, x] of Object.entries(v.colors)) if (isRgb(x)) colors[k] = x;
  const opts: Record<string, Partial<ToolOptions>> = {};
  if (isObj(v.opts)) for (const [k, x] of Object.entries(v.opts)) opts[k] = cleanOpts(x);
  const presets = Array.isArray(v.presets)
    ? v.presets.filter((p): p is PenPreset => isObj(p) && isRgb(p.color) && isNum(p.width) && p.width > 0)
    : [];
  return { variant, colors, opts, presets: presets.length ? presets : DEFAULT_PRESETS };
}

function load(): Saved {
  try {
    return parseSaved(localStorage.getItem(KEY));
  } catch {
    return parseSaved(null);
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
