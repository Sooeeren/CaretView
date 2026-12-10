<script lang="ts">
  // The tool rail: one button per tool category from features.ts. The active one takes
  // the tool panel's colour and loses its right-hand corners while the panel is open, so
  // rail and panel read as one piece. Clicking the active tool reopens a hidden panel; it
  // never closes it, since a habitual click would resize the page and re-zoom it.
  import { CATEGORIES, categoryComingIn } from '$lib/features';
  import { tools } from '$lib/tools.svelte';
  import Icon from './Icon.svelte';

  let { handOverride = false, joined = true, ontogglepanel }: { handOverride?: boolean; joined?: boolean; ontogglepanel: () => void } = $props();

  // Categories with nothing shipped yet are left out; they appear once a tool ships.
  // Edit Text comes last, apart: it changes the page itself, where the rest add marks on top.
  const groups = [['select', 'hand'], ['markup', 'draw', 'text'], ['image', 'sign', 'shapes', 'measure'], ['content']].map((g) =>
    g.filter((id) => !categoryComingIn(CATEGORIES.find((c) => c.id === id)!)),
  );
  const byId = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const activeCategory = $derived(handOverride ? 'hand' : tools.category);

  // A category with one tool is named after the tool ("Edit Text", not "Content").
  function name(id: string) {
    const c = byId[id];
    return c.variants.length === 1 && c.id !== 'hand' ? c.variants[0].label : c.label;
  }
  const keysOf = (id: string) => byId[id].variants.filter((v) => v.key && !v.comingIn).map((v) => v.key!);

  function tip(id: string) {
    const keys = keysOf(id);
    return keys.length ? `${name(id)} (${keys.join(', ')})` : id === 'hand' ? 'Hand (hold Space)' : name(id);
  }
</script>

<div class="rail" class:joined role="toolbar" aria-orientation="vertical" aria-label="Tools">
  {#each groups as group, g (g)}
    {#if g > 0}<div class="sep"></div>{/if}
    {#each group as id (id)}
      <button
        class:active={activeCategory === id}
        aria-pressed={activeCategory === id}
        title={tip(id)}
        aria-label={name(id)}
        aria-keyshortcuts={keysOf(id).join(' ') || undefined}
        onclick={() => {
          if (id === activeCategory && !handOverride) {
            if (!joined) ontogglepanel();
          }
          else tools.selectCategory(id);
        }}
      >
        <Icon name={byId[id].icon} size={19} />
      </button>
    {/each}
  {/each}
</div>

<style>
  .rail {
    width: 52px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    padding: 6px 0;
    background: var(--chrome);
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }
  .rail.joined {
    border-right: 0;
  }
  button {
    position: relative;
    width: 40px;
    height: 38px;
    margin-right: 6px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  button.active {
    background: var(--panel);
    color: var(--fg-strong);
  }
  .joined button.active {
    width: 46px;
    margin-right: 0;
    border-radius: 4px 0 0 4px;
  }
  .sep {
    width: 24px;
    height: 1px;
    margin: 6px 14px 6px 0;
    background: var(--border-strong);
  }
</style>
