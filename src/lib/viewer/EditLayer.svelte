<script lang="ts" module>
  import type { Picture } from '$lib/edit/images';
  import type { PdfRect } from '$lib/pdf/protocol';

  /** What the edit layer needs from the app (file pickers, dialogs, the clipboard). */
  export interface EditActions {
    author(): string;
    /** Ask for an image file. */
    pickImage(): Promise<Picture | null>;
    /** The signature to place: the chosen one from the library, or a new one. */
    signature(): Promise<Picture | null>;
    /** The picture for the chosen stamp (or a date stamp). */
    stamp(kind: 'stamp' | 'datestamp'): Promise<Picture | null>;
    /** Copy a region of a page to the clipboard as a picture. */
    snapshot(page: number, rect: PdfRect): void;
    /** Duplicate the selection next to it (copy and paste, pictures included). */
    duplicate(): void;
    flash(message: string): void;
  }

  // Once a pen has been used, touch input scrolls instead of drawing (palm rejection).
  let penSeen = $state(false);
</script>

<script lang="ts">
  // Drawing and editing on one page, above the text layer (PageOverlay):
  // - Pen and highlighter strokes are drawn live on a canvas at pointer rate, then
  //   committed as /Ink annotations. The live drawing stays until PDFium's re-render
  //   of the page reaches the screen, so nothing flickers.
  // - Eraser (whole strokes or precise), lasso selection, text boxes, notes, pictures,
  //   signatures, stamps and shapes.
  // - In the Select tool: handles to move and resize the selected annotation(s). Text
  //   boxes and pictures get the same handles in their own tools, so one just placed can
  //   be moved and resized at once; pressing on an existing one picks it up instead of
  //   placing another.
  // Every change goes through doc.edit, so all of it can be undone.
  import { tick } from 'svelte';
  import { TWO_FINGERS } from '$lib/platform';
  import type { DocState } from '$lib/doc.svelte';
  import type { AnnotInfo, AnnotSpec, FontSpec, RGB } from '$lib/pdf/protocol';
  import { displaySize, pageRectToView, pageToView, viewRectToPage, viewToPage, type Point, type Rect } from '$lib/pdf/coords';
  import {
    arrowHead,
    cleanStroke,
    distanceTo,
    eraseStrokes,
    fixedSize,
    resizeFromCorner,
    isMovable,
    pointInPolygon,
    snapAngle,
    snapToTextLine,
    specBounds,
    transformSpec,
    translateSpec,
    unionRects,
    type Path,
  } from '$lib/edit/geometry';
  import { rectAround } from '$lib/edit/images';
  import { alignOffsets, distributeOffsets, type AlignMode, type Axis } from '$lib/edit/align';
  import { fitTextBox, measureText, FONT_CSS, TEXT_PAD } from '$lib/edit/textfit';
  import { clickCounter } from './clicks';
  import { tools, rgbCss, tint, INK_SWATCHES } from '$lib/tools.svelte';
  import Icon from '$lib/ui/Icon.svelte';

  let {
    doc,
    page,
    width,
    height,
    hand,
    actions,
  }: { doc: DocState; page: number; width: number; height: number; hand: boolean; actions: EditActions } = $props();

  let el: HTMLDivElement;
  const data = $derived(doc.pageData.get(page));
  const geo = $derived(data?.geometry);
  const scale = $derived(geo ? width / displaySize(geo).width : 1);
  const annots = $derived(doc.annots.get(page) ?? []);
  const tool = $derived(tools.active);

  const DRAW_TOOLS = new Set(['pen', 'highlighter', 'eraser', 'lasso']);
  const CLICK_TOOLS = new Set(['textbox', 'typewriter', 'callout', 'note', 'image', 'snapshot', 'signature', 'stamp', 'datestamp']);
  /** Tools that place a text box or picture, whose results can be moved in the same tool. */
  const PLACE_TOOLS = new Set(['textbox', 'callout', 'image', 'signature', 'stamp', 'datestamp']);
  const SHAPE_TOOLS = new Set(['rect', 'ellipse', 'cloud', 'line', 'arrow', 'polygon']);
  /** Whether this layer takes pointer input (otherwise the text layer below does). */
  const active = $derived(!hand && (DRAW_TOOLS.has(tool) || CLICK_TOOLS.has(tool) || SHAPE_TOOLS.has(tool)));

  const toPage = (v: Point) => viewToPage(geo!, v, scale);
  const toView = (p: Point) => pageToView(geo!, p, scale);
  const rectToView = (r: PdfRect) => pageRectToView(geo!, r, scale);
  const pathToView = (p: Path) => {
    const out: Point[] = [];
    for (let i = 0; i < p.length; i += 2) out.push(toView({ x: p[i], y: p[i + 1] }));
    return out;
  };
  const svgPoints = (p: Path) => pathToView(p).map((v) => `${v.x},${v.y}`).join(' ');

  function local(e: PointerEvent | MouseEvent) {
    const b = el.getBoundingClientRect();
    return { x: Math.max(0, Math.min(width, e.clientX - b.left)), y: Math.max(0, Math.min(height, e.clientY - b.top)) };
  }

  const newId = () => crypto.randomUUID();
  const base = (subtype: AnnotSpec['subtype'], color: RGB): AnnotSpec => ({
    id: newId(),
    page,
    subtype,
    color,
    opacity: 1,
    contents: '',
    author: actions.author(),
  });

  /** Commit edits and select what was made, when asked. */
  async function commit(label: string, ops: Parameters<DocState['edit']>[1], select?: string) {
    const gen = doc.painted.get(page) ?? 0;
    pendingSince = gen;
    const ok = await doc.edit(label, ops);
    if (ok && select) doc.selectedAnnot = { page, id: select };
    return ok;
  }

  // ---- live ink canvas ------------------------------------------------------------------------

  let canvas: HTMLCanvasElement | undefined = $state();
  /** Device pixels per view pixel, capped so huge zooms don't allocate huge canvases. */
  const ratio = $derived(Math.min(devicePixelRatio, 4096 / Math.max(width, height, 1)));
  /** Strokes committed but not yet visible in the page bitmap. */
  let pending: { path: Path; color: RGB; width: number; opacity: number }[] = [];
  let pendingSince = -1;
  let pendingDraw = $state(false);
  const needsCanvas = $derived(DRAW_TOOLS.has(tool) || pendingDraw);

  $effect(() => {
    // Once the page has been re-rendered with the new annotations, drop the stand-ins.
    const painted = doc.painted.get(page) ?? 0;
    if (pendingSince >= 0 && painted > pendingSince) {
      pending = [];
      pendingSince = -1;
      pendingDraw = false;
      redraw();
    }
  });

  $effect(() => {
    void width;
    void height;
    void ratio;
    if (!canvas) return;
    // Assigning width/height reallocates the bitmap even when unchanged.
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    redraw();
  });

  function ctx() {
    const g = canvas?.getContext('2d');
    if (!g) return null;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    return g;
  }

  function strokePath(g: CanvasRenderingContext2D, pts: Point[], color: RGB, w: number, alpha: number, multiply = false) {
    if (!pts.length) return;
    g.globalAlpha = alpha;
    g.globalCompositeOperation = multiply ? 'multiply' : 'source-over';
    g.strokeStyle = rgbCss(color);
    g.lineWidth = Math.max(0.5, w * scale);
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) g.lineTo(pts[0].x + 0.01, pts[0].y);
    // Quadratic curves through midpoints: smooth even with sparse samples.
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    if (pts.length > 1) g.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    g.stroke();
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  function redraw() {
    const g = ctx();
    if (!g || !geo) return;
    g.clearRect(0, 0, width, height);
    for (const p of pending) strokePath(g, pathToView(p.path), p.color, p.width, p.opacity, p.opacity < 1);
    if (stroke) strokePath(g, stroke.view, stroke.color, stroke.width, stroke.opacity, stroke.opacity < 1);
    if (erase?.mode === 'precise') {
      g.globalAlpha = 0.5;
      g.strokeStyle = '#fff';
      g.lineWidth = erase.radius * 2 * scale;
      g.beginPath();
      erase.view.forEach((v, i) => (i ? g.lineTo(v.x, v.y) : g.moveTo(v.x, v.y)));
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  // ---- pen and highlighter ---------------------------------------------------------------------

  let stroke = $state<{ raw: Path; view: Point[]; color: RGB; width: number; opacity: number; highlighter: boolean; start: number } | null>(null);
  /** Strokes drawn in quick succession join one annotation, like handwriting a word. */
  let lastInk: { id: string; spec: AnnotSpec; time: number; seen: boolean } | null = null;

  // Forget the drawing to join once it's gone from the page (undone or erased).
  $effect(() => {
    const ids = annots.map((a) => a.id);
    if (!lastInk) return;
    if (ids.includes(lastInk.id)) lastInk.seen = true;
    else if (lastInk.seen) lastInk = null;
  });
  const JOIN_MS = 1500;
  const JOIN_PT = 60;

  function startStroke(e: PointerEvent, v: Point) {
    const highlighter = tool === 'highlighter';
    stroke = {
      raw: [],
      view: [],
      color: tools.color(),
      width: tools.opt('width'),
      opacity: highlighter ? tools.opt('opacity') : 1,
      highlighter,
      start: performance.now(),
    };
    addSample(v);
  }

  function addSample(v: Point) {
    if (!stroke) return;
    const p = toPage(v);
    stroke.raw.push(p.x, p.y);
    stroke.view.push(v);
  }

  function endStroke() {
    const s = stroke;
    stroke = null;
    if (!s || !s.raw.length || !data) return redraw();
    let path = cleanStroke(s.raw, Math.max(0.2, 0.6 / scale));
    let w = s.width;
    if (s.highlighter) {
      const snapped = snapToTextLine(data, s.raw);
      if (snapped) {
        path = snapped.path;
        w = snapped.width;
      }
    }
    pending = [...pending, { path, color: s.color, width: w, opacity: s.opacity }];
    pendingDraw = true;
    redraw();

    const now = performance.now();
    const b = specBounds({ ...base('ink', s.color), ink: [path] });
    const prev = lastInk;
    const near =
      prev &&
      s.start - prev.time < JOIN_MS &&
      prev.spec.color.join() === s.color.join() &&
      prev.spec.width === w &&
      !!prev.spec.multiply === s.highlighter &&
      (() => {
        const pb = specBounds(prev.spec);
        return b.left < pb.right + JOIN_PT && b.right > pb.left - JOIN_PT && b.bottom < pb.top + JOIN_PT && b.top > pb.bottom - JOIN_PT;
      })();
    if (near && prev) {
      const spec = { ...prev.spec, ink: [...(prev.spec.ink ?? []), path] };
      lastInk = { ...prev, spec, time: now };
      commit('Draw', { type: 'setAnnot', page, id: prev.id, annot: spec });
    } else {
      const spec: AnnotSpec = { ...base('ink', s.color), ink: [path], width: w, opacity: s.opacity, multiply: s.highlighter || undefined };
      lastInk = { id: spec.id, spec, time: now, seen: false };
      commit(s.highlighter ? 'Highlighter' : 'Draw', { type: 'addAnnot', annot: spec });
    }
  }

  // ---- eraser ---------------------------------------------------------------------------------------

  let erase = $state<{ mode: 'stroke' | 'precise'; radius: number; path: Path; view: Point[]; hits: Set<string> } | null>(null);
  let eraserAt = $state<Point | null>(null);
  const inks = $derived(annots.filter((a) => a.spec?.subtype === 'ink' && a.editable));

  function eraseAt(v: Point) {
    if (!erase) return;
    const p = toPage(v);
    // Fill in points along fast swipes, so the eraser can't skip over a thin stroke.
    const n = erase.path.length;
    const steps = n ? Math.ceil(Math.hypot(p.x - erase.path[n - 2], p.y - erase.path[n - 1]) / (erase.radius / 2)) : 1;
    for (let k = 1; k <= steps; k++) {
      const x = n ? erase.path[n - 2] + ((p.x - erase.path[n - 2]) * k) / steps : p.x;
      const y = n ? erase.path[n - 1] + ((p.y - erase.path[n - 1]) * k) / steps : p.y;
      if (k < steps) erase.path.push(x, y);
      if (erase.mode === 'stroke')
        for (const a of inks) if (!erase.hits.has(a.id) && distanceTo(a.spec!, x, y) <= erase.radius) erase.hits = new Set([...erase.hits, a.id]);
    }
    erase.path.push(p.x, p.y);
    erase.view.push(v);
    redraw();
  }

  function endErase() {
    const er = erase;
    erase = null;
    redraw();
    if (!er) return;
    if (er.mode === 'stroke') {
      if (er.hits.size) commit('Erase', [...er.hits].map((id) => ({ type: 'removeAnnot' as const, page, id })));
      return;
    }
    const ops: Parameters<DocState['edit']>[1] = [];
    for (const a of inks) {
      const s = a.spec!;
      const left = eraseStrokes(s.ink!, er.path, er.radius + (s.width ?? 1) / 2);
      if (!left) continue;
      ops.push(left.length ? { type: 'setAnnot', page, id: a.id, annot: { ...s, ink: left } } : { type: 'removeAnnot', page, id: a.id });
    }
    if (ops.length) commit('Erase', ops);
  }

  // ---- lasso --------------------------------------------------------------------------------------------

  let lasso = $state<Path | null>(null);

  function endLasso() {
    const poly = lasso;
    lasso = null;
    if (!poly || poly.length < 6) return;
    const ids = annots
      .filter((a) => a.spec && isMovable(a.spec))
      .filter((a) => {
        const b = specBounds(a.spec!);
        return pointInPolygon((b.left + b.right) / 2, (b.bottom + b.top) / 2, poly);
      })
      .map((a) => a.id);
    doc.selectedAnnot = null;
    doc.selectedGroup = ids.length ? { page, ids } : null;
    if (!ids.length) actions.flash('Nothing to select there');
    else tools.select('select');
  }

  // ---- shapes ---------------------------------------------------------------------------------------------

  let shape = $state<{ x0: number; y0: number; x1: number; y1: number; shift: boolean } | null>(null);
  let poly = $state<{ points: Path; hover: Point | null } | null>(null);

  function shapeSpec(s: NonNullable<typeof shape>): AnnotSpec | null {
    const a = toPage({ x: s.x0, y: s.y0 });
    let b = toPage({ x: s.x1, y: s.y1 });
    const color = tools.color();
    const w = tools.opt('width');
    const common = { width: w, dash: tools.opt('dash') || undefined };
    if (tool === 'line' || tool === 'arrow') {
      if (s.shift) {
        const [x, y] = snapAngle(a.x, a.y, b.x, b.y);
        b = { x, y };
      }
      if (Math.hypot(b.x - a.x, b.y - a.y) < 3) return null;
      return { ...base('line', color), ...common, line: [a.x, a.y, b.x, b.y], arrows: [false, tool === 'arrow'] };
    }
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    if (s.shift) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * m;
      dy = Math.sign(dy || 1) * m;
    }
    const rect = { left: Math.min(a.x, a.x + dx), bottom: Math.min(a.y, a.y + dy), right: Math.max(a.x, a.x + dx), top: Math.max(a.y, a.y + dy) };
    if (rect.right - rect.left < 3 || rect.top - rect.bottom < 3) return null;
    const fill = tools.opt('fill') ? tint(color) : undefined;
    return { ...base(tool === 'ellipse' ? 'circle' : 'square', color), ...common, rect, fill, cloud: tool === 'cloud' || undefined };
  }

  function finishPolygon(close: boolean) {
    const p = poly;
    poly = null;
    if (!p || p.points.length < (close ? 6 : 4)) return;
    const color = tools.color();
    const spec: AnnotSpec = {
      ...base(close ? 'polygon' : 'polyline', color),
      vertices: p.points,
      width: tools.opt('width'),
      dash: tools.opt('dash') || undefined,
      fill: close && tools.opt('fill') ? tint(color) : undefined,
    };
    commit(close ? 'Polygon' : 'Polyline', { type: 'addAnnot', annot: spec }, spec.id);
  }

  // ---- text boxes -------------------------------------------------------------------------------------------

  interface TextEditor {
    /** Editing an existing text box, or making a new one. */
    id?: string;
    original?: AnnotSpec;
    x: number; // view px, top-left
    y: number;
    /** Fixed width in view px, or null to grow with the text (typewriter). */
    w: number | null;
    /** The box's current height in view px, so editing doesn't shrink it. */
    h?: number;
    text: string;
    font: FontSpec;
    color: RGB;
    boxed: boolean;
    align: 0 | 1 | 2;
    /** Callout: the point (page space) the arrow points at. */
    tip?: Point;
  }
  let editor = $state<TextEditor | null>(null);
  let textarea: HTMLTextAreaElement | undefined = $state();

  async function openEditor(ed: TextEditor) {
    editor = ed;
    await tick();
    textarea?.focus();
    if (ed.id) textarea?.select();
  }

  function closeEditor(save: boolean) {
    const ed = editor;
    editor = null;
    if (!ed || !save || !textarea || !geo) return;
    const text = ed.text.replace(/\s+$/, '');
    if (!text) {
      if (ed.id) commit('Delete text', { type: 'removeAnnot', page, id: ed.id });
      return;
    }
    const r = textarea.getBoundingClientRect();
    const host = el.getBoundingClientRect();
    const rect = viewRectToPage(geo, { x: r.left - host.left, y: r.top - host.top, width: r.width, height: r.height }, scale);
    const spec: AnnotSpec = {
      ...(ed.original ?? base('freetext', ed.color)),
      subtype: 'freetext',
      contents: text,
      rect,
      font: ed.font,
      color: ed.color,
      align: ed.align,
      width: ed.boxed ? 1 : 0,
      fill: ed.boxed ? [255, 255, 255] : null,
    };
    if (ed.id && ed.original) {
      if (ed.original.contents === text && JSON.stringify(ed.original.rect) === JSON.stringify(rect)) return;
      keepIfRefused(ed, commit('Edit text', { type: 'setAnnot', page, id: ed.id, annot: spec }));
      return;
    }
    const ops: Parameters<DocState['edit']>[1] = [{ type: 'addAnnot', annot: spec }];
    if (ed.tip) {
      // Arrow from the nearest point on the box edge to the tip.
      const x = Math.max(rect.left, Math.min(rect.right, ed.tip.x));
      const y = Math.max(rect.bottom, Math.min(rect.top, ed.tip.y));
      const line: AnnotSpec = { ...base('line', ed.color), line: [x, y, ed.tip.x, ed.tip.y], arrows: [false, true], width: 1 };
      ops.push({ type: 'addAnnot', annot: line });
    }
    // Select the new box, so its handles show and it can be moved or resized right away.
    keepIfRefused(ed, commit(ed.tip ? 'Callout' : 'Text box', ops, spec.id));
  }

  /** The worker refuses text it can't draw (the toast says why); give the box back so nothing typed is lost or looks saved. */
  async function keepIfRefused(ed: TextEditor, done: Promise<boolean>) {
    if (!(await done) && !editor) await openEditor(ed);
  }

  function editorKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor(!!editor?.text.trim() && !editor?.id ? true : false);
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      textarea?.blur();
    }
  }

  function newText(v: Point, tip?: Point) {
    const boxed = tools.opt('boxed');
    const typewriter = tool === 'typewriter';
    const font = tools.opt('font');
    openEditor({
      x: v.x,
      y: v.y - (font.size * scale) / 2,
      w: typewriter ? null : Math.min(200 * scale, width - v.x - 4),
      text: '',
      font,
      color: tools.color(),
      boxed: typewriter ? false : boxed,
      align: 0,
      tip,
    });
  }

  // Double-click on a text box in the Select tool edits it (requested by PageOverlay).
  $effect(() => {
    const req = doc.editText;
    if (!req || req.page !== page || !geo) return;
    doc.editText = null;
    const a = annots.find((x) => x.id === req.id);
    const s = a?.spec;
    if (!s || s.subtype !== 'freetext' || !s.rect) return;
    const r = rectToView(s.rect);
    doc.selectedAnnot = null;
    openEditor({
      id: s.id,
      original: s,
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      text: s.contents,
      font: s.font ?? { family: 'helvetica', size: 12 },
      color: s.color,
      boxed: !!s.fill,
      align: s.align ?? 0,
    });
  });

  // ---- click tools -------------------------------------------------------------------------------------------

  async function place(v: Point, area: Rect | null) {
    if (!geo) return;
    const p = toPage(v);
    const pageBox = geo.box;
    const fitPicture = (pic: Picture, defaultWidth: number) => {
      if (area && area.width > 8 && area.height > 8) {
        // Fit inside the dragged box, keeping the picture's shape.
        const r = viewRectToPage(geo, area, scale);
        const k = Math.min((r.right - r.left) / pic.width, (r.top - r.bottom) / pic.height);
        return rectAround((r.left + r.right) / 2, (r.bottom + r.top) / 2, pic, pic.width * k);
      }
      return rectAround(p.x, p.y, pic, defaultWidth, pageBox);
    };
    const stamp = async (label: string, pic: Picture | null, w: (pic: Picture) => number) => {
      if (!pic) return;
      const spec: AnnotSpec = { ...base('stamp', [0, 0, 0]), rect: fitPicture(pic, w(pic)), image: pic.image, contents: label };
      await commit(label, { type: 'addAnnot', annot: spec }, spec.id);
    };
    try {
      switch (tool) {
        case 'note': {
          const spec: AnnotSpec = { ...base('text', tools.color()), rect: { left: p.x, bottom: p.y - 20, right: p.x + 20, top: p.y } };
          await commit('Note', { type: 'addAnnot', annot: spec });
          doc.focusNote = true;
          doc.selectedAnnot = { page, id: spec.id };
          break;
        }
        case 'image':
          return stamp('Image', await actions.pickImage(), (pic) => Math.min(240, pic.width * 0.75));
        case 'signature':
          return stamp('Signature', await actions.signature(), () => 150);
        case 'stamp':
        case 'datestamp':
          return stamp(tool === 'stamp' ? 'Stamp' : 'Date stamp', await actions.stamp(tool), (pic) => Math.min(170, pic.width / 4));
      }
    } catch (e) {
      actions.flash(String((e as Error).message ?? e));
    }
  }

  // ---- select: move and resize ----------------------------------------------------------------------------------

  /** What's selected on this page and can be moved: one annotation or a lasso group. */
  const selection = $derived.by((): AnnotInfo[] => {
    if (hand || (tool !== 'select' && !PLACE_TOOLS.has(tool))) return [];
    const g = doc.selectedGroup;
    if (g?.page === page) return annots.filter((a) => g.ids.includes(a.id) && a.spec);
    const s = doc.selectedAnnot;
    if (s?.page !== page) return [];
    const a = annots.find((x) => x.id === s.id);
    return a?.spec && isMovable(a.spec) ? [a] : [];
  });
  const selBounds = $derived(selection.length ? unionRects(selection.map((a) => specBounds(a.spec!))) : null);
  const isLine = $derived(selection.length === 1 && selection[0].spec!.subtype === 'line');
  const resizable = $derived(selection.length > 0 && !(selection.length === 1 && fixedSize(selection[0].spec!)));

  type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w' | 'p1' | 'p2';
  /** A single text box also gets edge handles, to set its width or height alone. */
  const isTextBox = $derived(selection.length === 1 && selection[0].spec!.subtype === 'freetext');
  let move = $state<{ handle: Handle; start: Point; from: PdfRect; to: PdfRect; line?: [number, number, number, number]; shift: boolean; corner?: [number, number] } | null>(null);

  function startMove(e: PointerEvent, handle: Handle) {
    if (!selBounds || !geo) return;
    e.stopPropagation();
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const start = toPage(local(e));
    // Pick the grabbed corner now: during the drag the handle follows the pointer, so
    // asking again "which corner is nearest the handle" flips anchors halfway through.
    let corner: [number, number] | undefined;
    if (/^[ns][we]$/.test(handle)) {
      const f = selBounds;
      const corners: [number, number][] = [[f.left, f.top], [f.right, f.top], [f.left, f.bottom], [f.right, f.bottom]];
      const h = handlePos(handle);
      let best = Infinity;
      for (const c of corners) {
        const v = toView({ x: c[0], y: c[1] });
        const d = Math.hypot(v.x - h.x, v.y - h.y);
        if (d < best) (best = d), (corner = c);
      }
    }
    move = { handle, start, from: selBounds, to: selBounds, line: isLine ? [...selection[0].spec!.line!] : undefined, shift: e.shiftKey, corner };
  }

  // The text layer starts a move when you press on an annotation that's already selectable.
  $effect(() => {
    doc.moveStarters.set(page, (e: PointerEvent) => startMove(e, 'move'));
    return () => doc.moveStarters.delete(page);
  });

  function dragMove(e: PointerEvent) {
    if (!move) return;
    const p = toPage(local(e));
    const dx = p.x - move.start.x;
    const dy = p.y - move.start.y;
    const f = move.from;
    if (move.handle === 'move') {
      move.to = { left: f.left + dx, right: f.right + dx, bottom: f.bottom + dy, top: f.top + dy };
      return;
    }
    if (move.handle === 'p1' || move.handle === 'p2') {
      const l = [...selection[0].spec!.line!] as [number, number, number, number];
      const i = move.handle === 'p1' ? 0 : 2;
      let [x, y] = [l[i] + dx, l[i + 1] + dy];
      if (e.shiftKey) [x, y] = snapAngle(l[2 - i], l[3 - i], x, y);
      l[i] = x;
      l[i + 1] = y;
      move.line = l;
      return;
    }
    if (move.handle.length === 1) {
      // Edge handles: move one side as seen on screen.
      const r = rectToView(f);
      const from = toView(move.start);
      const v = local(e);
      const MIN = 16;
      let { x, y, width: w, height: h } = r;
      if (move.handle === 'e') w = Math.max(MIN, w + v.x - from.x);
      if (move.handle === 's') h = Math.max(MIN, h + v.y - from.y);
      if (move.handle === 'w') {
        const d = Math.min(v.x - from.x, w - MIN);
        x += d;
        w -= d;
      }
      if (move.handle === 'n') {
        const d = Math.min(v.y - from.y, h - MIN);
        y += d;
        h -= d;
      }
      move.to = viewRectToPage(geo!, { x, y, width: w, height: h }, scale);
      return;
    }
    // Corner handles: the opposite corner stays put (see startMove for the grabbed one).
    const keep = e.shiftKey !== selection.some((a) => a.spec!.subtype === 'stamp'); // pictures keep their shape unless Shift
    move.to = resizeFromCorner(f, move.corner!, dx, dy, keep);
  }

  function endMove() {
    const m = move;
    move = null;
    if (!m) return;
    if (m.line) {
      const s = selection[0].spec!;
      if (m.line.every((v, i) => Math.abs(v - s.line![i]) < 0.2)) return;
      commit('Move', { type: 'setAnnot', page, id: s.id, annot: { ...s, line: m.line } });
      return;
    }
    const moved = Math.abs(m.to.left - m.from.left) + Math.abs(m.to.top - m.from.top) + Math.abs(m.to.right - m.from.right) + Math.abs(m.to.bottom - m.from.bottom);
    if (moved < 0.3) return;
    const ops = selection.map((a) => {
      const s = a.spec!;
      const next = fixedSize(s) ? translateSpec(s, m.to.left - m.from.left, m.to.top - m.from.top) : transformSpec(s, m.from, m.to);
      const fitted = s.subtype === 'freetext' && m.handle !== 'move' ? fitTextBox(s, next, measureText) : next;
      return { type: 'setAnnot' as const, page, id: a.id, annot: fitted };
    });
    commit(m.handle === 'move' ? 'Move' : 'Resize', ops);
  }

  /** The specs as they'd be after the current drag, for the preview. */
  const preview = $derived.by(() => {
    const m = move;
    if (!m) return [];
    if (m.line) return [{ ...selection[0].spec!, line: m.line }];
    return selection.map((a) => (fixedSize(a.spec!) ? translateSpec(a.spec!, m.to.left - m.from.left, m.to.top - m.from.top) : transformSpec(a.spec!, m.from, m.to)));
  });

  const selView = $derived.by(() => {
    if (!selBounds || !geo) return null;
    const b = move && !move.line ? move.to : selBounds;
    const pad = 4 / scale;
    return rectToView({ left: b.left - pad, bottom: b.bottom - pad, right: b.right + pad, top: b.top + pad });
  });

  function handlePos(h: Handle): Point {
    const r = selView!;
    if (h === 'p1' || h === 'p2') {
      const l = move?.line ?? selection[0].spec!.line!;
      return toView(h === 'p1' ? { x: l[0], y: l[1] } : { x: l[2], y: l[3] });
    }
    const x = h.endsWith('w') ? r.x : h.endsWith('e') ? r.x + r.width : r.x + r.width / 2;
    const y = h.startsWith('n') ? r.y : h.startsWith('s') ? r.y + r.height : r.y + r.height / 2;
    return { x, y };
  }

  // Arrow keys nudge the selection (Shift: 10 points). Undo folds a run of nudges into one step.
  function onKey(e: KeyboardEvent) {
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    if (poly && poly.points.length >= 2 && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      if (e.key === 'Enter') finishPolygon(!e.shiftKey);
      else poly = null;
      return;
    }
    if (!selection.length || !geo || !e.key.startsWith('Arrow')) return;
    // Arrows belong to focused controls (sliders, tabs, buttons, menus).
    if (e.target instanceof HTMLElement && e.target.closest('button, a, summary, [role=slider], [role=tab], [role=tablist], [role=menu], [role=listbox], [role=radiogroup]')) return;
    e.preventDefault();
    const step = (e.shiftKey ? 10 : 1) / scale;
    const dv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] ?? [0, 0];
    // Screen direction to page direction (rotation-aware).
    const o = toPage({ x: 0, y: 0 });
    const d = toPage({ x: dv[0], y: dv[1] });
    const dx = d.x - o.x;
    const dy = d.y - o.y;
    // Key repeat fires faster than edits apply, so `selection` still holds the old specs.
    // Keep the specs from the start of the run and the total offset, and build every op
    // from those, so N presses move N steps.
    const key = selection.map((a) => a.id).join();
    if (!nudge || nudge.key !== key || nudge.inflight === 0)
      nudge = { key, base: selection.map((a) => a.spec!), dx: 0, dy: 0, inflight: 0 };
    const run = nudge;
    run.dx += dx;
    run.dy += dy;
    const ops = selection.map((a, i) => ({ type: 'setAnnot' as const, page, id: a.id, annot: translateSpec(run.base[i], run.dx, run.dy) }));
    run.inflight++;
    doc.edit('Move', ops, `nudge:${key}`).finally(() => run.inflight--);
  }
  let nudge: { key: string; base: AnnotSpec[]; dx: number; dy: number; inflight: number } | null = null;

  // Lasso group actions.
  function groupColor(rgb: RGB) {
    const g = selection.filter((a) => a.editable);
    if (g.length) doc.edit('Change colour', g.map((a) => ({ type: 'updateAnnot' as const, page, id: a.id, changes: { color: rgb } })));
  }
  function groupDuplicate() {
    actions.duplicate();
  }
  let alignOpen = $state(false);
  /**
   * Align or distribute the group as it looks on screen: offsets are worked out in view space
   * (y flipped to point up), so "left" is left on a rotated page too, then mapped to the page.
   */
  function groupArrange(kind: AlignMode | Axis) {
    const g = selection.filter((a) => a.editable && a.spec && isMovable(a.spec));
    if (g.length < 2) return;
    const rects = g.map((a) => {
      const v = rectToView(specBounds(a.spec!));
      return { left: v.x, right: v.x + v.width, bottom: -(v.y + v.height), top: -v.y };
    });
    const offsets = kind === 'horizontal' || kind === 'vertical' ? distributeOffsets(rects, kind) : alignOffsets(rects, kind);
    const o = toPage({ x: 0, y: 0 });
    const ops = g.flatMap((a, i) => {
      const [dx, dyUp] = offsets[i];
      if (Math.abs(dx) < 1e-3 && Math.abs(dyUp) < 1e-3) return [];
      const d = toPage({ x: dx, y: -dyUp });
      return [{ type: 'setAnnot' as const, page, id: a.id, annot: translateSpec(a.spec!, d.x - o.x, d.y - o.y) }];
    });
    if (ops.length) doc.edit(kind === 'horizontal' || kind === 'vertical' ? 'Distribute' : 'Align', ops);
  }
  function groupDelete() {
    const g = selection.filter((a) => a.editable);
    doc.selectedGroup = null;
    if (g.length) doc.edit('Delete', g.map((a) => ({ type: 'removeAnnot' as const, page, id: a.id })));
  }

  /** The topmost text box or picture under a view point, if any. */
  function placedAt(v: Point): AnnotInfo | undefined {
    const p = toPage(v);
    for (let i = annots.length - 1; i >= 0; i--) {
      const s = annots[i].spec;
      if (!s?.rect || !annots[i].editable || (s.subtype !== 'freetext' && s.subtype !== 'stamp')) continue;
      const r = s.rect;
      if (p.x >= r.left && p.x <= r.right && p.y >= r.bottom && p.y <= r.top) return annots[i];
    }
    return undefined;
  }

  // ---- pointer routing -----------------------------------------------------------------------------------------------

  let down = $state<{ v: Point; id: number; dragging: boolean } | null>(null);

  /** Give up whatever is being drawn or dragged; nothing was changed yet. */
  function cancelGesture() {
    down = null;
    stroke = null;
    erase = null;
    lasso = null;
    shape = null;
    move = null;
    redraw();
  }

  // Two fingers move and zoom the page in every tool, so the dot or line the first one
  // began has to go.
  $effect(() => {
    const cancel = () => (down || move) && cancelGesture();
    window.addEventListener(TWO_FINGERS, cancel);
    return () => window.removeEventListener(TWO_FINGERS, cancel);
  });

  function onDown(e: PointerEvent) {
    if (e.pointerType === 'touch' && !e.isPrimary) return;
    if (!active || e.button !== 0 || !geo) return;
    if (e.pointerType === 'pen') penSeen = true;
    if (penSeen && e.pointerType === 'touch' && DRAW_TOOLS.has(tool)) return; // palm or finger: let it scroll
    if (editor) return textarea?.blur(); // clicking away commits the text being typed
    const v = local(e);
    if (PLACE_TOOLS.has(tool)) {
      // Pressing on a text box or picture picks it up; pressing elsewhere while one is
      // selected only deselects it, so a click meant to let go doesn't place another.
      const hit = placedAt(v);
      if (hit) {
        doc.selectedGroup = null;
        doc.selectedAnnot = { page, id: hit.id };
        return startMove(e, 'move');
      }
      if (selection.length) {
        doc.selectedAnnot = null;
        doc.selectedGroup = null;
        return;
      }
    }
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    doc.selection = null;
    doc.selectedAnnot = null;
    doc.selectedGroup = null;
    down = { v, id: e.pointerId, dragging: false };
    if (tool === 'pen' || tool === 'highlighter') startStroke(e, v);
    else if (tool === 'eraser') {
      erase = { mode: tools.opt('eraser'), radius: tools.opt('width'), path: [], view: [], hits: new Set() };
      eraseAt(v);
    } else if (tool === 'lasso') {
      const p = toPage(v);
      lasso = [p.x, p.y];
    } else if (SHAPE_TOOLS.has(tool) && tool !== 'polygon') {
      shape = { x0: v.x, y0: v.y, x1: v.x, y1: v.y, shift: e.shiftKey };
    } else if (tool === 'snapshot' || tool === 'image' || tool === 'signature' || tool === 'callout') {
      shape = { x0: v.x, y0: v.y, x1: v.x, y1: v.y, shift: false };
    }
  }

  function onMove(e: PointerEvent) {
    if (!geo) return;
    const v = local(e);
    if (tool === 'eraser') eraserAt = v;
    if (move) return dragMove(e);
    if (poly) poly.hover = toPage(v);
    if (!down || e.pointerId !== down.id) return;
    if (Math.hypot(v.x - down.v.x, v.y - down.v.y) > 3) down.dragging = true;
    if (stroke) {
      // Coalesced events: every sample the pen reported, not just one per frame.
      const samples = e.getCoalescedEvents?.() ?? [e];
      for (const s of samples.length ? samples : [e]) addSample(local(s));
      const g = ctx();
      if (g && stroke.highlighter) {
        // Translucent strokes must be drawn whole, or overlapping pieces darken.
        redraw();
      } else if (g) {
        // Pen: draw only the newest part, for the lowest latency.
        const pts = stroke.view.slice(-samples.length - 2);
        strokePath(g, pts, stroke.color, stroke.width, 1);
      }
    } else if (erase) {
      for (const s of e.getCoalescedEvents?.() ?? [e]) eraseAt(local(s));
    } else if (lasso) {
      const p = toPage(v);
      lasso = [...lasso, p.x, p.y];
    } else if (shape) {
      shape.x1 = v.x;
      shape.y1 = v.y;
      shape.shift = e.shiftKey;
    }
  }

  const countClick = clickCounter();

  function onUp(e: PointerEvent) {
    if (move) return endMove();
    const d = down;
    down = null;
    if (!d || !geo) return;
    const v = local(e);
    if (stroke) return endStroke();
    if (erase) return endErase();
    if (lasso) return endLasso();
    if (tool === 'polygon') {
      const p = toPage(v);
      const clicks = countClick(e);
      if (!poly) poly = { points: [p.x, p.y], hover: p };
      else {
        const first = toView({ x: poly.points[0], y: poly.points[1] });
        if (poly.points.length >= 6 && Math.hypot(first.x - v.x, first.y - v.y) < 8) return finishPolygon(true);
        if (clicks >= 2) return finishPolygon(true);
        poly.points = [...poly.points, p.x, p.y];
      }
      return;
    }
    const s = shape;
    shape = null;
    if (s && SHAPE_TOOLS.has(tool)) {
      const spec = shapeSpec({ ...s, x1: v.x, y1: v.y, shift: e.shiftKey });
      if (spec) commit({ square: 'Rectangle', circle: 'Ellipse', line: 'Line' }[spec.subtype as 'square'] ?? 'Shape', { type: 'addAnnot', annot: spec }, spec.id).then(() => {
        doc.selectedAnnot = null;
      });
      return;
    }
    const area = s && d.dragging ? { x: Math.min(s.x0, v.x), y: Math.min(s.y0, v.y), width: Math.abs(v.x - s.x0), height: Math.abs(v.y - s.y0) } : null;
    if (tool === 'snapshot') {
      if (area && area.width > 6 && area.height > 6) actions.snapshot(page, viewRectToPage(geo, area, scale));
      else actions.flash('Drag over the part of the page to copy');
      return;
    }
    if (tool === 'textbox' || tool === 'typewriter') return newText(v);
    if (tool === 'callout') {
      // Press at the thing to point at, release where the text should go.
      const tip = d.dragging ? toPage(d.v) : toPage({ x: v.x - 40, y: v.y + 40 });
      return newText(d.dragging ? v : { x: v.x, y: v.y }, tip);
    }
    place(v, area);
  }

  const cursor = $derived.by(() => {
    if (tool === 'eraser') return 'none';
    if (tool === 'textbox' || tool === 'typewriter' || tool === 'callout') return 'text';
    if (active) return 'crosshair';
    return undefined;
  });

  /** Live preview of a shape being drawn. */
  const draft = $derived(shape && SHAPE_TOOLS.has(tool) && geo ? shapeSpec(shape) : null);
  const lassoView = $derived(lasso && geo ? svgPoints(lasso) : '');
