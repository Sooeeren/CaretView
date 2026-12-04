<script lang="ts">
  // App shell. Layout: CaretFlow's title bar, menus, status bar and themes, around an
  // Acrobat-style workspace (tool rail, grey canvas, floating page controls, side panels).
  import { onMount } from 'svelte';
  import Viewer from '$lib/Viewer.svelte';
  import About from '$lib/about/About.svelte';
  import TitleBar, { type MenuDef } from '$lib/ui/TitleBar.svelte';
  import ToolRail, { TOOL_GROUPS, type ToolId } from '$lib/ui/ToolRail.svelte';
  import SidePanel, { type PanelId } from '$lib/ui/SidePanel.svelte';
  import Thumbnails from '$lib/ui/Thumbnails.svelte';
  import PageControls from '$lib/ui/PageControls.svelte';
  import StatusBar from '$lib/ui/StatusBar.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { THEMES, applyTheme, isDarkTheme, savedTheme, type ThemeChoice } from '$lib/ui/theme';
  import { PdfEngine } from '$lib/pdf/engine';
  import type { PageSize } from '$lib/pdf/protocol';
  import { isTauri, pickPdf, readPdf, savePdfAs, onFileDrop, setWindowTitle } from '$lib/files';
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
  let error = $state('');
  let loading = $state(false);
  let dragging = $state(false);
  let aboutOpen = $state(false);
  let fileInput: HTMLInputElement;

  let tool = $state<ToolId>('select');
  let spaceHand = $state(false);
  let panelOpen = $state(true);
  let panelTab = $state<PanelId>('pages');
  let theme = $state<ThemeChoice>(savedTheme());
  let dark = $state(false);

  const title = $derived(fileName ? `${hist.dirty ? '• ' : ''}${fileName} — PDF Reader` : 'PDF Reader');
  $effect(() => {
    setWindowTitle(title);
  });

  // ---- files --------------------------------------------------------------------------

  async function load(name: string, path: string | null, data: ArrayBuffer) {
    loading = true;
    error = '';
    try {
      pages = await engine.open(data);
      fileName = name;
      filePath = path;
      page = 0;
      history.reset();
    } catch (e) {
      error = `Couldn't open ${name}: ${(e as Error).message}`;
    } finally {
      loading = false;
    }
  }

  async function openPath(path: string) {
    try {
      await load(path.split(/[\\/]/).pop()!, path, await readPdf(path));
    } catch (e) {
      report(e);
    }
  }

  async function openDialog() {
    if (!isTauri) return fileInput.click();
    const path = await pickPdf();
    if (path) await openPath(path);
  }

  async function onPicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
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

  function report(e: unknown) {
    error = String((e as Error)?.message ?? e);
  }

  // ---- commands (menus and shortcuts share these ids) ---------------------------------------

  function setTheme(t: ThemeChoice) {
    theme = t;
    applyTheme(t);
    dark = isDarkTheme();
  }

  const commands: Record<string, () => unknown> = {
    open: openDialog,
    save_as: saveAs,
    exit: async () => (await import('@tauri-apps/api/window')).getCurrentWindow().close(),
    undo: () => history.undo().catch(report),
    redo: () => history.redo().catch(report),
    zoom_in: () => viewer?.zoomBy(1.2),
    zoom_out: () => viewer?.zoomBy(1 / 1.2),
    fit_width: () => viewer?.fit(),
    toggle_panel: () => (panelOpen = !panelOpen),
    tool_select: () => (tool = 'select'),
    tool_hand: () => (tool = 'hand'),
    toggle_theme: () => setTheme(dark ? 'paper' : 'ink'),
    about: () => (aboutOpen = true),
  };
  for (const t of THEMES) commands[`theme_${t.id}`] = () => setTheme(t.id);

  function command(id: string) {
    commands[id]?.();
  }

  const menus = $derived<MenuDef[]>([
    {
      label: 'File',
      items: [
        { id: 'open', label: 'Open…', kbd: 'Ctrl+O' },
        { id: 'save_as', label: 'Save As…', kbd: 'Ctrl+Shift+S', disabled: !pages.length },
        ...(isTauri ? [{ sep: true } as const, { id: 'exit', label: 'Exit' }] : []),
      ],
    },
    {
      label: 'Edit',
      items: [
        { id: 'undo', label: hist.undoLabel ? `Undo ${hist.undoLabel}` : 'Undo', kbd: 'Ctrl+Z', disabled: !hist.canUndo },
        { id: 'redo', label: hist.redoLabel ? `Redo ${hist.redoLabel}` : 'Redo', kbd: 'Ctrl+Y', disabled: !hist.canRedo },
      ],
    },
    {
      label: 'View',
      items: [
        { id: 'zoom_in', label: 'Zoom In', kbd: 'Ctrl+=', disabled: !pages.length },
        { id: 'zoom_out', label: 'Zoom Out', kbd: 'Ctrl+−', disabled: !pages.length },
        { id: 'fit_width', label: 'Fit Width', kbd: 'Ctrl+0', disabled: !pages.length },
        { sep: true },
        { id: 'toggle_panel', label: 'Side Panel', kbd: 'F4', checked: panelOpen },
        { sep: true },
        ...THEMES.map((t) => ({ id: `theme_${t.id}`, label: t.label, checked: theme === t.id })),
      ],
    },
    {
      label: 'Tools',
      items: TOOL_GROUPS.flatMap((group, g) => [
        ...(g ? [{ sep: true } as const] : []),
        ...group.map((t) => ({
          id: `tool_${t.id}`,
          label: t.comingIn ? `${t.label} (${t.comingIn})` : t.label,
          kbd: t.id === 'hand' ? 'Space' : t.key,
          checked: tool === t.id,
          disabled: !!t.comingIn,
        })),
      ]),
    },
    { label: 'Help', items: [{ id: 'about', label: 'About PDF Reader' }] },
  ]);

  // ---- keyboard ------------------------------------------------------------------------------

  function isTextField(t: EventTarget | null) {
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'F4') return (e.preventDefault(), command('toggle_panel'));
    const typing = isTextField(e.target);
    if (!(e.ctrlKey || e.metaKey)) {
      if (typing || e.altKey) return;
      if (e.key === ' ' && pages.length) {
        e.preventDefault(); // hold Space to pan, as in Acrobat
        spaceHand = true;
      } else if (e.key.toLowerCase() === 'v') command('tool_select');
      return;
    }
    if (e.altKey) return;
    const k = e.key.toLowerCase();
    let id: string | undefined;
    if (k === 'o') id = 'open';
    else if (k === 's' && e.shiftKey) id = 'save_as';
    else if (k === '=' || k === '+') id = 'zoom_in';
    else if (k === '-') id = 'zoom_out';
    else if (k === '0') id = 'fit_width';
    // Inside text fields, let the field do its own text undo.
    else if ((k === 'z' || k === 'y') && !typing) id = k === 'z' && !e.shiftKey ? 'undo' : 'redo';
    if (!id) return;
    e.preventDefault();
    command(id);
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') spaceHand = false;
  }

  onMount(() => {
    applyTheme(theme);
    dark = isDarkTheme();
    const unsubHistory = history.subscribe((s) => (hist = s));
    const off = onFileDrop({
      over: (v) => (dragging = v),
      drop: (path) => openPath(path),
    });
    return () => {
      unsubHistory();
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

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onblur={() => (spaceHand = false)} />

<div
  class="app"
  role="application"
  ondragover={(e) => !isTauri && (e.preventDefault(), (dragging = true))}
  ondragleave={() => !isTauri && (dragging = false)}
  ondrop={onBrowserDrop}
>
  <TitleBar {menus} {title} oncommand={command} />

  <div class="workspace">
    <ToolRail tool={spaceHand ? 'hand' : tool} onselect={(t) => (tool = t)} />

    <main class="stage">
      {#if pages.length}
        <Viewer
          bind:this={viewer}
          {engine}
          {pages}
          hand={tool === 'hand' || spaceHand}
          onstate={(s) => ((page = s.page), (zoom = s.zoom))}
        />
        <PageControls
          {page}
          count={pages.length}
          {zoom}
          ongoto={(p) => viewer?.goToPage(p)}
          onzoom={(f) => viewer?.zoomBy(f)}
          onfit={() => viewer?.fit()}
        />
      {:else}
        <div class="empty">
          <div class="empty-card">
            <div class="empty-icon"><Icon name="open" size={28} stroke={1.4} /></div>
            <p class="empty-title">Open a PDF to start reading</p>
            <p class="empty-hint">Press Ctrl+O, or drop a PDF anywhere in this window.</p>
            <button class="primary" onclick={openDialog}>Open PDF</button>
          </div>
        </div>
      {/if}

      {#if loading}<div class="toast">Opening…</div>{/if}
      {#if error}<button class="toast err" onclick={() => (error = '')} title="Dismiss">{error}</button>{/if}
      {#if dragging}<div class="drop">Drop to open</div>{/if}
    </main>

    <SidePanel bind:open={panelOpen} bind:tab={panelTab} hasDocument={pages.length > 0}>
      {#snippet pagesPanel()}
        <Thumbnails {engine} {pages} current={page} ongoto={(p) => viewer?.goToPage(p)} />
      {/snippet}
    </SidePanel>
  </div>

  <StatusBar
    path={filePath ?? fileName}
    pageSize={pages[page] ?? null}
    {page}
    count={pages.length}
    {zoom}
    {dark}
    ontheme={() => command('toggle_theme')}
  />

  <About bind:open={aboutOpen} />
  <input bind:this={fileInput} type="file" accept="application/pdf,.pdf" hidden onchange={onPicked} />
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .workspace {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    background: var(--canvas);
  }
  .empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }
  .empty-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 34px 44px 30px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: var(--shadow);
    text-align: center;
  }
  .empty-icon {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    margin-bottom: 14px;
    border-radius: 14px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .empty-title {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    color: var(--fg-strong);
  }
  .empty-hint {
    margin: 6px 0 18px;
    color: var(--muted);
  }
  button.primary {
    border: 0;
    border-radius: 7px;
    padding: 7px 18px;
    background: var(--accent);
    color: #fff;
    font-weight: 600;
    cursor: default;
  }
  button.primary:hover {
    filter: brightness(1.08);
  }
  .toast {
    position: absolute;
    left: 50%;
    bottom: 22px;
    transform: translateX(-50%);
    z-index: 6;
    padding: 8px 14px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
  }
  .toast.err {
    border-color: var(--danger);
    color: var(--danger);
    cursor: default;
  }
  .drop {
    position: absolute;
    inset: 12px;
    z-index: 7;
    display: grid;
    place-content: center;
    font-size: 17px;
    color: var(--accent);
    border: 2px dashed var(--accent);
    border-radius: 12px;
    background: var(--accent-soft);
    opacity: 0.92;
    pointer-events: none;
  }
</style>
