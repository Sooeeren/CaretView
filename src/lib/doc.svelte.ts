// Shared state for the open document: page text, links and annotations (loaded on
// demand), the text selection, the selected annotation and search results.

import { SvelteMap } from 'svelte/reactivity';
import { CancelledError, type PdfEngine } from './pdf/engine';
import type { AnnotInfo, EditOp, FieldInfo, LineStyle, PdfRect, PageData, PageObjectInfo, PageSize, SearchMatch } from './pdf/protocol';
import type { FindOptions } from './pdf/text';
import { rectsFromQuads, textBetween, type TextLayer } from './pdf/text';
import { boundsOf } from './edit/geometry';
import { groupRuns, type TextLine } from './edit/textlines';

/**
 * Selected text: from caret `start` on `page` to caret `end` on `endPage`. A selection
 * on one page leaves `endPage` out (or equal to `page`), and then start <= end.
 */
export interface Selection {
  page: number;
  start: number;
  /** The last page, when the selection runs over more than one; never before `page`. */
  endPage?: number;
  end: number;
}

/** The last page a selection covers. */
export const lastPage = (s: Selection) => s.endPage ?? s.page;

/** The selection's [start, end) on one page, or null when it covers nothing there. */
export function selectionOn(s: Selection | null, page: number, textLength: number): [number, number] | null {
  if (!s || page < s.page || page > lastPage(s)) return null;
  const start = page === s.page ? s.start : 0;
  const end = page === lastPage(s) ? s.end : textLength;
  return end > start ? [start, end] : null;
}

/** Order two carets (page, caret) into a selection. */
export function selectionBetween(a: { page: number; caret: number }, b: { page: number; caret: number }): Selection {
  const [s, e] = a.page < b.page || (a.page === b.page && a.caret <= b.caret) ? [a, b] : [b, a];
  return s.page === e.page ? { page: s.page, start: s.caret, end: e.caret } : { page: s.page, start: s.caret, endPage: e.page, end: e.caret };
}

export interface LineActions {
  /**
   * Restyle the selected line, which must be the one `runIds` names (as the panel showed it);
   * resolves once that change (or a later one merged into it) settled or was dropped.
   */
  restyle(style: LineStyle, runIds: number[]): Promise<void>;
  /** Select this line and open the inline editor on it. */
  open(runIds: number[]): void;
  /** Whether the line is part of a paragraph of two or more lines (paragraphs.ts). */
  hasParagraph(runIds: number[]): boolean;
  /** Open the paragraph editor on the paragraph holding this line. */
  openParagraph(runIds: number[]): void;
}

export class DocState {
  pages = $state.raw<PageSize[]>([]);
  readonly pageData = new SvelteMap<number, PageData>();
  readonly annots = new SvelteMap<number, AnnotInfo[]>();
  /** Form fields per page, loaded with the annotations. */
  readonly fields = new SvelteMap<number, FieldInfo[]>();
  /** A field the form layer should focus as soon as it is on screen. */
  focusField = $state<{ page: number; id: number } | null>(null);
  /** Set by the app: scroll a rectangle of a page into view. */
  reveal: (page: number, rect: PdfRect) => void = () => {};
  selection = $state<Selection | null>(null);
  /** A text drag is under way (the selection toolbar waits until it ends). */
  selecting = $state(false);
  selectedAnnot = $state<{ page: number; id: string } | null>(null);
  /** The text line picked in the Edit Text tool (ids of its PDFium text objects). */
  selectedLine = $state<{ page: number; runIds: number[] } | null>(null);
  /** Several annotations picked with the lasso (all on one page). */
  selectedGroup = $state<{ page: number; ids: string[] } | null>(null);
  /** Editable text lines per page (loaded on demand by the Edit Text tool). */
  readonly textLines = new SvelteMap<number, { lines: TextLine[]; knownChars: Map<string, Set<string>> }>();
  /**
   * Images and drawings per page (loaded on demand by the Edit Text tool). Their ids are page
   * object indices shared with the text, so any content change on a page drops its list.
   */
  readonly pageObjects = new SvelteMap<number, PageObjectInfo[]>();
  /** The image or drawing picked in the Edit Text tool; its kind lets the worker spot a stale id. */
  selectedObject = $state<{ page: number; id: number; kind: PageObjectInfo['kind'] } | null>(null);
  /** Whether this document's text can be edited; the app sets it when a document opens. */
  canEditContent = $state(true);
  /** How many signatures the document carries; editing content invalidates them. */
  signatures = $state(0);
  /** The signed-document warning was accepted, so it isn't asked again for this document. */
  contentEditWarned = $state(false);
  /**
   * Set by the app: asks whether to edit a signed document anyway. Resolves true on confirm.
   * Defaults to refusing, so nothing edits a signed document unasked.
   */
  confirmSignedEdit: () => Promise<boolean> = async () => false;
  private signedQuestion: Promise<boolean> | null = null;

