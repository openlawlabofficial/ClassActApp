/**
 * Draws the installers' artwork from the ClassAct mark (lib/ui/brand.js),
 * the Ink & Copper colours (styles/tokens.css) and Geist, into build/:
 *
 *   build/dmg/background.png (+ @2x)            macOS disk image window, for builds
 *                                               Apple has not notarised: the
 *                                               checklist includes Open Anyway
 *   build/dmg/background-notarized.png (+ @2x)  the same for notarised builds
 *   build/nsis/sidebar.bmp                      Windows installer welcome and
 *                                               finish pages (164 × 314)
 *   build/nsis/header.bmp                       Windows installer page header (150 × 57)
 *
 * The files are committed, so packaging never draws anything. The disk
 * image's icon positions come from build/dmg/layout.json, which
 * electron-builder.config.cjs reads too.
 *
 *   npm run installer-art                      (needs Playwright's Chromium;
 *                                               CHROMIUM_PATH=… to use another)
 *   npm run installer-art -- --preview <dir>   also writes previews of the disk
 *                                               image window, for documentation
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { brandSvg } from '../../lib/ui/brand.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = (...parts) => path.join(root, 'build', ...parts);
const layout = JSON.parse(await readFile(out('dmg', 'layout.json'), 'utf8'));
const args = process.argv.slice(2);
const previewDir = args.includes('--preview') ? path.resolve(args[args.indexOf('--preview') + 1]) : null;

// Ink & Copper (styles/tokens.css).
const C = {
  nav: '#182632', ground: '#252f39', inkText: '#1b232b', muted: '#5f6763', onInk: '#f1eee8', onInkMuted: '#b8c3cb',
  copper: '#b47745', copperLight: '#d79a67', copperText: '#8a5631', ivory: '#f9f7f2', stone: '#f4f1ea', rule: '#dcd7cd', white: '#ffffff',
};
const geist = (await readFile(path.join(root, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'))).toString('base64');
const fontFace = `@font-face{font-family:Geist;src:url(data:font/woff2;base64,${geist}) format('woff2');font-weight:100 900}`;
const base = `${fontFace}*{box-sizing:border-box;margin:0;padding:0}html,body{width:100%;height:100%}body{font-family:Geist,sans-serif;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}`;
const mark = (size, extra = '') => brandSvg({ size, attributes: extra });

/* macOS disk image background ---------------------------------------------------- */

const MAC_STEPS = {
  unverified: [
    '<b>Drag ClassAct</b> onto the Applications folder.',
    '<b>Open ClassAct</b> from Applications or Launchpad, then eject this disk.',
    '<b>If macOS says it could not verify ClassAct,</b> click Done, open System Settings › Privacy &amp; Security and click <b>Open Anyway</b>. This is needed once. It means this copy is not notarised by Apple, not that a problem was found.',
  ],
  notarized: [
    '<b>Drag ClassAct</b> onto the Applications folder.',
    '<b>Open ClassAct</b> from Applications or Launchpad, then eject this disk.',
    '<b>The first time,</b> macOS asks you to confirm opening an app downloaded from the internet. ClassAct is notarised by Apple: click <b>Open</b>.',
  ],
};

