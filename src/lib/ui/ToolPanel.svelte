<script lang="ts">
  // The active tool's options, docked right beside the tool rail (design A2). It used to
  // float over the top of the document, which split "pick a tool" (left) from "set it
  // up" (top). Every tool that has options gets the same width, so switching between
  // them never resizes the document area. Select and Hand have none and get no panel.
  import { untrack } from 'svelte';
  import { CATEGORIES } from '$lib/features';
  import { tools, swatchesFor, rgbCss, hexToRgb, rgbToHex } from '$lib/tools.svelte';
  import { signatures } from '$lib/edit/library.svelte';
  import { STAMPS } from '$lib/edit/images';
  import type { FontFamily, LineStyle, RGB } from '$lib/pdf/protocol';
  import type { DocState } from '$lib/doc.svelte';
  import { planFont } from '$lib/edit/fontplan';
  import type { TextLine } from '$lib/edit/textlines';
  import { roundSize, sizeInput, stepSize, SIZE_MAX, SIZE_MIN } from '$lib/edit/linestyle';
  import { forTouch, touchUi } from '$lib/platform';
  import Icon from './Icon.svelte';

  let {
    category,
    doc,
    contentLocked = false,
    sheet = false,
    onnewsignature,
    oncollapse,
  }: { category: string; doc?: DocState; contentLocked?: boolean; sheet?: boolean; onnewsignature: () => void; oncollapse: () => void } = $props();

  const cat = $derived(CATEGORIES.find((c) => c.id === category)!);
  // Tools that haven't shipped stay out of sight; the plan lives in PLAN.md, not the UI.
  const variants = $derived(cat.variants.filter((x) => !x.comingIn));
  const v = $derived(tools.active);
  const current = $derived(tools.color());
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

  const NO_COLOUR = new Set(['eraser', 'lasso', 'image', 'snapshot', 'signature', 'stamp', 'datestamp', 'select', 'hand']);
  const showColours = $derived(!NO_COLOUR.has(v) && (cat?.colors ?? false));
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
    select: 'Select text, marks and pictures. Double-click a word to select it.',
    hand: 'Drag to move around the page. Hold Space to use it from any tool.',
    highlight: 'Drag across text to mark it.',
    underline: 'Drag across text to mark it.',
    strikeout: 'Drag across text to mark it.',
    squiggly: 'Drag across text to mark it.',
    area: 'Drag a box around what to highlight.',
    lasso: 'Circle drawings, shapes or pictures to select them.',
    image: 'Click to place, or drag a box. Ctrl+V pastes, and image files can be dropped on a page.',
    snapshot: 'Drag over an area to copy it as a picture.',
    polygon: 'Click each corner. Double-click, press Enter or click the first point to finish.',
    datestamp: "Click to stamp today's date.",
    note: 'Click to add a sticky note.',
    callout: 'Press at what to point at, then drag to where the text goes.',
    edit_text: 'Click a line of text to restyle it, then type or double-click to change its words. Shift+double-click edits a whole paragraph. Double-click an empty spot to add text. Click an image or drawing to move it.',
  };
  /** Where a finger works differently from a mouse, not just in name. */
  const TOUCH_HINTS: Record<string, string> = {
    image: 'Tap where the picture should go, or drag a box for it.',
    edit_text: 'Tap a line of text to restyle it, double-tap to change its words. Press and hold for the whole paragraph. Double-tap an empty spot to add text. Tap an image or drawing to move it.',
    polygon: 'Tap each corner. Tap the first one again to finish.',
  };
  const hint = $derived((touchUi && TOUCH_HINTS[v]) || forTouch(HINTS[v] ?? ''));
  const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];
  const font = $derived(tools.opt('font'));
  const setFont = (patch: Partial<typeof font>) => tools.setOpt('font', { ...font, ...patch });

  // ---- Edit Text: style of the selected line ------------------------------------------------
  // Changes go through the page's content layer (doc.lineActions), which holds them while an
  // edit on that page settles and reselects the line afterwards.
  const sel = $derived(v === 'edit_text' ? (doc?.selectedLine ?? null) : null);
  const freshLine = $derived(sel ? (doc?.textLines.get(sel.page)?.lines.find((l) => l.runIds[0] === sel.runIds[0]) ?? null) : null);
  // Each change drops the page's lines and the selection until they're read again. While a
  // change is in flight the controls stay put on the line as last seen, so quick clicks
  // land (the content layer applies them to the line once it's reselected).
  let busy = $state(0);
  let held = $state.raw<{ page: number; line: TextLine } | null>(null);
  const shown = $derived(freshLine && sel ? { page: sel.page, line: freshLine } : busy ? held : null);
  const line = $derived(shown?.line ?? null);
  const lineCache = $derived(shown ? doc?.textLines.get(shown.page) : undefined);
  const lineActs = $derived(shown ? doc?.lineActions.get(shown.page) : undefined);
  // A restyle sends the line's text back; if its font can't draw that (spaces between runs in a
  // subset font), say so here rather than surprise anyone on click.
  // (None while the lines are being read again: without the page's known characters it would guess.)
  const linePlan = $derived(line && lineCache ? planFont(line.font, line.text, lineCache.knownChars.get(line.font.name) ?? new Set()) : null);
  const styleOff = $derived(contentLocked || !lineActs || linePlan?.kind === 'unsupported');
  // What was last asked for, shown until it has landed: quick clicks step on from there, not
  // from the size the page still has while the previous change is on its way.
  // Raw: compared by identity when the change lands.
  let wantSize = $state.raw<number | null>(null);
  let wantColor = $state.raw<RGB | null>(null);
  let wantBold = $state<boolean | null>(null);
  let wantItalic = $state<boolean | null>(null);
  const shownBold = $derived(wantBold ?? line?.bold ?? false);
  const shownItalic = $derived(wantItalic ?? line?.italic ?? false);
  const shownSize = $derived(wantSize ?? (line ? roundSize(line.fontSize) : 0));
  const shownColor = $derived(wantColor ?? line?.color ?? null);

  // Changes in flight belong to the document they were made on. Another tab's panel state starts
  // clean, and late results from the old one are ignored (gen), so they can't touch its lines.
  let gen = 0;
  $effect.pre(() => {
    void doc;
    untrack(() => {
      gen++;
      busy = 0;
      held = null;
      wantSize = null;
      wantColor = null;
      wantBold = null;
      wantItalic = null;
    });
  });

  function restyle(style: LineStyle) {
    const acts = lineActs;
    const target = shown;
    if (!acts || !target || styleOff) return;
    const size = style.fontSize ?? null;
    const color = style.color ?? null;
    const b = style.bold ?? null;
    const it = style.italic ?? null;
    if (size !== null) wantSize = size;
    if (color) wantColor = color;
    if (b !== null) wantBold = b;
    if (it !== null) wantItalic = it;
    held = target;
    busy++;
    const g = gen;
    void acts.restyle(style, [...target.line.runIds]).then(() => {
      if (g !== gen) return;
      busy--;
      if (size !== null && wantSize === size) wantSize = null;
      if (color && wantColor === color) wantColor = null;
      if (b !== null && wantBold === b) wantBold = null;
      if (it !== null && wantItalic === it) wantItalic = null;
    });
  }

  function step(dir: 1 | -1) {
    const next = stepSize(shownSize, dir);
    if (next !== null) restyle({ fontSize: next });
  }

  function typedSize(input: HTMLInputElement) {
    const next = sizeInput(input.value, shownSize);
    if (next === null) input.value = String(shownSize);
    else restyle({ fontSize: next });
  }