  /**
   * Whether content may be edited now: at once, unless the document is signed and the warning
   * hasn't been accepted. Edits that arrive while the question is open wait for the same
   * answer instead of each opening a dialog (the app shows one at a time, so the newest would
   * cancel the rest). Declining refuses them all and asks again on the next edit.
   */
  allowContentEdit(): Promise<boolean> {
    if (!this.signatures || this.contentEditWarned) return Promise.resolve(true);
    if (this.signedQuestion) return this.signedQuestion;
    const gen = this.docGen;
    const q: Promise<boolean> = this.confirmSignedEdit()
      .then((ok) => {
        // An answer for a document that has since been replaced counts for nothing.
        if (gen !== this.docGen) return false;
        if (ok) this.contentEditWarned = true;
        return ok;
      })
      .finally(() => {
        if (this.signedQuestion === q) this.signedQuestion = null;
      });
    return (this.signedQuestion = q);
  }
  /** Bumped by the viewer each time a page's re-render after an edit reaches the screen. */
  readonly painted = new SvelteMap<number, number>();
  /** Ask a page's edit layer to open a text box for editing (double-click in Select). */
  editText = $state<{ page: number; id: string } | null>(null);
  /** Per page: start dragging the selected annotation(s); registered by the edit layer. */
  readonly moveStarters = new Map<number, (e: PointerEvent) => void>();
  /**
   * Per page: act on the Edit Text tool's selected line; registered by the content layer while
   * the tool is active there. It owns the settling gate, the signed-document prompt and the
   * reselect after an edit, so the style panel and menus go through it rather than doc.edit.
   */
  readonly lineActions = new SvelteMap<number, LineActions>();
  /** Bumped when a new document opens (not when pages are reorganized). */
  docGen = $state(0);
  /** Ask the annotation popover to focus its note field when it next opens. */
  focusNote = $state(false);
  /**
   * Set by the app: applies an edit through the undo history. Never rejects (the app shows
   * the error); resolves true once the edit applied, false if it was refused.
   */
  edit: (label: string, op: EditOp | EditOp[], mergeKey?: string) => Promise<boolean> = async () => false;

  search = $state({
    query: '',
    caseSensitive: false,
    wholeWord: false,
    matches: [] as SearchMatch[],
    current: -1,
    running: false,
    pagesDone: 0,
  });

  /** Every annotation in the document, for the Comments panel (null until loaded). */
  allAnnots = $state.raw<AnnotInfo[] | null>(null);
  allAnnotsLoading = $state(false);

  private loadingData = new Map<number, Promise<PageData>>();
  private loadingAnnots = new Set<number>();
  private loadingLines = new Map<number, Promise<void>>();
  private loadingObjects = new Map<number, Promise<void>>();
  private searchReq = 0;
  private generation = 0;

