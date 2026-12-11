<script lang="ts">
  // The Link tool on one page. Drag a box to add a link; click an existing one to change
  // where it goes or remove it. Either way one small form asks for a web address or a page.
  // Links are /Link annotations (src/lib/pdf/linkannots.ts), changed by one setLink edit,
  // so add, edit and remove are each a single undo step.
  import { tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import type { LinkInfo, PdfRect } from '$lib/pdf/protocol';
  import { displaySize, pageRectToView, viewRectToPage, type Rect } from '$lib/pdf/coords';
  import { describeTarget, linkInput, parseLinkTarget } from '$lib/edit/linktarget';
  import { tools } from '$lib/tools.svelte';
  import Icon from '$lib/ui/Icon.svelte';

  let { doc, page, width, height, hand }: { doc: DocState; page: number; width: number; height: number; hand: boolean } = $props();

  let el: HTMLDivElement;
  const data = $derived(doc.pageData.get(page));
  const geo = $derived(data?.geometry);
  const scale = $derived(geo ? width / displaySize(geo).width : 1);
  const active = $derived(!hand && tools.active === 'link');
  /** Link annotations (with an id) can be edited; plain-text addresses are only shown. */
  const links = $derived(data?.links ?? []);

  const toView = (r: PdfRect) => pageRectToView(geo!, r, scale);

  /** The box being dragged, in view pixels. */
  let drag = $state<{ x0: number; y0: number; rect: Rect } | null>(null);
  /** The open form: for a new box, or an existing link. */
  let form = $state<{ rect: PdfRect; link?: LinkInfo } | null>(null);
  let input = $state('');
  let busy = $state(false);
  let field: HTMLInputElement | undefined = $state();

  const target = $derived(parseLinkTarget(input, doc.pages));
  const formView = $derived(form && geo ? toView(form.rect) : null);

  // Switching tool or page away closes the form without saving.
  $effect(() => {
    if (!active) form = drag = null;
  });

  function local(e: PointerEvent) {
    const b = el.getBoundingClientRect();
    return { x: Math.max(0, Math.min(width, e.clientX - b.left)), y: Math.max(0, Math.min(height, e.clientY - b.top)) };
  }

  async function open(rect: PdfRect, link?: LinkInfo) {
    form = { rect, link };
    input = link ? linkInput(link, doc.pages) : '';
    await tick();
    field?.focus();
    field?.select();
  }

  function onDown(e: PointerEvent) {
    if (!active || !geo || e.button !== 0) return;
    e.preventDefault();
    const p = local(e);
    drag = { x0: p.x, y0: p.y, rect: { x: p.x, y: p.y, width: 0, height: 0 } };
    form = null;
    el.setPointerCapture(e.pointerId);
  }

  function onMove(e: PointerEvent) {
    if (!drag) return;
    const p = local(e);
    drag.rect = { x: Math.min(p.x, drag.x0), y: Math.min(p.y, drag.y0), width: Math.abs(p.x - drag.x0), height: Math.abs(p.y - drag.y0) };
  }

  function onUp() {
    if (!drag) return;
    const r = drag.rect;
    drag = null;
    // A click without a drag: a box the height of a line of text, so a link can be placed
    // with one click and resized later by drawing again.
    const box = r.width < 6 || r.height < 6 ? { x: r.x - 2, y: r.y - 8, width: 120 * scale, height: 16 * scale } : r;
    open(viewRectToPage(geo!, box, scale));
  }

  async function save() {
    if (!form || !target || busy) return;
    busy = true;
    const add = { id: crypto.randomUUID(), rect: form.rect, ...target };
    const ok = await doc.edit(form.link ? 'Change link' : 'Add link', { type: 'setLink', page, ...(form.link?.id && { remove: form.link.id }), add });
    busy = false;
    if (ok) form = null;
  }

  async function remove() {
    if (!form?.link?.id || busy) return;
    busy = true;
    const ok = await doc.edit('Remove link', { type: 'setLink', page, remove: form.link.id });
    busy = false;
    if (ok) form = null;
  }

  function onKey(e: KeyboardEvent) {
    e.stopPropagation(); // typing here must not switch tools
    if (e.key === 'Enter') save();
    else if (e.key === 'Escape') form = null;
  }
</script>

<div
  bind:this={el}
  class="links"
  class:active
  role="presentation"
  onpointerdown={onDown}
  onpointermove={onMove}
  onpointerup={onUp}
  onpointercancel={() => (drag = null)}
>
  {#if active && geo}
    {#each links as l, i (i)}
      {#each l.rects as r, j (j)}
        {@const v = toView(r)}
        <button
          class="link"
          class:editable={!!l.id}
          class:current={form?.link === l}
          style:left="{v.x}px"
          style:top="{v.y}px"
          style:width="{v.width}px"
          style:height="{v.height}px"
          title={l.id ? `${l.uri ?? `Page ${(l.page ?? 0) + 1}`}: click to change` : 'A web address in the text: links like this are made by the reader'}
          aria-label="Edit link"
          disabled={!l.id}
          onpointerdown={(e) => e.stopPropagation()}
          onclick={() => l.id && open(l.rects[0], l)}
        ></button>
      {/each}
    {/each}
    {#if drag}
      <div class="draft" style:left="{drag.rect.x}px" style:top="{drag.rect.y}px" style:width="{drag.rect.width}px" style:height="{drag.rect.height}px"></div>
    {/if}
    {#if form && formView}
      {#if !form.link}
        <div class="draft" style:left="{formView.x}px" style:top="{formView.y}px" style:width="{formView.width}px" style:height="{formView.height}px"></div>
      {/if}
      <div
        class="form"
        role="dialog"
        aria-label={form.link ? 'Change link' : 'Add link'}
        tabindex="-1"
        style:left="{Math.max(0, Math.min(formView.x, width - 280))}px"
        style:top="{formView.y + formView.height + 6}px"
        onpointerdown={(e) => e.stopPropagation()}
      >
        <label>
          <span>{form.link ? 'Link goes to' : 'Link to'}</span>
          <input bind:this={field} bind:value={input} placeholder="example.com or page 12" spellcheck="false" onkeydown={onKey} />
        </label>
        <p class="hint" class:bad={!!input.trim() && !target}>{describeTarget(target, doc.pages)}</p>
        <div class="buttons">
          {#if form.link}
            <button class="danger" onclick={remove} disabled={busy}><Icon name="trash" size={14} /> Remove</button>
          {/if}
          <span class="grow"></span>
          <button onclick={() => (form = null)}>Cancel</button>
          <button class="primary" onclick={save} disabled={!target || busy}>{form.link ? 'Save' : 'Add link'}</button>
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .links {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .links.active {
    pointer-events: auto;
    cursor: crosshair;
  }
  .link {
    position: absolute;
    padding: 0;
    border: 1px dashed var(--muted);
    background: transparent;
    border-radius: 2px;
  }
  .link.editable {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    cursor: pointer;
  }
  .link.editable:hover,
  .link.current {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .link:disabled {
    cursor: not-allowed;
  }
  .draft {
    position: absolute;
    border: 1.5px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    pointer-events: none;
  }
  .form {
    position: absolute;
    z-index: 5;
    width: 280px;
    padding: 10px 12px 12px;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    font-size: 12.5px;
    cursor: default;
  }
  label {
    display: grid;
    gap: 4px;
  }
  label span {
    color: var(--muted);
  }
  input {
    padding: 5px 7px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--panel);
    color: var(--fg);
    font: inherit;
  }
  .hint {
    margin: 6px 0 10px;
    color: var(--muted);
    font-size: 11.5px;
    overflow-wrap: anywhere;
  }
  .hint.bad {
    color: var(--danger);
  }
  .buttons {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .grow {
    flex: 1;
  }
  .buttons button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    color: var(--fg);
    font: inherit;
  }
  .buttons .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  .buttons .danger {
    color: var(--danger);
  }
  .buttons button:disabled {
    opacity: 0.5;
  }
</style>
