// Counts who wrote each line of the committed source: an AI agent, a human, or
// the starter template. Writes src/lib/about/stats.json for the About page.
//
// Run with Node 22.18+ (native TypeScript): `node scripts/ai-stats.ts`
// It runs automatically before dev, build, check and test (see package.json).
//
// Attribution rules (also documented in AGENTS.md):
// - `git blame` at HEAD gives the commit that last changed each line.
// - Commit has a `Template:` trailer                   -> template
// - Commit has `Co-Authored-By:` matching ai-authors.json -> that AI
// - Commit has a Co-Authored-By that looks like an AI   -> "Unlisted AI"
// - Commit listed in ai-authors.json "missingTrailers"  -> that AI (for commits
//   pushed without their trailer; history is never rewritten to add one)
// - Anything else                                        -> human
// - Blank lines are not counted.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---- what counts ---------------------------------------------------------------

/** Hand-written file types that are counted. */
const COUNTED = /\.(ts|js|mjs|cjs|svelte|rs|css|html|md|json|toml)$/i;

/** Generated, vendored or binary paths that are never counted. */
const EXCLUDED = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)Cargo\.lock$/,
  /^src-tauri\/gen\//,
  /^src-tauri\/icons\//,
  /^static\//,
  /^\.vscode\//,
  /^src\/lib\/about\/stats\.json$/,
];

/** Trailers that look like an AI but aren't in ai-authors.json still count as AI. */
const LOOKS_LIKE_AI =
  /noreply@anthropic\.com|@openai\.com|copilot|cursoragent|gemini|claude|codex|\bgpt\b|devin|aider|jules/i;

// ---- types ---------------------------------------------------------------------

export interface AiAuthor {
  id: string;
  name: string;
  vendor: string;
  tool: string;
  trailer: string;
  firstContribution?: string;
}

/** A pushed commit that should have carried an AI's trailer but didn't. */
export interface MissingTrailer {
  commit: string; // full SHA
  author: string; // an AiAuthor id
}

export type Owner =
  | { kind: 'template' }
  | { kind: 'human' }
  | { kind: 'ai'; id: string } // id is an AiAuthor id, or 'unlisted'
;

export interface Stats {
  available: true;
  generatedAt: string;
  commit: string;
  commitDate: string;
  totals: { lines: number; ai: number; human: number; template: number };
  ais: (AiAuthor & { lines: number; commits: number })[];
  unlisted: { lines: number; trailers: string[] };
  areas: { area: string; ai: number; human: number; template: number }[];
}

export type Unavailable = { available: false; reason: string; generatedAt: string };

// ---- pure helpers (unit-tested) ------------------------------------------------

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function coAuthors(message: string): string[] {
  return [...message.matchAll(/^co-authored-by:\s*(.+?)\s*$/gim)].map((m) => m[1]);
}

/** Decide who owns a commit's lines. With several AI co-authors, the first listed wins. */
export function classifyCommit(message: string, authors: AiAuthor[]): Owner & { trailer?: string } {
  if (/^template:/im.test(message)) return { kind: 'template' };
  for (const trailer of coAuthors(message)) {
    const known = authors.find((a) => norm(a.trailer) === norm(trailer));
    if (known) return { kind: 'ai', id: known.id, trailer };
    if (LOOKS_LIKE_AI.test(trailer)) return { kind: 'ai', id: 'unlisted', trailer };
  }
  return { kind: 'human' };
}

/**
 * Give commits listed in "missingTrailers" to their AI. Only commits that would
 * otherwise count as human change hands: a real trailer or the template wins, and
 * entries naming an unknown AI or a short SHA are ignored (and reported).
 */
export function applyMissingTrailers(
  owners: Map<string, ReturnType<typeof classifyCommit>>,
  missing: MissingTrailer[],
  authors: AiAuthor[],
): string[] {
  const problems: string[] = [];
  for (const m of missing) {
    if (!/^[0-9a-f]{40}$/.test(m.commit)) problems.push(`${m.commit}: needs the full 40-character SHA`);
    else if (!authors.some((a) => a.id === m.author)) problems.push(`${m.commit.slice(0, 7)}: unknown author "${m.author}"`);
    else if (owners.get(m.commit)?.kind === 'human') owners.set(m.commit, { kind: 'ai', id: m.author });
  }
  return problems;
}

/** Parse `git blame --line-porcelain` output into non-blank line counts per commit. */
export function countBlame(porcelain: string): Map<string, number> {
  const counts = new Map<string, number>();
  let sha = '';
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('\t')) {
      if (line.slice(1).trim()) counts.set(sha, (counts.get(sha) ?? 0) + 1);
    } else if (/^[0-9a-f]{40} \d+ \d+/.test(line)) {
      sha = line.slice(0, 40);
    }
  }
  return counts;
}

