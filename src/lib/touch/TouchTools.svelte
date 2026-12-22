<script lang="ts">
  // The tools at the bottom of a phone (layout A, docs/superpowers/specs/2026-12-22-android-design.md):
  // a bar with the kinds of tools, and above it a strip with what the current one offers.
  // While text is selected the strip holds what can be done with that text instead; tablets
  // show only this strip (`bar` off), since their tools are at the side.
  import { CATEGORIES } from '../features';
  import type { DocState } from '../doc.svelte';
  import { rgbCss, swatchesFor, tools } from '../tools.svelte';
  import type { MarkupSubtype } from '../pdf/protocol';
  import Icon, { type IconName } from '../ui/Icon.svelte';

  let {
    doc,
    bar,
    onoptions,
    onmore,
    oncopy,
    onmark,
  }: {
    doc: DocState;
    bar: boolean;
    onoptions: () => void;
    onmore: () => void;
    oncopy: (withSource: boolean) => void;
    onmark: (subtype: MarkupSubtype, note?: boolean) => void;
  } = $props();

  const MAIN: { id: string; label: string; icon: IconName }[] = [
    { id: 'select', label: 'Read', icon: 'read' },
    { id: 'markup', label: 'Mark', icon: 'highlight' },
    { id: 'draw', label: 'Draw', icon: 'pen' },
    { id: 'text', label: 'Text', icon: 'text' },
    { id: 'sign', label: 'Sign', icon: 'signature' },
  ];

  const reading = $derived(tools.category === 'select' || tools.category === 'hand');
  const cat = $derived(CATEGORIES.find((c) => c.id === tools.category)!);
  const variants = $derived(cat.variants.filter((v) => !v.comingIn));
  const same = (a: number[], b: number[]) => a.every((x, i) => x === b[i]);
  // These have no colour of their own (the tool panel says the same).
  const coloured = $derived(!!cat.colors && !['eraser', 'lasso'].includes(tools.active));
  const selecting = $derived(reading && !!doc.selection && !doc.selecting);
</script>

<div class="tools">
  {#if selecting}
    <div class="strip" role="toolbar" aria-label="Selected text">
      <button class="wide" onclick={() => oncopy(false)}><Icon name="copy" size={19} /> Copy</button>
      <button aria-label="Highlight" onclick={() => onmark('highlight')}>
        <Icon name="highlight" size={20} /><i class="under" style:background={rgbCss(tools.color('highlight'))}></i>
      </button>
      <button aria-label="Underline" onclick={() => onmark('underline')}><Icon name="underline" size={20} /></button>
      <button aria-label="Strikeout" onclick={() => onmark('strikeout')}><Icon name="strike" size={20} /></button>
      <button aria-label="Squiggly underline" onclick={() => onmark('squiggly')}><Icon name="squiggly" size={20} /></button>
      <button aria-label="Highlight and add a note" onclick={() => onmark('highlight', true)}><Icon name="note" size={20} /></button>
      <button aria-label="Copy with source" onclick={() => oncopy(true)}><Icon name="quote" size={20} /></button>
    </div>
  {:else if bar && !reading}
    <div class="strip" role="toolbar" aria-label={cat.label}>
      <div class="scroll">
        {#each variants as v (v.id)}
          <button aria-label={v.label} aria-pressed={tools.active === v.id} class:on={tools.active === v.id} onclick={() => tools.select(v.id)}>
            <Icon name={v.icon} size={20} />
          </button>
        {/each}
        {#if coloured}
          <span class="sep"></span>
          {#each swatchesFor(tools.active) as s (s.name)}
            <button class="colour" aria-label={s.name} aria-pressed={same(tools.color(), s.rgb)} onclick={() => tools.setColor(s.rgb)}>
              <i class:on={same(tools.color(), s.rgb)} style:background={rgbCss(s.rgb)}></i>
            </button>
          {/each}
        {/if}
      </div>
      <button class="options" aria-label="{cat.label} options" onclick={onoptions}><Icon name="sliders" size={20} /></button>
    </div>
  {/if}
  {#if bar}
    <nav aria-label="Tools">
      {#each MAIN as m (m.id)}
        {@const on = m.id === 'select' ? reading : tools.category === m.id}
        <button class:on aria-pressed={on} onclick={() => (on ? !reading && onoptions() : tools.selectCategory(m.id))}>
          <Icon name={m.icon} size={22} /><span>{m.label}</span>
        </button>
      {/each}
      <button class:on={!reading && !MAIN.some((m) => m.id === tools.category)} onclick={onmore}><Icon name="more" size={22} stroke={2.6} /><span>More</span></button>
    </nav>
  {/if}
</div>

<style>
  .tools {
    flex: none;
    background: var(--chrome);
    user-select: none;
  }
  button {
    position: relative;
    border: 0;
    background: none;
    color: var(--fg);
  }
  .strip {
    display: flex;
    align-items: center;
    height: 50px;
    padding: 0 4px;
    border-top: 1px solid var(--border);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .strip::-webkit-scrollbar,
  .scroll::-webkit-scrollbar {
    display: none;
  }
  .scroll {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    overflow-x: auto;
  }
  .strip button {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 42px;
    border-radius: 8px;
  }
  .strip button.on {
    background: var(--active);
    color: var(--fg-strong);
  }
  .strip .wide {
    display: flex;
    align-items: center;
    gap: 7px;
    width: auto;
    padding: 0 12px;
    font-size: 14px;
    font-weight: 500;
  }
  .strip .colour {
    width: 38px;
  }
  .colour i {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.18);
  }
  .colour i.on {
    outline: 2px solid var(--fg-strong);
    outline-offset: 2px;
  }
  .options {
    border-left: 1px solid var(--border);
  }
  .under {
    position: absolute;
    left: 11px;
    right: 11px;
    bottom: 5px;
    height: 3px;
    border-radius: 2px;
  }
  .sep {
    flex: none;
    width: 1px;
    height: 24px;
    margin: 0 6px;
    background: var(--border-strong);
  }
  nav {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    height: 58px;
    border-top: 1px solid var(--border);
  }
  nav button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    color: var(--muted);
    font-size: 11.5px;
  }
  nav button.on {
    color: var(--fg-strong);
    font-weight: 600;
  }
  nav button.on::before {
    content: '';
    position: absolute;
    top: -1px;
    width: 34px;
    height: 3px;
    border-radius: 0 0 3px 3px;
    background: var(--accent);
  }
</style>
