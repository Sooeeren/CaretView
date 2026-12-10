// Retakes the README screenshots in docs/screenshots.
//
//   npm run dev                      (in another terminal; the app at http://localhost:1420)
//   node scripts/screenshots.mjs
//
// Drives a headless Chrome over the DevTools protocol (Node's built-in WebSocket, no extra
// packages): prints a demo document to PDF, opens it in the app, sets up each scene with
// real mouse and key events, and saves 1920 x 1200 screenshots. The hero shot is then placed
// as a window on the backdrop in hero-backdrop.html. Set CHROME to use another browser.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'docs', 'screenshots');
const APP = process.env.APP_URL ?? 'http://localhost:1420/';
const CHROME =
  process.env.CHROME ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) =>
    existsSync(p),
  );
// 1440 x 900 CSS pixels at 4/3 gives 1920 x 1200 images with crisp text.
const VIEW = { width: 1440, height: 900, deviceScaleFactor: 4 / 3, mobile: false };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Chrome and the DevTools protocol -----------------------------------------------------

async function launch() {
  if (!CHROME) throw new Error('No Chrome or Edge found: set CHROME to its path');
  const profile = mkdtempSync(join(tmpdir(), 'caretview-shots-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--force-color-profile=srgb', 'about:blank'], {
    stdio: 'ignore',
  });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let next = 1;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    // Reloading with unsaved marks asks "Leave site?": always leave.
    if (msg.method === 'Page.javascriptDialogOpening') {
      ws.send(JSON.stringify({ id: next++, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
      return;
    }
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.error) w.reject(new Error(msg.error.message));
    else w.resolve(msg.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const close = () => {
    ws.close();
    proc.kill();
    // Chrome may hold the profile a moment after it is told to quit.
    setTimeout(() => rmSync(profile, { recursive: true, force: true }), 1500);
  };
  return { send, close };
}

function page(send) {
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, what, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await evaluate(expression)) return;
    throw new Error(`Timed out waiting for ${what}`);
  };
  const mouse = (type, x, y, clickCount = 1) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
  return {
    evaluate,
    until,
    async goto(url) {
      await send('Page.navigate', { url });
      // Wait for the new document: right after navigating, the old one may still answer.
      await until(`location.href.startsWith(${JSON.stringify(url.split('#')[0])}) && document.readyState === 'complete'`, 'the page to load');
    },
    async click(x, y, count = 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (let c = 1; c <= count; c++) {
        await mouse('mousePressed', x, y, c);
        await mouse('mouseReleased', x, y, c);
      }
    },
    async drag(x1, y1, x2, y2) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
      await mouse('mousePressed', x1, y1);
      for (let i = 1; i <= 12; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12, button: 'left', buttons: 1 });
      await mouse('mouseReleased', x2, y2);
    },
    async key(key, modifiers = 0) {
      const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
      const text = key.length === 1 && !modifiers ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text, modifiers, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : key === 'Enter' ? 13 : key === 'Escape' ? 27 : 0 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
    },
    type: (text) => send('Input.insertText', { text }),
    /** Saves a screenshot to `file`, or returns it as base64 when there is none. */
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      if (!file) return r.data;
      writeFileSync(file, Buffer.from(r.data, 'base64'));
      console.log('wrote', file.replace(ROOT, ''));
    },
  };
}

// ---- the demo document -----------------------------------------------------------------------

/** Prints docs/screenshots/demo.html to PDF; returns the bytes and where the marked phrases are. */
async function demoPdf(send, p) {
  await send('Emulation.setDeviceMetricsOverride', { width: 794, height: 1123, deviceScaleFactor: 1, mobile: false });
  await p.goto(new URL('../docs/screenshots/demo.html', import.meta.url).href);
  await p.until('document.fonts.status === "loaded"', 'fonts');
  // Where each marked phrase sits, as fractions of its page, for dragging over it in the app.
  const marks = await p.evaluate(`[...document.querySelectorAll('[data-mark]')].map((el) => {
    // A phrase may wrap: start on its first line box, end on its last.
    const lines = el.getClientRects();
    const a = lines[0];
    const b = lines[lines.length - 1];
    const sheet = el.closest('.sheet').getBoundingClientRect();
    const page = [...document.querySelectorAll('.sheet')].indexOf(el.closest('.sheet'));
    const fx = (x) => (x - sheet.left) / sheet.width;
    const fy = (r) => (r.top + r.height / 2 - sheet.top) / sheet.height;
    return { name: el.dataset.mark, page, x1: fx(a.left), y1: fy(a), x2: fx(b.right), y2: fy(b) };
  })`);
  const { data } = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, generateDocumentOutline: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
  return { pdf: data, marks: Object.fromEntries(marks.map((m) => [m.name, m])) };
}

