// Shared state for the open document: page text, links and annotations (loaded on
// demand), the text selection, the selected annotation and search results.

import { SvelteMap } from 'svelte/reactivity';
import { CancelledError, type PdfEngine } from './pdf/engine';
import type { AnnotInfo, EditOp, PageData, PageSize, SearchMatch } from './pdf/protocol';
import { rectsFromQuads, textBetween, type TextLayer } from './pdf/text';

export interface Selection {
  page: number;
  /** Caret positions; start <= end. */
  start: number;
  end: number;
}

export class DocState {
  pages = $state.raw<PageSize[]>([]);
  readonly pageData = new SvelteMap<number, PageData>();
  readonly annots = new SvelteMap<number, AnnotInfo[]>();
  selection = $state<Selection | null>(null);
  selectedAnnot = $state<{ page: number; id: string } | null>(null);
  /** Ask the annotation popover to focus its note field when it next opens. */
  focusNote = $state(false);
  /** Set by the app: applies an edit through the undo history. */
  edit: (label: string, op: EditOp, mergeKey?: string) => Promise<void> = async () => {};

  search = $state({
    query: '',
    caseSensitive: false,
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
  private searchReq = 0;
  private generation = 0;

  constructor(private engine: PdfEngine) {
    engine.onChange((pages) => {
      for (const p of pages) this.refreshAnnots(p);
    });
  }

  reset(pages: PageSize[]) {
    this.generation++;
    this.pages = pages;
    this.pageData.clear();
    this.annots.clear();
    this.loadingData.clear();
    this.loadingAnnots.clear();
    this.selection = null;
    this.selectedAnnot = null;
    this.allAnnots = null;
    this.cancelSearch();
    this.search.matches = [];
    this.search.current = -1;
    this.search.query = '';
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

  ensureAnnots(page: number) {
    if (this.annots.has(page) || this.loadingAnnots.has(page)) return;
    this.refreshAnnots(page);
  }

  private refreshAnnots(page: number) {
    this.loadingAnnots.add(page);
    const gen = this.generation;
    this.engine.annots(page).then(
      (list) => {
        if (gen !== this.generation) return;
        this.loadingAnnots.delete(page);
        this.annots.set(page, list);
        // Keep the Comments panel's full list in step.
        if (this.allAnnots) this.allAnnots = [...this.allAnnots.filter((a) => a.page !== page), ...list].sort(byPosition);
        if (this.selectedAnnot?.page === page && !list.some((a) => a.id === this.selectedAnnot!.id)) this.selectedAnnot = null;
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

  findAnnot(page: number, id: string) {
    return this.annots.get(page)?.find((a) => a.id === id) ?? this.allAnnots?.find((a) => a.page === page && a.id === id);
  }

  selectedText(): string {
    const s = this.selection;
    const d = s && this.pageData.get(s.page);
    return s && d ? textBetween(d, s.start, s.end) : '';
  }

  /** Text covered by a markup annotation's quads, if the page's text is loaded. */
  markedText(a: AnnotInfo): string | null {
    const d = this.pageData.get(a.page);
    if (!d) return null;
    return textInRects(d, a.quads.length ? rectsFromQuads(a.quads) : [a.rect]);
  }

  // ---- search -----------------------------------------------------------------------

  runSearch(query: string, caseSensitive = this.search.caseSensitive) {
    this.cancelSearch();
    this.search.query = query;
    this.search.caseSensitive = caseSensitive;
    this.search.matches = [];
    this.search.current = -1;
    this.search.pagesDone = 0;
    if (!query.trim() || !this.pages.length) return;
    this.search.running = true;
    const { reqId, promise } = this.engine.search(query, caseSensitive, (matches, pagesDone) => {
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
    if (r - l < 0.01) continue;
    const cx = (l + r) / 2;
    const cy = (b + tp) / 2;
    if (rects.some((q) => cx >= q.left && cx <= q.right && cy >= q.bottom && cy <= q.top)) out += t.text[i];
    else if (out && !out.endsWith(' ') && t.text[i] === ' ') out += ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}
