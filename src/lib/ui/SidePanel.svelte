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
  // View > Side Panel, the status bar's panel button or its own › button, mirroring
  // the tool panel's ‹ on the left so each panel can be put away where it sits.
  import { onMount, type Snippet } from 'svelte';
  import { touchUi } from '$lib/platform';
  import Icon from './Icon.svelte';

  let {
    open = $bindable(true),
    tab = $bindable<PanelId>('pages'),
    hasDocument,
    full = false,
    content,
  }: { open?: boolean; tab?: PanelId; hasDocument: boolean; /** Over the whole document area (phones). */ full?: boolean; content: Snippet<[PanelId]> } = $props();

  // A fixed 260px panel leaves almost no page in a narrow window, so it folds away when
  // the window becomes narrow (and starts folded in one). The user can still open it.
  onMount(() => {
    if (touchUi) return; // the app decides there: see `full`
    const mq = window.matchMedia('(max-width: 700px)');
    const fold = () => mq.matches && (open = false);
    fold();
    mq.addEventListener('change', fold);
    return () => mq.removeEventListener('change', fold);
  });

  const current = $derived(PANELS.find((p) => p.id === tab)!);
</script>

{#if open}
  <aside class="panel" class:full>
    <header>
      <div class="tabs" role="group" aria-label="Side panel">
        {#each PANELS.filter((p) => !p.railOnly) as p (p.id)}
          <button aria-pressed={tab === p.id} class:active={tab === p.id} onclick={() => (tab = p.id)}>
            {p.label}
          </button>
        {/each}
      </div>
      <button class="hide" title="Hide side panel (F4)" aria-label="Hide side panel" onclick={() => (open = false)}>
        <Icon name={full ? 'close' : 'right'} size={full ? 18 : 14} />
      </button>
    </header>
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
    /* 24px more than before the hide button, so the tabs keep their spacing. */
    width: 260px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border-left: 1px solid var(--border);
    min-width: 0;
  }
  .panel.full {
    position: absolute;
    inset: 0;
    z-index: 8;
    width: auto;
    border: 0;
  }
  header {
    display: flex;
    align-items: stretch;
    gap: 6px;
    height: 44px;
    padding: 0 6px 0 14px;
    flex: none;
    border-bottom: 1px solid var(--border);
  }
  .tabs {
    display: flex;
    flex: 1;
    justify-content: space-between;
    min-width: 0;
  }
  .hide {
    align-self: center;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    cursor: default;
  }
  .hide:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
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
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--fg-strong);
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
