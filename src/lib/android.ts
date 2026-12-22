// The app's side of src-tauri/src/android.rs. Only called when isAndroid.

import { invoke } from '@tauri-apps/api/core';
import { rememberDoc, type DocInfo } from './docnames';

type Answer = { files: DocInfo[] };

function remembered({ files }: Answer): DocInfo[] {
  files.forEach(rememberDoc);
  return files;
}

/** The page stops being drawn while another app's screen is over it, so let the menu this was
 *  chosen from close first, or it stays visible behind. */
const drawn = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

export const pickDocuments = async (mime: string, multiple = false) => (await drawn(), remembered(await invoke<Answer>('android_pick', { mime, multiple })));
/** Ask where to save; the (empty) document it creates, or null if cancelled. */
export const createDocument = async (name: string, mime: string) => (await drawn(), remembered(await invoke<Answer>('android_create', { name, mime }))[0] ?? null);
export const takeOpenRequests = async () => remembered(await invoke<Answer>('android_open_requests'));

/** Ask again what a document is called and allows: it may have changed since the last run. */
export async function refreshDoc(uri: string) {
  const d = await invoke<DocInfo & { exists: boolean }>('android_describe', { uri });
  // A provider that can't be asked right now gives no name worth keeping.
  if (d.exists) rememberDoc({ uri: d.uri, name: d.name, writable: d.writable, lasting: d.lasting });
}

/** Bytes per piece: large enough to be quick, small enough not to stall the page. */
const PIECE = 1_500_000;

/** Base64 of some bytes, made by the browser off the main thread. */
function base64(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).slice((r.result as string).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes as BlobPart]));
  });
}

/** Hand bytes to the Rust side, which can't receive them raw on Android. Returns their id. */
async function upload(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const id = crypto.randomUUID();
  let at = 0;
  do {
    await invoke('upload_piece', { id, first: at === 0, data: await base64(bytes.subarray(at, at + PIECE)) });
    at += PIECE;
  } while (at < bytes.length);
  return id;
}

export async function writeRecovery(key: string, data: ArrayBuffer | Uint8Array) {
  await invoke('upload_to_recovery', { id: await upload(data), key });
}

/**
 * Write a document. The bytes become its recovery copy first and stay until the document is
 * whole again, because Android can end the app in the middle.
 */
export async function writeDocument(uri: string, key: string, data: ArrayBuffer | Uint8Array) {
  await writeRecovery(key, data);
  await invoke('write_from_recovery', { key, uri });
  await invoke('recovery_clear', { key }).catch(() => {});
}

export const printPdf = async (data: ArrayBuffer | Uint8Array, name: string) => (await drawn(), invoke('android_print', { id: await upload(data), name }));
export const sharePdf = async (data: ArrayBuffer | Uint8Array, name: string) => (await drawn(), invoke('android_share', { id: await upload(data), name }));

/** Give the system bars the colour of the bars next to them. */
export const colourBars = (color: string, dark: boolean) => void invoke('android_bars', { color, dark }).catch(() => {});
