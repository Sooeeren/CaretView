<script lang="ts">
  // Tools → Recognize Text (OCR). Picks the pages and languages, then shows progress while
  // the pages are read. Pages that already have text are read for the words in their pictures
  // only (diagrams, screenshots): their own text isn't added again, which would double every
  // search hit. Undo removes the whole run.
  import { deviceWord } from '$lib/platform';
  import { parseRange } from '../pagerange';
  import { OCR_LANGS, type OcrProgress } from '../ocr/ocr';

  let {
    open = $bindable(false),
    count,
    current,
    currentLabel,
    textCounts,
    onrun,
  }: {
    open?: boolean;
    count: number;
    current: number;
    currentLabel: string;
    /** Body text objects on each page (0: a scan without text). */
    textCounts: () => Promise<number[]>;
    /** Read the pages and add their text; throws with a message for the user. */
    onrun: (pages: number[], langs: string[], progress: (p: OcrProgress) => void, signal: AbortSignal) => Promise<void>;
  } = $props();

  const KEY = 'pdfreader.ocr.langs';
  const initialLangs = (): string[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (Array.isArray(saved)) {
        const known = saved.filter((c) => OCR_LANGS.some((l) => l.code === c));
        if (known.length) return known;
      }
    } catch {
      /* fall through */
    }
    // English, plus the language the computer is set to when it is one of ours.
    const ui = (navigator.language || 'en').slice(0, 2);
    const map: Record<string, string> = { de: 'deu', fr: 'fra', es: 'spa', it: 'ita', pt: 'por', nl: 'nld' };
    return map[ui] ? ['eng', map[ui]] : ['eng'];
  };

  let dialog: HTMLDialogElement;
  let which = $state<'scans' | 'current' | 'range'>('scans');
  let range = $state('');
  let langs = $state<string[]>(initialLangs());
  let counts = $state<number[] | null>(null);
  let error = $state('');
  let busy = $state(false);
  let progress = $state<OcrProgress | null>(null);
  let controller: AbortController | null = null;

  const scans = $derived(counts ? counts.flatMap((n, i) => (n === 0 ? [i] : [])) : []);

  $effect(() => {
    if (open && !dialog.open) {
      error = '';
      progress = null;
      counts = null;
      which = 'scans';
      dialog.showModal();
      textCounts()
        .then((c) => {
          counts = c;
          if (!c.includes(0)) which = 'current';
        })
        .catch((e) => (error = (e as Error).message));
    } else if (!open && dialog.open) dialog.close();
  });

  /** Chosen pages, or an error message. */
  function chosen(): number[] | string {
    try {
      return which === 'scans' ? scans : which === 'current' ? [current] : parseRange(range, count);
    } catch (err) {
      return (err as Error).message;
    }
  }

  const withText = $derived.by(() => {
    const pages = chosen();
    return counts && typeof pages !== 'string' ? pages.filter((p) => counts![p] > 0).length : 0;
  });

  /** "This page" / "One of these" / "3 of these", for the note about pages with text. */
  function withTextLabel(n: number): string {
    const all = chosen();
    const total = typeof all === 'string' ? 0 : all.length;
    if (total === 1) return 'This page';
    return n === 1 ? 'One of these' : n === total ? 'All of these' : `${n} of these`;
  }

  async function run(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !counts) return;
    const pages = chosen();
    if (typeof pages === 'string') return void (error = pages);
    const todo = pages;
    if (!langs.length) return void (error = 'Choose at least one language');
    if (!todo.length) return void (error = 'Choose the pages to read');
    error = '';
    busy = true;
    progress = { done: 0, total: todo.length, fraction: 0 };
    try {
      localStorage.setItem(KEY, JSON.stringify(langs));
    } catch {
      /* not remembered: fine */
    }
    controller = new AbortController();
    try {
      await onrun(todo, langs, (p) => (progress = p), controller.signal);
      dialog.close();
    } catch (err) {
      error = (err as Error).message;
      progress = null;
    } finally {
      busy = false;
      controller = null;
    }
  }

  function cancel() {
    if (controller) controller.abort();
    else dialog.close();
  }
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} oncancel={(e) => (e.preventDefault(), cancel())}>
  {#if open}
    <form onsubmit={run}>
      <h1>Recognize Text</h1>
      <p class="intro">Reads scanned pages and adds their text invisibly, so you can search, select and copy it. The pages look the same, and nothing leaves this {deviceWord}.</p>
      <fieldset disabled={busy}>
        <legend>Pages</legend>
        <label>
          <input type="radio" bind:group={which} value="scans" disabled={counts !== null && !scans.length} />
          {#if counts === null}
            Pages without text (checking…)
          {:else if !scans.length}
            Pages without text (none: every page has text)
          {:else if scans.length === count}
            {count === 1 ? 'The page' : `All ${count} pages`}
          {:else}
            Pages without text ({scans.length} of {count})
          {/if}
        </label>
        <label><input type="radio" bind:group={which} value="current" /> Current page ({currentLabel})</label>
        <label class="row">
          <input type="radio" bind:group={which} value="range" /> Pages
          <input type="text" bind:value={range} placeholder="e.g. 1-3, 8" onfocus={() => (which = 'range')} aria-label="Pages to recognize" />
        </label>
        {#if withText}
          <small>
            {withTextLabel(withText)} already
            {withText === 1 ? 'has' : 'have'} text: only words in pictures are added, such as labels in diagrams.
          </small>
        {/if}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Languages on the pages</legend>
        <div class="langs">
          {#each OCR_LANGS as l (l.code)}
            <label><input type="checkbox" bind:group={langs} value={l.code} /> {l.name}</label>
          {/each}
        </div>
        <small>Tick only the languages the document uses: each extra one makes reading slower and less accurate.</small>
      </fieldset>
      {#if progress}
        <div class="progress" role="status" aria-live="polite">
          <progress max="1" value={progress.fraction}></progress>
          <span>{progress.done < progress.total ? `Reading page ${progress.done + 1} of ${progress.total}…` : 'Adding the text…'}</span>
        </div>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" onclick={cancel}>{busy ? 'Stop' : 'Cancel'}</button>
        <button type="submit" class="primary" disabled={busy || counts === null}>{busy ? 'Recognizing…' : 'Recognize Text'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(480px, calc(100vw - 40px));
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
    margin: 0 0 8px;
    font-size: 18px;
    color: var(--fg-strong);
  }
  .intro {
    margin: 0 0 16px;
    color: var(--muted);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0 0 16px;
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
  .row input[type='text'] {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .langs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 6px 12px;
  }
  small {
    color: var(--muted);
  }
  .progress {
    display: grid;
    gap: 6px;
    margin-bottom: 12px;
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
  .progress span {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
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
