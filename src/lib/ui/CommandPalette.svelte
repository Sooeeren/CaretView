<script lang="ts">
  // Ctrl+K: type to find any menu command, Enter to run it.
  import { tick } from 'svelte';
  import { searchCommands, type PaletteCommand } from '$lib/palette';

  let { open = $bindable(), commands, onrun }: { open: boolean; commands: PaletteCommand[]; onrun: (id: string) => void } = $props();

  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let list: HTMLUListElement;
  let query = $state('');
  let index = $state(0);
  const found = $derived(searchCommands(commands, query));

  $effect(() => {
    if (open && !dialog.open) {
      query = '';
      index = 0;
      dialog.showModal();
      input.focus();
    } else if (!open && dialog.open) dialog.close();
  });

  function run(id: string) {
    open = false;
    dialog.close(); // before the command, which may open a dialog of its own
    onrun(id);
  }

  async function move(step: number) {
    if (!found.length) return;
    index = (index + step + found.length) % found.length;
    await tick();
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  function onKey(e: KeyboardEvent) {
    e.stopPropagation(); // typing here must not pick tools or run shortcuts
    const toggle = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter') found[index] && run(found[index].id);
    else if (e.key === 'Escape' || toggle) open = false;
    else return;
    e.preventDefault();
  }
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} onclick={(e) => e.target === dialog && (open = false)} onkeydown={onKey}>
  <input bind:this={input} bind:value={query} oninput={() => (index = 0)} placeholder="Search commands and tools" spellcheck="false" aria-label="Search commands" />
  <ul bind:this={list}>
    {#each found as c, i (c.id)}
      <li>
        <button class:on={i === index} onpointermove={() => (index = i)} onclick={() => run(c.id)}>
          <span class="label">{c.label}</span>
          <span class="group">{c.group}</span>
          {#if c.kbd}<kbd>{c.kbd}</kbd>{/if}
        </button>
      </li>
    {:else}
      <li class="none">No command matches.</li>
    {/each}
  </ul>
</dialog>

<style>
  dialog {
    width: min(520px, 92vw);
    margin: 12vh auto auto;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.25);
  }
  input {
    width: 100%;
    padding: 12px 14px;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--fg);
    font: inherit;
    outline: none;
  }
  ul {
    max-height: 46vh;
    overflow: auto;
    margin: 0;
    padding: 6px;
    list-style: none;
  }
  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--fg);
    text-align: left;
    cursor: default;
  }
  button.on {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .label {
    flex: 1;
  }
  .group,
  kbd {
    color: var(--muted);
    font: inherit;
    font-size: 11.5px;
  }
  .none {
    padding: 10px;
    color: var(--muted);
  }
</style>
