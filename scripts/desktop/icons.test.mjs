// The desktop icons in build/ (scripts/generate-icons.mjs, scripts/icon-formats.mjs).
// electron-builder uses an icon that is already in the platform's format as
// it is; anything else goes through its downloaded icon tool, so these
// checks keep the committed files valid for that.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { ICNS_TYPES, decodeIcns, decodeIcnsClassic, decodeIco, encodeIcns, encodeIcnsClassic, encodeIco, pngSize } from '../icon-formats.mjs';

const read = (name) => fs.readFileSync(new URL(`../../build/${name}`, import.meta.url));
const config = createRequire(import.meta.url)('../../electron-builder.config.cjs');

test('each platform points at an icon already in its own format', () => {
  assert.equal(config.mac.icon, 'build/icon.icns');
  assert.equal(config.win.icon, 'build/icon.ico');
  // Linux: a folder of <size>x<size>.png files, one per hicolor size (release.test.mjs).
  assert.equal(config.linux.icon, 'build/icons');
  assert.deepEqual(pngSize(read('icon.png')), { width: 1024, height: 1024 });
});

test('the macOS icon holds every size, Retina included: classic RGB and mask at 16 and 32 pixels, PNG above', () => {
  const entries = decodeIcns(read('icon.icns'));
  assert.deepEqual(entries.map((entry) => entry.type), ICNS_TYPES.flatMap((entry) => (entry.mask ? [entry.type, entry.mask] : [entry.type])));
  for (const { type, png: data } of entries) {
    const classic = ICNS_TYPES.find((entry) => entry.type === type && entry.mask);
    const masked = ICNS_TYPES.find((entry) => entry.mask === type);
    if (classic) {
      const rgb = decodeIcnsClassic(data, classic.pixels);
      assert.equal(rgb.length, classic.pixels ** 2 * 3, type);
      assert.ok(rgb.some((value) => value > 0), `${type} holds an image`);
    } else if (masked) {
      assert.equal(data.length, masked.pixels ** 2, type);
      assert.ok(data.some((value) => value === 255) && data.some((value) => value === 0), `${type}: an opaque mark on a transparent ground`);
    } else {
      const { pixels } = ICNS_TYPES.find((entry) => entry.type === type);
      assert.deepEqual(pngSize(data), { width: pixels, height: pixels }, type);
    }
  }
});

test('classic ICNS entries round-trip', () => {
  const rgba = Uint8Array.from({ length: 16 * 16 * 4 }, (_, index) => (index * 7) % 256);
  const { rgb, mask } = encodeIcnsClassic(rgba, 16);
  const back = decodeIcnsClassic(rgb, 16);
  for (let index = 0; index < 256; index += 1) {
    assert.deepEqual([...back.subarray(index * 3, index * 3 + 3)], [rgba[index * 4], rgba[index * 4 + 1], rgba[index * 4 + 2]]);
    assert.equal(mask[index], rgba[index * 4 + 3]);
  }
  // Repeat runs (a count byte of 128 or more: count - 125 copies), as Apple's own tools write them.
  const solid = decodeIcnsClassic(Buffer.from([141, 10, 141, 20, 141, 30]), 4);
  assert.deepEqual([...solid], Array.from({ length: 16 }, () => [10, 20, 30]).flat());
  assert.throws(() => decodeIcnsClassic(Buffer.from([255, 1]), 4), /Damaged/);
});

test('the Windows icon holds 16–256 pixel PNGs, the largest at 256 (electron-builder\'s minimum)', () => {
  const entries = decodeIco(read('icon.ico'));
  assert.deepEqual(entries.map((entry) => entry.declared), [16, 24, 32, 48, 64, 128, 256]);
  for (const { declared, png } of entries) assert.deepEqual(pngSize(png), { width: declared, height: declared });
});

test('the containers round-trip', () => {
  const png = read('icon.png');
  assert.deepEqual(decodeIcns(encodeIcns([{ type: 'ic10', png }]))[0].png, png);
  const small = decodeIco(read('icon.ico'))[0].png;
  assert.deepEqual(decodeIco(encodeIco([small]))[0].png, small);
  assert.throws(() => encodeIco([png]), /at most 256/);
  assert.throws(() => pngSize(Buffer.from('not a png at all, really')), /Not a PNG/);
});