function dmgHtml(variant) {
  const { width, height, titleBar, iconSize, app, applications } = layout;
  const band = 72;
  const arrowFrom = app.x + iconSize / 2 + 22;
  const arrowTo = applications.x - iconSize / 2 - 22;
  const steps = MAC_STEPS[variant].map((text, index) => `<li><span class="n">${index + 1}</span><span>${text}</span></li>`).join('');
  return `<!doctype html><html><head><style>${base}
    body{width:${width}px;height:${height + titleBar}px;background:${C.ivory};position:relative;overflow:hidden;color:${C.inkText}}
    .band{position:absolute;inset:0 0 auto 0;height:${band}px;background:${C.nav};display:flex;align-items:center;padding:0 24px;gap:14px}
    .band svg{width:40px;height:40px;flex:none}
    .band h1{font-size:17px;font-weight:600;color:${C.onInk};letter-spacing:-0.01em;line-height:1.2}
    .band p{font-size:12.5px;color:${C.onInkMuted};margin-top:2px}
    .band .aside{margin-left:auto;font-size:11px;color:${C.onInkMuted};text-align:right;line-height:1.45}
    .rule{position:absolute;left:0;right:0;top:${band}px;height:2px;background:${C.copper}}
    .stage{position:absolute;left:0;right:0;top:${band + 2}px;height:${app.y + iconSize / 2 + 44 - band}px;
      background:radial-gradient(ellipse 60% 70% at 50% 55%, ${C.white} 0%, ${C.ivory} 70%)}
    .arrow{position:absolute;left:${arrowFrom}px;width:${arrowTo - arrowFrom}px;top:${app.y - 16}px;height:32px}
    .drag{position:absolute;left:${arrowFrom}px;width:${arrowTo - arrowFrom}px;top:${app.y - 40}px;text-align:center;
      font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${C.copperText}}
    .steps{position:absolute;left:0;right:0;bottom:0;top:${app.y + iconSize / 2 + 44}px;background:${C.stone};border-top:1px solid ${C.rule};padding:17px 30px 0}
    ol{list-style:none;display:grid;gap:7px}
    li{display:flex;gap:10px;font-size:12px;line-height:1.42;color:${C.inkText}}
    li b{font-weight:600}
    .n{flex:none;width:18px;height:18px;border-radius:50%;background:${C.copper};color:${C.white};font-size:10.5px;font-weight:600;
      display:flex;align-items:center;justify-content:center;margin-top:-0.5px}
  </style></head><body>
    <div class="band">${mark(40)}<div><h1>ClassAct</h1><p>Install ClassAct on your Mac</p></div>
      <div class="aside">Free, independent software<br>Your data stays on this Mac</div></div>
    <div class="rule"></div>
    <div class="stage"></div>
    <div class="drag">Drag to install</div>
    <svg class="arrow" viewBox="0 0 ${arrowTo - arrowFrom} 32" preserveAspectRatio="none">
      <path d="M2 16H${arrowTo - arrowFrom - 14}" stroke="${C.copper}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="1 7" fill="none"/>
      <path d="M${arrowTo - arrowFrom - 16} 7L${arrowTo - arrowFrom - 3} 16L${arrowTo - arrowFrom - 16} 25" stroke="${C.copper}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    </svg>
    <div class="steps"><ol>${steps}</ol></div>
  </body></html>`;
}

/* Windows installer bitmaps ------------------------------------------------------------ */

const sidebarHtml = () => `<!doctype html><html><head><style>${base}
  body{width:164px;height:314px;background:linear-gradient(180deg, ${C.nav} 0%, ${C.ground} 100%);color:${C.onInk};position:relative;overflow:hidden}
  .mark{position:absolute;left:36px;top:40px;width:92px;height:92px}
  .mark svg{width:92px;height:92px;display:block;filter:drop-shadow(0 6px 14px rgba(0,0,0,.35))}
  h1{position:absolute;left:0;right:0;top:150px;text-align:center;font-size:23px;font-weight:600;letter-spacing:-0.015em}
  .rule{position:absolute;left:68px;width:28px;top:186px;height:2px;background:${C.copperLight};border-radius:1px}
  p{position:absolute;left:18px;right:18px;top:198px;text-align:center;font-size:11.5px;line-height:1.45;color:${C.onInkMuted}}
  .foot{position:absolute;left:0;right:0;bottom:16px;text-align:center;font-size:10px;letter-spacing:0.06em;text-transform:uppercase;color:${C.copperLight}}
</style></head><body>
  <div class="mark">${mark(92)}</div><h1>ClassAct</h1><div class="rule"></div>
  <p>Plan class actions on your own computer.</p>
  <div class="foot">Free &middot; Independent</div>
</body></html>`;

const headerHtml = () => `<!doctype html><html><head><style>${base}
  body{width:150px;height:57px;background:${C.white};display:flex;align-items:center;justify-content:flex-end;gap:9px;padding-right:10px;color:${C.inkText}}
  span{font-size:15px;font-weight:600;letter-spacing:-0.01em}
  svg{width:38px;height:38px;flex:none}
</style></head><body><span>ClassAct</span>${mark(38)}</body></html>`;

/** 24-bit bottom-up BMP (what NSIS's Modern UI loads) from RGBA pixels. */
function encodeBmp(width, height, rgba) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + stride * height;
  const bmp = Buffer.alloc(size);
  bmp.write('BM', 0, 'latin1');
  bmp.writeUInt32LE(size, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(stride * height, 34);
  bmp.writeInt32LE(2835, 38); // 72 dpi
  bmp.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y += 1) {
    const row = 54 + (height - 1 - y) * stride;
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      bmp[row + x * 3] = rgba[from + 2];
      bmp[row + x * 3 + 1] = rgba[from + 1];
      bmp[row + x * 3 + 2] = rgba[from];
    }
  }
  return bmp;
}

