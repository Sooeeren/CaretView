// Every editing tool in PLAN.md, with the milestone that brings it. The tool rail,
// the options bar and the Tools menu are all built from this list, so a planned
// tool shows in the UI from day one, labelled "Coming in Mxx", until it ships.
// When a tool ships: remove its `comingIn`.

import type { IconName } from './ui/Icon.svelte';

export type Milestone = 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7';

export interface Variant {
  id: string;
  label: string;
  icon: IconName;
  key?: string;
  comingIn?: Milestone;
}

export interface Category {
  id: string;
  label: string;
  icon: IconName;
  variants: Variant[];
  /** Colour swatches in the options bar. */
  colors?: boolean;
}

export const CATEGORIES: Category[] = [
  { id: 'select', label: 'Select', icon: 'select', variants: [{ id: 'select', label: 'Select', icon: 'select', key: 'V' }] },
  { id: 'hand', label: 'Hand', icon: 'hand', variants: [{ id: 'hand', label: 'Hand (hold Space)', icon: 'hand' }] },
  {
    id: 'markup',
    label: 'Mark text',
    icon: 'highlight',
    colors: true,
    variants: [
      { id: 'highlight', label: 'Highlight', icon: 'highlight', key: 'H' },
      { id: 'underline', label: 'Underline', icon: 'underline', key: 'U' },
      { id: 'strikeout', label: 'Strikeout', icon: 'strike', key: 'K' },
      { id: 'squiggly', label: 'Squiggly', icon: 'squiggly' },
      { id: 'area', label: 'Area highlight', icon: 'area' },
    ],
  },
  {
    id: 'draw',
    label: 'Draw',
    icon: 'pen',
    colors: true,
    variants: [
      { id: 'pen', label: 'Pen', icon: 'pen', key: 'P', comingIn: 'M3' },
      { id: 'highlighter', label: 'Highlighter pen', icon: 'marker', comingIn: 'M3' },
      { id: 'eraser', label: 'Eraser', icon: 'eraser', key: 'E', comingIn: 'M3' },
      { id: 'lasso', label: 'Lasso select', icon: 'lasso', comingIn: 'M3' },
    ],
  },
  {
    id: 'text',
    label: 'Add text',
    icon: 'text',
    colors: true,
    variants: [
      { id: 'textbox', label: 'Text box', icon: 'text', key: 'T', comingIn: 'M4' },
      { id: 'typewriter', label: 'Typewriter', icon: 'typewriter', comingIn: 'M4' },
      { id: 'note', label: 'Sticky note', icon: 'note', key: 'N', comingIn: 'M4' },
      { id: 'callout', label: 'Callout', icon: 'callout', comingIn: 'M4' },
      { id: 'autotext', label: 'Date and page number', icon: 'calendar', comingIn: 'M7' },
    ],
  },
  {
    id: 'image',
    label: 'Images',
    icon: 'image',
    variants: [
      { id: 'image', label: 'Insert image', icon: 'image', key: 'I', comingIn: 'M4' },
      { id: 'snapshot', label: 'Snapshot of a region', icon: 'crop', comingIn: 'M4' },
    ],
  },
  {
    id: 'sign',
    label: 'Sign and stamp',
    icon: 'signature',
    variants: [
      { id: 'signature', label: 'Signature', icon: 'signature', key: 'S', comingIn: 'M4' },
      { id: 'stamp', label: 'Stamp', icon: 'stamp', comingIn: 'M4' },
      { id: 'datestamp', label: 'Date stamp', icon: 'calendar', comingIn: 'M4' },
    ],
  },
  {
    id: 'shapes',
    label: 'Shapes',
    icon: 'shape',
    colors: true,
    variants: [
      { id: 'rect', label: 'Rectangle', icon: 'shape', key: 'R', comingIn: 'M5' },
      { id: 'ellipse', label: 'Ellipse', icon: 'ellipse', key: 'O', comingIn: 'M5' },
      { id: 'line', label: 'Line', icon: 'line', key: 'L', comingIn: 'M5' },
      { id: 'arrow', label: 'Arrow', icon: 'arrow', comingIn: 'M5' },
      { id: 'polygon', label: 'Polygon', icon: 'polygon', comingIn: 'M5' },
      { id: 'cloud', label: 'Cloud', icon: 'cloud', comingIn: 'M5' },
    ],
  },
  {
    id: 'measure',
    label: 'Measure',
    icon: 'ruler',
    variants: [
      { id: 'distance', label: 'Distance', icon: 'line', comingIn: 'M7' },
      { id: 'perimeter', label: 'Perimeter', icon: 'polygon', comingIn: 'M7' },
      { id: 'area-measure', label: 'Area', icon: 'area', comingIn: 'M7' },
    ],
  },
];

/** A category ships once any of its variants has. */
export function categoryComingIn(c: Category): Milestone | undefined {
  if (c.variants.some((v) => !v.comingIn)) return undefined;
  return c.variants.map((v) => v.comingIn!).sort()[0];
}

export function findVariant(id: string) {
  for (const c of CATEGORIES) {
    const v = c.variants.find((x) => x.id === id);
    if (v) return { category: c, variant: v };
  }
  return null;
}

/** Markup variant ids that create text markup annotations. */
export const TEXT_MARKUP = ['highlight', 'underline', 'strikeout', 'squiggly'] as const;
