<script lang="ts">
  // Contextual bar at the top of the document for the active tool category, as in
  // Acrobat: its variants (with "Mxx" badges for ones still to come), colours, and the
  // settings of the active tool (width, font, fill, eraser mode, signature, stamp…).
  import { CATEGORIES, categoryComingIn } from '$lib/features';
  import { tools, swatchesFor, rgbCss, hexToRgb, rgbToHex } from '$lib/tools.svelte';
  import { signatures } from '$lib/edit/library.svelte';
  import { STAMPS } from '$lib/edit/images';
  import type { FontFamily } from '$lib/pdf/protocol';
  import Icon from './Icon.svelte';

  let { category, onnewsignature }: { category: string; onnewsignature: () => void } = $props();

  const cat = $derived(CATEGORIES.find((c) => c.id === category)!);
  const soon = $derived(categoryComingIn(cat));
  const v = $derived(tools.active);
  const current = $derived(tools.color());
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

  const NO_COLOUR = new Set(['eraser', 'lasso', 'image', 'snapshot', 'signature', 'stamp', 'datestamp', 'select', 'hand']);
  const showColours = $derived(!soon && !NO_COLOUR.has(v) && (cat?.colors ?? false));
  const WIDTH: Record<string, [number, number, number]> = {
    pen: [0.5, 12, 0.5],
    highlighter: [4, 30, 1],
    eraser: [2, 30, 1],
    rect: [0.5, 12, 0.5],
    ellipse: [0.5, 12, 0.5],
    cloud: [0.5, 12, 0.5],
    line: [0.5, 12, 0.5],
    arrow: [0.5, 12, 0.5],
    polygon: [0.5, 12, 0.5],
  };
  const SHAPES = new Set(['rect', 'ellipse', 'cloud', 'polygon']);
  const TEXT = new Set(['textbox', 'typewriter', 'callout']);
  const HINTS: Record<string, string> = {
    lasso: 'Circle drawings, shapes or pictures to select them',
    image: 'Click to place, or drag a box · Ctrl+V pastes · drop image files on a page',
    snapshot: 'Drag over an area to copy it as a picture',
    polygon: 'Click each corner · double-click, Enter or the first point to finish',
    datestamp: "Click to stamp today's date",
    note: 'Click to add a sticky note',
    callout: 'Press at what to point at, drag to where the text goes',
  };
  const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];
  const font = $derived(tools.opt('font'));
  const setFont = (patch: Partial<typeof font>) => tools.setOpt('font', { ...font, ...patch });
</script>

