<script lang="ts">
  // Popover for the selected annotation: colour, line width, fill, font size, note
  // and delete. Every change goes through doc.edit, so it can be undone.
  import { onMount, tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import type { AnnotInfo, AnnotSpec, RGB } from '$lib/pdf/protocol';
  import type { Rect } from '$lib/pdf/coords';
  import { swatchesFor, rgbCss, hexToRgb, rgbToHex, tint } from '$lib/tools.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { forTouch, touchUi } from '$lib/platform';
  import { portal } from '$lib/touch/portal';
  import { fitTextBox, measureText } from '$lib/edit/textfit';
  import type { FontSpec } from '$lib/pdf/protocol';

  let {
    doc,
    annot,
    anchor,
    pageWidth,
    pageHeight,
  }: { doc: DocState; annot: AnnotInfo; anchor: Rect; pageWidth: number; pageHeight: number } = $props();

  const LABELS: Record<string, string> = {
    highlight: 'Highlight',
    underline: 'Underline',
    strikeout: 'Strikeout',
    squiggly: 'Squiggly',
    text: 'Note',
    freetext: 'Text box',
    ink: 'Drawing',
    square: 'Rectangle',
    circle: 'Ellipse',
    line: 'Line',
    polygon: 'Polygon',
    polyline: 'Polyline',
    stamp: 'Picture',
    other: 'Annotation',
  };
  // Which swatch set suits the type: bright for highlighting, dark for writing.
  const swatchKey: Record<string, string> = { highlight: 'highlight', underline: 'underline', strikeout: 'strikeout', squiggly: 'squiggly', text: 'note' };
  const swatches = $derived(swatchesFor(swatchKey[annot.subtype] ?? (annot.spec?.multiply ? 'highlighter' : 'pen')));
  const spec = $derived(annot.spec);
  const hasWidth = $derived(!!spec && ['ink', 'square', 'circle', 'line', 'polygon', 'polyline'].includes(spec.subtype));
  const canFill = $derived(!!spec && ['square', 'circle', 'polygon'].includes(spec.subtype));
  const isText = $derived(spec?.subtype === 'freetext');
  const coloured = $derived(annot.subtype !== 'stamp');

  function restyle(label: string, patch: Partial<AnnotSpec>) {
    if (!spec) return;
    doc.edit(label, { type: 'setAnnot', page: annot.page, id: annot.id, annot: { ...spec, ...patch } }, `style:${annot.id}`);
  }
  const setWidth = (d: number) => hasWidth && restyle('Line width', { width: Math.max(0.5, Math.min(30, Math.round(((spec!.width ?? 1) + d) * 2) / 2)) });
  /** Change a text box's look, growing the box if the text no longer fits. */
  function setFont(label: string, patch: Partial<FontSpec>) {
    if (!spec?.font) return;
    const next = { ...spec, font: { ...spec.font, ...patch } };
    doc.edit(label, { type: 'setAnnot', page: annot.page, id: annot.id, annot: fitTextBox(spec, next, measureText) }, `style:${annot.id}`);
  }
  const setSize = (d: number) => spec?.font && setFont('Font size', { size: Math.max(6, Math.min(72, spec.font.size + d)) });
  const boxed = $derived(!!spec?.fill);
  const toggleBox = () => restyle(boxed ? 'Remove box' : 'Add box', { width: boxed ? 0 : 1, fill: boxed ? null : [255, 255, 255] });

  let note = $state('');
  let noteEl: HTMLTextAreaElement | undefined = $state();
  $effect(() => {
    note = annot.contents;
  });

  const W = 260;
  const place = (node: HTMLElement) => (touchUi ? portal(node) : undefined);
  let pop: HTMLDivElement;
  // While the popover is being used it stays put, even if a bigger font makes the box
  // taller: otherwise the next click on the same button would hit something else.
  let pinned = $state<number | null>(null);
  const pos = $derived.by(() => {
    const x = Math.min(Math.max(anchor.x, 0), Math.max(0, pageWidth - W));
    const below = anchor.y + (pinned ?? anchor.height) + 10;
    const h = isText ? 240 : 190;
    return below + h < pageHeight || anchor.y < h + 10 ? { x, y: below } : { x, y: Math.max(0, anchor.y - h - 10) };
  });

  // The popover lives inside the page, but the status bar and window edge clip it. After
  // layout, measure it against the scroller: flip above the annotation if it runs off
  // the bottom, else nudge it back into view.
  let dy = $state(0);
  $effect(() => {
    if (touchUi) return; // fixed at the bottom of the screen instead
    void pos;
    void annot.contents;
    void pinned;
    tick().then(() => {
      if (!pop) return;
      const view = pop.closest('.scroller')?.getBoundingClientRect();
      if (!view) return;
      const r = pop.getBoundingClientRect();
      const top = r.top - dy;
      const h = r.height;
      const margin = 8;
      let next = 0;
      if (top + h > view.bottom - margin) {
        const above = anchor.y - h - 10 - pos.y; // offset that puts it above the annotation
        next = top + above >= view.top + margin ? above : Math.min(0, view.bottom - margin - h - top);
        next = Math.max(next, view.top + margin - top);
      } else if (top < view.top + margin) next = view.top + margin - top;
      if (Math.abs(next - dy) > 0.5) dy = next;
    });
  });

  const when = $derived.by(() => {
    const m = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/.exec(annot.modified);
    if (!m) return '';
    const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  });

  function setColor(rgb: RGB) {
    doc.edit('Change colour', { type: 'updateAnnot', page: annot.page, id: annot.id, changes: { color: rgb } });
  }

  function saveNote() {
    if (note === annot.contents) return;
    doc.edit(note ? 'Edit note' : 'Remove note', { type: 'updateAnnot', page: annot.page, id: annot.id, changes: { contents: note } }, `note:${annot.id}`);
  }

  function remove() {
    // Read everything first: clearing the selection unmounts this popover, and `annot`
    // is gone by the next line (that made Delete fail silently).
    const { page, id, subtype, contents } = annot;
    note = contents; // nothing left to save on close
    doc.edit(`Delete ${(LABELS[subtype] ?? 'annotation').toLowerCase()}`, { type: 'removeAnnot', page, id });
    doc.selectedAnnot = null;
  }

  onMount(() => {
    if (doc.focusNote) {
      doc.focusNote = false;
      tick().then(() => noteEl?.focus());
    }
    return saveNote;
  });

  const same = (a: RGB | null, b: RGB) => !!a && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
</script>

<svelte:window onpointerdowncapture={(e) => !pop.contains(e.target as Node) && (pinned = null)} />

<!-- On a phone a zoomed page is wider than the screen, so there the popover leaves the page and
     sits above the tools. The outer element stays put: Svelte removes that one. -->
<div style:display="contents">
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={pop}
  class="pop"
  class:touch={touchUi}
  use:place
  style:left={touchUi ? undefined : `${pos.x}px`}
  style:top={touchUi ? undefined : `${pos.y + dy}px`}
  style:width={touchUi ? undefined : `${W}px`}
  onpointerdown={(e) => {
    e.stopPropagation();
    pinned ??= anchor.height;
  }}
  onkeydown={(e) => e.stopPropagation()}
>
  <header>
    <i class="dot" style:background={rgbCss(annot.color)}></i>
    <strong>{annot.subtype === 'stamp' && annot.contents === 'Signature' ? 'Signature' : LABELS[annot.subtype]}</strong>
    <span class="meta">{annot.author}{annot.author && when ? ' · ' : ''}{when}</span>
    <button class="icon" title="Close (Esc)" onclick={() => (doc.selectedAnnot = null)}><Icon name="close" size={14} /></button>
  </header>

  {#if annot.editable}
    {#if coloured}
    <div class="swatches">
      {#each swatches as s (s.name)}
        <button class="swatch" class:on={same(annot.color, s.rgb)} title={s.name} style:background={rgbCss(s.rgb)} onclick={() => setColor(s.rgb)}></button>
      {/each}
      <label class="swatch custom" title="Custom colour">
        <input type="color" value={annot.color ? rgbToHex(annot.color) : '#ffe24a'} onchange={(e) => setColor(hexToRgb(e.currentTarget.value))} />
      </label>
    </div>
    {/if}
    {#if hasWidth || canFill || isText}
      <div class="props">
        {#if hasWidth}
          <span class="label">Width</span>
          <button class="step" title="Thinner" onclick={() => setWidth(-0.5)}>−</button>
          <span class="val">{spec!.width ?? 1}</span>
          <button class="step" title="Thicker" onclick={() => setWidth(0.5)}>+</button>
        {/if}
        {#if isText && spec!.font}
          <span class="label">Size</span>
          <button class="step" title="Smaller" onclick={() => setSize(-1)}>−</button>
          <span class="val">{spec!.font.size}</span>
          <button class="step" title="Larger" onclick={() => setSize(1)}>+</button>
        {/if}
        {#if canFill}
          <button class="toggle" class:on={!!spec!.fill} onclick={() => restyle(spec!.fill ? 'Remove fill' : 'Fill', { fill: spec!.fill ? null : tint(spec!.color) })}>Fill</button>
        {/if}
      </div>
    {/if}
    {#if isText && spec!.font}
      <div class="props">
        <select title="Font" value={spec!.font.family} onchange={(e) => setFont('Font', { family: e.currentTarget.value as FontSpec['family'] })}>
          <option value="helvetica">Helvetica</option>
          <option value="times">Times</option>
          <option value="courier">Courier</option>
        </select>
        <button class="step" class:on={spec!.font.bold} title="Bold" onclick={() => setFont('Bold', { bold: !spec!.font!.bold })}><b>B</b></button>
        <button class="step" class:on={spec!.font.italic} title="Italic" onclick={() => setFont('Italic', { italic: !spec!.font!.italic })}><i>I</i></button>
        <button class="toggle" class:on={boxed} title="White background and border" onclick={toggleBox}>Box</button>
      </div>
      <div class="props">
        <span class="label">Align</span>
        {#each ['Left', 'Centre', 'Right'] as name, k (name)}
          <button class="toggle align" class:on={(spec!.align ?? 0) === k} onclick={() => restyle('Align text', { align: k as 0 | 1 | 2 })}>{name}</button>
        {/each}
      </div>
    {/if}
    {#if isText}
      <p class="hint">{forTouch('Double-click the text to edit it.')}</p>
    {:else}
    <textarea
      bind:this={noteEl}
      bind:value={note}
      placeholder="Add a note"
      rows="3"
      onblur={saveNote}
      onkeydown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.currentTarget as HTMLTextAreaElement).blur();
        if (e.key === 'Escape') doc.selectedAnnot = null;
      }}
    ></textarea>
    {/if}
    <footer>
      <span class="hint">{isText || touchUi ? '' : 'Ctrl+Enter to save'}</span>
      <button class="danger" onclick={remove}><Icon name="trash" size={14} /> Delete</button>
    </footer>
  {:else}
    {#if annot.contents}<p class="contents">{annot.contents}</p>{/if}
    <p class="hint">This {LABELS[annot.subtype].toLowerCase()} was made in another app in a way this app can't recreate, so it can only be viewed.</p>
  {/if}
</div>
</div>

<style>
  .props {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0 0 8px;
  }
  .props .label {
    color: var(--muted);
    margin-right: 2px;
  }
  .props .label:not(:first-child) {
    margin-left: 10px;
  }
  .props .step {
    width: 22px;
    height: 22px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--fg);
    line-height: 1;
  }
  .props .val {
    min-width: 2em;
    text-align: center;
  }
  .props .toggle {
    margin-left: auto;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--fg);
    padding: 2px 9px;
  }
  .props select {
    min-width: 0;
    flex: 1;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg);
    padding: 2px 4px;
  }
  .props .toggle.align {
    margin-left: 0;
  }
  .props .step.on,
  .props .toggle.on {
    background: var(--active);
    color: var(--fg-strong);
    border-color: var(--border-strong);
  }
  .pop.touch {
    position: fixed;
    left: 8px;
    right: 8px;
    bottom: calc(var(--tools-height, 0px) + 8px);
    max-width: 440px;
    max-height: 60vh;
    margin: 0 auto;
    overflow-y: auto;
    border-radius: 12px;
    font-size: 14px;
  }
  /* On a tablet the page is beside it, not under it. */
  @media (min-width: 700px) {
    .pop.touch {
      left: auto;
      width: 320px;
    }
  }
  .pop {
    position: absolute;
    z-index: 4;
    padding: 10px 12px 12px;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    cursor: default;
    font-size: 12.5px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-bottom: 10px;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    flex: none;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  strong {
    color: var(--fg-strong);
  }
  .meta {
    flex: 1;
    min-width: 0;
    color: var(--muted);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
  }
  .icon:hover {
    background: var(--chrome-2);
    color: var(--fg);
  }
  .swatches {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
  }
  .swatch {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 0;
    padding: 0;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
    cursor: default;
  }
  .swatch.on {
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
  textarea {
    width: 100%;
    resize: vertical;
    min-height: 56px;
    padding: 7px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg);
    font: inherit;
  }
  textarea:focus {
    border-color: var(--accent);
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 8px;
  }
  .hint {
    color: var(--muted);
    font-size: 11.5px;
    margin: 0;
  }
  .contents {
    margin: 0 0 8px;
    white-space: pre-wrap;
  }
  .danger {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--danger);
    cursor: default;
  }
  .danger:hover {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
</style>
