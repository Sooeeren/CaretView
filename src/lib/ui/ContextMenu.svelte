<script lang="ts">
  // Draws the right-click menu (see menustate.svelte.ts): rounded and frosted, with an
  // icon column, shortcut hints, flyouts for groups and keyboard control.
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { ctx, closeContextMenu, type CtxItem } from './menustate.svelte';

  let menu = $state<HTMLDivElement>();
  let w = $state(0);
  let h = $state(0);
  /** The open flyout at each nesting level, by label. */
  let subPath = $state<string[]>([]);

  // Kept inside the window: flipped above or left of the pointer when it won't fit.
  const left = $derived(ctx.x + w + 8 > innerWidth ? Math.max(8, ctx.x - w) : ctx.x);
  const top = $derived(ctx.y + h + 8 > innerHeight ? Math.max(8, ctx.y - h) : ctx.y);
  const flipSub = $derived(left + w * 2 + 16 > innerWidth);

  // Where focus was before the menu opened, so closing can hand it back (keyboard users
  // would otherwise restart from the top of the page after every menu).
  let opener: HTMLElement | null = null;

  $effect(() => {
    if (ctx.open) {
      subPath = [];
      opener = document.activeElement as HTMLElement | null;
      tick().then(() => menu?.focus());
    } else if (opener) {
      const back = opener;
      opener = null;
      // Only when focus has nowhere better to be: a command that opened a dialog or moved
      // focus itself keeps it.
      tick().then(() => {
        const a = document.activeElement;
        if (back.isConnected && (!a || a === document.body)) back.focus();
      });
    }
  });

  function run(item: { run?: () => void }) {
    closeContextMenu();
    item.run?.();
  }

  function items(list: HTMLElement): HTMLButtonElement[] {
    return [...list.querySelectorAll<HTMLButtonElement>(':scope > .cm-item:not(:disabled), :scope > .sub > .cm-item:not(:disabled)')];
  }

  function onKey(e: KeyboardEvent) {
    if (!ctx.open) return;
    const here = document.activeElement as HTMLElement | null;
    // Escape and Tab belong to the menu alone: without stopping them, the same Escape would
    // also reset the active tool, and Tab would move focus behind an open menu.
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      return closeContextMenu();
    }
    const list = here?.closest<HTMLElement>('.cm-list') ?? menu;
    if (!list) return;
    const all = items(list);
    const i = here ? all.indexOf(here as HTMLButtonElement) : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      all[(i + step + all.length) % all.length]?.focus();
    } else if (e.key === 'ArrowRight' && here?.classList.contains('has-sub')) {
      e.preventDefault();
      here.click();
      tick().then(() => here.parentElement?.querySelector<HTMLButtonElement>('.flyout .cm-item:not(:disabled)')?.focus());
    } else if (e.key === 'ArrowLeft' && here?.closest('.flyout')) {
      e.preventDefault();
      const parent = here.closest('.flyout')!.parentElement!.querySelector<HTMLButtonElement>(':scope > .cm-item');
      subPath = subPath.slice(0, -1);
      parent?.focus();
    }
  }

  onMount(() => {
    const away = (e: PointerEvent) => ctx.open && !menu?.contains(e.target as Node) && closeContextMenu();
    const close = () => closeContextMenu();
    // Capture phase, so the menu sees Escape before the page's own shortcut handler does.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('wheel', close);
    };
  });
</script>

{#snippet list(entries: CtxItem[], depth: number)}
  {#each entries as item, j (j)}
    {#if 'sep' in item}
      <div class="cm-sep" role="separator"></div>
    {:else if 'heading' in item}
      <div class="cm-heading">{item.heading}</div>
    {:else if 'submenu' in item}
      <div class="sub" onpointerenter={() => (subPath = [...subPath.slice(0, depth), item.label])} role="none">
        <button
          class="cm-item has-sub"
          class:open={subPath[depth] === item.label}
          disabled={item.disabled}
          role="menuitem"
          aria-haspopup="menu"
          onclick={() => (subPath = [...subPath.slice(0, depth), item.label])}
        >
          <span class="ico">{#if item.icon}<Icon name={item.icon} size={15} />{/if}</span>
          <span class="lbl">{item.label}</span>
          <Icon name="chevron" size={13} />
        </button>
        {#if subPath[depth] === item.label}
          <div class="cm-list flyout" class:flip={flipSub} role="menu">{@render list(item.submenu, depth + 1)}</div>
        {/if}
      </div>
    {:else}
      <button
        class="cm-item"
        class:danger={item.danger}
        disabled={item.disabled}
        role="menuitem"
        onpointerenter={() => (subPath = subPath.slice(0, depth))}
        onclick={() => run(item)}
      >
        <span class="ico">{#if item.checked}<Icon name="check" size={14} />{:else if item.icon}<Icon name={item.icon} size={15} />{/if}</span>
        <span class="lbl">{item.label}</span>
        {#if item.kbd}<span class="kbd">{item.kbd}</span>{/if}
      </button>
    {/if}
  {/each}
{/snippet}

{#if ctx.open}
  <div
    class="cm-list cm"
    role="menu"
    tabindex="-1"
    bind:this={menu}
    bind:clientWidth={w}
    bind:clientHeight={h}
    style:left="{left}px"
    style:top="{top}px"
    oncontextmenu={(e) => e.preventDefault()}
  >
    {@render list(ctx.items, 0)}
  </div>
{/if}

<style>
  .cm {
    position: fixed;
    z-index: 200;
    min-width: 224px;
    outline: none;
    transform-origin: top left;
    animation: pop 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .cm-list {
    padding: 5px;
    background: color-mix(in srgb, var(--bg) 90%, transparent);
    -webkit-backdrop-filter: blur(16px) saturate(1.3);
    backdrop-filter: blur(16px) saturate(1.3);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    box-shadow: var(--shadow), 0 14px 34px rgb(0 0 0 / 0.22);
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96) translateY(-3px);
    }
  }
  .sub {
    position: relative;
  }
  .flyout {
    position: absolute;
    top: -6px;
    left: calc(100% + 2px);
    min-width: 210px;
    animation: pop 90ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .flyout.flip {
    left: auto;
    right: calc(100% + 2px);
  }
  .cm-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 30px;
    padding: 0 10px 0 6px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--fg);
    text-align: left;
    white-space: nowrap;
    cursor: default;
    outline: none;
  }
  /* A quiet tint: the accent is kept for what is chosen, not what is under the mouse. */
  .cm-item:hover:not(:disabled),
  .cm-item:focus-visible,
  .cm-item.open {
    background: var(--chrome-2);
    color: var(--fg-strong);
  }
  .cm-item:disabled {
    opacity: 0.42;
  }
  .cm-item.danger {
    color: var(--danger);
  }
  .cm-item.danger:hover:not(:disabled),
  .cm-item.danger:focus-visible {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }
  .ico {
    display: grid;
    place-items: center;
    flex: none;
    width: 18px;
    color: var(--muted);
  }
  .danger .ico {
    color: inherit;
  }
  .lbl {
    flex: 1;
  }
  .kbd {
    margin-left: 18px;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 11px;
  }
  .cm-sep {
    height: 1px;
    margin: 5px 6px;
    background: var(--border);
  }
  .cm-heading {
    padding: 5px 8px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--muted);
  }
</style>
