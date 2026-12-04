// File access. In the Tauri app this goes through native dialogs and Rust commands;
// in a plain browser (`npm run dev`) the page falls back to <input type="file"> and
// downloads, and features that need the file system (Save in place, recovery) are off.

import { invoke } from '@tauri-apps/api/core';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function pickPdf(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  return typeof path === 'string' ? path : null;
}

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

export async function userName(): Promise<string> {
  return isTauri ? invoke<string>('user_name').catch(() => '') : '';
}

// ---- autosave recovery ---------------------------------------------------------------

/** Stable, file-name-safe key for a document path. */
export function recoveryKey(path: string) {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.toLowerCase().charCodeAt(i), 16777619);
  return `doc-${(h >>> 0).toString(16)}`;
}

export const recovery = {
  async write(key: string, data: ArrayBuffer) {
    if (!isTauri) return;
    await invoke('recovery_write', new Uint8Array(data), { headers: { 'x-key': encodeURIComponent(key) } });
  },
  async info(key: string, original: string | null) {
    if (!isTauri) return null;
    return invoke<{ saved_ms: number; original_ms: number | null } | null>('recovery_info', { key, original });
  },
  async read(key: string) {
    return invoke<ArrayBuffer>('recovery_read', { key });
  },
  async clear(key: string) {
    if (isTauri) await invoke('recovery_clear', { key }).catch(() => {});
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

/** Native drag and drop. Returns an unsubscribe function. */
export async function onFileDrop(handlers: { over: (active: boolean) => void; drop: (path: string) => void }): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === 'enter' || p.type === 'over') handlers.over(true);
    else if (p.type === 'leave') handlers.over(false);
    else if (p.type === 'drop') {
      handlers.over(false);
      const pdf = p.paths.find((x) => x.toLowerCase().endsWith('.pdf'));
      if (pdf) handlers.drop(pdf);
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
