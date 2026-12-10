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
  <!-- Combobox pattern: focus stays in the input while arrows move aria-activedescendant. -->
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => (index = 0)}
    placeholder="Search commands and tools"
    spellcheck="false"
    role="combobox"
    aria-label="Search commands"
    aria-expanded="true"
    aria-controls="palette-list"
    aria-autocomplete="list"
    aria-activedescendant={found[index] ? `palette-opt-${index}` : undefined}
  />
  <ul bind:this={list} id="palette-list" role="listbox" aria-label="Commands">
    {#each found as c, i (c.id)}
      <!-- Keyboard use goes through the input (arrows + Enter), as in the combobox pattern. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id="palette-opt-{i}" role="option" aria-selected={i === index} class:on={i === index} onpointermove={() => (index = i)} onclick={() => run(c.id)}>
        <span class="label">{c.label}</span>
        <span class="group">{c.group}</span>
        {#if c.kbd}<kbd>{c.kbd}</kbd>{/if}
      </li>
    {:else}
      <li class="none" role="status">No command matches.</li>
    {/each}
  </ul>
</dialog>

<style>
  dialog {
    width: min(520px, 92vw);
    margin: 12vh auto auto;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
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
  /* The field has no outline, so keyboard focus is shown as an inset accent line. */
  input:focus-visible {
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  ul {
    max-height: 46vh;
    overflow: auto;
    margin: 0;
    padding: 6px;
    list-style: none;
  }
  li[role='option'] {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border-radius: 4px;
    color: var(--fg);
    text-align: left;
    cursor: default;
  }
  li.on {
    background: var(--active);
    color: var(--fg-strong);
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
