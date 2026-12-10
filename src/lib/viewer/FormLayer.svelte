<script lang="ts">
  // Form fields of one page, as real controls laid over the widgets PDFium draws, so
  // typing, IME and the clipboard are native. A value is written to the document only
  // when committed, through doc.edit, so it can be undone.
  import { tick } from 'svelte';
  import type { DocState } from '$lib/doc.svelte';
  import { displaySize, pageRectToView } from '$lib/pdf/coords';
  import type { FieldInfo, FieldValue } from '$lib/pdf/protocol';
  import { tools } from '$lib/tools.svelte';

  let { doc, page, width, hand }: { doc: DocState; page: number; width: number; hand: boolean } = $props();

  let el: HTMLDivElement;
  const geo = $derived(doc.pageData.get(page)?.geometry);
  const scale = $derived(geo ? width / displaySize(geo).width : 1);
  const fields = $derived(tools.active === 'select' && !hand ? (doc.fields.get(page) ?? []) : []);

  const place = (f: FieldInfo) => {
    const r = pageRectToView(geo!, f.rect, scale);
    const size = f.multiline || f.kind === 'list' ? 11 * scale : Math.min(12 * scale, r.height * 0.7);
    return `left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;font-size:${size}px`;
  };

  /** Resolves false when the edit was refused (the page toast says why). */
  function set(f: FieldInfo, value: FieldValue) {
    return doc.edit(`Fill in ${f.name}`, { type: 'setField', name: f.name, value });
  }

  /** A refused value (say, characters the font can't draw) must not stay on screen as if it were saved. */
  async function commitText(f: FieldInfo, input: HTMLInputElement | HTMLTextAreaElement) {
    if (input.value === f.value) return;
    if (!(await set(f, input.value)) && document.activeElement !== input) input.value = f.value;
  }

  /** Commits on blur, and also if the page scrolls out of existence while being typed in. */
  function textField(input: HTMLInputElement | HTMLTextAreaElement, f: FieldInfo) {
    let field = f;
    input.value = f.value;
    const save = () => commitText(field, input);
    input.addEventListener('blur', save);
    return {
      update(next: FieldInfo) {
        field = next;
        if (document.activeElement !== input) input.value = next.value;
      },
      destroy() {
        input.removeEventListener('blur', save);
        if (document.activeElement === input) save();
      },
    };
  }

  /** Keeps a dropdown or list on the document's selection, including "nothing", which
   *  option attributes alone can't express once the user has picked something. */
  function choiceField(select: HTMLSelectElement, f: FieldInfo) {
    const show = ({ selected }: FieldInfo) => {
      select.selectedIndex = -1;
      for (const i of selected) if (select.options[i]) select.options[i].selected = true;
    };
    show(f);
    return { update: show };
  }

  async function choose(f: FieldInfo, select: HTMLSelectElement) {
    if (await set(f, [...select.selectedOptions].map((o) => o.index))) return;
    select.selectedIndex = -1;
    for (const i of f.selected) if (select.options[i]) select.options[i].selected = true;
  }

  function toggle(f: FieldInfo) {
    // A radio button can't be clicked off; a checkbox can.
    if (f.kind === 'radio' && f.checked) return;
    set(f, f.checked ? 'Off' : f.onValue);
  }

  function onKey(e: KeyboardEvent, f: FieldInfo) {
    if (e.ctrlKey || e.metaKey) return; // app shortcuts still work
    e.stopPropagation(); // typing must not pick tools or pan
    const input = e.target as HTMLInputElement;
    if (e.key === 'Tab') {
      e.preventDefault();
      input.blur();
      doc.stepField({ page, id: f.id }, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      if (f.kind === 'text' || f.custom) input.value = f.value;
      input.blur();
    } else if (e.key === 'Enter' && f.kind === 'text' && !f.multiline) input.blur();
  }

  $effect(() => {
    const want = doc.focusField;
    if (want?.page !== page || !fields.length) return;
    tick().then(() => {
      const target = el.querySelector<HTMLElement>(`[data-field="${want.id}"]`);
      if (!target) return;
      doc.focusField = null;
      target.focus({ preventScroll: true });
    });
  });
</script>

<div class="form-layer" bind:this={el}>
  {#if geo}
    {#each fields as f (f.id)}
      {#if f.kind === 'checkbox' || f.kind === 'radio'}
        <button
          class="field toggle"
          class:round={f.kind === 'radio'}
          style={place(f)}
          data-field={f.id}
          role={f.kind}
          aria-checked={f.checked}
          aria-label="{f.name} {f.onValue}"
          title={f.name}
          disabled={f.readOnly}
          onclick={() => toggle(f)}
          onkeydown={(e) => onKey(e, f)}
        ></button>
      {:else if f.kind === 'text' && f.multiline}
        <textarea
          class="field"
          style={place(f)}
          data-field={f.id}
          aria-label={f.name}
          title={f.name}
          readonly={f.readOnly}
          tabindex={f.readOnly ? -1 : 0}
          maxlength={f.maxLength || undefined}
          use:textField={f}
          onkeydown={(e) => onKey(e, f)}
        ></textarea>
      {:else if f.kind === 'text' || f.custom}
        <input
          class="field"
          style={place(f)}
          data-field={f.id}
          aria-label={f.name}
          title={f.name}
          type={f.password ? 'password' : 'text'}
          readonly={f.readOnly}
          tabindex={f.readOnly ? -1 : 0}
          maxlength={f.maxLength || undefined}
          list={f.custom ? `options-${f.id}` : undefined}
          use:textField={f}
          onkeydown={(e) => onKey(e, f)}
        />
        {#if f.custom}
          <datalist id="options-{f.id}">
            {#each f.options as o, i (i)}<option value={o}></option>{/each}
          </datalist>
        {/if}
      {:else}
        <select
          class="field choice"
          style={place(f)}
          data-field={f.id}
          aria-label={f.name}
          title={f.name}
          disabled={f.readOnly}
          multiple={f.multiple}
          size={f.kind === 'list' ? Math.max(2, f.options.length) : undefined}
          use:choiceField={f}
          onchange={(e) => choose(f, e.currentTarget)}
          onkeydown={(e) => onKey(e, f)}
        >
          {#each f.options as o, i (i)}<option>{o}</option>{/each}
        </select>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .form-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .field {
    position: absolute;
    box-sizing: border-box;
    margin: 0;
    padding: 0 2px;
    border: 1px solid transparent;
    border-radius: 2px;
    background: rgb(60 130 255 / 0.12);
    /* PDFium has already drawn the value: show the control's own only while in use. */
    color: transparent;
    font-family: Helvetica, Arial, sans-serif;
    pointer-events: auto;
    outline: none;
    resize: none;
  }
  .field:hover:not(:disabled, [readonly]) {
    border-color: rgb(60 130 255 / 0.6);
  }
  .field:focus {
    border-color: rgb(37 99 235);
    background: #fff;
    color: #000;
  }
  .field:disabled,
  .field[readonly] {
    background: none;
    pointer-events: none;
  }
  input.field::selection,
  textarea.field::selection {
    background: rgb(56 128 255 / 0.3);
  }
  .toggle:focus {
    background: rgb(60 130 255 / 0.2);
  }
  .toggle.round {
    border-radius: 50%;
  }
  .choice {
    overflow: auto;
  }
  .choice:not(:focus) option {
    color: transparent;
    background: transparent;
  }
  .choice option {
    color: #000;
  }
</style>
