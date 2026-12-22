import { afterEach, expect, it, vi } from 'vitest';
import { onBack } from './back';

// Only what back.ts touches, as the tests run without a browser.
const page = (dialogs: object[]) => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('document', { activeElement: null, querySelectorAll: () => dialogs });
};
afterEach(() => vi.unstubAllGlobals());

it('closes one thing at a time, and says when nothing is left', () => {
  page([]);
  const open = ['menu', 'panel'];
  const off = onBack([() => open[0] === 'menu' && !!open.shift(), () => open[0] === 'panel' && !!open.shift()]);
  expect(window.__caretviewBack!()).toBe(true);
  expect(open).toEqual(['panel']);
  expect(window.__caretviewBack!()).toBe(true);
  expect(window.__caretviewBack!()).toBe(false);
  off();
  expect(window.__caretviewBack).toBeUndefined();
});

it('closes a dialog first, unless the dialog keeps itself open', () => {
  const close = vi.fn();
  page([{ contains: () => false, dispatchEvent: () => true, close }]);
  const step = vi.fn(() => true);
  onBack([step]);
  expect(window.__caretviewBack!()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  page([{ contains: () => false, dispatchEvent: () => false, close }]);
  onBack([step]);
  expect(window.__caretviewBack!()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  expect(step).not.toHaveBeenCalled();
});
