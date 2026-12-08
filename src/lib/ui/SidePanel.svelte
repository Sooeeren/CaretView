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
  // Right-hand panel with underlined tabs (design A2). It opens and closes with F4,
  // View > Side Panel or the status bar's panel button; the icon rail that used to do
  // this is gone, so the tools on the left are the only rail.
  import type { Snippet } from 'svelte';

  let {
    open = $bindable(true),
    tab = $bindable<PanelId>('pages'),
    hasDocument,
    content,
  }: { open?: boolean; tab?: PanelId; hasDocument: boolean; content: Snippet<[PanelId]> } = $props();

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


<style>
  .panel {
    width: 236px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border-left: 1px solid var(--border);
    min-width: 0;
  }
  .tabs {
    display: flex;
    justify-content: space-between;
    height: 44px;
    padding: 0 14px;
    flex: none;
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    position: relative;
    border: 0;
    background: none;
    padding: 0;
    color: var(--muted);
    font-size: 12.5px;
    cursor: default;
  }
  .tabs button:hover {
    color: var(--fg-strong);
  }
  .tabs button.active {
    color: var(--fg-strong);
    font-weight: 600;
  }
  .tabs button.active::after {
    content: '';
    position: absolute;
    left: 15%;
    right: 15%;
    bottom: 0;
    height: 3px;
    border-radius: 2px 2px 0 0;
    background: var(--accent);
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
</style>
