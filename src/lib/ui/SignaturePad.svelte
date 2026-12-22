<script lang="ts">
  // Make a signature: draw it, type it in a handwriting font, or import a picture
  // (its paper background is removed). The result is a trimmed transparent PNG.
  import { deviceWord, touchUi } from '$lib/platform';
  import { tick } from 'svelte';
  import { removeBackground, trimCanvas } from '$lib/edit/images';
  import Icon from './Icon.svelte';

  let { open = $bindable(false), onsave }: { open: boolean; onsave: (dataUrl: string) => void } = $props();

  type Mode = 'draw' | 'type' | 'import';
  let mode = $state<Mode>('draw');
  let name = $state('');
  let fontIndex = $state(0);
  let imported = $state<HTMLCanvasElement | null>(null);
  let pad: HTMLCanvasElement | undefined = $state();
  let preview: HTMLCanvasElement | undefined = $state();
  let drawn = $state(false);
  let error = $state('');

  // Handwriting fonts that ship with Windows, with fallbacks; Android has these two.
  const FONTS = touchUi ? ['"Dancing Script", cursive', '"Coming Soon", casual, cursive'] : ['"Segoe Script"', '"Lucida Handwriting"', '"Ink Free"', '"Brush Script MT", cursive'];
  const W = 520;
  const H = 180;
  const INK = '#1a1f36';

  let dialogEl: HTMLDivElement | undefined = $state();

  const FOCUSABLE = 'button:not(:disabled), input:not([hidden]):not(:disabled), select:not(:disabled), canvas[tabindex], [href]';

  // While open: focus moves into the dialog, Tab stays inside it, Escape closes it from
  // anywhere (also stopped from reaching the page's own Escape handling), and focus goes
  // back to whatever opened it.
  $effect(() => {
    if (!open) return;
    drawn = false;
    imported = null;
    error = '';
    tick().then(() => {
      resetPad();
      dialogEl?.querySelector<HTMLElement>('.tabs button.on')?.focus();
    });
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        open = false;
      } else if (e.key === 'Tab' && dialogEl) {
        const all = [...dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!all.length) return;
        const at = all.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : at === all.length - 1 ? 0 : at + 1;
        // Wrap only at the ends (or when focus escaped the dialog); the browser handles the rest.
        if (at === -1 || (e.shiftKey && at === 0) || (!e.shiftKey && at === all.length - 1)) {
          e.preventDefault();
          all[next].focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  });

  function resetPad() {
    if (!pad) return;
    pad.width = W * 2;
    pad.height = H * 2;
    const g = pad.getContext('2d')!;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, W, H);
    drawn = false;
  }

  // ---- drawing ----
  let last: { x: number; y: number } | null = null;
  function pos(e: PointerEvent) {
    const r = pad!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }
  function down(e: PointerEvent) {
    pad!.setPointerCapture(e.pointerId);
    last = pos(e);
  }
  function moveTo(e: PointerEvent) {
    if (!last || !pad) return;
    const g = pad.getContext('2d')!;
    g.strokeStyle = INK;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const p = pos(ev);
      // Pen pressure varies the width a little; mice report 0.5.
      g.lineWidth = 1.6 + (ev.pressure || 0.5) * 2.2;
      g.beginPath();
      g.moveTo(last.x, last.y);
      g.lineTo(p.x, p.y);
      g.stroke();
      last = p;
    }
    drawn = true;
  }

  // ---- typing ----
  $effect(() => {
    if (mode !== 'type' || !preview) return;
    const c = preview;
    c.width = W * 2;
    c.height = H * 2;
    const g = c.getContext('2d')!;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = INK;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 64;
    g.font = `${size}px ${FONTS[fontIndex]}`;
    while (size > 20 && g.measureText(name).width > W - 40) g.font = `${(size -= 4)}px ${FONTS[fontIndex]}`;
    g.fillText(name, W / 2, H / 2);
  });

  // ---- importing ----
  async function importFile(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    error = '';
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1200 / bmp.width, 600 / bmp.height);
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      removeBackground(c);
      imported = c;
    } catch {
      error = "That file isn't an image this app can read.";
    }
  }

  const ready = $derived(mode === 'draw' ? drawn : mode === 'type' ? !!name.trim() : !!imported);

  function save() {
    const src = mode === 'draw' ? pad : mode === 'type' ? preview : imported;
    const out = src && trimCanvas(src);
    if (!out) return;
    onsave(out.toDataURL('image/png'));
    open = false;
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scrim" onpointerdown={(e) => e.target === e.currentTarget && (open = false)}>
    <div class="dialog" role="dialog" aria-modal="true" aria-label="New signature" bind:this={dialogEl}>
      <header>
        <strong>New signature</strong>
        <button class="icon" title="Close" aria-label="Close" onclick={() => (open = false)}><Icon name="close" size={15} /></button>
      </header>
      <div class="tabs" role="group" aria-label="How to make the signature">
        {#each [['draw', 'Draw'], ['type', 'Type'], ['import', 'Image']] as [id, label] (id)}
          <button aria-pressed={mode === id} class:on={mode === id} onclick={() => (mode = id as Mode)}>{label}</button>
        {/each}
      </div>

      <div class="area">
        {#if mode === 'draw'}
          <canvas bind:this={pad} class="pad" onpointerdown={down} onpointermove={moveTo} onpointerup={() => (last = null)}></canvas>
          <span class="line"></span>
          {#if !drawn}<span class="placeholder">Sign here with your {touchUi ? '' : 'mouse, '}pen or finger</span>{/if}
        {:else if mode === 'type'}
          <canvas bind:this={preview} class="pad"></canvas>
        {:else}
          <div class="import">
            {#if imported}
              <img src={imported.toDataURL()} alt="Imported signature" />
            {:else}
              <p>Choose a photo or scan of your signature on white paper. The paper is made transparent.</p>
            {/if}
          </div>
        {/if}
      </div>

      <div class="controls">
        {#if mode === 'draw'}
          <button onclick={resetPad}>Clear</button>
        {:else if mode === 'type'}
          <!-- svelte-ignore a11y_autofocus -->
          <input bind:value={name} placeholder="Your name" autofocus />
          <select bind:value={fontIndex} aria-label="Style">
            {#each FONTS as f, i (f)}<option value={i}>Style {i + 1}</option>{/each}
          </select>
        {:else}
          <label class="file">Choose image…<input type="file" accept="image/*" onchange={importFile} hidden /></label>
        {/if}
        {#if error}<span class="error">{error}</span>{/if}
        <span class="grow"></span>
        <button onclick={() => (open = false)}>Cancel</button>
        <button class="primary" disabled={!ready} onclick={save}>Save signature</button>
      </div>
      <p class="privacy">Signatures are stored only on this {deviceWord}.</p>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.35);
  }
  .dialog {
    width: 580px;
    max-width: calc(100vw - 32px);
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    padding: 14px 18px 12px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 15px;
    color: var(--fg-strong);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg);
  }
  .icon:hover {
    background: var(--chrome-2);
  }
  .tabs {
    display: flex;
    gap: 4px;
    margin: 10px 0;
  }
  .tabs button {
    border: 0;
    border-radius: 4px;
    padding: 3px 10px;
    background: none;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .tabs button.on {
    background: var(--active);
    color: var(--fg-strong);
  }
  .area {
    position: relative;
    height: 180px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #fff;
    overflow: hidden;
  }
  .pad {
    width: 100%;
    height: 100%;
    touch-action: none;
    cursor: crosshair;
  }
  .line {
    position: absolute;
    left: 40px;
    right: 40px;
    bottom: 44px;
    border-bottom: 1px solid #c9ced8;
    pointer-events: none;
  }
  .placeholder {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: #9aa1ad;
    pointer-events: none;
  }
  .import {
    height: 100%;
    display: grid;
    place-items: center;
    color: #6b7280;
    padding: 0 30px;
    text-align: center;
  }
  .import img {
    max-width: 100%;
    max-height: 160px;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }
  .grow {
    flex: 1;
  }
  .controls button,
  .file {
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--fg);
    padding: 5px 12px;
    cursor: default;
  }
  .controls .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }
  .controls .primary:disabled {
    opacity: 0.5;
  }
  input,
  select {
    font: inherit;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 5px 8px;
  }
  input {
    width: 180px;
  }
  .error {
    color: var(--danger);
    font-size: 12px;
  }
  .privacy {
    margin: 10px 0 0;
    color: var(--muted);
    font-size: 11.5px;
  }
</style>