  constructor(private engine: PdfEngine) {
    engine.onChange((pages, layout, content) => {
      if (layout) return this.relayout(layout);
      for (const p of pages) {
        if (content) this.refreshText(p);
        this.refreshAnnots(p);
      }
      // The page text changed under an open search (OCR, Edit Text, a watermark, or their
      // undo): its hits are stale, so search again for the same words.
      if (content && pages.length && this.search.query.trim()) this.researchSoon();
    });
  }

  /** The page's own text changed: drop its cached text (offsets into it are stale) and reload it. */
  private refreshText(page: number) {
    const had = this.pageData.has(page) || this.loadingData.has(page);
    this.pageData.delete(page);
    this.loadingData.delete(page);
    // Dropping the in-flight entry also makes a still-pending load discard its stale result.
    this.textLines.delete(page);
    this.loadingLines.delete(page);
    // Object ids shift with any content change, so the selection can't be carried over;
    // whoever made the change picks it again from the fresh list if it wants to.
    this.pageObjects.delete(page);
    this.loadingObjects.delete(page);
    if (this.selectedObject?.page === page) this.selectedObject = null;
    if (this.selectedLine?.page === page) this.selectedLine = null;
    const s = this.selection;
    if (s && page >= s.page && page <= lastPage(s)) this.selection = null;
    if (had) this.ensurePage(page);
  }

  reset(pages: PageSize[]) {
    this.docGen++;
    this.contentEditWarned = false;
    this.signedQuestion = null;
    this.clearPages(pages);
    this.cancelSearch();
    this.search.matches = [];
    this.search.current = -1;
    this.search.query = '';
  }

  /** Pages were added, removed, moved, rotated or cropped: everything cached by index is stale. */
  private relayout(pages: PageSize[]) {
    const hadAll = !!this.allAnnots;
    const query = this.search.query;
    this.clearPages(pages);
    if (hadAll) this.loadAllAnnots();
    if (query) this.runSearch(query);
  }

  private clearPages(pages: PageSize[]) {
    this.generation++;
    this.pages = pages;
    this.painted.clear();
    this.selectedGroup = null;
    this.pageData.clear();
    this.annots.clear();
    this.fields.clear();
    this.focusField = null;
    this.loadingData.clear();
    this.loadingAnnots.clear();
    this.textLines.clear();
    this.loadingLines.clear();
    this.pageObjects.clear();
    this.loadingObjects.clear();
    this.selectedObject = null;
    this.selection = null;
    this.selectedAnnot = null;
    this.selectedLine = null;
    this.allAnnots = null;
    this.allAnnotsLoading = false;
  }

  /** Load text, geometry and links for a page once. */
  ensurePage(page: number) {
    this.loadPage(page).catch((e) => !(e instanceof CancelledError) && console.error(e));
  }

  /** Text, geometry and links for a page (cached; concurrent calls share one request). */
  loadPage(page: number): Promise<PageData> {
    const have = this.pageData.get(page);
    if (have) return Promise.resolve(have);
    let p = this.loadingData.get(page);
    if (!p) {
      const gen = this.generation;
      p = this.engine.pageData(page).then((d) => {
        if (gen === this.generation) this.pageData.set(page, d);
        return d;
      });
      p.catch(() => this.loadingData.delete(page));
      this.loadingData.set(page, p);
      this.ensureAnnots(page);
    }
    return p;
  }

