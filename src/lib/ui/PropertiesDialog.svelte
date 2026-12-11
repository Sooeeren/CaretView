<script lang="ts">
  // File → Document Properties. The Info entries (title, author, subject, keywords) can be
  // edited, files can be attached, saved out or removed, and "Remove hidden data" clears the
  // metadata and attachments before a file is shared. Every change is one undo step.
  import type { DocState } from '../doc.svelte';
  import type { PdfEngine } from '../pdf/engine';
  import type { DocInfo, EditOp } from '../pdf/protocol';
  import { freeName, type MetaKey } from '../pdf/docdata';
  import { pickFiles, saveBytes } from '../files';
  import Icon from './Icon.svelte';

  let {
    open = $bindable(false),
    doc,
    engine,
    flash,
  }: { open?: boolean; doc: DocState; engine: PdfEngine | null; flash: (m: string) => void } = $props();

  const EDITABLE: { key: MetaKey; label: string }[] = [
    { key: 'Title', label: 'Title' },
    { key: 'Author', label: 'Author' },
    { key: 'Subject', label: 'Subject' },
    { key: 'Keywords', label: 'Keywords' },
  ];

  let dialog: HTMLDialogElement;
  let info = $state.raw<DocInfo | null>(null);
  let values = $state<Partial<Record<MetaKey, string>>>({});
  let error = $state('');
  let busy = $state(false);

  async function load() {
    if (!engine) return;
    try {
      info = await engine.docInfo();
      values = Object.fromEntries(EDITABLE.map(({ key }) => [key, info!.meta[key] ?? '']));
    } catch (e) {
      error = (e as Error).message;
    }
  }

  $effect(() => {
    if (open && !dialog.open) {
      error = '';
      info = null;
      dialog.showModal();
      load();
    } else if (!open && dialog.open) dialog.close();
  });

  /** Apply edits and reload what the dialog shows. */
  async function run(label: string, ops: EditOp | EditOp[]) {
    busy = true;
    error = '';
    try {
      if (await doc.edit(label, ops)) await load();
    } finally {
      busy = false;
    }
  }

  const changed = $derived(info ? EDITABLE.filter(({ key }) => (values[key] ?? '') !== (info!.meta[key] ?? '')) : []);

  async function saveMeta() {
    if (!changed.length) return;
    await run('Edit properties', { type: 'setMeta', values: Object.fromEntries(changed.map(({ key }) => [key, values[key] ?? ''])) });
  }

  async function attach() {
    const files = await pickFiles('any', true);
    if (!files.length || !info) return;
    const taken = info.attachments.map((a) => a.name);
    const ops: EditOp[] = files.map((f) => {
      const name = freeName(taken, f.name);
      taken.push(name);
      return { type: 'addAttachment', name, data: new Uint8Array(f.data) };
    });
    await run(files.length === 1 ? 'Attach file' : `Attach ${files.length} files`, ops);
  }

  async function saveOut(name: string) {
    if (!engine) return;
    try {
      if (await saveBytes(await engine.attachment(name), name)) flash('Saved');
    } catch (e) {
      error = (e as Error).message;
    }
  }

  const hidden = $derived(info ? [...Object.keys(info.meta), ...info.attachments.map((a) => a.name)] : []);

  async function removeHidden() {
    if (!info) return;
    const ops: EditOp[] = [];
    const keys = Object.keys(info.meta) as MetaKey[];
    if (keys.length) ops.push({ type: 'setMeta', values: Object.fromEntries(keys.map((k) => [k, ''])) });
    for (const a of info.attachments) ops.push({ type: 'removeAttachment', name: a.name });
    if (!ops.length) return;
    await run('Remove hidden data', ops);
    flash('Metadata and attachments removed');
  }

  const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} oncancel={(e) => (e.preventDefault(), dialog.close())}>
  {#if open}
    <div class="body">
      <h1>Document Properties</h1>
      {#if !info}
        <p class="muted">Reading…</p>
      {:else}
        <form
          onsubmit={(e) => {
            e.preventDefault();
            saveMeta();
          }}
        >
          <fieldset disabled={busy}>
            {#each EDITABLE as f (f.key)}
              <label><span>{f.label}</span><input type="text" bind:value={values[f.key]} /></label>
            {/each}
            {#each ['Creator', 'Producer'] as const as k (k)}
              {#if info.meta[k]}<p class="ro"><span>{k === 'Creator' ? 'Made with' : 'PDF made by'}</span>{info.meta[k]}</p>{/if}
            {/each}
          </fieldset>
          <div class="right"><button type="submit" class="primary" disabled={busy || !changed.length}>Save properties</button></div>
        </form>

        <h2>Attached files</h2>
        {#if info.attachments.length}
          <ul>
            {#each info.attachments as a (a.name)}
              <li>
                <span class="name" title={a.name}>{a.name}</span>
                <small>{kb(a.size)}</small>
                <button title="Save a copy" onclick={() => saveOut(a.name)} disabled={busy}><Icon name="download" size={14} /></button>
                <button title="Remove from the PDF" onclick={() => run('Remove attachment', { type: 'removeAttachment', name: a.name })} disabled={busy}
                  ><Icon name="trash" size={14} /></button
                >
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">None.</p>
        {/if}
        <button onclick={attach} disabled={busy}><Icon name="plus" size={14} /> Attach files…</button>

        <h2>Before sharing</h2>
        <p class="muted">
          {#if hidden.length}
            Remove hidden data clears the metadata ({Object.keys(info.meta).length} entr{Object.keys(info.meta).length === 1 ? 'y' : 'ies'}) and every attached file.
          {:else}
            No metadata or attached files to remove.
          {/if}
          A second copy of the metadata (XMP) that some apps also write isn't removed.
          {#if info.scripts}
            This PDF also has {info.scripts} script{info.scripts === 1 ? '' : 's'}, which can't be removed here.
          {/if}
        </p>
        <button class="danger" onclick={removeHidden} disabled={busy || !hidden.length}>Remove hidden data</button>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons"><button onclick={() => dialog.close()}>Close</button></div>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(480px, calc(100vw - 40px));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  .body {
    padding: 20px 24px;
  }
  h1 {
    margin: 0 0 12px;
    font-size: 18px;
    color: var(--fg-strong);
  }
  h2 {
    margin: 18px 0 6px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 6px;
  }
  label,
  .ro {
    display: grid;
    grid-template-columns: 90px 1fr;
    align-items: center;
    gap: 8px;
    margin: 0;
  }
  label span,
  .ro span {
    color: var(--muted);
  }
  input {
    padding: 4px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .ro {
    overflow-wrap: anywhere;
  }
  .right {
    display: flex;
    justify-content: flex-end;
    margin-top: 8px;
  }
  ul {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 0;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small,
  .muted {
    color: var(--muted);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 12px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--panel);
    color: var(--fg);
  }
  li button {
    padding: 3px 6px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .danger {
    color: var(--danger);
  }
  button:disabled {
    opacity: 0.5;
  }
  .error {
    color: var(--danger);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 16px;
  }
</style>
