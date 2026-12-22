<script lang="ts">
  // Full-screen page organizer: a grid of thumbnails. Drag to reorder; select several
  // with Ctrl/Shift; rotate, delete, duplicate, insert, extract, split and crop. Every
  // change is an undoable edit (the PDFium worker keeps deleted pages for undo).
  import { touchUi } from '$lib/platform';
  import { onMount, tick, untrack } from 'svelte';
  import { CancelledError, type PdfEngine } from '$lib/pdf/engine';
  import type { DocState } from '$lib/doc.svelte';
  import type { EditOp, PagePattern } from '$lib/pdf/protocol';
  import Icon from './Icon.svelte';

  let {
    engine,
    doc,
    current,
    onclose,
    oninsertpdf,
    onextract,
    onsplit,
  }: {
    engine: PdfEngine;
    doc: DocState;
    current: number;
    onclose: (goTo?: number) => void;
    oninsertpdf: (at: number) => void;
    onextract: (pages: number[]) => void;
    onsplit: () => void;
  } = $props();

  const pages = $derived(doc.pages);
  let size = $state(Number(localStorage.getItem('pdfreader.organizerSize') ?? 150));
  // Start with the page being read selected.
  let selected = $state(new Set<number>([untrack(() => current)]));
  let anchor = untrack(() => current);
  let pattern = $state<PagePattern>('blank');
  let grid: HTMLDivElement;

  const sel = $derived([...selected].filter((p) => p < pages.length).sort((a, b) => a - b));

  // ---- thumbnails ------------------------------------------------------------------------------

  let bitmaps = $state.raw(new Map<number, ImageBitmap>());
  const requests = new Map<number, number>();
  const visible = new Set<number>();
  let observer: IntersectionObserver | undefined;

  function request(p: number) {
    if (bitmaps.has(p) || requests.has(p) || !pages[p]) return;
    const dpr = devicePixelRatio;
    const k = (size * dpr) / Math.max(pages[p].width, pages[p].height);
    const { reqId, promise } = engine.render(p, Math.max(1, Math.round(pages[p].width * k)), Math.max(1, Math.round(pages[p].height * k)), 2e8 + p);
    requests.set(p, reqId);
    promise.then(
      (bmp) => {
        requests.delete(p);
        bitmaps = new Map(bitmaps).set(p, bmp);
      },
      (e) => {
        requests.delete(p);
        if (!(e instanceof CancelledError)) console.error(e);
      },
    );
  }

  function forget(list?: number[]) {
    engine.cancel([...requests.entries()].filter(([p]) => !list || list.includes(p)).map(([, id]) => id));
    for (const p of list ?? [...requests.keys()]) requests.delete(p);
    const next = new Map(bitmaps);
    for (const [p, b] of next)
      if (!list || list.includes(p)) {
        b.close();
        next.delete(p);
      }
    bitmaps = next;
    for (const p of visible) request(p);
  }

  function thumb(node: HTMLElement, p: number) {
    let page = p;
    node.dataset.page = String(page);
    observer?.observe(node);
    return {
      update(n: number) {
        page = n;
        node.dataset.page = String(page);
      },
      destroy() {
        observer?.unobserve(node);
        visible.delete(page);
      },
    };
  }

  function paint(node: HTMLCanvasElement, bmp: ImageBitmap | undefined) {
    const draw = (b: ImageBitmap | undefined) => {
      if (!b) return;
      node.width = b.width;
      node.height = b.height;
      node.getContext('2d')!.drawImage(b, 0, 0);
    };
    draw(bmp);
    return { update: draw };
  }

  // Pages moved, deleted or resized: start over. Annotation edits: redraw those pages.
  let lastPages = untrack(() => pages);
  $effect(() => {
    if (pages === lastPages) return;
    lastPages = pages;
    // forget() reads and replaces `bitmaps`; untracked, or the effect would re-run forever.
    untrack(() => forget());
  });
  $effect(() => {
    void size;
    localStorage.setItem('pdfreader.organizerSize', String(size));
    untrack(() => forget());
  });

  onMount(() => {
    observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const p = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) {
            visible.add(p);
            request(p);
          } else visible.delete(p);
        }
      },
      { root: grid, rootMargin: '300px' },
    );
    for (const el of grid.querySelectorAll<HTMLElement>('[data-page]')) observer.observe(el);
    const off = engine.onChange((changed, layout) => {
      if (!layout) forget(changed);
    });
    tick().then(() => grid.querySelector(`[data-page="${current}"]`)?.scrollIntoView({ block: 'center' }));
    return () => {
      off();
      observer?.disconnect();
      forget();
    };
  });

  // ---- selection ----------------------------------------------------------------------------------

  function click(e: MouseEvent, p: number) {
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor, p), Math.max(anchor, p)];
      selected = new Set([...(e.ctrlKey || e.metaKey ? selected : []), ...Array.from({ length: b - a + 1 }, (_, i) => a + i)]);
      return;
    }
    anchor = p;
    // There is no Ctrl key to hold on a phone, so there every tap adds or removes a page.
    if (e.ctrlKey || e.metaKey || touchUi) {
      const next = new Set(selected);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      selected = next;
    } else selected = new Set([p]);
  }

  // ---- edits ---------------------------------------------------------------------------------------

  // Page numbers in an operation are only valid for the document as it is now. While one
  // edit is still running, a second one (key repeat, double-click, a quick second drag)
  // would act on stale indices, so it is dropped.
  let busy = false;
  async function run(label: string, op: EditOp, select?: number[]) {
    if (busy) return;
    busy = true;
    try {
      await doc.edit(label, op);
      if (select) selected = new Set(select);
    } finally {
      busy = false;
    }
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function rotate(q: 1 | 3) {
    if (sel.length) run(q === 1 ? 'Rotate right' : 'Rotate left', { type: 'rotatePages', pages: sel, quarterTurns: q }, sel);
  }

  function remove() {
    if (!sel.length) return;
    const first = sel[0];
    run(`Delete ${plural(sel.length, 'page')}`, { type: 'deletePages', pages: sel }, [Math.min(first, pages.length - sel.length - 1)]);
  }

  function duplicate() {
    if (sel.length) run(`Duplicate ${plural(sel.length, 'page')}`, { type: 'duplicatePages', pages: sel }, sel.map((p, k) => p + k + 1));
  }

  function insertBlank() {
    const after = sel.length ? sel[sel.length - 1] : pages.length - 1;
    const ref = pages[Math.max(0, after)];
    run('Insert page', { type: 'insertBlankPages', at: after + 1, count: 1, width: ref.width, height: ref.height, pattern }, [after + 1]);
  }

  async function trim() {
    const list = sel.length ? sel : pages.map((_, i) => i);
    const boxes = await engine.contentBoxes(list);
    const keep = list.map((p, i) => ({ p, b: boxes[i] })).filter((x) => x.b);
    if (keep.length) run('Trim margins', { type: 'cropPages', pages: keep.map((x) => x.p), boxes: keep.map((x) => x.b) }, list);
  }

  function resetCrop() {
    const list = sel.length ? sel : pages.map((_, i) => i);
    run('Reset crop', { type: 'cropPages', pages: list, boxes: list.map(() => null) }, list);
  }

  // ---- drag to reorder ------------------------------------------------------------------------------

  let dragging = $state<number[] | null>(null);
  let dropAt = $state<number | null>(null); // insertion index: before this page

  function dragStart(e: DragEvent, p: number) {
    if (!selected.has(p)) selected = new Set([p]);
    dragging = sel;
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', 'pages');
  }

  function dragOver(e: DragEvent, p: number) {
    if (!dragging) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dropAt = e.clientX < r.left + r.width / 2 ? p : p + 1;
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    const moving = dragging;
    const at = dropAt;
    dragging = null;
    dropAt = null;
    if (!moving || at === null) return;
    const rest = pages.map((_, i) => i).filter((i) => !moving.includes(i));
    const insertAt = rest.filter((i) => i < at).length;
    const order = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];
    if (order.every((v, i) => v === i)) return;
    run(`Move ${plural(moving.length, 'page')}`, { type: 'reorderPages', order }, moving.map((_, k) => insertAt + k));
  }

  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), onclose());
    if (e.key === 'Delete') return (e.preventDefault(), e.stopPropagation(), e.repeat || remove());
    // Rotate what is selected here, not the page the viewer is on behind this panel.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === ']' || e.key === '[')) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) rotate(e.key === ']' ? 1 : 3);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      selected = new Set(pages.map((_, i) => i));
    }
  }
