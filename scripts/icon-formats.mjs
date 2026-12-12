/**
 * Writes and reads the two icon containers the desktop builds use, from
 * PNG images, with no dependencies:
 *
 *   .ico   Windows: a directory of PNG images (Windows Vista and later).
 *   .icns  macOS: typed PNG entries (OS X 10.7 and later).
 *
 * scripts/generate-icons.mjs renders the ClassAct mark into these files in
 * build/, so electron-builder uses them as they are and never has to
 * convert an icon while packaging.
 */

/** PNG width and height, from the IHDR chunk. */
export function pngSize(png) {
  const bytes = Buffer.from(png);
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('Not a PNG image.');
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** @param {Buffer[]} images square PNGs of up to 256 pixels */
export function encodeIco(images) {
  const entries = images.map((png) => ({ png: Buffer.from(png), ...pngSize(png) }));
  for (const { width, height } of entries) {
    if (width !== height || width > 256) throw new Error(`ICO images must be square and at most 256 pixels (got ${width}x${height}).`);
  }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(entries.length, 4);
  const directory = Buffer.alloc(16 * entries.length);
  let offset = header.length + directory.length;
  entries.forEach(({ png, width }, index) => {
    const at = index * 16;
    directory.writeUInt8(width === 256 ? 0 : width, at); // 0 means 256
    directory.writeUInt8(width === 256 ? 0 : width, at + 1);
    directory.writeUInt8(0, at + 2); // no palette
    directory.writeUInt8(0, at + 3);
    directory.writeUInt16LE(1, at + 4); // colour planes
    directory.writeUInt16LE(32, at + 6); // bits per pixel
    directory.writeUInt32LE(png.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, directory, ...entries.map((entry) => entry.png)]);
}

export function decodeIco(file) {
  const bytes = Buffer.from(file);
  if (bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) throw new Error('Not an ICO file.');
  const count = bytes.readUInt16LE(4);
  return Array.from({ length: count }, (_, index) => {
    const at = 6 + index * 16;
    const size = bytes.readUInt32LE(at + 8);
    const offset = bytes.readUInt32LE(at + 12);
    return { declared: bytes[at] || 256, png: bytes.subarray(offset, offset + size) };
  });
}

/**
 * Entry types by pixel size; "@2x" types are the Retina variant of the
 * half-size icon. https://en.wikipedia.org/wiki/Apple_Icon_Image_format
 *
 * The 16 and 32 pixel images use the classic RGB entries with a separate
 * 8-bit mask (is32 + s8mk, il32 + l8mk): macOS draws PNGs stored as icp4 /
 * icp5 as noise in some places, such as a disk image window's title bar on
 * a non-Retina screen. Everything larger is PNG.
 */
export const ICNS_TYPES = [
  { type: 'is32', mask: 's8mk', pixels: 16, points: 16 },
  { type: 'il32', mask: 'l8mk', pixels: 32, points: 32 },
  { type: 'ic11', pixels: 32, points: 16 },
  { type: 'ic12', pixels: 64, points: 32 },
  { type: 'ic07', pixels: 128, points: 128 },
  { type: 'ic13', pixels: 256, points: 128 },
  { type: 'ic08', pixels: 256, points: 256 },
  { type: 'ic14', pixels: 512, points: 256 },
  { type: 'ic09', pixels: 512, points: 512 },
  { type: 'ic10', pixels: 1024, points: 512 },
];

/**
 * A classic RGB entry and its mask from RGBA pixels: each colour channel in
 * turn, run-length encoded as Apple's format allows (here only literal runs:
 * a count byte n < 128 and the next n + 1 bytes), then the alpha bytes.
 * @returns {{rgb: Buffer, mask: Buffer}}
 */
export function encodeIcnsClassic(rgba, pixels) {
  const count = pixels * pixels;
  if (rgba.length !== count * 4) throw new Error(`Expected ${count} RGBA pixels.`);
  const runs = [];
  for (let channel = 0; channel < 3; channel += 1) {
    for (let start = 0; start < count; start += 128) {
      const length = Math.min(128, count - start);
      runs.push(length - 1);
      for (let index = start; index < start + length; index += 1) runs.push(rgba[index * 4 + channel]);
    }
  }
  const mask = Buffer.alloc(count);
  for (let index = 0; index < count; index += 1) mask[index] = rgba[index * 4 + 3];
  return { rgb: Buffer.from(runs), mask };
}

/** The other way: RGB channels from a classic entry (literal and repeat runs). */
export function decodeIcnsClassic(data, pixels) {
  const count = pixels * pixels;
  const out = Buffer.alloc(count * 3);
  let at = 0;
  for (let channel = 0; channel < 3; channel += 1) {
    for (let index = 0; index < count;) {
      const byte = data[at++];
      if (byte === undefined) throw new Error('Damaged classic ICNS entry.');
      const length = byte < 0x80 ? byte + 1 : byte - 125;
      if (index + length > count) throw new Error('Damaged classic ICNS entry.');
      if (byte < 0x80) {
        for (let n = 0; n < length; n += 1) out[(index++) * 3 + channel] = data[at++];
      } else {
        const value = data[at++];
        for (let n = 0; n < length; n += 1) out[(index++) * 3 + channel] = value;
      }
    }
  }
  return out;
}

/** @param {{type: string, png?: Buffer, data?: Buffer}[]} entries PNG images, or raw data for classic entries */
export function encodeIcns(entries) {
  const chunks = entries.map(({ type, png, data }) => {
    const body = Buffer.from(data ?? png);
    const header = Buffer.alloc(8);
    header.write(type, 0, 'latin1');
    header.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([header, body]);
  });
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'latin1');
  header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

export function decodeIcns(file) {
  const bytes = Buffer.from(file);
  if (bytes.toString('latin1', 0, 4) !== 'icns' || bytes.readUInt32BE(4) !== bytes.length) throw new Error('Not an ICNS file.');
  const entries = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at + 4);
    if (length < 8 || at + length > bytes.length) throw new Error('Damaged ICNS entry.');
    entries.push({ type: bytes.toString('latin1', at, at + 4), png: bytes.subarray(at + 8, at + length) });
    at += length;
  }
  return entries;
}
