<script lang="ts" module>
  // One shared canvas for measuring text: the input grows with what's typed.
  let measurer: CanvasRenderingContext2D | null = null;
  function measure(font: string, text: string): number {
    measurer ??= document.createElement('canvas').getContext('2d');
    if (!measurer) return 0;
    measurer.font = font;
    return measurer.measureText(text).width;
  }

  /** How a commit ended. */
  export interface Saved {
    ok: boolean;
    index: number | null;
  }
</script>

<script lang="ts">
  // In-place editor for one line of page text (Edit Text tool). It only shows the new
  // text over the page while typing; the PDF changes once, on commit, as one undoable
  // setLineText edit. The old text stays on the page bitmap under a patch of the
  // sampled paper colour.
  import { onMount, tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { pageRectToView, pageToView, type PageGeometry } from '$lib/pdf/coords';
  import type { RGB } from '$lib/pdf/protocol';
  import { outsideWinAnsi, planFont, standardFontFor, type FontPlan } from '$lib/edit/fontplan';
  import { planLineEdit, wholeLine } from '$lib/edit/lineedit';
  import { escapeMarkup, parseMarkup, styled, toggleMarker } from '$lib/edit/markup';
  import { editedIndex } from '$lib/edit/linestyle';
  import { sampleBackground } from '$lib/edit/pagebg';
  import type { TextLine } from '$lib/edit/textlines';

  let {
    line,
    page,
    scale,
    geo,
    doc,
    onclose,
    initial,
    flash,
    onsaving,
  }: {
    line: TextLine;
    page: number;
    scale: number;
    geo: PageGeometry;
    doc: DocState;
    onclose: () => void;
    /** Starting text (the line's text, plus a typed key when typing opened the editor). */
    initial?: string;
    flash?: (message: string) => void;
    /**
     * Called as a commit starts, with a promise that settles once it is over (the edit
     * refused, or applied and painted): whether it applied, and the new text object's
     * index (null when the line was deleted or nothing applied). Lets the parent hold
     * back other opens until the page's lines are current again.
     */
    onsaving?: (done: Promise<Saved>) => void;
  } = $props();

  // Fixed for the editor's life: it edits the line as it was when it opened. The field takes
  // inline markup (**bold**, *italic*, `code`, see markup.ts), so page text that would read
  // as markup is shown escaped.
  // svelte-ignore state_referenced_locally
  const start = escapeMarkup(line.text);
  // svelte-ignore state_referenced_locally
  let value = $state(initial === undefined ? start : initial.startsWith(line.text) ? start + initial.slice(line.text.length) : initial);
  const parsed = $derived(parseMarkup(value));
  const marked = $derived(styled(parsed.spans));
  // svelte-ignore state_referenced_locally
  const openCache = doc.textLines.get(page);
  // svelte-ignore state_referenced_locally
  const known = openCache?.knownChars.get(line.font.name) ?? new Set<string>();
  // Bold and italic for the whole line (Ctrl+B, Ctrl+I), applied with the text on commit.
  // svelte-ignore state_referenced_locally
  let bold = $state(line.bold);
  // svelte-ignore state_referenced_locally
  let italic = $state(line.italic);
  const restyled = $derived(bold !== line.bold || italic !== line.italic);
  const changed = $derived(value !== start || restyled);

  let input: HTMLInputElement;
  let bg = $state<RGB | null>(null);
  /** Set once the editor has committed or cancelled, so a later blur does nothing. */
  let finished = false;
  /** Set once the parent was told (or took the editor down), so onclose runs at most once. */
  let closed = false;
  /** The commit's outcome once known, and what settles the promise given to onsaving. */
  let saved: Saved | null = null;
  let settle: ((s: Saved) => void) | null = null;
  let paintTimer: ReturnType<typeof setTimeout> | undefined;
  /** A commit is on its way to the worker; the editor stays up (read-only) meanwhile. */
  let busy = $state(false);
  /** The text is blank and Enter was pressed once: the next Enter deletes the line. */
  let armed = $state(false);
  /** Close once the page bitmap with the edit is on screen (else the old text flashes back). */
  let paintedAt = $state<number | null>(null);

  // Cheap (a set lookup per character), so it runs on every keystroke. Turning off the font's
  // own bold or italic face takes a standard font, as the worker does.
  const plan = $derived.by((): FontPlan => {
    // Code is set in Courier, which only has WinAnsi; the rest goes in the line's font.
    const code = parsed.spans.filter((sp) => sp.code).map((sp) => sp.text).join('');
    const rest = parsed.spans.filter((sp) => !sp.code).map((sp) => sp.text).join('');
    const badCode = outsideWinAnsi(code);
    if (badCode.length) return { kind: 'unsupported', chars: badCode };
    const face = { ...line.font, bold: line.font.bold && bold, italic: line.font.italic && italic };
    if (face.bold === line.font.bold && face.italic === line.font.italic) return planFont(line.font, rest, known);
    const bad = outsideWinAnsi(rest);
    return bad.length ? { kind: 'unsupported', chars: bad } : { kind: 'standard', font: standardFontFor(face) };
  });
  const note = $derived(
    armed
      ? { text: 'Press Enter again to delete this line', danger: false }
      : plan.kind === 'unsupported'
        ? { text: `Can't use: ${plan.chars.join(' ')}`, danger: true }
        : plan.kind === 'standard'
          ? { text: `Uses ${plan.font} for this line`, danger: false }
          : marked
            ? { text: 'Bold, italic and code are applied on Enter', danger: false }
            : null,
  );

  // ---- placement (all PDF -> view maths through coords.ts) ----------------------------

  const rect = $derived(pageRectToView(geo, line.bounds, scale));
  const origin = $derived(pageToView(geo, line.baseline, scale));
  /** Direction of the baseline on screen: 0 for ordinary text on an upright page, a quarter
   *  turn per step of /Rotate (checked against PDFium in rotated.test.ts). */
  const angle = $derived.by(() => {
    const ahead = pageToView(geo, { x: line.baseline.x + Math.cos(line.angle), y: line.baseline.y + Math.sin(line.angle) }, scale);
    const a = Math.atan2(ahead.y - origin.y, ahead.x - origin.x);
    return Math.abs(a) < 0.01 ? 0 : a;
  });
  const size = $derived(line.fontSize * scale);
  const f = $derived(line.font);
  const family = $derived(f.serif ? "'Times New Roman', serif" : f.mono ? "'Courier New', monospace" : 'Arial, Helvetica, sans-serif');
  const cssFont = $derived(`${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${family}`);
  // Where the baseline sits in a line-height: 1 box, as a share of the font size (from the
  // fonts' ascent and descent). Lets the input sit on the PDF's baseline instead of centring.
  const ascent = $derived(f.mono ? 0.77 : 0.84);
  /** The old line's length along its baseline: the editor never gets narrower than this. */
  const minWidth = $derived.by(() => {
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    let far = 0;
    for (const [x, y] of [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]])
      far = Math.max(far, (x - origin.x) * ux + (y - origin.y) * uy);
    return far;
  });
  const width = $derived(Math.max(minWidth, measure(cssFont, value) + 2));
  const rgb = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

  /** Paper colour under the line, read once from the page canvas (never per keystroke). */
  function sample(): RGB {
    const pageEl = input.closest('.page');
    const canvas = pageEl?.querySelector<HTMLCanvasElement>(':scope > canvas:not(.tile)');
    if (!canvas || !canvas.width || !canvas.clientWidth) return [255, 255, 255];
    const k = canvas.width / canvas.clientWidth;
    // A little outside the glyph bounds (outline boxes), so the border misses the ink.
    const pad = 2;
    const x0 = Math.max(0, Math.floor(rect.x * k) - pad);
    const y0 = Math.max(0, Math.floor(rect.y * k) - pad);
    const x1 = Math.min(canvas.width, Math.ceil((rect.x + rect.width) * k) + pad);
    const y1 = Math.min(canvas.height, Math.ceil((rect.y + rect.height) * k) + pad);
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
    input.focus();
    input.setSelectionRange(value.length, value.length);
    return () => {
      // Taken down by the parent (page scrolled out of the rendered range, tool switched,
      // layout reset): no blur arrives, so don't lose what was typed.
      if (!finished) saveOnTeardown();
      // No late onclose that could close a newer editor.
      finished = true;
      closed = true;
      clearTimeout(paintTimer);
      // A commit waiting for the repaint is over as far as the parent is concerned; one
      // still with the worker settles when it returns (see commit).
      if (saved) settle?.(saved);
    };
  });

  /**
   * Teardown without blur. Commits the text if it changed, can be saved and the page is still
   * the one it was read from; a change that can't be saved is reported, never dropped silently.
   */
  function saveOnTeardown() {
    if (!changed) return;
    const fresh = doc.textLines.get(page) === openCache;
    if (fresh && parsed.plain.trim() && plan.kind !== 'unsupported') {
      void doc.edit('Edit text', op());
    } else {
      flash?.('Edit cancelled');
    }
  }

  /**
   * The edit for `text`. Only the runs whose words changed are rewritten, so the rest of the
   * line keeps its exact spacing; a bold or italic change restyles the whole line. The worker
   * checks each run's text exactly, so `expect` has the runs' own texts (not line.text, which
   * has spaces inferred between runs).
   */
  const op = (remove = false) => {
    const { plain, spans } = remove ? { plain: '', spans: [] } : parsed;
    const style = { ...(bold !== line.bold ? { bold } : {}), ...(italic !== line.italic ? { italic } : {}) };
    const e = restyled ? wholeLine(line, plain, spans) : (planLineEdit(line, plain, spans) ?? wholeLine(line, plain, spans));
    return { type: 'setLineText' as const, page, ...e, ...(restyled ? { style } : {}) };
  };

  // Something else changed the page (an undo, another edit): this line may be gone.
  $effect(() => {
    if (busy || doc.textLines.get(page) === openCache) return;
    // The typed text was meant for the old page; say so rather than dropping it silently.
    if (!finished && changed) flash?.('Edit cancelled: the page changed');
    cancel();
  });

  $effect(() => {
    if (paintedAt !== null && (doc.painted.get(page) ?? 0) !== paintedAt) done();
  });

  // ---- commit and cancel ----------------------------------------------------------------

  /** Tell the parent once. */
  function close() {
    if (closed) return;
    closed = true;
    onclose();
  }

  /** A commit is over: settle the parent's promise, then close. */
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
      // Nothing this font can show would come out right: never save it.
      if (how === 'blur') {
        flash?.(`Can't use: ${plan.chars.join(' ')}`);
        cancel();
      }
      return;
    }
    if (!parsed.plain.trim()) {
      // Deleting a whole line takes a deliberate second Enter, never a stray click away.
      if (how === 'blur') return cancel();
      if (!armed) return void (armed = true);
      return void commit(true);
    }
    void commit(false);
  }

  async function commit(remove: boolean) {
    finished = true;
    busy = true;
    // Keys typed while the edit is on its way go to the parent (which queues them), not to
    // this read-only field.
    input.blur();
    onsaving?.(new Promise<Saved>((res) => (settle = res)));
    const painted = doc.painted.get(page) ?? 0;
    // doc.edit reports a refusal itself and resolves false.
    const edit = op(remove);
    const ok = await doc.edit('Edit text', edit);
    saved = { ok, index: ok && edit.text ? editedIndex(edit.runIds) : null };
    // Refused, or the editor is already gone: nothing to wait for on screen.
    if (!ok || closed) return done();
    paintedAt = painted;
    // In case no repaint is reported (page scrolled away), don't hang on.
    paintTimer = setTimeout(done, 1500);
  }

  function onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (mod && (e.key === 'b' || e.key === 'B' || e.key === 'i' || e.key === 'I')) {
      // Never the app's shortcuts or the WebView's own (Ctrl+I opens nothing useful here).
      e.preventDefault();
      e.stopPropagation();
      if (busy) return;
      const isBold = e.key.toLowerCase() === 'b';
      const from = input.selectionStart ?? 0;
      const to = input.selectionEnd ?? from;
      if (to > from) {
        // A selection: mark just that stretch (**…** or *…*), or unmark it.
        const t = toggleMarker(value, from, to, isBold ? '**' : '*');
        value = t.value;
        void tick().then(() => input.setSelectionRange(t.start, t.end));
      } else if (isBold) bold = !bold;
      else italic = !italic;
      armed = false;
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      submit('enter');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }

  function onBlur() {
    // Switching to another window isn't leaving the editor: the field gets focus back.
    if (!document.hasFocus()) return;
    submit('blur');
  }
