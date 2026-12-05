// LRU cache of rendered page bitmaps, bounded by memory rather than entry count.

export interface CacheEntry {
  bitmap: ImageBitmap;
  /** Device pixels per PDF point the bitmap was rendered at. */
  scale: number;
}

export class BitmapCache<K = number> {
  private map = new Map<K, CacheEntry>();
  private bytes = 0;

  constructor(private limitBytes: number) {}

  /** Look up without changing LRU order. */
  peek(page: K) {
    return this.map.get(page);
  }

  /** Mark as recently used. */
  touch(page: K) {
    const e = this.map.get(page);
    if (e) {
      this.map.delete(page);
      this.map.set(page, e);
    }
  }

  set(page: K, bitmap: ImageBitmap, scale: number) {
    this.delete(page);
    this.map.set(page, { bitmap, scale });
    this.bytes += size(bitmap);
    this.evict(page);
  }

  /** Change the budget (from Preferences); a smaller one frees memory at once. */
  setLimit(limitBytes: number) {
    this.limitBytes = limitBytes;
    this.evict();
  }

  get usedBytes() {
    return this.bytes;
  }

  /** Evict least recently used until within budget, but never the entry just added. */
  private evict(keep?: K) {
    for (const [key, e] of this.map) {
      if (this.bytes <= this.limitBytes || key === keep) break;
      this.map.delete(key);
      this.bytes -= size(e.bitmap);
      e.bitmap.close();
    }
  }

  delete(page: K) {
    const e = this.map.get(page);
    if (!e) return;
    this.map.delete(page);
    this.bytes -= size(e.bitmap);
    e.bitmap.close();
  }

  /** Drop every entry whose key matches. */
  deleteWhere(match: (key: K) => boolean) {
    for (const key of [...this.map.keys()]) if (match(key)) this.delete(key);
  }

  clear() {
    for (const e of this.map.values()) e.bitmap.close();
    this.map.clear();
    this.bytes = 0;
  }
}

const size = (b: ImageBitmap) => b.width * b.height * 4;
