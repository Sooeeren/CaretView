import { describe, expect, it } from 'vitest';
import { NavHistory } from './navhistory';

const at = (page: number, frac = 0) => ({ page, frac });

describe('NavHistory', () => {
  it('goes back and forward like a browser', () => {
    const h = new NavHistory();
    expect(h.goBack(at(0))).toBeNull();
    h.record(at(0)); // jump 0 -> 10
    h.record(at(10)); // jump 10 -> 20
    expect(h.goBack(at(20))).toEqual(at(10));
    expect(h.goBack(at(10))).toEqual(at(0));
    expect(h.canBack).toBe(false);
    expect(h.goForward(at(0))).toEqual(at(10));
    expect(h.goForward(at(10))).toEqual(at(20));
    expect(h.canForward).toBe(false);
  });

  it('drops the forward list on a new jump', () => {
    const h = new NavHistory();
    h.record(at(0));
    h.goBack(at(5));
    expect(h.canForward).toBe(true);
    h.record(at(0));
    expect(h.canForward).toBe(false);
  });

  it('does not record the same place twice in a row', () => {
    const h = new NavHistory();
    h.record(at(3, 0.5));
    h.record(at(3, 0.51));
    expect(h.goBack(at(9))).toEqual(at(3, 0.5));
    expect(h.canBack).toBe(false);
  });
});
