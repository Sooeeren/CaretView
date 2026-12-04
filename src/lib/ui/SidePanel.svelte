<script lang="ts" module>
  import type { IconName } from './Icon.svelte';
  export type PanelId = 'pages' | 'outline' | 'search' | 'comments';
  export const PANELS: { id: PanelId; label: string; icon: IconName; empty?: string }[] = [
    { id: 'pages', label: 'Pages', icon: 'pages' },
    { id: 'outline', label: 'Outline', icon: 'outline', empty: 'Bookmarks arrive in M1.' },
    { id: 'search', label: 'Search', icon: 'search', empty: 'Full-text search arrives in M1.' },
    { id: 'comments', label: 'Comments', icon: 'comments', empty: 'Highlights and notes will be listed here from M2.' },
  ];
</script>

<script lang="ts">
  // Right-hand panels: CaretFlow's uppercase pill tabs inside, plus an Acrobat-style
  // icon rail on the far right that opens and closes them.
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    open = $bindable(true),
    tab = $bindable<PanelId>('pages'),
    hasDocument,
    pagesPanel,
  }: { open?: boolean; tab?: PanelId; hasDocument: boolean; pagesPanel: Snippet } = $props();

  function railClick(id: PanelId) {
    if (open && tab === id) open = false;
    else {
      tab = id;
      open = true;
    }
  }

  const current = $derived(PANELS.find((p) => p.id === tab)!);
</script>

{#if open}
  <aside class="panel">
    <div class="tabs" role="tablist">
      {#each PANELS as p (p.id)}
        <button role="tab" aria-selected={tab === p.id} class:active={tab === p.id} onclick={() => (tab = p.id)}>
          {p.label}
        </button>
      {/each}
    </div>
    <div class="body">
      {#if !hasDocument}
        <p class="empty">Open a PDF to see its {current.label.toLowerCase()}.</p>
      {:else if tab === 'pages'}
        {@render pagesPanel()}
      {:else}
        <p class="empty">{current.empty}</p>
      {/if}
    </div>
  </aside>
{/if}

<div class="rail" role="toolbar" aria-orientation="vertical" aria-label="Panels">
  {#each PANELS as p (p.id)}
    <button class:active={open && tab === p.id} title={p.label} aria-pressed={open && tab === p.id} onclick={() => railClick(p.id)}>
      <Icon name={p.icon} size={18} />
    </button>
  {/each}
</div>

<style>
  .panel {
    width: 236px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--chrome);
    border-left: 1px solid var(--border);
    min-width: 0;
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 6px 6px 0;
    flex: none;
  }
  .tabs button {
    flex: 1;
    border: 0;
    background: none;
    padding: 6px 0;
    border-radius: 6px;
    color: var(--muted);
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    cursor: default;
  }
  .tabs button:hover {
    background: var(--chrome-2);
  }
  .tabs button.active {
    color: var(--fg-strong);
    background: var(--chrome-2);
  }
  .body {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .empty {
    margin: 18px 16px;
    color: var(--muted);
    line-height: 1.5;
  }
  .rail {
    width: 40px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 8px 0;
    background: var(--chrome);
    border-left: 1px solid var(--border);
  }
  .rail button {
    width: 30px;
    height: 30px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--fg);
    cursor: default;
  }
  .rail button:hover {
    background: var(--chrome-2);
  }
  .rail button.active {
    background: var(--accent-soft);
    color: var(--accent);
  }
</style>
