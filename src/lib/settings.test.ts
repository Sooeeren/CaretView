import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, effectiveAuthor, memoryFactor, parseSettings, zoomFor } from './settings.svelte';

describe('settings', () => {
  it('falls back to the defaults for missing or broken storage', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('null')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and drops unknown ones', () => {
    const s = parseSettings(
      JSON.stringify({ authorName: 'Ada', defaultZoom: 'fit_page', rememberPosition: false, restoreTabs: false, memory: 'high', appIcon: 'violet', extra: 1 }),
    );
    expect(s).toEqual({ authorName: 'Ada', defaultZoom: 'fit_page', rememberPosition: false, restoreTabs: false, memory: 'high', updateChecks: 'unasked', appIcon: 'violet' });
    const bad = parseSettings(JSON.stringify({ authorName: 7, defaultZoom: '999', rememberPosition: 'yes', restoreTabs: 1, memory: 'huge', appIcon: '../red' }));
    expect(bad).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps update checks off until the user has been asked', () => {
    // Nothing goes over the network unless the user said yes.
    expect(DEFAULT_SETTINGS.updateChecks).toBe('unasked');
    expect(parseSettings(JSON.stringify({ updateChecks: 'on' })).updateChecks).toBe('on');
    expect(parseSettings(JSON.stringify({ updateChecks: 'off' })).updateChecks).toBe('off');
    expect(parseSettings(JSON.stringify({ updateChecks: true })).updateChecks).toBe('unasked');
  });

  it('uses the account name when no author is set', () => {
    expect(effectiveAuthor({ ...DEFAULT_SETTINGS, authorName: '  ' }, 'soeren')).toBe('soeren');
    expect(effectiveAuthor({ ...DEFAULT_SETTINGS, authorName: ' Ada ' }, 'soeren')).toBe('Ada');
  });

  it('turns the zoom choice into a fit mode or a scale', () => {
    expect(zoomFor('fit_width')).toEqual({ fit: 'width' });
    expect(zoomFor('fit_page')).toEqual({ fit: 'page' });
    expect(zoomFor('125')).toEqual({ zoom: 1.25 });
  });

  it('scales memory', () => {
    expect(memoryFactor('low')).toBe(0.5);
    expect(memoryFactor('high')).toBe(1.5);
  });

  it('cuts a long author name by characters, never inside a surrogate pair', () => {
    const name = 'a'.repeat(99) + '\u{1F600}' + 'b';
    const got = parseSettings(JSON.stringify({ authorName: name })).authorName;
    expect(got).toBe('a'.repeat(99) + '\u{1F600}');
    expect(got.isWellFormed()).toBe(true);
  });
});
