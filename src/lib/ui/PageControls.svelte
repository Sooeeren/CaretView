<script lang="ts">
  // Floating page and zoom controls in the bottom-right corner of the document,
  // as in Acrobat. Page number is editable; Enter jumps.
  import Icon from './Icon.svelte';
  import { findPage, hasLabels, pageLabel } from '$lib/pagelabels';
  import type { PageSize } from '$lib/pdf/protocol';

  let {
    page,
    pages,
    zoom,
    ongoto,
    onzoom,
    onfit,
  }: {
    page: number;
    /** For page labels; the box takes a label ("iv") or a page number. */
    pages: PageSize[];
    zoom: number;
    ongoto: (page: number) => void;
    onzoom: (factor: number) => void;
    onfit: () => void;
  } = $props();
  const count = $derived(pages.length);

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
</script>

<div class="controls">
  <button title="Previous page" onclick={() => ongoto(page - 1)} disabled={page <= 0}><Icon name="up" size={16} /></button>
  <form onsubmit={submit}>
    <input
      aria-label="Page number"
      bind:value={input}
      onfocus={(e) => ((editing = true), e.currentTarget.select())}
      onblur={() => (editing = false)}
    />
    <span title={hasLabels(pages) ? `Page ${page + 1} of ${count}` : undefined}>of {count}</span>
  </form>
  <button title="Next page" onclick={() => ongoto(page + 1)} disabled={page >= count - 1}><Icon name="down" size={16} /></button>
  <div class="sep"></div>
  <button title="Zoom in (Ctrl+=)" onclick={() => onzoom(1.2)}><Icon name="plus" size={16} /></button>
  <button class="pct" title="Fit width (Ctrl+0)" onclick={onfit}>{Math.round(zoom * 100)}%</button>
  <button title="Zoom out (Ctrl+−)" onclick={() => onzoom(1 / 1.2)}><Icon name="minus" size={16} /></button>
</div>

<style>
  .controls {
    position: absolute;
    right: 18px;
    bottom: 18px;
    z-index: 5;
    width: 58px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    user-select: none;
  }
  button {
    width: 100%;
    height: 28px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--fg);
    cursor: default;
  }
  button:hover:not(:disabled) {
    background: var(--chrome-2);
  }
  button:disabled {
    color: var(--muted);
    opacity: 0.5;
  }
  form {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 0;
  }
  input {
    width: 44px;
    text-align: center;
    padding: 3px 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--chrome);
    font-variant-numeric: tabular-nums;
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  span {
    font-size: 11px;
    color: var(--muted);
    margin-top: 2px;
    font-variant-numeric: tabular-nums;
  }
  .sep {
    width: 28px;
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
  .pct {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
</style>