</script>

<div
  class="cover"
  style:left="{rect.x - 1}px"
  style:top="{rect.y - 1}px"
  style:width="{rect.width + 2}px"
  style:height="{rect.height + 2}px"
  style:background={bg ? rgb(bg) : 'transparent'}
></div>
<div
  class="editor"
  style:left="{origin.x}px"
  style:top="{origin.y}px"
  style:transform={angle ? `rotate(${angle}rad)` : null}
>
  <!-- svelte-ignore a11y_autofocus -->
  <input
    bind:this={input}
    bind:value
    oninput={() => (armed = false)}
    onkeydown={onKey}
    onblur={onBlur}
    onpointerdown={(e) => e.stopPropagation()}
    ondblclick={(e) => e.stopPropagation()}
    oncontextmenu={(e) => e.stopPropagation()}
    readonly={busy}
    spellcheck="false"
    autocomplete="off"
    aria-label="Edit text"
    style:top="{-ascent * size}px"
    style:height="{size}px"
    style:width="{width}px"
    style:font-family={family}
    style:font-size="{size}px"
    style:font-weight={bold ? 'bold' : 'normal'}
    style:font-style={italic ? 'italic' : 'normal'}
    style:color={rgb(line.color)}
    style:background={bg ? rgb(bg) : 'transparent'}
  />
  {#if note && !busy}
    <div class="note" class:danger={note.danger} style:top="{(1 - ascent) * size + 3}px">{note.text}</div>
  {/if}
</div>

<style>
  .cover {
    position: absolute;
    pointer-events: none;
  }
  .editor {
    position: absolute;
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }
  input {
    position: absolute;
    left: 0;
    box-sizing: content-box;
    margin: 0;
    padding: 0;
    border: none;
    outline: 1px solid var(--accent);
    line-height: 1;
    min-width: 0;
  }
  .note {
    position: absolute;
    left: 0;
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
