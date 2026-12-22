<script lang="ts">
  // Edit → Preferences. Every change applies and is saved at once; there is no OK button
  // to forget. Theme and pen presets are edited where they already live (theme.ts and
  // the tool state), so the View menu and the options bar stay in step.
  import { MEMORY_CHOICES, memoryLabel, ZOOM_CHOICES, settings, type MemoryChoice, type ZoomChoice } from '../settings.svelte';
  import { ACCENTS, THEMES, type AccentChoice, type ThemeChoice } from './theme';
  import { hexToRgb, rgbCss, rgbToHex, tools } from '../tools.svelte';
  import { isDesktop, isTauri, touchUi } from '../platform';
  import { APP_ICONS, appIconUrl } from '../appicon';

  let {
    open = $bindable(false),
    theme,
    ontheme,
    accent,
    onaccent,
    accountName,
    dark = false,
  }: {
    open?: boolean;
    theme: ThemeChoice;
    ontheme: (t: ThemeChoice) => void;
    accent: AccentChoice;
    onaccent: (a: AccentChoice) => void;
    accountName: string;
    dark?: boolean;
  } = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });

  const s = $derived(settings.value);
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} onclick={(e) => e.target === dialog && dialog.close()}>
  {#if open}
    <div class="body">
      <header>
        <h1>Preferences</h1>
        <button class="close" onclick={() => dialog.close()} aria-label="Close">✕</button>
      </header>

      <h2>Comments</h2>
      <label class="row">
        <span>Your name</span>
        <input
          type="text"
          maxlength="100"
          value={s.authorName}
          placeholder={accountName || 'Not set'}
          oninput={(e) => settings.set('authorName', e.currentTarget.value)}
        />
      </label>
      <p class="hint">
        Shown on new comments, highlights and stamps.
        {accountName ? `Leave it empty to use your Windows name, ${accountName}.` : ''}
      </p>

      <h2>Opening documents</h2>
      <label class="row">
        <span>Zoom</span>
        <select value={s.defaultZoom} onchange={(e) => settings.set('defaultZoom', e.currentTarget.value as ZoomChoice)}>
          {#each ZOOM_CHOICES as z (z.id)}<option value={z.id}>{z.label}</option>{/each}
        </select>
      </label>
      <label class="check">
        <input type="checkbox" checked={s.rememberPosition} onchange={(e) => settings.set('rememberPosition', e.currentTarget.checked)} />
        Reopen documents at the page and zoom I left them at
      </label>
      <label class="check">
        <input type="checkbox" checked={s.restoreTabs} disabled={!isTauri} onchange={(e) => settings.set('restoreTabs', e.currentTarget.checked)} />
        Reopen the tabs that were open when I closed the app
      </label>
      <p class="hint">The zoom above is used for documents opened for the first time{s.rememberPosition ? '' : ', and every time while this is off'}.</p>

      {#if !touchUi}
      <h2>Updates</h2>
      <label class="check">
        <input type="checkbox" checked={s.updateChecks === 'on'} disabled={!isDesktop} onchange={(e) => settings.set('updateChecks', e.currentTarget.checked ? 'on' : 'off')} />
        Check for updates automatically
      </label>
      <p class="hint">Once a day CaretView asks GitHub whether a new version is out; nothing about you or your files is sent. Help › Check for Updates… checks right away.</p>
      {/if}

      <h2>Appearance</h2>
      <label class="row">
        <span>Theme</span>
        <select value={theme} onchange={(e) => ontheme(e.currentTarget.value as ThemeChoice)}>
          {#each THEMES as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
        </select>
      </label>
      <div class="row">
        <span>Accent</span>
        <div class="accents" role="radiogroup" aria-label="Accent colour">
          {#each ACCENTS as a (a.id)}
            <button
              role="radio"
              aria-checked={accent === a.id}
              aria-label={a.label}
              title={a.label}
              class:on={accent === a.id}
              style:background={dark ? a.dark : a.swatch}
              onclick={() => onaccent(a.id)}
            ></button>
          {/each}
        </div>
      </div>

      {#if !touchUi}
      <div class="row">
        <span>App icon</span>
        <div class="icons" role="radiogroup" aria-label="App icon">
          {#each APP_ICONS as i (i.id)}
            <button
              role="radio"
              aria-checked={s.appIcon === i.id}
              aria-label={i.label}
              title={i.label}
              class:on={s.appIcon === i.id}
              onclick={() => settings.set('appIcon', i.id)}
            >
              <img src={appIconUrl(i.id)} alt="" width="36" height="36" draggable="false" />
            </button>
          {/each}
        </div>
      </div>

      {/if}

      <h2>Pen presets</h2>
      {#each tools.presets as p, i (i)}
        <div class="row preset">
          <span>Preset {i + 1}</span>
          <input
            type="color"
            aria-label="Colour of preset {i + 1}"
            value={rgbToHex(p.color)}
            onchange={(e) => tools.setPreset(i, { ...p, color: hexToRgb(e.currentTarget.value) })}
          />
          <input
            type="range"
            min="0.5"
            max="12"
            step="0.5"
            aria-label="Width of preset {i + 1}"
            value={p.width}
            oninput={(e) => tools.setPreset(i, { ...p, width: +e.currentTarget.value })}
          />
          <output>{p.width} pt</output>
          <i class="sample" style:background={rgbCss(p.color)} style:height="{Math.min(12, 1 + p.width)}px"></i>
        </div>
      {/each}
      <p class="hint">
        You can also {touchUi ? 'press and hold' : 'right-click'} a preset in the pen's options to save the current pen there.
        <button class="link" onclick={() => tools.resetPresets()}>Reset presets</button>
      </p>

      <h2>Memory</h2>
      <label class="row">
        <span>Rendered pages</span>
        <select value={s.memory} onchange={(e) => settings.set('memory', e.currentTarget.value as MemoryChoice)}>
          {#each MEMORY_CHOICES as m (m.id)}<option value={m.id}>{memoryLabel(m)}</option>{/each}
        </select>
      </label>
      <p class="hint">For the document on screen. More keeps more pages ready, so scrolling back is instant; less suits a {touchUi ? 'device' : 'computer'} with little memory.</p>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 40px));
    max-height: calc(100vh - 60px);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  .body {
    padding: 20px 26px 22px;
  }
  .accents {
    display: flex;
    gap: 10px;
  }
  .accents button {
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    cursor: default;
  }
  .accents button.on {
    outline: 2px solid var(--fg-strong);
    outline-offset: 2px;
  }
  .icons {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 6px 0;
  }
  .icons button {
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: 9px;
    background: none;
    cursor: default;
  }
  .icons img {
    display: block;
  }
  .icons button.on {
    outline: 2px solid var(--fg-strong);
    outline-offset: 2px;
  }
  header {
    display: flex;
    align-items: center;
  }
  h1 {
    margin: 0;
    font-size: 18px;
    color: var(--fg-strong);
  }
  h2 {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin: 22px 0 8px;
  }
  .close {
    background: none;
    color: var(--muted);
    border-radius: 4px;
    margin-left: auto;
    border: none;
    padding: 4px 8px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
  }
  .row > span {
    width: 120px;
    flex: none;
  }
  .row input[type='text'],
  .row select {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }
  .hint {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
  .preset input[type='color'] {
    width: 32px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: none;
  }
  .preset input[type='range'] {
    flex: 1;
  }
  .preset output {
    width: 44px;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
  }
  .sample {
    width: 36px;
    border-radius: 4px;
  }
  .link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
</style>
