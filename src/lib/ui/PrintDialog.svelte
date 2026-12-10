<script lang="ts">
  // File → Print. Pages are chosen here, before anything is drawn, because the system
  // dialog's own page range only applies after every page has been prepared.
  import { CancelledError, type PdfEngine } from '../pdf/engine';
  import { parseRange } from '../pagerange';
  import { printPages } from '../print';

  let {
    open = $bindable(false),
    engine,
    count,
    current,
    currentLabel,
  }: { open?: boolean; engine: PdfEngine | null; count: number; current: number; currentLabel: string } = $props();

  let dialog: HTMLDialogElement;
  let which = $state<'all' | 'current' | 'range'>('all');
  let range = $state('');
  let annots = $state(true);
  let quality = $state<'standard' | 'high'>('standard');
  let error = $state('');
  let progress = $state<{ done: number; total: number } | null>(null);
  let abort: AbortController | null = null;

  $effect(() => {
    if (open && !dialog.open) {
      error = '';
      progress = null;
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  });

  function close() {
    abort?.abort();
    dialog.close();
  }

  async function print() {
    if (!engine) return;
    let pages: number[];
    try {
      pages = which === 'all' ? [...Array(count).keys()] : which === 'current' ? [current] : parseRange(range, count);
    } catch (e) {
      error = (e as Error).message;
      return;
    }
    error = '';
    abort = new AbortController();
    progress = { done: 0, total: pages.length };
    try {
      await printPages(engine, { pages, annots, dpi: quality === 'high' ? 300 : 150 }, (done) => (progress = { done, total: pages.length }), abort.signal);
      dialog.close();
    } catch (e) {
      if (!(e instanceof CancelledError)) error = `Couldn't print: ${(e as Error).message}`;
    } finally {
      abort = null;
      progress = null;
    }
  }
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} oncancel={(e) => (e.preventDefault(), close())}>
  {#if open}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (!progress) print();
      }}
    >
      <h1>Print</h1>
      <fieldset disabled={!!progress}>
        <legend>Pages</legend>
        <label><input type="radio" bind:group={which} value="all" /> All {count} pages</label>
        <label><input type="radio" bind:group={which} value="current" /> Current page ({currentLabel})</label>
        <label class="range">
          <input type="radio" bind:group={which} value="range" /> Pages
          <input type="text" bind:value={range} placeholder="e.g. 1-3, 8" onfocus={() => (which = 'range')} aria-label="Pages to print" />
        </label>
      </fieldset>
      <fieldset disabled={!!progress}>
        <legend>Options</legend>
        <label><input type="checkbox" bind:checked={annots} /> Include comments, highlights and drawings</label>
        <label>
          Quality
          <select bind:value={quality}>
            <option value="standard">Standard (150 dpi)</option>
            <option value="high">High (300 dpi, slower)</option>
          </select>
        </label>
      </fieldset>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if progress}
        <p class="progress">Preparing page {progress.done} of {progress.total}…</p>
        <progress max={progress.total} value={progress.done}></progress>
      {/if}
      <div class="buttons">
        <button type="button" onclick={close}>Cancel</button>
        <button type="submit" class="primary" disabled={!!progress}>Print…</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(420px, calc(100vw - 40px));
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
  fieldset {
    border: none;
    padding: 0;
    margin: 0 0 14px;
    display: grid;
    gap: 6px;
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
  .range input[type='text'],
  select {
    flex: 1;
    padding: 4px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .error {
    color: var(--danger);
    margin: 0 0 10px;
  }
  .progress {
    margin: 0 0 6px;
    color: var(--muted);
  }
  progress {
    width: 100%;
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
