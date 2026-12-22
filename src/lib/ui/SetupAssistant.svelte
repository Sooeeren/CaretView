<script lang="ts">
  // First-run setup assistant (Help › Setup Assistant… runs it again). Every choice applies
  // at once, so the real app behind the card is the preview. It is a plain overlay below
  // the title bar rather than a modal <dialog>: showModal() would make the custom title
  // bar inert, and on first launch nobody could move, minimise or close the window.
  // Motion is transform and opacity only, and switches off with prefers-reduced-motion.
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { settings, type ZoomChoice } from '../settings.svelte';
  import { ACCENTS, THEMES, type AccentChoice, type ThemeChoice } from './theme';
  import { isDesktop, isTauri, touchUi } from '../platform';
  import Icon from './Icon.svelte';

  let {
    open = $bindable(false),
    theme,
    ontheme,
    accent,
    onaccent,
    accountName,
    onopenfile,
    dark = false,
  }: {
    open?: boolean;
    theme: ThemeChoice;
    ontheme: (t: ThemeChoice) => void;
    accent: AccentChoice;
    onaccent: (a: AccentChoice) => void;
    accountName: string;
    onopenfile: () => void;
    /** Ink or Slate is showing: swatches use the dark shades. */
    dark?: boolean;
  } = $props();

  type Step = 'welcome' | 'look' | 'accent' | 'name' | 'opening' | 'updates' | 'done';
  // Update checks only exist in the desktop app; elsewhere the question is skipped.
  const STEPS: readonly Step[] = ['welcome', 'look', 'accent', 'name', 'opening', ...(isDesktop ? (['updates'] as const) : []), 'done'];
  const ZOOMS: { id: ZoomChoice; label: string; hint: string }[] = [
    { id: 'fit_width', label: 'Fit width', hint: 'Pages fill the window from side to side' },
    { id: 'fit_page', label: 'Fit page', hint: 'A whole page is always in view' },
    { id: '100', label: 'Actual size', hint: '100%, as it would print' },
  ];

  let step = $state(0);
  let dir = $state(1);
  const s = $derived(settings.value);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ms = (n: number) => (reduced ? 0 : n);

  function go(to: number) {
    if (to < 0 || to >= STEPS.length || to === step) return;
    dir = to > step ? 1 : -1;
    step = to;
  }

  /** Android's Back: a step back, or out from the first one. */
  export function back() {
    if (step > 0) go(step - 1);
    else finish();
  }

  function finish() {
    localStorage.setItem('pdfreader.setupDone', '1');
    open = false;
    // Reset while closed, so reopening starts on the welcome step without sliding there.
    step = 0;
    dir = 1;
  }

  /** Cross-fade the whole window when the colours change, where the webview can. */
  function recolour(apply: () => void) {
    const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
    if (reduced || !vt) return apply();
    vt.call(document, apply);
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (e.key === 'Escape') return (e.preventDefault(), finish());
    if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      return STEPS[step] === 'done' ? finish() : go(step + 1);
    }
    if (typing) return;
    if (e.key === 'ArrowRight' && STEPS[step] !== 'done') go(step + 1);
    if (e.key === 'ArrowLeft') go(step - 1);
  }

  /** Focus a step's field once it has slid in (each step mounts afresh). */
  function autofocus(node: HTMLElement) {
    const t = setTimeout(() => node.focus({ preventScroll: true }), ms(120));
    return { destroy: () => clearTimeout(t) };
  }

  // Keep focus inside the card so Tab doesn't wander into the app behind it.
  function trap(node: HTMLElement) {
    const first = () => node.querySelector<HTMLElement>('button.primary');
    queueMicrotask(() => first()?.focus());
    const onFocus = (e: FocusEvent) => {
      if (!node.contains(e.target as Node)) first()?.focus();
    };
    document.addEventListener('focusin', onFocus);
    return { destroy: () => document.removeEventListener('focusin', onFocus) };
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <div class="scrim" class:touch={touchUi} role="presentation">
    <div class="card" role="dialog" aria-modal="true" aria-label="Setup assistant" use:trap>
      <div class="stage">
        {#key step}
          <section
            in:fly={{ x: 48 * dir, duration: ms(460), delay: ms(60), easing: cubicOut }}
            out:fly={{ x: -32 * dir, duration: ms(200), easing: cubicOut }}
          >
            {#if STEPS[step] === 'welcome'}
              <div class="hero">
                <svg class="logo" viewBox="0 0 18 18" aria-hidden="true">
                  <path class="sheet" d="M3 2h8l4 4v10H3z" />
                  <path class="fold" d="M11 2v4h4" />
                  <path class="lines" d="M6 10h6M6 13h4" />
                </svg>
                <h1 class="st" style:--i="2">Welcome to CaretView</h1>
                <p class="lead st" style:--i="3">A fast, offline reader and editor. Let's make it yours; this takes under a minute.</p>
              </div>
            {:else if STEPS[step] === 'look'}
              <h1 class="st" style:--i="0">Choose a look</h1>
              <p class="lead st" style:--i="1">The window behind this changes as you pick. You can switch any time {touchUi ? 'in Preferences' : 'from the View menu'}.</p>
              <div class="themes" role="radiogroup" aria-label="Theme">
                {#each THEMES as t, i (t.id)}
                  <button
                    class="theme st"
                    style:--i={i + 2}
                    role="radio"
                    aria-checked={theme === t.id}
                    class:on={theme === t.id}
                    onclick={() => recolour(() => ontheme(t.id))}
                  >
                    <span class="mock" class:split={t.id === 'system'}>
                      {#each t.id === 'system' ? ['paper', 'ink'] : [t.id] as m (m)}
                        <span class="mini" data-theme={m}>
                          <i class="bar"></i>
                          <i class="rail"></i>
                          <i class="side"></i>
                          <i class="canvas"><i class="page"></i></i>
                        </span>
                      {/each}
                    </span>
                    <span class="name">{t.label}</span>
                  </button>
                {/each}
              </div>
            {:else if STEPS[step] === 'accent'}
              <h1 class="st" style:--i="0">Pick an accent colour</h1>
              <p class="lead st" style:--i="1">Used sparingly: on main buttons, the page you're on and whatever has focus.</p>
              <div class="accents" role="radiogroup" aria-label="Accent colour">
                {#each ACCENTS as a, i (a.id)}
                  <button
                    class="accent st"
                    style:--i={i + 2}
                    role="radio"
                    aria-checked={accent === a.id}
                    class:on={accent === a.id}
                    onclick={() => recolour(() => onaccent(a.id))}
                  >
                    <span class="dot" style:background={dark ? a.dark : a.swatch}>
                      {#if accent === a.id}
                        <svg viewBox="0 0 20 20" aria-hidden="true"><path class="tick" d="M5.5 10.5l3 3 6-7" /></svg>
                      {/if}
                    </span>
                    <span class="name">{a.label}</span>
                  </button>
                {/each}
              </div>
              <div class="sample st" style:--i="7" aria-hidden="true">
                <span class="thumb"><i></i><i></i><i></i></span>
                <span class="controls">
                  <span class="fake-btn">Print…</span>
                  <label><input type="checkbox" checked tabindex="-1" /> Include comments</label>
                  <input type="range" value="60" tabindex="-1" />
                </span>
              </div>
            {:else if STEPS[step] === 'name'}
              <h1 class="st" style:--i="0">What should we call you?</h1>
              <p class="lead st" style:--i="1">Your name goes on the comments, highlights and stamps you add, so others know who made them.</p>
              <input
                class="field st"
                style:--i="2"
                type="text"
                maxlength="100"
                use:autofocus
                aria-label="Your name"
                value={s.authorName}
                placeholder={accountName || 'Your name'}
                oninput={(e) => settings.set('authorName', e.currentTarget.value)}
              />
              <p class="hint st" style:--i="3">
                {accountName ? `Leave it empty to use your account name, ${accountName}.` : 'You can leave this empty and add it later.'}
              </p>
            {:else if STEPS[step] === 'opening'}
              <h1 class="st" style:--i="0">How should documents open?</h1>
              <p class="lead st" style:--i="1">For a document you open for the first time.</p>
              <div class="zooms" role="radiogroup" aria-label="Zoom">
                {#each ZOOMS as z, i (z.id)}
                  <button
                    class="zoom st"
                    style:--i={i + 2}
                    role="radio"
                    aria-checked={s.defaultZoom === z.id}
                    class:on={s.defaultZoom === z.id}
                    onclick={() => settings.set('defaultZoom', z.id)}
                  >
                    <span class="frame" data-zoom={z.id}><i></i></span>
                    <span class="name">{z.label}</span>
                    <small>{z.hint}</small>
                  </button>
                {/each}
              </div>
              <label class="check st" style:--i="5">
                <input type="checkbox" checked={s.rememberPosition} onchange={(e) => settings.set('rememberPosition', e.currentTarget.checked)} />
                Reopen documents at the page I left them at
              </label>
              {#if isTauri}
                <label class="check st" style:--i="6">
                  <input type="checkbox" checked={s.restoreTabs} onchange={(e) => settings.set('restoreTabs', e.currentTarget.checked)} />
                  Reopen my tabs when I start the app
                </label>
              {/if}
            {:else if STEPS[step] === 'updates'}
              <h1 class="st" style:--i="0">Stay up to date?</h1>
              <p class="lead st" style:--i="1">
                Once a day CaretView can ask GitHub whether a new version is out, and show you what changed before you install it.
                Nothing about you or your files is sent.
              </p>
              <div class="zooms two" role="radiogroup" aria-label="Update checks">
                <button
                  class="zoom st"
                  style:--i="2"
                  role="radio"
                  aria-checked={s.updateChecks === 'on'}
                  class:on={s.updateChecks === 'on'}
                  onclick={() => settings.set('updateChecks', 'on')}
                >
                  <span class="frame icon"><Icon name="download" size={22} /></span>
                  <span class="name">Check automatically</span>
                  <small>A popup tells you when an update is ready</small>
                </button>
                <button
                  class="zoom st"
                  style:--i="3"
                  role="radio"
                  aria-checked={s.updateChecks === 'off'}
                  class:on={s.updateChecks === 'off'}
                  onclick={() => settings.set('updateChecks', 'off')}
                >
                  <span class="frame icon"><Icon name="close" size={22} /></span>
                  <span class="name">Don't check</span>
                  <small>CaretView never goes online; use Help › Check for Updates…</small>
                </button>
              </div>
            {:else}
              <div class="hero">
                <svg class="done" viewBox="0 0 52 52" aria-hidden="true">
                  <circle class="ring" cx="26" cy="26" r="23" />
                  <path class="check-mark" d="M16 27l7 7 13-15" />
                </svg>
                <h1 class="st" style:--i="2">You're all set</h1>
                <p class="lead st" style:--i="3">Everything here can be changed later in {touchUi ? 'the ⋮ menu, under Edit' : 'Edit'} › Preferences.</p>
              </div>
            {/if}
          </section>
        {/key}
      </div>

      <footer>
        <div class="left">
          {#if step === 0}
            <button class="quiet" onclick={finish}>Skip setup</button>
          {:else if STEPS[step] !== 'done'}
            <button class="quiet" onclick={() => go(step - 1)}>Back</button>
          {/if}
        </div>
        <div class="dots" aria-hidden="true" class:gone={STEPS[step] === 'done'}>
          {#each STEPS.slice(1, -1) as _, i (i)}
            <i class:on={step === i + 1} class:past={step > i + 1}></i>
          {/each}
        </div>
        <div class="right">
          {#if STEPS[step] === 'done'}
            <button class="secondary" onclick={finish}>Start reading</button>
            <button
              class="primary"
              onclick={() => {
                finish();
                onopenfile();
              }}>Open a PDF…</button
            >
          {:else}
            {#if step > 0}<button class="quiet" onclick={finish}>Skip</button>{/if}
            <button class="primary" onclick={() => go(step + 1)}>{step === 0 ? 'Get started' : 'Continue'}</button>
          {/if}
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  /* Below the 40px title bar, so the window can still be moved, minimised and closed. */
  .scrim {
    position: fixed;
    inset: 40px 0 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(12 14 18 / 0.42);
    animation: fade 0.35s ease-out both;
  }
  .scrim.touch {
    inset: 0;
    padding: 12px;
  }
  .card {
    display: flex;
    flex-direction: column;
    width: min(600px, 100%);
    min-height: min(460px, 100%);
    max-height: 100%;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: 0 24px 64px rgb(0 0 0 / 0.22), 0 2px 6px rgb(0 0 0 / 0.1);
    overflow: hidden;
    animation: lift 0.55s cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  /* Steps stack in one grid cell, so the leaving one and the arriving one overlap. */
  .stage {
    flex: 1;
    display: grid;
    min-height: 0;
    overflow: hidden auto;
  }
  section {
    grid-area: 1 / 1;
    padding: 40px 44px 8px;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--fg-strong);
  }
  .lead {
    margin: 6px 0 24px;
    color: var(--muted);
    font-size: 13.5px;
    line-height: 1.5;
    max-width: 440px;
  }
  .hint {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: 12px;
  }
  .name {
    font-size: 12.5px;
    color: var(--fg-strong);
  }

  /* Staggered entrance: each .st rises in --i × 45 ms after its step slides in. */
  .st {
    animation: rise 0.6s cubic-bezier(0.16, 1, 0.3, 1) both;
    animation-delay: calc(var(--i, 0) * 45ms + 120ms);
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding-top: 36px;
  }
  .hero .lead {
    margin-bottom: 0;
    text-wrap: balance;
  }
  .logo {
    width: 76px;
    height: 76px;
    margin-bottom: 22px;
    overflow: visible;
  }
  .logo path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .logo .sheet {
    stroke: var(--accent);
    stroke-width: 0.9;
    stroke-dasharray: 60;
    stroke-dashoffset: 60;
    animation:
      draw 1s cubic-bezier(0.65, 0, 0.35, 1) 0.15s forwards,
      fill-in 0.5s ease-out 0.95s forwards;
  }
  .logo .fold,
  .logo .lines {
    stroke: var(--on-accent);
    stroke-width: 1.2;
    opacity: 0;
    animation: fade 0.4s ease-out 1.15s forwards;
  }
  .done {
    width: 64px;
    height: 64px;
    margin-bottom: 20px;
  }
  .done .ring {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2.5;
    stroke-dasharray: 145;
    stroke-dashoffset: 145;
    transform: rotate(-90deg);
    transform-origin: center;
    animation: draw 0.7s cubic-bezier(0.65, 0, 0.35, 1) 0.15s forwards;
  }
  .done .check-mark {
    fill: none;
    stroke: var(--accent);
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 32;
    stroke-dashoffset: 32;
    animation: draw 0.45s cubic-bezier(0.65, 0, 0.35, 1) 0.75s forwards;
  }

  /* Theme cards: small sketches of the app in each theme's own colours. */
  .themes {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 12px;
  }
  .theme,
  .accent,
  .zoom {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 0;
    border: 0;
    background: none;
    cursor: default;
  }
  .mock {
    display: flex;
    width: 100%;
    aspect-ratio: 4 / 3;
    border-radius: 6px;
    overflow: hidden;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.12);
    transition:
      transform 0.25s cubic-bezier(0.16, 1, 0.3, 1),
      box-shadow 0.2s;
  }
  .theme:hover .mock {
    transform: translateY(-2px);
  }
  .theme.on .mock {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--fg-strong);
  }
  .mini {
    position: relative;
    flex: 1;
    display: grid;
    grid-template: 14% 1fr / 12% 22% 1fr;
    background: var(--canvas);
  }
  .split .mini + .mini {
    border-left: 1px solid rgb(0 0 0 / 0.15);
  }
  .mini i {
    display: block;
  }
  .mini .bar {
    grid-column: 1 / -1;
    background: var(--chrome);
    border-bottom: 1px solid var(--border);
  }
  .mini .rail {
    background: var(--chrome);
    border-right: 1px solid var(--border);
  }
  .mini .side {
    background: var(--panel);
  }
  .mini .canvas {
    display: grid;
    place-items: start center;
    padding-top: 12%;
  }
  .mini .page {
    width: 58%;
    aspect-ratio: 3 / 4;
    background: #fff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.2);
  }

  .accents {
    display: flex;
    gap: 28px;
  }
  .dot {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .accent:hover .dot {
    transform: scale(1.06);
  }
  .accent.on .dot {
    transform: scale(1.1);
    box-shadow:
      0 0 0 3px var(--bg),
      0 0 0 5px var(--fg-strong);
  }
  .dot svg {
    width: 22px;
    height: 22px;
  }
  .tick {
    fill: none;
    stroke: var(--on-accent);
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 16;
    stroke-dashoffset: 16;
    animation: draw 0.35s cubic-bezier(0.65, 0, 0.35, 1) forwards;
  }
  .sample {
    display: flex;
    align-items: center;
    gap: 24px;
    margin-top: 30px;
    padding: 16px 18px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--panel);
    pointer-events: none;
  }
  .thumb {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 46px;
    height: 60px;
    padding: 8px 7px;
    background: #fff;
    border-radius: 2px;
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .thumb i {
    height: 2px;
    background: #c9cdd4;
  }
  .thumb i:last-child {
    width: 60%;
  }
  .controls {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
  .controls label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
  }
  .controls input {
    margin: 0;
  }
  .fake-btn {
    padding: 4px 14px;
    border-radius: 4px;
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 500;
    font-size: 12.5px;
  }

  .field {
    width: 100%;
    max-width: 340px;
    padding: 9px 11px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--fg-strong);
    font-size: 15px;
  }
  .field:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
    border-color: transparent;
  }

  /* Zoom choices: a frame (the window) with a page sized as that zoom would size it. */
  .zooms {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
    margin-bottom: 20px;
  }
  .zooms.two {
    grid-template-columns: repeat(2, 1fr);
  }
  .frame.icon {
    color: var(--muted);
  }
  .zoom.on .frame.icon {
    color: var(--accent);
  }
  .zoom {
    align-items: flex-start;
    gap: 2px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
    text-align: left;
    transition: border-color 0.15s;
  }
  .zoom:hover {
    border-color: var(--border-strong);
  }
  .zoom.on {
    border-color: var(--fg-strong);
    box-shadow: inset 0 0 0 1px var(--fg-strong);
  }
  .zoom small {
    color: var(--muted);
    font-size: 11.5px;
    line-height: 1.35;
  }
  .frame {
    display: grid;
    place-items: center;
    width: 100%;
    height: 54px;
    margin-bottom: 8px;
    border-radius: 3px;
    background: var(--canvas);
    overflow: hidden;
  }
  .frame i {
    display: block;
    background: #fff;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.2);
    transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .frame[data-zoom='fit_width'] {
    place-items: start center;
  }
  .frame[data-zoom='fit_width'] i {
    width: 86%;
    height: 120%;
    margin-top: 4px;
  }
  .frame[data-zoom='fit_page'] i {
    height: 84%;
    aspect-ratio: 3 / 4;
  }
  .frame[data-zoom='100'] i {
    height: 64%;
    aspect-ratio: 3 / 4;
  }
  .zoom.on .frame i {
    transform: scale(1.04);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .check input {
    margin: 0;
  }

  footer {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 12px;
    padding: 14px 20px;
    border-top: 1px solid var(--border);
    background: var(--panel);
  }
  .right {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  footer button {
    padding: 6px 16px;
    border-radius: 4px;
    font-weight: 500;
    cursor: default;
  }
  .primary {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--on-accent);
    transition: transform 0.15s;
  }
  .primary:active {
    transform: scale(0.97);
  }
  .secondary {
    border: 1px solid var(--input-border);
    background: var(--bg);
    color: var(--fg-strong);
  }
  .quiet {
    border: 0;
    background: none;
    color: var(--muted);
    padding-inline: 8px;
  }
  .quiet:hover {
    color: var(--fg-strong);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  /* Progress: dots, the current one solid. Only opacity and scale change. */
  .dots {
    display: flex;
    gap: 7px;
  }
  .dots.gone {
    opacity: 0;
    transition: opacity 0.3s;
  }
  .dots i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--fg-strong);
    opacity: 0.18;
    transition:
      opacity 0.3s,
      transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .dots i.past {
    opacity: 0.45;
  }
  .dots i.on {
    opacity: 1;
    transform: scale(1.35);
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes lift {
    from {
      opacity: 0;
      transform: translateY(16px) scale(0.97);
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
  @keyframes draw {
    to {
      stroke-dashoffset: 0;
    }
  }
  @keyframes fill-in {
    to {
      fill: var(--accent);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .scrim,
    .card,
    .st,
    .logo path,
    .done path,
    .done circle,
    .tick {
      animation-duration: 1ms !important;
      animation-delay: 0s !important;
    }
  }
</style>
