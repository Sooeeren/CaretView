// File access. In the Tauri app this goes through native dialogs and Rust commands;
// in a plain browser (`npm run dev`) the page falls back to <input type="file"> and
// downloads, and features that need the file system (Save in place, recovery) are off.

import { invoke } from '@tauri-apps/api/core';
import type { AppIconId } from './appicon';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function pickPdf(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  return typeof path === 'string' ? path : null;
}

export interface PickedFile {
  name: string;
  data: ArrayBuffer;
  /** MIME type, from the extension. */
  type: string;
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};
export const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

/** Ask for files (PDFs or images) and read them. Call from a click so the browser allows it. */
export async function pickFiles(kind: 'pdf' | 'image' | 'any', multiple = false): Promise<PickedFile[]> {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const extensions = kind === 'pdf' ? ['pdf'] : IMAGE_EXTENSIONS;
    const filters = kind === 'any' ? [] : [{ name: kind === 'pdf' ? 'PDF' : 'Images', extensions }];
    const picked = await open({ multiple, filters });
    const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
    return Promise.all(
      paths.map(async (path) => {
        const name = path.split(/[\\/]/).pop()!;
        return { name, data: await readPdf(path), type: mimeOf(name) };
      }),
    );
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (kind !== 'any') input.accept = kind === 'pdf' ? 'application/pdf,.pdf' : 'image/*';
    input.multiple = multiple;
    input.onchange = async () => {
      const files = [...(input.files ?? [])];
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, data: await f.arrayBuffer(), type: f.type || mimeOf(f.name) }))));
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Read any file the user chose (the Rust side reads whatever path it is given). */
export async function readPdf(path: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('read_file', { path });
}

/** Overwrite a file (atomically: temp file, then rename). */
export async function writeFile(path: string, data: ArrayBuffer | Uint8Array) {
  await invoke('write_file', data instanceof Uint8Array ? data : new Uint8Array(data), {
    headers: { 'x-path': encodeURIComponent(path) },
  });
}