</script>

<aside class="panel" class:sheet aria-label="{cat.label} options">
  <header>
    <h2>{cat.label}</h2>
    <button class="icon" title="Hide tool options" aria-label="Hide tool options" onclick={oncollapse}>
      <Icon name="left" size={14} />
    </button>
  </header>

  <div class="variants" role="toolbar" aria-orientation="vertical" aria-label={cat.label}>
    {#each variants as x (x.id)}
      <button class:on={v === x.id} aria-pressed={v === x.id} title={x.key ? `${x.label} (${x.key})` : x.label} onclick={() => tools.select(x.id)}>
        <Icon name={x.icon} size={17} />
        <span class="lbl">{x.label}</span>
        {#if x.key && !touchUi}<kbd>{x.key}</kbd>{/if}
      </button>
    {/each}
  </div>

  {#if line}
    <section aria-label="Selected text">
      <h3>Colour</h3>
      <div class="swatches">
        {#each swatchesFor(v) as s (s.name)}
          <button class="swatch" class:on={!!shownColor && same(shownColor, s.rgb)} title={s.name} aria-label={s.name} disabled={styleOff} style:background={rgbCss(s.rgb)} onclick={() => restyle({ color: s.rgb })}></button>
        {/each}
        <label class="swatch custom" class:off={styleOff} title="Custom colour">
          <input type="color" disabled={styleOff} value={rgbToHex(shownColor ?? [0, 0, 0])} onchange={(e) => restyle({ color: hexToRgb(e.currentTarget.value) })} />
        </label>
      </div>
      <h3 id="line-size">Size</h3>
      <div class="stepper" role="group" aria-labelledby="line-size">
        <button class="toggle" title="Smaller" aria-label="Smaller" disabled={styleOff || shownSize <= SIZE_MIN} onclick={() => step(-1)}>−</button>
        <label class="size">
          <input
            type="number"
            min={SIZE_MIN}
            max={SIZE_MAX}
            step="0.5"
            aria-label="Font size in points"
            disabled={styleOff}
            value={shownSize}
            onchange={(e) => typedSize(e.currentTarget)}
            onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <span>pt</span>
        </label>
        <button class="toggle" title="Larger" aria-label="Larger" disabled={styleOff || shownSize >= SIZE_MAX} onclick={() => step(1)}>+</button>
      </div>
      <h3 id="line-style">Style</h3>
      <div class="stepper" role="group" aria-labelledby="line-style">
        <button class="toggle b" class:on={shownBold} aria-pressed={shownBold} title="Bold (Ctrl+B)" disabled={styleOff} onclick={() => restyle({ bold: !shownBold })}>B</button>
        <button class="toggle i" class:on={shownItalic} aria-pressed={shownItalic} title="Italic (Ctrl+I)" disabled={styleOff} onclick={() => restyle({ italic: !shownItalic })}>I</button>
      </div>
      <p class="hint">While typing in a line, **bold**, *italic* and `code` style part of it.</p>
      {#if linePlan?.kind === 'unsupported'}
        <p class="note">This line's font can't be restyled here</p>
      {:else if linePlan?.kind === 'standard'}
        <p class="note">Uses {linePlan.font} for this line</p>
      {/if}
    </section>
  {/if}

  {#if v === 'pen'}
    <section>
      <h3>Presets</h3>
      <div class="presets" title="Click to use, right-click to save the current pen">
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
    </section>
  {/if}

  {#if showColours}
    <section>
      <h3>Colour</h3>
      <div class="swatches">
        {#each swatchesFor(v) as s (s.name)}
          <button class="swatch" class:on={same(current, s.rgb)} title={s.name} aria-label={s.name} style:background={rgbCss(s.rgb)} onclick={() => tools.setColor(s.rgb)}></button>
        {/each}
        <label class="swatch custom" title="Custom colour">
          <input type="color" value={rgbToHex(current)} onchange={(e) => tools.setColor(hexToRgb(e.currentTarget.value))} />
        </label>
      </div>
    </section>
  {/if}

  {#if WIDTH[v]}
    <section>
      <label class="range">
        <span class="row"><h3>{v === 'eraser' ? 'Size' : 'Width'}</h3><output>{tools.opt('width')}</output></span>
        <input type="range" min={WIDTH[v][0]} max={WIDTH[v][1]} step={WIDTH[v][2]} value={tools.opt('width')} oninput={(e) => tools.setOpt('width', +e.currentTarget.value)} />
      </label>
    </section>
  {/if}

  {#if v === 'eraser'}
    <section>
      <h3 id="erase-mode">Erase</h3>
      <div class="choices" role="radiogroup" aria-labelledby="erase-mode">
      <button class="choice" class:on={tools.opt('eraser') === 'stroke'} role="radio" aria-checked={tools.opt('eraser') === 'stroke'} onclick={() => tools.setOpt('eraser', 'stroke')}>Whole strokes</button>
      <button class="choice" class:on={tools.opt('eraser') === 'precise'} role="radio" aria-checked={tools.opt('eraser') === 'precise'} onclick={() => tools.setOpt('eraser', 'precise')}>Precisely</button>
      </div>
    </section>
  {/if}

  {#if SHAPES.has(v) || v === 'line' || v === 'arrow'}
    <section>
      {#if SHAPES.has(v)}
        <label class="check"><input type="checkbox" checked={tools.opt('fill')} onchange={() => tools.setOpt('fill', !tools.opt('fill'))} />Fill</label>
      {/if}
      <label class="check"><input type="checkbox" checked={tools.opt('dash')} onchange={() => tools.setOpt('dash', !tools.opt('dash'))} />Dashed line</label>
    </section>
  {/if}

  {#if TEXT.has(v)}
    <section>
      <h3>Text</h3>
      <select aria-label="Font" value={font.family} onchange={(e) => setFont({ family: e.currentTarget.value as FontFamily })}>
        <option value="helvetica">Helvetica</option>
        <option value="times">Times</option>
        <option value="courier">Courier</option>
      </select>
      <div class="row">
        <select aria-label="Font size" value={font.size} onchange={(e) => setFont({ size: +e.currentTarget.value })}>
          {#each SIZES as s (s)}<option value={s}>{s} pt</option>{/each}
        </select>
        <button class="toggle b" class:on={font.bold} aria-pressed={!!font.bold} title="Bold" onclick={() => setFont({ bold: !font.bold })}>B</button>
        <button class="toggle i" class:on={font.italic} aria-pressed={!!font.italic} title="Italic" onclick={() => setFont({ italic: !font.italic })}>I</button>
      </div>
      {#if v !== 'typewriter'}
        <label class="check"><input type="checkbox" checked={tools.opt('boxed')} onchange={() => tools.setOpt('boxed', !tools.opt('boxed'))} />White background</label>
      {/if}
    </section>
  {/if}

  {#if v === 'signature'}
    <section>
      <h3>Signatures</h3>
      {#each signatures.list as url, i (url)}
        <button class="sig" class:on={tools.opt('signature') === i} title="Use this signature" onclick={() => tools.setOpt('signature', i)}>
          <img src={url} alt="Signature {i + 1}" />
        </button>
      {/each}
      <div class="row">
        <button class="toggle grow" onclick={onnewsignature}><Icon name="plus" size={14} /> New</button>
        {#if signatures.list.length}
          <button class="toggle" title="Delete the selected signature" aria-label="Delete the selected signature" onclick={() => signatures.remove(tools.opt('signature'))}><Icon name="trash" size={14} /></button>
        {/if}
      </div>
    </section>
  {/if}

  {#if v === 'stamp'}
    <section>
      <h3>Stamp</h3>
      <div class="stamps">
        {#each STAMPS as s (s.id)}
          <button class="stamp" class:on={tools.opt('stamp') === s.id} style:color={rgbCss(s.color)} style:border-color={rgbCss(s.color)} onclick={() => tools.setOpt('stamp', s.id)}>{s.label}</button>
        {/each}
      </div>
    </section>
  {/if}

  <div class="spacer"></div>
  {#if v === 'edit_text' && contentLocked}<p class="hint">This document doesn't allow changing its content</p>{:else if hint}<p class="hint">{hint}</p>{/if}
</aside>

<style>
  .panel {
    width: 176px;
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    background: var(--panel);
    border-right: 1px solid var(--border);
    user-select: none;
  }
  /* On a phone the same options are a sheet, which has a title and a close button of its own. */
  .panel.sheet {
    width: 100%;
    border: 0;
    background: none;
  }
  .sheet header,
  .sheet .spacer {
    display: none;
  }
  .sheet section {
    margin: 12px 18px 0;
  }
  .sheet .swatches {
    grid-template-columns: repeat(7, 34px);
    justify-content: space-between;
  }
  .sheet .hint {
    margin-top: 14px;
    padding: 12px 18px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 44px;
    flex: none;
    padding: 0 6px 0 12px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--fg-strong);
  }
  h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 400;
    color: var(--muted);
  }
  button {
    font: inherit;
    color: inherit;
    border: 0;
    background: none;
    padding: 0;
    cursor: default;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 4px;
    color: var(--muted);
  }
  .icon:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .variants {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 0 6px;
  }
  .variants button {
    position: relative;
    display: flex;
    align-items: center;
    gap: 9px;
    height: 32px;
    padding: 0 8px 0 10px;
    border-radius: 4px;
    color: var(--fg);
    text-align: left;
  }
  .variants button:hover:not(.on) {
    background: var(--chrome-2);
  }
  .variants button.on {
    background: var(--active);
    color: var(--fg-strong);
    font-weight: 500;
  }
  .lbl {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  kbd {
    /* Not monospace: there the letter O is easily read as a zero. */
    font-family: inherit;
    font-size: 11px;
    font-weight: 400;
    color: var(--muted);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 12px 12px 0;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  /* Up to six colours plus the custom one, in one row. */
  .swatches {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 5px;
  }
  .swatch {
    aspect-ratio: 1;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  .swatch.on,
  .preset.on,
  .sig.on,
  .stamp.on {
    outline: 2px solid var(--fg-strong);
    outline-offset: 2px;
  }
  .custom {
    position: relative;
    overflow: hidden;
    background: var(--bg);
  }
  .custom::after {
    content: '+';
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--muted);
    font-size: 13px;
    line-height: 1;
    pointer-events: none;
  }
  .custom input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .swatch:disabled,
  .custom.off {
    opacity: 0.4;
  }
  .stepper {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .stepper .toggle {
    font-size: 15px;
  }
  .toggle:disabled {
    opacity: 0.4;
  }
  .size {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 6px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--muted);
    font-size: 12px;
  }
  .size input {
    flex: 1;
    min-width: 0;
    width: 0;
    border: 0;
    background: none;
    font: inherit;
    font-family: var(--font-mono);
    color: var(--fg);
    text-align: right;
    -moz-appearance: textfield;
    appearance: textfield;
  }
  .size input::-webkit-inner-spin-button,
  .size input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .note {
    margin: 0;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.4;
  }
  .presets {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }
  .preset {
    display: grid;
    place-items: center;
    height: 26px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
  }
  .preset i {
    display: block;
    width: 18px;
    border-radius: 3px;
  }
  .range {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .range input {
    width: 100%;
    margin: 0;
    accent-color: var(--accent);
  }
  output {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--fg);
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .choice {
    display: flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border-radius: 4px;
  }
  .choice:hover:not(.on) {
    background: var(--chrome-2);
  }
  .choice.on {
    background: var(--active);
    color: var(--fg-strong);
    font-weight: 500;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .check input {
    margin: 0;
    accent-color: var(--accent);
  }
  select {
    width: 100%;
    font: inherit;
    font-size: 12.5px;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--input-border);
    border-radius: 4px;
    padding: 4px 6px;
  }
  .row select {
    flex: 1;
    width: auto;
    min-width: 0;
  }
  .toggle {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 28px;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-size: 12.5px;
  }
  .toggle.grow {
    flex: 1;
  }
  .toggle:hover {
    border-color: var(--border-strong);
  }
  .toggle.on {
    background: var(--active);
    border-color: var(--border-strong);
    color: var(--fg-strong);
  }
  .toggle.b {
    font-weight: 700;
  }
  .toggle.i {
    font-style: italic;
    font-family: Georgia, serif;
  }
  .sig {
    height: 40px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: #fff;
  }
  .sig img {
    height: 100%;
    max-width: 100%;
    object-fit: contain;
  }
  /* Stamps keep their natural width and wrap, so long ones like CONFIDENTIAL stay whole. */
  .stamps {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .stamp {
    border: 1.5px solid;
    border-radius: 4px;
    background: var(--bg);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 4px 6px;
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
    min-height: 16px;
  }
  .hint {
    margin: 0;
    padding: 10px 12px 12px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    line-height: 1.5;
  }
</style>
