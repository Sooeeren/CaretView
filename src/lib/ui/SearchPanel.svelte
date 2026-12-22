<script lang="ts" module>
  import type { DocState as Doc } from '$lib/doc.svelte';
  // Shared by every tab's panel, so switching tabs keeps the choice.
  let allTabs = $state(false);
  /** Another open tab, for searching every tab at once. */
  export interface OtherTab {
    id: number;
    name: string;
    doc: Doc;
  }
</script>

<script lang="ts">
  // Full-text search. Results stream in page by page; Enter / Shift+Enter (or F3 /
  // Shift+F3 anywhere) step through them.
  import { tick, untrack } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { touchUi } from '$lib/platform';
  import Icon from './Icon.svelte';

  import { pageLabel } from '$lib/pagelabels';
  import { planPage, replaceOps, type LineChange } from '$lib/edit/replace';

  let {
    doc,
    onreveal,
    focusToken = 0,
    page = 0,
    others = [],
    onrevealin,
    confirmEdit = async () => true,
  }: {
    doc: DocState;
    /** `auto`: jumped there while typing, not chosen. */
    onreveal: (index: number, auto?: boolean) => void;
    focusToken?: number;
    /** The page in view: the first hit shown is the first one at or after it. */
    page?: number;
    others?: OtherTab[];
    /** Show a match in another tab (switching to it). */
    onrevealin?: (tabId: number, index: number) => void;
    /** Asked once before the page text is first rewritten (Edit Text's notice). */
    confirmEdit?: () => Promise<boolean>;
  } = $props();

  const OTHER_SHOW = 50;

  /** Run the search here, and in the other tabs too when "All tabs" is on. */
  function run(q: string, opts: { caseSensitive?: boolean; wholeWord?: boolean } = {}) {
    doc.runSearch(q, opts);
    if (!allTabs) return; // each tab otherwise keeps its own search
    const o = { caseSensitive: doc.search.caseSensitive, wholeWord: doc.search.wholeWord };
    for (const t of others) t.doc.runSearch(q, o);
  }

  function toggleAllTabs() {
    if (allTabs) run(query);
    // Turned off: clear the searches this panel started in the other tabs.
    else for (const t of others) t.doc.runSearch('');
  }

  let input: HTMLInputElement;
  let query = $state(untrack(() => doc.search.query));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let list: HTMLDivElement;

  // Ctrl+F focuses the box (the app bumps focusToken).
  $effect(() => {
    void focusToken;
    tick().then(() => {
      input?.focus();
      input?.select();
    });
  });

  function onInput() {
    clearTimeout(timer);
    timer = setTimeout(() => run(query), 180);
  }

  // Typing a query jumps to the first hit (the counter says "1 of N", so the view
  // should agree). Hits stream in, so wait for one at or after the current page unless
  // the search has finished without one. Not on mount: reopening the panel keeps its place.
  let autoRevealed = untrack(() => doc.search.matches.length > 0);
  $effect(() => {
    const m = doc.search.matches;
    const running = doc.search.running;
    if (!m.length) {
      autoRevealed = false;
      return;
    }
    if (autoRevealed) return;
    let i = m.findIndex((x) => x.page >= untrack(() => page));
    if (i < 0) {
      if (running) return;
      i = 0;
    }
    autoRevealed = true;
    doc.search.current = i;
    untrack(() => onreveal(i, true));
    tick().then(() => list?.querySelector('.hit.current')?.scrollIntoView({ block: 'nearest' }));
  });

  export function step(dir: 1 | -1) {
    const n = doc.search.matches.length;
    if (!n) return;
    autoRevealed = true;
    doc.search.current = (doc.search.current + dir + n) % n;
    onreveal(doc.search.current);
    tick().then(() => list?.querySelector('.hit.current')?.scrollIntoView({ block: 'nearest' }));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(timer);
      if (query !== doc.search.query) {
        run(query);
        return;
      }
      // On a phone the panel covers the page, so the keyboard's search key goes to the hit
      // typing has found; the buttons over the page step on from there.
      if (touchUi) {
        if (doc.search.matches.length) (input.blur(), onreveal(doc.search.current));
      } else step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      query = '';
      run('');
    }
  }

  // ---- replace (M9) ------------------------------------------------------------------------
  // Replace works on the page's own text, through Edit Text's line edits: it first lists every
  // line it would change, so nothing is rewritten unseen, then applies the chosen ones as one
  // undo step.
  let replaceOpen = $state(false);
  let replacement = $state('');
  let preview = $state.raw<{ changes: LineChange[]; skipped: number; query: string } | null>(null);
  let chosen = $state<boolean[]>([]);
  let planning = $state(false);
  let replaceError = $state('');

  async function planReplace() {
    const q = doc.search.query;
    if (!q || doc.search.running || planning) return;
    planning = true;
    replaceError = '';
    try {
      const opts = { caseSensitive: doc.search.caseSensitive, wholeWord: doc.search.wholeWord };
      const pages = [...new Set(doc.search.matches.map((m) => m.page))];
      const changes: LineChange[] = [];
      for (const p of pages) {
        await doc.ensureTextLines(p);
        changes.push(...planPage(p, doc.textLines.get(p)?.lines ?? [], q, replacement, opts));
      }
      const found = changes.reduce((n, c) => n + c.hits, 0);
      preview = { changes, skipped: Math.max(0, doc.search.matches.length - found), query: q };
      chosen = changes.map(() => true);
    } catch (e) {
      replaceError = e instanceof Error ? e.message : String(e);
    } finally {
      planning = false;
    }
  }

  async function applyReplace() {
    if (!preview) return;
    const picked = preview.changes.filter((_, i) => chosen[i]);
    const ops = replaceOps(picked);
    if (!ops.length) return void (preview = null);
    if (!(await confirmEdit()) || !(await doc.allowContentEdit())) return;
    const n = picked.reduce((k, c) => k + c.hits, 0);
    const ok = await doc.edit(`Replace ${n} × “${preview.query}”`, ops);
    if (!ok) return;
    preview = null;
    run(query); // the page text changed: search it again
  }

  const pickedHits = $derived(preview ? preview.changes.reduce((n, c, i) => n + (chosen[i] ? c.hits : 0), 0) : 0);

  const total = $derived(doc.search.matches.length);
  const status = $derived.by(() => {
    if (!doc.search.query) return '';
    if (doc.search.running && !total) return `Searching… page ${doc.search.pagesDone} of ${doc.pages.length}`;
    if (!total) return 'No matches';
    const pos = doc.search.current >= 0 ? `${doc.search.current + 1} of ` : '';
    return `${pos}${total.toLocaleString()} match${total === 1 ? '' : 'es'}${doc.search.running ? '…' : ''}`;
  });

  // Group results by page for the list (cap the rendered rows; the count is exact).
  const SHOW = 400;
  const groups = $derived.by(() => {
    const out: { page: number; items: { i: number; m: (typeof doc.search.matches)[number] }[] }[] = [];
    doc.search.matches.slice(0, SHOW).forEach((m, i) => {
      const g = out.at(-1);
      if (g?.page === m.page) g.items.push({ i, m });
      else out.push({ page: m.page, items: [{ i, m }] });
    });
    return out;
  });
