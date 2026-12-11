<script lang="ts">
  // In-place editor for a whole paragraph (Edit Text → Edit Paragraph). The text is shown
  // wrapped in a box the paragraph's width while typing; on commit the worker re-wraps it with
  // the real font (reflowParagraph) as one undoable edit. The browser's wrap is a preview: the
  // committed lines can break a word earlier or later.
  import { onMount } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { pageRectToView, type PageGeometry } from '$lib/pdf/coords';
  import type { RGB } from '$lib/pdf/protocol';
  import { planFont } from '$lib/edit/fontplan';
  import type { Paragraph } from '$lib/edit/paragraphs';
  import { sampleBackground } from '$lib/edit/pagebg';
  import type { Saved } from './TextLineEditor.svelte';

  let {
    para,
    page,
    scale,
    geo,
    doc,
    onclose,
    flash,
    onsaving,
    room = Infinity,
  }: {
    para: Paragraph;
    /** Points free below the last line before other text starts (Infinity: none below). */
    room?: number;
    page: number;
    scale: number;
    geo: PageGeometry;
    doc: DocState;
    onclose: () => void;
    flash?: (message: string) => void;
    /** As TextLineEditor's: called as a commit starts, settling once it is over. */
    onsaving?: (done: Promise<Saved>) => void;
  } = $props();

  // Fixed for the editor's life: it edits the paragraph as it was when it opened.
  // svelte-ignore state_referenced_locally
  const start = para.text;
  let value = $state(start);
  const changed = $derived(value.trim() !== start);
  // svelte-ignore state_referenced_locally
  const first = para.lines[0];
  // svelte-ignore state_referenced_locally
  const openCache = doc.textLines.get(page);
  // svelte-ignore state_referenced_locally
  const known = openCache?.knownChars.get(first.font.name) ?? new Set<string>();
  const plan = $derived(planFont(first.font, value, known));
  /** The text is blank and Enter was pressed once: the next Enter deletes the paragraph. */
  let armed = $state(false);
  let area: HTMLTextAreaElement;
  let bg = $state<RGB | null>(null);
  let finished = false;
  let closed = false;
  let busy = $state(false);
  let saved: Saved | null = null;
  let settle: ((s: Saved) => void) | null = null;
  let paintedAt = $state<number | null>(null);
  let paintTimer: ReturnType<typeof setTimeout> | undefined;

  // ---- placement (PDF -> view through coords.ts) --------------------------------------
  const bounds = $derived({
    left: Math.min(...para.lines.map((l) => l.bounds.left)),
    bottom: Math.min(...para.lines.map((l) => l.bounds.bottom)),
    right: Math.max(...para.lines.map((l) => l.bounds.right)),
    top: Math.max(...para.lines.map((l) => l.bounds.top)),
  });
  const cover = $derived(pageRectToView(geo, bounds, scale));
  // The text box: the paragraph's width, its first line box ending a leading below the top.
  const box = $derived(pageRectToView(geo, { left: para.left, right: para.right, top: first.baseline.y + 0.5 * para.leading + 0.3 * first.fontSize, bottom: first.baseline.y }, scale));
  const size = $derived(first.fontSize * scale);
  const lineHeight = $derived(para.leading * scale);
  const family = $derived(first.font.serif ? "'Times New Roman', serif" : first.font.mono ? "'Courier New', monospace" : 'Arial, Helvetica, sans-serif');
  const rgb = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  let height = $state(0);

  // The preview's line count: a guess (the browser's font, not the PDF's), good enough to warn.
  const previewLines = $derived(lineHeight > 0 && height > 0 ? Math.round(height / lineHeight) : para.lines.length);
  const overlaps = $derived((previewLines - para.lines.length) * para.leading > room);
  const note = $derived(
    armed
      ? { text: 'Press Enter again to delete this paragraph', danger: false }
      : plan.kind === 'unsupported'
        ? { text: `Can't use: ${plan.chars.join(' ')}`, danger: true }
        : overlaps
          ? { text: 'Longer than before: the new lines will run into the text below, which doesn’t move', danger: true }
          : plan.kind === 'standard'
            ? { text: `Uses ${plan.font} for this paragraph`, danger: false }
            : { text: 'Enter re-wraps the lines · Shift+Enter breaks a line · Esc cancels', danger: false },
  );

  /** The box grows with the text, as the paragraph will. */
  function grow() {
    if (!area) return;
    area.style.height = '0px';
    height = area.scrollHeight;
    area.style.height = `${height}px`;
  }

  /** Paper colour under the paragraph, read once from the page canvas. */
  function sample(): RGB {
    const canvas = area.closest('.page')?.querySelector<HTMLCanvasElement>(':scope > canvas:not(.tile)');
    if (!canvas || !canvas.width || !canvas.clientWidth) return [255, 255, 255];
    const k = canvas.width / canvas.clientWidth;
    const x0 = Math.max(0, Math.floor(cover.x * k) - 2);
    const y0 = Math.max(0, Math.floor(cover.y * k) - 2);
    const x1 = Math.min(canvas.width, Math.ceil((cover.x + cover.width) * k) + 2);
    const y1 = Math.min(canvas.height, Math.ceil((cover.y + cover.height) * k) + 2);
    if (x1 <= x0 || y1 <= y0) return [255, 255, 255];
    try {
      const img = canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0);
      return sampleBackground(img, { x: 0, y: 0, width: img.width, height: img.height });
    } catch {
      return [255, 255, 255];
    }
  }

  onMount(() => {
    bg = sample();
    grow();
    area.focus();
    area.setSelectionRange(value.length, value.length);
    return () => {
      // Taken down without a blur (page scrolled away, tool switched): keep what was typed.
      if (!finished && changed && doc.textLines.get(page) === openCache && value.trim() && plan.kind !== 'unsupported') void doc.edit('Edit paragraph', op());
      finished = true;
      closed = true;
      clearTimeout(paintTimer);
      if (saved) settle?.(saved);
    };
  });

  // Another change to the page (undo, another edit) makes this paragraph stale.
  $effect(() => {
    if (busy || doc.textLines.get(page) === openCache) return;
    if (!finished && changed) flash?.('Edit cancelled: the page changed');
    cancel();
  });
  $effect(() => {
    if (paintedAt !== null && (doc.painted.get(page) ?? 0) !== paintedAt) done();
  });

  const op = () => ({
    type: 'reflowParagraph' as const,
    page,
    lines: para.lines.map((l) => ({ runIds: [...l.runIds], expect: [...l.runTexts] })),
    // Line breaks typed with Shift+Enter stay as forced breaks; runs of spaces become one.
    text: value
      .split('\n')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .join('\n')
      .trim(),
    firstLeft: para.firstLeft,
    left: para.left,
    right: para.right,
    leading: para.leading,
  });

  function close() {
    if (closed) return;
    closed = true;
    onclose();
  }
  function done() {
    clearTimeout(paintTimer);
    settle?.(saved ?? { ok: false, index: null });
    close();
  }
  function cancel() {
    if (finished) return;
    finished = true;
    close();
  }

  function submit(how: 'enter' | 'blur') {
    if (finished) return;
    if (!changed) return cancel();
    if (plan.kind === 'unsupported') {
      if (how === 'blur') {
        flash?.(`Can't use: ${plan.chars.join(' ')}`);
        cancel();
      }
      return;
    }
    if (!value.trim()) {
      // Deleting a whole paragraph takes a deliberate second Enter.
      if (how === 'blur') return cancel();
      if (!armed) return void (armed = true);
    }
    void commit();
  }

  async function commit() {
    finished = true;
    busy = true;
    area.blur();
    onsaving?.(new Promise<Saved>((res) => (settle = res)));
    const painted = doc.painted.get(page) ?? 0;
    // doc.edit reports a refusal itself and resolves false.
    const ok = await doc.edit('Edit paragraph', op());
    saved = { ok, index: null };
    if (!ok || closed) return done();
    paintedAt = painted;
    paintTimer = setTimeout(done, 1500);
  }

  function onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit('enter');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }

  function onBlur() {
    // Switching to another window isn't leaving the editor.
    if (!document.hasFocus()) return;
    submit('blur');
  }
