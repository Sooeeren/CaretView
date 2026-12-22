// The app icon's colours: one drawing, seven palettes. Used by the Preferences picker
// and scripts/make-icons.ts, which renders the .ico and .png files from it. The title bar's
// logo has no tile and follows the theme instead (ui/TitleBar.svelte). After
// changing anything here run `node scripts/make-icons.ts`.
// The ids are also file names and are listed again in src-tauri/src/appicon.rs.

export const APP_ICONS = [
  { id: 'red', label: 'Crimson', tile: '#B01E3C', edge: '#951731', back: '#E596A6', front: '#FFFFFF', dot: '#F7CB73' },
  { id: 'ink', label: 'Ink', tile: '#1B222C', edge: '#3A4452', back: '#7C899B', front: '#F3F5F8', dot: '#E13B3B' },
  { id: 'green', label: 'Green', tile: '#1D6B5A', edge: '#155245', back: '#8CC7B7', front: '#FFFFFF', dot: '#FFD166' },
  { id: 'violet', label: 'Violet', tile: '#6540B5', edge: '#50319A', back: '#BBA5EA', front: '#FFFFFF', dot: '#FFD166' },
  { id: 'blue', label: 'Blue', tile: '#1F62B8', edge: '#174D94', back: '#9CC3F2', front: '#FFFFFF', dot: '#FFD166' },
  { id: 'yellow', label: 'Yellow', tile: '#F4C430', edge: '#D3A51C', back: '#A67C00', front: '#1B222C', dot: '#D12F2F' },
  { id: 'classic', label: 'Classic', tile: '#F3F5F8', edge: '#CBD2DC', back: '#6C7888', front: '#131A22', dot: '#E13B3B' },
] as const;

export type AppIconId = (typeof APP_ICONS)[number]['id'];

export const DEFAULT_APP_ICON: AppIconId = 'red';

/** Two hexagons and a dot on a rounded tile; tile-coloured outlines cut the shapes apart. */
export function appIconSvg(id: AppIconId): string {
  const c = APP_ICONS.find((i) => i.id === id)!;
  const front = '148,78 198,107 198,165 148,194 98,165 98,107';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="1024" height="1024">
  <rect x="4" y="4" width="248" height="248" rx="56" fill="${c.tile}" stroke="${c.edge}" stroke-width="4" />
  <g fill="none" stroke-width="18" stroke-linejoin="round">
    <polygon points="108,62 158,91 158,149 108,178 58,149 58,91" stroke="${c.back}" />
    <polygon points="${front}" stroke="${c.tile}" stroke-width="30" />
    <polygon points="${front}" stroke="${c.front}" />
  </g>
  <circle cx="192" cy="102" r="23" fill="${c.tile}" />
  <circle cx="192" cy="102" r="15" fill="${c.dot}" />
</svg>
`;
}

/**
 * The drawing without its tile, as an Android vector: the launcher adds the background and cuts
 * the shape itself, and only shows the middle for certain (a circle 66 of the 108 dp wide), so
 * the drawing is centred and small enough to fit in that.
 */
export function androidForeground(id: AppIconId): string {
  const c = APP_ICONS.find((i) => i.id === id)!;
  const back = 'M108,62L158,91V149L108,178L58,149V91Z';
  const front = 'M148,78L198,107V165L148,194L98,165V107Z';
  const line = (d: string, color: string, width: number) =>
    `    <path android:pathData="${d}" android:strokeColor="${color}" android:strokeWidth="${width}" android:strokeLineJoin="round" />`;
  const dot = (r: number, color: string) => `    <path android:pathData="M${192 - r},102a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z" android:fillColor="${color}" />`;
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/make-icons.ts from src/lib/appicon.ts -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="300" android:viewportHeight="300">
  <group android:translateX="18" android:translateY="22">
${[line(back, c.back, 18), line(front, c.tile, 30), line(front, c.front, 18), dot(23, c.tile), dot(15, c.dot)].join('\n')}
  </group>
</vector>
`;
}

/** The icon as an image source (the page's CSP allows data: images). */
export const appIconUrl = (id: AppIconId) => `data:image/svg+xml,${encodeURIComponent(appIconSvg(id))}`;
