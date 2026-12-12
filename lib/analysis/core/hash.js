/**
 * Deterministic hashing and canonical serialisation. Used for data versions,
 * cache keys, finding fingerprints and request identities, so the same input
 * always produces the same identifier in every backend.
 */

/**
 * cyrb53: a fast, well-distributed 53-bit string hash (public domain).
 * @param {string} str
 * @param {number} [seed]
 * @returns {number}
 */
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * JSON with sorted object keys, so equal values serialise identically
 * whatever order their keys were created in. Typed arrays become arrays,
 * non-finite numbers become null, undefined members are dropped.
 * @param {unknown} value
 * @returns {string}
 */
export function stableStringify(value) {
  return JSON.stringify(canonicalise(value));
}

function canonicalise(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value)) return Array.from(value, (item) => (Number.isFinite(item) ? item : null));
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value instanceof Map) return canonicalise(Object.fromEntries(value));
  if (value instanceof Set) return [...value].map(canonicalise).sort(compareCanonical);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const item = value[key];
    if (item === undefined || typeof item === 'function') continue;
    out[key] = canonicalise(item);
  }
  return out;
}

function compareCanonical(a, b) {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/**
 * A 106-bit identifier (two independent cyrb53 hashes) in base 36.
 * @param {unknown} value - any JSON-like value; strings are hashed as-is.
 * @returns {string}
 */
export function fingerprint(value) {
  const text = typeof value === 'string' ? value : stableStringify(value);
  return cyrb53(text, 1).toString(36).padStart(11, '0') + cyrb53(text, 2).toString(36).padStart(11, '0');
}

/** A short (53-bit) identifier, for display and low-stakes cache keys. */
export function shortHash(value) {
  const text = typeof value === 'string' ? value : stableStringify(value);
  return cyrb53(text).toString(36);
}