/** Returns the path written to, '' for a browser download, or null if cancelled. */
export async function savePdfAs(data: ArrayBuffer, name: string, currentPath: string | null): Promise<string | null> {
  if (!isTauri) {
    download(data, name || 'document.pdf', 'application/pdf');
    return '';
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({ defaultPath: currentPath ?? name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return null;
  await writeFile(path, data);
  return path;
}

/** Save any bytes (e.g. an attached file) through a save dialog. */
export async function saveBytes(data: Uint8Array, name: string): Promise<boolean> {
  if (!isTauri) {
    download(data, name, mimeOf(name) || 'application/octet-stream');
    return true;
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({ defaultPath: name });
  if (!path) return false;
  await writeFile(path, data);
  return true;
}

/** Save text (e.g. exported highlights) through a save dialog. */
export async function saveText(text: string, name: string, ext: string, label: string): Promise<boolean> {
  if (!isTauri) {
    download(new TextEncoder().encode(text), name, 'text/plain');
    return true;
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({ defaultPath: name, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return false;
  await writeFile(path, new TextEncoder().encode(text));
  return true;
}

function download(data: ArrayBuffer | Uint8Array, name: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function openExternal(url: string) {
  if (!isTauri) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

/** The web view remembers a window-wide zoom between runs; the app does its own zooming. */
export async function resetWindowZoom() {
  if (!isTauri) return;
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().setZoom(1);
}

/** Show a file selected in Explorer. */
export async function revealInFolder(path: string) {
  if (!isTauri) return;
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
  await revealItemInDir(path);
}

export async function userName(): Promise<string> {
  return isTauri ? invoke<string>('user_name').catch(() => '') : '';
}

// ---- autosave recovery ---------------------------------------------------------------

/** The v0.2.0 key: a 32-bit FNV hash, which two different paths can share. Read-only now. */
function legacyRecoveryKey(path: string) {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.toLowerCase().charCodeAt(i), 16777619);
  return `doc-${(h >>> 0).toString(16)}`;
}

/** Old key for each new key handed out, so a recovery copy written by v0.2.0 is still found. */
const legacyKeys = new Map<string, string>();

/** Stable, file-name-safe key for a document path (64-bit FNV-1a of the lower-cased path). */
export function recoveryKey(path: string) {
  const lower = path.toLowerCase();
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < lower.length; i++) {
    h ^= BigInt(lower.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  const key = `doc-${h.toString(16).padStart(16, '0')}`;
  legacyKeys.set(key, legacyRecoveryKey(path));
  return key;
}

type RecoveryInfo = { saved_ms: number; original_ms: number | null };

export const recovery = {
  async write(key: string, data: ArrayBuffer) {
    if (!isTauri) return;
    await invoke('recovery_write', new Uint8Array(data), { headers: { 'x-key': encodeURIComponent(key) } });
  },
  async info(key: string, original: string | null) {
    if (!isTauri) return null;
    const found = await invoke<RecoveryInfo | null>('recovery_info', { key, original });
    const old = legacyKeys.get(key);
    if (found || !old) return found;
    return invoke<RecoveryInfo | null>('recovery_info', { key: old, original });
  },
  async read(key: string) {
    const old = legacyKeys.get(key);
    // The copy may still sit under the old key if it was never rewritten under the new one.
    const hasNew = !old || (await invoke<RecoveryInfo | null>('recovery_info', { key, original: null }));
    return invoke<ArrayBuffer>('recovery_read', { key: hasNew ? key : old });
  },
  async clear(key: string) {
    if (!isTauri) return;
    await invoke('recovery_clear', { key }).catch(() => {});
    const old = legacyKeys.get(key);
    if (old) await invoke('recovery_clear', { key: old }).catch(() => {});
  },
};

// ---- window ------------------------------------------------------------------------------

export async function setWindowTitle(title: string) {
  if (!isTauri) {
    document.title = title;
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(title);
}

// ---- more than one window ------------------------------------------------------------------
// A tab can move into a window of its own. Every window runs this same page; the first
// is labelled "main", the others "doc-…".

export async function windowLabel(): Promise<string> {
  if (!isTauri) return 'main';
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().label;
}

/** Open another app window that starts by opening what `params` describe. */
export async function openInNewWindow(params: Record<string, string>) {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const label = `doc-${Date.now().toString(36)}`;
  const w = new WebviewWindow(label, {
    url: `/?${new URLSearchParams(params)}`,
    title: 'CaretView',
    width: 1100,
    height: 850,
    minWidth: 640,
    minHeight: 420,
    decorations: false,
  });
  await new Promise<void>((resolve, reject) => {
    w.once('tauri://created', () => resolve());
    w.once('tauri://error', (e) => reject(new Error(`Couldn't open a new window: ${String(e.payload)}`)));
  });
}

/** Close every app window; each asks about its own unsaved changes. */
export async function closeAllWindows() {
  const { getAllWindows, getCurrentWindow } = await import('@tauri-apps/api/window');
  const me = getCurrentWindow();
  for (const w of await getAllWindows()) if (w.label !== me.label) await w.close();
  await me.close();
}

/** PDFs that Windows asked the app to open: the file it was started with, and later launches. */
export async function onOpenRequests(handler: (path: string) => void, onlyWithoutMain = false): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const { Window } = await import('@tauri-apps/api/window');
  const drain = async () => {
    // Files from Explorer go to the main window; another window takes them only once it's gone.
    if (onlyWithoutMain && (await Window.getByLabel('main'))) return;
    for (const path of await invoke<string[]>('take_open_requests')) handler(path);
  };
  // Listen before the first look, so nothing slips in between.
  const unlisten = await listen('open-requested', drain);
  await drain();
  return unlisten;
}

/** List a file under Recent in the taskbar's jump list (Windows, installed app). */
export function addRecentDoc(path: string) {
  if (isTauri) invoke('add_recent_doc', { path }).catch(() => {});
}

/** Give every window, the taskbar and the app's shortcuts the icon in this colour. */
export async function setAppIcon(id: AppIconId) {
  if (isTauri) await invoke('set_app_icon', { id });
}

export async function openDefaultAppSettings() {
  if (isTauri) await invoke('open_default_apps');
}

/** Native drag and drop. Returns an unsubscribe function. */
export async function onFileDrop(handlers: {
  over: (active: boolean) => void;
  drop: (path: string) => void;
  /** Images dropped on the window, with the drop point in CSS pixels. */
  images?: (paths: string[], at: { x: number; y: number }) => void;
}): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === 'enter' || p.type === 'over') handlers.over(true);
    else if (p.type === 'leave') handlers.over(false);
    else if (p.type === 'drop') {
      handlers.over(false);
      const pdf = p.paths.find((x) => x.toLowerCase().endsWith('.pdf'));
      const images = p.paths.filter((x) => IMAGE_EXTENSIONS.includes(x.split('.').pop()?.toLowerCase() ?? ''));
      if (pdf) handlers.drop(pdf);
      else if (images.length) handlers.images?.(images, { x: p.position.x / devicePixelRatio, y: p.position.y / devicePixelRatio });
    }
  });
}

/** Intercept closing the window (title bar, Alt+F4, taskbar). Return true to allow it. */
export async function onCloseRequested(handler: () => Promise<boolean>): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  return w.onCloseRequested(async (e) => {
    e.preventDefault();
    if (await handler()) await w.destroy();
  });
}
