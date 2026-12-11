<script lang="ts">
  // Document → Page Numbers, Headers and Bates… Six positions along the top and bottom edges,
  // each a template ({page}, {pages}, {label}, {date}, {file}, {bates}), drawn as page content
  // (src/lib/pdf/pagestamp.ts) on the chosen pages in one undo step.
  import { parseRange } from '../pagerange';
  import { fillTemplates, TOKENS, type PageTextTemplate, type Slot } from '../edit/pagetext';
  import type { PageStampStyle } from '../pdf/pagestamp';
  import type { PageSize, RGB } from '../pdf/protocol';

  let {
    open = $bindable(false),
    pages,
    current,
    currentLabel,
    fileName,
    onapply,
  }: {
    open?: boolean;
    pages: PageSize[];
    current: number;
    currentLabel: string;
    fileName: string;
    onapply: (style: Omit<PageStampStyle, 'id'>, chosen: number[], texts: Partial<Record<Slot, string>>[]) => Promise<boolean>;
  } = $props();

  const SLOTS: { id: Slot; label: string }[] = [
    { id: 'tl', label: 'Top left' },
    { id: 'tc', label: 'Top centre' },
    { id: 'tr', label: 'Top right' },
    { id: 'bl', label: 'Bottom left' },
    { id: 'bc', label: 'Bottom centre' },
    { id: 'br', label: 'Bottom right' },
  ];

  let dialog: HTMLDialogElement;
  let slots = $state<Partial<Record<Slot, string>>>({ bc: 'Page {page} of {pages}' });
  let font = $state<PageStampStyle['font']>('Helvetica');
  let size = $state(10);
  let color = $state('#000000');
  let margin = $state(28);
  let bates = $state({ prefix: '', start: 1, digits: 6, suffix: '' });
  let which = $state<'all' | 'current' | 'range'>('all');
  let range = $state('');
  let error = $state('');
  let busy = $state(false);

  $effect(() => {
    if (open && !dialog.open) {
      error = '';
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  });

  const usesBates = $derived(Object.values(slots).some((t) => t?.includes('{bates}')));
  const today = () => new Date().toLocaleDateString();

  function preset(kind: 'numbers' | 'bates' | 'header') {
    if (kind === 'numbers') slots = { bc: 'Page {page} of {pages}' };
    else if (kind === 'bates') slots = { br: '{bates}' };
    else slots = { tl: '{file}', tr: '{date}', bc: '{page}' };
  }

  /** What the first chosen page will show, for the preview line. */
  const sample = $derived.by(() => {
    const first = which === 'current' ? current : 0;
    const t: PageTextTemplate = { slots, ...(usesBates ? { bates } : {}) };
    return fillTemplates(t, [first], pages, fileName, today())[0];
  });

  const hexToRgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

  async function apply(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    let chosen: number[];
    try {
      chosen = which === 'all' ? [...pages.keys()] : which === 'current' ? [current] : parseRange(range, pages.length);
    } catch (err) {
      error = (err as Error).message;
      return;
    }
    const t: PageTextTemplate = { slots, ...(usesBates ? { bates } : {}) };
    const texts = fillTemplates(t, chosen, pages, fileName, today());
    if (!texts.some((x) => Object.keys(x).length)) return void (error = 'Type something in at least one position');
    error = '';
    busy = true;
    try {
      if (await onapply({ font, size, color: hexToRgb(color), margin }, chosen, texts)) dialog.close();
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
      <h1>Page Numbers, Headers and Bates</h1>
      <div class="presets">
        <span>Start from</span>
        <button type="button" onclick={() => preset('numbers')}>Page numbers</button>
        <button type="button" onclick={() => preset('header')}>Header and footer</button>
        <button type="button" onclick={() => preset('bates')}>Bates numbers</button>
      </div>
      <fieldset disabled={busy} class="grid">
        {#each SLOTS as s (s.id)}
          <label>
            <span>{s.label}</span>
            <input type="text" bind:value={slots[s.id]} placeholder="—" spellcheck="false" />
            {#if sample[s.id]}<small title="On the first page">{sample[s.id]}</small>{/if}
          </label>
        {/each}
      </fieldset>
      <p class="hint">Use {TOKENS.join(' ')} in the text.</p>
      {#if usesBates}
        <fieldset disabled={busy} class="row">
          <legend>Bates</legend>
          <label>Prefix <input type="text" bind:value={bates.prefix} size="6" /></label>
          <label>Start <input type="number" min="0" bind:value={bates.start} /></label>
          <label>Digits <input type="number" min="1" max="12" bind:value={bates.digits} /></label>
          <label>Suffix <input type="text" bind:value={bates.suffix} size="4" /></label>
        </fieldset>
      {/if}
      <fieldset disabled={busy} class="row">
        <legend>Look</legend>
        <select bind:value={font} aria-label="Font">
          <option value="Helvetica">Sans</option>
          <option value="Helvetica-Bold">Sans bold</option>
          <option value="Times-Roman">Serif</option>
          <option value="Courier">Mono</option>
        </select>
        <label>Size <input type="number" min="5" max="48" bind:value={size} /></label>
        <label>Margin <input type="number" min="0" max="144" bind:value={margin} /> pt</label>
        <input type="color" bind:value={color} aria-label="Colour" />
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Pages</legend>
        <label><input type="radio" bind:group={which} value="all" /> {pages.length === 1 ? 'The page' : `All ${pages.length} pages`}</label>
        <label><input type="radio" bind:group={which} value="current" /> Current page ({currentLabel})</label>
        <label class="range">
          <input type="radio" bind:group={which} value="range" /> Pages
          <input type="text" bind:value={range} placeholder="e.g. 2-10" onfocus={() => (which = 'range')} aria-label="Pages" />
        </label>
      </fieldset>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" onclick={() => dialog.close()}>Cancel</button>
        <button type="submit" class="primary" disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(620px, calc(100vw - 40px));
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
  .presets {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 12px;
    color: var(--muted);
  }
  .presets button {
    padding: 3px 10px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: none;
    color: var(--fg);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0 0 12px;
    display: grid;
    gap: 6px;
  }
  .grid {
    grid-template-columns: repeat(3, 1fr);
    align-items: start;
    gap: 10px;
  }
  .grid label {
    display: grid;
    gap: 3px;
  }
  .grid span {
    font-size: 11.5px;
    color: var(--muted);
  }
  .grid small {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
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
    gap: 6px;
  }
  input[type='text'],
  input[type='number'],
  select {
    min-width: 0;
    padding: 4px 6px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  input[type='number'] {
    width: 5em;
  }
  .range input[type='text'] {
    flex: 1;
  }
  .hint {
    margin: -4px 0 12px;
    font-size: 11.5px;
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
  .buttons button {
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
