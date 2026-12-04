<script lang="ts">
  // One pill per open document, under the title bar.
  import type { Tab } from '$lib/tab.svelte';
  import Icon from './Icon.svelte';

  let {
    tabs,
    active,
    onselect,
    onclose,
    onopen,
  }: { tabs: Tab[]; active: Tab | null; onselect: (t: Tab) => void; onclose: (t: Tab) => void; onopen: () => void } = $props();
</script>

<div class="strip" role="tablist">
  {#each tabs as t (t.id)}
    <div class="tab" class:on={t === active}>
      <button
        class="name"
        role="tab"
        aria-selected={t === active}
        title={t.filePath ?? t.fileName}
        onclick={() => onselect(t)}
        onmousedown={(e) => e.button === 1 && e.preventDefault()}
        onauxclick={(e) => e.button === 1 && onclose(t)}
      >
        {#if t.dirty}<i class="dot" aria-label="Unsaved changes"></i>{/if}
        <span>{t.fileName}</span>
      </button>
      <button class="close" title="Close (Ctrl+W)" aria-label="Close {t.fileName}" onclick={() => onclose(t)}><Icon name="close" size={12} /></button>
    </div>
  {/each}
  <button class="add" title="Open a PDF (Ctrl+O)" aria-label="Open a PDF" onclick={onopen}>+</button>
</div>

<style>
  .strip {
    display: flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    padding: 3px 8px;
    background: var(--chrome);
    border-bottom: 1px solid var(--border);
  }
  .tab {
    display: flex;
    align-items: center;
    flex: 0 1 200px;
    min-width: 0;
    border-radius: 7px;
    color: var(--muted);
  }
  .tab:hover {
    background: var(--chrome-2);
  }
  .tab.on {
    background: var(--bg);
    color: var(--fg-strong);
  }
  button {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: default;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    padding: 4px 4px 4px 10px;
    font-size: 12px;
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .close,
  .add {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    margin-right: 3px;
    border-radius: 5px;
  }
  .close:hover,
  .add:hover {
    background: var(--chrome-2);
  }
</style>