</script>

<svelte:window onkeydowncapture={onKey} />

<div class="organizer" role="dialog" aria-label="Organize pages">
  <div class="toolbar">
    <strong>Organize pages</strong>
    <span class="count">{sel.length ? `${plural(sel.length, 'page')} selected` : touchUi ? 'Tap to select, hold and drag to move' : 'Click to select, drag to move'}</span>
    <span class="sep"></span>
    <button title="Rotate left" disabled={!sel.length} onclick={() => rotate(3)}><Icon name="rotateLeft" size={16} /></button>
    <button title="Rotate right" disabled={!sel.length} onclick={() => rotate(1)}><Icon name="rotateRight" size={16} /></button>
    <button title="Duplicate" disabled={!sel.length} onclick={duplicate}><Icon name="copy" size={16} /></button>
    <button title="Delete (Del)" disabled={!sel.length} onclick={remove}><Icon name="trash" size={16} /></button>
    <span class="sep"></span>
    <button class="text" title="Insert a blank page after the selection" onclick={insertBlank}><Icon name="plus" size={14} /> Blank page</button>
    <select aria-label="Paper" bind:value={pattern}>
      <option value="blank">Plain</option>
      <option value="lines">Lined</option>
      <option value="grid">Squared</option>
      <option value="dots">Dotted</option>
    </select>
    <button class="text" title="Insert pages from another PDF after the selection" onclick={() => oninsertpdf(sel.length ? sel[sel.length - 1] + 1 : pages.length)}>
      <Icon name="open" size={14} /> From PDF…
    </button>
    <span class="sep"></span>
    <button class="text" disabled={!sel.length} title="Save the selected pages as a new PDF" onclick={() => onextract(sel)}>Extract…</button>
    <button class="text" title="Split into several PDFs" onclick={onsplit}>Split…</button>
    <button class="text" title="Crop away empty margins (selected pages, or all)" onclick={trim}><Icon name="crop" size={14} /> Trim margins</button>
    <button class="text" title="Undo cropping (selected pages, or all)" onclick={resetCrop}>Reset crop</button>
    <span class="grow"></span>
    <input type="range" min="90" max="280" step="10" bind:value={size} aria-label="Thumbnail size" title="Thumbnail size" />
    <button class="done" onclick={() => onclose(sel[0])}>Done</button>
  </div>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="grid" bind:this={grid} ondragover={(e) => dragging && e.preventDefault()} ondrop={drop} style:--size="{size}px">
    {#each pages as p, i (i)}
      {@const k = size / Math.max(p.width, p.height)}
      <div
        class="cell"
        class:selected={selected.has(i)}
        class:drop-before={dropAt === i}
        class:drop-after={dropAt === i + 1 && i === pages.length - 1}
        draggable="true"
        role="option"
        aria-selected={selected.has(i)}
        tabindex="-1"
        use:thumb={i}
        onclick={(e) => click(e, i)}
        ondblclick={() => onclose(i)}
        ondragstart={(e) => dragStart(e, i)}
        ondragover={(e) => dragOver(e, i)}
        ondragend={() => ((dragging = null), (dropAt = null))}
        onkeydown={() => {}}
      >
        <div class="sheet" style:width="{p.width * k}px" style:height="{p.height * k}px" class:faded={dragging?.includes(i)}>
          {#if bitmaps.get(i)}<canvas use:paint={bitmaps.get(i)}></canvas>{/if}
        </div>
        <span class="num">{i + 1}</span>
      </div>
    {/each}
  </div>
</div>

<style>
  .organizer {
    position: absolute;
    inset: 0;
    z-index: 8;
    display: flex;
    flex-direction: column;
    background: var(--canvas);
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
    flex-wrap: wrap;
    row-gap: 4px;
  }
  /* Buttons set a min-width, so without this they'd shrink under their labels. */
  .toolbar > * {
    flex-shrink: 0;
  }
  .toolbar strong {
    color: var(--fg-strong);
  }
  .count {
    color: var(--muted);
    font-size: 12px;
    min-width: 110px;
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--border);
  }
  .grow {
    flex: 1;
  }
  .toolbar button {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    min-width: 28px;
    justify-content: center;
    padding: 0 6px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg);
    font-size: 12px;
    cursor: default;
  }
  .toolbar button:hover:not(:disabled) {
    background: var(--chrome-2);
  }
  .toolbar button:disabled {
    opacity: 0.4;
  }
  .toolbar .done {
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
    padding: 0 14px;
  }
  .toolbar .done:hover {
    background: var(--accent) !important;
    filter: brightness(1.08);
  }
  select {
    font: inherit;
    font-size: 12px;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 2px 4px;
  }
  input[type='range'] {
    width: 100px;
    accent-color: var(--accent);
  }
  .grid {
    flex: 1;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(calc(var(--size) + 28px), 1fr));
    gap: 18px 8px;
    padding: 20px;
    align-content: start;
  }
  .cell {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: end;
    gap: 6px;
    padding: 8px 6px 6px;
    border-radius: 6px;
    min-height: calc(var(--size) + 40px);
    user-select: none;
  }
  .cell:hover {
    background: var(--chrome-2);
  }
  .cell.selected {
    background: var(--accent-soft);
  }
  .cell.selected .sheet {
    outline: 2.5px solid var(--accent);
  }
  .cell.drop-before::before,
  .cell.drop-after::after {
    content: '';
    position: absolute;
    top: 6px;
    bottom: 6px;
    width: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .cell.drop-before::before {
    left: -6px;
  }
  .cell.drop-after::after {
    right: -6px;
  }
  .sheet {
    background: #fff;
    box-shadow: var(--page-shadow);
  }
  .sheet.faded {
    opacity: 0.35;
  }
  .sheet canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .num {
    font-size: 12px;
    color: var(--muted);
  }
  .cell.selected .num {
    color: var(--accent);
    font-weight: 600;
  }
</style>