export function isCounted(path: string): boolean {
  return COUNTED.test(path) && !EXCLUDED.some((re) => re.test(path));
}

export function areaFor(path: string): string {
  if (/\.md$/i.test(path)) return 'Docs';
  if (/\.test\.ts$/.test(path)) return 'Tests';
  if (path.startsWith('src-tauri/')) return 'Rust shell';
  if (path.startsWith('src/lib/pdf/')) return 'PDF engine';
  if (path.startsWith('src/lib/edit/')) return 'Editing';
  if (path.startsWith('src/')) return 'Interface';
  if (path.startsWith('scripts/') || path.startsWith('samples/')) return 'Tooling';
  return 'Config';
}

// ---- git -----------------------------------------------------------------------

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

export function collect(root: string): Stats | Unavailable {
  const generatedAt = new Date().toISOString();
  let head: string;
  try {
    head = git(root, ['rev-parse', 'HEAD']).trim();
  } catch {
    return { available: false, reason: 'No git history found', generatedAt };
  }

  const list = JSON.parse(readFileSync(resolve(root, 'ai-authors.json'), 'utf8'));
  const authors: AiAuthor[] = list.authors;
  const missing: MissingTrailer[] = list.missingTrailers ?? [];

  // Classify every commit reachable from HEAD.
  const owners = new Map<string, ReturnType<typeof classifyCommit>>();
  const log = git(root, ['log', '--format=%H%x1f%B%x1e', 'HEAD']);
  for (const rec of log.split('\x1e')) {
    const [sha, body] = rec.trim().split('\x1f');
    if (sha) owners.set(sha, classifyCommit(body ?? '', authors));
  }
  for (const problem of applyMissingTrailers(owners, missing, authors)) console.warn(`ai-stats: missingTrailers: ${problem}`);

  const totals = { lines: 0, ai: 0, human: 0, template: 0 };
  const perAi = new Map<string, { lines: number; commits: Set<string> }>();
  const unlistedTrailers = new Set<string>();
  const areas = new Map<string, { ai: number; human: number; template: number }>();

  const files = git(root, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(isCounted);
  for (const file of files) {
    const counts = countBlame(git(root, ['blame', '--line-porcelain', 'HEAD', '--', file]));
    const area = areas.get(areaFor(file)) ?? { ai: 0, human: 0, template: 0 };
    areas.set(areaFor(file), area);
    for (const [sha, n] of counts) {
      // Commits outside HEAD's log (e.g. a boundary commit) count as human.
      const owner = owners.get(sha) ?? { kind: 'human' as const };
      totals.lines += n;
      totals[owner.kind] += n;
      area[owner.kind] += n;
      if (owner.kind === 'ai') {
        const e = perAi.get(owner.id) ?? { lines: 0, commits: new Set<string>() };
        e.lines += n;
        e.commits.add(sha);
        perAi.set(owner.id, e);
        if (owner.id === 'unlisted' && owner.trailer) unlistedTrailers.add(owner.trailer);
      }
    }
  }

  // Every listed AI appears, even with 0 surviving lines; most lines first.
  const ais = authors
    .map((a) => ({ ...a, lines: perAi.get(a.id)?.lines ?? 0, commits: perAi.get(a.id)?.commits.size ?? 0 }))
    .sort((a, b) => b.lines - a.lines);

  return {
    available: true,
    generatedAt,
    commit: head.slice(0, 7),
    commitDate: git(root, ['show', '-s', '--format=%cI', 'HEAD']).trim(),
    totals,
    ais,
    unlisted: { lines: perAi.get('unlisted')?.lines ?? 0, trailers: [...unlistedTrailers] },
    areas: [...areas]
      .map(([area, v]) => ({ area, ...v }))
      .sort((a, b) => b.ai + b.human + b.template - (a.ai + a.human + a.template)),
  };
}

// ---- CLI -------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const out = resolve(root, 'src/lib/about/stats.json');
  let stats: Stats | Unavailable;
  try {
    stats = collect(root);
  } catch (e) {
    // Never block a build over statistics.
    stats = { available: false, reason: String((e as Error).message ?? e), generatedAt: new Date().toISOString() };
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(stats, null, 2) + '\n');
  if (stats.available) {
    const pct = stats.totals.lines ? Math.round((stats.totals.ai / stats.totals.lines) * 100) : 0;
    console.log(`ai-stats: ${stats.totals.ai}/${stats.totals.lines} lines by AI (${pct}%) at ${stats.commit}`);
    if (stats.unlisted.lines)
      console.warn(`ai-stats: ${stats.unlisted.lines} lines by AI not in ai-authors.json: ${stats.unlisted.trailers.join(', ')}`);
  } else {
    console.warn(`ai-stats: unavailable (${stats.reason})`);
  }
}
