<script lang="ts" module>
  // "No editable text" is said once per page per document, not on every visit.
  const told = new WeakMap<object, Set<number>>();
</script>

<script lang="ts">
  // The Edit Text tool's layer: outlines the page's editable text lines on hover and
  // selects one on click. The inline editor opens on the selected line with a
  // double-click, Enter, F2 or by just typing.
  // It sits above the text layer and only takes pointer input while the tool is active,
  // so every other tool sees the page as before. That also keeps EditLayer inert for
  // this tool: it ignores unknown tool ids, and this layer sits on top of it anyway.
  import type { DocState } from '$lib/doc.svelte';
  import { displaySize, pageRectToView, viewToPage, type Point } from '$lib/pdf/coords';
  import { lineAt, type TextLine } from '$lib/edit/textlines';
  import { tools } from '$lib/tools.svelte';
  import type { OverlayActions } from './PageOverlay.svelte';
  import TextLineEditor, { type Saved } from './TextLineEditor.svelte';

  let {
    doc,
    page,
    width,
    height,
    hand,
    flash,
    context,
  }: {
    doc: DocState;
    page: number;
    width: number;
    height: number;
    hand: boolean;
    flash?: (message: string) => void;
    /** The page's context menu (this layer covers PageOverlay, so right-clicks arrive here). */
    context?: OverlayActions['context'];
  } = $props();

  let el: HTMLDivElement;
  const geo = $derived(doc.pageData.get(page)?.geometry);
  const scale = $derived(geo ? width / displaySize(geo).width : 1);
  const active = $derived(!hand && tools.active === 'edit_text');
  const cache = $derived(doc.textLines.get(page));
  const lines = $derived(cache?.lines ?? []);

  let hover = $state<TextLine | null>(null);

  // Edits and relayouts drop the cached lines and nothing reloads them, and a load can
  // finish without filling the cache when the page changed meanwhile. So ask again
  // whenever the cache is missing, and always read it back from the doc.
  $effect(() => {
    if (!active || !geo || cache) return;
    doc.ensureTextLines(page);
  });

  // A page without text objects (a scan, say) has nothing to edit: say so once.
  $effect(() => {
    if (!active || !cache || cache.lines.length) return;
    let pages = told.get(doc);
    if (!pages) told.set(doc, (pages = new Set()));
    if (pages.has(page)) return;
    pages.add(page);
    flash?.('No editable text on this page');
  });

  // Leaving the tool drops the selection; so does a change that removed the line.
  $effect(() => {
    if (!active && doc.selectedLine?.page === page) doc.selectedLine = null;
  });
  $effect(() => {
    if (!cache || !active) hover = null;
  });

  const viewRect = (l: TextLine) => pageRectToView(geo!, l.bounds, scale);

  const selected = $derived.by(() => {
    const s = doc.selectedLine;
    if (!active || s?.page !== page) return null;
    return lines.find((l) => l.runIds[0] === s.runIds[0]) ?? null;
  });

  /** The pointer's position on the page, in PDF points. */
  function pointOf(e: PointerEvent | MouseEvent): Point | undefined {
    if (!geo) return undefined;
    const b = el.getBoundingClientRect();
    return viewToPage(geo, { x: e.clientX - b.left, y: e.clientY - b.top }, scale);
  }

  function lineUnder(e: PointerEvent | MouseEvent) {
    const p = pointOf(e);
    return p && lineAt(lines, p.x, p.y);
  }

  function onMove(e: PointerEvent) {
    // lineAt is the only per-move work; assign only on change so nothing re-renders.
    const l = lineUnder(e) ?? null;
    if (l !== hover) hover = l;
  }

  /**
   * The open editor. It keeps its own line object: a click elsewhere picks another line
   * while this one's commit is still on its way, and the editor must not follow it.
   */
  // Raw: the line is cached data, not something to deep-proxy on every open.
  let editing = $state.raw<{ line: TextLine; initial: string } | null>(null);

  // While an edit on this page is with the worker (and until the page's lines are read
  // again), every line object on hand is stale: its runIds and texts describe the page
  // before the edit. So nothing opens then. Clicks and open requests are remembered by
  // page position and replayed on the fresh lines once the edit has settled.
  let settling = false;
  /** Where the last pick during settling landed (undefined: none happened). */
  let queuedPick: Point | undefined;
  /** An open asked for during settling: text typed so far to append ('' for Enter/F2/double-click). */
  let queuedOpen: string | null = null;
  let gone = false;
  $effect(() => () => (gone = true));

  $effect(() => {
    if (!active || !geo) editing = null;
  });

  function open(l: TextLine, initial: string) {
    editing = { line: l, initial };
  }

  function closeEditor(which: { line: TextLine }) {
    if (editing === which) editing = null;
  }

  function select(l: TextLine | undefined) {
    doc.selection = null;
    doc.selectedAnnot = null;
    doc.selectedGroup = null;
    doc.selectedLine = l ? { page, runIds: [...l.runIds] } : null;
  }

  /** An editor's commit started: hold opens until it settles and the lines are current. */
  async function onSaving(done: Promise<Saved>) {
    settling = true;
    queuedPick = undefined;
    queuedOpen = null;
    const { ok, index } = await done;
    // An applied edit dropped the page's lines; wait for them to be read again.
    if (ok) await doc.ensureTextLines(page);
    settling = false;
    // Casts: TypeScript keeps the narrowing from before the awaits; picks and keys change these meanwhile.
    const pickAt = queuedPick as Point | undefined;
    const openWith = queuedOpen as string | null;
    queuedPick = undefined;
    queuedOpen = null;
    if (gone || !active) return;
    // A selection made meanwhile on another page wins.
    if (doc.selectedLine && doc.selectedLine.page !== page) return;
    const fresh = doc.textLines.get(page)?.lines ?? [];
    let line: TextLine | undefined;
    if (pickAt) {
      // The user clicked during the commit: what's under that spot now.
      line = lineAt(fresh, pickAt.x, pickAt.y);
      select(line);
    } else if (ok) {
      // The edited line, found by its new object (it may have merged with a neighbour).
      line = index === null ? undefined : fresh.find((x) => x.runIds.includes(index));
      select(line);
    } else {
      // Refused: the page and its lines are as they were, selection included.
      const s = doc.selectedLine;
      line = s ? fresh.find((x) => x.runIds[0] === s.runIds[0]) : undefined;
    }
    if (openWith !== null && line) open(line, line.text + openWith);
  }

  function pick(l: TextLine | undefined, at: Point | undefined) {
    if (settling) queuedPick = at;
    select(l);
  }

  /** A finger that went down: selects on release if it stayed put, else it scrolled. */
  let touch: { id: number; x: number; y: number } | null = null;

  function onUp(e: PointerEvent) {
    const t = touch;
    touch = null;
    if (!t || t.id !== e.pointerId || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 6) return;
    pick(lineUnder(e), pointOf(e));
  }

  function onContext(e: MouseEvent) {
    const l = lineUnder(e);
    pick(l, pointOf(e));
    context?.(e, { page, line: l });
  }

  function onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch') {
      // Leave touch to the browser so a finger still scrolls; a tap selects on release.
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    // Let go of a field that still has focus, so its edit is saved before the click lands.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (focused.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName))) focused.blur();
    pick(lineUnder(e), pointOf(e));
    e.preventDefault();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || doc.selectedLine?.page !== page) return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    doc.selectedLine = null;
  }

  function onDouble(e: MouseEvent) {
    const at = pointOf(e);
    if (settling) {
      // The lines on hand are stale; open on whatever is at this spot once they're fresh.
      queuedPick = at;
      queuedOpen = '';
      return;
    }
    const l = lineUnder(e);
    if (!l) return;
    pick(l, at);
    open(l, l.text);
  }

  // Keys focused controls (buttons, menus, dialogs) act on themselves.
  const OWN_KEYS = 'input, textarea, select, button, a[href], [contenteditable], dialog, [role="dialog"], [role="menu"], [role="listbox"]';

  /**
   * Enter or F2 opens the editor on the selected line; so does typing a character, which
   * lands at the end of the line's text. Runs in the capture phase so the key reaches
   * here before the app's single-letter tool shortcuts.
   */
  function onKeyCapture(e: KeyboardEvent) {
    if (!active || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (!settling && (editing || !selected)) return;
    if (e.target instanceof Element && e.target.closest(OWN_KEYS)) return;
    let typed: string;
    if (e.key === 'Enter' || e.key === 'F2') typed = '';
    // Space stays the hold-to-pan key.
    else if (e.key.length === 1 && e.key !== ' ') typed = e.key;
    else return;
    e.preventDefault();
    e.stopPropagation();
    // Typing on right after a commit: keep the keys and open once the lines are fresh.
    if (settling) queuedOpen = (queuedOpen ?? '') + typed;
    else open(selected!, selected!.text + typed);
  }
</script>

<svelte:window onkeydown={onKey} onkeydowncapture={onKeyCapture} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="content"
  class:active
  class:over={!!hover}
  bind:this={el}
  style:width="{width}px"
  style:height="{height}px"
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={() => (touch = null)}
  oncontextmenu={onContext}
  ondblclick={onDouble}
  onpointerleave={() => (hover = null)}
>
  {#if active && geo}
    {#if editing}
      {@const ed = editing}
      <TextLineEditor
        line={ed.line}
        initial={ed.initial}
        {page}
        {scale}
        {geo}
        {doc}
        {flash}
        onclose={() => closeEditor(ed)}
        onsaving={onSaving}
      />
    {:else}
      {#if hover && hover !== selected}
        {@const r = viewRect(hover)}
        <div class="outline hover" style:left="{r.x}px" style:top="{r.y}px" style:width="{r.width}px" style:height="{r.height}px"></div>
      {/if}
      {#if selected}
        {@const r = viewRect(selected)}
        <div class="outline picked" style:left="{r.x}px" style:top="{r.y}px" style:width="{r.width}px" style:height="{r.height}px"></div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .content {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .content.active {
    pointer-events: auto;
    touch-action: pan-x pan-y;
    cursor: default;
  }
  .content.active.over {
    cursor: text;
  }
  .outline {
    position: absolute;
    box-sizing: border-box;
    pointer-events: none;
    border: 1px solid var(--accent);
  }
  .outline.hover {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .outline.picked {
    border-width: 2px;
  }
</style>