</script>

<div class="search">
  <div class="box">
    <span class="icon"><Icon name="search" size={15} /></span>
    <input enterkeyhint="search" bind:this={input} bind:value={query} oninput={onInput} onkeydown={onKey} placeholder="Find in document" spellcheck="false" />
    <button
      class="opt"
      class:on={doc.search.caseSensitive}
      title="Match case"
      aria-pressed={doc.search.caseSensitive}
      onclick={() => run(query, { caseSensitive: !doc.search.caseSensitive })}>Aa</button
    >
    <button
      class="opt word"
      class:on={doc.search.wholeWord}
      title="Whole words only"
      aria-pressed={doc.search.wholeWord}
      onclick={() => run(query, { wholeWord: !doc.search.wholeWord })}>ab</button
    >
  </div>
  {#if replaceOpen}
    <div class="box">
      <input class="with" bind:value={replacement} placeholder="Replace with" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && planReplace()} />
      <button class="opt" title="List every change before making it" disabled={!total || doc.search.running || planning} onclick={planReplace}>Replace…</button>
    </div>
  {/if}
  <div class="bar">
    <button class="toggle" class:on={replaceOpen} title="Find and replace in the page text" aria-pressed={replaceOpen} onclick={() => ((replaceOpen = !replaceOpen), (preview = null))}
      ><Icon name="editText" size={14} /></button
    >
    <span class="status" role="status" aria-live="polite">{status}</span>
    {#if others.length}
      <label class="all" title="Also search the other open tabs">
        <input type="checkbox" bind:checked={allTabs} onchange={toggleAllTabs} /> All tabs
      </label>
    {/if}
    <button title="Previous (Shift+F3)" disabled={!total} onclick={() => step(-1)}><Icon name="up" size={15} /></button>
    <button title="Next (F3)" disabled={!total} onclick={() => step(1)}><Icon name="down" size={15} /></button>
  </div>
  {#if replaceError}<p class="more err">{replaceError}</p>{/if}
  {#if preview}
    <div class="preview">
      <div class="phead">
        <strong>{preview.changes.length ? `Replace in ${preview.changes.length} line${preview.changes.length === 1 ? '' : 's'}` : 'Nothing can be replaced'}</strong>
        <button onclick={() => (preview = null)}>Cancel</button>
        <button class="primary" disabled={!pickedHits} onclick={applyReplace}>Replace {pickedHits}</button>
      </div>
      {#if preview.skipped}<p class="more">{preview.skipped} match{preview.skipped === 1 ? '' : 'es'} can't be replaced: {preview.skipped === 1 ? 'it runs' : 'they run'} across lines or {preview.skipped === 1 ? 'is' : 'are'} not editable text.</p>{/if}
      <div class="plist">
        {#each preview.changes as c, i (i)}
          <label class="change">
            <input type="checkbox" bind:checked={chosen[i]} />
            <span class="where">p. {pageLabel(doc.pages, c.page)}</span>
            <span><s>{c.line.text}</s><br />{c.next}</span>
          </label>
        {/each}
      </div>
    </div>
  {/if}
  <div class="results" bind:this={list}>
    {#each groups as g (g.page)}
      <div class="page">Page {pageLabel(doc.pages, g.page)}</div>
      {#each g.items as { i, m } (i)}
        <button class="hit" class:current={i === doc.search.current} onclick={() => ((doc.search.current = i), onreveal(i))}>
          {m.context.slice(0, m.contextStart)}<mark>{m.context.slice(m.contextStart, m.contextStart + m.length)}</mark>{m.context.slice(m.contextStart + m.length)}
        </button>
      {/each}
    {/each}
    {#if total > SHOW}<p class="more">Showing the first {SHOW}. {touchUi ? 'The arrows over the page' : 'Use F3 to'} step through all {total.toLocaleString()}.</p>{/if}
    {#if allTabs && doc.search.query}
      {#each others as t (t.id)}
        {@const n = t.doc.search.matches.length}
        <div class="tab-head" title={t.name}>
          <span>{t.name}</span>
          <small>{t.doc.search.running && !n ? 'Searching…' : `${n.toLocaleString()} match${n === 1 ? '' : 'es'}`}</small>
        </div>
        {#each t.doc.search.matches.slice(0, OTHER_SHOW) as m, i (i)}
          <button class="hit" onclick={() => onrevealin?.(t.id, i)}>
            <span class="where">p. {pageLabel(t.doc.pages, m.page)}</span>
            {m.context.slice(0, m.contextStart)}<mark>{m.context.slice(m.contextStart, m.contextStart + m.length)}</mark>{m.context.slice(m.contextStart + m.length)}
          </button>
        {/each}
        {#if n > OTHER_SHOW}<p class="more">Open {t.name} to see all {n.toLocaleString()}.</p>{/if}
      {/each}
    {/if}
  </div>
</div>

<style>
  .search {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
  }
  .box {
    display: flex;
    align-items: center;
    margin: 8px 8px 4px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
  }
  .box:focus-within {
    border-color: var(--accent);
  }
  .icon {
    display: grid;
    place-items: center;
    padding: 0 4px 0 8px;
    color: var(--muted);
  }
  input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: none;
    padding: 6px 2px;
  }
  .opt {
    border: 0;
    background: none;
    margin: 2px;
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }
  .opt.on {
    background: var(--active);
    color: var(--fg-strong);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 8px 6px 12px;
    color: var(--muted);
    font-size: 12px;
  }
  .status {
    flex: 1;
  }
  .bar button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 22px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg);
  }
  .bar button:hover:not(:disabled) {
    background: var(--chrome-2);
  }
  .bar button:disabled {
    opacity: 0.4;
  }
  .results {
    flex: 1;
    overflow-y: auto;
    padding: 0 4px 20px;
    border-top: 1px solid var(--border);
  }
  .page {
    padding: 8px 8px 2px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .hit {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 4px 8px;
    border-radius: 4px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--fg);
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    cursor: default;
  }
  .hit:hover {
    background: var(--chrome-2);
  }
  .hit.current {
    background: var(--active);
  }
  mark {
    background: rgb(255 200 0 / 0.55);
    color: inherit;
    border-radius: 2px;
  }
  .all {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-right: 6px;
  }
  .tab-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-top: 10px;
    padding: 8px 8px 2px;
    border-top: 1px solid var(--border);
    font-weight: 600;
    color: var(--fg-strong);
  }
  .tab-head span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tab-head small {
    margin-left: auto;
    flex: none;
    color: var(--muted);
    font-weight: 400;
  }
  .where {
    color: var(--muted);
    margin-right: 4px;
  }
  .word {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .with {
    padding-left: 10px;
  }
  .toggle {
    margin-right: 4px;
  }
  .bar .toggle.on {
    background: var(--active);
    color: var(--fg-strong);
  }
  .preview {
    display: flex;
    flex-direction: column;
    max-height: 50%;
    border-top: 1px solid var(--border);
  }
  .phead {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 8px 4px 12px;
  }
  .phead strong {
    flex: 1;
    color: var(--fg-strong);
    font-size: 12px;
  }
  .phead button {
    padding: 3px 9px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--fg);
    font-size: 12px;
  }
  .phead .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  .phead button:disabled {
    opacity: 0.5;
  }
  .plist {
    overflow-y: auto;
    padding: 0 4px 8px;
  }
  .change {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    padding: 4px 8px;
    font-size: 12px;
    line-height: 1.4;
  }
  .change s {
    color: var(--muted);
  }
  .err {
    color: var(--danger);
  }
  .more {
    margin: 10px 8px;
    color: var(--muted);
    font-size: 12px;
  }
</style>