// ---- scenes ------------------------------------------------------------------------------------

async function openApp(send, p, pdf, { theme = 'paper', panel = 'open' } = {}) {
  await send('Emulation.setDeviceMetricsOverride', VIEW);
  await p.goto(APP);
  await p.evaluate(`(() => {
    localStorage.clear();
    localStorage.setItem('pdfreader.setupDone', '1');
    localStorage.setItem('pdfreader.editTextNotice', 'accepted');
    localStorage.setItem('pdfreader.theme', ${JSON.stringify(theme)});
    localStorage.setItem('pdfreader.sidePanel', ${JSON.stringify(panel)});
    localStorage.setItem('pdfreader.settings', JSON.stringify({ defaultZoom: '100' }));
  })()`);
  await p.goto(APP);
  await p.until(`!!document.querySelector('input[type=file][accept^="application/pdf"]')`, 'the app');
  await p.evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(pdf)}), (c) => c.charCodeAt(0));
    const input = document.querySelector('input[type=file][accept^="application/pdf"]');
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'The Quiet Mechanics of Tides.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await p.until(`document.querySelectorAll('.page canvas').length > 0`, 'the document');
  await sleep(2500); // tiles and thumbnails
}

/** Screen position of a point given as fractions of page `n`. */
const at = (p, n, fx, fy) =>
  p.evaluate(`(() => {
    const r = document.querySelectorAll('.page')[${n}].getBoundingClientRect();
    return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} };
  })()`);

const clickButton = (p, label) =>
  p.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)});
    if (!b) throw new Error('No button ' + ${JSON.stringify(label)});
    b.click();
  })()`);

async function highlight(p, m) {
  const a = await at(p, m.page, m.x1 + 0.002, m.y1);
  const b = await at(p, m.page, m.x2 - 0.002, m.y2);
  await p.drag(a.x, a.y, b.x, b.y);
  await sleep(500);
}

async function main() {
  const { send, close } = await launch();
  const p = page(send);
  try {
    await send('Page.enable');
    const { pdf, marks } = await demoPdf(send, p);

    // Hero: the document in the Paper theme with page thumbnails.
    await openApp(send, p, pdf);
    const app = await p.shot();

    // Highlights listed in the Comments panel.
    await p.key('h');
    await sleep(1000); // the tool panel opens and moves the page aside
    for (const name of ['pull', 'wave']) await highlight(p, marks[name]);
    await p.key('Escape');
    await clickButton(p, 'Comments');
    await sleep(800);
    await p.shot(join(OUT, 'markup.png'));

    // The Ink theme, with the outline.
    await openApp(send, p, pdf, { theme: 'ink' });
    await p.key('h');
    await sleep(1000); // the tool panel opens and moves the page aside
    await highlight(p, marks.pull);
    await p.key('Escape');
    await clickButton(p, 'Outline');
    await sleep(800);
    await p.shot(join(OUT, 'dark.png'));

    // Edit Text: rewording the heading, the style panel beside it.
    await openApp(send, p, pdf);
    await p.key('x');
    await sleep(1200);
    const title = await at(p, 0, (marks.title.x1 + marks.title.x2) / 2, marks.title.y1);
    await p.click(title.x, title.y);
    await sleep(600);
    await p.click(title.x, title.y, 2);
    await sleep(800);
    await p.key('End');
    // Only letters the title's embedded font already has, so the edit keeps that font.
    await p.type(' and Moons');
    await sleep(600);
    await p.shot(join(OUT, 'edit-text.png'));

    // The hero: the first shot as a window on the backdrop.
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 990, deviceScaleFactor: 4 / 3, mobile: false });
    await p.goto(new URL('../docs/screenshots/hero-backdrop.html', import.meta.url).href);
    await p.evaluate(`new Promise((r) => { const img = document.getElementById('app'); img.onload = r; img.src = 'data:image/png;base64,${app}'; })`);
    await sleep(300);
    await p.shot(join(OUT, 'hero.png'));
  } finally {
    close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
