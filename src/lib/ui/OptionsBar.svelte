<script lang="ts">
  // Contextual bar at the top of the document for the active tool category, as in
  // Acrobat: its variants (with "Mxx" badges for ones still to come) and colours.
  import { CATEGORIES, categoryComingIn } from '$lib/features';
  import { SWATCHES, tools, rgbCss, hexToRgb, rgbToHex } from '$lib/tools.svelte';
  import Icon from './Icon.svelte';

  let { category }: { category: string } = $props();

  const cat = $derived(CATEGORIES.find((c) => c.id === category)!);
  const soon = $derived(categoryComingIn(cat));
  const current = $derived(tools.color());
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
</script>

{#if cat && cat.variants.length > 1}
  <div class="bar" role="toolbar" aria-label="{cat.label} options">
    <span class="title">{cat.label}</span>
    <div class="variants">
      {#each cat.variants as v (v.id)}
        <button
          class:active={tools.active === v.id}
          class:soon={!!v.comingIn}
          aria-pressed={tools.active === v.id}
          aria-disabled={!!v.comingIn}
          title={v.comingIn ? `${v.label}: coming in ${v.comingIn}` : v.key ? `${v.label} (${v.key})` : v.label}
          onclick={() => tools.select(v.id)}
        >
          <Icon name={v.icon} size={16} />
          <span>{v.label}</span>
          {#if v.comingIn}<em>{v.comingIn}</em>{/if}
        </button>
      {/each}
    </div>
    {#if cat.colors && !soon}
      <span class="sep"></span>
      <div class="swatches">
        {#each SWATCHES as s (s.name)}
          <button class="swatch" class:on={same(current, s.rgb)} title={s.name} aria-label={s.name} style:background={rgbCss(s.rgb)} onclick={() => tools.setColor(s.rgb)}></button>
        {/each}
        <label class="swatch custom" title="Custom colour">
          <input type="color" value={rgbToHex(current)} onchange={(e) => tools.setColor(hexToRgb(e.currentTarget.value))} />
        </label>
      </div>
    {/if}
    {#if soon}<span class="note">Coming in {soon}</span>{/if}
  </div>
{/if}

<style>
  .bar {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 24px);
    padding: 5px 8px 5px 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 11px;
    box-shadow: var(--shadow);
    user-select: none;
    white-space: nowrap;
    overflow-x: auto;
  }
  .title {
    font-weight: 600;
    color: var(--fg-strong);
    padding-right: 2px;
  }
  .variants {
    display: flex;
    gap: 2px;
  }
  .variants button {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--fg);
    font-size: 12px;
    cursor: default;
  }
  .variants button:hover:not(.soon) {
    background: var(--chrome-2);
  }
  .variants button.active {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .variants button.soon {
    color: var(--muted);
  }
  em {
    font-style: normal;
    font-size: 9.5px;
    font-weight: 700;
    padding: 0 4px;
    border-radius: 4px;
    background: var(--chrome-2);
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--border);
  }
  .swatches {
    display: flex;
    gap: 5px;
  }
  .swatch {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 0;
    padding: 0;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
    cursor: default;
  }
  .swatch.on {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .custom {
    position: relative;
    overflow: hidden;
    background: conic-gradient(#f55, #fd5, #5d5, #5bf, #a6f, #f5a, #f55);
  }
  .custom input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .note {
    color: var(--muted);
    font-size: 12px;
  }
</style>