/* Rendering ---------------------------------------------------------------------------- */

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
async function render(html, width, height, scale = 1) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ type: 'png' });
  await page.close();
  return png;
}
async function pixels(png, width, height) {
  const page = await browser.newPage();
  const data = await page.evaluate(async ({ src, width, height }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, width, height).data);
  }, { src: `data:image/png;base64,${png.toString('base64')}`, width, height });
  await page.close();
  return Uint8Array.from(data);
}

await mkdir(out('dmg'), { recursive: true });
await mkdir(out('nsis'), { recursive: true });
const written = [];
for (const variant of ['unverified', 'notarized']) {
  const name = variant === 'notarized' ? 'background-notarized' : 'background';
  for (const scale of [1, 2]) {
    const file = out('dmg', `${name}${scale === 2 ? '@2x' : ''}.png`);
    // titleBar points taller than the visible window (layout.json): Finder's title bar takes that strip.
    await writeFile(file, await render(dmgHtml(variant), layout.width, layout.height + layout.titleBar, scale));
    written.push(path.relative(root, file));
  }
}
for (const [file, html, width, height] of [['sidebar.bmp', sidebarHtml(), 164, 314], ['header.bmp', headerHtml(), 150, 57]]) {
  const png = await render(html, width, height);
  await writeFile(out('nsis', file), encodeBmp(width, height, await pixels(png, width, height)));
  if (previewDir) await mkdir(previewDir, { recursive: true }).then(() => writeFile(path.join(previewDir, file.replace('.bmp', '.png')), png));
  written.push(`build/nsis/${file}`);
}

/* Previews: the disk image window as Finder shows it (documentation only) ------------- */

if (previewDir) {
  await mkdir(previewDir, { recursive: true });
  const icon = (await readFile(out('icon.png'))).toString('base64');
  // A plain blue folder with the Applications glyph, standing in for Finder's own icon.
  const folder = `<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg"><path d="M8 22a6 6 0 0 1 6-6h22l7 7h39a6 6 0 0 1 6 6v49a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#3e9be4"/><path d="M8 32a6 6 0 0 1 6-6h68a6 6 0 0 1 6 6v46a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6z" fill="#6cbcf5"/><g fill="none" stroke="#2a7fc6" stroke-width="3.2" stroke-linecap="round"><path d="M38 70l10-22 10 22M41.5 63h13"/><circle cx="48" cy="58" r="17"/></g></svg>`;
  for (const variant of ['unverified', 'notarized']) {
    const name = variant === 'notarized' ? 'background-notarized' : 'background';
    const background = (await readFile(out('dmg', `${name}@2x.png`))).toString('base64');
    const { width, height, iconSize, app, applications, textSize } = layout;
    const item = (x, y, img, label) => `<div style="position:absolute;left:${x - iconSize / 2}px;top:${y - iconSize / 2}px;width:${iconSize}px;text-align:center">
      ${img}<div style="font:500 ${textSize}px -apple-system,'Helvetica Neue',Geist,sans-serif;color:#1d1d1f;margin-top:4px">${label}</div></div>`;
    const html = `<!doctype html><html><head><style>${base}body{background:#c9ced6;padding:40px;width:${width + 80}px;height:${height + 108}px}
      .win{width:${width}px;border-radius:11px;overflow:hidden;box-shadow:0 22px 60px rgba(20,26,32,.35),0 0 0 .5px rgba(0,0,0,.25)}
      .bar{height:28px;background:linear-gradient(#ececec,#dedede);border-bottom:1px solid #c4c4c4;display:flex;align-items:center;padding-left:12px;gap:8px;position:relative}
      .bar i{width:12px;height:12px;border-radius:50%;display:block}.bar b{position:absolute;left:0;right:0;text-align:center;font:600 13px -apple-system,Geist,sans-serif;color:#4a4a4a}
      .body{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:url(data:image/png;base64,${background}) 0 0/${width}px ${height + layout.titleBar}px}</style></head><body>
      <div class="win"><div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><b>ClassAct</b></div>
      <div class="body">${item(app.x, app.y, `<img src="data:image/png;base64,${icon}" width="${iconSize}" height="${iconSize}">`, 'ClassAct')}
      ${item(applications.x, applications.y, folder.replace('<svg ', `<svg width="${iconSize}" height="${iconSize}" `), 'Applications')}</div></div></body></html>`;
    await writeFile(path.join(previewDir, `dmg-window-${variant}.png`), await render(html, width + 80, height + 108, 2));
  }
  written.push(`previews in ${previewDir}`);
}

await browser.close();
console.log(`Wrote ${written.join(', ')}`);
