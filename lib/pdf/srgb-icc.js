/**
 * A compact sRGB ICC profile (version 2.1, display class), built here
 * rather than shipped as a file. PDF/A needs one as the output intent of
 * any file that paints in device RGB, as every PDF ClassAct writes does.
 *
 * The colorants are the sRGB primaries adapted to the D50 profile
 * connection space (Bradford), and each channel's tone curve samples the
 * sRGB transfer function (IEC 61966-2-1) at 1024 points.
 */

const D65_WHITE = [0.9505, 1.0, 1.0891];
const D50_ILLUMINANT = [0.9642, 1.0, 0.8249];
const COLORANTS = { rXYZ: [0.4361, 0.2225, 0.0139], gXYZ: [0.3851, 0.7169, 0.0971], bXYZ: [0.1431, 0.0606, 0.7141] };
export const SRGB_PROFILE_NAME = 'sRGB IEC61966-2.1';

const ascii = (text) => Array.from(String(text), (char) => char.charCodeAt(0) & 0x7f);

function writer(length) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  return { bytes, view };
}

const s15Fixed16 = (value) => Math.round(value * 65536) | 0;

function xyzTag(values) {
  const { bytes, view } = writer(20);
  bytes.set(ascii('XYZ '), 0);
  values.forEach((value, index) => view.setInt32(8 + index * 4, s15Fixed16(value)));
  return bytes;
}

function curveTag(points = 1024) {
  const { bytes, view } = writer(12 + points * 2);
  bytes.set(ascii('curv'), 0);
  view.setUint32(8, points);
  for (let index = 0; index < points; index += 1) {
    const x = index / (points - 1);
    const y = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    view.setUint16(12 + index * 2, Math.round(y * 65535));
  }
  return bytes;
}

function textTag(text) {
  const chars = ascii(text);
  const { bytes } = writer(8 + chars.length + 1);
  bytes.set(ascii('text'), 0);
  bytes.set(chars, 8);
  return bytes;
}

function descriptionTag(text) {
  const chars = ascii(text);
  // signature, reserved, ASCII count and string (with its NUL), Unicode
  // language and count, ScriptCode code, count and 67 filler bytes.
  const { bytes, view } = writer(12 + chars.length + 1 + 8 + 3 + 67);
  bytes.set(ascii('desc'), 0);
  view.setUint32(8, chars.length + 1);
  bytes.set(chars, 12);
  return bytes;
}

let cached = null;

/** The profile's bytes (the same array each call; do not modify it). */
export function srgbIccProfile() {
  if (cached) return cached;
  const trc = curveTag();
  const tags = [
    ['desc', descriptionTag(SRGB_PROFILE_NAME)],
    ['cprt', textTag('No copyright. Written by ClassAct from the published sRGB parameters.')],
    ['wtpt', xyzTag(D65_WHITE)],
    ['rXYZ', xyzTag(COLORANTS.rXYZ)],
    ['gXYZ', xyzTag(COLORANTS.gXYZ)],
    ['bXYZ', xyzTag(COLORANTS.bXYZ)],
    ['rTRC', trc],
    ['gTRC', trc],
    ['bTRC', trc],
  ];
  const align = (value) => (value + 3) & ~3;
  const tableStart = 128;
  let offset = align(tableStart + 4 + tags.length * 12);
  const placed = new Map();
  const entries = tags.map(([signature, data]) => {
    if (!placed.has(data)) {
      placed.set(data, offset);
      offset = align(offset + data.length);
    }
    return { signature, data, offset: placed.get(data) };
  });
  const size = offset;
  const { bytes, view } = writer(size);
  view.setUint32(0, size);
  view.setUint32(8, 0x02100000); // version 2.1.0
  bytes.set(ascii('mntr'), 12);
  bytes.set(ascii('RGB '), 16);
  bytes.set(ascii('XYZ '), 20);
  [2026, 1, 1, 0, 0, 0].forEach((value, index) => view.setUint16(24 + index * 2, value));
  bytes.set(ascii('acsp'), 36);
  view.setUint32(64, 0); // perceptual
  D50_ILLUMINANT.forEach((value, index) => view.setInt32(68 + index * 4, s15Fixed16(value)));
  view.setUint32(tableStart, entries.length);
  entries.forEach((entry, index) => {
    const at = tableStart + 4 + index * 12;
    bytes.set(ascii(entry.signature), at);
    view.setUint32(at + 4, entry.offset);
    view.setUint32(at + 8, entry.data.length);
  });
  placed.forEach((at, data) => bytes.set(data, at));
  cached = bytes;
  return bytes;
}
