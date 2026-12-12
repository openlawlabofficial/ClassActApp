/**
 * Canonical encoding shared by the device (renderer) and the native
 * collaboration runtime. Two equal values always encode to the same string,
 * whatever the order their keys were written in, so values can be compared
 * and hashed the same way on every device.
 */

/** JSON with sorted object keys; `undefined` members are left out as JSON does. */
export function canonicalJson(value) {
  return JSON.stringify(sortValue(value));
}

function sortValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : sortValue(item)));
  if (ArrayBuffer.isView(value)) return { $bytes: bytesToBase64(value) };
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined || typeof value[key] === 'function') continue;
    result[key] = sortValue(value[key]);
  }
  return result;
}

/** Whether two values are the same once encoded. */
export function sameValue(a, b) {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * A fast 53-bit string hash (cyrb53), as 14 hex digits. Used only to notice
 * that a value changed; it is never relied on for security.
 */
export function hashString(text, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return value.toString(16).padStart(14, '0');
}

/** Hash of a value's canonical encoding ('-' for a value that is absent). */
export function hashValue(value) {
  return value === undefined ? '-' : hashString(canonicalJson(value));
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 without depending on Buffer or btoa, so it runs in Node, browsers and workers. */
export function bytesToBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  let output = '';
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const n = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    output += BASE64[(n >> 18) & 63] + BASE64[(n >> 12) & 63] + BASE64[(n >> 6) & 63] + BASE64[n & 63];
  }
  const rest = bytes.length - index;
  if (rest === 1) {
    const n = bytes[index] << 16;
    output += `${BASE64[(n >> 18) & 63]}${BASE64[(n >> 12) & 63]}==`;
  } else if (rest === 2) {
    const n = (bytes[index] << 16) | (bytes[index + 1] << 8);
    output += `${BASE64[(n >> 18) & 63]}${BASE64[(n >> 12) & 63]}${BASE64[(n >> 6) & 63]}=`;
  }
  return output;
}

const LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64.length; index += 1) table[BASE64.charCodeAt(index)] = index;
  table['-'.charCodeAt(0)] = 62;
  table['_'.charCodeAt(0)] = 63;
  return table;
})();

export function base64ToBytes(text) {
  const clean = String(text || '').replace(/[^A-Za-z0-9+/\-_]/g, '');
  const length = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(length);
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (let index = 0; index < clean.length; index += 1) {
    const value = LOOKUP[clean.charCodeAt(index)];
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (offset < length) bytes[offset++] = (buffer >> bits) & 0xff;
    }
  }
  return offset === length ? bytes : bytes.subarray(0, offset);
}

/** A random 128-bit identifier as 32 hex digits (operation and conflict ids). */
export function randomId() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const OP_ID_PATTERN = /^[0-9a-f]{32}$/;
