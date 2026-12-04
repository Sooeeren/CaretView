// File access. In the Tauri app this goes through native dialogs and Rust commands;
// in a plain browser (`npm run dev`) the page falls back to <input type="file">.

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

/** Returns the path written to, '' for a browser download, or null if cancelled. */
export async function savePdfAs(data: ArrayBuffer, name: string, currentPath: string | null): Promise<string | null> {
  if (!isTauri) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    a.download = name || 'document.pdf';
    a.click();
    URL.revokeObjectURL(a.href);
    return '';
  }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({
    defaultPath: currentPath ?? name,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (!path) return null;
  await invoke('write_file', new Uint8Array(data), { headers: { 'x-path': encodeURIComponent(path) } });
  return path;
}

/** Native menu bar clicks. Returns an unsubscribe function. */
export async function onMenu(handler: (id: string) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('menu', (e) => handler(e.payload));
}

export async function setWindowTitle(title: string) {
  if (!isTauri) {
    document.title = title;
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(title);
}

/** Native drag and drop. Returns an unsubscribe function. */
export async function onFileDrop(handlers: {
  over: (active: boolean) => void;
  drop: (path: string) => void;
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
      if (pdf) handlers.drop(pdf);
    }
  });
}
