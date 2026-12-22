<script lang="ts">
  // The bar above the document on phones and tablets.
  import Icon from '../ui/Icon.svelte';

  let {
    name,
    dirty,
    hasDoc,
    canUndo,
    canRedo,
    roomy,
    count,
    oncommand,
    ondocs,
    onmenu,
  }: {
    name: string;
    dirty: boolean;
    hasDoc: boolean;
    canUndo: boolean;
    canRedo: boolean;
    /** Wide enough to show Redo as well; on a phone it is in the menu. */
    roomy: boolean;
    /** Open documents. */
    count: number;
    oncommand: (id: string) => void;
    ondocs: () => void;
    onmenu: () => void;
  } = $props();
</script>

<header class="top">
  <button aria-label="Documents" onclick={ondocs}><Icon name="menu" size={22} /></button>
  <button class="name" onclick={ondocs}>
    <span>{name || 'CaretView'}</span>
    {#if dirty}<i class="dot" role="img" aria-label="Unsaved changes"></i>{/if}
    {#if count > 1}<b aria-label="{count} open documents">{count}</b>{/if}
  </button>
  {#if hasDoc}
    {#if dirty}<button aria-label="Save" onclick={() => oncommand('save')}><Icon name="save" size={21} /></button>{/if}
    <button aria-label="Undo" disabled={!canUndo} onclick={() => oncommand('undo')}><Icon name="undo" size={21} /></button>
    {#if roomy}<button aria-label="Redo" disabled={!canRedo} onclick={() => oncommand('redo')}><Icon name="redo" size={21} /></button>{/if}
    <button aria-label="Search" onclick={() => oncommand('find')}><Icon name="search" size={21} /></button>
  {/if}
  <button aria-label="Menu" onclick={onmenu}><Icon name="dots" size={22} stroke={2.6} /></button>
</header>

<style>
  .top {
    flex: none;
    display: flex;
    align-items: center;
    height: 52px;
    padding: 0 4px;
    background: var(--chrome);
    border-bottom: 1px solid var(--border);
    user-select: none;
  }
  button {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 48px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--fg);
  }
  button:active:not(:disabled) {
    background: var(--chrome-2);
  }
  button:disabled {
    opacity: 0.35;
  }
  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 7px;
    padding: 0 4px;
    font-size: 15.5px;
    font-weight: 500;
    color: var(--fg-strong);
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }
  b {
    flex: none;
    min-width: 20px;
    padding: 0 5px;
    border: 1.5px solid var(--muted);
    border-radius: 5px;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
    line-height: 17px;
    text-align: center;
  }
</style>
