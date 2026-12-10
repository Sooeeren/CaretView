<script lang="ts">
  // Every annotation in the document, by page, with filters by type and colour.
  // Click one to jump to it and open it.
  import type { DocState } from '$lib/doc.svelte';
  import type { AnnotInfo } from '$lib/pdf/protocol';
  import { rgbCss } from '$lib/tools.svelte';

  let { doc, onreveal, onexport }: { doc: DocState; onreveal: (a: AnnotInfo) => void; onexport: () => void } = $props();

  $effect(() => {
    doc.loadAllAnnots();
  });

  const LABELS: Record<string, string> = {
    highlight: 'Highlight',
    underline: 'Underline',
    strikeout: 'Strikeout',
    squiggly: 'Squiggly',
    text: 'Note',
    freetext: 'Text box',
    ink: 'Drawing',
    square: 'Rectangle',
    circle: 'Ellipse',
    line: 'Line',
    polygon: 'Polygon',
    polyline: 'Polyline',
    stamp: 'Picture',
    other: 'Other',
  };

  let typeFilter = $state<string | null>(null);
  let colorFilter = $state<string | null>(null);

  const all = $derived(doc.allAnnots ?? []);
  const colorKey = (a: AnnotInfo) => (a.color ? a.color.join(',') : '');
  const types = $derived([...new Set(all.map((a) => a.subtype))]);
  const colors = $derived([...new Map(all.filter((a) => a.color).map((a) => [colorKey(a), a.color!])).entries()]);
  const shown = $derived(all.filter((a) => (!typeFilter || a.subtype === typeFilter) && (!colorFilter || colorKey(a) === colorFilter)));

  // Make sure quoted text is available for the annotations listed.
  $effect(() => {
    for (const p of new Set(shown.slice(0, 200).map((a) => a.page))) doc.ensurePage(p);
  });

  const isSelected = (a: AnnotInfo) => doc.selectedAnnot?.page === a.page && doc.selectedAnnot.id === a.id;
</script>

<div class="comments">
  {#if doc.allAnnotsLoading && !doc.allAnnots}
    <p class="empty">Collecting annotations…</p>
  {:else if !all.length}
    <p class="empty">No highlights or notes yet. Select text and pick a mark, or use the marking tools (H, U, K).</p>
  {:else}
    <div class="filters">
      <button class:on={!typeFilter && !colorFilter} aria-pressed={!typeFilter && !colorFilter} onclick={() => ((typeFilter = null), (colorFilter = null))}>All {all.length}</button>
      {#each types as t (t)}
        <button class:on={typeFilter === t} aria-pressed={typeFilter === t} onclick={() => (typeFilter = typeFilter === t ? null : t)}>{LABELS[t]}</button>
      {/each}
      {#each colors as [key, rgb] (key)}
        <button class="chip" class:on={colorFilter === key} aria-pressed={colorFilter === key} title="Filter by colour" aria-label="Filter by colour" onclick={() => (colorFilter = colorFilter === key ? null : key)}>
          <i style:background={rgbCss(rgb)}></i>
        </button>
      {/each}
    </div>
    <div class="list">
      {#each shown as a (a.page + ':' + a.id)}
        {@const quote = doc.markedText(a)}
        <button class="item" class:selected={isSelected(a)} onclick={() => onreveal(a)}>
          <span class="head">
            <i class="dot" style:background={rgbCss(a.color)}></i>
            <span class="type">{a.spec?.multiply ? 'Highlighter' : LABELS[a.subtype]}</span>
            <span class="pg">p. {a.page + 1}</span>
          </span>
          {#if quote}<span class="quote">“{quote}”</span>{/if}
          {#if a.contents}<span class="note">{a.contents}</span>{/if}
          {#if a.author}<span class="by">{a.author}</span>{/if}
        </button>
      {/each}
    </div>
    <div class="foot">
      <button onclick={onexport}>Export to Markdown…</button>
    </div>
  {/if}
</div>

<style>
  .comments {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
  }
  .empty {
    margin: 18px 14px;
    color: var(--muted);
    line-height: 1.5;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 8px 8px 6px;
    border-bottom: 1px solid var(--border);
  }
  .filters button {
    border: 1px solid var(--border);
    background: none;
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 11.5px;
    color: var(--muted);
    cursor: default;
  }
  .filters button.on {
    background: var(--active);
    border-color: var(--border-strong);
    color: var(--fg-strong);
  }
  .filters .chip {
    padding: 2px 5px;
  }
  .chip i {
    display: block;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  .list {
    flex: 1;
    overflow-y: auto;
    padding: 4px 4px 12px;
  }
  .item {
    display: flex;
    flex-direction: column;
    gap: 3px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 7px 8px;
    border-radius: 4px;
    cursor: default;
  }
  .item:hover {
    background: var(--chrome-2);
  }
  .item.selected {
    background: var(--active);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 2px;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  .type {
    flex: 1;
    font-weight: 600;
    color: var(--fg-strong);
  }
  .pg,
  .by {
    color: var(--muted);
    font-size: 11px;
  }
  .quote {
    font-size: 12px;
    color: var(--fg);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .note {
    font-size: 12px;
    padding-left: 8px;
    border-left: 2px solid var(--border);
    white-space: pre-wrap;
    color: var(--fg-strong);
  }
  .foot {
    padding: 6px 8px;
    border-top: 1px solid var(--border);
  }
  .foot button {
    width: 100%;
    border: 1px solid var(--border);
    background: none;
    border-radius: 4px;
    padding: 4px 8px;
    color: var(--fg);
    font-size: 12px;
    cursor: default;
  }
  .foot button:hover {
    background: var(--chrome-2);
  }
</style>