  /** Group a page's text objects into editable lines once (concurrent calls share one request). */
  ensureTextLines(page: number): Promise<void> {
    if (this.textLines.has(page)) return Promise.resolve();
    const pending = this.loadingLines.get(page);
    if (pending) return pending;
    const p: Promise<void> = this.engine.textRuns(page).then(
      ({ runs, knownChars }) => {
        // Only keep the result if nothing invalidated this page while it was loading.
        if (this.loadingLines.get(page) !== p) return;
        this.loadingLines.delete(page);
        this.textLines.set(page, { lines: groupRuns(runs), knownChars });
      },
      (e) => {
        if (this.loadingLines.get(page) === p) this.loadingLines.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
    this.loadingLines.set(page, p);
    return p;
  }

  /** List a page's images and drawings once (concurrent calls share one request). */
  ensurePageObjects(page: number): Promise<void> {
    if (this.pageObjects.has(page)) return Promise.resolve();
    const pending = this.loadingObjects.get(page);
    if (pending) return pending;
    const p: Promise<void> = this.engine.pageObjects(page).then(
      (list) => {
        // Only keep the result if nothing invalidated this page while it was loading.
        if (this.loadingObjects.get(page) !== p) return;
        this.loadingObjects.delete(page);
        this.pageObjects.set(page, list);
      },
      (e) => {
        if (this.loadingObjects.get(page) === p) this.loadingObjects.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
    this.loadingObjects.set(page, p);
    return p;
  }

  ensureAnnots(page: number) {
    if (this.annots.has(page) || this.loadingAnnots.has(page)) return;
    this.refreshAnnots(page);
  }

  private refreshAnnots(page: number) {
    this.loadingAnnots.add(page);
    const gen = this.generation;
    this.engine.fields(page).then(
      (list) => gen === this.generation && this.fields.set(page, list),
      (e) => !(e instanceof CancelledError) && console.error(e),
    );
    this.engine.annots(page).then(
      (list) => {
        if (gen !== this.generation) return;
        this.loadingAnnots.delete(page);
        this.annots.set(page, list);
        // Keep the Comments panel's full list in step.
        if (this.allAnnots) this.allAnnots = [...this.allAnnots.filter((a) => a.page !== page), ...list].sort(byPosition);
        if (this.selectedAnnot?.page === page && !list.some((a) => a.id === this.selectedAnnot!.id)) this.selectedAnnot = null;
        const g = this.selectedGroup;
        if (g?.page === page) {
          const ids = g.ids.filter((id) => list.some((a) => a.id === id));
          this.selectedGroup = ids.length ? { page, ids } : null;
        }
      },
      (e) => {
        this.loadingAnnots.delete(page);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  loadAllAnnots() {
    if (this.allAnnots || this.allAnnotsLoading || !this.pages.length) return;
    this.allAnnotsLoading = true;
    const gen = this.generation;
    this.engine.allAnnots().promise.then(
      (list) => {
        if (gen !== this.generation) return;
        this.allAnnots = list.sort(byPosition);
        this.allAnnotsLoading = false;
      },
      (e) => {
        this.allAnnotsLoading = false;
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  /** Move to the next (or previous) fillable field in page order, wrapping around. */
  async stepField(from: { page: number; id: number } | null, step: 1 | -1) {
    const count = this.pages.length;
    const gen = this.generation;
    const start = from?.page ?? 0;
    for (let i = 0; i <= count; i++) {
      const page = (((start + i * step) % count) + count) % count;
      const list = (this.fields.get(page) ?? (await this.engine.fields(page))).filter((f) => !f.readOnly);
      if (gen !== this.generation) return false;
      if (step < 0) list.reverse();
      // On the page we start from, only what comes after the current field.
      const next = i === 0 && from ? list[list.findIndex((f) => f.id === from.id) + 1] : list[0];
      if (!next) continue;
      this.focusField = { page, id: next.id };
      this.reveal(page, next.rect);
      return true;
    }
    return false;
  }

  findAnnot(page: number, id: string) {
    return this.annots.get(page)?.find((a) => a.id === id) ?? this.allAnnots?.find((a) => a.page === page && a.id === id);
  }

  /** The selected text; pages whose text isn't loaded yet are left out (see loadSelection). */
  selectedText(): string {
    return this.selectionParts()
      .map(({ data, start, end }) => textBetween(data, start, end))
      .join('\n');
  }

  /** Each page the selection covers, with its text and the selected range on it. */
  selectionParts(): { page: number; data: PageData; start: number; end: number }[] {
    const s = this.selection;
    if (!s) return [];
    const parts = [];
    for (let page = s.page; page <= lastPage(s); page++) {
      const data = this.pageData.get(page);
      const range = data && selectionOn(s, page, data.text.length);
      if (range) parts.push({ page, data: data!, start: range[0], end: range[1] });
    }
    return parts;
  }

  /**
   * Load the text of every page the selection covers. A drag over many pages, or a
   * Shift+click far away, passes pages that never came on screen. Resolves to false if
   * the selection changed meanwhile.
   */
  async loadSelection(): Promise<boolean> {
    const s = this.selection;
    if (!s) return false;
    const pages = [];
    for (let p = s.page; p <= lastPage(s); p++) pages.push(this.loadPage(p));
    await Promise.all(pages);
    return this.selection === s;
  }

  /** Text covered by a markup annotation's quads, if the page's text is loaded. */
  markedText(a: AnnotInfo): string | null {
    const d = this.pageData.get(a.page);
    if (!d) return null;
    if (a.quads.length) return textInRects(d, rectsFromQuads(a.quads));
    // Highlighter strokes: the text under the stroke itself, not its padded box.
    const s = a.spec;
    if (s?.multiply && s.ink) {
      const half = (s.width ?? 1) / 2;
      return textInRects(d, s.ink.map((p) => boundsOf(p, half)));
    }
    return a.subtype === 'highlight' ? textInRects(d, [a.rect]) : null;
  }

  // ---- search -----------------------------------------------------------------------

  runSearch(query: string, opts: Partial<FindOptions> = {}) {
    const caseSensitive = opts.caseSensitive ?? this.search.caseSensitive;
    const wholeWord = opts.wholeWord ?? this.search.wholeWord;
    this.cancelSearch();
    this.search.query = query;
    this.search.caseSensitive = caseSensitive;
    this.search.wholeWord = wholeWord;
    this.search.matches = [];
    this.search.current = -1;
    this.search.pagesDone = 0;
    if (!query.trim() || !this.pages.length) return;
    this.search.running = true;
    const { reqId, promise } = this.engine.search(query, { caseSensitive, wholeWord }, (matches, pagesDone) => {
      if (matches.length) {
        this.search.matches = [...this.search.matches, ...matches];
        if (this.search.current < 0) this.search.current = 0;
      }
      this.search.pagesDone = pagesDone;
    });
    this.searchReq = reqId;
    promise.then(
      () => reqId === this.searchReq && (this.search.running = false),
      () => reqId === this.searchReq && (this.search.running = false),
    );
  }

  private researchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Search again shortly, once for a burst of changes; the panel then picks the hit nearest the page. */
  private researchSoon() {
    clearTimeout(this.researchTimer);
    this.researchTimer = setTimeout(() => {
      if (this.search.query.trim()) this.runSearch(this.search.query);
    }, 150);
  }

  cancelSearch() {
    if (this.searchReq) this.engine.cancel([this.searchReq]);
    this.searchReq = 0;
    this.search.running = false;
  }
}

const byPosition = (a: AnnotInfo, b: AnnotInfo) => a.page - b.page || b.rect.top - a.rect.top || a.rect.left - b.rect.left;

/** Chars whose centres fall inside any of the rects, in reading order. */
export function textInRects(t: TextLayer, rects: { left: number; bottom: number; right: number; top: number }[]) {
  let out = '';
  for (let i = 0; i < t.text.length; i++) {
    const l = t.boxes[i * 4];
    const b = t.boxes[i * 4 + 1];
    const r = t.boxes[i * 4 + 2];
    const tp = t.boxes[i * 4 + 3];
    // Zero-size boxes are generated chars, such as the line break PDFium puts where a line
    // wraps: it still separates the last word of one line from the first of the next.
    if (r - l < 0.01) {
      if (out && !out.endsWith(' ') && /\s/.test(t.text[i])) out += ' ';
      continue;
    }
    const cx = (l + r) / 2;
    const cy = (b + tp) / 2;
    if (rects.some((q) => cx >= q.left && cx <= q.right && cy >= q.bottom && cy <= q.top)) out += t.text[i];
    else if (out && !out.endsWith(' ') && t.text[i] === ' ') out += ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}
