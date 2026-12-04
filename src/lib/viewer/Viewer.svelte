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
  import { flushSync, onMount, tick } from 'svelte';
  import { CancelledError, type PdfEngine } from './pdf/engine';
  import { BitmapCache, type CacheEntry } from './pdf/cache';
  import type { PageSize } from './pdf/protocol';

  let {
    engine,
    pages,
    hand = false,
    onstate,
  }: {
    engine: PdfEngine;
    pages: PageSize[];
    /** Drag to pan (hand tool, or Space held). */
    hand?: boolean;
    onstate?: (s: { page: number; zoom: number }) => void;
  } = $props();

  // ---- hand tool --------------------------------------------------------------------
  let panning = $state(false);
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
    };
    scroller.addEventListener('pointermove', move);
    scroller.addEventListener('pointerup', end);
    scroller.addEventListener('pointercancel', end);
  }

  const PAD = 24; // space around the document, CSS px
  const GAP = 14; // space between pages, CSS px
  const LO_SCALE = 0.5; // device px per PDF point for preview bitmaps
  const MAX_PIXELS = 4096 * 4096; // cap per bitmap; very high zoom needs tiling (TODO)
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
    const spacerW = Math.max(viewW, maxW + PAD * 2);
    return { w, h, tops, total, spacerW };
  });

  // Fit to width until the user zooms manually (also refits on window resize).
  $effect(() => {
    if (!fitWidth || !viewW || !pages.length) return;
    const maxPts = Math.max(...pages.map((p) => p.width));
    zoom = clampZoom((viewW - PAD * 2) / maxPts);
  });

  const lo = new BitmapCache(160 * 1024 * 1024);
  const hi = new BitmapCache(384 * 1024 * 1024);
  const canvases = new Map<number, HTMLCanvasElement>();
  const drawn = new WeakMap<HTMLCanvasElement, ImageBitmap>();
  // In-flight requests, keyed by page.
  const loReq = new Map<number, number>();
  const hiReq = new Map<number, { reqId: number; scale: number }>();

  // New document: drop everything and start at the top.
  let lastPages: PageSize[] | null = null;
  $effect(() => {
    if (pages === lastPages) return;
    lastPages = pages;
    engine.cancel([...loReq.values(), ...[...hiReq.values()].map((r) => r.reqId)]);
    loReq.clear();
    hiReq.clear();
    lo.clear();
    hi.clear();
    fitWidth = true;
    tick().then(() => {
      if (scroller) scroller.scrollTop = 0;
      update(false);
    });
  });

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

  function targetScale(page: number) {
    const s = zoom * devicePixelRatio;
    const p = pages[page];
    const px = p.width * p.height * s * s;
    return px > MAX_PIXELS ? Math.sqrt(MAX_PIXELS / (p.width * p.height)) : s;
  }

  function pixelSize(page: number, scale: number) {
    const p = pages[page];
    return [Math.max(1, Math.round(p.width * scale)), Math.max(1, Math.round(p.height * scale))];
  }

  // ---- painting ---------------------------------------------------------------

  function bestEntry(page: number): CacheEntry | undefined {
    const target = targetScale(page);
    const cost = (e: CacheEntry) => (e.scale >= target ? e.scale - target : (target - e.scale) * 4);
    const a = hi.peek(page);
    const b = lo.peek(page);
    if (a && b) return cost(a) <= cost(b) ? a : b;
    return a ?? b;
  }

  function paint(page: number) {
    const canvas = canvases.get(page);
    const entry = canvas && bestEntry(page);
    if (!canvas || !entry || drawn.get(canvas) === entry.bitmap) return;
    canvas.width = entry.bitmap.width;
    canvas.height = entry.bitmap.height;
    canvas.getContext('2d')!.drawImage(entry.bitmap, 0, 0);
    drawn.set(canvas, entry.bitmap);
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

  // ---- render scheduling --------------------------------------------------------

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
        paint(page);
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
      },
      (e) => {
        if (hiReq.get(page)?.reqId === reqId) hiReq.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  let lastTop = 0;
  let lastTime = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  function onScroll() {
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
    if (!fast) {
      const a = pageAt(top - h / 2);
      const b = pageAt(top + 1.5 * h);
      for (let i = a; i <= b; i++) requestHi(i, dist(i));
    }

    // Cancel work for pages that scrolled far away.
    const stale: number[] = [];
    for (const [p, id] of loReq) if (p < first || p > last) (stale.push(id), loReq.delete(p));
    for (const [p, r] of hiReq)
      if (p < first || p > last || r.scale !== targetScale(p)) (stale.push(r.reqId), hiReq.delete(p));
    engine.cancel(stale);

    onstate?.({ page: pageAt(top + h / 3), zoom });
  }

  // ---- zoom and navigation (also used by the toolbar) ------------------------------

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
    update(true);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => update(false), IDLE_MS * 2);
  }

  export function zoomBy(factor: number) {
    return setZoom(zoom * factor);
  }

  export function fit() {
    fitWidth = true;
    tick().then(() => update(false));
  }

  export function goToPage(i: number) {
    if (!pages.length) return;
    i = Math.max(0, Math.min(pages.length - 1, i));
    scroller.scrollTop = layout.tops[i] - PAD / 2;
  }

  onMount(() => {
    // Ctrl/pinch + wheel zooms around the cursor. Needs a non-passive listener.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = scroller.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setZoom(zoom * Math.exp(-delta * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      cancelAnimationFrame(frame);
      clearTimeout(idleTimer);
      lo.clear();
      hi.clear();
    };
  });

  // Re-run the layout pass after resizes or fit-width zoom changes.
  $effect(() => {
    void layout;
    tick().then(() => update(false));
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
      >
        <canvas use:pageCanvas={i}></canvas>
      </div>
    {/each}
  </div>
</div>

<style>
  .scroller {
    position: absolute;
    inset: 0;
    overflow: auto;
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
    contain: strict;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
