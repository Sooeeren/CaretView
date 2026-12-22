<script lang="ts">
  // A menu as a sheet. Submenus replace the list instead of flying out beside it, which
  // needs a mouse and more width than a phone has.
  import type { CtxItem } from '../ui/menustate.svelte';
  import Icon from '../ui/Icon.svelte';
  import Sheet from './Sheet.svelte';

  let { open = $bindable(false), title, items }: { open?: boolean; title: string; items: CtxItem[] } = $props();

  /** The submenus gone into, by label: the items themselves are rebuilt while it is open. */
  let path = $state<string[]>([]);
  $effect(() => {
    if (open) path = [];
  });
  const shown = $derived(
    path.reduce<CtxItem[]>((list, label) => {
      const next = list.find((i) => 'submenu' in i && i.label === label);
      return next && 'submenu' in next ? next.submenu : [];
    }, items),
  );

  function run(item: { run?: () => void }) {
    open = false;
    item.run?.();
  }
</script>

<Sheet bind:open title={path.at(-1) ?? title} onback={path.length ? () => (path = path.slice(0, -1)) : null}>
  {#key path.join('/')}
    <div role="menu">
      {#each shown as item, i (i)}
        {#if 'sep' in item}
          <div class="sep" role="separator"></div>
        {:else if 'heading' in item}
          <div class="heading">{item.heading}</div>
        {:else if 'submenu' in item}
          <button role="menuitem" aria-haspopup="menu" disabled={item.disabled} onclick={() => (path = [...path, item.label])}>
            {#if item.icon}<Icon name={item.icon} size={20} />{/if}
            <span>{item.label}</span>
            <Icon name="chevron" size={16} />
          </button>
        {:else}
          <button role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={() => run(item)}>
            {#if item.icon}<Icon name={item.icon} size={20} />{/if}
            <span>{item.label}</span>
            {#if item.checked}<Icon name="check" size={18} />{/if}
          </button>
        {/if}
      {/each}
    </div>
  {/key}
</Sheet>

<style>
  button {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    min-height: 48px;
    padding: 6px 18px;
    border: 0;
    background: none;
    color: var(--fg-strong);
    font-size: 15px;
    text-align: left;
  }
  button:active:not(:disabled) {
    background: var(--chrome-2);
  }
  button:disabled {
    opacity: 0.4;
  }
  button.danger {
    color: var(--danger);
  }
  span {
    flex: 1;
    min-width: 0;
  }
  .sep {
    height: 1px;
    margin: 6px 0;
    background: var(--border);
  }
  .heading {
    padding: 10px 18px 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
  }
</style>
