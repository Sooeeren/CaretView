<script lang="ts" module>
  import type { PdfEngine } from '../pdf/engine';

  // Recently shown previews per document, dropped whenever the document changes.
  const caches = new WeakMap<PdfEngine, Map<string, ImageBitmap>>();
  function cacheFor(engine: PdfEngine) {
    let c = caches.get(engine);
    if (!c) {
      const map = new Map<string, ImageBitmap>();
      c = map;
      caches.set(engine, map);
      engine.onChange(() => {
        for (const b of map.values()) b.close();
        map.clear();
      });
    }
    return c;
  }
  const CACHE_MAX = 12;
</script>

<script lang="ts">
  // A small picture of where an internal link goes ("see Figure 3", a citation),
  // shown while the mouse rests on the link, so the reader needn't leave their place.
  import { onDestroy } from 'svelte';
  import type { DocState } from '../doc.svelte';
  import { displaySize, pageToView } from '../pdf/coords';
  import { CancelledError } from '../pdf/engine';
  import type { LinkInfo } from '../pdf/protocol';
  import { pageLabel } from '../pagelabels';

  let { engine, doc, link, x, y }: { engine: PdfEngine; doc: DocState; link: LinkInfo; x: number; y: number } = $props();

  const W = 380; // CSS px
  const H = 220;
  let canvas: HTMLCanvasElement;
  let reqId = -1;
  let failed = $state(false);

  // Below and right of the pointer, flipped to stay inside the window.
  const left = $derived(x + 16 + W > innerWidth ? Math.max(8, x - 16 - W) : x + 16);
  const top = $derived(y + 20 + H + 24 > innerHeight ? Math.max(8, y - 20 - H - 24) : y + 20);

  function draw(b: ImageBitmap) {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    canvas.width = b.width;
    canvas.height = b.height;
    ctx.drawImage(b, 0, 0);
  }

  $effect(() => {
    const target = link.page!;
    const destY = link.y;
    const key = `${target}:${destY ?? 'top'}`;
    const cache = cacheFor(engine);
    const hit = cache.get(key);
    if (hit) return draw(hit);
    let alive = true;
    doc
      .loadPage(target)
      .then(async (data) => {
        if (!alive) return;
        const dpr = devicePixelRatio;
        const size = displaySize(data.geometry);
        const scale = W / size.width; // the target page fitted to the preview's width
        const fullW = Math.round(size.width * scale * dpr);
        const fullH = Math.round(size.height * scale * dpr);
        const h = Math.min(fullH, Math.round(H * dpr));
        // Start a little above the destination, as a reader's eye would land.
        const at = destY === undefined ? 0 : pageToView(data.geometry, { x: data.geometry.box.left, y: destY }, scale).y * dpr - 16 * dpr;
        const ry = Math.max(0, Math.min(fullH - h, Math.round(at)));
        const job = engine.render(target, fullW, h, -1e9, { x: 0, y: ry, fullWidth: fullW, fullHeight: fullH });
        reqId = job.reqId;
        const bitmap = await job.promise;
        if (cache.size >= CACHE_MAX) {
          const [oldest, b] = cache.entries().next().value!;
          b.close();
          cache.delete(oldest);
        }
        cache.set(key, bitmap);
        if (alive) draw(bitmap);
      })
      .catch((e) => {
        if (!(e instanceof CancelledError)) failed = true;
      });
    return () => {
      alive = false;
    };
  });

  onDestroy(() => engine.cancel([reqId]));
</script>

<div class="preview" style:left="{left}px" style:top="{top}px" style:width="{W}px" role="tooltip">
  <canvas bind:this={canvas} style:width="{W}px"></canvas>
  <div class="caption">{failed ? "Couldn't show this page" : `Page ${pageLabel(doc.pages, link.page!)}`}</div>
</div>

<style>
  .preview {
    position: fixed;
    z-index: 50;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
    overflow: hidden;
    pointer-events: none;
  }
  canvas {
    display: block;
    max-height: 220px;
    background: #fff;
  }
  .caption {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--muted);
    border-top: 1px solid var(--border);
  }
</style>
