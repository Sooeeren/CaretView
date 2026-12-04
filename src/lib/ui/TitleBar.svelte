<script lang="ts" module>
  export type MenuItem =
    | { id: string; label: string; kbd?: string; disabled?: boolean; checked?: boolean; badge?: string }
    | { sep: true }
    | { heading: string };
  export interface MenuDef {
    label: string;
    items: MenuItem[];
  }
</script>

<script lang="ts">
  // CaretFlow-style title bar: menus on the left, the title centred, custom window
  // controls on the right. The whole bar drags the window; double-click maximizes.
  import { onMount } from 'svelte';
  import { isTauri } from '$lib/files';

  let { menus, title, oncommand }: { menus: MenuDef[]; title: string; oncommand: (id: string) => void } = $props();

  let openIndex = $state<number | null>(null);
  let maximized = $state(false);
  let bar: HTMLElement;

  function run(id: string) {
    openIndex = null;
    oncommand(id);
  }

  async function win() {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow();
  }

  onMount(() => {
    const closeOnOutside = (e: PointerEvent) => {
      if (openIndex !== null && !bar.contains(e.target as Node)) openIndex = null;
    };
    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openIndex !== null) openIndex = null;
    };
    const closeOnBlur = () => (openIndex = null);
    window.addEventListener('pointerdown', closeOnOutside, true);
    window.addEventListener('keydown', closeOnEsc);
    window.addEventListener('blur', closeOnBlur);

    let unlisten: (() => void) | undefined;
    if (isTauri) {
      win().then(async (w) => {
        maximized = await w.isMaximized();
        unlisten = await w.onResized(async () => (maximized = await w.isMaximized()));
      });
    }
    return () => {
      window.removeEventListener('pointerdown', closeOnOutside, true);
      window.removeEventListener('keydown', closeOnEsc);
      window.removeEventListener('blur', closeOnBlur);
      unlisten?.();
    };
  });
</script>

<header class="titlebar" class:native={isTauri} bind:this={bar} data-tauri-drag-region>
  <nav class="menus">
    {#each menus as menu, i (menu.label)}
      <div class="menu-root">
        <button
          class:open={openIndex === i}
          onclick={() => (openIndex = openIndex === i ? null : i)}
          onpointerenter={() => openIndex !== null && (openIndex = i)}
        >
          {menu.label}
        </button>
        {#if openIndex === i}
          <div class="menu-pop" role="menu">
            {#each menu.items as item, j (j)}
              {#if 'sep' in item}
                <div class="menu-sep"></div>
              {:else if 'heading' in item}
                <div class="menu-heading">{item.heading}</div>
              {:else}
                <button
                  class="menu-item"
                  class:checked={item.checked}
                  class:soon={!!item.badge}
                  disabled={item.disabled || !!item.badge}
                  role="menuitem"
                  title={item.badge ? `Coming in ${item.badge}` : undefined}
                  onclick={() => run(item.id)}
                >
                  <span class="lbl">{item.label}</span>
                  {#if item.badge}<span class="badge">{item.badge}</span>{:else if item.kbd}<span class="kbd">{item.kbd}</span>{/if}
                </button>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </nav>

  <div class="title" data-tauri-drag-region>{title}</div>

  {#if isTauri}
    <div class="win-controls">
      <button title="Minimize" tabindex="-1" onclick={() => win().then((w) => w.minimize())}>
        <svg viewBox="0 0 10 10"><path d="M1.5 5h7" /></svg>
      </button>
      <button title={maximized ? 'Restore' : 'Maximize'} tabindex="-1" onclick={() => win().then((w) => w.toggleMaximize())}>
        {#if maximized}
          <svg viewBox="0 0 10 10"><path d="M3 1.5h5.5V7M1.5 3h5.5v5.5H1.5z" /></svg>
        {:else}
          <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1" /></svg>
        {/if}
      </button>
      <button class="close" title="Close" tabindex="-1" onclick={() => win().then((w) => w.close())}>
        <svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" /></svg>
      </button>
    </div>
  {/if}
</header>

<style>
  .titlebar {
    display: flex;
    align-items: center;
    height: 32px;
    padding: 0 6px;
    background: var(--chrome);
    border-bottom: 1px solid var(--border);
    user-select: none;
    flex: none;
    position: relative;
    z-index: 50;
  }
  .titlebar.native {
    height: 36px;
    padding-right: 0;
  }
  .menus {
    display: flex;
    align-items: center;
    flex: none;
  }
  .menu-root {
    position: relative;
  }
  .menu-root > button {
    border: 0;
    background: none;
    padding: 4px 10px;
    border-radius: 5px;
    cursor: default;
  }
  .menu-root > button:hover,
  .menu-root > button.open {
    background: var(--chrome-2);
  }
  .menu-pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 250px;
    max-height: calc(100vh - 60px);
    overflow-y: auto;
    padding: 5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
  }
  .menu-item {
    position: relative;
    display: flex;
    width: 100%;
    gap: 24px;
    align-items: center;
    border: 0;
    background: none;
    text-align: left;
    padding: 5px 12px 5px 26px;
    border-radius: 5px;
    cursor: default;
    white-space: nowrap;
  }
  .menu-item:hover:not(:disabled) {
    background: var(--accent);
    color: #fff;
  }
  .menu-item:hover:not(:disabled) .kbd {
    color: rgb(255 255 255 / 0.8);
  }
  .menu-item:disabled {
    opacity: 0.45;
  }
  .menu-item.soon:disabled {
    opacity: 1;
    color: var(--muted);
  }
  .badge {
    font-size: 10px;
    font-weight: 700;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--chrome-2);
    color: var(--muted);
  }
  .menu-heading {
    padding: 6px 12px 2px 26px;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .menu-item.checked::before {
    content: '✓';
    position: absolute;
    left: 9px;
  }
  .lbl {
    flex: 1;
  }
  .kbd {
    color: var(--muted);
    font-size: 12px;
  }
  .menu-sep {
    height: 1px;
    margin: 5px 6px;
    background: var(--border);
  }
  .title {
    flex: 1;
    align-self: stretch;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0 12px;
    color: var(--muted);
    font-size: 12.5px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    cursor: default;
  }
  .win-controls {
    display: flex;
    align-self: stretch;
    flex: none;
  }
  .win-controls button {
    width: 46px;
    border: 0;
    background: none;
    display: grid;
    place-items: center;
    color: var(--fg);
  }
  .win-controls svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.1;
  }
  .win-controls button:hover {
    background: var(--chrome-2);
  }
  .win-controls .close:hover {
    background: var(--danger);
    color: #fff;
  }
</style>
