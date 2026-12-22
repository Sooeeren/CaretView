import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_ICONS, DEFAULT_APP_ICON, appIconSvg } from './appicon';

describe('app icons', () => {
  it('has a rendered file for every colour', () => {
    for (const { id } of APP_ICONS) for (const ext of ['ico', 'png']) expect(existsSync(`src-tauri/icons/colors/${id}.${ext}`), `${id}.${ext}`).toBe(true);
  });

  it('is in step with the list on the Rust side', () => {
    const list = /const ICONS[^=]*=\s*\[([^\]]*)\]/.exec(readFileSync('src-tauri/src/appicon.rs', 'utf8'))![1];
    expect([...list.matchAll(/"(\w+)"/g)].map((m) => m[1])).toEqual(APP_ICONS.map((i) => i.id));
  });

  it('gives every colour its own tile', () => {
    expect(new Set(APP_ICONS.map((i) => i.tile)).size).toBe(APP_ICONS.length);
  });

  it('keeps the source drawing up to date with the default', () => {
    const source = readFileSync('src-tauri/icons/source/caretview.svg', 'utf8').replace(/\r\n/g, '\n');
    expect(source).toBe(appIconSvg(DEFAULT_APP_ICON));
  });
});
