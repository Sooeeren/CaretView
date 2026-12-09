<script lang="ts">
  // "A new version is out" with its release notes, and the download once accepted. The notes
  // are shown as text blocks (updates.ts), never as HTML. The app decides what Update now
  // does first (save or discard changes), so this only reports what the user picked.
  import { tick } from 'svelte';
  import type { AvailableUpdate } from '../updates';
  import Icon from './Icon.svelte';

  let {
    update,
    state = 'ready',
    progress = null,
    error = '',
    onupdate,
    onlater,
  }: {
    update: AvailableUpdate | null;
    /** ready: asking; installing: downloading and installing; failed: show `error`. */
    state?: 'ready' | 'installing' | 'failed';
    /** Download share from 0 to 1, or null while the size is unknown. */
    progress?: number | null;
    error?: string;
    onupdate: () => void;
    onlater: () => void;
  } = $props();

  let dialog: HTMLDialogElement;

  $effect(() => {
    if (update && !dialog.open) {
      dialog.showModal();
      tick().then(() => dialog.querySelector<HTMLButtonElement>('button.primary')?.focus());
    } else if (!update && dialog.open) dialog.close();
  });

  // Esc and the backdrop mean Later, except while installing: the installer is on its way.
  const later = () => state !== 'installing' && onlater();
</script>

<dialog bind:this={dialog} oncancel={(e) => (e.preventDefault(), later())} onclick={(e) => e.target === dialog && later()}>
  {#if update}
    <div class="box">
      <header>
        <span class="badge" aria-hidden="true"><Icon name="download" size={18} /></span>
        <div>
          <h2>CaretView {update.version} is available</h2>
          <p class="sub">You have {update.current}.</p>
        </div>
      </header>

      <section class="notes" aria-label="What's new">
        <h3>What's new</h3>
        {#if update.notes.length}
          {#each update.notes as b, i (i)}
            {#if b.kind === 'h'}<h4>{b.text}</h4>
            {:else if b.kind === 'li'}<p class="li">{b.text}</p>
            {:else}<p>{b.text}</p>{/if}
          {/each}
        {:else}
          <p class="muted">No notes came with this version.</p>
        {/if}
      </section>

      {#if state === 'installing'}
        <div class="progress" role="progressbar" aria-label="Downloading the update" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}>
          <i class:indeterminate={progress === null} style:width={progress === null ? null : `${progress * 100}%`}></i>
        </div>
        <p class="muted">Downloading… CaretView restarts by itself when the update is installed.</p>
      {:else if state === 'failed'}
        <p class="error">{error}</p>
      {/if}

      <div class="buttons">
        <button onclick={later} disabled={state === 'installing'}>Later</button>
        <button class="primary" onclick={onupdate} disabled={state === 'installing'}>
          {state === 'failed' ? 'Try again' : 'Update now'}
        </button>
      </div>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(460px, calc(100vw - 40px));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.35);
  }
  .box {
    padding: 20px 22px 16px;
  }
  header {
    display: flex;
    gap: 12px;
    align-items: center;
    margin-bottom: 14px;
  }
  .badge {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    flex: none;
    border-radius: 8px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }
  h2 {
    margin: 0;
    font-size: 15px;
    color: var(--fg-strong);
  }
  .sub {
    margin: 2px 0 0;
    color: var(--muted);
  }
  .notes {
    max-height: 260px;
    overflow-y: auto;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--panel);
  }
  h3 {
    margin: 0 0 8px;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
  }
  h4 {
    margin: 10px 0 4px;
    font-size: 13px;
    color: var(--fg-strong);
  }
  h4:first-of-type {
    margin-top: 0;
  }
  .notes p {
    margin: 0 0 6px;
    line-height: 1.5;
  }
  .notes p.li {
    position: relative;
    padding-left: 14px;
  }
  .notes p.li::before {
    content: '';
    position: absolute;
    left: 3px;
    top: 0.62em;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--accent);
  }
  .muted {
    color: var(--muted);
  }
  .error {
    margin: 12px 0 0;
    color: var(--danger);
    line-height: 1.5;
  }
  .progress {
    height: 4px;
    margin: 14px 0 8px;
    border-radius: 2px;
    background: var(--chrome-2);
    overflow: hidden;
  }
  .progress i {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.2s;
  }
  .progress i.indeterminate {
    width: 30%;
    animation: slide 1.1s ease-in-out infinite;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(340%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .progress i.indeterminate {
      animation: none;
      width: 100%;
      opacity: 0.5;
    }
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
  button {
    padding: 6px 14px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: none;
    cursor: default;
  }
  button:hover:not(:disabled) {
    background: var(--chrome-2);
  }
  button:disabled {
    opacity: 0.5;
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }
  button.primary:hover:not(:disabled) {
    filter: brightness(1.08);
  }
</style>