</script>

<svelte:window onkeydown={onKey} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="edit"
  class:active
  class:editing={!!editor || !!move || (selection.length > 0 && !!doc.selectedGroup)}
  bind:this={el}
  style:cursor
  style:touch-action={penSeen ? 'pan-x pan-y' : 'none'}
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  ondblclick={() => {
    // Moving captures the pointer, so a double-click on a selected text box lands here
    // rather than on the box or the page overlay.
    const only = selection.length === 1 ? selection[0].spec : undefined;
    if (only?.subtype === 'freetext' && !editor) doc.editText = { page, id: only.id };
  }}
  onpointercancel={cancelGesture}
  onpointerleave={() => (eraserAt = null)}
>
  {#if needsCanvas}
    <canvas bind:this={canvas}></canvas>
  {/if}

  {#if geo}
    <svg class="shapes" width={width} height={height} aria-hidden="true">
      {#each [draft, ...preview].filter((x) => !!x) as s, i (i)}
        {@const c = rgbCss(s!.color)}
        {@const w = Math.max(1, (s!.width ?? 1) * scale)}
        {@const dash = s!.dash ? `${w * 3} ${w * 2}` : undefined}
        {#if s!.ink}
          {#each s!.ink as p, k (k)}
            <polyline points={svgPoints(p)} fill="none" stroke={c} stroke-width={w} stroke-linecap="round" stroke-linejoin="round" opacity={s!.multiply ? 0.5 : 0.85} />
          {/each}
        {:else if s!.line}
          {@const l = s!.line}
          <polyline points={svgPoints(l)} fill="none" stroke={c} stroke-width={w} stroke-dasharray={dash} />
          {#if s!.arrows?.[1]}<polyline points={svgPoints(arrowHead(l[0], l[1], l[2], l[3], 8 + w * 2 / scale))} fill="none" stroke={c} stroke-width={w} />{/if}
        {:else if s!.vertices}
          <polygon points={svgPoints(s!.vertices)} fill={s!.fill ? rgbCss(s!.fill) : 'none'} stroke={c} stroke-width={w} stroke-dasharray={dash} />
        {:else if s!.rect}
          {@const r = rectToView(s!.rect)}
          {#if s!.subtype === 'circle'}
            <ellipse cx={r.x + r.width / 2} cy={r.y + r.height / 2} rx={r.width / 2} ry={r.height / 2} fill={s!.fill ? rgbCss(s!.fill) : 'none'} stroke={c} stroke-width={w} stroke-dasharray={dash} />
          {:else if s!.subtype === 'square'}
            <rect x={r.x} y={r.y} width={r.width} height={r.height} fill={s!.fill ? rgbCss(s!.fill) : 'none'} stroke={c} stroke-width={w} stroke-dasharray={s!.cloud ? '2 4' : dash} />
          {:else}
            <rect x={r.x} y={r.y} width={r.width} height={r.height} fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1" stroke-dasharray="4 3" />
          {/if}
        {/if}
      {/each}

      {#if poly}
        {@const pts = poly.hover ? [...poly.points, poly.hover.x, poly.hover.y] : poly.points}
        <polyline points={svgPoints(pts)} fill={tools.opt('fill') ? rgbCss(tint(tools.color())) : 'none'} stroke={rgbCss(tools.color())} stroke-width={Math.max(1, tools.opt('width') * scale)} />
        {@const first = toView({ x: poly.points[0], y: poly.points[1] })}
        <circle cx={first.x} cy={first.y} r="5" fill="var(--bg)" stroke="var(--accent)" />
      {/if}

      {#if lasso}
        <polygon points={lassoView} fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="5 4" />
      {/if}

      {#if shape && !SHAPE_TOOLS.has(tool) && down?.dragging}
        {#if tool === 'callout'}
          <line x1={shape.x0} y1={shape.y0} x2={shape.x1} y2={shape.y1} stroke={rgbCss(tools.color())} stroke-width="1.5" />
        {:else}
          <rect
            x={Math.min(shape.x0, shape.x1)}
            y={Math.min(shape.y0, shape.y1)}
            width={Math.abs(shape.x1 - shape.x0)}
            height={Math.abs(shape.y1 - shape.y0)}
            fill="var(--accent-soft)"
            stroke="var(--accent)"
            stroke-dasharray="4 3"
          />
        {/if}
      {/if}

      {#if erase?.mode === 'stroke'}
        {#each inks.filter((a) => erase!.hits.has(a.id)) as a (a.id)}
          {#each a.spec!.ink! as p, k (k)}
            <polyline points={svgPoints(p)} fill="none" stroke="rgb(255 255 255 / 0.75)" stroke-width={((a.spec!.width ?? 1) + 2) * scale} stroke-linecap="round" />
          {/each}
        {/each}
      {/if}

      {#if tool === 'eraser' && eraserAt && active}
        <circle cx={eraserAt.x} cy={eraserAt.y} r={tools.opt('width') * scale} fill="rgb(255 255 255 / 0.4)" stroke="rgb(0 0 0 / 0.5)" stroke-width="1" />
      {/if}
    </svg>

    {#if selView && !editor}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="sel-box"
        class:line={isLine}
        style:left="{selView.x}px"
        style:top="{selView.y}px"
        style:width="{selView.width}px"
        style:height="{selView.height}px"
        onpointerdown={(e) => startMove(e, 'move')}
        title="Drag to move. Arrow keys nudge."
      ></div>
      {#if isLine}
        {#each ['p1', 'p2'] as h (h)}
          {@const p = handlePos(h as Handle)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="handle round" style:left="{p.x}px" style:top="{p.y}px" onpointerdown={(e) => startMove(e, h as Handle)}></div>
        {/each}
      {:else if resizable}
        {#each isTextBox ? ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] : ['nw', 'ne', 'sw', 'se'] as h (h)}
          {@const p = handlePos(h as Handle)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="handle {h}" style:left="{p.x}px" style:top="{p.y}px" onpointerdown={(e) => startMove(e, h as Handle)}></div>
        {/each}
      {/if}

      {#if doc.selectedGroup?.page === page && !move}
        <div
          class="group-tools"
          style:left="{Math.max(0, Math.min(selView.x, width - 250))}px"
          style:top="{selView.y > 46 ? selView.y - 42 : selView.y + selView.height + 8}px"
          role="toolbar"
          tabindex="-1"
          onpointerdown={(e) => e.stopPropagation()}
        >
          <span class="count">{selection.length} selected</span>
          {#each INK_SWATCHES as s (s.name)}
            <button class="swatch" title={s.name} aria-label={s.name} style:background={rgbCss(s.rgb)} onclick={() => groupColor(s.rgb)}></button>
          {/each}
          <span class="sep"></span>
          <button title="Align and distribute" class:on={alignOpen} onclick={() => (alignOpen = !alignOpen)}><Icon name="alignLeft" size={15} /></button>
          <button title="Duplicate (Ctrl+Shift+D)" onclick={groupDuplicate}><Icon name="copy" size={15} /></button>
          <button title="Delete (Del)" onclick={groupDelete}><Icon name="trash" size={15} /></button>
          {#if alignOpen}
            <div class="align-row">
              <button title="Align left edges" onclick={() => groupArrange('left')}><Icon name="alignLeft" size={15} /></button>
              <button title="Align centres" onclick={() => groupArrange('hcenter')}><Icon name="alignHCenter" size={15} /></button>
              <button title="Align right edges" onclick={() => groupArrange('right')}><Icon name="alignRight" size={15} /></button>
              <button title="Align tops" onclick={() => groupArrange('top')}><Icon name="alignTop" size={15} /></button>
              <button title="Align middles" onclick={() => groupArrange('vcenter')}><Icon name="alignVCenter" size={15} /></button>
              <button title="Align bottoms" onclick={() => groupArrange('bottom')}><Icon name="alignBottom" size={15} /></button>
              <button title="Space evenly across" disabled={selection.length < 3} onclick={() => groupArrange('horizontal')}><Icon name="distributeH" size={15} /></button>
              <button title="Space evenly down" disabled={selection.length < 3} onclick={() => groupArrange('vertical')}><Icon name="distributeV" size={15} /></button>
            </div>
          {/if}
        </div>
      {/if}
    {/if}

    {#if editor}
      <textarea
        bind:this={textarea}
        bind:value={editor.text}
        class="text-editor"
        class:boxed={editor.boxed}
        class:auto={editor.w === null}
        spellcheck="true"
        placeholder={editor.id ? '' : 'Type here'}
        style:left="{editor.x}px"
        style:top="{editor.y}px"
        style:width={editor.w === null ? undefined : `${editor.w}px`}
        style:font-family={FONT_CSS[editor.font.family]}
        style:font-size="{editor.font.size * scale}px"
        style:font-weight={editor.font.bold ? 700 : 400}
        style:font-style={editor.font.italic ? 'italic' : 'normal'}
        style:color={rgbCss(editor.color)}
        style:padding="{TEXT_PAD * scale}px"
        style:min-height={editor.h ? `${editor.h}px` : undefined}
        style:text-align={['left', 'center', 'right'][editor.align]}
        onblur={() => closeEditor(true)}
        onkeydown={editorKey}
        onpointerdown={(e) => e.stopPropagation()}
      ></textarea>
    {/if}
  {/if}
</div>

<style>
  .edit {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .edit.active {
    pointer-events: auto;
  }
  canvas,
  svg.shapes {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .sel-box {
    position: absolute;
    border: 1.5px dashed var(--accent);
    border-radius: 3px;
    background: transparent;
    cursor: move;
    pointer-events: auto;
    touch-action: none;
  }
  .sel-box.line {
    border-color: transparent;
    background: none;
  }
  .handle {
    position: absolute;
    width: 10px;
    height: 10px;
    margin: -5px 0 0 -5px;
    background: var(--bg);
    border: 1.5px solid var(--accent);
    border-radius: 2px;
    pointer-events: auto;
    touch-action: none;
  }
  /* Easier to catch with a finger than its 9 pixels. */
  :global(html.touch) .handle::after {
    content: '';
    position: absolute;
    inset: -15px;
  }
  .handle.round {
    border-radius: 50%;
    cursor: crosshair;
  }
  .handle.nw,
  .handle.se {
    cursor: nwse-resize;
  }
  .handle.ne,
  .handle.sw {
    cursor: nesw-resize;
  }
  .handle.n,
  .handle.s {
    cursor: ns-resize;
  }
  .handle.e,
  .handle.w {
    cursor: ew-resize;
  }
  .group-tools {
    position: absolute;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 4px 6px;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    pointer-events: auto;
    white-space: nowrap;
  }
  .group-tools {
    flex-wrap: wrap;
  }
  .group-tools .align-row {
    display: flex;
    gap: 3px;
    width: 100%;
    padding-top: 4px;
    margin-top: 2px;
    border-top: 1px solid var(--border);
  }
  .group-tools button.on {
    background: var(--active);
  }
  .group-tools button:disabled {
    opacity: 0.4;
  }
  .group-tools .count {
    font-size: 12px;
    color: var(--muted);
    padding: 0 4px;
  }
  .group-tools button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 26px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--fg);
  }
  .group-tools button:hover {
    background: var(--chrome-2);
  }
  .group-tools .swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  .group-tools .swatch:hover {
    transform: scale(1.15);
  }
  .group-tools .sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--border);
  }
  .text-editor {
    position: absolute;
    z-index: 4;
    min-width: 40px;
    min-height: 1.4em;
    margin: 0;
    border: 1px dashed var(--accent);
    border-radius: 2px;
    background: transparent;
    line-height: 1.2;
    resize: none;
    overflow: hidden;
    field-sizing: content;
    pointer-events: auto;
    white-space: pre-wrap;
  }
  .text-editor.boxed {
    border: 1px solid #333;
    background: #fff;
  }
  .text-editor.auto {
    white-space: pre;
  }
</style>
