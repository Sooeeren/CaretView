<script lang="ts" module>
  // First pages already drawn, by path. A file that failed (moved, locked) is kept as
  // null so hovering it again doesn't retry. Closed when evicted so memory stays small.
  type Thumb = { bitmap: ImageBitmap; pages: number };
  const cache = new Map<string, Thumb | null>();
  const CACHE_MAX = 8;
  export const W = 232; // CSS px, the page itself
  const MAX_H = 310;
  const CARD_W = W + 20;

  function remember(path: string, thumb: Thumb | null) {
    cache.delete(path);
    cache.set(path, thumb);
    if (cache.size > CACHE_MAX) {
      const [oldest, t] = cache.entries().next().value!;
      t?.bitmap.close();
      cache.delete(oldest);
    }
  }
</script>

<script lang="ts">
  // A card with the first page of a recent file, shown while the mouse rests on it on
  // the start page. It opens the file in its own short-lived engine (never the main
  // thread), draws page 1 and throws the engine away.
  import { onDestroy } from 'svelte';
  import { PdfEngine } from '$lib/pdf/engine';
  import { readPdf } from '$lib/files';

  let { path, name, folder, x, y }: { path: string; name: string; folder: string; x: number; y: number } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let cardH = $state(0);
  let status = $state<'waiting' | 'loading' | 'ready' | 'failed'>('waiting');
  let pageCount = $state(0);
  let ratio = $state(1.414); // height / width, until the real page is known
  let engine: PdfEngine | undefined;
  let alive = true;

  function show(t: Thumb) {
    pageCount = t.pages;
    ratio = t.bitmap.height / t.bitmap.width;
    status = 'ready';
    // The canvas is only in the DOM once the card is "ready".
    requestAnimationFrame(() => {
      const ctx = canvas?.getContext('2d');
      if (!ctx) return;
      canvas!.width = t.bitmap.width;
      canvas!.height = t.bitmap.height;
      ctx.drawImage(t.bitmap, 0, 0);
    });
  }

  // A floating window that follows the pointer: below and to its right, flipped to the
  // other side when it would run off the window.
  const GAP = 18;
  const left = $derived(x + GAP + CARD_W > innerWidth - 8 ? Math.max(8, x - GAP - CARD_W) : x + GAP);
  const top = $derived(y + GAP + cardH > innerHeight - 8 ? Math.max(8, y - GAP - cardH) : y + GAP);

  $effect(() => {
    const p = path;
    status = 'waiting';
    if (cache.has(p)) {
      const hit = cache.get(p);
      if (hit) show(hit);
      else status = 'failed';
      return;
    }
    // Wait a moment so sweeping the mouse down the list doesn't open every file.
    const timer = setTimeout(async () => {
      status = 'loading';
      const e = new PdfEngine();
      engine = e;
      try {
        const sizes = await e.open(await readPdf(p));
        ratio = sizes[0].height / sizes[0].width;
        const dpr = devicePixelRatio;
        const w = Math.round(W * dpr);
        const h = Math.round(Math.min(MAX_H, W * ratio) * dpr);
        const bitmap = await e.render(0, w, h, 0).promise;
        const thumb = { bitmap, pages: sizes.length };
        remember(p, thumb);
        if (alive && p === path) show(thumb);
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

{#if status !== 'waiting'}
  <div class="card" bind:clientHeight={cardH} style:left="{left}px" style:top="{top}px" style:width="{CARD_W}px" role="tooltip">
    <div class="paper" style:height="{Math.min(MAX_H, W * ratio)}px">
      {#if status === 'ready'}
        <canvas bind:this={canvas}></canvas>
      {:else if status === 'failed'}
        <span class="none">No preview available</span>
      {:else}
        <span class="shimmer"></span>
      {/if}
    </div>
    <div class="meta">
      <strong>{name}</strong>
      <small>{status === 'ready' ? `${pageCount} ${pageCount === 1 ? 'page' : 'pages'} · ` : ''}{folder}</small>
    </div>
  </div>
{/if}

<style>
  .card {
    position: fixed;
    z-index: 40;
    padding: 10px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    box-shadow: var(--shadow), 0 16px 36px rgb(0 0 0 / 0.2);
    pointer-events: none;
    animation: rise 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.98);
    }
  }
  .paper {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    overflow: hidden;
    border-radius: 3px;
    background: #fff;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.08), 0 2px 8px rgb(0 0 0 / 0.14);
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    animation: fade 160ms ease-out;
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  .none {
    padding: 0 16px;
    text-align: center;
    color: #6b7080;
    font-size: 12px;
  }
  .shimmer {
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, #f1f2f5 30%, #fff 50%, #f1f2f5 70%) 0 0 / 200% 100%;
    animation: sweep 1.1s linear infinite;
  }
  @keyframes sweep {
    to {
      background-position: -200% 0;
    }
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin-top: 9px;
    min-width: 0;
  }
  .meta strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
    color: var(--fg-strong);
  }
  .meta small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl; /* keeps the end of a long path visible */
    text-align: left;
    color: var(--muted);
  }
</style>
