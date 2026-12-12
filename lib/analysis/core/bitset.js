/**
 * Fixed-size bit sets over row indices. Used as the vertical representation
 * of items and patterns: the rows a characteristic or combination covers.
 */

const popcnt = (v) => {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export class BitSet {
  /** @param {number} size */
  constructor(size, words) {
    this.size = size;
    this.words = words || new Uint32Array((size + 31) >>> 5);
  }

  static fromIndices(size, indices) {
    const set = new BitSet(size);
    for (const i of indices) set.add(i);
    return set;
  }

  static full(size) {
    const set = new BitSet(size);
    set.words.fill(0xffffffff);
    const extra = set.words.length * 32 - size;
    if (extra > 0) set.words[set.words.length - 1] >>>= extra;
    return set;
  }

  add(i) {
    this.words[i >>> 5] |= 1 << (i & 31);
  }

  has(i) {
    return (this.words[i >>> 5] & (1 << (i & 31))) !== 0;
  }

  count() {
    let total = 0;
    const { words } = this;
    for (let i = 0; i < words.length; i += 1) total += popcnt(words[i]);
    return total;
  }

  and(other) {
    const out = new Uint32Array(this.words.length);
    for (let i = 0; i < out.length; i += 1) out[i] = this.words[i] & other.words[i];
    return new BitSet(this.size, out);
  }

  andCount(other) {
    let total = 0;
    for (let i = 0; i < this.words.length; i += 1) total += popcnt(this.words[i] & other.words[i]);
    return total;
  }

  or(other) {
    const out = new Uint32Array(this.words.length);
    for (let i = 0; i < out.length; i += 1) out[i] = this.words[i] | other.words[i];
    return new BitSet(this.size, out);
  }

  andNot(other) {
    const out = new Uint32Array(this.words.length);
    for (let i = 0; i < out.length; i += 1) out[i] = this.words[i] & ~other.words[i];
    return new BitSet(this.size, out);
  }

  clone() {
    return new BitSet(this.size, this.words.slice());
  }

  /** Row indices in ascending order. */
  toArray() {
    const out = [];
    const { words } = this;
    for (let w = 0; w < words.length; w += 1) {
      let word = words[w];
      while (word !== 0) {
        const t = word & -word;
        out.push((w << 5) + (31 - Math.clz32(t)));
        word ^= t;
      }
    }
    return out;
  }

  /** Jaccard similarity of two sets. */
  jaccard(other) {
    let inter = 0;
    let union = 0;
    for (let i = 0; i < this.words.length; i += 1) {
      inter += popcnt(this.words[i] & other.words[i]);
      union += popcnt(this.words[i] | other.words[i]);
    }
    return union === 0 ? 0 : inter / union;
  }
}
