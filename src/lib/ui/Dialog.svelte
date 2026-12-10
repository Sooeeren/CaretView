<script lang="ts" module>
  export interface DialogSpec {
    title: string;
    message?: string;
    /** Monospace detail line, e.g. a URL. */
    detail?: string;
    /** Ask for a password. */
    password?: boolean;
    /** Ask for a line of text (or a number). */
    input?: { label?: string; value?: string; type?: 'text' | 'number' };
    error?: string;
    buttons: { id: string; label: string; primary?: boolean; danger?: boolean }[];
  }
</script>

<script lang="ts">
  // Small modal dialog. Resolves with the clicked button id (and the password, if asked);
  // Esc or clicking outside picks 'cancel'.
  import { tick } from 'svelte';

  let { spec, onclose }: { spec: DialogSpec | null; onclose: (id: string, value: string) => void } = $props();

  let dialog: HTMLDialogElement;
  let value = $state('');
  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (spec && !dialog.open) {
      value = spec.input?.value ?? '';
      dialog.showModal();
      // A destructive primary button is not pre-focused: a stray Enter must not confirm it.
      tick().then(() => (input ?? dialog.querySelector<HTMLButtonElement>('button.primary:not(.danger)') ?? dialog.querySelector<HTMLButtonElement>('button:not(.danger)'))?.focus());
    } else if (!spec && dialog.open) dialog.close();
  });

  function done(id: string) {
    onclose(id, value);
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="dlg-title"
  aria-describedby={spec?.message ? 'dlg-message' : undefined}
  oncancel={(e) => (e.preventDefault(), done('cancel'))}
  onclick={(e) => e.target === dialog && done('cancel')}
>
  {#if spec}
    <form
      method="dialog"
      onsubmit={(e) => {
        e.preventDefault();
        const primary = spec.buttons.find((b) => b.primary);
        if (primary) done(primary.id);
      }}
    >
      <h2 id="dlg-title">{spec.title}</h2>
      {#if spec.message}<p id="dlg-message">{spec.message}</p>{/if}
      {#if spec.detail}<p class="detail">{spec.detail}</p>{/if}
      {#if spec.password}
        <input bind:this={input} bind:value type="password" placeholder="Password" aria-label="Password" autocomplete="off" />
      {/if}
      {#if spec.input}
        <input bind:this={input} bind:value type={spec.input.type ?? 'text'} aria-label={spec.input.label ?? spec.title} min="1" />
      {/if}
      {#if spec.error}<p class="error" role="alert">{spec.error}</p>{/if}
      <div class="buttons">
        {#each spec.buttons as b (b.id)}
          <button type={b.primary ? 'submit' : 'button'} class:primary={b.primary} class:danger={b.danger} onclick={() => !b.primary && done(b.id)}>
            {b.label}
          </button>
        {/each}
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(420px, calc(100vw - 40px));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.35);
  }
  form {
    padding: 20px 22px 16px;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 15px;
    color: var(--fg-strong);
  }
  p {
    margin: 0 0 10px;
    line-height: 1.5;
  }
  .detail {
    font-family: var(--font-mono);
    font-size: 12px;
    word-break: break-all;
    padding: 6px 8px;
    border-radius: 4px;
    background: var(--panel);
  }
  .error {
    color: var(--danger);
  }
  input {
    width: 100%;
    margin-bottom: 10px;
    padding: 7px 9px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--panel);
  }
  input:focus {
    outline: none;
    border-color: var(--accent);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
  button {
    padding: 6px 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    cursor: default;
  }
  button:hover {
    background: var(--chrome-2);
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }
  button.primary:hover {
    filter: brightness(1.08);
  }
  button.danger {
    color: var(--danger);
  }
</style>
