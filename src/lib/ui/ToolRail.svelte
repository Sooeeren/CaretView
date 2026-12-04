<script lang="ts">
  // Acrobat-style vertical tool rail: one button per tool category from features.ts.
  // Categories that haven't shipped stay visible, greyed out, with their milestone.
  import { CATEGORIES, categoryComingIn } from '$lib/features';
  import { tools } from '$lib/tools.svelte';
  import Icon from './Icon.svelte';

  let { handOverride = false }: { handOverride?: boolean } = $props();

  const groups = [['select', 'hand'], ['markup', 'draw', 'text'], ['image', 'sign', 'shapes', 'measure']];
  const byId = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const activeCategory = $derived(handOverride ? 'hand' : tools.category);

  function tip(id: string) {
    const c = byId[id];
    const soon = categoryComingIn(c);
    if (soon) return `${c.label}: coming in ${soon}`;
    const keys = c.variants.filter((v) => v.key && !v.comingIn).map((v) => v.key);
    return keys.length ? `${c.label} (${keys.join(', ')})` : c.id === 'hand' ? 'Hand (hold Space)' : c.label;
  }
</script>

<div class="rail" role="toolbar" aria-orientation="vertical" aria-label="Tools">
  {#each groups as group, g (g)}
    {#if g > 0}<div class="sep"></div>{/if}
    {#each group as id (id)}
      {@const soon = categoryComingIn(byId[id])}
      <button
        class:active={activeCategory === id}
        class:soon={!!soon}
        aria-pressed={activeCategory === id}
        aria-disabled={!!soon}
        title={tip(id)}
        onclick={() => !soon && tools.selectCategory(id)}
      >
        <Icon name={byId[id].icon} size={19} />
        {#if soon}<span class="badge">{soon}</span>{/if}
      </button>
    {/each}
  {/each}
</div>

<style>
  .rail {
    width: 46px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 8px 0;
    background: var(--chrome);
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }
  button {
    position: relative;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--fg);
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
  }
  button.active {
    background: var(--accent-soft);
    color: var(--accent);
  }
  button.soon {
    color: var(--muted);
  }
  button.soon :global(svg) {
    opacity: 0.5;
  }
  button.soon:hover {
    background: none;
  }
  .badge {
    position: absolute;
    right: -1px;
    bottom: 0;
    padding: 0 2px;
    border-radius: 3px;
    background: var(--chrome-2);
    color: var(--muted);
    font-size: 8.5px;
    font-weight: 700;
    line-height: 11px;
  }
  .sep {
    width: 22px;
    height: 1px;
    margin: 6px 0;
    background: var(--border);
  }
</style>
