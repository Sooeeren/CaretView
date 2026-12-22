<script lang="ts" module>
  export type MenuItem =
    | { id: string; label: string; kbd?: string; disabled?: boolean; checked?: boolean; badge?: string }
    | { label: string; submenu: MenuItem[]; disabled?: boolean }
    | { sep: true }
    | { heading: string };
  export interface MenuDef {
    label: string;
    items: MenuItem[];
  }
</script>

<script lang="ts">
  // The one bar above the document (design A2): menus, then the open documents as
  // tabs, a search field and the window controls. Only the empty space drags the
  // window (Tauri 2 checks data-tauri-drag-region on the clicked element itself, so
  // tabs and buttons stay clickable); double-clicking that space maximizes.
  import { onMount } from 'svelte';
  import { isTauri } from '$lib/platform';
  import type { Tab } from '$lib/tab.svelte';
  import Icon from './Icon.svelte';

  let {
    menus,
    oncommand,
    tabs,
    active,
    onselect,
    onclose,
    onopen,
    onsearch,
    oncontext,
  }: {
    menus: MenuDef[];
    oncommand: (id: string) => void;
    tabs: Tab[];
    active: Tab | null;
    onselect: (t: Tab) => void;
    onclose: (t: Tab) => void;
    onopen: () => void;
    onsearch: () => void;
    oncontext?: (e: MouseEvent, t: Tab) => void;
  } = $props();

  let openIndex = $state<number | null>(null);
  /** The submenu open in each nesting level, by label. */
  let subPath = $state<string[]>([]);
  let maximized = $state(false);
  let bar: HTMLElement;
  let strip: HTMLElement;
  /** Whether tabs are hidden past each edge of the strip, so it can fade that edge. */
  let moreLeft = $state(false);
  let moreRight = $state(false);

  function updateEdges() {
    moreLeft = strip.scrollLeft > 1;
    moreRight = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
  }

  // The strip has no visible scrollbar (there is no room for one in the bar), so an
  // ordinary mouse wheel scrolls it sideways. Not passive, to keep the page still.
  $effect(() => {
    const onWheel = (e: WheelEvent) => {
      if (strip.scrollWidth <= strip.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    };
    const resize = new ResizeObserver(updateEdges);
    resize.observe(strip);
    strip.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      resize.disconnect();
      strip.removeEventListener('wheel', onWheel);
    };
  });

  // Bring the active tab into view when it changes or a tab is opened or closed.
  $effect(() => {
    void active;
    void tabs.length;
    requestAnimationFrame(() => {
      strip.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateEdges();
    });
  });

  function run(id: string) {
    openIndex = null;
    subPath = [];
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
      if (e.key !== 'Escape' || openIndex === null) return;
      // Hand focus back to the menu button, so the next Tab continues from there.
      bar.querySelector<HTMLElement>('.menu-root > button.open')?.focus();
      openIndex = null;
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

{#snippet list(items: MenuItem[], depth: number)}
  {#each items as item, j (j)}
    {#if 'sep' in item}
      <div class="menu-sep"></div>
    {:else if 'heading' in item}
      <div class="menu-heading">{item.heading}</div>
    {:else if 'submenu' in item}
      <div class="sub-root" onpointerenter={() => (subPath = [...subPath.slice(0, depth), item.label])} role="none">
        <button
          class="menu-item has-sub"
          class:open={subPath[depth] === item.label}
          disabled={item.disabled}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={subPath[depth] === item.label}
          onclick={() => (subPath = [...subPath.slice(0, depth), item.label])}
        >
          <span class="lbl">{item.label}</span>
          <span class="chev" aria-hidden="true">›</span>
        </button>
        {#if subPath[depth] === item.label}
          <div class="menu-pop flyout" role="menu">{@render list(item.submenu, depth + 1)}</div>
        {/if}
      </div>
    {:else}
      <button
        class="menu-item"
        class:checked={item.checked}
        class:soon={!!item.badge}
        disabled={item.disabled || !!item.badge}
        role="menuitem"
        title={item.badge ? `Coming in ${item.badge}` : undefined}
        onpointerenter={() => (subPath = subPath.slice(0, depth))}
        onclick={() => run(item.id)}
      >
        <span class="lbl">{item.label}</span>
        {#if item.badge}<span class="badge">{item.badge}</span>{:else if item.kbd}<span class="kbd">{item.kbd}</span>{/if}
      </button>
    {/if}
  {/each}
{/snippet}

<header class="titlebar" class:native={isTauri} bind:this={bar} data-tauri-drag-region>
  <svg class="mark" viewBox="48 48 168 168" aria-hidden="true" data-tauri-drag-region>
    <!-- The app icon's shape (src/lib/appicon.ts) without its tile, in theme colours
         whichever icon colour is picked:
         the cut-outs use the title bar's own background, so they work in every theme. -->
    <g fill="none" stroke-linejoin="round">
      <polygon points="108,62 158,91 158,149 108,178 58,149 58,91" stroke="var(--muted)" stroke-width="18" />
      <polygon points="148,78 198,107 198,165 148,194 98,165 98,107" stroke="var(--chrome)" stroke-width="30" />
      <polygon points="148,78 198,107 198,165 148,194 98,165 98,107" stroke="var(--fg-strong)" stroke-width="18" />
    </g>
    <circle cx="192" cy="102" r="23" fill="var(--chrome)" />
    <circle cx="192" cy="102" r="15" fill="#e13b3b" />
  </svg>
  <nav class="menus">
    {#each menus as menu, i (menu.label)}
      <div class="menu-root">
        <button
          class:open={openIndex === i}
          aria-haspopup="menu"
          aria-expanded={openIndex === i}
          onclick={() => ((openIndex = openIndex === i ? null : i), (subPath = []))}
          onpointerenter={() => openIndex !== null && openIndex !== i && ((openIndex = i), (subPath = []))}
        >
          {menu.label}
        </button>
        {#if openIndex === i}
          <div class="menu-pop" role="menu">
            {@render list(menu.items, 0)}
          </div>
        {/if}
      </div>
    {/each}
  </nav>

  <!-- Plain buttons, not role=tab: a real tablist needs roving tabindex and arrow keys, and
       each tab here has a close button beside it, which the pattern doesn't allow. -->
  <div class="tabs" role="group" aria-label="Open documents">
    <!-- Scrolls sideways once the tabs no longer fit; the + button stays outside it. -->
    <div class="strip" class:more-left={moreLeft} class:more-right={moreRight} bind:this={strip} onscroll={updateEdges}>
    {#each tabs as t (t.id)}
      <div class="tab" class:on={t === active} oncontextmenu={(e) => oncontext?.(e, t)} role="none">
        <button
          class="name"
          aria-current={t === active ? 'true' : undefined}
          title={(t.filePath ?? t.fileName) + (t.dirty ? ' (unsaved changes)' : '')}
          onclick={() => onselect(t)}
          onmousedown={(e) => e.button === 1 && e.preventDefault()}
          onauxclick={(e) => e.button === 1 && onclose(t)}
        >
          <i class="file"><Icon name="file" size={14} /></i>
          <span>{t.fileName}</span>
          {#if t.dirty}<i class="dot" role="img" aria-label="Unsaved changes"></i>{/if}
        </button>
        <button class="close" title="Close (Ctrl+W)" aria-label="Close {t.fileName}" onclick={() => onclose(t)}><Icon name="close" size={11} /></button>
      </div>
    {/each}
    </div>
    <button class="add" title="Open a PDF (Ctrl+O)" aria-label="Open a PDF" onclick={onopen}><Icon name="plus" size={13} /></button>
  </div>

  <div class="drag" data-tauri-drag-region></div>

  <button class="search" title="Search the document (Ctrl+F)" disabled={!active} onclick={onsearch}>
    <Icon name="search" size={14} />
    <span class="label">Search document</span>
    <kbd>Ctrl F</kbd>
  </button>

  {#if isTauri}
    <div class="win-controls">
      <button title="Minimize" aria-label="Minimize" tabindex="-1" onclick={() => win().then((w) => w.minimize())}>
        <svg viewBox="0 0 10 10"><path d="M1.5 5h7" /></svg>
      </button>
      <button title={maximized ? 'Restore' : 'Maximize'} aria-label={maximized ? 'Restore' : 'Maximize'} tabindex="-1" onclick={() => win().then((w) => w.toggleMaximize())}>
        {#if maximized}
          <svg viewBox="0 0 10 10"><path d="M3 1.5h5.5V7M1.5 3h5.5v5.5H1.5z" /></svg>
        {:else}
          <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1" /></svg>
        {/if}
      </button>
      <button class="close" title="Close" aria-label="Close window" tabindex="-1" onclick={() => win().then((w) => w.close())}>
        <svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" /></svg>
      </button>
    </div>
  {/if}
</header>

<style>
  .titlebar {
    display: flex;
    align-items: flex-end;
    height: 40px;
    padding-left: 12px;
    background: var(--chrome);
    user-select: none;
    flex: none;
    position: relative;
    z-index: 50;
  }
  .titlebar.native {
    height: 44px;
  }
  .mark {
    align-self: center;
    width: 18px;
    height: 18px;
    flex: none;
    margin-right: 8px;
  }
  .menus {
    align-self: center;
    display: flex;
    align-items: center;
    flex: none;
    margin-right: 10px;
  }
  .menu-root {
    position: relative;
  }
  .menu-root > button {
    border: 0;
    background: none;
    padding: 5px 8px;
    border-radius: 4px;
    color: var(--muted);
    cursor: default;
  }
  .menu-root > button:hover,
  .menu-root > button.open {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .menu-pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    min-width: 250px;
    padding: 5px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
  }
  /* Flyouts open beside their row; the popup can't scroll, or it would clip them. */
  .sub-root {
    position: relative;
  }
  .flyout {
    top: -6px;
    left: calc(100% - 2px);
    z-index: 1;
  }
  .menu-item.open {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .chev {
    color: var(--muted);
    font-size: 14px;
    line-height: 1;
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
    border-radius: 4px;
    cursor: default;
    white-space: nowrap;
  }
  /* A quiet tint, not an accent fill: the accent marks what is chosen, not what is under the mouse. */
  .menu-item:hover:not(:disabled) {
    background: var(--chrome-2);
    color: var(--fg-strong);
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
    font-weight: 600;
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
  }
  .menu-item.checked::before {
    content: '✓';
    position: absolute;
    left: 9px;
    color: var(--fg-strong);
  }
  .lbl {
    flex: 1;
  }
  .kbd {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 11px;
  }
  .menu-sep {
    height: 1px;
    margin: 5px 6px;
    background: var(--border);
  }

  /* Tabs grow out of the bar into the document area below, so the open one shares
     the panel colour and has no bottom edge. */
  /* Stretch to the bar's full height so the + button can centre on the menus' line
     while the tabs still sit on the bottom edge. */
  .tabs {
    align-self: stretch;
    display: flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    flex: 0 1 auto;
  }
  /* Tabs first shrink to their floor (below), then the strip scrolls. A soft fade on an
     edge says more tabs are hidden past it. */
  .strip {
    align-self: stretch;
    display: flex;
    align-items: flex-end;
    gap: 2px;
    min-width: 0;
    flex: 0 1 auto;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    --fade-l: 0px;
    --fade-r: 0px;
    mask-image: linear-gradient(to right, transparent, #000 var(--fade-l), #000 calc(100% - var(--fade-r)), transparent);
  }
  .strip::-webkit-scrollbar {
    display: none;
  }
  .strip.more-left {
    --fade-l: 28px;
  }
  .strip.more-right {
    --fade-r: 28px;
  }
  /* Sized by the file name, capped so one long name can't crowd out the other tabs.
     When the bar runs out of room, tabs shrink in proportion to their width. The close
     button's 20px box has about 5px of air around its icon, so 5px of right padding
     looks the same as the 10px on the left. */
  .tab {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 1 auto;
    min-width: 72px;
    max-width: 280px;
    height: 34px;
    padding: 0 5px 0 10px;
    border-radius: 6px 6px 0 0;
    color: var(--muted);
  }
  .tab:hover {
    background: var(--chrome-2);
  }
  .tab.on {
    background: var(--panel);
    color: var(--fg-strong);
  }
  .tab button {
    border: 0;
    background: none;
    color: inherit;
    padding: 0;
    cursor: default;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    height: 100%;
    font-size: 12.5px;
  }
  .tab.on .name {
    font-weight: 500;
  }
  .file {
    display: grid;
    flex: none;
    color: var(--muted);
  }
  .tab.on .file {
    color: var(--accent);
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* In a full bar, long names give way first: a tab never shrinks below its own width or
     160px (about 100px of name), whichever is less. Without calc-size, tabs just stop
     at the 72px floor above. */
  @supports (min-width: calc-size(max-content, size)) {
    .tab {
      min-width: calc-size(max-content, min(size, 160px));
    }
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .tab .close,
  .add {
    display: grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 4px;
    color: var(--muted);
  }
  .tab .close:hover,
  .add:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .add {
    align-self: center;
    width: 28px;
    height: 28px;
    margin-left: 2px;
    border: 0;
    background: none;
    cursor: default;
  }
  .drag {
    flex: 1;
    align-self: stretch;
    min-width: 24px;
  }

  .search {
    align-self: center;
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    width: 210px;
    height: 30px;
    padding: 0 10px;
    margin-right: 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--panel);
    color: var(--muted);
    font-size: 12.5px;
    text-align: left;
    cursor: text;
  }
  .search:hover:not(:disabled) {
    border-color: var(--border-strong);
  }
  .search:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .search .label {
    flex: 1;
  }
  kbd {
    font-family: var(--font-mono);
    font-size: 11px;
  }
  /* In a narrow window the search field shrinks to its icon before tabs get squeezed. */
  @media (max-width: 900px) {
    .search {
      width: 32px;
      padding: 0;
      justify-content: center;
    }
    .search .label,
    .search kbd {
      display: none;
    }
  }

  .win-controls {
    display: flex;
    align-self: stretch;
    flex: none;
  }
  .win-controls button {
    width: 44px;
    border: 0;
    background: none;
    display: grid;
    place-items: center;
    color: var(--muted);
  }
  .win-controls svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
    stroke-linecap: round;
  }
  .win-controls button:hover {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .win-controls .close:hover {
    background: var(--danger);
    color: #fff;
  }
</style>
