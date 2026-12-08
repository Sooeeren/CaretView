<script lang="ts">
  // Bookmarks tree. Loads once per document; click a bookmark to jump to it.
  import type { OutlineItem } from '$lib/pdf/protocol';
  import type { PdfEngine } from '$lib/pdf/engine';
  import type { PageSize } from '$lib/pdf/protocol';
  import Icon from './Icon.svelte';

  import { pageLabel } from '$lib/pagelabels';

  let {
    engine,
    pages,
    current,
    ongo,
    marks = [],
    onunmark,
  }: {
    engine: PdfEngine;
    pages: PageSize[];
    current: number;
    ongo: (page: number, y?: number) => void;
    /** Pages you bookmarked with Ctrl+D. */
    marks?: number[];
    onunmark?: (page: number) => void;
  } = $props();

  let items = $state.raw<OutlineItem[] | null>(null);
  let error = $state('');
  let open = $state(new Set<OutlineItem>());

  $effect(() => {
    void pages; // reload for a new document
    items = null;
    error = '';
    engine.outline().then(
      (list) => {
        items = list;
        // Expand the top level when it's short.
        open = new Set(list.length <= 12 ? list : []);
      },
      (e) => (error = String(e?.message ?? e)),
    );
  });

  function toggle(item: OutlineItem) {
    const next = new Set(open);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    open = next;
  }

  /** The deepest bookmark at or before the current page, to mark where you are. */
  const active = $derived.by(() => {
    let best: OutlineItem | null = null;
    const walk = (list: OutlineItem[]) => {
      for (const it of list) {
        if (it.page >= 0 && it.page <= current && (!best || it.page >= best.page)) best = it;
        if (open.has(it)) walk(it.children);
      }
    };
    if (items) walk(items);
    return best;
  });
</script>

<div class="outline">
  {#if marks.length}
    <h3>Your bookmarks</h3>
    {#each marks as p (p)}
      <div class="row mark" class:active={p === current}>
        <span class="twisty"><i class="ribbon"></i></span>
        <button class="title" onclick={() => ongo(p)}>Page {pageLabel(pages, p)}</button>
        <button class="unmark" title="Remove bookmark" aria-label="Remove bookmark on page {pageLabel(pages, p)}" onclick={() => onunmark?.(p)}>
          <Icon name="close" size={12} />
        </button>
      </div>
    {/each}
    <h3>In this document</h3>
  {/if}
  {#if error}
    <p class="empty">{error}</p>
  {:else if !items}
    <p class="empty">Loading bookmarks…</p>
  {:else if !items.length}
    <p class="empty">This PDF has no bookmarks.</p>
  {:else}
    {#snippet tree(list: OutlineItem[], depth: number)}
      {#each list as item, i (i)}
        <div class="row" class:active={active === item} style:padding-left="{6 + depth * 14}px">
          {#if item.children.length}
            <button class="twisty" class:open={open.has(item)} aria-label={open.has(item) ? 'Collapse' : 'Expand'} onclick={() => toggle(item)}>
              <Icon name="chevron" size={12} stroke={2} />
            </button>
          {:else}
            <span class="twisty"></span>
          {/if}
          <button class="title" disabled={item.page < 0} title={item.title} onclick={() => ongo(item.page, item.y)}>
            {item.title}
          </button>
          {#if item.page >= 0}<span class="pg">{item.page + 1}</span>{/if}
        </div>
        {#if item.children.length && open.has(item)}
          {@render tree(item.children, depth + 1)}
        {/if}
      {/each}
    {/snippet}
    {@render tree(items, 0)}
  {/if}
</div>

<style>
  .outline {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    padding: 6px 4px 20px;
  }
  .empty {
    margin: 18px 12px;
    color: var(--muted);
  }
  h3 {
    margin: 10px 10px 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--muted);
  }
  .ribbon {
    display: block;
    width: 8px;
    height: 12px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
  }
  .unmark {
    border: 0;
    background: none;
    color: var(--muted);
    padding: 2px 4px;
    border-radius: 4px;
    visibility: hidden;
  }
  .row:hover .unmark,
  .unmark:focus-visible {
    visibility: visible;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: 4px;
  }
  .row:hover {
    background: var(--chrome-2);
  }
  .row.active .title {
    color: var(--fg-strong);
    font-weight: 600;
  }
  .twisty {
    flex: none;
    display: grid;
    place-items: center;
    width: 18px;
    height: 22px;
    border: 0;
    background: none;
    color: var(--muted);
    padding: 0;
  }
  .twisty :global(svg) {
    transition: transform 0.12s;
  }
  .twisty.open :global(svg) {
    transform: rotate(90deg);
  }
  .title {
    flex: 1;
    min-width: 0;
    text-align: left;
    border: 0;
    background: none;
    padding: 4px 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: default;
  }
  .title:disabled {
    color: var(--muted);
  }
  .pg {
    flex: none;
    padding-right: 6px;
    color: var(--muted);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }
</style>
