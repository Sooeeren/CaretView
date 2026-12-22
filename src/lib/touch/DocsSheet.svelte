<script lang="ts">
  // The open documents and the recent ones, behind the ☰ button: on a phone there is no
  // room for a row of tabs.
  import type { Tab } from '../tab.svelte';
  import { nameOf } from '../docnames';
  import { samePath } from '../pathkey';
  import Icon from '../ui/Icon.svelte';
  import Sheet from './Sheet.svelte';

  let {
    open = $bindable(false),
    tabs,
    active,
    asleep,
    recent,
    onselect,
    onclose,
    onopenpath,
    oncloseasleep,
    onopen,
  }: {
    open?: boolean;
    tabs: Tab[];
    active: Tab | null;
    asleep: { path: string; name: string; unsaved: boolean }[];
    recent: string[];
    onselect: (t: Tab) => void;
    onclose: (t: Tab) => void;
    onopenpath: (path: string) => void;
    oncloseasleep: (path: string) => void;
    onopen: () => void;
  } = $props();

  const isOpen = (p: string) => tabs.some((t) => t.filePath && samePath(t.filePath, p)) || asleep.some((a) => samePath(a.path, p));
  const others = $derived(recent.filter((p) => !isOpen(p)));

  function go(what: () => void) {
    open = false;
    what();
  }
</script>

{#snippet row(name: string, unsaved: boolean, current: boolean, select: () => void, close?: () => void)}
  <div class="row" class:current>
    <button class="name" aria-current={current ? 'true' : undefined} onclick={() => go(select)}>
      <Icon name="file" size={20} />
      <span>{name}</span>
      {#if unsaved}<i class="dot" role="img" aria-label="Unsaved changes"></i>{/if}
    </button>
    {#if close}<button class="x" aria-label="Close {name}" onclick={() => go(close)}><Icon name="close" size={16} /></button>{/if}
  </div>
{/snippet}

<Sheet bind:open title="Documents">
  <button class="open" onclick={() => go(onopen)}><Icon name="open" size={20} /> Open PDF…</button>
  {#if tabs.length || asleep.length}
    <h3>Open</h3>
    {#each tabs as t (t.id)}{@render row(t.fileName, t.dirty, t === active, () => onselect(t), () => onclose(t))}{/each}
    {#each asleep as a (a.path)}{@render row(a.name, a.unsaved, false, () => onopenpath(a.path), () => oncloseasleep(a.path))}{/each}
  {/if}
  {#if others.length}
    <h3>Recent</h3>
    {#each others as p (p)}{@render row(nameOf(p), false, false, () => onopenpath(p))}{/each}
  {/if}
</Sheet>

<style>
  h3 {
    margin: 0;
    padding: 14px 18px 4px;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
  }
  button {
    border: 0;
    background: none;
    color: var(--fg-strong);
  }
  .open,
  .name {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 50px;
    padding: 6px 18px;
    font-size: 15px;
    text-align: left;
  }
  .open {
    width: 100%;
    font-weight: 500;
  }
  .row {
    display: flex;
  }
  .row.current {
    background: var(--active);
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .x {
    display: grid;
    place-items: center;
    width: 52px;
    color: var(--muted);
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
