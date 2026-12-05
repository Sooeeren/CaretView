<script lang="ts">
  // CaretFlow-style status bar: file path on the left, document facts on the right.
  import Icon from './Icon.svelte';
  import type { PageSize } from '$lib/pdf/protocol';

  let {
    path,
    pageSize,
    page,
    count,
    zoom,
    dark,
    ontheme,
  }: {
    path: string;
    pageSize: PageSize | null;
    page: number;
    count: number;
    zoom: number;
    dark: boolean;
    ontheme: () => void;
  } = $props();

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
    {#if pageSize}<span>{describe(pageSize)}</span>{/if}
    <span>Page {pageSize?.label && pageSize.label !== String(page + 1) ? `${pageSize.label} (${page + 1} of ${count})` : `${page + 1} of ${count}`}</span>
    <span>{Math.round(zoom * 100)}%</span>
  {/if}
  <button title={dark ? 'Switch to a light theme' : 'Switch to a dark theme'} onclick={ontheme}>
    <Icon name={dark ? 'sun' : 'moon'} size={14} />
  </button>
</footer>

<style>
  .status {
    flex: none;
    display: flex;
    align-items: center;
    gap: 14px;
    height: 26px;
    padding: 0 8px 0 12px;
    background: var(--chrome);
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
    max-width: 55%;
  }
  .spacer {
    flex: 1;
  }
  button {
    display: grid;
    place-items: center;
    border: 0;
    background: none;
    color: var(--muted);
    padding: 3px 5px;
    border-radius: 4px;
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
    color: var(--fg);
  }
</style>
