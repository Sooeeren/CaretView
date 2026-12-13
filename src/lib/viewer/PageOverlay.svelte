<script lang="ts" module>
  import type { TextLine } from '$lib/edit/textlines';
  import type { AnnotInfo, LinkInfo, MarkupSubtype, PdfRect, RGB } from '$lib/pdf/protocol';

  /** What the overlay asks the app to do; the app turns these into undoable edits. */
  export interface OverlayActions {
    markup(page: number, subtype: MarkupSubtype, rects: PdfRect[], opts?: { color?: RGB; openNote?: boolean }): void;
    followLink(link: LinkInfo): void;
    /** Copy text; with `withSource`, as a quotation with the document and page. */
    copy(text: string, withSource?: boolean): void;
    /** The mouse rests on an internal link (null when it leaves one), for a preview. */
    hoverLink?(link: LinkInfo | null, at: { x: number; y: number }): void;
    /** Right-click on a page: what is under the pointer, for the app's context menu. */
    context?(e: MouseEvent, hit: { page: number; annot?: AnnotInfo; link?: LinkInfo; line?: TextLine }): void;
    /** A text drag found no text (`rect`, user space): maybe a picture that needs Recognize Text. */
    noText?(page: number, rect: PdfRect): void;
  }
</script>

<script lang="ts">
  // Interaction layer over one rendered page: text selection, links, search hits,
  // annotation picking, and the marking tools. Everything is in view space (CSS px
  // inside the page); conversions go through coords.ts.
  import { tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { distanceTo, isMovable } from '$lib/edit/geometry';
  import { displaySize, pageRectToView, viewRectToPage, viewToPage } from '$lib/pdf/coords';
  import { caretAt, charUnder, dragReachesText, lineAt, lineRects, rectContains, rectsFromQuads, wordAt } from '$lib/pdf/text';
  import { TEXT_MARKUP } from '$lib/features';
  import { tools, rgbCss } from '$lib/tools.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import AnnotPopover from './AnnotPopover.svelte';
  import { clickCounter } from './clicks';

  let {
    doc,
    page,
    width,
    height,
    hand,
    actions,
  }: { doc: DocState; page: number; width: number; height: number; hand: boolean; actions: OverlayActions } = $props();

  let el: HTMLDivElement;
  const data = $derived(doc.pageData.get(page));
  const geo = $derived(data?.geometry);
  const scale = $derived(geo ? width / displaySize(geo).width : 1);
  const annots = $derived(doc.annots.get(page) ?? []);
  const tool = $derived(tools.active);
  const isMarkupTool = $derived((TEXT_MARKUP as readonly string[]).includes(tool));

  const toView = (r: PdfRect) => pageRectToView(geo!, r, scale);

  // ---- derived visuals ----------------------------------------------------------------

  const selectionRects = $derived.by(() => {
    const s = doc.selection;
    if (!s || s.page !== page || !data || s.end <= s.start) return [];
    return lineRects(data, s.start, s.end).map(toView);
  });

  const hits = $derived.by(() => {
    if (!data) return [];
    const out: { r: ReturnType<typeof toView>; current: boolean }[] = [];
    doc.search.matches.forEach((m, i) => {
      if (m.page !== page) return;
      for (const r of lineRects(data, m.start, m.start + m.length)) out.push({ r: toView(r), current: i === doc.search.current });
    });
    return out;
  });

  const linkAreas = $derived(
    data && tool === 'select' ? data.links.flatMap((l) => l.rects.map((r) => ({ link: l, r: toView(r) }))) : [],
  );

  const selected = $derived(
    doc.selectedAnnot?.page === page ? annots.find((a) => a.id === doc.selectedAnnot!.id) : undefined,
  );
  const selectedRect = $derived(selected && geo ? toView(selected.rect) : null);

  // ---- hit testing ------------------------------------------------------------------------

  function local(e: MouseEvent) {
    const b = el.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }

  function annotAt(x: number, y: number) {
    // Topmost first (last drawn). Drawings and outlines are hit on their strokes, so
    // text inside an empty rectangle can still be selected.
    const slop = 4 / scale;
    for (let i = annots.length - 1; i >= 0; i--) {
      const a = annots[i];
      if (a.spec && isMovable(a.spec)) {
        if (distanceTo(a.spec, x, y) <= slop) return a;
        continue;
      }
      const areas = a.quads.length ? rectsFromQuads(a.quads) : [a.rect];
      if (areas.some((r) => rectContains(r, x, y, 1))) return a;
    }
    return undefined;
  }

  function linkAt(x: number, y: number) {
    return data?.links.find((l) => l.rects.some((r) => rectContains(r, x, y)));
  }

  // ---- pointer interaction -----------------------------------------------------------------

  type Drag =
    | { kind: 'text'; anchor: number; x0: number; y0: number; moved: boolean; px: number; py: number; hit?: boolean }
    | { kind: 'area'; x0: number; y0: number; x1: number; y1: number };
  let drag = $state<Drag | null>(null);
  let cursor = $state('default');

  const countClick = clickCounter();

  /** Right-click: pick the annotation under the pointer (so the menu acts on it) and hand over. */
  function onContext(e: MouseEvent) {
    if (!data || !geo || !actions.context) return;
    const p = viewToPage(geo, local(e), scale);
    const annot = annotAt(p.x, p.y);
    if (annot && !doc.selectedGroup) {
      doc.selectedAnnot = { page, id: annot.id };
      doc.selection = null;
    }
    actions.context(e, { page, annot, link: linkAt(p.x, p.y) });
  }

  function onDown(e: PointerEvent) {
    // Edit Text: the content layer above owns the page, so no text selection here.
    if (hand || e.button !== 0 || !data || !geo || tool === 'edit_text') return;
    // In the Select tool a finger scrolls (see .touch-scroll), so leave its presses to
    // the browser; a tap is still handled on release.
    if (e.pointerType === 'touch' && tool === 'select') return;
    // Presses here are cancelled below, which would leave focus where it was: let go
    // of it, so a text box being edited is saved and shortcuts work again.
    // Only text fields: the scroller keeps focus, so PageDown and the arrows still work.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (focused.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName))) focused.blur();
    const v = local(e);
    const p = viewToPage(geo, v, scale);
    const clicks = countClick(e);
    doc.selectedAnnot = null;

    if (tool === 'area') return startArea(e, v);

    if (tool === 'select') {
      // Press on a drawing, shape, text box or picture: select it and drag right away.
      const hit = annotAt(p.x, p.y);
      if (hit?.spec && isMovable(hit.spec)) {
        e.preventDefault();
        doc.selection = null;
        doc.selectedGroup = null;
        if (clicks >= 2 && hit.subtype === 'freetext') {
          doc.selectedAnnot = null;
          doc.editText = { page, id: hit.id };
          return;
        }
        doc.selectedAnnot = { page, id: hit.id };
        tick().then(() => doc.moveStarters.get(page)?.(e));
        return;
      }
    }
    doc.selectedGroup = null;

    if (clicks >= 2 && tool === 'select') {
      // Double-click: word. Triple-click: line.
      const c = charUnder(data, p.x, p.y, 2);
      if (c >= 0) {
        const [s, en] = clicks === 2 ? wordAt(data, c) : lineAt(data, c);
        doc.selection = { page, start: s, end: en };
      }
      e.preventDefault();
      return;
    }

    if (clicks === 2 && isMarkupTool) {
      // Double-click: mark the whole word.
      const c = charUnder(data, p.x, p.y, 2);
      if (c >= 0 && !/\s/.test(data.text[c])) {
        const [s, en] = wordAt(data, c);
        drag = null;
        doc.selection = null;
        actions.markup(page, tool as MarkupSubtype, lineRects(data, s, en));
        e.preventDefault();
        return;
      }
    }

    const anchor = caretAt(data, p.x, p.y);
    const overText = charUnder(data, p.x, p.y, 3) >= 0;
    // Highlighting where there's no text falls back to an area highlight.
    if (tool === 'highlight' && !overText) return startArea(e, v);
    if (anchor < 0) {
      doc.selection = null;
      drag = { kind: 'text', anchor: 0, x0: v.x, y0: v.y, moved: false, px: p.x, py: p.y };
    } else {
      drag = { kind: 'text', anchor, x0: v.x, y0: v.y, moved: false, px: p.x, py: p.y };
      if (!e.shiftKey || doc.selection?.page !== page) doc.selection = null;
    }
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function startArea(e: PointerEvent, v: { x: number; y: number }) {
    doc.selection = null;
    drag = { kind: 'area', x0: v.x, y0: v.y, x1: v.x, y1: v.y };
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function onMove(e: PointerEvent) {
    if (!data || !geo) return;
    const v = local(e);
    if (!drag) {
      updateCursor(v);
      return hoverLink(e, v);
    }
    if (drag.kind === 'area') {
      drag.x1 = Math.max(0, Math.min(width, v.x));
      drag.y1 = Math.max(0, Math.min(height, v.y));
      return;
    }
    if (!drag.moved && Math.hypot(v.x - drag.x0, v.y - drag.y0) < 4) return;
    drag.moved = true;
    const p = viewToPage(geo, v, scale);
    const focus = caretAt(data, p.x, p.y);
    if (focus < 0) return;
    const start = Math.min(drag.anchor, focus);
    const end = Math.max(drag.anchor, focus);
    // A drag inside a picture (no text under it) selects nothing, not the nearest line.
    const reached = dragReachesText(data, start, end, drag.py, p.y);
    drag.hit ||= reached;
    doc.selection = reached ? { page, start, end } : null;
  }

  /** A finger tap in the Select tool: pick an annotation or follow a link. */
  function onTap(e: MouseEvent) {
    // Clicks bubbling up from the popover or toolbar are theirs, not taps on the page.
    if (e.target !== el) return;
    if (hand || tool !== 'select' || !data || !geo || (e as PointerEvent).pointerType !== 'touch') return;
    const p = viewToPage(geo, local(e), scale);
    const a = annotAt(p.x, p.y);
    doc.selection = null;
    doc.selectedGroup = null;
    doc.selectedAnnot = a ? { page, id: a.id } : null;
    const link = a ? undefined : linkAt(p.x, p.y);
    if (link) actions.followLink(link);
  }

  function onUp(e: PointerEvent) {
    const d = drag;
    drag = null;
    if (!d || !data || !geo) return;
    if (d.kind === 'area') {
      const r = { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), width: Math.abs(d.x1 - d.x0), height: Math.abs(d.y1 - d.y0) };
      if (r.width > 4 && r.height > 4) actions.markup(page, 'highlight', [viewRectToPage(geo, r, scale)], { color: tools.color('area') });
      return;
    }
    if (!d.moved) {
      // A click, not a drag: select an annotation or follow a link.
      if (tool === 'select') {
        const a = annotAt(d.px, d.py);
        if (a) {
          doc.selection = null;
          doc.selectedAnnot = { page, id: a.id };
          return;
        }
        const link = linkAt(d.px, d.py);
        if (link && !e.shiftKey) return actions.followLink(link);
      }
      if (!e.shiftKey) doc.selection = null;
      return;
    }
    if (!d.hit && actions.noText) {
      // Dragged over no text at all: if it was a picture, the app suggests Recognize Text.
      const v = local(e);
      const r = { x: Math.min(d.x0, v.x), y: Math.min(d.y0, v.y), width: Math.abs(v.x - d.x0), height: Math.abs(v.y - d.y0) };
      actions.noText(page, viewRectToPage(geo, r, scale));
    }
    const s = doc.selection;
    if (isMarkupTool && s && s.page === page && s.end > s.start) {
      actions.markup(page, tool as MarkupSubtype, lineRects(data, s.start, s.end));
      doc.selection = null;
    }
  }

  function hoverLink(e: PointerEvent, v: { x: number; y: number }) {
    if (!actions.hoverLink || !geo) return;
    const p = viewToPage(geo, v, scale);
    const link = e.pointerType === 'mouse' && tool === 'select' && !hand ? linkAt(p.x, p.y) : undefined;
    actions.hoverLink(link?.page !== undefined ? link : null, { x: e.clientX, y: e.clientY });
  }

  function updateCursor(v: { x: number; y: number }) {
    if (hand || !geo || !data) return;
    if (tool === 'area') return void (cursor = 'crosshair');
    const p = viewToPage(geo, v, scale);
    if (tool === 'select' && (linkAt(p.x, p.y) || annotAt(p.x, p.y))) return void (cursor = 'pointer');
    if (charUnder(data, p.x, p.y, 2) >= 0) return void (cursor = 'text');
    cursor = tool === 'highlight' ? 'crosshair' : 'default';
  }

  // ---- selection toolbar ----------------------------------------------------------------------

  const toolbarPos = $derived.by(() => {
    if (drag || tool !== 'select' || !selectionRects.length) return null;
    const first = selectionRects[0];
    const last = selectionRects[selectionRects.length - 1];
    const above = first.y > 48;
    return above
      ? { x: Math.min(Math.max(first.x, 0), width - 260), y: first.y - 44 }
      : { x: Math.min(Math.max(last.x, 0), width - 260), y: last.y + last.height + 8 };
  });

  function markSelection(subtype: MarkupSubtype, openNote = false) {
    const s = doc.selection;
    if (!s || !data) return;
    actions.markup(page, subtype, lineRects(data, s.start, s.end), { color: tools.color(subtype), openNote });
    doc.selection = null;
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div
  class="overlay"
  class:passthrough={hand}
  class:touch-scroll={tool === 'select'}
  bind:this={el}
  style:cursor={hand ? undefined : cursor}
  onclick={onTap}
  oncontextmenu={onContext}
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerleave={(e) => actions.hoverLink?.(null, { x: e.clientX, y: e.clientY })}
  onpointerup={onUp}
  onpointercancel={() => (drag = null)}
>
  {#if geo}
    {#each hits as h, i (i)}
      <div class="hit" class:current={h.current} style:left="{h.r.x}px" style:top="{h.r.y}px" style:width="{h.r.width}px" style:height="{h.r.height}px"></div>
    {/each}

    {#each selectionRects as r, i (i)}
      <div class="sel" style:left="{r.x}px" style:top="{r.y}px" style:width="{r.width}px" style:height="{r.height}px"></div>
    {/each}

    {#each linkAreas as l, i (i)}
      <div
        class="link"
        title={l.link.uri ?? `Go to page ${(l.link.page ?? 0) + 1}`}
        style:left="{l.r.x}px"
        style:top="{l.r.y}px"
        style:width="{l.r.width}px"
        style:height="{l.r.height}px"
      ></div>
    {/each}

    {#if selectedRect}
      <div
        class="annot-selected"
        style:left="{selectedRect.x - 3}px"
        style:top="{selectedRect.y - 3}px"
        style:width="{selectedRect.width + 6}px"
        style:height="{selectedRect.height + 6}px"
      ></div>
    {/if}

    {#if drag?.kind === 'area'}
      <div
        class="area"
        style:left="{Math.min(drag.x0, drag.x1)}px"
        style:top="{Math.min(drag.y0, drag.y1)}px"
        style:width="{Math.abs(drag.x1 - drag.x0)}px"
        style:height="{Math.abs(drag.y1 - drag.y0)}px"
        style:background={rgbCss(tools.color('area'), 0.45)}
      ></div>
    {/if}

    {#if toolbarPos}
      <div class="seltools" style:left="{toolbarPos.x}px" style:top="{toolbarPos.y}px" onpointerdown={(e) => e.stopPropagation()} role="toolbar" tabindex="-1">
        <button title="Copy (Ctrl+C)" onclick={() => actions.copy(doc.selectedText())}><Icon name="copy" size={16} /></button>
        <button title="Copy with source (Ctrl+Shift+C)" onclick={() => actions.copy(doc.selectedText(), true)}><Icon name="quote" size={16} /></button>
        <span class="sep"></span>
        <button title="Highlight" onclick={() => markSelection('highlight')}>
          <Icon name="highlight" size={16} /><i class="swatch" style:background={rgbCss(tools.color('highlight'))}></i>
        </button>
        <button title="Underline" onclick={() => markSelection('underline')}><Icon name="underline" size={16} /></button>
        <button title="Strikeout" onclick={() => markSelection('strikeout')}><Icon name="strike" size={16} /></button>
        <button title="Squiggly" onclick={() => markSelection('squiggly')}><Icon name="squiggly" size={16} /></button>
        <span class="sep"></span>
        <button title="Highlight and add a note" onclick={() => markSelection('highlight', true)}><Icon name="comments" size={16} /></button>
      </div>
    {/if}

    {#if selected && selectedRect}
      {#key selected.id}
        <AnnotPopover {doc} annot={selected} anchor={selectedRect} pageWidth={width} pageHeight={height} />
      {/key}
    {/if}
  {/if}
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    touch-action: none;
  }
  /* A finger scrolls the document instead of selecting. */
  .overlay.touch-scroll {
    touch-action: pan-x pan-y;
  }
  .overlay.passthrough {
    pointer-events: none;
  }
  .sel {
    position: absolute;
    background: rgb(56 128 255 / 0.3);
    pointer-events: none;
    mix-blend-mode: multiply;
  }
  .hit {
    position: absolute;
    background: rgb(255 200 0 / 0.45);
    pointer-events: none;
    mix-blend-mode: multiply;
    border-radius: 1px;
  }
  .hit.current {
    background: rgb(255 120 0 / 0.55);
    outline: 2px solid rgb(255 120 0 / 0.9);
  }
  .link {
    position: absolute;
    pointer-events: none;
  }
  .annot-selected {
    position: absolute;
    border: 1.5px solid var(--accent);
    border-radius: 3px;
    pointer-events: none;
  }
  .area {
    position: absolute;
    border: 1px dashed rgb(0 0 0 / 0.35);
    mix-blend-mode: multiply;
    pointer-events: none;
  }
  .seltools {
    position: absolute;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 1px;
    padding: 4px;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    cursor: default;
  }
  .seltools button {
    position: relative;
    display: grid;
    place-items: center;
    width: 30px;
    height: 28px;
    border: 0;
    border-radius: 4px;
    background: none;
    cursor: default;
  }
  .seltools button:hover {
    background: var(--chrome-2);
  }
  .seltools .sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--border);
  }
  .swatch {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 3px;
    height: 3px;
    border-radius: 2px;
  }
</style>
