// TEMPORARY: records which input events the webview delivers during a touchpad pinch,
// to temp/pdfreader-events.log. Removed once pinch zoom is understood.
import { invoke } from '@tauri-apps/api/core';

export function startEventLog() {
  const send = (s: string) => void invoke('debug_log', { line: `${Date.now() % 100000} ${s}` });
  const t = (e: Event) => (e.target instanceof Element ? e.target.tagName + '.' + String(e.target.className).slice(0, 20) : '?');
  window.addEventListener('wheel', (e) => send(`wheel ctrl=${e.ctrlKey} dx=${e.deltaX.toFixed(1)} dy=${e.deltaY.toFixed(1)} mode=${e.deltaMode} ${t(e)}`), { capture: true, passive: true });
  for (const n of ['gesturestart', 'gesturechange', 'gestureend', 'touchstart', 'pointerdown'])
    window.addEventListener(n, (e) => send(`${n} ${(e as PointerEvent).pointerType ?? ''} ${t(e)}`), { capture: true, passive: true });
  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => send(`visualViewport scale=${vv.scale} w=${vv.width}`));
  let dpr = devicePixelRatio;
  setInterval(() => devicePixelRatio !== dpr && send(`dpr ${dpr} -> ${(dpr = devicePixelRatio)}`), 200);
  send(`started ua=${navigator.userAgent.slice(-40)} dpr=${dpr}`);
}
