<script lang="ts">
  import { pageLabel } from '$lib/pagelabels';
  // Virtualized page thumbnails. Renders through the same PDFium worker as the
  // viewer, at low priority, so it never slows down the main view.
  import { onMount } from 'svelte';
  import { CancelledError, type PdfEngine } from '$lib/pdf/engine';
  import { BitmapCache } from '$lib/pdf/cache';
  import type { PageSize } from '$lib/pdf/protocol';

  let {
    engine,
    pages,
    current,
    ongoto,
    marks = [],
    oncontext,
  }: { engine: PdfEngine; pages: PageSize[]; current: number; ongoto: (page: number) => void; marks?: number[]; oncontext?: (e: MouseEvent, page: number) => void } = $props();

  const THUMB_W = 112; // CSS px
  const GAP = 30; // room for the page number under each thumbnail
  const PAD = 12;

  let scroller: HTMLDivElement;
  let viewH = $state(0);
  let scrollTop = $state(0);

  const layout = $derived.by(() => {
    const tops: number[] = [];
    const heights: number[] = [];
    let y = PAD;
    for (const p of pages) {
      const h = Math.round((THUMB_W * p.height) / p.width);
      tops.push(y);
      heights.push(h);
      y += h + GAP;
    }
    return { tops, heights, total: y + PAD - GAP + 20 };
  });

  function findTop(y: number) {
    const { tops } = layout;
    let a = 0;
    let b = tops.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (tops[m] <= y) a = m;
      else b = m - 1;
    }
    return a;
  }
  // Two numbers instead of an array: a derived array is a new object on every scroll
  // event, but a number only notifies when it really changes.
  const first = $derived(layout.tops.length ? findTop(scrollTop - viewH) : 0);
  const last = $derived(layout.tops.length ? findTop(scrollTop + viewH * 2) : -1);

  const visible = $derived.by(() => {
    const out: number[] = [];
    for (let i = first; i <= last; i++) out.push(i);
    return out;
  });

  const cache = new BitmapCache(64 * 1024 * 1024);
  const canvases = new Map<number, HTMLCanvasElement>();
  const pending = new Map<number, number>();

  function paint(i: number) {
    const c = canvases.get(i);
    const e = cache.peek(i);
    if (!c || !e) return;
    c.width = e.bitmap.width;
    c.height = e.bitmap.height;
    c.getContext('2d')!.drawImage(e.bitmap, 0, 0);
  }

  function request(i: number) {
    cache.touch(i);
    if (cache.peek(i) || pending.has(i)) return;
    const scale = (THUMB_W * devicePixelRatio) / pages[i].width;
    const w = Math.round(pages[i].width * scale);
    const h = Math.round(pages[i].height * scale);
    // Low priority (large number) so the main view always renders first.
    const { reqId, promise } = engine.render(i, w, h, 1e9 + i);
    pending.set(i, reqId);
    promise.then(
      (bmp) => {
        pending.delete(i);
        cache.set(i, bmp, scale);
        paint(i);
      },
      (e) => {
        if (pending.get(i) === reqId) pending.delete(i);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  // Request what is visible; cancel what scrolled far away. A new document starts
  // over first (in the same effect, so the reset can't cancel fresh requests).
  let lastPages: PageSize[] | null = null;
  $effect(() => {
    if (pages !== lastPages) {
      lastPages = pages;
      engine.cancel([...pending.values()]);
      pending.clear();
      cache.clear();
      if (scroller) scroller.scrollTop = 0;
    }
    const a = first;
    const b = last;
    for (let i = a; i <= b; i++) request(i);
    const stale: number[] = [];
    for (const [i, id] of pending) if (i < a || i > b) (stale.push(id), pending.delete(i));
    engine.cancel(stale);
  });

  // Keep the current page's thumbnail in view as the document scrolls.
  $effect(() => {
    const top = layout.tops[current];
    if (top === undefined || !scroller) return;
    const h = layout.heights[current];
    if (top < scroller.scrollTop || top + h > scroller.scrollTop + viewH) {
      scroller.scrollTo({ top: top - viewH / 3 });
    }
  });

  function thumbCanvas(node: HTMLCanvasElement, i: number) {
    canvases.set(i, node);
    paint(i);
    return {
      destroy() {
        if (canvases.get(i) === node) canvases.delete(i);
      },
    };
  }

  onMount(() => {
    // After an edit, re-render the changed pages' thumbnails.
    const off = engine.onChange((changed) => {
      for (const i of changed) {
        cache.delete(i);
        const id = pending.get(i);
        if (id) engine.cancel([id]), pending.delete(i);
        if (i >= first && i <= last) request(i);
      }
    });
    return () => {
      off();
      engine.cancel([...pending.values()]);
      cache.clear();
    };
  });
</script>

<div class="thumbs" bind:this={scroller} bind:clientHeight={viewH} onscroll={() => (scrollTop = scroller.scrollTop)}>
  <div class="spacer" style:height="{layout.total}px">
    {#each visible as i (i)}
      <button
        class="thumb"
        class:current={i === current}
        style:top="{layout.tops[i]}px"
        style:width="{THUMB_W}px"
        onclick={() => ongoto(i)}
        oncontextmenu={(e) => oncontext?.(e, i)}
        title="Page {pageLabel(pages, i)}"
        aria-label="Page {pageLabel(pages, i)}"
        aria-current={i === current ? 'page' : undefined}
      >
        <span class="paper" style:height="{layout.heights[i]}px"
          ><canvas use:thumbCanvas={i}></canvas>{#if marks.includes(i)}<i class="ribbon" title="Bookmarked"></i>{/if}</span
        >
        <span class="num">{pageLabel(pages, i)}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .thumbs {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .spacer {
    position: relative;
  }
  .thumb {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 0;
    border: 0;
    background: none;
    cursor: default;
  }
  .paper {
    position: relative;
    display: block;
    width: 100%;
    background: #fff;
    box-shadow: var(--page-shadow);
    border-radius: 2px;
    outline: 2px solid transparent;
    outline-offset: 2px;
  }
  .thumb:hover .paper {
    outline-color: var(--border);
  }
  .thumb.current .paper {
    outline-color: var(--accent);
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  /* A page you bookmarked with Ctrl+D. */
  .ribbon {
    position: absolute;
    top: -2px;
    right: 8px;
    width: 10px;
    height: 16px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
  }
  .num {
    font-size: 11.5px;
    color: var(--muted);
  }
  .thumb.current .num {
    color: var(--accent);
    font-weight: 600;
  }
</style>