{#if cat && (cat.variants.length > 1 || cat.id === 'sign')}
  <div class="bar" role="toolbar" aria-label="{cat.label} options">
    <span class="title">{cat.label}</span>
    <div class="variants">
      {#each cat.variants as x (x.id)}
        <button
          class:active={v === x.id}
          class:soon={!!x.comingIn}
          aria-pressed={v === x.id}
          aria-disabled={!!x.comingIn}
          title={x.comingIn ? `${x.label}: coming in ${x.comingIn}` : x.key ? `${x.label} (${x.key})` : x.label}
          onclick={() => tools.select(x.id)}
        >
          <Icon name={x.icon} size={16} />
          <span>{x.label}</span>
          {#if x.comingIn}<em>{x.comingIn}</em>{/if}
        </button>
      {/each}
    </div>

    {#if v === 'pen'}
      <span class="sep"></span>
      <div class="presets" title="Pen presets: click to use, right-click to save the current pen">
        {#each tools.presets as p, i (i)}
          <button
            class="preset"
            class:on={same(p.color, current) && p.width === tools.opt('width')}
            aria-label="Pen preset {i + 1}"
            onclick={() => tools.applyPreset(i)}
            oncontextmenu={(e) => (e.preventDefault(), tools.savePreset(i))}
          >
            <i style:background={rgbCss(p.color)} style:height="{Math.min(10, 2 + p.width)}px"></i>
          </button>
        {/each}
      </div>
    {/if}

    {#if showColours}
      <span class="sep"></span>
      <div class="swatches">
        {#each swatchesFor(v) as s (s.name)}
          <button class="swatch" class:on={same(current, s.rgb)} title={s.name} aria-label={s.name} style:background={rgbCss(s.rgb)} onclick={() => tools.setColor(s.rgb)}></button>
        {/each}
        <label class="swatch custom" title="Custom colour">
          <input type="color" value={rgbToHex(current)} onchange={(e) => tools.setColor(hexToRgb(e.currentTarget.value))} />
        </label>
      </div>
    {/if}

    {#if WIDTH[v]}
      <span class="sep"></span>
      <label class="width" title={v === 'eraser' ? 'Eraser size' : 'Line width'}>
        <span>{v === 'eraser' ? 'Size' : 'Width'}</span>
        <input type="range" min={WIDTH[v][0]} max={WIDTH[v][1]} step={WIDTH[v][2]} value={tools.opt('width')} oninput={(e) => tools.setOpt('width', +e.currentTarget.value)} />
        <output>{tools.opt('width')}</output>
      </label>
    {/if}

    {#if v === 'eraser'}
      <div class="seg" role="radiogroup" aria-label="Eraser mode">
        <button class:on={tools.opt('eraser') === 'stroke'} role="radio" aria-checked={tools.opt('eraser') === 'stroke'} onclick={() => tools.setOpt('eraser', 'stroke')}>Whole strokes</button>
        <button class:on={tools.opt('eraser') === 'precise'} role="radio" aria-checked={tools.opt('eraser') === 'precise'} onclick={() => tools.setOpt('eraser', 'precise')}>Precise</button>
      </div>
    {/if}

    {#if SHAPES.has(v) || v === 'line' || v === 'arrow'}
      {#if SHAPES.has(v)}
        <button class="toggle" class:on={tools.opt('fill')} aria-pressed={tools.opt('fill')} onclick={() => tools.setOpt('fill', !tools.opt('fill'))}>Fill</button>
      {/if}
      <button class="toggle" class:on={tools.opt('dash')} aria-pressed={tools.opt('dash')} onclick={() => tools.setOpt('dash', !tools.opt('dash'))}>Dashed</button>
    {/if}

    {#if TEXT.has(v)}
      <span class="sep"></span>
      <select aria-label="Font" value={font.family} onchange={(e) => setFont({ family: e.currentTarget.value as FontFamily })}>
        <option value="helvetica">Helvetica</option>
        <option value="times">Times</option>
        <option value="courier">Courier</option>
      </select>
      <select aria-label="Font size" value={font.size} onchange={(e) => setFont({ size: +e.currentTarget.value })}>
        {#each SIZES as s (s)}<option value={s}>{s} pt</option>{/each}
      </select>
      <button class="toggle b" class:on={font.bold} aria-pressed={!!font.bold} title="Bold" onclick={() => setFont({ bold: !font.bold })}>B</button>
      <button class="toggle i" class:on={font.italic} aria-pressed={!!font.italic} title="Italic" onclick={() => setFont({ italic: !font.italic })}>I</button>
      {#if v !== 'typewriter'}
        <button class="toggle" class:on={tools.opt('boxed')} aria-pressed={tools.opt('boxed')} title="Opaque white background" onclick={() => tools.setOpt('boxed', !tools.opt('boxed'))}>Box</button>
      {/if}
    {/if}

    {#if v === 'signature'}
      <span class="sep"></span>
      <div class="sigs">
        {#each signatures.list as url, i (url)}
          <button class="sig" class:on={tools.opt('signature') === i} title="Use this signature" onclick={() => tools.setOpt('signature', i)}>
            <img src={url} alt="Signature {i + 1}" />
          </button>
        {/each}
        <button class="toggle" onclick={onnewsignature}><Icon name="plus" size={14} /> New signature</button>
        {#if signatures.list.length}
          <button class="toggle" title="Delete the selected signature" onclick={() => signatures.remove(tools.opt('signature'))}><Icon name="trash" size={14} /></button>
        {/if}
      </div>
    {/if}

    {#if v === 'stamp'}
      <span class="sep"></span>
      <div class="stamps">
        {#each STAMPS as s (s.id)}
          <button class="stamp" class:on={tools.opt('stamp') === s.id} style:color={rgbCss(s.color)} style:border-color={rgbCss(s.color)} onclick={() => tools.setOpt('stamp', s.id)}>{s.label}</button>
        {/each}
      </div>
    {/if}

    {#if HINTS[v]}<span class="hint">{HINTS[v]}</span>{/if}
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
    flex: none;
    background: var(--border);
  }
  .swatches,
  .presets,
  .sigs,
  .stamps {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .swatch {
    width: 20px;
    height: 20px;
    flex: none;
    border-radius: 50%;
    border: 0;
    padding: 0;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
    cursor: default;
  }
  .swatch.on,
  .preset.on,
  .sig.on,
  .stamp.on {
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
  .preset {
    display: grid;
    place-items: center;
    width: 30px;
    height: 24px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
  }
  .preset i {
    display: block;
    width: 18px;
    border-radius: 3px;
  }
  .width {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .width input {
    width: 90px;
    accent-color: var(--accent);
  }
  .width output {
    min-width: 2.2em;
    color: var(--fg);
  }
  .seg {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 7px;
    overflow: hidden;
  }
  .seg button,
  .toggle {
    display: flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: none;
    color: var(--fg);
    font-size: 12px;
    padding: 4px 9px;
    cursor: default;
  }
  .toggle {
    border: 1px solid var(--border);
    border-radius: 7px;
  }
  .seg button.on,
  .toggle.on {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
  }
  .toggle.b {
    font-weight: 800;
  }
  .toggle.i {
    font-style: italic;
    font-family: Georgia, serif;
  }
  select {
    font: inherit;
    font-size: 12px;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 3px 4px;
  }
  .sig {
    height: 30px;
    padding: 2px 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #fff;
  }
  .sig img {
    height: 100%;
    max-width: 90px;
    object-fit: contain;
  }
  .stamp {
    border: 1.5px solid;
    border-radius: 5px;
    background: var(--bg);
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.04em;
    padding: 3px 6px;
  }
  .hint,
  .note {
    color: var(--muted);
    font-size: 12px;
  }
</style>