</script>

<div
  class="cover"
  style:left="{cover.x - 1}px"
  style:top="{cover.y - 1}px"
  style:width="{cover.width + 2}px"
  style:height="{Math.max(cover.height + 2, box.y - cover.y + height)}px"
  style:background={bg ? rgb(bg) : 'transparent'}
></div>
<!-- svelte-ignore a11y_autofocus -->
<textarea
  bind:this={area}
  bind:value
  oninput={() => ((armed = false), grow())}
  onkeydown={onKey}
  onblur={onBlur}
  onpointerdown={(e) => e.stopPropagation()}
  ondblclick={(e) => e.stopPropagation()}
  oncontextmenu={(e) => e.stopPropagation()}
  readonly={busy}
  spellcheck="false"
  aria-label="Edit paragraph"
  style:left="{box.x}px"
  style:top="{box.y}px"
  style:width="{box.width}px"
  style:font-family={family}
  style:font-size="{size}px"
  style:line-height="{lineHeight}px"
  style:text-indent="{(para.firstLeft - para.left) * scale}px"
  style:font-weight={first.bold ? 'bold' : 'normal'}
  style:font-style={first.italic ? 'italic' : 'normal'}
  style:color={rgb(first.color)}
  style:background={bg ? rgb(bg) : 'transparent'}
></textarea>
{#if note && !busy}
  <div class="note" class:danger={note.danger} style:left="{box.x}px" style:top="{Math.max(box.y + height, cover.y + cover.height) + 4}px">{note.text}</div>
{/if}

<style>
  .cover {
    position: absolute;
    pointer-events: none;
  }
  textarea {
    position: absolute;
    box-sizing: content-box;
    margin: 0;
    padding: 0;
    border: none;
    outline: 1px solid var(--accent);
    resize: none;
    overflow: hidden;
    white-space: pre-wrap;
  }
  .note {
    position: absolute;
    white-space: nowrap;
    font: 12px/1.3 system-ui, sans-serif;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg);
    box-shadow: var(--shadow);
    pointer-events: none;
  }
  .note.danger {
    color: var(--danger);
  }
</style>
