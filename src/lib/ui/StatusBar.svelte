<script lang="ts">
  // Status bar: the file on the left; page, zoom and view switches on the right. The
  // page and zoom controls used to float as a card over the bottom-right corner of the
  // document; docked here (as in Word or Preview) they no longer cover the page.
  import Icon from './Icon.svelte';
  import { findPage, hasLabels, pageLabel } from '$lib/pagelabels';
  import type { PageSize } from '$lib/pdf/protocol';

  let {
    path,
    pages,
    page,
    zoom,
    fitWidth = true,
    dark,
    panelOpen,
    ontheme,
    ongoto,
    onzoom,
    onfit,
    ontogglepanel,
  }: {
    path: string;
    /** For page labels; the page box takes a label ("iv") or a page number. */
    pages: PageSize[];
    page: number;
    zoom: number;
    /** False once the user has zoomed by hand: the button then shows the percentage. */
    fitWidth?: boolean;
    dark: boolean;
    panelOpen: boolean;
    ontheme: () => void;
    ongoto: (page: number) => void;
    onzoom: (factor: number) => void;
    onfit: () => void;
    ontogglepanel: () => void;
  } = $props();

  const count = $derived(pages.length);
  const pageSize = $derived(pages[page] ?? null);

  let input = $state('1');
  let editing = $state(false);
  $effect(() => {
    if (!editing) input = pageLabel(pages, page);
  });
  function submit(e: Event) {
    e.preventDefault();
    const p = findPage(pages, input);
    if (p !== null) ongoto(p);
    (document.activeElement as HTMLElement | null)?.blur();
  }

  // The slider is logarithmic over the viewer's zoom range (10%–800%), so 100% sits
  // near the middle and each step feels the same size.
  const MIN = 0.1;
  const MAX = 8;
  const STEPS = 1000;
  const toSlider = (z: number) => Math.round((Math.log(z / MIN) / Math.log(MAX / MIN)) * STEPS);
  const fromSlider = (v: number) => MIN * Math.pow(MAX / MIN, v / STEPS);

  // Name common paper sizes; fall back to inches or millimetres.
  function describe(s: PageSize) {
    const near = (a: number, b: number) => Math.abs(a - b) < 3;
    const w = Math.min(s.width, s.height);
    const h = Math.max(s.width, s.height);
    const named: [string, number, number][] = [
      ['Letter', 612, 792],
      ['Legal', 612, 1008],
      ['A4', 595, 842],
      ['A5', 420, 595],
      ['A3', 842, 1191],
    ];
    const name = named.find(([, a, b]) => near(w, a) && near(h, b))?.[0];
    const metric = name?.startsWith('A');
    const size = metric
      ? `${Math.round((s.width / 72) * 25.4)} × ${Math.round((s.height / 72) * 25.4)} mm`
      : `${+(s.width / 72).toFixed(2)} × ${+(s.height / 72).toFixed(2)} in`;
    return name ? `${name} · ${size}` : size;
  }
</script>

<footer class="status">
  <span class="path" title={path}>{path}</span>
  <span class="spacer"></span>
  {#if count}
    {#if pageSize}<span class="size">{describe(pageSize)}</span><span class="sep"></span>{/if}
    <form class="page" onsubmit={submit}>
      <span>Page</span>
      <input
        aria-label="Page number"
        bind:value={input}
        onfocus={(e) => ((editing = true), e.currentTarget.select())}
        onblur={() => (editing = false)}
      />
      <span title={hasLabels(pages) ? `Page ${page + 1} of ${count}` : undefined}>of {count}</span>
    </form>
    <span class="sep"></span>
    <button class="text" title="Fit width (Ctrl+0)" onclick={onfit}>{fitWidth ? 'Fit width' : `${Math.round(zoom * 100)}%`}</button>
    <div class="zoom">
      <button title="Zoom out (Ctrl+−)" aria-label="Zoom out" onclick={() => onzoom(1 / 1.2)}><Icon name="minus" size={13} /></button>
      <input
        type="range"
        aria-label="Zoom"
        min="0"
        max={STEPS}
        value={toSlider(zoom)}
        oninput={(e) => onzoom(fromSlider(+e.currentTarget.value) / zoom)}
      />
      <button title="Zoom in (Ctrl+=)" aria-label="Zoom in" onclick={() => onzoom(1.2)}><Icon name="plus" size={13} /></button>
      <span class="pct">{Math.round(zoom * 100)}%</span>
    </div>
    <span class="sep"></span>
  {/if}
  <button title={panelOpen ? 'Hide the side panel (F4)' : 'Show the side panel (F4)'} aria-pressed={panelOpen} onclick={ontogglepanel}>
    <Icon name="panel" size={15} />
  </button>
  <button title={dark ? 'Switch to a light theme' : 'Switch to a dark theme'} onclick={ontheme}>
    <Icon name={dark ? 'sun' : 'moon'} size={14} />
  </button>
</footer>

<style>
  .status {
    flex: none;
    display: flex;
    align-items: center;
    gap: 12px;
    height: 32px;
    padding: 0 8px 0 14px;
    background: var(--panel);
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    user-select: none;
    font-variant-numeric: tabular-nums;
  }
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .spacer {
    flex: 1;
  }
  .sep {
    width: 1px;
    height: 16px;
    flex: none;
    background: var(--border);
  }
  .size {
    white-space: nowrap;
  }
  button {
    display: grid;
    place-items: center;
    flex: none;
    height: 24px;
    min-width: 24px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    padding: 0 5px;
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  button[aria-pressed='true'] {
    color: var(--fg-strong);
  }
  .text {
    padding: 0 8px;
    font: inherit;
  }
  .page {
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .page input {
    width: 40px;
    height: 22px;
    text-align: center;
    padding: 0 2px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg-strong);
    font-variant-numeric: tabular-nums;
  }
  .page input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .zoom {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .zoom input {
    width: 110px;
    margin: 0 2px;
    accent-color: var(--accent);
  }
  .pct {
    width: 40px;
    text-align: right;
    color: var(--fg-strong);
  }
  /* A narrow window drops the paper size first, then the slider. */
  @media (max-width: 1000px) {
    .size,
    .size + .sep {
      display: none;
    }
  }
  @media (max-width: 820px) {
    .zoom input {
      display: none;
    }
  }
</style>
