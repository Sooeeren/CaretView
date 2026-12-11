<script lang="ts" module>
  import { StyleChain } from '$lib/edit/linestyle';
  // "No editable text" is said once per page per document, not on every visit.
  const told = new WeakMap<object, Set<number>>();
  // The locked-document message is said once per document per time the tool is picked up.
  const toldLocked = new WeakSet<object>();
  // One style chain per document: which restyle continues which, for undo merging.
  const chains = new WeakMap<object, StyleChain>();
</script>

<script lang="ts">
  // The Edit Text tool's layer: outlines the page's editable text lines on hover and
  // selects one on click. The inline editor opens on the selected line with a
  // double-click, Enter, F2 or by just typing.
  // A click that hits no text line picks the image or drawing under it instead, which then
  // gets a box and corner handles like an annotation: drag to move, corners to resize,
  // Delete to remove. Each of those is one object op through the undo history.
  // It sits above the text layer and only takes pointer input while the tool is active,
  // so every other tool sees the page as before. That also keeps EditLayer inert for
  // this tool: it ignores unknown tool ids, and this layer sits on top of it anyway.
  import { untrack } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import type { EditOp, PageObjectInfo, PdfRect } from '$lib/pdf/protocol';
  import { displaySize, pageRectToView, pageToView, viewToPage, type Point, type Rect } from '$lib/pdf/coords';
  import { resizeFromCorner } from '$lib/edit/geometry';
  import { lineAt, type TextLine } from '$lib/edit/textlines';
  import { tools } from '$lib/tools.svelte';
  import type { OverlayActions } from './PageOverlay.svelte';
  import TextLineEditor, { type Saved } from './TextLineEditor.svelte';
  import ParagraphEditor from './ParagraphEditor.svelte';
  import NewTextEditor from './NewTextEditor.svelte';
  import { standardFontFor, type StandardFont } from '$lib/edit/fontplan';
  import type { RGB } from '$lib/pdf/protocol';
  import { findParagraphs, paragraphOf, type Paragraph } from '$lib/edit/paragraphs';
  import type { LineActions } from '$lib/doc.svelte';
  import type { LineStyle } from '$lib/pdf/protocol';
  import { planFont } from '$lib/edit/fontplan';
  import { editedIndex, pendingApplies } from '$lib/edit/linestyle';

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
  const wanted = $derived(!hand && tools.active === 'edit_text');
  // A document that forbids changes gets an inert layer: it takes no pointer input and
  // opens nothing, so every pick, open, drag and delete is ignored in one place.
  const locked = $derived(wanted && !doc.canEditContent);
  const active = $derived(wanted && doc.canEditContent);
  const cache = $derived(doc.textLines.get(page));
  const lines = $derived(cache?.lines ?? []);

  const objects = $derived(doc.pageObjects.get(page));

  let hover = $state<TextLine | null>(null);
  let hoverObj = $state.raw<PageObjectInfo | null>(null);

  // Edits and relayouts drop the cached lines and nothing reloads them, and a load can
  // finish without filling the cache when the page changed meanwhile. So ask again
  // whenever the cache is missing, and always read it back from the doc.
  $effect(() => {
    if (!active || !geo || cache) return;
    doc.ensureTextLines(page);
  });
  // The same for images and drawings.
  $effect(() => {
    if (!active || !geo || objects) return;
    doc.ensurePageObjects(page);
  });

  // Say why nothing responds, once each time the tool is picked up.
  $effect(() => {
    if (!wanted) return void toldLocked.delete(doc);
    if (!locked || toldLocked.has(doc)) return;
    toldLocked.add(doc);
    flash?.("This document doesn't allow changing its content");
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
    if (!active && doc.selectedObject?.page === page) doc.selectedObject = null;
    // Leaving the tool mid-drag (Esc does) must not commit the drag on release.
    if (!active) untrack(cancelDrag);
  });
  $effect(() => {
    if (!cache || !active) hover = null;
    if (!objects || !active) hoverObj = null;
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

  /** The topmost image or drawing whose box holds the point: the last one in content order. */
  function objectAt(list: PageObjectInfo[] | undefined, p: Point | undefined): PageObjectInfo | undefined {
    if (!list || !p) return undefined;
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i].bounds;
      if (p.x >= b.left && p.x <= b.right && p.y >= b.bottom && p.y <= b.top) return list[i];
    }
    return undefined;
  }

  function onMove(e: PointerEvent) {
    if (drag) return dragMove(e);
    // Hit tests are the only per-move work; assign only on change so nothing re-renders.
    const p = pointOf(e);
    const l = (p && lineAt(lines, p.x, p.y)) ?? null;
    if (l !== hover) hover = l;
    const o = l ? null : (objectAt(objects, p) ?? null);
    if (o !== hoverObj) hoverObj = o;
  }

  /**
   * The open editor. It keeps its own line object: a click elsewhere picks another line
   * while this one's commit is still on its way, and the editor must not follow it.
   */
  // Raw: the line is cached data, not something to deep-proxy on every open.
  let editing = $state.raw<{ line: TextLine; initial: string } | null>(null);
  /** New text being typed at an empty spot (double-click), with the look it will get. */
  let adding = $state.raw<{ at: Point; look: { font: StandardFont; size: number; color: RGB } } | null>(null);
  /** The open paragraph editor (Edit Paragraph), the same way. */
  let editingPara = $state.raw<{ para: Paragraph } | null>(null);
  // Paragraphs are inferred for level text on upright pages only (paragraphs.ts).
  const paragraphs = $derived(geo && geo.rotation === 0 ? findParagraphs(lines) : []);

  // While an edit on this page is with the worker (and until the page's lines are read
  // again), every line object on hand is stale: its runIds and texts describe the page
  // before the edit. So nothing opens then. Clicks and open requests are remembered by
  // page position and replayed on the fresh lines once the edit has settled.
  // Object edits settle the same way (they shift the text's ids too).
  let settling = false;
  /** Settling after an object edit: no line is waiting for keys typed meanwhile. */
  let settlingObjects = false;
  /** Where the last pick during settling landed (undefined: none happened). */
  let queuedPick: Point | undefined;
  /** An open asked for during settling: text typed so far to append ('' for Enter/F2/double-click). */
  let queuedOpen: string | null = null;
  let gone = false;
  $effect(() => () => (gone = true));

  $effect(() => {
    if (!active || !geo) {
      editing = null;
      editingPara = null;
      adding = null;
    }
  });

  /**
   * Editing a signed document invalidates its signature, so the first edit asks. Accepting
   * is remembered for the document; declining leaves everything, selection included, as is.
   * Edits made while the question is open wait for the same answer (see allowContentEdit).
   */
  function confirmed(): Promise<boolean> {
    return doc.allowContentEdit();
  }

  function open(l: TextLine, initial: string) {
    if (doc.signatures && !doc.contentEditWarned) {
      void confirmed().then((ok) => {
        if (ok && !gone && active) editing = { line: l, initial };
      });
      return;
    }
    editing = { line: l, initial };
  }

  function closeEditor(which: { line: TextLine }) {
    if (editing === which) editing = null;
  }

  function select(l: TextLine | undefined) {
    doc.selection = null;
    doc.selectedAnnot = null;
    doc.selectedGroup = null;
    doc.selectedObject = null;
    doc.selectedLine = l ? { page, runIds: [...l.runIds] } : null;
  }

  function selectObject(o: PageObjectInfo) {
    select(undefined);
    doc.selectedObject = { page, id: o.id, kind: o.kind };
  }

  /** Select what's at a page point on fresh lists: a text line first, else an image or drawing. */
  function selectAt(at: Point, fresh: TextLine[]) {
    const line = lineAt(fresh, at.x, at.y);
    select(line);
    const o = line ? undefined : objectAt(doc.pageObjects.get(page), at);
    if (o) selectObject(o);
    return line;
  }

  /** An editor's commit started: hold opens until it settles and the lines are current. */
  async function onSaving(done: Promise<Saved>) {
    settling = true;
    // The editor is still up while its commit runs: that's the line being changed.
    settlingLine = editing ? [...editing.line.runIds] : null;
    lineage = settlingLine ? [settlingLine[0]] : [];
    queuedPick = undefined;
    queuedOpen = null;
    let saved: Saved = { ok: false, index: null };
    try {
      saved = await done;
      // An applied edit dropped the page's lines and objects; wait for them to be read again.
      if (saved.ok) await Promise.all([doc.ensureTextLines(page), doc.ensurePageObjects(page)]);
    } finally {
      settling = false;
    }
    settled(saved);
  }

  /**
   * A line edit (text or style) has settled: reselect the edited line on the fresh lines, or
   * whatever was clicked meanwhile, open the editor if keys were typed meanwhile, then run a
   * style change that waited.
   */
  function settled({ ok, index }: Saved) {
    // Casts: TypeScript keeps the narrowing from before the awaits; picks and keys change these meanwhile.
    const pickAt = queuedPick as Point | undefined;
    const openWith = queuedOpen as string | null;
    queuedPick = undefined;
    queuedOpen = null;
    reselect(ok, index, pickAt, openWith);
    flushStyle(ok, index);
  }

  function reselect(ok: boolean, index: number | null, pickAt: Point | undefined, openWith: string | null) {
    if (gone || !active) return;
    // A selection made meanwhile on another page wins.
    if ((doc.selectedLine && doc.selectedLine.page !== page) || (doc.selectedObject && doc.selectedObject.page !== page)) return;
    const fresh = doc.textLines.get(page)?.lines ?? [];
    let line: TextLine | undefined;
    if (pickAt) {
      // The user clicked during the commit: what's under that spot now.
      line = selectAt(pickAt, fresh);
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

  /**
   * Pick what's under a click: a text line, else the topmost image or drawing (returned, so
   * a press can go on to drag it). While an edit settles every list on hand is stale, so
   * only the spot is remembered then.
   */
  function pick(l: TextLine | undefined, at: Point | undefined): PageObjectInfo | undefined {
    if (settling) queuedPick = at;
    select(l);
    if (l || settling) return undefined;
    const o = objectAt(objects, at);
    if (o) selectObject(o);
    return o;
  }

  // ---- style changes and opens asked for from outside (tool panel, menus) -------------------

  /**
   * A style asked for while an edit settled, with the line it was asked for (runIds as the panel
   * showed them). Merged, then applied once the lines are fresh, but only to that line's successor.
   */
  let pending: { style: LineStyle; for: number[]; done: (() => void)[] } | null = null;
  /** The line whose edit is settling (null: an object edit). */
  let settlingLine: number[] | null = null;
  /**
   * First ids the settling line had before the chain of style changes that led to it. The panel
   * keeps showing the line as it was while changes are in flight, so its clicks name an older id.
   */
  let lineage: number[] = [];

  function queueStyle(style: LineStyle, asked: number[], done: () => void) {
    // A click on an earlier version of the line being changed is meant for that line.
    const forIds = settlingLine && lineage.includes(asked[0]) ? settlingLine : asked;
    if (pending && pending.for[0] !== forIds[0]) {
      // Asked for another line now: the earlier wish is void.
      pending.done.forEach((f) => f());
      pending = null;
    }
    // The latest of each setting wins.
    pending = { style: { ...pending?.style, ...style }, for: forIds, done: [...(pending?.done ?? []), done] };
  }

  function restyle(style: LineStyle, forIds: number[]): Promise<void> {
    return new Promise((resolve) => {
      // The lines on hand are stale while an edit settles; wait for fresh ones.
      if (settling) return queueStyle(style, forIds, resolve);
      const l = selected;
      // Only the line the panel showed: never a line it didn't (another tab's, a newer pick).
      if (!l || editing || l.runIds[0] !== forIds[0]) return resolve();
      if (doc.signatures && !doc.contentEditWarned) {
        void confirmed().then((ok) => (ok && !gone && active ? commitStyle(l, style).then(resolve) : resolve()));
        return;
      }
      void commitStyle(l, style).then(resolve);
    });
  }

  /** Run the style change that waited for the last edit to settle, if it still has its line. */
  function flushStyle(ok: boolean, index: number | null) {
    const p = pending;
    const committed = settlingLine;
    pending = null;
    settlingLine = null;
    // The chain ends here unless a waiting change continues it (commitStyle extends it then).
    if (!p) return void (lineage = []);
    const finish = () => p.done.forEach((f) => f());
    const l = selected;
    const applies = !!l && pendingApplies({ pendingFor: p.for, committed, ok, index, selected: l.runIds });
    if (gone || !active || editing || !l || !applies) return finish();
    // The successor continues the line's lineage, so clicks on the older version still count.
    void commitStyle(l, p.style, [...lineage]).then(finish);
  }

  /**
   * Restyle a line: the same text with a new colour or size, as one setLineText. Quick
   * changes to one line share a merge key, so they undo as one step.
   */
  async function commitStyle(l: TextLine, style: LineStyle, before: number[] = []) {
    if (settling) {
      // A signed-document prompt was answered while another edit started.
      return new Promise<void>((res) => queueStyle(style, [...l.runIds], res));
    }
    const cache = doc.textLines.get(page);
    // Never send runIds read before the page last changed.
    if (!cache?.lines.includes(l)) return;
    // The text sent back has the spaces inferred between runs; a subset font may lack them.
    const plan = planFont(l.font, l.text, cache.knownChars.get(l.font.name) ?? new Set());
    if (plan.kind === 'unsupported') return flash?.(`Can't restyle this line: ${plan.chars.join(' ')}`);
    if (plan.kind === 'standard') flash?.(`Uses ${plan.font} for this line`);
    let chain = chains.get(doc);
    if (!chain) chains.set(doc, (chain = new StyleChain()));
    const key = chain.keyFor(page, l.runIds);
    settling = true;
    settlingLine = [...l.runIds];
    lineage = [...before, l.runIds[0]];
    queuedPick = undefined;
    queuedOpen = null;
    let saved: Saved = { ok: false, index: null };
    try {
      const ok = await doc.edit(
        'Change text style',
        { type: 'setLineText', page, runIds: [...l.runIds], expect: [...l.runTexts], text: l.text, style: { ...style } },
        key,
      );
      saved = { ok, index: ok ? editedIndex(l.runIds) : null };
      chain.landed(page, saved.index);
      if (ok) await Promise.all([doc.ensureTextLines(page), doc.ensurePageObjects(page)]);
    } finally {
      settling = false;
    }
    settled(saved);
  }

  /** "Edit This Text": select the line and open the editor on it. */
  function openLine(runIds: number[]) {
    if (!active) return;
    // The right-click that offered this already queued its spot; open there once fresh.
    if (settling) return void (queuedOpen = '');
    const l = lines.find((x) => x.runIds[0] === runIds[0]);
    if (!l) return;
    select(l);
    open(l, l.text);
  }

  /**
   * The look new text at `p` gets: the nearest line's (as a standard font), so a word added to
   * a form or a letter matches what's around it; 12 pt black Helvetica on a page without text.
   */
  function lookNear(p: Point): { font: StandardFont; size: number; color: RGB } {
    let best: TextLine | null = null;
    let dist = Infinity;
    for (const l of lines) {
      const d = Math.abs(l.baseline.y - p.y) + 0.25 * Math.max(0, l.bounds.left - p.x, p.x - l.bounds.right);
      if (d < dist) [best, dist] = [l, d];
    }
    if (!best || dist > 10 * best.fontSize) return { font: 'Helvetica', size: 12, color: [0, 0, 0] };
    return {
      font: standardFontFor({ ...best.font, bold: best.bold, italic: best.italic }),
      size: Math.round(best.fontSize * 2) / 2,
      color: [...best.color] as RGB,
    };
  }

  /** Free space under a paragraph's last line before the next text that shares its columns. */
  function roomBelow(p: Paragraph): number {
    const last = p.lines[p.lines.length - 1];
    let room = Infinity;
    for (const l of lines) {
      if (p.lines.includes(l) || l.bounds.top >= last.baseline.y) continue;
      if (l.bounds.right <= p.left || l.bounds.left >= p.right) continue;
      // The next line can start a leading below the last; any closer is already "taken".
      room = Math.min(room, last.baseline.y - l.bounds.top - (p.leading - p.lines[0].fontSize));
    }
    return Math.max(0, room);
  }

  /** "Edit Paragraph": open the paragraph editor on the paragraph holding this line. */
  function openParagraph(runIds: number[]) {
    if (!active || settling || editing || editingPara) return;
    const para = paragraphOf(paragraphs, runIds[0]);
    if (!para) return;
    select(undefined);
    const show = () => {
      if (!gone && active) editingPara = { para };
    };
    if (doc.signatures && !doc.contentEditWarned) void confirmed().then((ok) => ok && show());
    else show();
  }

  const actions: LineActions = { restyle, open: openLine, openParagraph, hasParagraph: (runIds) => !!paragraphOf(paragraphs, runIds[0]) };
  $effect(() => {
    if (!active) return;
    const d = doc;
    const p = page;
    untrack(() => d.lineActions.set(p, actions));
    return () => untrack(() => d.lineActions.get(p) === actions && d.lineActions.delete(p));
  });

  /** A finger that went down: selects on release if it stayed put, else it scrolled. */
  let touch: { id: number; x: number; y: number } | null = null;

  function onUp(e: PointerEvent) {
    // Only the pointer that drags ends the drag. Another finger's tap while the drag commits
    // is an ordinary tap, and pick() holds it until the page has settled; during the drag
    // itself a second finger changes nothing (endDrag ignores it).
    if (drag && (e.pointerId === drag.pointer || !drag.committing)) return endDrag(e);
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

  // ---- images and drawings: move, resize, delete -------------------------------------------

  type Corner = 'nw' | 'ne' | 'sw' | 'se';
  const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

  const selectedObj = $derived.by(() => {
    const s = doc.selectedObject;
    if (!active || s?.page !== page) return null;
    return objects?.find((o) => o.id === s.id && o.kind === s.kind) ?? null;
  });

  /**
   * A drag on the selected object. Only the box follows the pointer; the page changes once,
   * on release. `list` is the object list the drag started from: if the page's list was
   * replaced meanwhile, the ids may point elsewhere and the drag is dropped.
   * While `committing`, the box stays where it was let go until the edit has settled.
   */
  // Raw: replaced whole on each move, and the list is cached data that mustn't be proxied.
  let drag = $state.raw<{
    pointer: number;
    handle: 'move' | Corner;
    obj: PageObjectInfo;
    list: PageObjectInfo[];
    start: Point;
    client: { x: number; y: number };
    corner?: [number, number];
    to: PdfRect;
    moved: boolean;
    committing: boolean;
  } | null>(null);

  const kindName = (o: PageObjectInfo) => (o.kind === 'image' ? 'image' : 'drawing');

  /** The box drawn around the selected object (or where it's being dragged to), in view px. */
  const boxView = $derived.by((): Rect | null => {
    const b = drag?.to ?? selectedObj?.bounds;
    if (!b || !geo || !active || editing) return null;
    const pad = 4 / scale;
    return pageRectToView(geo, { left: b.left - pad, bottom: b.bottom - pad, right: b.right + pad, top: b.top + pad }, scale);
  });

  /**
   * The selected object covers half the page or more (a background, a scanned page). A finger
   * on it then scrolls, as it would without the selection: otherwise selecting the background
   * would leave nothing on the page to scroll with. The corners still resize it, and a mouse
   * still drags it.
   */
  const bigBox = $derived.by(() => {
    const b = selectedObj?.bounds;
    if (!b || !geo) return false;
    const area = (geo.box.right - geo.box.left) * (geo.box.top - geo.box.bottom);
    return (b.right - b.left) * (b.top - b.bottom) >= area / 2;
  });

  const cornerPos = (h: Corner, r: Rect): Point => ({ x: h.endsWith('w') ? r.x : r.x + r.width, y: h.startsWith('n') ? r.y : r.y + r.height });

  function beginDrag(e: PointerEvent, handle: 'move' | Corner, obj: PageObjectInfo) {
    const start = pointOf(e);
    if (settling || drag || !objects || !geo || !start) return;
    e.stopPropagation();
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    // Fix the grabbed corner now, as the page corner nearest the handle on screen (rotation
    // decides which that is): asking again mid-drag would flip the anchor as the box turns over.
    let corner: [number, number] | undefined;
    if (handle !== 'move') {
      const r = pageRectToView(geo, obj.bounds, scale);
      const h = cornerPos(handle, r);
      const f = obj.bounds;
      let best = Infinity;
      for (const c of [[f.left, f.top], [f.right, f.top], [f.left, f.bottom], [f.right, f.bottom]] as [number, number][]) {
        const v = pageToView(geo, { x: c[0], y: c[1] }, scale);
        const d = Math.hypot(v.x - h.x, v.y - h.y);
        if (d < best) (best = d), (corner = c);
      }
    }
    drag = { pointer: e.pointerId, handle, obj, list: objects, start, client: { x: e.clientX, y: e.clientY }, corner, to: obj.bounds, moved: false, committing: false };
  }

  function onBoxDown(e: PointerEvent, handle: 'move' | Corner) {
    if (e.button !== 0 || !selectedObj) return;
    // Left to the layer, which treats it as a scroll or a tap (see bigBox).
    if (handle === 'move' && bigBox && e.pointerType === 'touch') return;
    // Text keeps priority: a press on a line inside the box goes to the line, as without it.
    if (handle === 'move' && lineUnder(e)) return;
    // So does another object on top of the selected one (a logo on a full-page background):
    // the press falls through to the layer, which picks the topmost object and drags that.
    // (Only an object above it: the box's padding over what lies below still grabs the selection.)
    const top = handle === 'move' ? objectAt(objects, pointOf(e)) : undefined;
    if (top && top.id > selectedObj.id) return;
    beginDrag(e, handle, selectedObj);
  }

  function dragMove(e: PointerEvent) {
    const d = drag!;
    if (d.committing || e.pointerId !== d.pointer) return;
    // A press that barely moves is a click, not a move.
    if (!d.moved && Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) < 3) return;
    const p = pointOf(e);
    if (!p) return;
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    const f = d.obj.bounds;
    // Images keep their shape unless Shift, drawings the other way round (as with annotations).
    const to =
      d.handle === 'move'
        ? { left: f.left + dx, right: f.right + dx, bottom: f.bottom + dy, top: f.top + dy }
        : resizeFromCorner(f, d.corner!, dx, dy, e.shiftKey !== (d.obj.kind === 'image'));
    drag = { ...d, to, moved: true };
  }

  function endDrag(e: PointerEvent) {
    const d = drag!;
    if (d.committing || e.pointerId !== d.pointer) return;
    const f = d.obj.bounds;
    const t = d.to;
    const change = Math.abs(t.left - f.left) + Math.abs(t.top - f.top) + Math.abs(t.right - f.right) + Math.abs(t.bottom - f.bottom);
    // Never send ids read before the page last changed.
    if (!d.moved || change < 0.3 || doc.pageObjects.get(page) !== d.list) {
      drag = null;
      return;
    }
    drag = { ...d, committing: true };
    const label = `${d.handle === 'move' ? 'Move' : 'Resize'} ${kindName(d.obj)}`;
    // The box stays where it was let go while a signed document's warning is answered.
    if (doc.signatures && !doc.contentEditWarned) {
      void confirmed().then((ok) => {
        if (!ok) drag = null;
        else if (!gone) commitObjects(label, { type: 'transformObjects', page, ids: [d.obj.id], kinds: [d.obj.kind], from: f, to: t }, d.obj);
      });
      return;
    }
    commitObjects(label, { type: 'transformObjects', page, ids: [d.obj.id], kinds: [d.obj.kind], from: f, to: t }, d.obj);
  }

  function cancelDrag() {
    if (drag && !drag.committing) drag = null;
  }

  function deleteSelected() {
    const o = selectedObj;
    if (!o || settling || drag) return;
    const go = () => commitObjects(`Delete ${kindName(o)}`, { type: 'deleteObjects', page, ids: [o.id], kinds: [o.kind] }, null);
    if (doc.signatures && !doc.contentEditWarned) {
      void confirmed().then((ok) => {
        if (ok && !gone) go();
      });
      return;
    }
    go();
  }

  /**
   * Apply an object op and wait until the page's lines and objects are read again, holding
   * picks and opens meanwhile as a text edit does. A move or resize keeps the object
   * selected: it keeps its index, so it's found again by id and kind in the fresh list.
   */
  async function commitObjects(label: string, op: EditOp, keep: PageObjectInfo | null) {
    settling = true;
    settlingObjects = true;
    settlingLine = null;
    queuedPick = undefined;
    queuedOpen = null;
    let ok = false;
    try {
      ok = await doc.edit(label, op);
      if (ok) await Promise.all([doc.ensureTextLines(page), doc.ensurePageObjects(page)]);
    } finally {
      settling = false;
      settlingObjects = false;
      drag = null;
    }
    const pickAt = queuedPick as Point | undefined;
    queuedPick = undefined;
    queuedOpen = null;
    afterObjects(ok, keep, pickAt);
    // An object edit changed no line, so a style asked for meanwhile is dropped.
    settlingLine = null;
    lineage = [];
    flushStyle(ok, null);
  }

  function afterObjects(ok: boolean, keep: PageObjectInfo | null, pickAt: Point | undefined) {
    if (gone || !active) return;
    // A selection made meanwhile on another page wins.
    if ((doc.selectedLine && doc.selectedLine.page !== page) || (doc.selectedObject && doc.selectedObject.page !== page)) return;
    if (pickAt) {
      selectAt(pickAt, doc.textLines.get(page)?.lines ?? []);
      return;
    }
    // Refused: nothing changed, so the selection stands.
    if (!ok || !keep) return;
    const again = doc.pageObjects.get(page)?.find((o) => o.id === keep.id && o.kind === keep.kind);
    if (again) selectObject(again);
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
    // Pressing on an image or drawing picks it up, so press-and-drag moves it at once.
    const o = pick(lineUnder(e), pointOf(e));
    if (o) return beginDrag(e, 'move', o);
    e.preventDefault();
  }

  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    if (e.key === 'Escape') {
      // Esc first calls off a drag in progress, then lets go of the selection.
      if (drag && !drag.committing) return cancelDrag();
      if (doc.selectedLine?.page === page) doc.selectedLine = null;
      if (doc.selectedObject?.page === page) doc.selectedObject = null;
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedObj && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      deleteSelected();
    } else if (active && selected && !editing && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^[bi]$/i.test(e.key)) {
      // Ctrl+B / Ctrl+I toggle the selected line's bold or italic, as the panel's B and I do.
      e.preventDefault();
      const l = selected;
      void restyle(e.key.toLowerCase() === 'b' ? { bold: !l.bold } : { italic: !l.italic }, [...l.runIds]);
    }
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
    if (!l) {
      const o = at && objectAt(objects, at);
      // Text drawn inside a form XObject isn't listed as lines; say why it won't open.
      if (o?.hasText) return flash?.("This text is inside an embedded graphic and can't be edited yet");
      // An empty spot: type new text there.
      if (!o && at && !editing && !editingPara && !adding) {
        const spot = at;
        const show = () => {
          if (!gone && active) adding = { at: spot, look: lookNear(spot) };
        };
        select(undefined);
        if (doc.signatures && !doc.contentEditWarned) void confirmed().then((ok) => ok && show());
        else show();
      }
      return;
    }
    // Shift+double-click edits the whole paragraph the line is in.
    if (e.shiftKey && paragraphOf(paragraphs, l.runIds[0])) return openParagraph(l.runIds);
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
    // After an object edit no line is selected, so there's nothing to type into.
    if (settlingObjects) return;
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
  class:over-object={!hover && !!hoverObj}
  class:dragging={!!drag}
  bind:this={el}
  style:width="{width}px"
  style:height="{height}px"
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={() => {
    touch = null;
    cancelDrag();
  }}
  oncontextmenu={onContext}
  ondblclick={onDouble}
  onpointerleave={() => (hover = null)}
>
  {#if active && geo}
    {#if adding}
      {@const ad = adding}
      <NewTextEditor at={ad.at} look={ad.look} {page} {scale} {geo} {doc} onclose={() => adding === ad && (adding = null)} onsaving={onSaving} />
    {:else if editingPara}
      {@const ep = editingPara}
      <ParagraphEditor
        para={ep.para}
        room={roomBelow(ep.para)}
        {page}
        {scale}
        {geo}
        {doc}
        {flash}
        onclose={() => editingPara === ep && (editingPara = null)}
        onsaving={onSaving}
      />
    {:else if editing}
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
      {#if hoverObj && hoverObj !== selectedObj && !drag}
        {@const r = pageRectToView(geo, hoverObj.bounds, scale)}
        <div class="outline object" style:left="{r.x}px" style:top="{r.y}px" style:width="{r.width}px" style:height="{r.height}px"></div>
      {/if}
      {#if boxView}
        {@const r = boxView}
        <!-- Same look as annotation handles (EditLayer's .sel-box and .handle). -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="sel-box"
          class:pan={bigBox}
          style:left="{r.x}px"
          style:top="{r.y}px"
          style:width="{r.width}px"
          style:height="{r.height}px"
          style:cursor={hover ? 'text' : undefined}
          onpointerdown={(e) => onBoxDown(e, 'move')}
          title="Drag to move. Delete removes it."
        ></div>
        {#each CORNERS as h (h)}
          {@const p = cornerPos(h, r)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="handle {h}" style:left="{p.x}px" style:top="{p.y}px" onpointerdown={(e) => onBoxDown(e, h)}></div>
        {/each}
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
  .content.active.over-object,
  .content.active.dragging {
    cursor: move;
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
  .outline.object {
    border-style: dashed;
  }
  .sel-box {
    position: absolute;
    border: 1.5px dashed var(--accent);
    border-radius: 3px;
    background: transparent;
    cursor: move;
    pointer-events: auto;
    /* A finger on the selected object moves it; elsewhere it still scrolls. */
    touch-action: none;
  }
  .sel-box.pan {
    /* Except on one that fills half the page or more: there the finger scrolls (bigBox). */
    touch-action: pan-x pan-y;
  }
  .handle {
    position: absolute;
    width: 10px;
    height: 10px;
    margin: -5px 0 0 -5px;
    background: var(--bg);
    border: 1.5px solid var(--accent);
    border-radius: 2px;
    pointer-events: auto;
    touch-action: none;
  }
  .handle.nw,
  .handle.se {
    cursor: nwse-resize;
  }
  .handle.ne,
  .handle.sw {
    cursor: nesw-resize;
  }
</style>
