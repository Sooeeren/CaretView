// Renders the app icon in every colour from src/lib/appicon.ts:
//
//   node scripts/make-icons.ts
//
// Each colour becomes src-tauri/icons/colors/<id>.ico and .png (bundled with the app, for the
// picker in Preferences). The default colour also becomes the app's own icon set, the source
// drawing and the favicon. The Tauri CLI does the rendering, so there is no extra package.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ICONS, DEFAULT_APP_ICON, appIconSvg } from '../src/lib/appicon.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ICONS = join(ROOT, 'src-tauri', 'icons');
const tauri = (...args: string[]) => execFileSync(process.execPath, [join(ROOT, 'node_modules/@tauri-apps/cli/tauri.js'), 'icon', ...args], { cwd: ROOT, stdio: 'pipe' });

const tmp = mkdtempSync(join(tmpdir(), 'caretview-icons-'));
try {
  mkdirSync(join(ICONS, 'colors'), { recursive: true });
  for (const { id } of APP_ICONS) {
    const svg = join(tmp, `${id}.svg`);
    const out = join(tmp, id);
    writeFileSync(svg, appIconSvg(id));
    tauri(svg, '-o', out);
    copyFileSync(join(out, 'icon.ico'), join(ICONS, 'colors', `${id}.ico`));
    copyFileSync(join(out, '128x128.png'), join(ICONS, 'colors', `${id}.png`));
    if (id === DEFAULT_APP_ICON) {
      // Only the files at the top: the subfolders are for Android and iOS.
      for (const f of readdirSync(out, { withFileTypes: true })) if (f.isFile()) copyFileSync(join(out, f.name), join(ICONS, f.name));
      copyFileSync(svg, join(ICONS, 'source', 'caretview.svg'));
      tauri(svg, '-o', join(tmp, 'extra'), '-p', '1024', '-p', '64');
      copyFileSync(join(tmp, 'extra', '1024x1024.png'), join(ICONS, 'source', 'caretview.png'));
      copyFileSync(join(tmp, 'extra', '64x64.png'), join(ROOT, 'static', 'favicon.png'));
    }
    console.log(id);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
