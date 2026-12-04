<script lang="ts">
  import { onMount } from 'svelte';
  import Viewer from '$lib/Viewer.svelte';
  import About from '$lib/about/About.svelte';
  import { PdfEngine } from '$lib/pdf/engine';
  import type { PageSize } from '$lib/pdf/protocol';
  import { isTauri, pickPdf, readPdf, savePdfAs, onFileDrop, onMenu, setWindowTitle } from '$lib/files';
  import { History, type HistoryState } from '$lib/edit/history';

  const engine = new PdfEngine();
  // Edit operations arrive in M2 (annotations); until then nothing is ever applied.
  const history = new History<never>(() => Promise.reject(new Error('No edit operations yet')));
  let hist = $state<HistoryState>(history.state);
  let viewer: Viewer | undefined = $state();
  let pages = $state.raw<PageSize[]>([]);
  let fileName = $state('');
  let filePath = $state<string | null>(null);
  let page = $state(0);
  let zoom = $state(1);
  let pageInput = $state('1');
  let error = $state('');
  let loading = $state(false);
  let dragging = $state(false);
  let aboutOpen = $state(false);
  let fileInput: HTMLInputElement;

  $effect(() => {
    pageInput = String(page + 1);
  });

  // Window title: file name, with a dot while there are unsaved changes.
  $effect(() => {
    setWindowTitle(fileName ? `${hist.dirty ? '• ' : ''}${fileName} — PDF Reader` : 'PDF Reader');
  });

  async function load(name: string, path: string | null, data: ArrayBuffer) {
    loading = true;
    error = '';
    try {
      pages = await engine.open(data);
      fileName = name;
      filePath = path;
      history.reset();
    } catch (e) {
      error = `Could not open ${name}: ${(e as Error).message}`;
    } finally {
      loading = false;
    }
  }

  async function openPath(path: string) {
    try {
      await load(path.split(/[\\/]/).pop()!, path, await readPdf(path));
    } catch (e) {
      error = String((e as Error).message ?? e);
    }
  }

  async function openDialog() {
    if (!isTauri) return fileInput.click();
    const path = await pickPdf();
    if (path) await openPath(path);
  }

  async function onPicked(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (file) await load(file.name, null, await file.arrayBuffer());
  }

  async function saveAs() {
    if (!pages.length) return;
    try {
      const path = await savePdfAs(await engine.save(), fileName, filePath);
      if (path) {
        filePath = path;
        fileName = path.split(/[\\/]/).pop()!;
        history.markSaved();
      }
    } catch (e) {
      error = `Save failed: ${(e as Error).message ?? e}`;
    }
  }

  function jump(e: Event) {
    e.preventDefault();
    const n = parseInt(pageInput, 10);
    if (!Number.isNaN(n)) viewer?.goToPage(n - 1);
  }

  function report(e: unknown) {
    error = String((e as Error)?.message ?? e);
  }

  // Every command, by the id the native menu uses. Keyboard shortcuts map onto these too.
  const commands: Record<string, () => unknown> = {
    open: openDialog,
    save_as: saveAs,
    undo: () => history.undo().catch(report),
    redo: () => history.redo().catch(report),
    zoom_in: () => viewer?.zoomBy(1.2),
    zoom_out: () => viewer?.zoomBy(1 / 1.2),
    fit_width: () => viewer?.fit(),
    about: () => (aboutOpen = true),
  };

  function isTextField(t: EventTarget | null) {
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  function onKey(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    let id: string | undefined;
    if (k === 'o') id = 'open';
    else if (k === 's' && e.shiftKey) id = 'save_as';
    else if (k === '=' || k === '+') id = 'zoom_in';
    else if (k === '-') id = 'zoom_out';
    else if (k === '0') id = 'fit_width';
    // Inside text fields, let the field do its own text undo.
    else if ((k === 'z' || k === 'y') && !isTextField(e.target)) id = k === 'z' && !e.shiftKey ? 'undo' : 'redo';
    if (!id) return;
    e.preventDefault();
    commands[id]();
  }

  onMount(() => {
    const unsubHistory = history.subscribe((s) => (hist = s));
    const offMenu = onMenu((id) => commands[id]?.());
    const off = onFileDrop({
      over: (v) => (dragging = v),
      drop: (path) => openPath(path),
    });
    return () => {
      unsubHistory();
      offMenu.then((fn) => fn());
      off.then((fn) => fn());
      engine.destroy();
    };
  });

  // Browser-only fallback for drag and drop (Tauri reports drops with real paths instead).
  function onBrowserDrop(e: DragEvent) {
    if (isTauri) return;
    e.preventDefault();
    dragging = false;
    const file = e.dataTransfer?.files[0];
    if (file) file.arrayBuffer().then((d) => load(file.name, null, d));
  }
</script>

<svelte:window onkeydown={onKey} />

<div
  class="app"
  role="application"
  ondragover={(e) => !isTauri && (e.preventDefault(), (dragging = true))}
  ondragleave={() => !isTauri && (dragging = false)}
  ondrop={onBrowserDrop}
>
  <header class="toolbar">
    <button class="primary" onclick={openDialog} title="Open (Ctrl+O)">Open</button>
    <button onclick={saveAs} disabled={!pages.length} title="Save a copy (Ctrl+Shift+S)">Save as…</button>
    <span class="name" title={filePath ?? fileName}>{fileName}</span>

    <div class="spacer"></div>

    {#if pages.length}
      <form class="pager" onsubmit={jump}>
        <input aria-label="Page number" bind:value={pageInput} onfocus={(e) => e.currentTarget.select()} />
        <span>/ {pages.length}</span>
      </form>
      <div class="zoom">
        <button onclick={() => viewer?.zoomBy(1 / 1.2)} title="Zoom out (Ctrl+−)">−</button>
        <button class="pct" onclick={() => viewer?.fit()} title="Fit width (Ctrl+0)">{Math.round(zoom * 100)}%</button>
        <button onclick={() => viewer?.zoomBy(1.2)} title="Zoom in (Ctrl+=)">+</button>
      </div>
    {/if}
    <button class="about" onclick={() => (aboutOpen = true)} title="About PDF Reader">About</button>
  </header>

  <main class="stage">
    {#if pages.length}
      <Viewer bind:this={viewer} {engine} {pages} onstate={(s) => ((page = s.page), (zoom = s.zoom))} />
    {:else}
      <div class="empty">
        <p class="title">Open a PDF to start</p>
        <p class="hint">Ctrl+O, or drop a file anywhere in this window</p>
        <button class="primary" onclick={openDialog}>Open PDF…</button>
      </div>
    {/if}

    {#if loading}<div class="toast">Opening…</div>{/if}
    {#if error}<button class="toast err" onclick={() => (error = '')}>{error}</button>{/if}
    {#if dragging}<div class="drop">Drop to open</div>{/if}
  </main>

  <About bind:open={aboutOpen} />

  <input bind:this={fileInput} type="file" accept="application/pdf,.pdf" hidden onchange={onPicked} />
</div>

<style>
  :global(:root) {
    --chrome-bg: #1f2125;
    --chrome-fg: #e6e7ea;
    --chrome-muted: #9a9ea8;
    --chrome-line: #2e3137;
    --chrome-hover: #2c2f35;
    --accent: #4c8dff;
    --canvas-bg: #3a3d43;
    color-scheme: dark;
    font-family: 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
    font-size: 13px;
  }
  :global(html, body) {
    margin: 0;
    height: 100%;
    overflow: hidden;
    background: var(--chrome-bg);
    color: var(--chrome-fg);
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 44px;
    padding: 0 10px;
    background: var(--chrome-bg);
    border-bottom: 1px solid var(--chrome-line);
    user-select: none;
  }
  .toolbar .spacer {
    flex: 1;
  }
  .name {
    margin-left: 8px;
    color: var(--chrome-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 40vw;
  }
  button {
    font: inherit;
    color: inherit;
    background: transparent;
    border: 1px solid var(--chrome-line);
    border-radius: 6px;
    padding: 5px 11px;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    background: var(--chrome-hover);
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  button.primary:hover {
    background: #3b7cf0;
  }
  .pager {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--chrome-muted);
  }
  .pager input {
    width: 3.2em;
    text-align: center;
    font: inherit;
    color: var(--chrome-fg);
    background: #16181b;
    border: 1px solid var(--chrome-line);
    border-radius: 6px;
    padding: 4px;
  }
  .about {
    margin-left: 10px;
  }
  .zoom {
    display: flex;
    margin-left: 10px;
  }
  .zoom button {
    border-radius: 0;
    margin-left: -1px;
    min-width: 32px;
  }
  .zoom button:first-child {
    border-radius: 6px 0 0 6px;
  }
  .zoom button:last-child {
    border-radius: 0 6px 6px 0;
  }
  .zoom .pct {
    min-width: 58px;
    font-variant-numeric: tabular-nums;
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--canvas-bg);
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 4px;
    text-align: center;
  }
  .empty .title {
    font-size: 18px;
    margin: 0;
  }
  .empty .hint {
    color: var(--chrome-muted);
    margin: 0 0 14px;
  }
  .toast {
    position: absolute;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    background: #111;
    border: 1px solid var(--chrome-line);
    padding: 8px 14px;
    border-radius: 8px;
  }
  .toast.err {
    border-color: #a33;
    color: #ffb4b4;
  }
  .drop {
    position: absolute;
    inset: 12px;
    display: grid;
    place-content: center;
    font-size: 18px;
    border: 2px dashed var(--accent);
    border-radius: 12px;
    background: rgb(76 141 255 / 0.12);
    pointer-events: none;
  }
</style>
