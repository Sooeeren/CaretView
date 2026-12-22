// Main-thread side of installed fonts for Edit Text. The worker can't call into Tauri, so
// before an edit that rewrites a line, the faces of that line's font are looked up here (the
// Rust command system_fonts lists installed fonts) and their bytes sent to the worker, once
// per worker. The browser build has no installed-font access and keeps the standard fonts.
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../platform';
import type { DocState } from '../doc.svelte';
import type { PdfEngine } from '../pdf/engine';
import type { EditOp } from '../pdf/protocol';
import { faceKey, findFace, type SystemFace } from './sysfonts';

let faces: Promise<SystemFace[]> | null = null;
const systemFaces = () => (faces ??= invoke<SystemFace[]>('system_fonts').catch(() => []));

/** Keys each worker has been sent (or that have no installed face). */
const done = new WeakMap<PdfEngine, Set<string>>();

/** Send the installed faces the line edits in `ops` may need. Never throws: fonts are a bonus. */
export async function supplyFonts(engine: PdfEngine, doc: DocState, ops: EditOp[]): Promise<void> {
  if (!isTauri) return;
  const names = new Set<string>();
  for (const op of ops) {
    if (op.type !== 'setLineText') continue;
    const line = doc.textLines.get(op.page)?.lines.find((l) => l.runIds[0] === op.runIds[0]);
    if (line) names.add(line.font.name);
  }
  if (!names.size) return;
  const seen = done.get(engine) ?? new Set<string>();
  done.set(engine, seen);
  try {
    const list = await systemFaces();
    for (const name of names) {
      // All four styles: bold or italic can be switched in the same edit.
      for (const [bold, italic] of [[false, false], [true, false], [false, true], [true, true]] as const) {
        const key = faceKey(name, bold, italic);
        if (seen.has(key)) continue;
        seen.add(key);
        const face = findFace(list, name, bold, italic);
        if (!face) continue;
        const data = new Uint8Array(await invoke<ArrayBuffer>('read_font', { path: face.path }));
        engine.addFont(key, data);
      }
    }
  } catch {
    // Without the installed font the edit falls back to a standard font, as before.
  }
}
