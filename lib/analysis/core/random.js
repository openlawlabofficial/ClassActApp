/**
 * Seeded pseudo-random numbers. Every stochastic step in the engine (sampling,
 * initialisation, bootstrap, forests, projections) draws from one of these,
 * so a request with the same seed reproduces the same result.
 *
 * `fork(label)` derives an independent stream from the parent seed and a
 * label, so adding a new consumer never shifts the numbers other consumers
 * receive.
 */
import { cyrb53 } from './hash.js';

/** sfc32: small, fast, passes PractRand; 128-bit state. */
function sfc32(a, b, c, d) {
  return function next() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** Normalises a seed (number or string) to a string key. */
export function seedKey(seed) {
  if (seed === undefined || seed === null || seed === '') return 'classact';
  return String(seed);
}

/**
 * @param {string|number} [seed]
 * @returns {Rng}
 */
export function createRng(seed) {
  const key = seedKey(seed);
  const next = sfc32(cyrb53(key, 11), cyrb53(key, 23), cyrb53(key, 37), cyrb53(key, 53));
  // Discard the first outputs: sfc32 needs a few rounds to mix weak seeds.
  for (let i = 0; i < 15; i += 1) next();
  let spareNormal = null;

  const rng = {
    seed: key,
    /** Uniform in [0, 1). */
    next,
    /** Uniform integer in [0, n). */
    int(n) {
      return Math.floor(next() * n);
    },
    /** Uniform in [min, max). */
    uniform(min, max) {
      return min + (max - min) * next();
    },
    /** Standard normal (Marsaglia polar method). */
    normal() {
      if (spareNormal !== null) {
        const value = spareNormal;
        spareNormal = null;
        return value;
      }
      let u;
      let v;
      let s;
      do {
        u = next() * 2 - 1;
        v = next() * 2 - 1;
        s = u * u + v * v;
      } while (s >= 1 || s === 0);
      const mul = Math.sqrt((-2 * Math.log(s)) / s);
      spareNormal = v * mul;
      return u * mul;
    },
    /** Fisher–Yates shuffle of a copy. */
    shuffle(items) {
      const out = Array.from(items);
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
      }
      return out;
    },
    /** k distinct indices from [0, n), in ascending order. */
    sampleIndices(n, k) {
      if (k >= n) return Array.from({ length: n }, (_, i) => i);
      // Floyd's algorithm: O(k) draws, no full permutation.
      const chosen = new Set();
      for (let j = n - k; j < n; j += 1) {
        const t = Math.floor(next() * (j + 1));
        chosen.add(chosen.has(t) ? j : t);
      }
      return [...chosen].sort((a, b) => a - b);
    },
    /** n indices drawn with replacement from [0, n) (a bootstrap resample). */
    bootstrapIndices(n) {
      const out = new Int32Array(n);
      for (let i = 0; i < n; i += 1) out[i] = Math.floor(next() * n);
      return out;
    },
    /** An independent stream for a named consumer. */
    fork(label) {
      return createRng(`${key}/${label}`);
    },
  };
  return rng;
}

/**
 * @typedef {object} Rng
 * @property {string} seed
 * @property {() => number} next
 * @property {(n: number) => number} int
 * @property {(min: number, max: number) => number} uniform
 * @property {() => number} normal
 * @property {<T>(items: Iterable<T>) => T[]} shuffle
 * @property {(n: number, k: number) => number[]} sampleIndices
 * @property {(n: number) => Int32Array} bootstrapIndices
 * @property {(label: string) => Rng} fork
 */
