<script lang="ts">
  // Document → Add Watermark. Text or a picture across chosen pages, drawn as page content
  // (src/lib/pdf/watermark.ts) in one undo step. The preview draws the same band maths on a
  // page of the current page's shape, so what you see is where it lands.
  import { parseRange } from '../pagerange';
  import type { Picture } from '../edit/images';
  import type { WatermarkSpec } from '../pdf/watermark';
  import { bandLength } from '../pdf/watermark';
  import type { RGB } from '../pdf/protocol';

  let {
    open = $bindable(false),
    count,
    current,
    currentLabel,
    pageSize,
    pickImage,
    onapply,
  }: {
    open?: boolean;
    count: number;
    current: number;
    currentLabel: string;
    /** The current page as shown, for the preview's shape. */
    pageSize: { width: number; height: number };
    pickImage: () => Promise<Picture | null>;
    onapply: (spec: Omit<WatermarkSpec, 'id'>, pages: number[], picture: Picture | null) => Promise<boolean>;
  } = $props();

  type Saved = { text: string; font: NonNullable<WatermarkSpec['font']>; color: string; opacity: number; scale: number; angle: number; behind: boolean };
  const KEY = 'pdfreader.watermark';
  const defaults: Saved = { text: 'CONFIDENTIAL', font: 'Helvetica-Bold', color: '#c0392b', opacity: 0.25, scale: 0.8, angle: 45, behind: false };
  const saved: Saved = (() => {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return defaults;
    }
  })();

  let dialog: HTMLDialogElement;
  let kind = $state<'text' | 'picture'>('text');
  let text = $state(saved.text);
  let font = $state(saved.font);
  let color = $state(saved.color);
  let opacity = $state(saved.opacity);
  let scale = $state(saved.scale);
  let angle = $state(saved.angle);
  let behind = $state(saved.behind);
  let which = $state<'all' | 'current' | 'range'>('all');
  let range = $state('');
  let picture = $state.raw<Picture | null>(null);
  let pictureUrl = $state('');
  let error = $state('');
  let busy = $state(false);

  $effect(() => {
    if (open && !dialog.open) {
      error = '';
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  });

  const hexToRgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

  async function choosePicture() {
    const p = await pickImage();
    if (!p) return;
    picture = p;
    if (pictureUrl) URL.revokeObjectURL(pictureUrl);
    const img = p.image;
    if (img.kind === 'rgba') {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.pixels), img.width, img.height), 0, 0);
      pictureUrl = c.toDataURL();
    } else pictureUrl = URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.kind === 'png' ? 'image/png' : 'image/jpeg' }));
  }

  // ---- preview -----------------------------------------------------------------------------
  const W = $derived(pageSize.width || 612);
  const H = $derived(pageSize.height || 792);
  const rad = $derived((angle * Math.PI) / 180);
  const band = $derived(scale * bandLength(W, H, rad));
  const fontFamily = $derived(font.startsWith('Times') ? 'Times New Roman, serif' : font.startsWith('Courier') ? 'Courier New, monospace' : 'Helvetica, Arial, sans-serif');
  const picH = $derived(picture ? (band * picture.height) / picture.width : 0);

  async function apply(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    let pages: number[];
    try {
      pages = which === 'all' ? [...Array(count).keys()] : which === 'current' ? [current] : parseRange(range, count);
    } catch (err) {
      error = (err as Error).message;
      return;
    }
    if (kind === 'text' && !text.trim()) return void (error = 'Type the watermark text');
    if (kind === 'picture' && !picture) return void (error = 'Choose a picture');
    error = '';
    busy = true;
    const spec: Omit<WatermarkSpec, 'id'> = {
      ...(kind === 'text' ? { text: text.trim(), font } : {}),
      color: hexToRgb(color),
      opacity,
      scale,
      angle,
      behind,
    };
    try {
      localStorage.setItem(KEY, JSON.stringify({ text, font, color, opacity, scale, angle, behind } satisfies Saved));
    } catch {
      /* not remembered: fine */
    }
    try {
      if (await onapply(spec, pages, kind === 'picture' ? picture : null)) dialog.close();
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} oncancel={(e) => (e.preventDefault(), dialog.close())}>
  {#if open}
    <form onsubmit={apply}>
      <h1>Add Watermark</h1>
      <div class="cols">
        <div class="opts">
          <fieldset disabled={busy}>
            <div class="seg" role="radiogroup" aria-label="Watermark kind">
              <label class:on={kind === 'text'}><input type="radio" bind:group={kind} value="text" /> Text</label>
              <label class:on={kind === 'picture'}><input type="radio" bind:group={kind} value="picture" /> Picture</label>
            </div>
            {#if kind === 'text'}
              <label class="row">Text <input type="text" bind:value={text} maxlength="200" /></label>
              <label class="row"
                >Font
                <select bind:value={font}>
                  <option value="Helvetica-Bold">Sans bold</option>
                  <option value="Helvetica">Sans</option>
                  <option value="Times-Bold">Serif bold</option>
                  <option value="Times-Roman">Serif</option>
                  <option value="Courier-Bold">Mono bold</option>
                </select>
                <input type="color" bind:value={color} aria-label="Colour" />
              </label>
            {:else}
              <div class="row">
                <button type="button" onclick={choosePicture}>{picture ? 'Change picture…' : 'Choose picture…'}</button>
                {#if picture}<small>{picture.width} × {picture.height}</small>{/if}
              </div>
            {/if}
            <label class="row">Opacity <input type="range" min="0.05" max="1" step="0.05" bind:value={opacity} /> <span class="val">{Math.round(opacity * 100)}%</span></label>
            <label class="row">Size <input type="range" min="0.1" max="1" step="0.05" bind:value={scale} /> <span class="val">{Math.round(scale * 100)}%</span></label>
            <label class="row">Angle <input type="range" min="-90" max="90" step="5" bind:value={angle} /> <span class="val">{angle}°</span></label>
            <label class="row"><input type="checkbox" bind:checked={behind} /> Behind the page content</label>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Pages</legend>
            <label><input type="radio" bind:group={which} value="all" /> {count === 1 ? "The page" : `All ${count} pages`}</label>
            <label><input type="radio" bind:group={which} value="current" /> Current page ({currentLabel})</label>
            <label class="row">
              <input type="radio" bind:group={which} value="range" /> Pages
              <input type="text" bind:value={range} placeholder="e.g. 1-3, 8" onfocus={() => (which = 'range')} aria-label="Pages to watermark" />
            </label>
          </fieldset>
        </div>
        <svg class="preview" viewBox="0 0 {W} {H}" aria-label="Preview">
          <rect width={W} height={H} fill="white" />
          {#each [0.12, 0.17, 0.22, 0.27, 0.32, 0.37] as y (y)}
            <rect x={W * 0.1} y={H * y} width={W * (y === 0.37 ? 0.5 : 0.8)} height={H * 0.018} fill="#d8d8d8" />
          {/each}
          <g transform="translate({W / 2} {H / 2}) rotate({-angle})" opacity={opacity}>
            {#if kind === 'text' && text.trim()}
              <text
                x="0"
                y={0.35 * band / Math.max(1, text.trim().length * 0.6)}
                text-anchor="middle"
                textLength={band}
                lengthAdjust="spacingAndGlyphs"
                font-family={fontFamily}
                font-weight={font.endsWith('Bold') ? 700 : 400}
                font-size={band / Math.max(1, text.trim().length * 0.6)}
                fill={color}>{text.trim()}</text
              >
            {:else if kind === 'picture' && pictureUrl}
              <image href={pictureUrl} x={-band / 2} y={-picH / 2} width={band} height={picH} />
            {/if}
          </g>
        </svg>
      </div>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" onclick={() => dialog.close()}>Cancel</button>
        <button type="submit" class="primary" disabled={busy}>{busy ? 'Adding…' : 'Add Watermark'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(640px, calc(100vw - 40px));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  form {
    padding: 20px 24px;
  }
  h1 {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--fg-strong);
  }
  .cols {
    display: grid;
    grid-template-columns: 1fr 200px;
    gap: 20px;
    align-items: start;
  }
  .preview {
    width: 200px;
    border: 1px solid var(--border);
    border-radius: 2px;
    box-shadow: var(--shadow);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0 0 14px;
    display: grid;
    gap: 8px;
  }
  legend {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin-bottom: 6px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .row input[type='text'],
  .row select {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .row input[type='range'] {
    flex: 1;
  }
  .val {
    width: 3.2em;
    text-align: right;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .seg {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 4px;
    overflow: hidden;
    width: max-content;
  }
  .seg label {
    padding: 4px 12px;
    cursor: pointer;
  }
  .seg label.on {
    background: var(--active);
    color: var(--fg-strong);
  }
  .seg input {
    display: none;
  }
  small {
    color: var(--muted);
  }
  .error {
    color: var(--danger);
    margin: 0 0 10px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
  .buttons button,
  .row button {
    padding: 6px 14px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--panel);
  }
  .buttons .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
</style>
