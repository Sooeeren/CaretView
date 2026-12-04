<script lang="ts" module>
  import type { IconName } from './Icon.svelte';
  import type { Milestone } from '$lib/features';
  export type PanelId = 'pages' | 'outline' | 'search' | 'comments' | 'layers';
  export const PANELS: { id: PanelId; label: string; icon: IconName; comingIn?: Milestone; railOnly?: boolean }[] = [
    { id: 'pages', label: 'Pages', icon: 'pages' },
    { id: 'outline', label: 'Outline', icon: 'outline' },
    { id: 'search', label: 'Search', icon: 'search' },
    { id: 'comments', label: 'Comments', icon: 'comments' },
    { id: 'layers', label: 'Layers', icon: 'layers', comingIn: 'M6', railOnly: true },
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
    content,
  }: { open?: boolean; tab?: PanelId; hasDocument: boolean; content: Snippet<[PanelId]> } = $props();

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
      {#each PANELS.filter((p) => !p.railOnly) as p (p.id)}
        <button role="tab" aria-selected={tab === p.id} class:active={tab === p.id} onclick={() => (tab = p.id)}>
          {p.label}
        </button>
      {/each}
    </div>
    <div class="body">
      {#if current.comingIn}
        <div class="soon">
          <strong>{current.label}</strong>
          <p>Show or hide annotations by type. Coming in {current.comingIn}.</p>
        </div>
      {:else if !hasDocument}
        <p class="empty">Open a PDF to see its {current.label.toLowerCase()}.</p>
      {:else}
        {@render content(tab)}
      {/if}
    </div>
  </aside>
{/if}

<div class="rail" role="toolbar" aria-orientation="vertical" aria-label="Panels">
  {#each PANELS as p (p.id)}
    <button
      class:active={open && tab === p.id}
      class:soon={!!p.comingIn}
      title={p.comingIn ? `${p.label}: coming in ${p.comingIn}` : p.label}
      aria-pressed={open && tab === p.id}
      onclick={() => railClick(p.id)}
    >
      <Icon name={p.icon} size={18} />
    </button>
  {/each}
</div>

<style>
  .panel {
    width: 256px;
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
  .soon {
    margin: 18px 16px;
    color: var(--muted);
    line-height: 1.5;
  }
  .soon strong {
    color: var(--fg-strong);
  }
  .soon p {
    margin: 4px 0 0;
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
  .rail button.soon {
    color: var(--muted);
    opacity: 0.55;
  }
</style>
