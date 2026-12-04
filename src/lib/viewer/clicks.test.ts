import { describe, expect, it } from 'vitest';
import { clickCounter } from './clicks';

describe('clickCounter', () => {
  it('counts quick presses in the same spot', () => {
    const count = clickCounter();
    expect(count({ timeStamp: 0, clientX: 10, clientY: 10 })).toBe(1);
    expect(count({ timeStamp: 200, clientX: 12, clientY: 11 })).toBe(2);
    expect(count({ timeStamp: 400, clientX: 12, clientY: 11 })).toBe(3);
  });

  it('starts again after a pause', () => {
    const count = clickCounter();
    count({ timeStamp: 0, clientX: 10, clientY: 10 });
    expect(count({ timeStamp: 900, clientX: 10, clientY: 10 })).toBe(1);
  });

  it('starts again when the pointer moved away', () => {
    const count = clickCounter();
    count({ timeStamp: 0, clientX: 10, clientY: 10 });
    expect(count({ timeStamp: 100, clientX: 60, clientY: 10 })).toBe(1);
  });
});
