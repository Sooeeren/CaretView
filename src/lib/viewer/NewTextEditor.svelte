<script lang="ts">
  // Edit Text: double-click an empty spot to type new text there. Enter writes it into the
  // page itself (addPageText) as one undoable edit, in a standard font matching the nearest
  // text's look; afterwards it is a line like any other, so Edit Text changes it.
  import { onMount } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { pageToView, viewToPage, type PageGeometry, type Point } from '$lib/pdf/coords';
  import type { RGB } from '$lib/pdf/protocol';
  import type { StandardFont } from '$lib/edit/fontplan';
  import type { Saved } from './TextLineEditor.svelte';

  let {
    at,
    look,
    page,
    scale,
    geo,
    doc,
    onclose,
    onsaving,
  }: {
    /** Where the double-click landed, in PDF user space: the text is centred on it vertically. */
    at: Point;
    look: { font: StandardFont; size: number; color: RGB };
    page: number;
    scale: number;
    geo: PageGeometry;
    doc: DocState;
    onclose: () => void;
    onsaving?: (done: Promise<Saved>) => void;
  } = $props();

  let value = $state('');
  let input: HTMLInputElement;
  let finished = false;
  let closed = false;
  let busy = $state(false);

  const size = $derived(look.size * scale);
  const serif = $derived(look.font.startsWith('Times'));
  const mono = $derived(look.font.startsWith('Courier'));
  const family = $derived(serif ? "'Times New Roman', serif" : mono ? "'Courier New', monospace" : 'Arial, Helvetica, sans-serif');
  const bold = $derived(/Bold/.test(look.font));
  const italic = $derived(/Italic|Oblique/.test(look.font));
  const ascent = $derived(mono ? 0.77 : 0.84);
  // The baseline sits a little below the click, so the letters are centred on it as shown.
  const origin = $derived.by(() => {
    const v = pageToView(geo, at, scale);
    return { x: v.x, y: v.y + 0.35 * size };
  });
  const rgb = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

  onMount(() => {
    input.focus();
    return () => {
      finished = true;
      closed = true;
    };
  });

  function close() {
    if (closed) return;
    closed = true;
    onclose();
  }

  async function commit() {
    if (finished) return;
    finished = true;
    const text = value.replace(/\s+/g, ' ').trim();
    if (!text) return close();
    busy = true;
    let settle!: (s: Saved) => void;
    onsaving?.(new Promise<Saved>((res) => (settle = res)));
    const base = viewToPage(geo, origin, scale);
    const ok = await doc.edit('Add text', {
      type: 'addPageText',
      page,
      x: base.x,
      y: base.y,
      text,
      font: look.font,
      size: look.size,
      color: [...look.color] as RGB,
      id: crypto.randomUUID(),
    });
    settle({ ok, index: null });
    close();
  }

  function onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finished = true;
      close();
    }
  }
</script>

<div class="editor" style:left="{origin.x}px" style:top="{origin.y}px">
  <input
    bind:this={input}
    bind:value
    onkeydown={onKey}
    onblur={() => document.hasFocus() && void commit()}
    onpointerdown={(e) => e.stopPropagation()}
    ondblclick={(e) => e.stopPropagation()}
    oncontextmenu={(e) => e.stopPropagation()}
    readonly={busy}
    spellcheck="false"
    autocomplete="off"
    aria-label="New text"
    placeholder="Type new text"
    style:top="{-ascent * size}px"
    style:height="{size}px"
    style:width="{Math.max(8 * size, value.length * 0.6 * size + 8)}px"
    style:font-family={family}
    style:font-size="{size}px"
    style:font-weight={bold ? 'bold' : 'normal'}
    style:font-style={italic ? 'italic' : 'normal'}
    style:color={rgb(look.color)}
  />
  <div class="note" style:top="{(1 - ascent) * size + 3}px">Enter adds it to the page · Esc cancels</div>
</div>

<style>
  .editor {
    position: absolute;
    width: 0;
    height: 0;
  }
  input {
    position: absolute;
    left: 0;
    box-sizing: content-box;
    margin: 0;
    padding: 0;
    border: none;
    outline: 1px dashed var(--accent);
    background: transparent;
    line-height: 1;
  }
  input::placeholder {
    color: var(--muted);
    font-style: italic;
  }
  .note {
    position: absolute;
    left: 0;
    white-space: nowrap;
    font: 12px/1.3 system-ui, sans-serif;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg);
    box-shadow: var(--shadow);
    pointer-events: none;
  }
</style>
