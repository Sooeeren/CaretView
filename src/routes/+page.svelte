<script lang="ts">
  // App shell. Layout: CaretFlow's title bar, menus, status bar and themes, around an
  // Acrobat-style workspace (tool rail, options bar, grey canvas, floating page
  // controls, side panels). Every planned feature appears in the UI; ones that haven't
  // shipped carry their milestone ("M5") and are disabled.
  import { onMount, tick } from 'svelte';
  import Viewer from '$lib/viewer/Viewer.svelte';
  import type { OverlayActions } from '$lib/viewer/PageOverlay.svelte';
  import type { EditActions } from '$lib/viewer/EditLayer.svelte';
  import SignaturePad from '$lib/ui/SignaturePad.svelte';
  import PageOrganizer from '$lib/ui/PageOrganizer.svelte';
  import { drawStamp, pictureFromBlob, pictureFromCanvas, pictureFromDataUrl, rectAround, STAMPS, today, type Picture } from '$lib/edit/images';
  import { signatures } from '$lib/edit/library.svelte';
  import { pageRectToView } from '$lib/pdf/coords';
  import About from '$lib/about/About.svelte';
  import TitleBar, { type MenuDef, type MenuItem } from '$lib/ui/TitleBar.svelte';
  import ToolRail from '$lib/ui/ToolRail.svelte';
  import OptionsBar from '$lib/ui/OptionsBar.svelte';
  import SidePanel, { PANELS, type PanelId } from '$lib/ui/SidePanel.svelte';
  import Thumbnails from '$lib/ui/Thumbnails.svelte';
  import OutlinePanel from '$lib/ui/OutlinePanel.svelte';
  import SearchPanel from '$lib/ui/SearchPanel.svelte';
  import CommentsPanel from '$lib/ui/CommentsPanel.svelte';
  import PageControls from '$lib/ui/PageControls.svelte';
  import StatusBar from '$lib/ui/StatusBar.svelte';
  import Dialog, { type DialogSpec } from '$lib/ui/Dialog.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import CommandPalette from '$lib/ui/CommandPalette.svelte';
  import type { PaletteCommand } from '$lib/palette';
  import { addRecent, loadRecent, removeRecent, storeRecent } from '$lib/recent';
  import { THEMES, applyTheme, isDarkTheme, savedTheme, type ThemeChoice } from '$lib/ui/theme';
  import { CATEGORIES, type Milestone } from '$lib/features';
  import { tools, SWATCHES } from '$lib/tools.svelte';
  import { DocState } from '$lib/doc.svelte';
  import { CancelledError, PasswordError, PdfEngine } from '$lib/pdf/engine';
  import type { AnnotInfo, AnnotSpec, EditOp, PageSize, PdfRect, RGB } from '$lib/pdf/protocol';
  import { lineRects, quadsFromRects } from '$lib/pdf/text';
  import {
    isTauri,
    pickPdf,
    readPdf,
    writeFile,
    savePdfAs,
    saveText,
    openExternal,
    userName,
    recovery,
    recoveryKey,
    onFileDrop,
    onOpenRequests,
    openDefaultAppSettings,
    onCloseRequested,
    setWindowTitle,
    pickFiles,
    mimeOf,
  } from '$lib/files';
  import { latestOnly } from '$lib/latest';
  import { History, type HistoryState } from '$lib/edit/history';

  const engine = new PdfEngine();
  const doc = new DocState(engine);
  const history = new History<EditOp>((op) => engine.apply(op));
  let hist = $state<HistoryState>(history.state);
  // Edits often carry values read from reactive state (colours, strokes); the worker
  // needs plain data it can clone, so snapshot them here, once, for every caller.
  doc.reveal = (p, rect) => {
    // The page may not be on screen yet: go there first, then bring the spot into view.
    viewer?.goToPage(p);
    doc.loadPage(p).then(() => viewer?.revealRect(p, rect));
  };
  doc.edit = (label, op, mergeKey) => history.do(label, $state.snapshot(op) as EditOp | EditOp[], mergeKey).catch(report);

  let viewer: Viewer | undefined = $state();
  let searchFocus = $state(0);
  let fileName = $state('');
  let filePath = $state<string | null>(null);
  let page = $state(0);
  let zoom = $state(1);
  let fitWidth = $state(true);
  let error = $state('');
  let notice = $state('');
  let loading = $state(false);
  let dragging = $state(false);
  let aboutOpen = $state(false);
  let paletteOpen = $state(false);
  let recent = $state(loadRecent());
  function setRecent(list: string[]) {
    recent = list;
    storeRecent(list);
  }
  const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
  const folderOf = (path: string) => path.slice(0, -nameOf(path).length - 1);
  let fileInput: HTMLInputElement;
  let author = '';

  let spaceHand = $state(false);
  let panelOpen = $state(true);
  let panelTab = $state<PanelId>('pages');
  let theme = $state<ThemeChoice>(savedTheme());
  let dark = $state(false);
  /** Unsaved changes that came from a recovery file rather than this session's history. */
  let restoredDirty = $state(false);

  const pages = $derived(doc.pages);
  const hasDoc = $derived(pages.length > 0);
  const dirty = $derived(hist.dirty || restoredDirty);
  const title = $derived(fileName ? `${dirty ? '• ' : ''}${fileName} — PDF Reader` : 'PDF Reader');
  $effect(() => {
    setWindowTitle(title);
  });

  // ---- dialogs ------------------------------------------------------------------------

  let dialog = $state<DialogSpec | null>(null);
  let resolveDialog: ((r: { id: string; value: string }) => void) | null = null;
  function ask(spec: DialogSpec) {
    // Only one question at a time: an earlier one still open counts as cancelled.
    resolveDialog?.({ id: 'cancel', value: '' });
    dialog = spec;
    return new Promise<{ id: string; value: string }>((r) => (resolveDialog = r));
  }
  function closeDialog(id: string, value: string) {
    dialog = null;
    resolveDialog?.({ id, value });
    resolveDialog = null;
  }

  function report(e: unknown) {
    if (e instanceof CancelledError) return;
    error = String((e as Error)?.message ?? e);
  }

  function flash(msg: string) {
    notice = msg;
    setTimeout(() => notice === msg && (notice = ''), 2200);
  }

  // ---- opening ------------------------------------------------------------------------

  const docKey = () => (filePath ? recoveryKey(filePath) : recoveryKey(`untitled:${fileName}`));

  async function open(name: string, path: string | null, data: ArrayBuffer, opts: { restored?: boolean } = {}) {
    loading = true;
    error = '';
    try {
      let sizes: PageSize[];
      try {
        sizes = await engine.open(data);
      } catch (e) {
        if (!(e instanceof PasswordError)) throw e;
        sizes = await unlock(name, e.message);
      }
      doc.reset(sizes);
      fileName = name;
      filePath = path;
      if (path) setRecent(addRecent(recent, path));
      page = 0;
      history.reset();
      restoredDirty = !!opts.restored;
      tools.select('select');
      await tick();
      const pos = loadPosition();
      if (pos) viewer?.restore({ page: pos.page, zoom: pos.fit ? undefined : pos.zoom });
    } catch (e) {
      if (!(e instanceof CancelledError)) error = `Couldn't open ${name}: ${(e as Error).message}`;
    } finally {
      loading = false;
    }
  }

  async function unlock(name: string, message: string): Promise<PageSize[]> {
    let err = '';
    for (;;) {
      const r = await ask({
        title: 'Password required',
        message: `${name} is protected. ${message === 'This PDF is password-protected' ? 'Enter its password to open it.' : ''}`,
        password: true,
        error: err,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'ok', label: 'Open', primary: true },
        ],
      });
      if (r.id !== 'ok') throw new CancelledError();
      try {
        return await engine.unlock(r.value);
      } catch (e) {
        if (!(e instanceof PasswordError)) throw e;
        err = e.message;
      }
    }
  }

  async function openPath(path: string) {
    if (!(await confirmUnsaved())) return;
    const name = path.split(/[\\/]/).pop()!;
    try {
      const key = recoveryKey(path);
      const info = await recovery.info(key, path).catch(() => null);
      if (info && (info.original_ms === null || info.saved_ms > info.original_ms)) {
        const r = await ask({
          title: 'Restore unsaved changes?',
          message: `PDF Reader closed with unsaved changes to ${name} (autosaved ${new Date(info.saved_ms).toLocaleString()}).`,
          buttons: [
            { id: 'discard', label: 'Discard', danger: true },
            { id: 'restore', label: 'Restore', primary: true },
          ],
        });
        if (r.id === 'restore') return await open(name, path, await recovery.read(key), { restored: true });
        if (r.id === 'discard') await recovery.clear(key);
      }
      await open(name, path, await readPdf(path));
    } catch (e) {
      // Most likely moved or deleted: don't keep offering it.
      setRecent(removeRecent(recent, path));
      report(e);
    }
  }

  /** Open requests from outside run one at a time; while one waits on a question, the latest wins. */
  const openLatest = latestOnly(openPath);

  async function openDialog() {
    if (!isTauri) {
      if (await confirmUnsaved()) fileInput.click();
      return;
    }
    const path = await pickPdf();
    if (path) await openPath(path);
  }

  async function onPicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await open(file.name, null, await file.arrayBuffer());
  }

  // ---- saving -----------------------------------------------------------------------------

  let saving = false;
  async function save(): Promise<boolean> {
    if (!hasDoc || saving) return false;
    commitTyping();
    if (!isTauri || !filePath) return saveAs();
    saving = true;
    try {
      await history.idle();
      await writeFile(filePath, await engine.save());
      afterSave();
      flash('Saved');
      return true;
    } catch (e) {
      report(e);
      return false;
    } finally {
      saving = false;
    }
  }

  async function saveAs(): Promise<boolean> {
    if (!hasDoc) return false;
    commitTyping();
    try {
      await history.idle();
      const oldKey = docKey();
      const path = await savePdfAs(await engine.save(), fileName, filePath);
      if (path === null) return false;
      await recovery.clear(oldKey);
      if (path) {
        filePath = path;
        fileName = path.split(/[\\/]/).pop()!;
      }
      afterSave();
      return true;
    } catch (e) {
      report(e);
      return false;
    }
  }

  function afterSave() {
    history.markSaved();
    restoredDirty = false;
    recovery.clear(docKey());
  }

  /** Before closing or replacing the document. Resolves true when it's fine to go on. */
  async function confirmUnsaved(): Promise<boolean> {
    commitTyping();
    await history.idle();
    if (!dirty) return true;
    const r = await ask({
      title: 'Save your changes?',
      message: `${fileName} has changes that haven't been saved.`,
      buttons: [
        { id: 'discard', label: "Don't save", danger: true },
        { id: 'cancel', label: 'Cancel' },
        { id: 'save', label: 'Save', primary: true },
      ],
    });
    if (r.id === 'save') return save();
    if (r.id === 'discard') {
      await recovery.clear(docKey());
      history.reset();
      restoredDirty = false;
      return true;
    }
    return false;
  }

  // Autosave a recovery copy every 30 s while there are unsaved changes.
  let changeCount = 0;
  let autosavedAt = 0;
  async function autosave() {
    if (!isTauri || !dirty || !hasDoc || changeCount === autosavedAt) return;
    const count = changeCount;
    try {
      await recovery.write(docKey(), await engine.save());
      autosavedAt = count;
    } catch (e) {
      console.warn('Autosave failed', e);
    }
  }

  // ---- remembered position ------------------------------------------------------------------

  const POS_KEY = 'pdfreader.positions';
  const posKey = () => filePath ?? `${fileName}:${pages.length}`;
  function loadPosition(): { page: number; zoom: number; fit: boolean } | null {
    try {
      return JSON.parse(localStorage.getItem(POS_KEY) ?? '{}')[posKey()] ?? null;
    } catch {
      return null;
    }
  }
  let posTimer: ReturnType<typeof setTimeout> | undefined;
  function savePosition() {
    clearTimeout(posTimer);
    posTimer = setTimeout(() => {
      if (!hasDoc) return;
      let all: Record<string, { page: number; zoom: number; fit: boolean; t: number }> = {};
      try {
        all = JSON.parse(localStorage.getItem(POS_KEY) ?? '{}');
      } catch {}
      all[posKey()] = { page, zoom, fit: fitWidth, t: Date.now() };
      // Keep the 300 most recent.
      const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 300);
      localStorage.setItem(POS_KEY, JSON.stringify(Object.fromEntries(keep)));
    }, 400);
  }

  // ---- editing ------------------------------------------------------------------------------

  const MARK_LABEL = { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikeout', squiggly: 'Squiggly' };

  const actions: OverlayActions = {
    markup(p, subtype, rects, opts = {}) {
      if (!rects.length) return;
      const id = crypto.randomUUID();
      const color = opts.color ?? tools.color(subtype);
      doc
        .edit(MARK_LABEL[subtype], {
          type: 'addAnnot',
          annot: { id, page: p, subtype, quads: quadsFromRects(rects), color, opacity: 1, contents: '', author },
        })
        .then(() => {
          if (!opts.openNote) return;
          doc.focusNote = true;
          doc.selectedAnnot = { page: p, id };
        });
    },
    async followLink(link) {
      if (link.page !== undefined) return viewer?.goToPoint(link.page, link.y);
      if (!link.uri) return;
      const r = await ask({
        title: 'Open this link?',
        message: 'It will open in your web browser.',
        detail: link.uri,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'open', label: 'Open link', primary: true },
        ],
      });
      if (r.id === 'open') openExternal(link.uri).catch(report);
    },
    copy(text) {
      if (!text) return;
      navigator.clipboard.writeText(text).then(() => flash('Copied'), report);
      doc.selection = null;
    },
  };

  function deleteSelectedAnnot() {
    const g = doc.selectedGroup;
    if (g) {
      doc.selectedGroup = null;
      const ids = g.ids.filter((id) => doc.findAnnot(g.page, id)?.editable);
      if (ids.length) doc.edit('Delete', ids.map((id) => ({ type: 'removeAnnot' as const, page: g.page, id })));
      return;
    }
    const s = doc.selectedAnnot;
    const a = s && doc.findAnnot(s.page, s.id);
    if (!a?.editable) return;
    doc.selectedAnnot = null;
    doc.edit(`Delete ${a.subtype}`, { type: 'removeAnnot', page: a.page, id: a.id });
  }

  // ---- pictures, signatures, stamps -------------------------------------------------------------

  let signatureOpen = $state(false);
  let signatureWaiting: ((url: string | null) => void) | null = null;

  /** Open the signature pad; resolves with the new signature, or null if closed. */
  function newSignature(): Promise<string | null> {
    signatureWaiting?.(null);
    signatureOpen = true;
    return new Promise((r) => (signatureWaiting = r));
  }

  $effect(() => {
    if (!signatureOpen && signatureWaiting) {
      signatureWaiting(null);
      signatureWaiting = null;
    }
  });

  function onSignatureSaved(url: string) {
    signatures.add(url);
    tools.setOpt('signature', 0, 'signature');
    signatureWaiting?.(url);
    signatureWaiting = null;
  }

  const editActions: EditActions = {
    author: () => author,
    async pickImage() {
      const [file] = await pickFiles('image');
      return file ? pictureFromBlob(new Blob([file.data], { type: file.type })) : null;
    },
    async signature() {
      const url = signatures.list[tools.opt('signature', 'signature')] ?? signatures.list[0] ?? (await newSignature());
      return url ? pictureFromDataUrl(url) : null;
    },
    async stamp(kind) {
      if (kind === 'datestamp') return pictureFromCanvas(drawStamp(today().toUpperCase(), [37, 99, 235], author ? `RECEIVED · ${author.toUpperCase()}` : 'RECEIVED'));
      const def = STAMPS.find((s) => s.id === tools.opt('stamp', 'stamp')) ?? STAMPS[0];
      return pictureFromCanvas(drawStamp(def.label, def.color, `${today()}${author ? ` · ${author}` : ''}`));
    },
    async snapshot(p, rect) {
      try {
        const data = await doc.loadPage(p);
        const s = 2.5; // pixels per point: sharp enough to paste into documents
        const r = pageRectToView(data.geometry, rect, s);
        const full = pageRectToView(data.geometry, data.geometry.box, s);
        const w = Math.max(1, Math.round(r.width));
        const h = Math.max(1, Math.round(r.height));
        const bmp = await engine.render(p, w, h, -3e9, { x: Math.round(r.x), y: Math.round(r.y), fullWidth: Math.round(full.width), fullHeight: Math.round(full.height) }).promise;
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d')!.drawImage(bmp, 0, 0);
        bmp.close();
        const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
        if (!blob) throw new Error("Couldn't copy the picture");
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        flash('Copied as a picture. Paste it anywhere, or here with Ctrl+V');
      } catch (e) {
        report(e);
      }
    },
    flash,
  };

  /** Put a picture on a page as a stamp annotation, centred on a point. */
  async function insertPicture(pic: Picture, at: { page: number; x: number; y: number } | null, label = 'Image') {
    const target = at ?? (await viewer?.centerPoint());
    if (!target) return;
    const data = await doc.loadPage(target.page);
    const spec: AnnotSpec = {
      id: crypto.randomUUID(),
      page: target.page,
      subtype: 'stamp',
      color: [0, 0, 0],
      opacity: 1,
      contents: label,
      author,
      rect: rectAround(target.x, target.y, pic, Math.min(240, pic.width * 0.75), data.geometry.box),
      image: pic.image,
    };
    await doc.edit(`Insert ${label.toLowerCase()}`, { type: 'addAnnot', annot: spec });
    tools.select('select');
    doc.selectedAnnot = { page: target.page, id: spec.id };
  }

  async function insertImageFiles(files: { data: ArrayBuffer | Blob; type: string }[], at: { page: number; x: number; y: number } | null) {
    for (const [i, f] of files.entries()) {
      try {
        const pic = await pictureFromBlob(f.data instanceof Blob ? f.data : new Blob([f.data], { type: f.type }));
        await insertPicture(pic, at && { ...at, x: at.x + i * 18, y: at.y - i * 18 });
      } catch (e) {
        report(e);
      }
    }
  }

  // Paste a picture from the clipboard onto the page in view.
  function onPaste(e: ClipboardEvent) {
    if (!hasDoc || isTextField(e.target)) return;
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    insertImageFiles(files.map((f) => ({ data: f, type: f.type })), null);
  }

  // ---- pages ----------------------------------------------------------------------------------------

  let organizerOpen = $state(false);

  async function insertPdfPages(at: number) {
    try {
      const files = await pickFiles('pdf', true);
      let pos = at;
      for (const f of files) {
        const src = await engine.loadSource(f.data);
        await doc.edit(`Insert ${f.name}`, { type: 'insertPages', at: pos, source: src.id, pages: Array.from({ length: src.pages }, (_, i) => i) });
        pos += src.pages;
      }
      if (files.length) flash(`Inserted ${pos - at} page${pos - at === 1 ? '' : 's'}`);
    } catch (e) {
      report(e);
    }
  }

  const baseName = () => fileName.replace(/\.pdf$/i, '');
  const rangeName = (list: number[]) => {
    const a = list[0] + 1;
    const b = list[list.length - 1] + 1;
    const contiguous = list.every((p, i) => p === list[0] + i);
    return contiguous ? (a === b ? `page ${a}` : `pages ${a}-${b}`) : `${list.length} pages`;
  };

  async function extractPages(list: number[]) {
    if (!list.length) return;
    try {
      await history.idle();
      const data = await engine.extract(list);
      const path = await savePdfAs(data, `${baseName()} (${rangeName(list)}).pdf`, null);
      if (path !== null) flash('Saved');
    } catch (e) {
      report(e);
    }
  }

  async function splitDocument() {
    const r = await ask({
      title: 'Split document',
      message: `Save ${fileName} as several PDFs, each with this many pages:`,
      input: { value: String(Math.max(1, Math.ceil(pages.length / 2))), type: 'number', label: 'Pages per file' },
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'ok', label: 'Split', primary: true },
      ],
    });
    const n = Math.floor(Number(r.value));
    if (r.id !== 'ok' || !(n >= 1)) return;
    try {
      await history.idle();
      const parts: number[][] = [];
      for (let i = 0; i < pages.length; i += n) parts.push(Array.from({ length: Math.min(n, pages.length - i) }, (_, k) => i + k));
      let first: string | null = null;
      for (const [k, list] of parts.entries()) {
        const data = await engine.extract(list);
        const name = `${baseName()} (part ${k + 1}).pdf`;
        if (k === 0 || !isTauri) {
          first = await savePdfAs(data, name, null);
          if (first === null) return;
        } else {
          // Further parts go next to the first, numbered.
          await writeFile(first!.replace(/[^\\/]*$/, '') + name, data);
        }
      }
      flash(`Saved ${parts.length} files`);
    } catch (e) {
      report(e);
    }
  }

  function pageOp(label: string, op: EditOp) {
    if (hasDoc) doc.edit(label, op);
  }

  async function mergePdfs() {
    if (!hasDoc) return openDialog();
    await insertPdfPages(pages.length);
  }

  // ---- search and navigation ------------------------------------------------------------------

  async function revealMatch(i: number) {
    const m = doc.search.matches[i];
    if (!m) return;
    viewer?.goToPage(m.page);
    const data = await doc.loadPage(m.page);
    const rects = lineRects(data, m.start, m.start + m.length);
    if (rects.length) viewer?.revealRect(m.page, rects[0]);
  }

  function stepSearch(dir: 1 | -1) {
    const n = doc.search.matches.length;
    if (!n) return openPanel('search');
    doc.search.current = (doc.search.current + dir + n) % n;
    revealMatch(doc.search.current);
  }

  async function revealAnnot(a: AnnotInfo) {
    viewer?.goToPage(a.page);
    await doc.loadPage(a.page);
    viewer?.revealRect(a.page, a.rect);
    doc.selection = null;
    doc.selectedAnnot = { page: a.page, id: a.id };
  }

  function openPanel(id: PanelId) {
    panelOpen = true;
    panelTab = id;
    if (id === 'search') searchFocus++;
  }

  // ---- export -------------------------------------------------------------------------------

  function colorName(c: RGB | null) {
    if (!c) return '';
    let best = SWATCHES[0];
    let bestD = Infinity;
    for (const s of SWATCHES) {
      const d = s.rgb.reduce((acc, v, i) => acc + (v - c[i]) ** 2, 0);
      if (d < bestD) (bestD = d), (best = s);
    }
    return best.name.toLowerCase();
  }

  async function exportFlattened() {
    if (!hasDoc) return;
    try {
      commitTyping();
      await history.idle();
      const data = await engine.flatten();
      const path = await savePdfAs(data, `${fileName.replace(/\.pdf$/i, '')} (flattened).pdf`, null);
      if (path !== null) flash('Saved a flattened copy');
    } catch (e) {
      report(e);
    }
  }

  async function exportHighlights() {
    if (!hasDoc) return;
    try {
      const all = (await engine.allAnnots().promise).filter((a) => a.subtype !== 'other');
      if (!all.length) return flash('No highlights or notes to export');
      const lines = [`# Highlights and notes: ${fileName}`, ''];
      let lastPage = -1;
      for (const a of all) {
        if (a.page !== lastPage) {
          lines.push(`## Page ${a.page + 1}`, '');
          lastPage = a.page;
        }
        await doc.loadPage(a.page);
        const quote = doc.markedText(a);
        const label = `**${a.subtype[0].toUpperCase()}${a.subtype.slice(1)}**${a.color ? ` (${colorName(a.color)})` : ''}`;
        lines.push(`- ${label}${quote ? `: “${quote}”` : ''}`);
        if (a.contents) lines.push(...a.contents.split('\n').map((l) => `  > ${l}`));
      }
      const base = fileName.replace(/\.pdf$/i, '');
      if (await saveText(lines.join('\n') + '\n', `${base} highlights.md`, 'md', 'Markdown')) flash('Exported');
    } catch (e) {
      report(e);
    }
  }

  // ---- commands (menus and shortcuts share these ids) ------------------------------------------

  function setTheme(t: ThemeChoice) {
    theme = t;
    applyTheme(t);
    dark = isDarkTheme();
  }

  const commands: Record<string, () => unknown> = {
    open: openDialog,
    save,
    save_as: saveAs,
    export_highlights: exportHighlights,
    exit: async () => (await import('@tauri-apps/api/window')).getCurrentWindow().close(),
    undo: () => history.undo().catch(report),
    redo: () => history.redo().catch(report),
    copy: () => actions.copy(doc.selectedText()),
    find: () => openPanel('search'),
    find_next: () => stepSearch(1),
    find_prev: () => stepSearch(-1),
    delete_annot: deleteSelectedAnnot,
    organize: () => hasDoc && (organizerOpen = true),
    rotate_right: () => pageOp('Rotate page', { type: 'rotatePages', pages: [page], quarterTurns: 1 }),
    rotate_left: () => pageOp('Rotate page', { type: 'rotatePages', pages: [page], quarterTurns: 3 }),
    insert_blank: () => pageOp('Insert page', { type: 'insertBlankPages', at: page + 1, count: 1, width: pages[page].width, height: pages[page].height, pattern: 'blank' }),
    insert_pdf: () => hasDoc && insertPdfPages(page + 1),
    delete_page: () => pageOp('Delete page', { type: 'deletePages', pages: [page] }),
    duplicate_page: () => pageOp('Duplicate page', { type: 'duplicatePages', pages: [page] }),
    extract_page: () => extractPages([page]),
    split: () => hasDoc && splitDocument(),
    trim_margins: async () => {
      if (!hasDoc) return;
      const all = pages.map((_, i) => i);
      const boxes = await engine.contentBoxes(all);
      const keep = all.filter((_, i) => boxes[i]);
      if (keep.length) doc.edit('Trim margins', { type: 'cropPages', pages: keep, boxes: keep.map((i) => boxes[i] as PdfRect) });
    },
    reset_crop: () => pageOp('Reset crop', { type: 'cropPages', pages: pages.map((_, i) => i), boxes: pages.map(() => null) }),
    merge: mergePdfs,
    insert_image: async () => {
      if (!hasDoc) return;
      const files = await pickFiles('image', true);
      insertImageFiles(files, null);
    },
    new_signature: () => newSignature(),
    zoom_in: () => viewer?.zoomBy(1.2),
    zoom_out: () => viewer?.zoomBy(1 / 1.2),
    actual_size: () => viewer?.setZoom(1),
    fit_width: () => viewer?.fit(),
    fit_page: () => viewer?.fitPage(),
    toggle_panel: () => (panelOpen = !panelOpen),
    toggle_theme: () => setTheme(dark ? 'paper' : 'ink'),
    about: () => (aboutOpen = true),
    fill_form: async () => {
      if (!hasDoc) return;
      tools.select('select');
      if (!(await doc.stepField(null, 1))) flash('This document has no form fields to fill in');
    },
    flatten: exportFlattened,
    default_app: () => openDefaultAppSettings().catch(report),
    palette: () => (paletteOpen = true),
    clear_recent: () => setRecent([]),
  };
  for (const t of THEMES) commands[`theme_${t.id}`] = () => setTheme(t.id);
  for (const p of PANELS) commands[`panel_${p.id}`] = () => openPanel(p.id);
  for (const c of CATEGORIES) for (const v of c.variants) commands[`tool_${v.id}`] = () => tools.select(v.id);

  /** A form field being typed in saves on blur: do that before saving or closing. */
  function commitTyping() {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.closest('.form-layer')) el.blur();
  }

  function command(id: string) {
    if (id.startsWith('recent:')) return void openPath(id.slice('recent:'.length));
    commands[id]?.();
  }

  const soon = (label: string, m: Milestone): MenuItem => ({ id: '', label, badge: m });

  const menus = $derived<MenuDef[]>([
    {
      label: 'File',
      items: [
        { id: 'open', label: 'Open…', kbd: 'Ctrl+O' },
        soon('New Tab', 'M6'),
        ...(recent.length
          ? [
              { heading: 'Open recent' },
              ...recent.map((p): MenuItem => ({ id: `recent:${p}`, label: nameOf(p) })),
              { id: 'clear_recent', label: 'Clear Recent Files' },
            ]
          : []),
        { sep: true },
        { id: 'save', label: 'Save', kbd: 'Ctrl+S', disabled: !hasDoc },
        { id: 'save_as', label: 'Save As…', kbd: 'Ctrl+Shift+S', disabled: !hasDoc },
        { sep: true },
        { heading: 'Export' },
        { id: 'export_highlights', label: 'Highlights and Notes to Markdown…', disabled: !hasDoc },
        { id: 'flatten', label: 'Flattened PDF…', disabled: !hasDoc },
        soon('Pages as Images…', 'M6'),
        { sep: true },
        { id: 'merge', label: 'Merge PDFs…' },
        soon('Password Protect…', 'M7'),
        soon('Document Properties…', 'M6'),
        ...(isTauri ? [{ sep: true } as const, { id: 'exit', label: 'Exit' }] : []),
      ],
    },
    {
      label: 'Edit',
      items: [
        { id: 'undo', label: hist.undoLabel ? `Undo ${hist.undoLabel}` : 'Undo', kbd: 'Ctrl+Z', disabled: !hist.canUndo },
        { id: 'redo', label: hist.redoLabel ? `Redo ${hist.redoLabel}` : 'Redo', kbd: 'Ctrl+Y', disabled: !hist.canRedo },
        soon('Edit History…', 'M7'),
        { sep: true },
        { id: 'copy', label: 'Copy', kbd: 'Ctrl+C', disabled: !doc.selection },
        { id: 'delete_annot', label: 'Delete Annotation', kbd: 'Del', disabled: !doc.selectedAnnot && !doc.selectedGroup },
        { id: 'insert_image', label: 'Insert Image…', disabled: !hasDoc },
        { id: 'new_signature', label: 'New Signature…' },
        { sep: true },
        { id: 'find', label: 'Find…', kbd: 'Ctrl+F', disabled: !hasDoc },
        { id: 'find_next', label: 'Find Next', kbd: 'F3', disabled: !doc.search.matches.length },
        { id: 'find_prev', label: 'Find Previous', kbd: 'Shift+F3', disabled: !doc.search.matches.length },
        { sep: true },
        soon('Preferences…', 'M6'),
      ],
    },
    {
      label: 'View',
      items: [
        { id: 'zoom_in', label: 'Zoom In', kbd: 'Ctrl+=', disabled: !hasDoc },
        { id: 'zoom_out', label: 'Zoom Out', kbd: 'Ctrl+−', disabled: !hasDoc },
        { id: 'actual_size', label: 'Actual Size', kbd: 'Ctrl+1', disabled: !hasDoc },
        { id: 'fit_width', label: 'Fit Width', kbd: 'Ctrl+0', disabled: !hasDoc },
        { id: 'fit_page', label: 'Fit Page', kbd: 'Ctrl+2', disabled: !hasDoc },
        { sep: true },
        { heading: 'Page layout' },
        { id: 'layout_continuous', label: 'Continuous', checked: true },
        soon('Single Page', 'M6'),
        soon('Two-Page Spread', 'M6'),
        soon('Horizontal Scrolling', 'M6'),
        soon('Rotate View', 'M6'),
        { sep: true },
        { id: 'toggle_panel', label: 'Side Panel', kbd: 'F4', checked: panelOpen },
        ...PANELS.map((p) => (p.comingIn ? soon(p.label, p.comingIn) : { id: `panel_${p.id}`, label: p.label, checked: panelOpen && panelTab === p.id })),
        { sep: true },
        soon('Night Reading', 'M6'),
        soon('Presentation Mode', 'M6'),
        soon('Annotation Scrollbar Marks', 'M6'),
        soon('Reading Ruler', 'M7'),
        soon('Magnifier', 'M7'),
        soon('Split View', 'M7'),
        { sep: true },
        { heading: 'Theme' },
        ...THEMES.map((t) => ({ id: `theme_${t.id}`, label: t.label, checked: theme === t.id })),
      ],
    },
    {
      label: 'Tools',
      items: [
        ...CATEGORIES.flatMap((c, i): MenuItem[] => [
          ...(i > 1 ? [{ heading: c.label }] : []),
          ...c.variants.map(
            (v): MenuItem =>
              v.comingIn
                ? soon(v.label, v.comingIn)
                : { id: `tool_${v.id}`, label: v.label, kbd: v.id === 'hand' ? 'Space' : v.key, checked: tools.active === v.id },
          ),
        ]),
        { sep: true },
        { heading: 'More' },
        { id: 'palette', label: 'Command Palette…', kbd: 'Ctrl+K' },
        soon('Recognize Text (OCR)', 'M7'),
        soon('Compare Two PDFs', 'M7'),
        soon('Read Aloud', 'M7'),
        soon('Redact', 'M7'),
      ],
    },
    {
      label: 'Document',
      items: [
        { heading: 'Pages' },
        { id: 'organize', label: 'Organize Pages…', kbd: 'Ctrl+Shift+O', disabled: !hasDoc },
        { id: 'rotate_right', label: 'Rotate Page Right', kbd: 'Ctrl+]', disabled: !hasDoc },
        { id: 'rotate_left', label: 'Rotate Page Left', kbd: 'Ctrl+[', disabled: !hasDoc },
        { id: 'insert_blank', label: 'Insert Blank Page', disabled: !hasDoc },
        { id: 'insert_pdf', label: 'Insert Pages from PDF…', disabled: !hasDoc },
        { id: 'duplicate_page', label: 'Duplicate Page', disabled: !hasDoc },
        { id: 'delete_page', label: 'Delete Page', disabled: !hasDoc || pages.length < 2 },
        { id: 'extract_page', label: 'Extract This Page…', disabled: !hasDoc },
        { id: 'split', label: 'Split Document…', disabled: !hasDoc || pages.length < 2 },
        { id: 'trim_margins', label: 'Trim White Margins', disabled: !hasDoc },
        { id: 'reset_crop', label: 'Reset Crop', disabled: !hasDoc },
        soon('Page Numbers and Headers…', 'M7'),
        { heading: 'Forms' },
        { id: 'fill_form', label: 'Fill In Form', disabled: !hasDoc },
        { id: 'flatten', label: 'Flatten Form and Annotations…', disabled: !hasDoc },
        soon('Create Form Fields', 'M7'),
        { heading: 'Structure' },
        soon('Edit Bookmarks', 'M6'),
        soon('Annotation Layers', 'M6'),
      ],
    },
    {
      label: 'Help',
      items: [soon('Keyboard Shortcuts', 'M6'), { id: 'default_app', label: 'Set as Default PDF App…', disabled: !isTauri }, { sep: true }, { id: 'about', label: 'About PDF Reader' }],
    },
  ]);

  /** Everything the menus can do right now, for the command palette. */
  const paletteCommands = $derived.by(() => {
    const all = menus.flatMap((m) =>
      m.items.flatMap((i): PaletteCommand[] =>
        'id' in i && !i.disabled && !i.badge && i.id !== 'palette' && (i.id in commands || i.id.startsWith('recent:'))
          ? [{ id: i.id, label: i.label, group: m.label, kbd: i.kbd }]
          : [],
      ),
    );
    // A command listed in two menus is offered once.
    return all.filter((c, n) => all.findIndex((x) => x.id === c.id) === n);
  });

  // ---- keyboard -------------------------------------------------------------------------------

  function isTextField(t: EventTarget | null) {
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  const TOOL_KEYS = Object.fromEntries(
    CATEGORIES.flatMap((c) => c.variants.filter((v) => v.key && !v.comingIn).map((v) => [v.key!.toLowerCase(), v.id])),
  );

  function onKey(e: KeyboardEvent) {
    if (dialog || paletteOpen) return;
    const typing = isTextField(e.target);
    if (e.key === 'F4') return (e.preventDefault(), command('toggle_panel'));
    if (e.key === 'F3') return (e.preventDefault(), command(e.shiftKey ? 'find_prev' : 'find_next'));
    if (!(e.ctrlKey || e.metaKey)) {
      if (typing || e.altKey) return;
      if (e.key === 'Escape') {
        doc.selection = null;
        doc.selectedAnnot = null;
        doc.selectedGroup = null;
        if (tools.active !== 'select') tools.select('select');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && (doc.selectedAnnot || doc.selectedGroup)) {
        e.preventDefault();
        deleteSelectedAnnot();
      } else if (e.key === ' ' && hasDoc) {
        e.preventDefault(); // hold Space to pan, as in Acrobat
        spaceHand = true;
      } else if (!e.shiftKey && TOOL_KEYS[e.key.toLowerCase()] && hasDoc) {
        tools.select(TOOL_KEYS[e.key.toLowerCase()]);
      }
      return;
    }
    if (e.altKey) return;
    const k = e.key.toLowerCase();
    let id: string | undefined;
    if (k === 'k') id = 'palette';
    else if (k === 'o' && !e.shiftKey) id = 'open';
    else if (k === 's') id = e.shiftKey ? 'save_as' : 'save';
    else if (k === 'f') id = 'find';
    else if (k === '=' || k === '+') id = 'zoom_in';
    else if (k === '-') id = 'zoom_out';
    else if (k === '0') id = 'fit_width';
    else if (k === '1') id = 'actual_size';
    else if (k === '2') id = 'fit_page';
    else if (k === 'o' && e.shiftKey) id = 'organize';
    else if (k === ']') id = 'rotate_right';
    else if (k === '[') id = 'rotate_left';
    // Inside text fields, keep the field's own clipboard and text undo.
    else if (k === 'c' && !typing && doc.selection) id = 'copy';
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
    userName().then((n) => (author = n));
    const unsubHistory = history.subscribe((s) => {
      hist = s;
      changeCount++;
    });
    const timer = setInterval(autosave, 30_000);
    const offDrop = onFileDrop({
      over: (v) => (dragging = v),
      drop: (path) => openPath(path),
      images: async (paths, at) => {
        if (!hasDoc) return;
        const point = (await viewer?.pagePointAt(at.x, at.y)) ?? null;
        const files = await Promise.all(paths.map(async (p) => ({ data: await readPdf(p), type: mimeOf(p) })));
        insertImageFiles(files, point);
      },
    });
    const offOpen = onOpenRequests(openLatest);
    const offClose = onCloseRequested(async () => {
      savePosition();
      return confirmUnsaved();
    });
    // Browser fallback: warn before leaving with unsaved changes.
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!isTauri && dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      unsubHistory();
      clearInterval(timer);
      offDrop.then((fn) => fn());
      offOpen.then((fn) => fn());
      offClose.then((fn) => fn());
      window.removeEventListener('beforeunload', beforeUnload);
      engine.destroy();
    };
  });

  // Browser-only fallback for drag and drop (Tauri reports drops with real paths instead).
  async function onBrowserDrop(e: DragEvent) {
    if (isTauri) return;
    e.preventDefault();
    dragging = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length && hasDoc) {
      const point = (await viewer?.pagePointAt(e.clientX, e.clientY)) ?? null;
      return insertImageFiles(images.map((f) => ({ data: f, type: f.type })), point);
    }
    const file = files.find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (file && (await confirmUnsaved())) open(file.name, null, await file.arrayBuffer());
  }
