'use strict';
/** Minimal localStorage stand-in. `quota` (chars) makes setItem throw like a full browser store. */
class MemoryStorage {
  constructor(initial = {}, quota = Infinity) {
    this.map = new Map(Object.entries(initial));
    this.quota = quota;
  }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    const size = [...this.map].reduce((s, [kk, vv]) => s + (kk === k ? 0 : kk.length + vv.length), 0) + k.length + String(v).length;
    if (size > this.quota) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
  snapshot() { return Object.fromEntries(this.map); }
}
module.exports = { MemoryStorage };
