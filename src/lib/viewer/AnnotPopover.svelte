<script lang="ts">
  // Popover for the selected annotation: colour, note and delete. Every change goes
  // through doc.edit, so it can be undone.
  import { onMount, tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import type { AnnotInfo, RGB } from '$lib/pdf/protocol';
  import type { Rect } from '$lib/pdf/coords';
  import { SWATCHES, rgbCss, hexToRgb, rgbToHex } from '$lib/tools.svelte';
  import Icon from '$lib/ui/Icon.svelte';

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
    stamp: 'Stamp',
    other: 'Annotation',
  };
  // Which milestone lets this app edit annotation types it didn't create.
  const EDITABLE_IN: Record<string, string> = { ink: 'M3', freetext: 'M4', text: 'M4', stamp: 'M4', square: 'M5', circle: 'M5', line: 'M5' };

  let note = $state('');
  let noteEl: HTMLTextAreaElement | undefined = $state();
  $effect(() => {
    note = annot.contents;
  });

  const W = 260;
  const pos = $derived.by(() => {
    const x = Math.min(Math.max(anchor.x, 0), Math.max(0, pageWidth - W));
    const below = anchor.y + anchor.height + 10;
    return below + 190 < pageHeight || anchor.y < 200 ? { x, y: below } : { x, y: Math.max(0, anchor.y - 200) };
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
    note = annot.contents; // nothing left to save on close
    doc.selectedAnnot = null;
    doc.edit(`Delete ${LABELS[annot.subtype].toLowerCase()}`, { type: 'removeAnnot', page: annot.page, id: annot.id });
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="pop"
  style:left="{pos.x}px"
  style:top="{pos.y}px"
  style:width="{W}px"
  onpointerdown={(e) => e.stopPropagation()}
  onkeydown={(e) => e.stopPropagation()}
>
  <header>
    <i class="dot" style:background={rgbCss(annot.color)}></i>
    <strong>{LABELS[annot.subtype]}</strong>
    <span class="meta">{annot.author}{annot.author && when ? ' · ' : ''}{when}</span>
    <button class="icon" title="Close (Esc)" onclick={() => (doc.selectedAnnot = null)}><Icon name="close" size={14} /></button>
  </header>

  {#if annot.editable}
    <div class="swatches">
      {#each SWATCHES as s (s.name)}
        <button class="swatch" class:on={same(annot.color, s.rgb)} title={s.name} style:background={rgbCss(s.rgb)} onclick={() => setColor(s.rgb)}></button>
      {/each}
      <label class="swatch custom" title="Custom colour">
        <input type="color" value={annot.color ? rgbToHex(annot.color) : '#ffe24a'} onchange={(e) => setColor(hexToRgb(e.currentTarget.value))} />
      </label>
    </div>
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
    <footer>
      <span class="hint">Ctrl+Enter to save</span>
      <button class="danger" onclick={remove}><Icon name="trash" size={14} /> Delete</button>
    </footer>
  {:else}
    {#if annot.contents}<p class="contents">{annot.contents}</p>{/if}
    <p class="hint">Editing {LABELS[annot.subtype].toLowerCase()}s from other apps arrives in {EDITABLE_IN[annot.subtype] ?? 'M6'}.</p>
  {/if}
</div>

<style>
  .pop {
    position: absolute;
    z-index: 4;
    padding: 10px 12px 12px;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 10px;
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
    border-radius: 5px;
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
  textarea {
    width: 100%;
    resize: vertical;
    min-height: 56px;
    padding: 7px 8px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--chrome);
    color: var(--fg);
    font: inherit;
  }
  textarea:focus {
    outline: none;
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
    border-radius: 6px;
    background: none;
    color: var(--danger);
    cursor: default;
  }
  .danger:hover {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
</style>
