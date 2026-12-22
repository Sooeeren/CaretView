<script lang="ts">
  // A sheet that slides up from the bottom, for everything the desktop shows in menus and
  // popups. A native modal dialog, so focus stays inside, the page behind is inert, and
  // Android's Back finds it like any other dialog (see back.ts).
  import type { Snippet } from 'svelte';
  import Icon from '../ui/Icon.svelte';

  let {
    open = $bindable(false),
    title,
    onback,
    children,
  }: {
    open?: boolean;
    title: string;
    /** Shown as a ‹ button, and what Back does, while there is a level to go up to. */
    onback?: (() => void) | null;
    children: Snippet;
  } = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  class="sheet"
  aria-label={title}
  bind:this={dialog}
  onclose={() => (open = false)}
  oncancel={(e) => onback && (e.preventDefault(), onback())}
  onclick={(e) => e.target === dialog && (open = false)}
>
  {#if open}
    <header>
      {#if onback}<button aria-label="Back" onclick={onback}><Icon name="left" size={20} /></button>{/if}
      <h2 class:indent={!onback}>{title}</h2>
      <button aria-label="Close" onclick={() => (open = false)}><Icon name="close" size={18} /></button>
    </header>
    <div class="body">{@render children()}</div>
  {/if}
</dialog>

<style>
  .sheet {
    width: min(560px, 100%);
    max-width: none;
    max-height: 82%;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-radius: 14px 14px 0 0;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .sheet[open] {
    display: flex;
    flex-direction: column;
    animation: up 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .sheet::backdrop {
    background: rgb(0 0 0 / 0.4);
  }
  @keyframes up {
    from {
      transform: translateY(40px);
      opacity: 0;
    }
  }
  header {
    display: flex;
    align-items: center;
    flex: none;
    height: 52px;
    padding: 0 6px;
    border-bottom: 1px solid var(--border);
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--fg-strong);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  h2.indent {
    padding-left: 12px;
  }
  header button {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border: 0;
    background: none;
    color: var(--muted);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px 0 12px;
  }
</style>
