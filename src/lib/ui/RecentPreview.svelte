<script lang="ts" module>
  // First pages already drawn, by path. A file that failed (moved, locked) is kept as
  // null so hovering it again doesn't retry. Closed when evicted so memory stays small.
  const cache = new Map<string, ImageBitmap | null>();
  const CACHE_MAX = 8;
  export const W = 220; // CSS px
  const MAX_H = 300;

  function remember(path: string, bitmap: ImageBitmap | null) {
    cache.delete(path);
    cache.set(path, bitmap);
    if (cache.size > CACHE_MAX) {
      const [oldest, b] = cache.entries().next().value!;
      b?.close();
      cache.delete(oldest);
    }
  }
</script>

<script lang="ts">
  // A picture of the first page of a recent file, shown while the mouse rests on it on
  // the start page. It opens the file in its own short-lived engine (never the main
  // thread), draws page 1 and throws the engine away.
  import { onDestroy } from 'svelte';
  import { PdfEngine } from '$lib/pdf/engine';
  import { readPdf } from '$lib/files';

  let { path, x, y }: { path: string; x: number; y: number } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let engine: PdfEngine | undefined;
  let alive = true;

  function draw(b: ImageBitmap) {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    canvas!.width = b.width;
    canvas!.height = b.height;
    ctx.drawImage(b, 0, 0);
    status = 'ready';
  }

  // Beside the row, flipped to stay inside the window.
  const left = $derived(Math.max(8, Math.min(x, innerWidth - W - 16)));
  const top = $derived(Math.max(8, Math.min(y, innerHeight - MAX_H - 16)));

  $effect(() => {
    const p = path;
    if (!canvas) return;
    status = 'loading';
    if (cache.has(p)) {
      const hit = cache.get(p);
      if (hit) draw(hit);
      else status = 'failed';
      return;
    }
    // Wait a moment so sweeping the mouse down the list doesn't open every file.
    const timer = setTimeout(async () => {
      const e = new PdfEngine();
      engine = e;
      try {
        const sizes = await e.open(await readPdf(p));
        const dpr = devicePixelRatio;
        const w = Math.round(W * dpr);
        const h = Math.round(Math.min(MAX_H, (W * sizes[0].height) / sizes[0].width) * dpr);
        const bitmap = await e.render(0, w, h, 0).promise;
        remember(p, bitmap);
        if (alive && p === path) draw(bitmap);
      } catch {
        remember(p, null);
        if (alive && p === path) status = 'failed';
      } finally {
        e.destroy();
        if (engine === e) engine = undefined;
      }
    }, 220);
    return () => clearTimeout(timer);
  });

  onDestroy(() => {
    alive = false;
    engine?.destroy();
  });
</script>

<div class="preview" class:hidden={status !== 'ready'} style:left="{left}px" style:top="{top}px" style:width="{W}px" role="tooltip">
  <canvas bind:this={canvas} style:width="{W}px"></canvas>
</div>

<style>
  .preview {
    position: fixed;
    z-index: 40;
    background: #fff;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    box-shadow: var(--shadow);
    overflow: hidden;
    pointer-events: none;
  }
  .preview.hidden {
    visibility: hidden; /* still mounted, so the canvas is there to draw on */
  }
  canvas {
    display: block;
    max-height: 300px;
  }
</style>
