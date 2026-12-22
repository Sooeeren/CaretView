// Update checks: the app's one network request, made only when the user turned it on.
//
// The desktop app asks GitHub for latest.json (the endpoint is in tauri.conf.json); a newer,
// signed installer there is offered with its release notes. The pure helpers below decide
// when to check and turn the notes into plain text blocks; the plugin is loaded only in the
// desktop app and only when a check actually runs.
import type { UpdateChoice } from './settings.svelte';
import { isTauri } from './platform';

export const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_CHECK_KEY = 'pdfreader.lastUpdateCheck';

/** An automatic check is due: checks are on and the last one was a day ago or more. */
export function dueForCheck(choice: UpdateChoice, lastMs: number | null, now: number): boolean {
  if (choice !== 'on') return false;
  if (lastMs === null || lastMs > now) return true;
  return now - lastMs >= DAY_MS;
}

export const lastCheck = (): number | null => {
  const v = Number(localStorage.getItem(LAST_CHECK_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
};
export const markChecked = (now = Date.now()) => localStorage.setItem(LAST_CHECK_KEY, String(now));

export type NoteBlock = { kind: 'h' | 'li' | 'p'; text: string };

/**
 * Release notes (Markdown from the release) as headings, bullets and paragraphs of plain
 * text. Only a little Markdown is understood; everything else stays as written. The
 * result is shown as text, never as HTML.
 */
export function notesToBlocks(notes: string | undefined): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  const inline = (s: string) =>
    s
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // [text](url) -> text
      .replace(/(\*\*|__)(.+?)\1/g, '$2') // **bold**
      .replace(/`([^`]*)`/g, '$1')
      .trim();
  for (const raw of (notes ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    const li = /^[-*+]\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ kind: 'h', text: inline(h[1]) });
    } else if (li) {
      flush();
      blocks.push({ kind: 'li', text: inline(li[1]) });
    } else para.push(inline(line));
  }
  flush();
  return blocks;
}

export interface AvailableUpdate {
  version: string;
  current: string;
  notes: NoteBlock[];
  /** Download and install; `progress` gets a share from 0 to 1 when the size is known. */
  install(progress: (share: number | null) => void): Promise<void>;
}

/**
 * Ask GitHub whether a newer version is out. Resolves null when this one is the newest,
 * and in the browser build, which has no updater. Throws when the check itself fails
 * (offline, or a release without latest.json): automatic checks swallow that, a check the
 * user asked for reports it.
 */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!isTauri) return null;
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  markChecked();
  if (!update) return null;
  return {
    version: update.version,
    current: update.currentVersion,
    notes: notesToBlocks(update.body),
    async install(progress) {
      let total = 0;
      let done = 0;
      await update.downloadAndInstall((e) => {
        if (e.event === 'Started') total = e.data.contentLength ?? 0;
        else if (e.event === 'Progress') {
          done += e.data.chunkLength;
          progress(total ? Math.min(1, done / total) : null);
        } else if (e.event === 'Finished') progress(1);
      });
    },
  };
}

/** Start the newly installed version. */
export async function relaunchApp() {
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}
