/**
 * Regenerates the favicon and PWA icons in public/, and the desktop app's
 * icons in build/ from lib/ui/brand.js:
 *
 *   build/icon.png   1024 px, for anything that wants one large image
 *   build/icons/     Linux: one PNG per size desktops ask for (16–1024 px,
 *                    named <size>x<size>.png), installed into the hicolor theme
 *   build/icon.icns  macOS (16–1024 px, Retina variants included)
 *   build/icon.ico   Windows (16–256 px)
 *
 * The platform files are committed, so electron-builder uses them as they
 * are and never converts an icon while packaging. Each size is drawn at the
 * mark's own detail level for that size (lib/ui/brand.js brandDetail).
 *
 * Run after changing the mark: `npm run icons` (needs Playwright Chromium).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { brandDetail, brandSvg } from '../lib/ui/brand.js';
import { ICNS_TYPES, encodeIcns, encodeIcnsClassic, encodeIco } from './icon-formats.mjs';

const out = (name) => new URL(`../public/${name}`, import.meta.url);
const buildOut = (name) => new URL(`../build/${name}`, import.meta.url);

// macOS (and the Linux PNG): the rounded mark inset in a transparent 1024
// canvas, as on Apple's icon grid (an 824-unit tile).
const insetIcon = (detail) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><svg x="100" y="100" width="824" height="824" viewBox="0 0 256 256">${brandSvg({ detail }).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</svg></svg>`;
const desktopIcon = insetIcon('full');
// Windows: the rounded mark filling the square, like the favicon and PWA icons.
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
// Linux: the inset mark at the hicolor sizes menus, docks and launchers use,
// each at its own detail level (a single 1024 px image looks blurred small).
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

const rasters = [
  // Rounded like the in-app mark; platforms show these as-is.
  { file: 'icon-192.png', size: 192, svg: brandSvg({ detail: 'full' }) },
  { file: 'icon-512.png', size: 512, svg: brandSvg({ detail: 'full' }) },
  // Full bleed: the platform applies its own mask, and Android may crop to
  // a circle, so the artwork shrinks into the central safe zone.
  { file: 'icon-maskable-512.png', size: 512, svg: brandSvg({ detail: 'full', radius: 0, scale: 0.8 }) },
  { file: 'apple-touch-icon.png', size: 180, svg: brandSvg({ detail: 'full', radius: 0, scale: 0.9 }) },
];

await writeFile(out('icon.svg'), `${brandSvg({ detail: 'small' })}\n`);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage();
/** The SVG drawn at `size` pixels with a transparent background, as PNG bytes. */
async function render(svg, size, path) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true, ...(path ? { path } : {}) });
}
for (const { file, size, svg } of rasters) await render(svg, size, out(file).pathname);
await render(desktopIcon, 1024, buildOut('icon.png').pathname);
await mkdir(buildOut('icons/'), { recursive: true });
for (const size of LINUX_SIZES) await render(insetIcon(brandDetail(size)), size, buildOut(`icons/${size}x${size}.png`).pathname);

/** RGBA pixels of a PNG, by drawing it on a canvas. */
async function pixels(png, size) {
  const data = await page.evaluate(async ({ src, size }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, size, size).data);
  }, { src: `data:image/png;base64,${png.toString('base64')}`, size });
  return Uint8Array.from(data);
}

// Retina variants use the detail of the size they are shown at (points).
// The smallest sizes are classic RGB entries with a mask (icon-formats.mjs).
const icns = [];
for (const { type, mask, pixels: size, points } of ICNS_TYPES) {
  const png = await render(insetIcon(brandDetail(points)), size);
  if (!mask) {
    icns.push({ type, png });
    continue;
  }
  const classic = encodeIcnsClassic(await pixels(png, size), size);
  icns.push({ type, data: classic.rgb }, { type: mask, data: classic.mask });
}
await writeFile(buildOut('icon.icns'), encodeIcns(icns));
const ico = [];
for (const size of ICO_SIZES) ico.push(await render(brandSvg({ detail: brandDetail(size) }), size));
await writeFile(buildOut('icon.ico'), encodeIco(ico));

await browser.close();
console.log('Wrote public/icon.svg,', rasters.map((r) => r.file).join(', '), 'and build/icon.png, icons/, icon.icns, icon.ico');