</script>

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onpaste={onPaste} onblur={() => (spaceHand = false)} />

<div
  class="app"
  role="application"
  ondragover={(e) => !isTauri && (e.preventDefault(), (dragging = true))}
  ondragleave={() => !isTauri && (dragging = false)}
  ondrop={onBrowserDrop}
>
  <TitleBar {menus} {title} oncommand={command} />

  <div class="workspace">
    <ToolRail handOverride={spaceHand} />

    <main class="stage">
      {#if hasDoc}
        <Viewer
          bind:this={viewer}
          {engine}
          {doc}
          {actions}
          {editActions}
          hand={tools.active === 'hand' || spaceHand}
          onstate={(s) => {
            page = s.page;
            zoom = s.zoom;
            fitWidth = s.fitWidth;
            savePosition();
          }}
        />
        {#if !spaceHand}<OptionsBar category={tools.category} onnewsignature={newSignature} />{/if}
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
            {#if recent.length}
              <ul class="recent" aria-label="Recent files">
                {#each recent as p (p)}
                  <li>
                    <button title={p} onclick={() => openPath(p)}>
                      <span>{nameOf(p)}</span>
                      <small>{folderOf(p)}</small>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      {/if}

      {#if organizerOpen && hasDoc}
        <PageOrganizer
          {engine}
          {doc}
          current={page}
          onclose={(p) => {
            organizerOpen = false;
            if (p !== undefined) tick().then(() => viewer?.goToPage(p));
          }}
          oninsertpdf={insertPdfPages}
          onextract={extractPages}
          onsplit={splitDocument}
        />
      {/if}
      {#if loading}<div class="toast">Opening…</div>{/if}
      {#if notice}<div class="toast">{notice}</div>{/if}
      {#if error}<button class="toast err" onclick={() => (error = '')} title="Dismiss">{error}</button>{/if}
      {#if dragging}<div class="drop">Drop to open</div>{/if}
    </main>

    <SidePanel bind:open={panelOpen} bind:tab={panelTab} hasDocument={hasDoc}>
      {#snippet content(id: PanelId)}
        {#if id === 'pages'}
          <Thumbnails {engine} {pages} current={page} ongoto={(p) => viewer?.goToPage(p)} />
        {:else if id === 'outline'}
          <OutlinePanel {engine} {pages} current={page} ongo={(p, y) => viewer?.goToPoint(p, y)} />
        {:else if id === 'search'}
          <SearchPanel {doc} onreveal={revealMatch} focusToken={searchFocus} />
        {:else if id === 'comments'}
          <CommentsPanel {doc} onreveal={revealAnnot} onexport={exportHighlights} />
        {/if}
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
  <CommandPalette bind:open={paletteOpen} commands={paletteCommands} onrun={command} />
  <Dialog spec={dialog} onclose={closeDialog} />
  <SignaturePad bind:open={signatureOpen} onsave={onSignatureSaved} />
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
  .recent {
    width: 320px;
    max-height: 30vh;
    overflow: auto;
    margin: 18px 0 0;
    padding: 10px 0 0;
    border-top: 1px solid var(--border);
    list-style: none;
    text-align: left;
  }
  .recent button {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: 5px 8px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--fg);
    text-align: left;
    cursor: default;
  }
  .recent button:hover {
    background: var(--chrome-2);
  }
  .recent span,
  .recent small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent small {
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
