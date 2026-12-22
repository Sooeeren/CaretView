<script lang="ts">
  // Continuous-scroll PDF viewer.
  //
  // How it stays smooth:
  // - Virtualized: only pages near the viewport exist in the DOM.
  // - Scrolling is native; we never render on the UI thread. PDFium runs in a worker
  //   and hands back finished ImageBitmaps, which we blit into each page's canvas.
  // - Two quality levels: a cheap low-res bitmap appears first (and is all we request
  //   during fast flings); the sharp one is requested once scrolling slows or stops.
  // - Zooming just stretches existing bitmaps with CSS until sharp ones arrive.
  // - Past the per-bitmap size cap, sharp 512 px tiles of the visible area are drawn
  //   over a capped base bitmap, so text stays crisp at high zoom.
  import { flushSync, onMount, tick, untrack } from 'svelte';
  import { CancelledError, type PdfEngine } from '../pdf/engine';
  import { BitmapCache, type CacheEntry } from '../pdf/cache';
  import { pageRectToView, pageToView, viewRectToPage, viewToPage } from '../pdf/coords';
  import type { MarkupSubtype, PageSize, PdfRect } from '../pdf/protocol';
  import { selectionBetween, type DocState } from '../doc.svelte';
  import { caretAt, dragReachesText } from '../pdf/text';
  import { TEXT_MARKUP } from '../features';
  import { tools } from '../tools.svelte';
  import { touchUi, TWO_FINGERS } from '../platform';
  import type { Spot } from '../navhistory';
  import PageOverlay, { type OverlayActions, type TextDragStart } from './PageOverlay.svelte';
  import EditLayer, { type EditActions } from './EditLayer.svelte';
  import ContentLayer from './ContentLayer.svelte';
  import LinkLayer from './LinkLayer.svelte';
  import A11yText from './A11yText.svelte';
  import FormLayer from './FormLayer.svelte';
  import LinkPreview from './LinkPreview.svelte';
  import type { LinkInfo } from '../pdf/protocol';

  let {
    engine,
    doc,
    actions,
    editActions,
    hand = false,
    memoryFactor = 1,
    onstate,
  }: {
    engine: PdfEngine;
    doc: DocState;
    actions: OverlayActions;
    editActions: EditActions;
    /** Drag to pan (hand tool, or Space held). */
    hand?: boolean;
    /** Scales how many rendered pages are kept in memory (Preferences). */
    memoryFactor?: number;
    onstate?: (s: { page: number; zoom: number; fitWidth: boolean }) => void;
  } = $props();

  const pages = $derived(doc.pages);

  const PAD = touchUi ? 8 : 24; // space around the document, CSS px
  const GAP = touchUi ? 10 : 14; // space between pages, CSS px
  const LO_SCALE = 0.5; // device px per PDF point for preview bitmaps
  // Cap per whole-page bitmap; tiles take over above it. Phones have less memory to spend.
  const MAX_PIXELS = touchUi ? 2560 * 2560 : 4096 * 4096;
  const TILE = 512; // device px
  const MIN_ZOOM = 0.1;
  const MAX_ZOOM = 8;
  const FAST_SCROLL = 3000; // px/s; above this only previews are requested
  const IDLE_MS = 90;

  let scroller: HTMLDivElement;
  let viewW = $state(0);
  let viewH = $state(0);
  let zoom = $state(1); // CSS px per PDF point
  let fitWidth = $state(true);
  let visible = $state.raw<number[]>([]);

  // ---- hand tool ----------------------------------------------------------------------
  let panning = $state(false);
  let endPan: (() => void) | null = null; // lets destroy drop a drag that is still running
  function startPan(e: PointerEvent) {
    if (!hand || e.button !== 0) return;
    e.preventDefault();
    panning = true;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const left0 = scroller.scrollLeft;
    const top0 = scroller.scrollTop;
    scroller.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      scroller.scrollLeft = left0 - (ev.clientX - x0);
      scroller.scrollTop = top0 - (ev.clientY - y0);
    };
    const end = () => {
      panning = false;
      scroller.removeEventListener('pointermove', move);
      scroller.removeEventListener('pointerup', end);
      scroller.removeEventListener('pointercancel', end);
      endPan = null;
    };
    endPan = end;
    scroller.addEventListener('pointermove', move);
    scroller.addEventListener('pointerup', end);
    scroller.addEventListener('pointercancel', end);
  }

  // ---- text selection drag ---------------------------------------------------------------
  // A page's overlay starts a text drag and hands it over: the drag may run over many
  // pages, and the page it started on unmounts once it scrolls a screen away. The scroller
  // stays, so it holds the pointer, and the selection is worked out from the layout.

  interface TextDrag {
    pointerId: number;
    start: TextDragStart;
    /** Where the press was, in client and in document (scrolled) coordinates. */
    cx0: number;
    cy0: number;
    dx0: number;
    dy0: number;
    /** The latest pointer position, for auto-scrolling while it stands still. */
    cx: number;
    cy: number;
    moved: boolean;
    /** Some text was reached (see dragReachesText). */
    hit: boolean;
  }
  let textDrag: TextDrag | null = null;
  let scrollFrame = 0;
  const EDGE = 36; // px from the top or bottom edge where dragging scrolls

  function docPoint(cx: number, cy: number) {
    const r = scroller.getBoundingClientRect();
    return { x: cx - r.left + scroller.scrollLeft, y: cy - r.top + scroller.scrollTop };
  }

  /** Caret nearest a document point, on the page there; null until that page's text is in. */
  function caretNear(x: number, y: number) {
    const i = pageAt(y);
    const data = doc.pageData.get(i);
    if (!data) {
      doc.ensurePage(i);
      return null;
    }
    // In the gap between pages, or beside one, the nearest edge of the page counts.
    const vx = Math.max(0, Math.min(layout.w[i], x - (layout.spacerW - layout.w[i]) / 2));
    const vy = Math.max(0, Math.min(layout.h[i], y - layout.tops[i]));
    const p = viewToPage(data.geometry, { x: vx, y: vy }, zoom);
    return { page: i, caret: caretAt(data, p.x, p.y), py: p.y, data };
  }

  function startTextDrag(e: PointerEvent, start: TextDragStart) {
    endTextDrag();
    const cx = e.clientX - (start.grab?.dx ?? 0);
    const cy = e.clientY - (start.grab?.dy ?? 0);
    const d = docPoint(cx, cy);
    textDrag = { pointerId: e.pointerId, start, cx0: cx, cy0: cy, dx0: d.x, dy0: d.y, cx, cy, moved: false, hit: false };
    scroller.setPointerCapture(e.pointerId);
    scroller.addEventListener('pointermove', onTextMove);
    scroller.addEventListener('pointerup', onTextUp);
    scroller.addEventListener('pointercancel', endTextDrag);
    // Shift+click extends the selection to the click at once.
    if (start.extend) {
      textDrag.moved = true;
      doc.selecting = true;
      extendTo(cx, cy);
    }
  }

  function onTextMove(e: PointerEvent) {
    const d = textDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    d.cx = e.clientX - (d.start.grab?.dx ?? 0);
    d.cy = e.clientY - (d.start.grab?.dy ?? 0);
    if (!d.moved && Math.hypot(d.cx - d.cx0, d.cy - d.cy0) < 4) return;
    if (!d.moved) {
      d.moved = true;
      doc.selecting = true;
    }
    extendTo(d.cx, d.cy);
    autoScroll();
  }

  /** Select from the drag's anchor to the caret nearest a window point. */
  function extendTo(cx: number, cy: number) {
    const d = textDrag;
    if (!d) return;
    const p = docPoint(cx, cy);
    const focus = caretNear(p.x, p.y);
    if (!focus || focus.caret < 0) return;
    const { page, anchor, py } = d.start;
    if (focus.page !== page) {
      // Over a page break there is text on the way (or the pages are blank, and the
      // selection is empty anyway).
      d.hit = true;
      doc.selection = selectionBetween({ page, caret: anchor }, focus);
      return;
    }
    const start = Math.min(anchor, focus.caret);
    const end = Math.max(anchor, focus.caret);
    // A handle dragged onto the other one keeps the last letter, or both would vanish.
    if (d.start.grab && start === end) return;
    // A drag inside a picture (no text under it) selects nothing, not the nearest line.
    const reached = d.start.extend || dragReachesText(focus.data, start, end, py, focus.py);
    d.hit ||= reached;
    doc.selection = reached ? { page, start, end } : null;
  }

  /** Near the top or bottom edge, keep scrolling (faster the further out) and selecting. */
  function autoScroll() {
    if (scrollFrame) return;
    let last = performance.now();
    const step = (now: number) => {
      scrollFrame = 0;
      const d = textDrag;
      if (!d) return;
      const r = scroller.getBoundingClientRect();
      const over = d.cy < r.top + EDGE ? d.cy - (r.top + EDGE) : d.cy > r.bottom - EDGE ? d.cy - (r.bottom - EDGE) : 0;
      if (!over) return;
      // Speed in px per second, so a slow frame scrolls as far as several quick ones.
      const dt = Math.min(100, Math.max(0, now - last)) / 1000;
      last = now;
      const speed = Math.min(2400, 120 + Math.abs(over) * 20);
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.sign(over) * Math.max(1, speed * dt);
      if (scroller.scrollTop === before) return; // at the top or the end
      extendTo(d.cx, d.cy);
      scrollFrame = requestAnimationFrame(step);
    };
    scrollFrame = requestAnimationFrame(step);
  }

  function onTextUp(e: PointerEvent) {
    const d = textDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    endTextDrag();
    if (!d.moved) return d.start.onClick(e);
    const s = doc.selection;
    const tool = tools.active;
    if (!d.hit && actions.noText) {
      // Dragged over no text at all: if it was a picture, the app suggests Recognize Text.
      const i = d.start.page;
      const geo = doc.pageData.get(i)?.geometry;
      const end = docPoint(e.clientX, e.clientY);
      const left = (layout.spacerW - layout.w[i]) / 2;
      const r = { x: Math.min(d.dx0, end.x) - left, y: Math.min(d.dy0, end.y) - layout.tops[i], width: Math.abs(end.x - d.dx0), height: Math.abs(end.y - d.dy0) };
      if (geo) actions.noText(i, viewRectToPage(geo, r, zoom));
    }
    if (s && (TEXT_MARKUP as readonly string[]).includes(tool)) actions.markupSelection(tool as MarkupSubtype);
  }

  function endTextDrag() {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    if (!textDrag) return;
    if (scroller.hasPointerCapture(textDrag.pointerId)) scroller.releasePointerCapture(textDrag.pointerId);
    scroller.removeEventListener('pointermove', onTextMove);
    scroller.removeEventListener('pointerup', onTextUp);
    scroller.removeEventListener('pointercancel', endTextDrag);
    textDrag = null;
    doc.selecting = false;
  }

  // ---- layout -------------------------------------------------------------------------

  const layout = $derived.by(() => {
    const w: number[] = [];
    const h: number[] = [];
    const tops: number[] = [];
    let y = PAD;
    let maxW = 0;
    for (const p of pages) {
      const pw = p.width * zoom;
      const ph = p.height * zoom;
      w.push(pw);
      h.push(ph);
      tops.push(y);
      y += ph + GAP;
      maxW = Math.max(maxW, pw);
    }
    const total = pages.length ? y - GAP + PAD : 0;
    // At fit width the page is sized to the view; use exactly the view width so
    // sub-pixel rounding can't add a horizontal scrollbar.
    const spacerW = fitWidth ? viewW : Math.max(viewW, maxW + PAD * 2);
    return { w, h, tops, total, spacerW };
  });

  // Fit to width until the user zooms manually (also refits on window resize).
  // The page at the top of the view stays at the top (same offset into it), so opening
  // a panel or pressing "Fit width" doesn't throw the reader to another page.
  $effect(() => {
    if (!fitWidth || !viewW || !pages.length) return;
    const maxPts = Math.max(...pages.map((p) => p.width));
    const next = clampZoom((viewW - PAD * 2) / maxPts);
    if (Math.abs(next - untrack(() => zoom)) < 1e-6) return;
    const top = scroller?.scrollTop ?? 0;
    const anchor = top > 0 ? untrack(() => ({ p: pageAt(top), frac: (top - layout.tops[pageAt(top)]) / layout.h[pageAt(top)] })) : null;
    zoom = next;
    if (!anchor) return;
    tick().then(() => {
      if (fitWidth) scroller.scrollTop = layout.tops[anchor.p] + anchor.frac * layout.h[anchor.p];
    });
  });

  const MB = 1024 * 1024;
  const lo = new BitmapCache(160 * MB);
  const hi = new BitmapCache(384 * MB);
  const tileCache = new BitmapCache<string>(256 * MB);
  $effect(() => {
    lo.setLimit(160 * MB * memoryFactor);
    hi.setLimit(384 * MB * memoryFactor);
    tileCache.setLimit(256 * MB * memoryFactor);
  });
  const canvases = new Map<number, HTMLCanvasElement>();
  const tileCanvases = new Map<string, HTMLCanvasElement>();
  const drawn = new WeakMap<HTMLCanvasElement, ImageBitmap>();
  // In-flight requests.
  const loReq = new Map<number, number>();
  const hiReq = new Map<number, { reqId: number; scale: number }>();
  const tileReq = new Map<string, number>();

  interface Tile {
    key: string;
    page: number;
    x: number; // device px within the full-size page
    y: number;
    w: number;
    h: number;
    fullW: number;
    fullH: number;
  }
  let tiles = $state.raw<Map<number, Tile[]>>(new Map());
  let tilesKey = '';

  // New document: drop everything and start at the top. Pages reorganized (moved,
  // deleted, rotated…): drop the bitmaps but stay where we are.
  let lastPages: PageSize[] | null = null;
  let lastGen = -1;
  $effect(() => {
    if (pages === lastPages) return;
    lastPages = pages;
    const newDoc = doc.docGen !== lastGen;
    lastGen = doc.docGen;
    cancelAll();
    lo.clear();
    hi.clear();
    tileCache.clear();
    editPending.clear();
    tiles = new Map();
    tilesKey = '';
    if (newDoc) fitWidth = true;
    tick().then(() => {
      if (scroller && newDoc) scroller.scrollTop = 0;
      update(false);
    });
  });

  function cancelAll() {
    engine.cancel([...loReq.values(), ...[...hiReq.values()].map((r) => r.reqId), ...tileReq.values()]);
    loReq.clear();
    hiReq.clear();
    tileReq.clear();
  }

  function clampZoom(z: number) {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  }

  function pageAt(y: number) {
    const tops = layout.tops;
    let a = 0;
    let b = tops.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (tops[m] <= y) a = m;
      else b = m - 1;
    }
    return a;
  }

  const fullScale = () => zoom * devicePixelRatio;

  function needsTiles(page: number) {
    const s = fullScale();
    return pages[page].width * pages[page].height * s * s > MAX_PIXELS;
  }

  function targetScale(page: number) {
    const s = fullScale();
    const p = pages[page];
    return needsTiles(page) ? Math.sqrt(MAX_PIXELS / (p.width * p.height)) : s;
  }

  function pixelSize(page: number, scale: number) {
    const p = pages[page];
    return [Math.max(1, Math.round(p.width * scale)), Math.max(1, Math.round(p.height * scale))];
  }

  // ---- painting ---------------------------------------------------------------------

  function bestEntry(page: number): CacheEntry | undefined {
    const target = targetScale(page);
    const cost = (e: CacheEntry) => (e.scale >= target ? e.scale - target : (target - e.scale) * 4);
    const a = hi.peek(page);
    const b = lo.peek(page);
    if (a && b) return cost(a) <= cost(b) ? a : b;
    return a ?? b;
  }

  function blit(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
    if (drawn.get(canvas) === bitmap) return;
    // Assigning width/height reallocates the backing store even for the same value.
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    drawn.set(canvas, bitmap);
  }

  function paint(page: number) {
    const canvas = canvases.get(page);
    const entry = canvas && bestEntry(page);
    if (canvas && entry) blit(canvas, entry.bitmap);
  }

  // Pages re-rendering after an edit. Their preview isn't shown (it would flash blurry
  // over the sharp old pixels); the sharp render replaces the old one directly, and
  // doc.painted tells the edit layer it can drop its stand-in drawing.
  const editPending = new Set<number>();
  const wantsHi = (page: number) => targetScale(page) > LO_SCALE * 1.05;
  function settle(page: number) {
    if (!editPending.delete(page)) return;
    doc.painted.set(page, (doc.painted.get(page) ?? 0) + 1);
  }

  function pageCanvas(node: HTMLCanvasElement, page: number) {
    canvases.set(page, node);
    paint(page);
    return {
      destroy() {
        if (canvases.get(page) === node) canvases.delete(page);
      },
    };
  }

  function tileCanvas(node: HTMLCanvasElement, key: string) {
    tileCanvases.set(key, node);
    const e = tileCache.peek(key);
    if (e) blit(node, e.bitmap);
    return {
      destroy() {
        if (tileCanvases.get(key) === node) tileCanvases.delete(key);
      },
    };
  }

  // ---- render scheduling ---------------------------------------------------------------

  function requestLo(page: number, priority: number) {
    lo.touch(page);
    if (lo.peek(page) || loReq.has(page)) return;
    const [w, h] = pixelSize(page, LO_SCALE);
    const { reqId, promise } = engine.render(page, w, h, priority);
    loReq.set(page, reqId);
    promise.then(
      (bmp) => {
        loReq.delete(page);
        lo.set(page, bmp, LO_SCALE);
        if (editPending.has(page) && wantsHi(page)) return;
        paint(page);
        settle(page);
      },
      (e) => {
        if (loReq.get(page) === reqId) loReq.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  function requestHi(page: number, priority: number) {
    const scale = targetScale(page);
    if (scale <= LO_SCALE * 1.05) return; // preview is already sharp enough
    hi.touch(page);
    const have = hi.peek(page);
    if (have && Math.abs(have.scale - scale) / scale < 0.01) return;
    const pending = hiReq.get(page);
    if (pending && pending.scale === scale) return;
    if (pending) engine.cancel([pending.reqId]);
    const [w, h] = pixelSize(page, scale);
    const { reqId, promise } = engine.render(page, w, h, priority);
    hiReq.set(page, { reqId, scale });
    promise.then(
      (bmp) => {
        hiReq.delete(page);
        hi.set(page, bmp, scale);
        paint(page);
        settle(page);
      },
      (e) => {
        if (hiReq.get(page)?.reqId === reqId) hiReq.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  function requestTile(t: Tile, priority: number) {
    tileCache.touch(t.key);
    if (tileCache.peek(t.key) || tileReq.has(t.key)) return;
    const { reqId, promise } = engine.render(t.page, t.w, t.h, priority, { x: t.x, y: t.y, fullWidth: t.fullW, fullHeight: t.fullH });
    tileReq.set(t.key, reqId);
    promise.then(
      (bmp) => {
        tileReq.delete(t.key);
        tileCache.set(t.key, bmp, 0);
        const c = tileCanvases.get(t.key);
        if (c) blit(c, bmp);
      },
      (e) => {
        if (tileReq.get(t.key) === reqId) tileReq.delete(t.key);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  /** Tiles covering the visible part of each on-screen page that needs them. */
  function computeTiles(first: number, last: number, top: number, h: number) {
    const next = new Map<number, Tile[]>();
    const s = fullScale();
    const d = devicePixelRatio;
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth;
    for (let i = first; i <= last; i++) {
      if (!needsTiles(i)) continue;
      const fullW = Math.round(pages[i].width * s);
      const fullH = Math.round(pages[i].height * s);
      const pageLeft = (layout.spacerW - layout.w[i]) / 2;
      const x0 = Math.max(0, left - pageLeft) * d;
      const x1 = Math.min(layout.w[i], right - pageLeft) * d;
      const y0 = Math.max(0, top - layout.tops[i]) * d;
      const y1 = Math.min(layout.h[i], top + h - layout.tops[i]) * d;
      if (x1 <= x0 || y1 <= y0) continue;
      const list: Tile[] = [];
      for (let ty = Math.floor(y0 / TILE); ty * TILE < Math.min(y1, fullH); ty++) {
        for (let tx = Math.floor(x0 / TILE); tx * TILE < Math.min(x1, fullW); tx++) {
          const x = tx * TILE;
          const y = ty * TILE;
          list.push({ key: `${i}:${s.toFixed(4)}:${tx}:${ty}`, page: i, x, y, w: Math.min(TILE, fullW - x), h: Math.min(TILE, fullH - y), fullW, fullH });
        }
      }
      next.set(i, list);
    }
    return next;
  }

  let lastTop = 0;
  let lastTime = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  // ---- link preview ----------------------------------------------------------------------
  // Shown after the mouse rests on an internal link; scrolling hides it.
  let preview = $state<{ link: LinkInfo; x: number; y: number } | null>(null);
  let hovered: LinkInfo | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const PREVIEW_DELAY = 300;

  function hoverLink(link: LinkInfo | null, at: { x: number; y: number }) {
    if (link === hovered) return;
    hovered = link;
    clearTimeout(previewTimer);
    preview = null;
    if (link) previewTimer = setTimeout(() => (preview = { link, ...at }), PREVIEW_DELAY);
  }
  const overlayActions = $derived<OverlayActions>({ ...actions, hoverLink });

  function onScroll() {
    if (hovered) hoverLink(null, { x: 0, y: 0 });
    if (!frame) frame = requestAnimationFrame(() => update());
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => update(false), IDLE_MS);
  }

  function update(fast?: boolean) {
    frame = 0;
    if (!scroller || !pages.length) {
      visible = [];
      return;
    }
    const top = scroller.scrollTop;
    const h = scroller.clientHeight;
    const now = performance.now();
    if (fast === undefined) {
      const dt = now - lastTime;
      fast = dt > 0 && dt < 200 && (Math.abs(top - lastTop) / dt) * 1000 > FAST_SCROLL;
    }
    lastTop = top;
    lastTime = now;

    // DOM: viewport plus one screen above and below.
    const first = pageAt(top - h);
    const last = pageAt(top + 2 * h);
    const next: number[] = [];
    for (let i = first; i <= last; i++) next.push(i);
    if (next.length !== visible.length || next[0] !== visible[0]) visible = next;

    // Priority = distance from the viewport centre, so on-screen pages win.
    const centre = top + h / 2;
    const dist = (i: number) => Math.abs(layout.tops[i] + layout.h[i] / 2 - centre);
    for (const i of next) requestLo(i, -1e9 + dist(i));
    const a = pageAt(top);
    const b = pageAt(top + h);
    if (!fast) {
      for (let i = pageAt(top - h / 2); i <= pageAt(top + 1.5 * h); i++) requestHi(i, dist(i));
      // Text, links and annotations for pages on screen.
      for (let i = a; i <= b; i++) doc.ensurePage(i);
      const t = computeTiles(a, b, top, h);
      // A new Map every frame would re-run every tile block; only swap on a real change.
      const key = [...t.values()].flat().map((x) => x.key).join('|');
      if (key !== tilesKey) {
        tilesKey = key;
        tiles = t;
      }
      for (const list of t.values()) for (const tile of list) requestTile(tile, dist(tile.page) - 1e6);
    }

    // Cancel work for pages that scrolled far away, and tiles no longer shown.
    const stale: number[] = [];
    for (const [p, id] of loReq) if (p < first || p > last) (stale.push(id), loReq.delete(p));
    for (const [p, r] of hiReq)
      if (p < first || p > last || r.scale !== targetScale(p)) (stale.push(r.reqId), hiReq.delete(p));
    if (!fast) {
      const wanted = new Set([...tiles.values()].flat().map((t) => t.key));
      for (const [k, id] of tileReq) if (!wanted.has(k)) (stale.push(id), tileReq.delete(k));
    }
    engine.cancel(stale);

    onstate?.({ page: pageAt(top + h / 3), zoom, fitWidth });
  }

  /** After an edit, re-render the changed pages (the old pixels stay until then). */
  function invalidate(changed: number[], layoutChanged?: PageSize[]) {
    if (layoutChanged) return; // the pages effect above starts over
    for (const p of changed) {
      editPending.add(p);
      lo.delete(p);
      hi.delete(p);
      tileCache.deleteWhere((k) => k.startsWith(`${p}:`));
      const r = hiReq.get(p);
      if (r) engine.cancel([r.reqId]), hiReq.delete(p);
      const l = loReq.get(p);
      if (l) engine.cancel([l]), loReq.delete(p);
    }
    update(false);
  }

  // ---- zoom and navigation (also used by the app) ---------------------------------------

  let lastZoomAt = -1e9;

  export function setZoom(z: number, anchorX = viewW / 2, anchorY = viewH / 2) {
    if (!pages.length) return;
    z = clampZoom(z);
    // Keep the document point under the anchor fixed on screen.
    const docY = scroller.scrollTop + anchorY;
    const p = pageAt(docY);
    const fy = (docY - layout.tops[p]) / layout.h[p];
    const fx = (scroller.scrollLeft + anchorX) / layout.spacerW;
    // Apply the new size to the DOM synchronously so rapid wheel events each see a
    // consistent scroll position.
    flushSync(() => {
      fitWidth = false;
      zoom = z;
    });
    scroller.scrollTop = layout.tops[p] + fy * layout.h[p] - anchorY;
    scroller.scrollLeft = fx * layout.spacerW - anchorX;
    lastZoomAt = performance.now();
    update(true);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => update(false), IDLE_MS * 2);
  }

  /** Double tap: closer in on that spot, or back to the whole width. */
  export function toggleZoomAt(clientX: number, clientY: number) {
    if (!fitWidth) return fit();
    const r = scroller.getBoundingClientRect();
    setZoom(zoom * 2.2, clientX - r.left, clientY - r.top);
  }

  /** Scroll by some pixels, to keep the page still while a bar above it comes or goes. */
  export function nudge(dy: number) {
    scroller.scrollTop += dy;
  }

  export function zoomBy(factor: number) {
    return setZoom(zoom * factor);
  }

  export function fit() {
    fitWidth = true; // the fit effect refits and keeps the current page in place
    tick().then(() => update(false));
  }

  /** Zoom so a whole page fits in the window. */
  export function fitPage() {
    if (!pages.length) return;
    const p = pages[pageAt(scroller.scrollTop + viewH / 3)];
    setZoom(Math.min((viewW - PAD * 2) / p.width, (viewH - PAD * 2) / p.height));
  }

  /**
   * Zoom so the text block of the page in view fills the width, ignoring white margins,
   * and centre it. A one-off zoom, like Fit Page; the file isn't changed.
   */
  export async function fitText() {
    if (!pages.length) return;
    const p = pageAt(scroller.scrollTop + viewH / 3);
    const [[box], data] = await Promise.all([engine.contentBoxes([p]), doc.loadPage(p)]);
    if (!box) return fit(); // a blank page: nothing to fit to
    const margin = 8; // points of breathing room either side
    const r1 = pageRectToView(data.geometry, box, 1);
    // Keep the top of the view in place, so the line being read stays on screen.
    setZoom((viewW - PAD * 2) / (r1.width + margin * 2), viewW / 2, 0);
    await tick();
    const r = pageRectToView(data.geometry, box, zoom);
    scroller.scrollLeft = (layout.spacerW - layout.w[p]) / 2 + r.x - (viewW - r.width) / 2;
  }

  /** Where the view is, as a page and how far down it (for back and forward). */
  export function where(): Spot | null {
    if (!pages.length) return null;
    const p = pageAt(scroller.scrollTop + PAD / 2);
    return { page: p, frac: Math.max(0, (scroller.scrollTop + PAD / 2 - layout.tops[p]) / layout.h[p]) };
  }

  export function goToSpot(s: Spot) {
    if (!pages.length) return;
    const p = Math.max(0, Math.min(pages.length - 1, s.page));
    scroller.scrollTop = layout.tops[p] + s.frac * layout.h[p] - PAD / 2;
  }

  export function goToPage(i: number) {
    if (!pages.length) return;
    i = Math.max(0, Math.min(pages.length - 1, i));
    scroller.scrollTop = layout.tops[i] - PAD / 2;
  }

  /** Scroll to a point on a page (PDF user-space y), e.g. a bookmark destination. */
  export function goToPoint(i: number, y?: number) {
    if (!pages.length || i < 0 || i >= pages.length) return;
    const geo = doc.pageData.get(i)?.geometry;
    let offset = 0;
    if (y !== undefined) {
      offset = geo
        ? pageToView(geo, { x: geo.box.left, y }, zoom).y
        : (pages[i].height - y) * zoom; // assume an unrotated page at the origin
    }
    scroller.scrollTop = layout.tops[i] + Math.max(0, offset) - PAD;
  }

  /** Bring a rectangle on a page into view (centred if it was off screen). */
  export function revealRect(i: number, rect: PdfRect) {
    const geo = doc.pageData.get(i)?.geometry;
    if (!geo) return goToPage(i);
    const r = pageRectToView(geo, rect, zoom);
    const top = layout.tops[i] + r.y;
    const left = (layout.spacerW - layout.w[i]) / 2 + r.x;
    if (top < scroller.scrollTop + 40 || top + r.height > scroller.scrollTop + viewH - 40)
      scroller.scrollTop = top - viewH / 2 + r.height / 2;
    if (left < scroller.scrollLeft || left + r.width > scroller.scrollLeft + viewW)
      scroller.scrollLeft = left - viewW / 2 + r.width / 2;
  }

  /** Which page (and where on it, in PDF space) is under a window position. */
  export async function pagePointAt(clientX: number, clientY: number) {
    if (!pages.length) return null;
    const r = scroller.getBoundingClientRect();
    const y = clientY - r.top + scroller.scrollTop;
    const i = pageAt(y);
    const x = clientX - r.left + scroller.scrollLeft - (layout.spacerW - layout.w[i]) / 2;
    const vy = y - layout.tops[i];
    if (x < 0 || x > layout.w[i] || vy < 0 || vy > layout.h[i]) return null;
    const data = await doc.loadPage(i);
    return { page: i, ...viewToPage(data.geometry, { x, y: vy }, zoom) };
  }

  /** The page in the middle of the window, and the PDF point at its centre on screen. */
  export async function centerPoint() {
    if (!pages.length) return null;
    const i = pageAt(scroller.scrollTop + viewH / 2);
    const data = await doc.loadPage(i);
    const top = Math.max(scroller.scrollTop, layout.tops[i]);
    const bottom = Math.min(scroller.scrollTop + viewH, layout.tops[i] + layout.h[i]);
    return { page: i, ...viewToPage(data.geometry, { x: layout.w[i] / 2, y: (top + bottom) / 2 - layout.tops[i] }, zoom) };
  }

  /** Show a page at a zoom, or fitted (fit width is what a new document starts with). */
  export function restore(state: { page: number; zoom?: number; fit?: 'width' | 'page' }) {
    if (state.zoom) setZoom(state.zoom);
    tick().then(() => {
      goToPage(state.page);
      // Fit page needs the page on screen to know which one to fit.
      if (state.fit !== 'page') return;
      fitPage();
      goToPage(state.page);
    });
  }

  onMount(() => {
    // Ctrl/pinch + wheel zooms around the cursor. Needs a non-passive listener.
    // A touchpad pinch arrives as a stream of small Ctrl+wheel deltas (a few units each),
    // a mouse wheel notch as ~100: pinch needs far more gain to feel natural. Events are
    // summed and applied once per frame, so a fast pinch doesn't queue up re-renders.
    let wheelLog = 0;
    let wheelAt = { x: 0, y: 0 };
    let wheelFrame = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = scroller.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      wheelLog -= delta * (Math.abs(delta) < 50 ? 0.012 : 0.0015);
      wheelAt = { x: e.clientX - r.left, y: e.clientY - r.top };
      wheelFrame ||= requestAnimationFrame(() => {
        wheelFrame = 0;
        const f = Math.exp(wheelLog);
        wheelLog = 0;
        setZoom(zoom * f, wheelAt.x, wheelAt.y);
      });
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });

    // Two-finger pinch on a touch screen zooms the document around the fingers'
    // midpoint (the webview would otherwise zoom the whole window). At most one zoom
    // step per frame; sharp pages come once the fingers stop.
    // The page also follows the midpoint, so two fingers can move it while a tool has the
    // single finger. If the browser is already scrolling with the first finger it goes on
    // doing that itself (the events can't be cancelled then), and only the zoom is ours.
    let pinch: { d0: number; z0: number; zooming: boolean; x: number; y: number } | null = null;
    let pending: { z: number | null; x: number; y: number; pan: boolean } | null = null;
    let pinchFrame = 0;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      window.dispatchEvent(new Event(TWO_FINGERS));
      if (textDrag && !textDrag.start.grab) {
        endTextDrag();
        doc.selection = null;
      }
      pinch = { d0: Math.max(1, spread(e.touches)), z0: zoom, zooming: false, ...middle(e.touches) };
    };
    const middle = (t: TouchList) => {
      const r = scroller.getBoundingClientRect();
      return { x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const d = spread(e.touches);
      // Fingers are never quite parallel: moving the page mustn't change its zoom a little.
      if (!pinch.zooming && Math.abs(d - pinch.d0) > 14) {
        pinch.zooming = true;
        pinch.d0 = d;
      }
      pending = { z: pinch.zooming ? pinch.z0 * (d / pinch.d0) : null, ...middle(e.touches), pan: e.cancelable };
      pinchFrame ||= requestAnimationFrame(applyPinch);
    };
    const applyPinch = () => {
      pinchFrame = 0;
      if (pending && pinch) {
        const { z, x, y, pan } = pending;
        if (z !== null) setZoom(z, pan ? pinch.x : x, pan ? pinch.y : y);
        if (pan) {
          scroller.scrollLeft -= x - pinch.x;
          scroller.scrollTop -= y - pinch.y;
        }
        pinch.x = x;
        pinch.y = y;
      }
      pending = null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length >= 2) return;
      // Fingers lifted before the last frame drew: apply the final step now.
      if (pinchFrame) {
        cancelAnimationFrame(pinchFrame);
        applyPinch();
      }
      pinch = null;
    };
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd);
    scroller.addEventListener('touchcancel', onTouchEnd);

    const offChange = engine.onChange(invalidate);
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(wheelFrame);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
      cancelAnimationFrame(pinchFrame);
      offChange();
      cancelAnimationFrame(frame);
      clearTimeout(idleTimer);
      clearTimeout(previewTimer);
      endPan?.();
      endTextDrag();
      cancelAll();
      lo.clear();
      hi.clear();
      tileCache.clear();
    };
  });

  // The on-screen keyboard takes half the screen: keep what is being typed in view.
  $effect(() => {
    void viewH;
    if (!touchUi) return;
    const field = document.activeElement;
    if (field instanceof HTMLElement && scroller.contains(field) && /^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName))
      requestAnimationFrame(() => field.scrollIntoView({ block: 'center', inline: 'nearest' }));
  });

  // Re-run the layout pass after resizes or fit-width zoom changes.
  $effect(() => {
    void layout;
    // While zooming continuously only the cheap pass runs; setZoom's idle timer
    // follows up with the sharp one once the zoom settles.
    tick().then(() => update(performance.now() - lastZoomAt < IDLE_MS * 2 ? true : false));
  });
</script>

<div
  class="scroller"
  role="region"
  aria-label="Document"
  bind:this={scroller}
  bind:clientWidth={viewW}
  bind:clientHeight={viewH}
  onscroll={onScroll}
  onpointerdown={startPan}
  class:hand
  class:panning
  tabindex="-1"
>
  <div class="spacer" style:height="{layout.total}px" style:width="{layout.spacerW}px">
    {#each visible as i (i)}
      <div
        class="page"
        style:top="{layout.tops[i]}px"
        style:left="{(layout.spacerW - layout.w[i]) / 2}px"
        style:width="{layout.w[i]}px"
        style:height="{layout.h[i]}px"
        role="presentation"
        oncontextmenu={(e) => (touchUi && tools.active !== 'select' ? e.preventDefault() : overlayActions.context?.(e, { page: i }))}
      >
        <canvas use:pageCanvas={i}></canvas>
        {#each tiles.get(i) ?? [] as t (t.key)}
          <canvas
            class="tile"
            use:tileCanvas={t.key}
            style:left="{t.x / devicePixelRatio}px"
            style:top="{t.y / devicePixelRatio}px"
            style:width="{t.w / devicePixelRatio}px"
            style:height="{t.h / devicePixelRatio}px"
          ></canvas>
        {/each}
        <A11yText {doc} page={i} />
        <PageOverlay {doc} page={i} width={layout.w[i]} height={layout.h[i]} {hand} actions={overlayActions} {startTextDrag} />
        <FormLayer {doc} page={i} width={layout.w[i]} {hand} />
        <EditLayer {doc} page={i} width={layout.w[i]} height={layout.h[i]} {hand} actions={editActions} />
        <ContentLayer {doc} page={i} width={layout.w[i]} height={layout.h[i]} {hand} flash={editActions.flash} context={overlayActions.context} />
        <LinkLayer {doc} page={i} width={layout.w[i]} height={layout.h[i]} {hand} />
      </div>
    {/each}
  </div>
</div>

{#if preview}<LinkPreview {engine} {doc} link={preview.link} x={preview.x} y={preview.y} />{/if}

<style>
  .scroller {
    position: absolute;
    inset: 0;
    overflow: auto;
    touch-action: pan-x pan-y; /* pinch is handled here, not by the webview */
    overscroll-behavior: contain;
    outline: none;
    background: var(--canvas);
  }
  .scroller.hand {
    cursor: grab;
  }
  .scroller.panning {
    cursor: grabbing;
  }
  .spacer {
    position: relative;
  }
  .page {
    position: absolute;
    background: #fff;
    box-shadow: var(--page-shadow);
    /* Layout containment only: popovers may overflow the page edge. */
    contain: layout;
  }
  /* A page showing a popover or toolbar sits above its neighbours. */
  .page:has(:global(.pop), :global(.seltools), :global(.editing)) {
    z-index: 2;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  canvas.tile {
    position: absolute;
    pointer-events: none;
  }
</style>
