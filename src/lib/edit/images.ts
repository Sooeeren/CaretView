// Pictures for image, signature and stamp annotations: decoding files and the
// clipboard, drawing the built-in stamps, cleaning up imported signatures, and the
// signature library (kept in localStorage, never sent anywhere).

import type { PdfRect, RGB, StampImage } from '../pdf/protocol';

export interface Picture {
  image: StampImage;
  /** Natural size in pixels, for the aspect ratio. */
  width: number;
  height: number;
}

const MAX_SIDE = 3000; // larger pictures are scaled down before they go into the PDF

/** Decode an image file or blob. PNG and JPEG go in as they are; anything else becomes PNG. */
export async function pictureFromBlob(blob: Blob): Promise<Picture> {
  const bmp = await createImageBitmap(blob).catch(() => {
    throw new Error("That file isn't an image this app can read");
  });
  try {
    const { width, height } = bmp;
    const big = Math.max(width, height) > MAX_SIDE;
    if (!big && (blob.type === 'image/png' || blob.type === 'image/jpeg')) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { image: { kind: blob.type === 'image/png' ? 'png' : 'jpeg', bytes }, width, height };
    }
    const k = big ? MAX_SIDE / Math.max(width, height) : 1;
    const c = document.createElement('canvas');
    c.width = Math.round(width * k);
    c.height = Math.round(height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const jpeg = blob.type === 'image/jpeg';
    return pictureFromCanvas(c, jpeg ? 'jpeg' : 'png');
  } finally {
    bmp.close();
  }
}

export async function pictureFromCanvas(c: HTMLCanvasElement, kind: 'png' | 'jpeg' = 'png'): Promise<Picture> {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, kind === 'png' ? 'image/png' : 'image/jpeg', 0.9));
  if (!blob) throw new Error("Couldn't encode the picture");
  return { image: { kind, bytes: new Uint8Array(await blob.arrayBuffer()) }, width: c.width, height: c.height };
}

export async function pictureFromDataUrl(url: string): Promise<Picture> {
  return pictureFromBlob(await (await fetch(url)).blob());
}

/** A rect of the picture's aspect ratio, `width` points wide, centred on a page point. */
export function rectAround(x: number, y: number, pic: { width: number; height: number }, width: number, page?: PdfRect): PdfRect {
  let w = width;
  let h = (width * pic.height) / pic.width;
  if (page) {
    // Never bigger than 90% of the page.
    const k = Math.min(1, ((page.right - page.left) * 0.9) / w, ((page.top - page.bottom) * 0.9) / h);
    w *= k;
    h *= k;
  }
  return { left: x - w / 2, bottom: y - h / 2, right: x + w / 2, top: y + h / 2 };
}

// ---- stamps ----------------------------------------------------------------------------------------

export interface StampDef {
  id: string;
  label: string;
  color: RGB;
}

export const STAMPS: StampDef[] = [
  { id: 'approved', label: 'APPROVED', color: [22, 140, 74] },
  { id: 'reviewed', label: 'REVIEWED', color: [37, 99, 235] },
  { id: 'paid', label: 'PAID', color: [22, 140, 74] },
  { id: 'draft', label: 'DRAFT', color: [100, 108, 122] },
  { id: 'confidential', label: 'CONFIDENTIAL', color: [200, 30, 40] },
  { id: 'rejected', label: 'REJECTED', color: [200, 30, 40] },
  { id: 'final', label: 'FINAL', color: [147, 51, 234] },
];

const SCALE = 4; // pixels per point, so stamps print sharply

/** Draw a stamp: a rounded frame with bold capitals and an optional second line. */
export function drawStamp(label: string, color: RGB, sub = ''): HTMLCanvasElement {
  const font = (size: number, weight = 800) => `${weight} ${size * SCALE}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = font(22);
  const w1 = measure.measureText(label).width;
  measure.font = font(9, 600);
  const w2 = sub ? measure.measureText(sub).width : 0;
  const padX = 14 * SCALE;
  const width = Math.ceil(Math.max(w1, w2) + padX * 2);
  const height = (sub ? 50 : 38) * SCALE;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d')!;
  const css = `rgb(${color.join(' ')})`;
  const inset = 2 * SCALE;
  g.fillStyle = `rgb(${color.join(' ')} / 0.07)`;
  g.strokeStyle = css;
  g.lineWidth = 2.5 * SCALE;
  g.beginPath();
  g.roundRect(inset, inset, width - inset * 2, height - inset * 2, 7 * SCALE);
  g.fill();
  g.stroke();
  g.fillStyle = css;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = font(22);
  g.fillText(label, width / 2, (sub ? 21 : 19.5) * SCALE);
  if (sub) {
    g.font = font(9, 600);
    g.fillText(sub, width / 2, 38 * SCALE);
  }
  return c;
}

export function today() {
  return new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// ---- signatures ------------------------------------------------------------------------------------

/** Make near-white pixels transparent (for scanned or photographed signatures). */
export function removeBackground(c: HTMLCanvasElement) {
  const g = c.getContext('2d')!;
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // Fade from opaque ink (dark) to transparent paper (light), with a soft edge.
    const a = Math.max(0, Math.min(1, (235 - lum) / 70));
    d[i + 3] = Math.round(d[i + 3] * a);
  }
  g.putImageData(img, 0, 0);
}

/** Crop away transparent margins. Returns null if the canvas is empty. */
export function trimCanvas(c: HTMLCanvasElement, pad = 6): HTMLCanvasElement | null {
  const g = c.getContext('2d')!;
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

const SIG_KEY = 'pdfreader.signatures';
const MAX_SIGNATURES = 8;

export function loadSignatures(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SIG_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.startsWith('data:image/png')) : [];
  } catch {
    return [];
  }
}

export function saveSignatures(list: string[]) {
  localStorage.setItem(SIG_KEY, JSON.stringify(list.slice(0, MAX_SIGNATURES)));
}

/** A picture's pixels (RGBA), scaled down so neither side exceeds `maxSide`. */
export async function rgbaOf(pic: Picture, maxSide = 1600): Promise<{ pixels: Uint8Array; width: number; height: number }> {
  const img = pic.image;
  if (img.kind === 'rgba' && Math.max(img.width, img.height) <= maxSide) return { pixels: img.pixels, width: img.width, height: img.height };
  const source =
    img.kind === 'rgba'
      ? await createImageBitmap(new ImageData(new Uint8ClampedArray(img.pixels), img.width, img.height))
      : await createImageBitmap(new Blob([img.bytes as BlobPart], { type: img.kind === 'png' ? 'image/png' : 'image/jpeg' }));
  try {
    const k = Math.min(1, maxSide / Math.max(source.width, source.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(source.width * k));
    c.height = Math.max(1, Math.round(source.height * k));
    const ctx = c.getContext('2d')!;
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return { pixels: new Uint8Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer), width: c.width, height: c.height };
  } finally {
    source.close();
  }
}
