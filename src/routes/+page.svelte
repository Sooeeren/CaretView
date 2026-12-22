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
  import { drawStamp, pictureFromBlob, pictureFromCanvas, pictureFromDataUrl, rectAround, rgbaOf, STAMPS, today, type Picture } from '$lib/edit/images';
  import { signatures } from '$lib/edit/library.svelte';
  import { clipboardText, copied, copyObjects, nextPaste } from '$lib/edit/clipboard';
  import { bookletOrder, layoutGrid, PAPER, resizeSheet, type Layout } from '$lib/edit/imposition';
  import { exportText } from '$lib/edit/textexport';
  import { pageRectToView } from '$lib/pdf/coords';
  import About from '$lib/about/About.svelte';
  import Preferences from '$lib/ui/Preferences.svelte';
  import SetupAssistant from '$lib/ui/SetupAssistant.svelte';
  import PrintDialog from '$lib/ui/PrintDialog.svelte';
  import WatermarkDialog from '$lib/ui/WatermarkDialog.svelte';
  import OcrDialog from '$lib/ui/OcrDialog.svelte';
  import { OcrCancelled, recognizePages, type OcrProgress } from '$lib/ocr/ocr';
  import PageTextDialog from '$lib/ui/PageTextDialog.svelte';
  import PropertiesDialog from '$lib/ui/PropertiesDialog.svelte';
  import RecentPreview from '$lib/ui/RecentPreview.svelte';
  import ContextMenu from '$lib/ui/ContextMenu.svelte';
  import { closeContextMenu, ctx, showContextMenu, type CtxItem } from '$lib/ui/menustate.svelte';
  import { findPage, pageLabel } from '$lib/pagelabels';
  import { citeText } from '$lib/cite';
  import { ankiFile, type Card } from '$lib/anki';
  import { clampMarks, loadMarks, storeMarks, toggleMark } from '$lib/pagemarks';
  import { loadSession, storeSession } from '$lib/session';
  import { effectiveAuthor, memoryFactor, settings, zoomFor } from '$lib/settings.svelte';
  import TitleBar, { type MenuDef, type MenuItem } from '$lib/ui/TitleBar.svelte';
  import ToolRail from '$lib/ui/ToolRail.svelte';
  import ToolPanel from '$lib/ui/ToolPanel.svelte';
  import SidePanel, { PANELS, type PanelId } from '$lib/ui/SidePanel.svelte';
  import Thumbnails from '$lib/ui/Thumbnails.svelte';
  import OutlinePanel from '$lib/ui/OutlinePanel.svelte';
  import SearchPanel from '$lib/ui/SearchPanel.svelte';
  import CommentsPanel from '$lib/ui/CommentsPanel.svelte';
  import StatusBar from '$lib/ui/StatusBar.svelte';
  import Dialog, { type DialogSpec } from '$lib/ui/Dialog.svelte';
  import UpdateDialog from '$lib/ui/UpdateDialog.svelte';
  import { checkForUpdate, dueForCheck, lastCheck, relaunchApp, type AvailableUpdate } from '$lib/updates';
  import CommandPalette from '$lib/ui/CommandPalette.svelte';
  import type { PaletteCommand } from '$lib/palette';
  import { addRecent, loadRecent, removeRecent, storeRecent } from '$lib/recent';
  import { THEMES, applyAccent, applyTheme, isDarkTheme, savedAccent, savedTheme, type AccentChoice, type ThemeChoice } from '$lib/ui/theme';
  import { CATEGORIES, type Milestone } from '$lib/features';
  import { tools, SWATCHES } from '$lib/tools.svelte';
  import { lastPage as selectionLastPage, type DocState } from '$lib/doc.svelte';
  import { CancelledError, PasswordError } from '$lib/pdf/engine';
  import type { SaveMark } from '$lib/edit/history';
  import type { AnnotInfo, AnnotSpec, EditOp, LinkInfo, MarkupSubtype, PageSize, PdfRect, RGB } from '$lib/pdf/protocol';
  import type { WatermarkSpec } from '$lib/pdf/watermark';
  import type { PageStampStyle } from '$lib/pdf/pagestamp';
  import type { Slot } from '$lib/edit/pagetext';
  import type { TextLine } from '$lib/edit/textlines';
  import { lineRects, quadsFromRects } from '$lib/pdf/text';
  import {
    pickPdf,
    readPdf,
    writeFile,
    savePdfAs,
    saveText,
    openExternal,
    revealInFolder,
    resetWindowZoom,
    userName,
    addRecentDoc,
    windowLabel,
    openInNewWindow,
    closeAllWindows,
    recovery,
    recoveryKey,
    onFileDrop,
    onOpenRequests,
    openDefaultAppSettings,
    onCloseRequested,
    setWindowTitle,
    pickFiles,
    mimeOf,
    setAppIcon,
  } from '$lib/files';
  import { isAndroid, isDesktop, isTauri, deviceWord, touchUi } from '$lib/platform';
  import { folderOf, isLasting, isUri, isWritable, nameOf } from '$lib/docnames';
  import * as android from '$lib/android';
  import DocsSheet from '$lib/touch/DocsSheet.svelte';
  import ListSheet from '$lib/touch/ListSheet.svelte';
  import Sheet from '$lib/touch/Sheet.svelte';
  import TouchTools from '$lib/touch/TouchTools.svelte';
  import TouchTop from '$lib/touch/TouchTop.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { onBack } from '$lib/touch/back';
  import { loadUnsaved, storeUnsaved } from '$lib/unsaved';
  import { samePath } from '$lib/pathkey';
  import { findByPath, neighbour, serial, step } from '$lib/tabs';
  import { Tab, NO_DOC } from '$lib/tab.svelte';

  // Replaced, never mutated, so the strip updates. Each tab keeps its own reactive state.
  let tabs = $state.raw<Tab[]>([]);
  let active = $state.raw<Tab | null>(null);
  /** The recent file under the mouse on the start page, for its first-page preview. */
  let recentHover = $state<{ path: string; x: number; y: number } | null>(null);

  // What the menus and chrome read. Anything that awaits must hold on to its own tab:
  // the active one may be another by the time it resumes.
  const doc = $derived(active?.doc ?? NO_DOC);
  const fileName = $derived(active?.fileName ?? '');
  const filePath = $derived(active?.filePath ?? null);
  const page = $derived(active?.page ?? 0);
  const zoom = $derived(active?.zoom ?? 1);
  const hist = $derived(active?.hist ?? { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, dirty: false });

  let viewer: Viewer | undefined = $state();
  let searchFocus = $state(0);
  let error = $state('');
  let notice = $state('');
  /** Shown after a text drag over a picture without text: offers Recognize Text. */
  let ocrHint = $state(false);
  let ocrHintTimer: ReturnType<typeof setTimeout> | undefined;
  let loading = $state(false);
  let dragging = $state(false);
  let aboutOpen = $state(false);
  let prefsOpen = $state(false);
  // The setup assistant shows once, on first launch; Help › Setup Assistant… reopens it.
  let setupOpen = $state(localStorage.getItem('pdfreader.setupDone') !== '1');
  let printOpen = $state(false);
  let watermarkOpen = $state(false);
  let ocrOpen = $state(false);
  let pageTextOpen = $state(false);
  let propsOpen = $state(false);
  let paletteOpen = $state(false);
  let recent = $state(loadRecent());
  function setRecent(list: string[]) {
    recent = list;
    storeRecent(list);
  }
  let fileInput: HTMLInputElement;
  // The Windows account name, used for new marks unless Preferences names someone else.
  let accountName = $state('');
  const author = $derived(effectiveAuthor(settings.value, accountName));

  let spaceHand = $state(false);
  // The tool panel beside the rail. Only its own ‹ button or View > Tool Options hides
  // it (clicking the active tool only reopens it), and the choice is remembered.
  /** localStorage can be full or blocked: losing a remembered setting must never break the app. */
  function store(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  }
  let toolPanelOpen = $state(localStorage.getItem('pdfreader.toolPanel') !== 'closed');
  // Select and Hand have nothing to set up, so they get no panel.
  const hasToolOptions = $derived(tools.category !== 'select' && tools.category !== 'hand');
  function toggleToolPanel() {
    toolPanelOpen = !toolPanelOpen;
    store('pdfreader.toolPanel', toolPanelOpen ? 'open' : 'closed');
  }
  // The right-hand side panel. Like the tool panel, whether it was put away is remembered,
  // so someone who reads without it doesn't have to close it on every start.
  let panelOpen = $state(!touchUi && localStorage.getItem('pdfreader.sidePanel') !== 'closed');
  $effect(() => {
    if (!touchUi) store('pdfreader.sidePanel', panelOpen ? 'open' : 'closed');
  });
  let panelTab = $state<PanelId>('pages');
  let theme = $state<ThemeChoice>(savedTheme());
  let accent = $state<AccentChoice>(savedAccent());
  let dark = $state(false);

  const pages = $derived(doc.pages);
  const hasDoc = $derived(pages.length > 0);
  const dirty = $derived(active?.dirty ?? false);
  const title = $derived(fileName ? `${dirty ? '• ' : ''}${fileName} — CaretView` : 'CaretView');
  $effect(() => {
    setWindowTitle(title);
  });

  // ---- phones and tablets ----------------------------------------------------------------

  let winW = $state(innerWidth);
  let winH = $state(innerHeight);
  /** A phone held upright: tools at the bottom, panels over the document. */
  const compact = $derived(touchUi && winW < 700);
  let docsOpen = $state(false);
  let menuOpen = $state(false);
  let moreOpen = $state(false);
  let optionsOpen = $state(false);
  /** Put away by a tap on the page, to read without them. */
  let barsHidden = $state(false);

  // The on-screen keyboard shrinks the page (MainActivity.kt), leaving no room for the tools.
  let typingNow = $state(false);
  let tallest = $state({ w: 0, h: 0 });
  $effect(() => {
    if (winW !== tallest.w || winH > tallest.h) tallest = { w: winW, h: winH };
  });
  const keyboardUp = $derived(touchUi && typingNow && winH < tallest.h * 0.8);

  const showBars = $derived(!hasDoc || !barsHidden || tools.active !== 'select' || !!doc.selection);
  const TOP_BAR = 52;
  let topShown = true;
  $effect(() => {
    if (!touchUi || showBars === topShown) return;
    topShown = showBars;
    // The page keeps its place on the screen while the bar above it comes or goes.
    const dy = showBars ? TOP_BAR : -TOP_BAR;
    tick().then(() => viewer?.nudge(dy));
  });
  let organizerOpen = $state(false);
  let toolsHeight = $state(0);
  const toolsShown = $derived(touchUi && hasDoc && showBars && !keyboardUp && !organizerOpen && (compact || !!doc.selection));
  $effect(() => document.documentElement.style.setProperty('--tools-height', `${toolsShown ? toolsHeight : 0}px`));

  let tapTimer: ReturnType<typeof setTimeout> | undefined;
  /** A tap on the page itself: one shows or hides the bars, two zoom. */
  function tapPage(at: { x: number; y: number }) {
    if (!touchUi) return;
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = undefined;
      return viewer?.toggleZoomAt(at.x, at.y);
    }
    tapTimer = setTimeout(() => {
      tapTimer = undefined;
      barsHidden = !barsHidden;
    }, 260);
  }

  async function askPage() {
    const r = await ask({
      title: 'Go to page',
      input: { value: pageLabel(pages, page), label: `Page, of ${pages.length}` },
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'ok', label: 'Go', primary: true },
      ],
    });
    const to = r.id === 'ok' ? findPage(pages, r.value) : null;
    if (to !== null) (remember(), viewer?.goToPage(to));
  }

  /** Something in a panel was chosen: on a phone the panel covers what it points at. */
  function leavePanel() {
    if (compact) panelOpen = false;
  }

  /** What Android's Back closes, topmost first (dialogs and sheets come before these). */
  function backSteps(): (() => boolean)[] {
    const close = (open: boolean, how: () => void) => (open ? (how(), true) : false);
    const field = document.activeElement;
    return [
      () => close(ctx.open, closeContextMenu),
      () => close(signatureOpen, () => (signatureOpen = false)),
      () => close(setupOpen, () => setup?.back()),
      () => close(organizerOpen, () => (organizerOpen = false)),
      () => close(panelOpen, () => (panelOpen = false)),
      () => close(field instanceof HTMLElement && isTextField(field), () => (field as HTMLElement).blur()),
      () => close(!!doc.selection || !!doc.selectedAnnot || !!doc.selectedGroup, clearSelection),
      () => close(hasDoc && tools.active !== 'select', () => tools.select('select')),
    ];
  }

  function clearSelection() {
    doc.selection = null;
    doc.selectedAnnot = null;
    doc.selectedGroup = null;
  }
  let setup: SetupAssistant | undefined = $state();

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

  // Edit Text is new and still rough, so the first time it is picked (rail, X, menu or
  // palette: they all end in tools.select) the app says so. Only accepting keeps the tool on,
  // and that is remembered; "Not now" goes back to Select and asks again next time.
  let editTextOk = localStorage.getItem('pdfreader.editTextNotice') === 'accepted';
  let editTextAsking = false;
  $effect(() => {
    if (tools.active !== 'edit_text' || editTextOk || editTextAsking) return;
    editTextAsking = true;
    void ask({
      title: 'Edit Text is experimental',
      message:
        `Editing the text, images and drawings already on a page is new and still somewhat buggy. Some lines can't be changed, and the result may not always look exactly like the original. Every change can be undone with ${touchUi ? 'Undo' : 'Ctrl+Z'}, but keep a copy of important files before saving over them.`,
      buttons: [
        { id: 'cancel', label: 'Not now' },
        { id: 'ok', label: 'Use Edit Text', primary: true },
      ],
    }).then((r) => {
      editTextAsking = false;
      if (r.id === 'ok') {
        editTextOk = true;
        store('pdfreader.editTextNotice', 'accepted');
      } else if (tools.active === 'edit_text') tools.select('select');
    });
  });

  /** The same notice for Find and Replace, which rewrites page text through Edit Text. */
  async function confirmPageTextEdit(): Promise<boolean> {
    if (editTextOk) return true;
    const r = await ask({
      title: 'Replace edits the page text',
      message:
        `Replace rewrites the text already on the pages, using Edit Text, which is new and still somewhat buggy. Some lines can't be changed, and the result may not always look exactly like the original. The whole replace can be undone with ${touchUi ? 'Undo' : 'Ctrl+Z'}, but keep a copy of important files before saving over them.`,
      buttons: [
        { id: 'cancel', label: 'Not now' },
        { id: 'ok', label: 'Replace', primary: true },
      ],
    });
    if (r.id !== 'ok') return false;
    editTextOk = true;
    store('pdfreader.editTextNotice', 'accepted');
    return true;
  }

  function report(e: unknown) {
    if (e instanceof CancelledError) return;
    error = String((e as Error)?.message ?? e);
  }

  function flash(msg: string) {
    notice = msg;
    setTimeout(() => notice === msg && (notice = ''), 2200);
  }

  // ---- back and forward ------------------------------------------------------------------

  /** Note where the view is before a jump, so Back can return there. */
  function remember() {
    const here = viewer?.where();
    if (!active || !here) return;
    active.nav.record(here);
    active.syncNav();
  }

  function navigate(dir: -1 | 1) {
    const t = active;
    const here = viewer?.where();
    if (!t || !here) return;
    const to = dir < 0 ? t.nav.goBack(here) : t.nav.goForward(here);
    t.syncNav();
    if (to) viewer?.goToSpot(to);
  }

  // Moving or deleting pages changes what a page number points at.
  // Kept per document, so switching tabs isn't mistaken for a change.
  const navPages = new WeakMap<DocState, PageSize[]>();
  $effect(() => {
    const t = active;
    if (!t) return;
    const p = t.doc.pages;
    const before = navPages.get(t.doc);
    navPages.set(t.doc, p);
    if (before && before !== p) {
      t.nav.clear();
      t.syncNav();
    }
  });

  // ---- your page bookmarks ---------------------------------------------------------------

  function setMarks(t: Tab, marks: number[]) {
    t.marks = marks;
    storeMarks(t.positionKey, marks);
  }

  function toggleBookmark(at = page) {
    const t = active;
    if (!t) return;
    const was = t.marks.includes(at);
    setMarks(t, toggleMark(t.marks, at));
    flash(was ? 'Bookmark removed' : `Bookmarked page ${pageLabel(pages, at)}`);
  }

  // ---- tabs -----------------------------------------------------------------------------

  function createTab() {
    const t = new Tab(report);
    t.doc.reveal = (p, rect) => {
      if (active !== t) return;
      // The page may not be on screen yet: go there first, then bring the spot into view.
      viewer?.goToPage(p);
      t.doc.loadPage(p).then(() => active === t && viewer?.revealRect(p, rect));
    };
    t.doc.confirmSignedEdit = async () =>
      (
        await ask({
          title: 'Signed document',
          message: "Changing this page will invalidate the document's signature. Continue?",
          buttons: [
            { id: 'cancel', label: 'Cancel' },
            { id: 'ok', label: 'Continue', primary: true },
          ],
        })
      ).id === 'ok';
    return t;
  }

  async function activate(t: Tab) {
    if (active === t) return;
    commitTyping();
    organizerOpen = false;
    // Read before showing: the new viewer reports its own starting position.
    const view = { page: t.page, zoom: t.fitWidth ? undefined : t.zoom, fit: t.fitPageOnShow ? ('page' as const) : undefined };
    t.fitPageOnShow = false;
    t.usedAt = Date.now();
    active = t;
    await tick();
    if (active === t) viewer?.restore(view);
    await restTabs();
  }

  // ---- sleeping tabs (Android) ----------------------------------------------------------
  // Every open document has a PDFium worker holding all of it in memory, and Android ends apps
  // that use too much. So only a few stay awake; the others keep their place in the list of
  // tabs and open again, at the same page, when tapped.

  const AWAKE_MAX = 3;
  let asleep = $state.raw<{ path: string; name: string; unsaved: boolean }[]>([]);

  async function restTabs() {
    if (!isAndroid) return;
    while (tabs.length > AWAKE_MAX) {
      // One with unsaved changes stays: its undo history would be lost.
      const idle = tabs.filter((t) => t !== active && !t.dirty && !t.saving && !closing.has(t) && t.filePath && isLasting(t.filePath));
      if (!idle.length) return;
      const t = idle.reduce((a, b) => (b.usedAt < a.usedAt ? b : a));
      savePosition(t);
      asleep = [...asleep, { path: t.filePath!, name: t.fileName, unsaved: false }];
      tabs = tabs.filter((x) => x !== t);
      await tick();
      t.destroy();
    }
  }

  async function closeAsleep(path: string) {
    // Changes waiting in a recovery copy: open it, so closing can ask about them.
    if (await recovery.info(recoveryKey(path), path).catch(() => null)) {
      await openPath(path);
      const t = findByPath(tabs, path);
      if (t) await closeTab(t);
      return;
    }
    asleep = asleep.filter((a) => !samePath(a.path, path));
  }

  function stepTab(by: 1 | -1) {
    if (active && tabs.length > 1) activate(step(tabs, active, by));
  }

  const closing = new Set<Tab>();
  /** With `moved`, the tab went to another window: no question about unsaved changes. */
  async function closeTab(t: Tab, moved = false) {
    if (closing.has(t)) return;
    closing.add(t);
    // Closing a background tab may show it to ask about changes: come back afterwards.
    const before = active;
    try {
      if (t === active) commitTyping();
      await t.history.idle();
      if (t.dirty && !moved) await activate(t);
      const answer = moved ? 'keep' : await confirmUnsaved(t);
      if (answer === 'cancel') {
        if (before && tabs.includes(before)) await activate(before);
        return;
      }
      // A moved tab's recovery copy travels to its new window; otherwise nothing is left to recover.
      if (!moved) await recovery.clear(t.recoveryKey);
      savePosition(t);
      if (t === active) {
        const next = before && before !== t && tabs.includes(before) ? before : neighbour(tabs, t);
        if (next) await activate(next);
        else {
          organizerOpen = false;
          active = null;
        }
      }
      tabs = tabs.filter((x) => x !== t);
      await tick();
      t.destroy();
    } finally {
      closing.delete(t);
    }
  }

  /** Before closing the window: ask about every unsaved document, discarding nothing until all are answered. */
  // ---- updates ------------------------------------------------------------------------
  // The only network request the app makes, and only once the user said yes. The main
  // window checks a few seconds after starting (never slowing a file that is opening),
  // at most once a day; Help › Check for Updates… checks now and says what it found.

  let update = $state<AvailableUpdate | null>(null);
  let updateState = $state<'ready' | 'installing' | 'failed'>('ready');
  let updateProgress = $state<number | null>(null);
  let updateError = $state('');

  async function startupUpdateCheck() {
    // People who finished setup before updates existed are asked once, here.
    if (settings.value.updateChecks === 'unasked' && !setupOpen) {
      const r = await ask({
        title: 'Check for updates automatically?',
        message:
          'Once a day CaretView can ask GitHub whether a new version is out, and show you what changed. Nothing about you or your files is sent. You can change this in Preferences.',
        buttons: [
          // Enter must never opt in to network traffic, so "Don't check" is the default.
          { id: 'off', label: "Don't check", primary: true },
          { id: 'on', label: 'Check automatically' },
        ],
      });
      settings.set('updateChecks', r.id === 'on' ? 'on' : 'off');
    }
    if (!dueForCheck(settings.value.updateChecks, lastCheck(), Date.now())) return;
    try {
      const u = await checkForUpdate();
      if (u) showUpdate(u);
    } catch {
      // Offline, or the newest release has no update file: say nothing, try again tomorrow.
    }
  }

  async function checkUpdatesNow() {
    try {
      const u = await checkForUpdate();
      if (u) return showUpdate(u);
      await ask({ title: "You're up to date", message: 'This is the newest version of CaretView.', buttons: [{ id: 'ok', label: 'OK', primary: true }] });
    } catch (e) {
      await ask({
        title: "Couldn't check for updates",
        message: "CaretView couldn't get the newest version from GitHub. Check that you're online, or try again later.",
        detail: String(e instanceof Error ? e.message : e),
        buttons: [{ id: 'ok', label: 'OK', primary: true }],
      });
    }
  }

  function showUpdate(u: AvailableUpdate) {
    updateState = 'ready';
    updateProgress = null;
    updateError = '';
    update = u;
  }

  async function installUpdate() {
    const u = update;
    if (!u) return;
    // The installer closes the app, so unsaved changes are settled first, as on Exit.
    if (!(await confirmAll())) return;
    updateState = 'installing';
    updateProgress = null;
    try {
      await u.install((p) => (updateProgress = p));
      await relaunchApp();
    } catch (e) {
      updateState = 'failed';
      updateError = `The update could not be installed: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function confirmAll(): Promise<boolean> {
    commitTyping();
    const discarded: Tab[] = [];
    for (const t of tabs) {
      await t.history.idle();
      if (!t.dirty) continue;
      await activate(t);
      const answer = await confirmUnsaved(t);
      if (answer === 'cancel') return false;
      if (answer === 'discard') discarded.push(t);
    }
    for (const t of discarded) await recovery.clear(t.recoveryKey);
    return true;
  }

  // ---- opening ------------------------------------------------------------------------

  /** Open a document in a new tab. */
  async function open(name: string, path: string | null, data: ArrayBuffer, opts: { restored?: boolean; background?: boolean; key?: string } = {}) {
    loading = true;
    error = '';
    const t = createTab();
    try {
      let sizes: PageSize[];
      try {
        sizes = await t.engine.open(data);
      } catch (e) {
        if (!(e instanceof PasswordError)) throw e;
        sizes = await unlock(t, name, e.message);
      }
      t.doc.reset(sizes);
      t.doc.canEditContent = t.engine.safety.canModify;
      t.doc.signatures = t.engine.safety.signatures;
      t.fileName = name;
      t.filePath = path;
      t.restoredDirty = !!opts.restored;
      t.restoredKey = opts.key ?? null;
      if (path) asleep = asleep.filter((a) => !samePath(a.path, path));
      // A document another app lent us can't be opened again later, so it isn't listed.
      if (path && isLasting(path)) {
        setRecent(addRecent(recent, path));
        addRecentDoc(path);
      }
      t.marks = clampMarks(loadMarks(t.positionKey), sizes.length);
      const pos = settings.value.rememberPosition ? loadPosition(t) : null;
      if (pos) {
        t.page = pos.page;
        t.fitWidth = pos.fit;
        t.zoom = pos.zoom;
      } else {
        const z = zoomFor(settings.value.defaultZoom);
        if ('zoom' in z) {
          t.fitWidth = false;
          t.zoom = z.zoom;
        } else t.fitPageOnShow = z.fit === 'page';
      }
      // Only a foreground (or first) open resets the tool; files opening behind the user's back must not.
      if (!opts.background || !tabs.length) tools.select('select');
      tabs = [...tabs, t];
      await activate(t);
    } catch (e) {
      t.destroy();
      if (!(e instanceof CancelledError)) error = `Couldn't open ${name}: ${(e as Error).message}`;
    } finally {
      loading = false;
    }
  }

  async function unlock(t: Tab, name: string, message: string): Promise<PageSize[]> {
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
        return await t.engine.unlock(r.value);
      } catch (e) {
        if (!(e instanceof PasswordError)) throw e;
        err = e.message;
      }
    }
  }

  async function openFile(path: string, quiet = false, background = false) {
    // One tab per file: two would overwrite each other's saves and recovery copies.
    const already = findByPath(tabs, path);
    if (already) return activate(already);
    if (isUri(path)) await android.refreshDoc(path).catch(() => {});
    const name = nameOf(path);
    // A document another app lent us comes back from its recovery copy without its link. Handed
    // over again it is still that one, not a second document with the same recovery copy.
    const restored = tabs.find((t) => !t.filePath && t.restoredKey === recoveryKey(path) && t.fileName === name);
    if (restored) {
      restored.filePath = path;
      return activate(restored);
    }
    try {
      const key = recoveryKey(path);
      const info = await recovery.info(key, path).catch(() => null);
      if (info && (info.original_ms === null || info.saved_ms > info.original_ms)) {
        if (isAndroid) {
          // Being ended in the background is ordinary there, so it isn't worth a question; the
          // document shows as unsaved, and closing it without saving still discards the changes.
          await open(name, path, await recovery.read(key), { restored: true, background });
          return flash('Your unsaved changes are back');
        }
        const r = await ask({
          title: 'Restore unsaved changes?',
          message: `CaretView closed with unsaved changes to ${name} (autosaved ${new Date(info.saved_ms).toLocaleString()}).`,
          buttons: [
            { id: 'discard', label: 'Discard', danger: true },
            { id: 'restore', label: 'Restore', primary: true },
          ],
        });
        if (r.id === 'restore') return await open(name, path, await recovery.read(key), { restored: true, background });
        if (r.id === 'discard') await recovery.clear(key);
      }
      await open(name, path, await readPdf(path), { background });
    } catch (e) {
      // Most likely moved or deleted: don't keep offering it.
      setRecent(removeRecent(recent, path));
      asleep = asleep.filter((a) => !samePath(a.path, path));
      if (!quiet) report(e);
    }
  }

  /** Files are opened one at a time, however they were asked for. */
  const openPath = serial(openFile);
  /** Reopening last session's tabs: a file that has gone missing is skipped silently. */
  const reopenPath = serial((path: string) => openFile(path, true, true));
  /** Dropped files and Explorer requests: opened, but the user's tool stays as it is. */
  const openPathBackground = serial((path: string) => openFile(path, false, true));

  // ---- last session's tabs --------------------------------------------------------------------

  let sessionReady = false;
  let isMainWindow = true;
  $effect(() => {
    const { paths, front } = sessionTabs();
    // Not until the old session has been reopened, or it would be overwritten first.
    if (isTauri && sessionReady && isMainWindow) storeSession({ paths, active: front });
  });

  function sessionTabs() {
    const kept = tabs.flatMap((t) => (t.filePath && isLasting(t.filePath) ? [t.filePath] : []));
    const front = active?.filePath && isLasting(active.filePath) ? active.filePath : null;
    return { paths: [...asleep.map((a) => a.path), ...kept], front };
  }

  $effect(() => {
    if (!isAndroid) return;
    const list = tabs
      .filter((t) => t.dirty)
      .map((t) => ({ name: t.fileName, path: t.filePath && isLasting(t.filePath) ? t.filePath : null, key: t.recoveryKey }));
    for (const a of asleep) if (a.unsaved) list.push({ name: a.name, path: a.path, key: recoveryKey(a.path) });
    if (sessionReady) storeUnsaved(list);
  });

  /** Android: only the tab that was in front opens at once; the rest wait until tapped. */
  async function wakeSession() {
    const s = settings.value.restoreTabs ? loadSession() : { paths: [], active: null };
    const unsaved = loadUnsaved();
    const paths = [...s.paths, ...unsaved.flatMap((u) => (u.path && !s.paths.some((p) => samePath(p, u.path!)) ? [u.path] : []))];
    asleep = paths.map((path) => ({ path, name: nameOf(path), unsaved: unsaved.some((u) => u.path && samePath(u.path, path)) }));
    for (const u of unsaved) {
      if (u.path || !(await recovery.info(u.key, null).catch(() => null))) continue;
      await open(u.name, null, await recovery.read(u.key), { restored: true, background: true, key: u.key });
    }
    if (s.active) await reopenPath(s.active);
    sessionReady = true;
    const now = sessionTabs();
    storeSession({ paths: now.paths, active: now.front });
  }

  /**
   * Move the shown tab into a window of its own. Unsaved changes travel as a recovery
   * copy, which the new window opens as restored; the undo history stays behind.
   */
  async function moveTabToWindow() {
    const t = active;
    if (!t || !isDesktop || tabs.length < 2) return;
    try {
      commitTyping();
      await t.history.idle();
      const params: Record<string, string> = { name: t.fileName };
      if (t.filePath) params.path = t.filePath;
      if (t.dirty || !t.filePath) {
        await recovery.write(t.recoveryKey, await t.engine.save());
        params.key = t.recoveryKey;
      }
      savePosition(t);
      await openInNewWindow(params);
      await closeTab(t, true);
    } catch (e) {
      report(e);
    }
  }

  /** A window a tab was moved into: open that document. */
  async function openMovedTab(q: URLSearchParams) {
    const name = q.get('name') ?? 'Document.pdf';
    const path = q.get('path');
    const key = q.get('key');
    // So a reload doesn't open it a second time.
    history.replaceState(null, '', location.pathname);
    if (key) await open(name, path, await recovery.read(key), { restored: true });
    else if (path) await openPath(path);
  }

  async function reopenSession() {
    if (isAndroid) return wakeSession();
    const s = loadSession();
    if (settings.value.restoreTabs) {
      for (const p of s.paths) await reopenPath(p);
      const front = s.active ? findByPath(tabs, s.active) : null;
      if (front) await activate(front);
    }
    sessionReady = true;
    // Record the tabs as they are now.
    storeSession({ paths: tabs.flatMap((t) => (t.filePath ? [t.filePath] : [])), active: active?.filePath ?? null });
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
    if (file) await open(file.name, null, await file.arrayBuffer());
  }

  // ---- saving -----------------------------------------------------------------------------

  async function save(t = active): Promise<boolean> {
    if (!t || t.saving) return false;
    if (t === active) commitTyping();
    // Another app may have lent the document for reading only: then a copy is the only way.
    if (!isTauri || !t.filePath) return saveAs(t);
    if (!isWritable(t.filePath)) {
      const r = await ask({
        title: 'Save a copy',
        message: `Android opened ${t.fileName} for reading only, so your changes go into a copy. Files opened from a folder, instead of from Recent or another app, can usually be saved directly.`,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'ok', label: 'Choose where…', primary: true },
        ],
      });
      return r.id === 'ok' ? saveAs(t) : false;
    }
    t.saving = true;
    try {
      await t.history.idle();
      if (!(await confirmSignedSave(t))) return false;
      // Position taken before serializing: edits made during the save keep the tab dirty.
      const mark = t.history.mark();
      await writeFile(t.filePath, await t.engine.save());
      afterSave(t, mark);
      flash('Saved');
      return true;
    } catch (e) {
      report(e);
      return false;
    } finally {
      t.saving = false;
    }
  }

  async function saveAs(t = active): Promise<boolean> {
    if (!t) return false;
    if (t === active) commitTyping();
    try {
      await t.history.idle();
      if (!(await confirmSignedSave(t))) return false;
      const oldKey = t.recoveryKey;
      const mark = t.history.mark();
      const path = await savePdfAs(await t.engine.save(), t.fileName, t.filePath);
      if (path === null) return false;
      await recovery.clear(oldKey);
      t.restoredKey = null;
      if (path) {
        t.filePath = path;
        t.fileName = nameOf(path);
        if (isAndroid && isLasting(path)) setRecent(addRecent(recent, path));
      }
      afterSave(t, mark);
      if (isAndroid) flash('Saved');
      return true;
    } catch (e) {
      report(e);
      return false;
    }
  }

  function afterSave(t: Tab, mark: SaveMark<EditOp>) {
    t.history.markSaved(mark);
    t.restoredDirty = false;
    // Edits made while saving keep the recovery copy: it's the only record of them.
    if (!t.dirty) recovery.clear(t.recoveryKey);
  }

  const signedSaveWarned = new WeakSet<Tab>();
  /**
   * A signed PDF is saved as an incremental update, so its signed bytes stay intact. That
   * keeps the signature valid only if the signature allows the kind of change made: page and
   * content changes are never allowed after signing, and a certification signature (DocMDP)
   * can forbid more (P=1 any change, P=2 anything but form filling). When the update can't
   * be incremental (a snapshot replaced the document) the save rewrites the file. Ask once
   * per document, and only when the signature would actually break; content edits already
   * asked when they were made (confirmSignedEdit).
   */
  async function confirmSignedSave(t: Tab): Promise<boolean> {
    if (!t.doc.signatures || !t.dirty || t.doc.contentEditWarned || signedSaveWarned.has(t)) return true;
    const s = await t.engine.saveMode();
    let why: string | null = null;
    if (!s.incremental) why = "This file can't be saved as an update after the last page change was undone, so saving rewrites it.";
    else if (s.pages) why = 'Pages were changed, which a signed document does not allow.';
    else if (s.mdp === 1) why = 'Its author certified it to allow no changes.';
    else if (s.mdp === 2 && s.annots) why = 'Its author certified it to allow form filling only, not comments or markup.';
    if (!why) return true;
    const ok =
      (
        await ask({
          title: 'Signed document',
          message: `${why} Saving will invalidate the document's signature. Save anyway?`,
          buttons: [
            { id: 'cancel', label: 'Cancel', primary: true },
            { id: 'ok', label: 'Save anyway' },
          ],
        })
      ).id === 'ok';
    if (ok) signedSaveWarned.add(t);
    return ok;
  }

  /** Ask what to do with a document's unsaved changes before it goes away. */
  async function confirmUnsaved(t: Tab): Promise<'ok' | 'discard' | 'cancel'> {
    if (!t.dirty) return 'ok';
    const r = await ask({
      title: 'Save your changes?',
      message: `${t.fileName} has changes that haven't been saved.`,
      buttons: [
        { id: 'discard', label: "Don't save", danger: true },
        { id: 'cancel', label: 'Cancel' },
        { id: 'save', label: 'Save', primary: true },
      ],
    });
    if (r.id === 'save') return (await save(t)) ? 'ok' : 'cancel';
    return r.id === 'discard' ? 'discard' : 'cancel';
  }

  // Autosave a recovery copy every 30 s while there are unsaved changes.
  async function autosave() {
    if (!isTauri) return;
    for (const t of tabs) {
      if (closing.has(t)) continue; // closing decides its own recovery file
      if (t.saving) continue; // on Android the save itself goes through the recovery copy
      if (!t.dirty && t.autosavedAt > 0) {
        // Saved or undone back to clean since the last autosave: that copy is stale.
        t.autosavedAt = 0;
        await recovery.clear(t.recoveryKey).catch(() => {});
        continue;
      }
      if (!t.dirty || t.changeCount === t.autosavedAt) continue;
      const count = t.changeCount;
      try {
        await recovery.write(t.recoveryKey, await t.engine.save());
        t.autosavedAt = count;
      } catch (e) {
        console.warn('Autosave failed', e);
      }
    }
  }

  // ---- remembered position ------------------------------------------------------------------

  const POS_KEY = 'pdfreader.positions';
  function loadPosition(t: Tab): { page: number; zoom: number; fit: boolean } | null {
    try {
      return JSON.parse(localStorage.getItem(POS_KEY) ?? '{}')[t.positionKey] ?? null;
    } catch {
      return null;
    }
  }
  const posTimers = new Map<number, ReturnType<typeof setTimeout>>();
  function savePosition(t: Tab) {
    if (!t.doc.pages.length || !settings.value.rememberPosition) return;
    // Taken now: the tab may be closed by the time the timer fires.
    const key = t.positionKey;
    const value = { page: t.page, zoom: t.zoom, fit: t.fitWidth, t: Date.now() };
    clearTimeout(posTimers.get(t.id));
    posTimers.set(
      t.id,
      setTimeout(() => {
        let all: Record<string, typeof value> = {};
        try {
          all = JSON.parse(localStorage.getItem(POS_KEY) ?? '{}');
        } catch {}
        all[key] = value;
        // Keep the 300 most recent.
        const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 300);
        store(POS_KEY, JSON.stringify(Object.fromEntries(keep)));
      }, 400),
    );
  }

  // ---- editing ------------------------------------------------------------------------------

  const MARK_LABEL = { highlight: 'Highlight', underline: 'Underline', strikeout: 'Strikeout', squiggly: 'Squiggly' };

  const actions: OverlayActions = {
    context: (e, hit) => pageMenu(e, hit),
    tap: tapPage,
    async noText(p, rect) {
      const t = active;
      if (!t) return;
      // Only for a picture: a drag over empty paper or a drawing has no words to find.
      const objects = await t.engine.pageObjects(p).catch(() => []);
      const overlaps = (b: PdfRect) => b.left < rect.right && b.right > rect.left && b.bottom < rect.top && b.top > rect.bottom;
      if (t !== active || !objects.some((o) => o.kind === 'image' && overlaps(o.bounds))) return;
      ocrHint = true;
      clearTimeout(ocrHintTimer);
      ocrHintTimer = setTimeout(() => (ocrHint = false), 8000);
    },
    markup(p, subtype, rects, opts = {}) {
      addMarkups([{ page: p, rects }], subtype, opts);
    },
    async markupSelection(subtype, opts = {}) {
      const d = doc;
      if (!(await d.loadSelection())) return;
      const parts = d.selectionParts().map(({ page, data, start, end }) => ({ page, rects: lineRects(data, start, end) }));
      d.selection = null;
      addMarkups(parts, subtype, opts);
    },
    async copySelection(withSource) {
      const d = doc;
      const s = d.selection;
      if (!s || !(await d.loadSelection())) return;
      let text = d.selectedText();
      if (!text) return;
      if (withSource) {
        const last = selectionLastPage(s);
        text = citeText(text, fileName, pageLabel(pages, s.page), last > s.page ? pageLabel(pages, last) : undefined);
      }
      navigator.clipboard.writeText(text).then(() => flash(withSource ? 'Copied with source' : 'Copied'), report);
      d.selection = null;
    },
    async followLink(link) {
      if (link.page !== undefined) {
        remember();
        return viewer?.goToPoint(link.page, link.y);
      }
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
    copy(text, withSource) {
      if (!text) return;
      const s = doc.selection;
      if (withSource && s) text = citeText(text, fileName, pageLabel(pages, s.page));
      navigator.clipboard.writeText(text).then(() => flash(withSource ? 'Copied with source' : 'Copied'), report);
      doc.selection = null;
    },
  };

  /**
   * Text markup on one or more pages, as a single undo step: a selection over a page
   * break is one highlight to the reader, so one Ctrl+Z takes all of it away.
   */
  function addMarkups(parts: { page: number; rects: PdfRect[] }[], subtype: MarkupSubtype, opts: { color?: RGB; openNote?: boolean } = {}) {
    const color = opts.color ?? tools.color(subtype);
    const ops = parts
      .filter((p) => p.rects.length)
      .map(({ page, rects }) => ({
        type: 'addAnnot' as const,
        annot: { id: crypto.randomUUID(), page, subtype, quads: quadsFromRects(rects), color, opacity: 1, contents: '', author },
      }));
    if (!ops.length) return;
    const d = doc;
    d.edit(MARK_LABEL[subtype], ops.length === 1 ? ops[0] : ops).then(() => {
      if (!opts.openNote) return;
      // The note goes on the first piece, where the reader starts.
      d.focusNote = true;
      d.selectedAnnot = { page: ops[0].annot.page, id: ops[0].annot.id };
    });
  }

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

  // ---- watermark (M9) ---------------------------------------------------------------------------

  async function addWatermark(spec: Omit<WatermarkSpec, 'id'>, list: number[], picture: Picture | null): Promise<boolean> {
    const d = doc;
    if (!(await d.allowContentEdit())) return false;
    const full: WatermarkSpec = { ...spec, id: crypto.randomUUID(), ...(picture ? { image: await rgbaOf(picture) } : {}) };
    const ok = await d.edit(list.length === 1 ? 'Add watermark' : `Add watermark to ${list.length} pages`, { type: 'addWatermark', pages: list, spec: full });
    if (ok) flash(list.length === 1 ? 'Watermark added' : `Watermark added to ${list.length} pages`);
    return ok;
  }

  /**
   * Recognize Text: read the pages, then add every page's words as one undo step. A stopped
   * run keeps the pages it finished, so a long document isn't lost to a late Stop.
   */
  async function runOcr(list: number[], langs: string[], progress: (p: OcrProgress) => void, signal: AbortSignal): Promise<void> {
    const t = active;
    if (!t) return;
    const d = t.doc;
    // Asked before reading, not after minutes of work: signed documents warn first.
    if (!(await d.allowContentEdit())) return;
    let result;
    let stopped = false;
    try {
      result = await recognizePages(t.engine, list, langs, progress, signal);
    } catch (e) {
      if (!(e instanceof OcrCancelled)) throw e;
      result = e.partial;
      stopped = true;
    }
    if (!result.pages.length) {
      if (stopped) return;
      // Pages with text of their own only gain the words in their pictures.
      if (result.hadText === list.length) throw new Error(list.length === 1 ? 'No new text was found: the page’s text is already searchable' : 'No new text was found: these pages’ text is already searchable');
      throw new Error(list.length === 1 ? 'No text was found on the page' : 'No text was found on these pages');
    }
    const n = result.pages.length;
    const ok = await d.edit(n === 1 ? 'Recognize text' : `Recognize text on ${n} pages`, {
      type: 'addOcrText',
      id: crypto.randomUUID(),
      pages: result.pages,
      words: result.words,
    });
    if (!ok) throw new Error('The text couldn’t be added');
    const found = result.words.reduce((s, w) => s + w.length, 0);
    const pagesMsg = n === 1 ? `page ${pageLabel(pages, result.pages[0])}` : `${n} pages`;
    flash(stopped ? `Stopped: text added to ${pagesMsg}` : `Recognized ${found === 1 ? 'one word' : `${found.toLocaleString()} words`} on ${pagesMsg}`);
  }

  async function addPageText(style: Omit<PageStampStyle, 'id'>, list: number[], texts: Partial<Record<Slot, string>>[]): Promise<boolean> {
    const d = doc;
    if (!(await d.allowContentEdit())) return false;
    const ok = await d.edit(list.length === 1 ? 'Add page text' : `Add page text to ${list.length} pages`, {
      type: 'addPageStamps',
      pages: list,
      style: { ...style, id: crypto.randomUUID() },
      texts,
    });
    if (ok) flash(list.length === 1 ? 'Added to the page' : `Added to ${list.length} pages`);
    return ok;
  }

  // ---- copy and paste of annotations (M9) -------------------------------------------------------

  /** Whether there are copied annotations to paste (for the menu). */
  let clipHasAnnots = $state(false);

  /** The selected annotations: a lasso group, or the one selected. */
  function selectedAnnots(): { page: number; ids: string[] } | null {
    const g = doc.selectedGroup;
    if (g) return g;
    const s = doc.selectedAnnot;
    return s ? { page: s.page, ids: [s.id] } : null;
  }

  async function copyAnnots(cut = false): Promise<boolean> {
    const sel = selectedAnnots();
    const t = active;
    if (!sel || !t) return false;
    try {
      const specs = await t.engine.annotSpecs(sel.page, sel.ids);
      if (!specs.length) return (flash("These can't be copied"), false);
      copyObjects({ specs, page: sel.page, docKey: String(t.id) });
      clipHasAnnots = true;
      // Replaces any picture on the system clipboard, so the next paste is these.
      navigator.clipboard.writeText(clipboardText(specs)).catch(() => {});
      if (cut) deleteSelectedAnnot();
      else flash(specs.length === 1 ? 'Copied' : `Copied ${specs.length} annotations`);
      return true;
    } catch (e) {
      report(e);
      return false;
    }
  }

  /** Paste copied annotations onto the page in view (or `page`), and select them. */
  async function pasteAnnots(page?: number): Promise<boolean> {
    const t = active;
    if (!t || !copied()) return false;
    const target = page ?? (await viewer?.centerPoint())?.page;
    if (target === undefined) return false;
    const data = await t.doc.loadPage(target);
    const specs = nextPaste(String(t.id), target, data.geometry.box);
    if (!specs?.length) return false;
    const ok = await t.doc.edit(specs.length === 1 ? 'Paste' : `Paste ${specs.length} annotations`, specs.map((annot) => ({ type: 'addAnnot' as const, annot })));
    if (ok) {
      tools.select('select');
      if (specs.length === 1) t.doc.selectedAnnot = { page: target, id: specs[0].id };
      else t.doc.selectedGroup = { page: target, ids: specs.map((s) => s.id) };
    }
    return ok;
  }

  /**
   * Swap a picture (stamp annotation) for another: the new one fits inside the old one's box,
   * centred, keeping its own proportions. One undo step.
   */
  async function replacePicture(a: AnnotInfo) {
    const t = active;
    if (!t || !a.spec?.rect) return;
    try {
      const pic = await editActions.pickImage();
      if (!pic) return;
      const r = a.spec.rect;
      const w = r.right - r.left;
      const h = r.top - r.bottom;
      const k = Math.min(w / pic.width, h / pic.height);
      const nw = pic.width * k;
      const nh = pic.height * k;
      const cx = (r.left + r.right) / 2;
      const cy = (r.bottom + r.top) / 2;
      const rect = { left: cx - nw / 2, right: cx + nw / 2, bottom: cy - nh / 2, top: cy + nh / 2 };
      await t.doc.edit('Replace picture', { type: 'setAnnot', page: a.page, id: a.id, annot: { ...a.spec, rect, image: pic.image } });
    } catch (e) {
      report(e);
    }
  }

  /** Copy and paste in one go, next to the original. */
  async function duplicateAnnots() {
    const sel = selectedAnnots();
    if (sel && (await copyAnnots())) await pasteAnnots(sel.page);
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
    duplicate: () => void duplicateAnnots(),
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
      const t = active;
      if (!t) return;
      try {
        const data = await t.doc.loadPage(p);
        const s = 2.5; // pixels per point: sharp enough to paste into documents
        const r = pageRectToView(data.geometry, rect, s);
        const full = pageRectToView(data.geometry, data.geometry.box, s);
        const w = Math.max(1, Math.round(r.width));
        const h = Math.max(1, Math.round(r.height));
        const bmp = await t.engine.render(p, w, h, -3e9, { x: Math.round(r.x), y: Math.round(r.y), fullWidth: Math.round(full.width), fullHeight: Math.round(full.height) }).promise;
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d')!.drawImage(bmp, 0, 0);
        bmp.close();
        const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
        if (!blob) throw new Error("Couldn't copy the picture");
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        flash(touchUi ? 'Copied as a picture' : 'Copied as a picture. Paste it anywhere, or here with Ctrl+V');
      } catch (e) {
        report(e);
      }
    },
    flash,
  };

  /** Put a picture on a page as a stamp annotation, centred on a point. */
  async function insertPicture(pic: Picture, at: { page: number; x: number; y: number } | null, label = 'Image', d: DocState = doc) {
    const target = at ?? (await viewer?.centerPoint());
    if (!target) return;
    const data = await d.loadPage(target.page);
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
    await d.edit(`Insert ${label.toLowerCase()}`, { type: 'addAnnot', annot: spec });
    tools.select('select');
    d.selectedAnnot = { page: target.page, id: spec.id };
  }

  async function insertImageFiles(files: { data: ArrayBuffer | Blob; type: string }[], at: { page: number; x: number; y: number } | null) {
    const d = doc; // every picture goes into the document they were dropped on
    for (const [i, f] of files.entries()) {
      try {
        const pic = await pictureFromBlob(f.data instanceof Blob ? f.data : new Blob([f.data], { type: f.type }));
        await insertPicture(pic, at && { ...at, x: at.x + i * 18, y: at.y - i * 18 }, 'Image', d);
      } catch (e) {
        report(e);
      }
    }
  }

  // Paste a picture from the clipboard onto the page in view.
  function onPaste(e: ClipboardEvent) {
    if (!hasDoc || isTextField(e.target)) return;
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      // Copying annotations put text on the system clipboard, so no picture means they win.
      if (copied()) {
        e.preventDefault();
        pasteAnnots();
      }
      return;
    }
    e.preventDefault();
    insertImageFiles(files.map((f) => ({ data: f, type: f.type })), null);
  }

  // ---- pages ----------------------------------------------------------------------------------------


  async function insertPdfPages(at: number) {
    const t = active;
    if (!t) return;
    try {
      const files = await pickFiles('pdf', true);
      let pos = at;
      for (const f of files) {
        const src = await t.engine.loadSource(f.data);
        await t.doc.edit(`Insert ${f.name}`, { type: 'insertPages', at: pos, source: src.id, pages: Array.from({ length: src.pages }, (_, i) => i) });
        pos += src.pages;
      }
      if (files.length) flash(`Inserted ${pos - at} page${pos - at === 1 ? '' : 's'}`);
    } catch (e) {
      report(e);
    }
  }

  const baseName = (t: Tab) => t.fileName.replace(/\.pdf$/i, '');
  const rangeName = (list: number[]) => {
    const a = list[0] + 1;
    const b = list[list.length - 1] + 1;
    const contiguous = list.every((p, i) => p === list[0] + i);
    return contiguous ? (a === b ? `page ${a}` : `pages ${a}-${b}`) : `${list.length} pages`;
  };

  /** Pages copied out of a password-protected PDF are written unprotected; say so first. */
  async function confirmUnprotectedCopy(t: Tab): Promise<boolean> {
    if (!t.engine.safety.encrypted) return true;
    const r = await ask({
      title: 'Password protection is not kept',
      message: "This PDF is password-protected. The new file won't be: anyone who opens it can read it. Continue?",
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'ok', label: 'Continue', primary: true },
      ],
    });
    return r.id === 'ok';
  }

  async function extractPages(list: number[]) {
    const t = active;
    if (!t || !list.length) return;
    if (!(await confirmUnprotectedCopy(t))) return;
    try {
      await t.history.idle();
      const data = await t.engine.extract(list);
      const path = await savePdfAs(data, `${baseName(t)} (${rangeName(list)}).pdf`, null);
      if (path !== null) flash('Saved');
    } catch (e) {
      report(e);
    }
  }

  /** Save a copy with 2 or 4 pages per sheet, or as a booklet (M9). */
  async function imposePages(layout: Layout) {
    const t = active;
    if (!t) return;
    if (!(await confirmUnprotectedCopy(t))) return;
    try {
      await t.history.idle();
      const count = t.doc.pages.length;
      const order = layout === 'booklet' ? bookletOrder(count) : [...Array(count).keys()];
      const { cols, rows, landscape } = layoutGrid(layout);
      // The document's own paper: Letter if its first page is Letter-wide, otherwise A4.
      const p0 = t.doc.pages[0];
      const paper = p0 && Math.abs(Math.min(p0.width, p0.height) - 612) < 4 ? PAPER.letter : PAPER.a4;
      const [w, h] = landscape ? [paper.height, paper.width] : [paper.width, paper.height];
      const data = await t.engine.impose(order, cols, rows, w, h);
      const suffix = layout === 'booklet' ? 'booklet' : `${cols * rows} per sheet`;
      const path = await savePdfAs(data, `${baseName(t)} (${suffix}).pdf`, null);
      if (path !== null) flash(layout === 'booklet' ? 'Booklet saved: print double-sided, flip on the short edge, fold' : 'Saved');
    } catch (e) {
      report(e);
    }
  }

  /** Save a copy with every page scaled onto A4 or Letter (M9). */
  async function resizePages(paper: keyof typeof PAPER) {
    const t = active;
    if (!t) return;
    if (!(await confirmUnprotectedCopy(t))) return;
    try {
      await t.history.idle();
      const [w, h] = resizeSheet(t.doc.pages, paper);
      const data = await t.engine.resize(w, h);
      const path = await savePdfAs(data, `${baseName(t)} (${PAPER[paper].label}).pdf`, null);
      if (path !== null) flash('Saved');
    } catch (e) {
      report(e);
    }
  }

  async function splitDocument() {
    const t = active;
    if (!t) return;
    const total = t.doc.pages.length;
    const r = await ask({
      title: 'Split document',
      message: `Save ${t.fileName} as several PDFs, each with this many pages:`,
      input: { value: String(Math.max(1, Math.ceil(total / 2))), type: 'number', label: 'Pages per file' },
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'ok', label: 'Split', primary: true },
      ],
    });
    const n = Math.floor(Number(r.value));
    if (r.id !== 'ok' || !(n >= 1)) return;
    if (!(await confirmUnprotectedCopy(t))) return;
    try {
      await t.history.idle();
      const parts: number[][] = [];
      for (let i = 0; i < total; i += n) parts.push(Array.from({ length: Math.min(n, total - i) }, (_, k) => i + k));
      let first: string | null = null;
      for (const [k, list] of parts.entries()) {
        const data = await t.engine.extract(list);
        const name = `${baseName(t)} (part ${k + 1}).pdf`;
        if (k === 0 || !isDesktop) {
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

  /** Blank space added beside a page for handwritten notes, as a share of its width. */
  const NOTE_MARGIN = 0.5;

  function pageOp(label: string, op: EditOp) {
    if (hasDoc) doc.edit(label, op);
  }

  async function mergePdfs() {
    if (!hasDoc) return openDialog();
    await insertPdfPages(pages.length);
  }

  // ---- search and navigation ------------------------------------------------------------------

  async function revealMatch(i: number, auto = false) {
    const d = doc;
    const m = d.search.matches[i];
    if (!m) return;
    if (!auto) leavePanel();
    remember();
    viewer?.goToPage(m.page);
    const data = await d.loadPage(m.page);
    if (d !== doc) return;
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
    const d = doc;
    leavePanel();
    remember();
    viewer?.goToPage(a.page);
    await d.loadPage(a.page);
    if (d !== doc) return;
    viewer?.revealRect(a.page, a.rect);
    doc.selection = null;
    doc.selectedAnnot = { page: a.page, id: a.id };
  }

  function openPanel(id: PanelId) {
    panelOpen = true;
    panelTab = id;
    if (id === 'search') searchFocus++;
  }

  // ---- printing and sharing on Android ------------------------------------------------------

  /** Android prints a PDF itself, with its own page choice. Flattened, because not every
   *  printer app draws comments and form entries that are still separate from the page. */
  async function printOnAndroid() {
    const t = active;
    if (!t) return;
    try {
      commitTyping();
      await t.history.idle();
      await android.printPdf(await t.engine.flatten(), t.fileName);
    } catch (e) {
      report(e);
    }
  }

  /** Hand the document, as it is now, to another app. */
  async function shareDocument() {
    const t = active;
    if (!t || !isAndroid) return;
    try {
      commitTyping();
      await t.history.idle();
      await android.sharePdf(await t.engine.save(), t.fileName);
    } catch (e) {
      report(e);
    }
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
    const t = active;
    if (!t) return;
    try {
      commitTyping();
      await t.history.idle();
      const data = await t.engine.flatten();
      const path = await savePdfAs(data, `${baseName(t)} (flattened).pdf`, null);
      if (path !== null) flash('Saved a flattened copy');
    } catch (e) {
      report(e);
    }
  }

  /** The document's own text as Markdown or plain text (M9). */
  async function exportDocText(markdown: boolean) {
    const t = active;
    if (!t) return;
    try {
      const all: TextLine[][] = [];
      for (let p = 0; p < t.doc.pages.length; p++) {
        await t.doc.ensureTextLines(p);
        all.push(t.doc.textLines.get(p)?.lines ?? []);
      }
      if (!all.some((l) => l.length)) return flash('This document has no text yet: use Tools → Recognize Text (OCR) first');
      const text = exportText(all, { markdown });
      if (await saveText(text, `${baseName(t)}.${markdown ? 'md' : 'txt'}`, markdown ? 'md' : 'txt', markdown ? 'Markdown' : 'Text')) flash('Exported');
    } catch (e) {
      report(e);
    }
  }

  async function exportHighlights() {
    const t = active;
    if (!t) return;
    try {
      const all = (await t.engine.allAnnots().promise).filter((a) => a.subtype !== 'other');
      if (!all.length) return flash('No highlights or notes to export');
      const lines = [`# Highlights and notes: ${t.fileName}`, ''];
      let lastPage = -1;
      for (const a of all) {
        if (a.page !== lastPage) {
          lines.push(`## Page ${a.page + 1}`, '');
          lastPage = a.page;
        }
        await t.doc.loadPage(a.page);
        const quote = t.doc.markedText(a);
        const label = `**${a.subtype[0].toUpperCase()}${a.subtype.slice(1)}**${a.color ? ` (${colorName(a.color)})` : ''}`;
        lines.push(`- ${label}${quote ? `: “${quote}”` : ''}`);
        if (a.contents) lines.push(...a.contents.split('\n').map((l) => `  > ${l}`));
      }
      if (await saveText(lines.join('\n') + '\n', `${baseName(t)} highlights.md`, 'md', 'Markdown')) flash('Exported');
    } catch (e) {
      report(e);
    }
  }

  /** Highlights and notes as Anki flashcards (front: the quote, back: the note and page). */
  async function exportAnki() {
    const t = active;
    if (!t) return;
    try {
      const all = (await t.engine.allAnnots().promise).filter((a) => a.subtype !== 'other');
      const cards: Card[] = [];
      for (const a of all) {
        await t.doc.loadPage(a.page);
        cards.push({ quote: t.doc.markedText(a), note: a.contents, pageLabel: pageLabel(t.doc.pages, a.page) });
      }
      if (!cards.some((c) => c.quote?.trim() || c.note.trim())) return flash('No highlights or notes to make cards from');
      const text = ankiFile(cards, t.fileName);
      if (await saveText(text, `${baseName(t)} flashcards.txt`, 'txt', 'Text for Anki')) flash('Exported. In Anki: File → Import');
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

  function setAccent(a: AccentChoice) {
    accent = a;
    applyAccent(a);
  }

  const commands: Record<string, () => unknown> = {
    open: openDialog,
    save: () => save(),
    save_as: () => saveAs(),
    close_tab: () => active && closeTab(active),
    next_tab: () => stepTab(1),
    prev_tab: () => stepTab(-1),
    export_highlights: exportHighlights,
    export_markdown: () => exportDocText(true),
    export_plaintext: () => exportDocText(false),
    export_anki: exportAnki,
    exit: () => closeAllWindows(),
    move_to_window: moveTabToWindow,
    undo: () => active?.history.undo().catch(report),
    redo: () => active?.history.redo().catch(report),
    copy: () => actions.copySelection(),
    copy_cite: () => actions.copySelection(true),
    bookmark_page: () => toggleBookmark(),
    find: () => openPanel('search'),
    find_next: () => stepSearch(1),
    find_prev: () => stepSearch(-1),
    delete_annot: deleteSelectedAnnot,
    copy_annot: () => copyAnnots(),
    cut_annot: () => copyAnnots(true),
    paste_annot: () => pasteAnnots(),
    duplicate_annot: duplicateAnnots,
    organize: () => hasDoc && (organizerOpen = true),
    rotate_right: () => pageOp('Rotate page', { type: 'rotatePages', pages: [page], quarterTurns: 1 }),
    rotate_left: () => pageOp('Rotate page', { type: 'rotatePages', pages: [page], quarterTurns: 3 }),
    insert_blank: () => pageOp('Insert page', { type: 'insertBlankPages', at: page + 1, count: 1, width: pages[page].width, height: pages[page].height, pattern: 'blank' }),
    insert_pdf: () => hasDoc && insertPdfPages(page + 1),
    delete_page: () => pageOp('Delete page', { type: 'deletePages', pages: [page] }),
    duplicate_page: () => pageOp('Duplicate page', { type: 'duplicatePages', pages: [page] }),
    extract_page: () => extractPages([page]),
    nup_two: () => imposePages('two'),
    nup_four: () => imposePages('four'),
    booklet: () => imposePages('booklet'),
    resize_a4: () => resizePages('a4'),
    resize_letter: () => resizePages('letter'),
    split: () => hasDoc && splitDocument(),
    trim_margins: async () => {
      const t = active;
      if (!t) return;
      const all = pages.map((_, i) => i);
      const boxes = await t.engine.contentBoxes(all);
      const keep = all.filter((_, i) => boxes[i]);
      if (keep.length) t.doc.edit('Trim margins', { type: 'cropPages', pages: keep, boxes: keep.map((i) => boxes[i] as PdfRect) });
    },
    note_margin: () => pageOp('Add note margin', { type: 'widenPages', pages: [page], fraction: NOTE_MARGIN }),
    note_margin_all: () => pageOp('Add note margins', { type: 'widenPages', pages: pages.map((_, i) => i), fraction: NOTE_MARGIN }),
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
    fit_text: () => viewer?.fitText(),
    toggle_panel: () => (panelOpen = !panelOpen),
    toggle_tool_panel: toggleToolPanel,
    toggle_theme: () => setTheme(dark ? 'paper' : 'ink'),
    about: () => (aboutOpen = true),
    preferences: () => (prefsOpen = true),
    setup: () => (setupOpen = true),
    print: () => (isAndroid ? printOnAndroid() : hasDoc && (printOpen = true)),
    share: shareDocument,
    add_watermark: () => hasDoc && (watermarkOpen = true),
    recognize_text: () => {
      if (!hasDoc) return;
      if (!active?.doc.canEditContent) return flash('This document doesn’t allow changes, so its text can’t be recognized');
      ocrOpen = true;
    },
    page_text: () => hasDoc && (pageTextOpen = true),
    properties: () => hasDoc && (propsOpen = true),
    nav_back: () => navigate(-1),
    nav_forward: () => navigate(1),
    fill_form: async () => {
      if (!hasDoc) return;
      tools.select('select');
      if (!(await doc.stepField(null, 1))) flash('This document has no form fields to fill in');
    },
    flatten: exportFlattened,
    default_app: () => openDefaultAppSettings().catch(report),
    check_updates: () => void checkUpdatesNow(),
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

  // Planned items stay declared here (so shipping one is a one-line change) but are not
  // shown: menus list what the app can do today, and the roadmap lives in PLAN.md.
  const soon = (label: string, m: Milestone): MenuItem => ({ id: '', label, badge: m });

  /** Drops planned items, then any heading or separator they leave stranded. */
  function shipped(items: MenuItem[]): MenuItem[] {
    const kept = items
      .filter((it) => !('badge' in it && it.badge))
      .map((it): MenuItem => ('submenu' in it ? { ...it, submenu: shipped(it.submenu) } : it))
      .filter((it) => !('submenu' in it && !it.submenu.length));
    const out: MenuItem[] = [];
    kept.forEach((it, i) => {
      if ('heading' in it) {
        const next = kept[i + 1];
        if (!next || 'sep' in next || 'heading' in next) return;
      }
      if ('sep' in it && (!out.length || 'sep' in out[out.length - 1])) return;
      out.push(it);
    });
    while (out.length && 'sep' in out[out.length - 1]) out.pop();
    return out;
  }

  const allMenus = $derived<MenuDef[]>([
    {
      label: 'File',
      items: [
        { id: 'open', label: 'Open…', kbd: 'Ctrl+O' },
        { id: 'close_tab', label: 'Close Tab', kbd: 'Ctrl+W', disabled: !hasDoc },
        ...(recent.length
          ? [
              {
                label: 'Open Recent',
                submenu: [
                  ...recent.map((p): MenuItem => ({ id: `recent:${p}`, label: nameOf(p) })),
                  { sep: true } as const,
                  { id: 'clear_recent', label: 'Clear Recent Files' },
                ],
              },
            ]
          : []),
        {
          label: 'Tabs',
          disabled: tabs.length < 2,
          submenu: [
            { id: 'next_tab', label: 'Next Tab', kbd: 'Ctrl+Tab' },
            { id: 'prev_tab', label: 'Previous Tab', kbd: 'Ctrl+Shift+Tab' },
            ...(isDesktop ? [{ id: 'move_to_window', label: 'Move Tab to New Window' }] : []),
          ],
        },
        { sep: true },
        { id: 'save', label: 'Save', kbd: 'Ctrl+S', disabled: !hasDoc },
        { id: 'save_as', label: 'Save As…', kbd: 'Ctrl+Shift+S', disabled: !hasDoc },
        { id: 'print', label: 'Print…', kbd: 'Ctrl+P', disabled: !hasDoc },
        { sep: true },
        {
          label: 'Export',
          disabled: !hasDoc,
          submenu: [
            { id: 'export_markdown', label: 'Text as Markdown…' },
            { id: 'export_plaintext', label: 'Text as Plain Text…' },
            { id: 'export_highlights', label: 'Highlights and Notes to Markdown…' },
            { id: 'export_anki', label: 'Highlights as Anki Flashcards…' },
            { id: 'flatten', label: 'Flattened PDF…' },
            soon('Pages as Images…', 'M6'),
          ],
        },
        { sep: true },
        { id: 'merge', label: 'Merge PDFs…' },
        soon('Password Protect…', 'M7'),
        { id: 'properties', label: 'Document Properties…', disabled: !hasDoc },
        ...(isDesktop ? [{ sep: true } as const, { id: 'exit', label: 'Exit' }] : []),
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
        { id: 'copy_cite', label: 'Copy with Source', kbd: 'Ctrl+Shift+C', disabled: !doc.selection },
        { id: 'cut_annot', label: 'Cut Annotation', kbd: 'Ctrl+X', disabled: !doc.selectedAnnot && !doc.selectedGroup },
        { id: 'copy_annot', label: 'Copy Annotation', kbd: 'Ctrl+C', disabled: !doc.selectedAnnot && !doc.selectedGroup },
        { id: 'paste_annot', label: 'Paste Annotation', kbd: 'Ctrl+V', disabled: !hasDoc || !clipHasAnnots },
        { id: 'duplicate_annot', label: 'Duplicate Annotation', kbd: 'Ctrl+Shift+D', disabled: !doc.selectedAnnot && !doc.selectedGroup },
        { id: 'delete_annot', label: 'Delete Annotation', kbd: 'Del', disabled: !doc.selectedAnnot && !doc.selectedGroup },
        { id: 'insert_image', label: 'Insert Image…', disabled: !hasDoc },
        { id: 'new_signature', label: 'New Signature…' },
        { id: 'tool_edit_text', label: 'Edit Text', kbd: 'X', disabled: !hasDoc },
        { sep: true },
        {
          label: 'Find',
          disabled: !hasDoc,
          submenu: [
            { id: 'find', label: 'Find…', kbd: 'Ctrl+F' },
            { id: 'find_next', label: 'Find Next', kbd: 'F3', disabled: !doc.search.matches.length },
            { id: 'find_prev', label: 'Find Previous', kbd: 'Shift+F3', disabled: !doc.search.matches.length },
          ],
        },
        { sep: true },
        { id: 'preferences', label: 'Preferences…', kbd: 'Ctrl+,' },
      ],
    },
    {
      label: 'View',
      items: [
        {
          label: 'Zoom',
          disabled: !hasDoc,
          submenu: [
            { id: 'zoom_in', label: 'Zoom In', kbd: 'Ctrl+=' },
            { id: 'zoom_out', label: 'Zoom Out', kbd: 'Ctrl+−' },
            { sep: true },
            { id: 'actual_size', label: 'Actual Size', kbd: 'Ctrl+1' },
            { id: 'fit_width', label: 'Fit Width', kbd: 'Ctrl+0' },
            { id: 'fit_page', label: 'Fit Page', kbd: 'Ctrl+2' },
            { id: 'fit_text', label: 'Fit Text', kbd: 'Ctrl+3' },
          ],
        },
        { id: 'nav_back', label: 'Back', kbd: 'Alt+←', disabled: !active?.canBack },
        { id: 'nav_forward', label: 'Forward', kbd: 'Alt+→', disabled: !active?.canForward },
        { sep: true },
        {
          label: 'Page Layout',
          submenu: [
            { id: 'layout_continuous', label: 'Continuous', checked: true },
            soon('Single Page', 'M6'),
            soon('Two-Page Spread', 'M6'),
            soon('Horizontal Scrolling', 'M6'),
            soon('Rotate View', 'M6'),
          ],
        },
        {
          label: 'Panels',
          submenu: [
            { id: 'toggle_tool_panel', label: 'Tool Options', checked: toolPanelOpen },
            { id: 'toggle_panel', label: 'Side Panel', kbd: 'F4', checked: panelOpen },
            { sep: true },
            ...PANELS.map((p) => (p.comingIn ? soon(p.label, p.comingIn) : { id: `panel_${p.id}`, label: p.label, checked: panelOpen && panelTab === p.id })),
          ],
        },
        { sep: true },
        soon('Night Reading', 'M6'),
        soon('Presentation Mode', 'M6'),
        soon('Annotation Scrollbar Marks', 'M6'),
        soon('Reading Ruler', 'M7'),
        soon('Magnifier', 'M7'),
        soon('Split View', 'M7'),
        { sep: true },
        { label: 'Theme', submenu: THEMES.map((t) => ({ id: `theme_${t.id}`, label: t.label, checked: theme === t.id })) },
      ],
    },
    {
      label: 'Tools',
      items: [
        ...CATEGORIES.flatMap((c, i): MenuItem[] => {
          const variants = c.variants.map(
            (v): MenuItem =>
              v.comingIn
                ? soon(v.label, v.comingIn)
                : { id: `tool_${v.id}`, label: v.label, kbd: v.id === 'hand' ? 'Space' : v.key, checked: tools.active === v.id },
          );
          // The first categories (hand, select) are single tools; the rest are families.
          return i > 1 ? [{ label: c.label, submenu: variants }] : variants;
        }),
        { sep: true },
        { heading: 'More' },
        { id: 'palette', label: 'Command Palette…', kbd: 'Ctrl+K' },
        // OCR adds page content, which a document that doesn't allow modifying forbids.
        { id: 'recognize_text', label: 'Recognize Text (OCR)…', disabled: !hasDoc || !active?.doc.canEditContent },
        soon('Compare Two PDFs', 'M7'),
        soon('Read Aloud', 'M7'),
        soon('Redact', 'M7'),
      ],
    },
    {
      label: 'Document',
      items: [
        {
          label: 'Pages',
          submenu: [
            { id: 'organize', label: 'Organize Pages…', kbd: 'Ctrl+Shift+O', disabled: !hasDoc },
            { sep: true },
            { id: 'rotate_right', label: 'Rotate Page Right', kbd: 'Ctrl+]', disabled: !hasDoc },
            { id: 'rotate_left', label: 'Rotate Page Left', kbd: 'Ctrl+[', disabled: !hasDoc },
            { sep: true },
            { id: 'insert_blank', label: 'Insert Blank Page', disabled: !hasDoc },
            { id: 'insert_pdf', label: 'Insert Pages from PDF…', disabled: !hasDoc },
            { id: 'duplicate_page', label: 'Duplicate Page', disabled: !hasDoc },
            { id: 'delete_page', label: 'Delete Page', disabled: !hasDoc || pages.length < 2 },
            { sep: true },
            { id: 'extract_page', label: 'Extract This Page…', disabled: !hasDoc },
            { id: 'split', label: 'Split Document…', disabled: !hasDoc || pages.length < 2 },
            { sep: true },
            { id: 'nup_two', label: 'Save 2 Pages per Sheet…', disabled: !hasDoc || pages.length < 2 },
            { id: 'nup_four', label: 'Save 4 Pages per Sheet…', disabled: !hasDoc || pages.length < 2 },
            { id: 'booklet', label: 'Save as Booklet…', disabled: !hasDoc || pages.length < 2 },
            { id: 'resize_a4', label: 'Save Resized to A4…', disabled: !hasDoc },
            { id: 'resize_letter', label: 'Save Resized to Letter…', disabled: !hasDoc },

          ],
        },
        {
          label: 'Margins',
          submenu: [
            { id: 'trim_margins', label: 'Trim White Margins', disabled: !hasDoc },
            { id: 'reset_crop', label: 'Reset Crop', disabled: !hasDoc },
            { sep: true },
            { id: 'note_margin', label: 'Add Note Margin to This Page', disabled: !hasDoc },
            { id: 'note_margin_all', label: 'Add Note Margin to All Pages', disabled: !hasDoc },
          ],
        },
        {
          label: 'Forms',
          submenu: [
            { id: 'fill_form', label: 'Fill In Form', disabled: !hasDoc },
            { id: 'flatten', label: 'Flatten Form and Annotations…', disabled: !hasDoc },
            soon('Create Form Fields', 'M7'),
          ],
        },
        { sep: true },
        { id: 'add_watermark', label: 'Add Watermark…', disabled: !hasDoc },
        { id: 'page_text', label: 'Page Numbers, Headers and Bates…', disabled: !hasDoc },
        { sep: true },
        { id: 'bookmark_page', label: 'Bookmark This Page', kbd: 'Ctrl+D', disabled: !hasDoc, checked: !!active?.marks.includes(page) },
        soon('Edit Bookmarks', 'M6'),
        soon('Annotation Layers', 'M6'),
      ],
    },
    {
      label: 'Help',
      items: [soon('Keyboard Shortcuts', 'M6'), { id: 'check_updates', label: 'Check for Updates…', disabled: !isTauri }, { id: 'default_app', label: 'Set as Default PDF App…', disabled: !isTauri }, { id: 'setup', label: 'Setup Assistant…' }, { sep: true }, { id: 'about', label: 'About CaretView' }],
    },
  ]);

  /** Everything the menus can do right now, for the command palette. */
  const menus = $derived<MenuDef[]>(allMenus.map((m) => ({ ...m, items: shipped(touchUi ? withoutDesktop(m.items) : m.items) })));

  /** What a phone or tablet has no use for, or shows elsewhere. */
  const DESKTOP_ONLY = new Set(['check_updates', 'default_app', 'toggle_tool_panel', 'toggle_panel', 'layout_continuous']);
  function withoutDesktop(items: MenuItem[]): MenuItem[] {
    return items
      .filter((i) => !('id' in i && DESKTOP_ONLY.has(i.id)))
      .map((i) => ('submenu' in i ? { ...i, submenu: withoutDesktop(i.submenu) } : i));
  }

  const asSheet = (items: MenuItem[]): CtxItem[] =>
    items.map((i): CtxItem => {
      if ('sep' in i || 'heading' in i) return i;
      if ('submenu' in i) return { label: i.label, disabled: i.disabled, submenu: asSheet(i.submenu) };
      return { label: i.label, disabled: i.disabled, checked: i.checked, run: () => command(i.id) };
    });

  const panelItems = $derived<CtxItem[]>(
    PANELS.filter((p) => !p.comingIn && p.id !== 'search').map((p) => ({ label: p.label, icon: p.icon, disabled: !hasDoc, run: () => openPanel(p.id) })),
  );

  /** The ⋮ menu: what is used most, then everything else as on the desktop. */
  const touchMenu = $derived<CtxItem[]>([
    ...(hasDoc
      ? ([
          ...(compact ? [{ label: 'Redo', icon: 'redo', disabled: !hist.canRedo, run: () => command('redo') }] : []),
          { label: 'Save As…', icon: 'save', run: () => command('save_as') },
          ...(isAndroid ? [{ label: 'Share…', icon: 'share', run: () => command('share') }] : []),
          ...panelItems,
          { sep: true },
        ] as CtxItem[])
      : []),
    ...menus.map((m): CtxItem => ({ label: m.label, submenu: asSheet(m.items) })),
  ]);

  /** The kinds of tools that don't fit in the bottom bar. */
  const moreTools = $derived<CtxItem[]>([
    ...CATEGORIES.filter((c) => ['image', 'shapes', 'content'].includes(c.id)).flatMap((c): CtxItem[] =>
      c.id === 'shapes'
        ? [{ label: c.label, icon: c.icon, checked: tools.category === c.id, run: () => tools.selectCategory(c.id) }]
        : c.variants.filter((v) => !v.comingIn).map((v) => ({ label: v.label, icon: v.icon, checked: tools.active === v.id, run: () => tools.select(v.id) })),
    ),
    { sep: true },
    ...panelItems,
    { label: 'Organize Pages…', icon: 'pages', disabled: !hasDoc, run: () => command('organize') },
  ]);

  const paletteCommands = $derived.by(() => {
    const flat = (items: MenuItem[]): MenuItem[] => items.flatMap((i) => ('submenu' in i ? flat(i.submenu) : [i]));
    const all = menus.flatMap((m) =>
      flat(m.items).flatMap((i): PaletteCommand[] =>
        'id' in i && !i.disabled && !i.badge && i.id !== 'palette' && (i.id in commands || i.id.startsWith('recent:'))
          ? [{ id: i.id, label: i.label, group: m.label, kbd: i.kbd }]
          : [],
      ),
    );
    // A command listed in two menus is offered once.
    return all.filter((c, n) => all.findIndex((x) => x.id === c.id) === n);
  });

  // ---- right-click menus --------------------------------------------------------------------
  // Each thing you can right-click builds its own list here, so a menu only offers what
  // makes sense for what was clicked. They call the same operations as the menu bar.

  /** What can be done to one page; shared by the page list and the page itself. */
  function pageItems(i: number): CtxItem[] {
    const t = active;
    const marked = !!t?.marks.includes(i);
    return [
      { label: marked ? 'Remove Bookmark' : 'Bookmark This Page', icon: 'bookmark', kbd: i === page ? 'Ctrl+D' : undefined, run: () => toggleBookmark(i) },
      { sep: true },
      { label: 'Rotate Right', icon: 'rotateRight', run: () => pageOp('Rotate page', { type: 'rotatePages', pages: [i], quarterTurns: 1 }) },
      { label: 'Rotate Left', icon: 'rotateLeft', run: () => pageOp('Rotate page', { type: 'rotatePages', pages: [i], quarterTurns: 3 }) },
      { sep: true },
      { label: 'Insert Blank Page After', icon: 'plus', run: () => pageOp('Insert page', { type: 'insertBlankPages', at: i + 1, count: 1, width: pages[i].width, height: pages[i].height, pattern: 'blank' }) },
      { label: 'Insert Pages from PDF…', run: () => insertPdfPages(i + 1) },
      { label: 'Duplicate Page', icon: 'copy', run: () => pageOp('Duplicate page', { type: 'duplicatePages', pages: [i] }) },
      { label: 'Extract This Page…', run: () => extractPages([i]) },
      { sep: true },
      { label: 'Delete Page', icon: 'trash', danger: true, disabled: pages.length < 2, run: () => pageOp('Delete page', { type: 'deletePages', pages: [i] }) },
    ];
  }

  function thumbnailMenu(e: MouseEvent, i: number) {
    showContextMenu(e, [
      { heading: `Page ${pageLabel(pages, i)}` },
      { label: 'Go to Page', run: () => (remember(), viewer?.goToPage(i)) },
      { sep: true },
      ...pageItems(i),
    ]);
  }

  function markSelected(subtype: 'highlight' | 'underline' | 'strikeout' | 'squiggly', openNote = false) {
    actions.markupSelection(subtype, { color: tools.color(subtype), openNote });
  }

  function pageMenu(e: MouseEvent, hit: { page: number; annot?: AnnotInfo; link?: LinkInfo; line?: TextLine }) {
    const { annot, link, line } = hit;
    const hasText = !!doc.selection && doc.selectedText().trim().length > 0;
    const items: CtxItem[] = [];
    if (line) {
      // Only the Edit Text tool's layer reports a line, so its page has the open action.
      const runIds = [...line.runIds];
      items.push({ label: 'Edit This Text', icon: 'editText', run: () => doc.lineActions.get(hit.page)?.open(runIds) });
      if (doc.lineActions.get(hit.page)?.hasParagraph(runIds))
        items.push({ label: 'Edit Paragraph', icon: 'editText', kbd: 'Shift+Double-click', run: () => doc.lineActions.get(hit.page)?.openParagraph(runIds) });
      items.push({ sep: true });
    }
    if (hasText) {
      items.push(
        { label: 'Copy', icon: 'copy', kbd: 'Ctrl+C', run: () => actions.copySelection() },
        { label: 'Copy with Source', icon: 'quote', kbd: 'Ctrl+Shift+C', run: () => actions.copySelection(true) },
        { sep: true },
        { label: 'Highlight', icon: 'highlight', run: () => markSelected('highlight') },
        { label: 'Highlight and Add Note', icon: 'note', run: () => markSelected('highlight', true) },
        { label: 'Underline', icon: 'underline', run: () => markSelected('underline') },
        { label: 'Strikethrough', icon: 'strike', run: () => markSelected('strikeout') },
        { label: 'Squiggly Underline', icon: 'squiggly', run: () => markSelected('squiggly') },
        { sep: true },
      );
    }
    if (annot) {
      items.push(
        { heading: annot.subtype === 'text' ? 'Note' : annot.subtype[0].toUpperCase() + annot.subtype.slice(1) },
        ...(annot.contents.trim() ? [{ label: 'Copy Comment', icon: 'copy', run: () => actions.copy(annot.contents) } as CtxItem] : []),
        { label: 'Copy', icon: 'copy', kbd: 'Ctrl+C', disabled: !annot.editable, run: () => copyAnnots() },
        { label: 'Duplicate', icon: 'copy', kbd: 'Ctrl+Shift+D', disabled: !annot.editable, run: duplicateAnnots },
        ...(annot.subtype === 'stamp' ? [{ label: 'Replace Picture…', icon: 'image', disabled: !annot.editable, run: () => replacePicture(annot) } as CtxItem] : []),
        { label: 'Delete', icon: 'trash', danger: true, kbd: 'Del', disabled: !annot.editable, run: deleteSelectedAnnot },
        { sep: true },
      );
    }
    if (link) {
      items.push(
        link.uri
          ? { label: 'Open Link', icon: 'link', run: () => actions.followLink(link) }
          : { label: 'Go to Destination', icon: 'link', run: () => actions.followLink(link) },
        ...(link.uri ? [{ label: 'Copy Link Address', icon: 'copy', run: () => actions.copy(link.uri!) } as CtxItem] : []),
        { sep: true },
      );
    }
    items.push(
      { label: 'Back', icon: 'left', kbd: 'Alt+←', disabled: !active?.canBack, run: () => navigate(-1) },
      { label: 'Forward', icon: 'chevron', kbd: 'Alt+→', disabled: !active?.canForward, run: () => navigate(1) },
      { sep: true },
      {
        label: 'Zoom',
        icon: 'fit',
        submenu: [
          { label: 'Zoom In', kbd: 'Ctrl+=', run: () => viewer?.zoomBy(1.2) },
          { label: 'Zoom Out', kbd: 'Ctrl+−', run: () => viewer?.zoomBy(1 / 1.2) },
          { sep: true },
          { label: 'Actual Size', kbd: 'Ctrl+1', run: () => viewer?.setZoom(1) },
          { label: 'Fit Width', kbd: 'Ctrl+0', run: () => viewer?.fit() },
          { label: 'Fit Page', kbd: 'Ctrl+2', run: () => viewer?.fitPage() },
          { label: 'Fit Text', kbd: 'Ctrl+3', run: () => viewer?.fitText() },
        ],
      },
      { label: `Page ${pageLabel(pages, hit.page)}`, icon: 'pages', submenu: pageItems(hit.page) },
      { sep: true },
      { label: 'Find in Document…', icon: 'search', kbd: 'Ctrl+F', run: () => openPanel('search') },
      { label: 'Print…', kbd: 'Ctrl+P', run: () => command('print') },
    );
    showContextMenu(e, items);
  }

  async function closeTabs(list: Tab[]) {
    for (const t of list) if (tabs.includes(t)) await closeTab(t);
  }

  function tabMenu(e: MouseEvent, t: Tab) {
    const i = tabs.indexOf(t);
    showContextMenu(e, [
      { label: 'Close', icon: 'close', kbd: t === active ? 'Ctrl+W' : undefined, run: () => closeTab(t) },
      { label: 'Close Other Tabs', disabled: tabs.length < 2, run: () => closeTabs(tabs.filter((x) => x !== t)) },
      { label: 'Close Tabs to the Right', disabled: i >= tabs.length - 1, run: () => closeTabs(tabs.slice(i + 1)) },
      { sep: true },
      { label: 'Copy File Path', icon: 'copy', disabled: !t.filePath, run: () => actions.copy(t.filePath!) },
      ...(isDesktop ? [{ label: 'Show in Folder', icon: 'open', disabled: !t.filePath, run: () => revealInFolder(t.filePath!).catch(report) } as CtxItem] : []),
      ...(isDesktop ? [{ label: 'Move to New Window', disabled: tabs.length < 2, run: () => activate(t).then(moveTabToWindow) } as CtxItem] : []),
      { sep: true },
      { label: 'Save', icon: 'save', kbd: t === active ? 'Ctrl+S' : undefined, disabled: !t.dirty && !!t.filePath, run: () => activate(t).then(() => save()) },
    ]);
  }

  function recentMenu(e: MouseEvent, p: string) {
    showContextMenu(e, [
      { label: 'Open', icon: 'open', run: () => openPath(p) },
      { sep: true },
      ...(touchUi ? [] : [{ label: 'Copy File Path', icon: 'copy', run: () => actions.copy(p) } as CtxItem]),
      ...(isDesktop ? [{ label: 'Show in Folder', run: () => revealInFolder(p).catch(report) } as CtxItem] : []),
      { sep: true },
      { label: 'Remove from Recent', icon: 'close', run: () => setRecent(removeRecent(recent, p)) },
      { label: 'Clear Recent Files', danger: true, run: () => setRecent([]) },
    ]);
  }

  /** Anything without a menu of its own: no browser menu (Reload, Inspect…), except for
   *  text fields, which keep Cut, Copy and Paste. Shift+right-click still reaches the browser's in dev. */
  function fallbackMenu(e: MouseEvent) {
    const t = e.target;
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
    if (import.meta.env.DEV && e.shiftKey) return;
    e.preventDefault();
  }

  // ---- keyboard -------------------------------------------------------------------------------

  function isTextField(t: EventTarget | null) {
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  /** Controls that use Space, Enter, Delete or letters themselves: the viewer's shortcuts keep out. */
  function onControl(t: EventTarget | null) {
    return (
      t instanceof Element &&
      !!t.closest('button, a[href], summary, dialog, [role=tab], [role=menuitem], [role=option], [role=radio], [role=dialog]')
    );
  }

  const TOOL_KEYS = Object.fromEntries(
    CATEGORIES.flatMap((c) => c.variants.filter((v) => v.key && !v.comingIn).map((v) => [v.key!.toLowerCase(), v.id])),
  );

  function onKey(e: KeyboardEvent) {
    if (dialog || paletteOpen || prefsOpen || printOpen || setupOpen || watermarkOpen || ocrOpen || pageTextOpen || propsOpen) return;
    const typing = isTextField(e.target);
    if (e.key === 'F4') return (e.preventDefault(), command('toggle_panel'));
    if (e.key === 'F3') return (e.preventDefault(), command(e.shiftKey ? 'find_prev' : 'find_next'));
    if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !typing) {
      // Also keeps WebView2 from treating it as browser back/forward.
      e.preventDefault();
      return command(e.key === 'ArrowLeft' ? 'nav_back' : 'nav_forward');
    }
    if (!(e.ctrlKey || e.metaKey)) {
      if (typing || e.altKey) return;
      if (e.key === 'Escape') {
        // An overlay (menu, popup) already used this Escape to close itself.
        if (e.defaultPrevented) return;
        clearSelection();
        if (tools.active !== 'select') tools.select('select');
      } else if (onControl(e.target)) {
        return;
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
    // Zoom and rotate shortcuts must not swallow keystrokes meant for a text field.
    if (typing && /^[0-3=+\-\[\]]$/.test(k)) return;
    let id: string | undefined;
    if (k === 'k') id = 'palette';
    else if (k === ',') id = 'preferences';
    // Without this, WebView2 would print the app's own window.
    else if (k === 'p' && !e.shiftKey) id = 'print';
    else if (k === 'w') id = 'close_tab';
    else if (k === 'tab') id = e.shiftKey ? 'prev_tab' : 'next_tab';
    else if (k === 'pagedown') id = 'next_tab';
    else if (k === 'pageup') id = 'prev_tab';
    else if (k === 'o' && !e.shiftKey) id = 'open';
    else if (k === 's') id = e.shiftKey ? 'save_as' : 'save';
    else if (k === 'f') id = 'find';
    else if (k === 'd') id = e.shiftKey ? 'duplicate_annot' : 'bookmark_page';
    else if (k === '=' || k === '+') id = 'zoom_in';
    else if (k === '-') id = 'zoom_out';
    else if (k === '0') id = 'fit_width';
    else if (k === '1') id = 'actual_size';
    else if (k === '2') id = 'fit_page';
    else if (k === '3') id = 'fit_text';
    else if (k === 'o' && e.shiftKey) id = 'organize';
    else if (k === ']') id = 'rotate_right';
    else if (k === '[') id = 'rotate_left';
    // Inside text fields, keep the field's own clipboard and text undo.
    else if (k === 'c' && !typing && doc.selection) id = e.shiftKey ? 'copy_cite' : 'copy';
    else if ((k === 'c' || k === 'x') && !typing && !e.shiftKey && (doc.selectedAnnot || doc.selectedGroup)) id = k === 'c' ? 'copy_annot' : 'cut_annot';
    else if ((k === 'z' || k === 'y') && !typing) id = k === 'z' && !e.shiftKey ? 'undo' : 'redo';
    if (!id) return;
    e.preventDefault();
    command(id);
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') spaceHand = false;
  }

  // On start as well as on a change: new windows open with the built-in icon, and an update
  // may have recreated the shortcuts. Derived, so other settings don't run it again.
  const appIcon = $derived(settings.value.appIcon);
  $effect(() => {
    setAppIcon(appIcon).catch((e) => console.warn("Couldn't change the app icon:", e));
  });

  /** As #rrggbb, the only form Android reads: the release build shortens #ffffff to #fff. */
  function chromeColour(): string {
    const g = new OffscreenCanvas(1, 1).getContext('2d')!;
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim();
    return g.fillStyle as string;
  }

  onMount(() => {
    resetWindowZoom().catch(() => {});
    // With the web view's zoom controls on (needed for touchpad pinch to reach the viewer),
    // Ctrl+wheel anywhere else would zoom the whole window: keep it out.
    const noPageZoom = (e: WheelEvent) => e.ctrlKey && e.preventDefault();
    window.addEventListener('wheel', noPageZoom, { passive: false });
    document.documentElement.classList.toggle('touch', touchUi);
    applyTheme(theme);
    dark = isDarkTheme();
    // The theme follows the system's while the app runs, so this has to as well.
    const themeChanged = new MutationObserver(() => {
      dark = isDarkTheme();
      if (isAndroid) android.colourBars(chromeColour(), dark);
    });
    themeChanged.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    if (isAndroid) android.colourBars(chromeColour(), dark);
    const offBack = touchUi ? onBack([() => backSteps().some((s) => s())]) : () => {};
    userName().then((n) => (accountName = n));
    const timer = setInterval(autosave, 30_000);
    // Android may end the app at any time once it is out of sight, without telling it.
    const onHide = () => document.hidden && isAndroid && void autosave();
    document.addEventListener('visibilitychange', onHide);
    const offDrop = onFileDrop({
      over: (v) => (dragging = v),
      drop: (path) => openPathBackground(path),
      images: async (paths, at) => {
        if (!hasDoc) return;
        const point = (await viewer?.pagePointAt(at.x, at.y)) ?? null;
        const files = await Promise.all(paths.map(async (p) => ({ data: await readPdf(p), type: mimeOf(p) })));
        insertImageFiles(files, point);
      },
    });
    // Last session's tabs first; a file Windows asked us to open comes after and ends up in front.
    // Only the main window remembers a session; a window a tab moved into opens that tab.
    const started = windowLabel().then(async (label) => {
      isMainWindow = label === 'main';
      if (!isTauri) return;
      if (isMainWindow) await reopenSession();
      else await openMovedTab(new URLSearchParams(location.search)).catch(report);
    });
    const offOpen = started.then(() => onOpenRequests(openPathBackground, !isMainWindow));
    let updateTimer: ReturnType<typeof setTimeout> | undefined;
    started.then(() => {
      if (isDesktop && isMainWindow) updateTimer = setTimeout(() => void startupUpdateCheck(), 5000);
    });
    // Settings and theme changed in another window.
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'pdfreader.theme') setTheme(savedTheme());
      if (e.key === 'pdfreader.accent') setAccent(savedAccent());
      if (e.key === 'pdfreader.settings') settings.reload();
    };
    window.addEventListener('storage', onStorage);
    const offClose = onCloseRequested(async () => {
      if (active) savePosition(active);
      return confirmAll();
    });
    // Browser fallback: warn before leaving with unsaved changes.
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!isTauri && tabs.some((t) => t.dirty)) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    // The mouse's back and forward side buttons. Captured, so page layers that stop
    // pointer events can't swallow them.
    const onSideButton = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (!dialog && !paletteOpen && !prefsOpen && !setupOpen) command(e.button === 3 ? 'nav_back' : 'nav_forward');
    };
    window.addEventListener('mouseup', onSideButton, true);
    return () => {
      window.removeEventListener('wheel', noPageZoom);
      themeChanged.disconnect();
      offBack();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      clearTimeout(updateTimer);
      offDrop.then((fn) => fn());
      offOpen.then((fn) => fn());
      offClose.then((fn) => fn());
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('mouseup', onSideButton, true);
      window.removeEventListener('storage', onStorage);
      for (const t of tabs) t.destroy();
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
    if (file) open(file.name, null, await file.arrayBuffer());
  }
</script>

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onpaste={onPaste} onblur={() => (spaceHand = false)} oncontextmenu={fallbackMenu} bind:innerWidth={winW} bind:innerHeight={winH} onfocusin={(e) => (typingNow = isTextField(e.target))} onfocusout={() => (typingNow = false)} />
{#if !touchUi}<ContextMenu />{/if}

<div
  class="app"
  role="application"
  ondragover={(e) => !isTauri && (e.preventDefault(), (dragging = true))}
  ondragleave={() => !isTauri && (dragging = false)}
  ondrop={onBrowserDrop}
>
  {#if touchUi}
    {#if showBars}
      <TouchTop
        name={fileName}
        {dirty}
        {hasDoc}
        canUndo={hist.canUndo}
        canRedo={hist.canRedo}
        roomy={!compact}
        count={tabs.length + asleep.length}
        oncommand={command}
        ondocs={() => (docsOpen = true)}
        onmenu={() => (menuOpen = true)}
      />
    {/if}
  {:else}
  <TitleBar {menus} oncontext={tabMenu} oncommand={command} {tabs} {active} onselect={activate} onclose={closeTab} onopen={openDialog} onsearch={() => command('find')} />
  {/if}

  <div class="workspace">
    {#if !touchUi || (!compact && hasDoc && showBars)}
    <ToolRail handOverride={spaceHand} joined={toolPanelOpen && hasToolOptions} ontogglepanel={toggleToolPanel} />
    {#if toolPanelOpen && hasToolOptions}<ToolPanel category={tools.category} doc={active?.doc} contentLocked={!!active && !active.doc.canEditContent} onnewsignature={newSignature} oncollapse={toggleToolPanel} />{/if}
    {/if}

    <main class="stage">
      {#if active}
        <!-- Only the shown tab is mounted; keyed, so each instance keeps its own tab. -->
        {#each [active] as tab (tab.id)}
          <Viewer
            bind:this={viewer}
            engine={tab.engine}
            doc={tab.doc}
            {actions}
            {editActions}
            hand={tools.active === 'hand' || spaceHand}
            memoryFactor={memoryFactor(settings.value.memory)}
            onstate={(s) => {
              tab.page = s.page;
              tab.zoom = s.zoom;
              tab.fitWidth = s.fitWidth;
              savePosition(tab);
            }}
          />
        {/each}
      {:else}
        <!-- A start page that does a job: open something, pick up where you left off, learn the keys. -->
        <div class="empty">
          <div class="start">
            <header class="start-head">
              <h1>CaretView</h1>
              <p>Read, mark up and edit PDFs. Everything stays on this {deviceWord}.</p>
            </header>

            <div class="actions">
              <button class="open" onclick={openDialog}>Open PDF…</button>
              <button class="ghost" onclick={() => command('merge')}>Merge PDFs…</button>
              <button class="ghost" onclick={() => command('new_signature')}>New signature…</button>
              {#if !touchUi}<span class="drop-hint">or drop a PDF anywhere in this window</span>{/if}
            </div>

            <section>
              <div class="sec-head">
                <h2>Recent</h2>
                {#if recent.length}<button class="link" onclick={() => command('clear_recent')}>Clear</button>{/if}
              </div>
              {#if recent.length}
                <ul class="recent" aria-label="Recent files">
                  {#each recent as p (p)}
                    <li>
                      <button
                        title={isUri(p) ? undefined : p}
                        onclick={() => openPath(p)}
                        onpointerenter={(e) => !touchUi && (recentHover = { path: p, x: e.clientX, y: e.clientY })}
                        onpointermove={(e) => recentHover && ((recentHover.x = e.clientX), (recentHover.y = e.clientY))}
                        onpointerleave={() => (recentHover = null)}
                        oncontextmenu={(e) => ((recentHover = null), recentMenu(e, p))}
                      >
                        <span class="rname">{nameOf(p)}</span>
                        <small>{folderOf(p)}</small>
                      </button>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="none">Files you open show up here, so you can pick them up again in one click.</p>
              {/if}
            </section>

            {#if recentHover}<RecentPreview path={recentHover.path} name={nameOf(recentHover.path)} folder={folderOf(recentHover.path)} x={recentHover.x} y={recentHover.y} />{/if}

            {#if !touchUi}
            <section>
              <div class="sec-head"><h2>Good to know</h2></div>
              <dl class="keys">
                <div><dt><kbd>Ctrl</kbd><kbd>O</kbd></dt><dd>Open a PDF</dd></div>
                <div><dt><kbd>Ctrl</kbd><kbd>K</kbd></dt><dd>Find any command</dd></div>
                <div><dt><kbd>Ctrl</kbd><kbd>F</kbd></dt><dd>Search the document</dd></div>
                <div><dt><kbd>Space</kbd></dt><dd>Hold to drag the page</dd></div>
                <div><dt><kbd>Ctrl</kbd><kbd>D</kbd></dt><dd>Bookmark a page</dd></div>
                <div><dt><kbd>F4</kbd></dt><dd>Show or hide the side panel</dd></div>
              </dl>
            </section>
            {/if}
          </div>
        </div>
      {/if}

      {#if organizerOpen && active}
        <PageOrganizer
          engine={active.engine}
          {doc}
          current={page}
          onclose={(p) => {
            organizerOpen = false;
            if (p !== undefined) tick().then(() => (remember(), viewer?.goToPage(p)));
          }}
          oninsertpdf={insertPdfPages}
          onextract={extractPages}
          onsplit={splitDocument}
        />
      {/if}
      {#if touchUi && hasDoc && !organizerOpen}
        {#if doc.search.matches.length}
          <div class="chip find" role="group" aria-label="Search results">
            <button aria-label="Previous result" onclick={() => stepSearch(-1)}><Icon name="up" size={18} /></button>
            <span>{doc.search.current + 1} of {doc.search.matches.length}</span>
            <button aria-label="Next result" onclick={() => stepSearch(1)}><Icon name="down" size={18} /></button>
            <button aria-label="End search" onclick={() => doc.runSearch('')}><Icon name="close" size={16} /></button>
          </div>
        {:else if showBars && !doc.selectedAnnot}
          <button class="chip" aria-label="Page {pageLabel(pages, page)} of {pages.length}, go to page" onclick={askPage}>{pageLabel(pages, page)} / {pages.length}</button>
        {/if}
      {/if}
      {#if loading}<div class="toast">Opening…</div>{/if}
      <!-- One polite live region, always in the page: screen readers only announce changes to a region that already exists. -->
      <div class="sr-only" role="status" aria-live="polite">{notice}</div>
      {#if notice}<div class="toast" aria-hidden="true">{notice}</div>{/if}
      {#if ocrHint && !notice}
        <div class="toast hint" role="status">
          <span>This picture has no text to select.</span>
          <button class="link" onclick={() => ((ocrHint = false), commands.recognize_text())}>Recognize Text…</button>
          <button class="close" onclick={() => (ocrHint = false)} aria-label="Dismiss">×</button>
        </div>
      {/if}
      {#if error}<button class="toast err" onclick={() => (error = '')} title="Dismiss">{error}</button>{/if}
      {#if dragging}<div class="drop">Drop to open</div>{/if}
    </main>

    <SidePanel bind:open={panelOpen} bind:tab={panelTab} hasDocument={hasDoc} full={compact}>
      {#snippet content(id: PanelId)}
        {#each [active] as tab (tab?.id)}
        {#if id === 'pages'}
          <Thumbnails engine={tab!.engine} {pages} current={page} marks={clampMarks(tab!.marks, pages.length)} oncontext={thumbnailMenu} ongoto={(p) => (leavePanel(), remember(), viewer?.goToPage(p))} />
        {:else if id === 'outline'}
          <OutlinePanel
            engine={tab!.engine}
            {pages}
            current={page}
            ongo={(p, y) => (leavePanel(), remember(), viewer?.goToPoint(p, y))}
            marks={clampMarks(tab!.marks, pages.length)}
            onunmark={(p) => setMarks(tab!, tab!.marks.filter((m) => m !== p))}
          />
        {:else if id === 'search'}
          <SearchPanel
            confirmEdit={confirmPageTextEdit}
            {doc}
            {page}
            onreveal={revealMatch}
            focusToken={searchFocus}
            others={tabs.filter((t) => t !== active).map((t) => ({ id: t.id, name: t.fileName, doc: t.doc }))}
            onrevealin={async (id, i) => {
              const t = tabs.find((x) => x.id === id);
              if (!t) return;
              await activate(t);
              t.doc.search.current = i;
              revealMatch(i);
            }}
          />
        {:else if id === 'comments'}
          <CommentsPanel {doc} onreveal={revealAnnot} onexport={exportHighlights} />
        {/if}
        {/each}
      {/snippet}
    </SidePanel>
  </div>

  {#if touchUi}
    {#if toolsShown}
      <div bind:offsetHeight={toolsHeight}>
        <TouchTools
          {doc}
          bar={compact}
          onoptions={() => (optionsOpen = true)}
          onmore={() => (moreOpen = true)}
          oncopy={(withSource) => actions.copySelection(withSource)}
          onmark={(subtype, note) => markSelected(subtype, note)}
        />
      </div>
    {/if}
  {:else}
  <StatusBar
    path={filePath ?? fileName}
    {pages}
    {page}
    {zoom}
    fitWidth={active?.fitWidth ?? true}
    {dark}
    {panelOpen}
    ontheme={() => command('toggle_theme')}
    ongoto={(p) => {
      // Typing a page number is a jump worth going back from; small steps are not.
      if (Math.abs(p - page) > 1) remember();
      viewer?.goToPage(p);
    }}
    onzoom={(f) => viewer?.zoomBy(f)}
    onfit={() => viewer?.fit()}
    ontogglepanel={() => command('toggle_panel')}
  />
  {/if}

  {#if touchUi}
    <DocsSheet
      bind:open={docsOpen}
      {tabs}
      {active}
      {asleep}
      {recent}
      onselect={activate}
      onclose={closeTab}
      onopenpath={openPath}
      oncloseasleep={closeAsleep}
      onopen={openDialog}
    />
    <ListSheet bind:open={menuOpen} title="Menu" items={touchMenu} />
    <ListSheet bind:open={moreOpen} title="More tools" items={moreTools} />
    <ListSheet bind:open={ctx.open} title="Actions" items={ctx.items} />
    <Sheet bind:open={optionsOpen} title={CATEGORIES.find((c) => c.id === tools.category)?.label ?? 'Options'}>
      <ToolPanel sheet category={tools.category} doc={active?.doc} contentLocked={!!active && !active.doc.canEditContent} onnewsignature={() => ((optionsOpen = false), newSignature())} oncollapse={() => (optionsOpen = false)} />
    </Sheet>
  {/if}

  <About bind:open={aboutOpen} />
  <PropertiesDialog bind:open={propsOpen} {doc} engine={active?.engine ?? null} {flash} />
  <PageTextDialog
    bind:open={pageTextOpen}
    {pages}
    current={page}
    currentLabel={pageLabel(pages, page)}
    fileName={fileName.replace(/\.pdf$/i, '')}
    onapply={addPageText}
  />
  <WatermarkDialog
    bind:open={watermarkOpen}
    count={pages.length}
    current={page}
    currentLabel={pageLabel(pages, page)}
    pageSize={pages[page] ?? { width: 612, height: 792 }}
    pickImage={() => editActions.pickImage()}
    onapply={addWatermark}
  />
  <OcrDialog
    bind:open={ocrOpen}
    count={pages.length}
    current={page}
    currentLabel={pageLabel(pages, page)}
    textCounts={() => active!.engine.textCounts([...pages.keys()])}
    onrun={runOcr}
  />
  <PrintDialog bind:open={printOpen} engine={active?.engine ?? null} count={pages.length} current={page} currentLabel={pageLabel(pages, page)} />
  <Preferences bind:open={prefsOpen} {theme} ontheme={setTheme} {accent} onaccent={setAccent} {accountName} {dark} />
  <SetupAssistant bind:this={setup} bind:open={setupOpen} {theme} ontheme={setTheme} {accent} onaccent={setAccent} {accountName} {dark} onopenfile={openDialog} />
  <CommandPalette bind:open={paletteOpen} commands={paletteCommands} onrun={command} />
  <UpdateDialog {update} state={updateState} progress={updateProgress} error={updateError} onupdate={installUpdate} onlater={() => (update = null)} />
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
    position: relative;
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
    overflow: auto;
    padding: 56px 64px 40px;
  }
  .start {
    display: flex;
    flex-direction: column;
    gap: 32px;
    max-width: 760px;
    margin: 0 auto;
  }
  .start-head h1 {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    color: var(--fg-strong);
  }
  .start-head p {
    margin: 4px 0 0;
    color: var(--muted);
  }
  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .drop-hint {
    margin-left: 6px;
    color: var(--muted);
  }
  button.open,
  button.ghost {
    padding: 6px 14px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg-strong);
    font-weight: 500;
    cursor: default;
  }
  button.ghost {
    border-color: var(--border);
    font-weight: 400;
  }
  button.open:hover,
  button.ghost:hover {
    background: var(--chrome-2);
  }
  .sec-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border-strong);
  }
  .sec-head h2 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--fg-strong);
  }
  button.link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--muted);
    cursor: default;
  }
  button.link:hover {
    color: var(--fg-strong);
    text-decoration: underline;
  }
  .none {
    margin: 12px 0 0;
    color: var(--muted);
  }
  .keys {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 32px;
    margin: 0;
  }
  .keys > div {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
  }
  .keys dt {
    display: flex;
    gap: 3px;
    width: 76px;
    flex: none;
  }
  .keys dd {
    margin: 0;
    color: var(--muted);
  }
  .keys kbd {
    padding: 1px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    background: var(--bg);
    color: var(--fg-strong);
    font-family: var(--font-mono);
    font-size: 11px;
  }
  @media (max-width: 760px) {
    .keys {
      grid-template-columns: 1fr;
    }
  }
  .recent {
    width: 100%;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--border-strong);
    list-style: none;
  }
  .recent li {
    border-bottom: 1px solid var(--border);
  }
  .recent button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 10px;
    border: 0;
    background: none;
    color: var(--fg-strong);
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
  .recent .rname {
    flex: none;
    max-width: 55%;
  }
  .recent small {
    flex: 1;
    min-width: 0;
    color: var(--muted);
    direction: rtl; /* keeps the end of a long path visible */
    text-align: left;
  }
  .chip {
    position: absolute;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    z-index: 5;
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: var(--bg);
    color: var(--fg);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    box-shadow: var(--shadow);
  }
  .chip.find {
    display: flex;
    align-items: center;
    padding: 0 4px;
    border-radius: 22px;
    white-space: nowrap;
  }
  .chip.find button {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    border: 0;
    background: none;
    color: inherit;
  }
  @media (max-width: 700px) {
    .empty {
      padding: 28px 18px;
    }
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
    border-radius: 6px;
    box-shadow: var(--shadow);
  }
  .toast.hint {
    display: flex;
    align-items: center;
    gap: 10px;
    white-space: nowrap;
  }
  .toast.hint .link {
    color: var(--accent);
    font-weight: 600;
  }
  .toast.hint .close {
    color: var(--muted);
    padding: 0 2px;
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
    border-radius: 6px;
    background: var(--accent-soft);
    opacity: 0.92;
    pointer-events: none;
  }
</style>
