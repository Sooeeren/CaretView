// Back and forward through the places a reader jumped from (links, bookmarks, search
// hits, thumbnails, typed page numbers), like a browser. Scrolling isn't a jump.

/** A reading position that survives zoom changes: a page and how far down it the view starts. */
export interface Spot {
  page: number;
  /** 0 = top of the page at the top of the view, 1 = its bottom. */
  frac: number;
}

const MAX = 100;
const same = (a: Spot, b: Spot) => a.page === b.page && Math.abs(a.frac - b.frac) < 0.05;

export class NavHistory {
  private back: Spot[] = [];
  private forward: Spot[] = [];

  get canBack() {
    return this.back.length > 0;
  }
  get canForward() {
    return this.forward.length > 0;
  }

  /** Call before a jump with where the view is now. A new jump clears the forward list. */
  record(here: Spot) {
    const last = this.back.at(-1);
    if (!last || !same(last, here)) this.back.push(here);
    if (this.back.length > MAX) this.back.shift();
    this.forward = [];
  }

  /** Where to go back to, given where the view is now; null at the start. */
  goBack(here: Spot): Spot | null {
    const to = this.back.pop();
    if (!to) return null;
    this.forward.push(here);
    return to;
  }

  goForward(here: Spot): Spot | null {
    const to = this.forward.pop();
    if (!to) return null;
    this.back.push(here);
    return to;
  }

  /** Pages were moved or removed: positions no longer mean the same place. */
  clear() {
    this.back = [];
    this.forward = [];
  }
}
