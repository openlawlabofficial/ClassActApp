// Browser check of the PDFs ClassAct writes for court filings (lib/pdf),
// against the dev server: a pleading drafted in the editor with numbered
// lines, a heading, paragraphs, a list, a footnote, a table and a picture,
// with words redacted in Review, is written as a PDF from its submission's
// File step. The PDF is checked for what courts ask of an e-filed document:
// one page per Review sheet at US Letter size, text-searchable text with
// its spaces, every font embedded, no trace of the redacted words, and the
// PDF/A-2b identification and output intent. Screenshots of each Review
// sheet beside the PDF page go to SCREENSHOT_DIR.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/filing-pdf-browser-check.mjs
// Set CHROMIUM_PATH when Playwright's own browser does not match the
// installed Playwright version.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';
const screenshotDir = process.env.SCREENSHOT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'classact-pdf-'));
const SECRET = 'Kowalczyk';

function png(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width * 3; x += 1) row[1 + x] = x % 3 === 2 ? 200 : 60 + (y % 50);
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const step = (message) => console.log(`  \u2713 ${message}`);

await page.goto(baseUrl);
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('PDF campaign');
await page.locator('#campaignCourt-id').selectOption('us-cand');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.waitForURL(/#\/c\//);
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Declaration of Ana Rivera');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.locator('#begin-draft-blank').click();
const editor = page.locator('.tiptap').first();
await editor.click();

await page.keyboard.type('DECLARATION OF ANA RIVERA');
await page.keyboard.press('Enter');
await page.keyboard.type(`I, Ana Rivera, declare as follows. My landlord, Mr. ${SECRET}, kept the deposit of every tenant on Alder Street after each lease ended, and I have personal knowledge of the facts below.`);
await page.keyboard.press('Enter');
for (let index = 1; index <= 9; index += 1) {
  await page.keyboard.type(`Paragraph ${index}. The tenants asked for their deposits in writing and received no answer within the time the lease allows; the landlord kept every deposit and gave no itemised statement of deductions at any time.`);
  await page.keyboard.press('Enter');
}
await page.keyboard.type('A sentence with a note');
await page.locator('#draft-tab-references').click();
await page.locator('[data-insert-node="footnote"]').click();
await page.locator('.editor-popover textarea').fill('The lease is attached as Exhibit A.');
await page.locator('.editor-popover button', { hasText: 'Done' }).click();
await editor.click();
await page.keyboard.press('Control+End');
await page.keyboard.press('Enter');
await page.keyboard.type('1. First listed point');
await page.keyboard.press('Enter');
await page.keyboard.type('Second listed point');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.keyboard.type('- A bulleted point');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.locator('#draft-tab-insert').click();
await page.locator('[popovertarget="ribbon-menu-table"]').click();
await page.locator('#ribbon-menu-table [data-rows="2"][data-cols="3"]').click();
const table = editor.locator('table').last();
await table.waitFor();
await table.locator('th, td').first().click();
await page.keyboard.type('Unit');
await page.keyboard.press('Tab');
await page.keyboard.type('Deposit');
await page.keyboard.press('Tab');
await page.keyboard.type('Returned');
await page.keyboard.press('Tab');
await page.keyboard.type('4B');
await page.keyboard.press('Tab');
await page.keyboard.type('$1,850');
await page.keyboard.press('Tab');
await page.keyboard.type('No');
await editor.click();
await page.keyboard.press('Control+End');
await page.locator('#draft-tab-insert').click();
await page.locator('[data-insert-node="image"]').click();
await page.locator('.editor-image-input').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png(300, 160) });
await editor.locator('figure[data-document-image] img').first().waitFor();
await editor.click();
await page.keyboard.press('Control+End');
await page.keyboard.press('Enter');
await page.keyboard.type('I declare under penalty of perjury that the foregoing is true and correct.');
// Numbered pleading lines and a footer.
await page.locator('#draft-tab-layout').click();
await page.locator('#draft-layout-line-numbers').check();
await editor.locator('.document-line-gutter').first().waitFor();
await page.locator('#draft-tab-insert').click();
await page.locator('#draft-layout-footer').fill('DECL. OF ANA RIVERA - CASE NO. 4:26-cv-09999');
await page.locator('#draft-layout-footer').press('Tab');
await page.waitForTimeout(800);
assert.match(await editor.innerText(), /DECLARATION OF ANA RIVERA/);
step('pleading drafted: numbered lines, footer, paragraphs, footnote, list, table and picture');

// Review, with the landlord's name redacted.
await page.locator('#submission-move-review').click();
await page.locator('#submission-review-confirm-proceed').click();
await page.locator('#submission-review').waitFor();
await page.locator('#review-redact-toggle').click();
assert.ok(await page.evaluate((text) => {
  const walker = document.createTreeWalker(document.querySelector('#review-content-container'), NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const index = walker.currentNode.nodeValue.indexOf(text);
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(walker.currentNode, index);
    range.setEnd(walker.currentNode, index + text.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }
  return false;
}, SECRET));
await page.locator('#review-redaction-mark').click();
await page.locator('#review-redaction-done').click();
// Review shown at 100%, as the editor paginates and the PDF is laid out.
await page.evaluate(() => { document.querySelector('#review-content-container .review-document').style.zoom = '1'; });
const sheets = page.locator('#review-content-container .review-document__page');
const sheetCount = await sheets.count();
assert.ok(sheetCount >= 2, `the declaration runs over ${sheetCount} sheets`);
for (let index = 0; index < sheetCount; index += 1) await sheets.nth(index).screenshot({ path: path.join(screenshotDir, `review-${index + 1}.png`) });
await page.locator('#submission-review-back').click();
await page.waitForURL(/\/documents$/);
step(`reviewed over ${sheetCount} sheets with a name redacted`);

// The PDF from the submission's File step.
await page.locator('.doc-row', { hasText: 'Declaration of Ana Rivera' }).locator('.icon-button').click();
await page.getByRole('menuitem', { name: /Start a submission/ }).click();
await page.getByRole('button', { name: 'Start submission' }).click();
await page.waitForURL(/\/submissions\/[^/]+\/case$/);
await page.locator('.filing-steps__link[href$="/file"]').click();
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.locator('.package-files').getByRole('button', { name: 'PDF' }).first().click(),
]);
assert.match(download.suggestedFilename(), /^01-.*\.pdf$/);
const pdfPath = path.join(screenshotDir, download.suggestedFilename());
await download.saveAs(pdfPath);
const bytes = new Uint8Array(fs.readFileSync(pdfPath));

// What courts ask of an e-filed PDF.
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const pdf = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, isEvalSupported: false }).promise;
assert.equal(pdf.numPages, sheetCount, 'one PDF page per Review sheet');
const texts = [];
for (let number = 1; number <= pdf.numPages; number += 1) {
  // eslint-disable-next-line no-await-in-loop
  const sheet = await pdf.getPage(number);
  assert.deepEqual(sheet.view.map(Math.round), [0, 0, 612, 792], 'US Letter');
  // eslint-disable-next-line no-await-in-loop
  const content = await sheet.getTextContent();
  texts.push(content.items.map((item) => item.str + (item.hasEOL ? '\n' : ' ')).join(''));
}
const flat = texts.join(' ').replace(/\s+/g, ' ');
assert.match(flat, /DECLARATION OF ANA RIVERA/);
assert.match(flat, /I, Ana Rivera, declare as follows\. My landlord, Mr\. /, 'searchable text keeps its spaces');
assert.doesNotMatch(flat, new RegExp(SECRET), 'the redacted name is nowhere in the PDF');
assert.doesNotMatch(new TextDecoder('latin1').decode(bytes), new RegExp(SECRET));
assert.match(flat, /The lease is attached as Exhibit A\./, 'the footnote is printed');
assert.match(flat, /Unit Deposit Returned/, 'the table is printed');
assert.match(flat, /\$1,850/);
assert.match(flat, /1\. First listed point/, 'list numbers are printed');
assert.match(flat, /DECL\. OF ANA RIVERA - CASE NO\. 4:26-cv-09999/, 'the footer is printed');
assert.match(texts[0].replace(/\s+/g, ' '), /\b1 2 3 4 5\b/, 'numbered pleading lines are printed');

const parsed = await PDFDocument.load(bytes, { updateMetadata: false });
const intent = parsed.catalog.lookup(PDFName.of('OutputIntents')).lookup(0);
assert.equal(intent.get(PDFName.of('S')).toString(), '/GTS_PDFA1');
const metadata = parsed.catalog.lookup(PDFName.of('Metadata'));
assert.ok(metadata instanceof PDFRawStream);
const xmp = new TextDecoder().decode(metadata.contents);
assert.match(xmp, /<pdfaid:part>2<\/pdfaid:part>/);
assert.match(xmp, /<pdfaid:conformance>B<\/pdfaid:conformance>/);
assert.equal(parsed.getTitle(), 'Redacted document');
assert.equal(parsed.context.trailerInfo.ID?.size?.(), 2, 'a file identifier');
assert.equal(parsed.context.trailerInfo.Encrypt, undefined, 'not encrypted');
const images = parsed.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image');
assert.equal(images.length, 1, 'the picture is in the PDF');
assert.equal(images[0][1].dict.get(PDFName.of('Filter')).toString(), '/DCTDecode');
const fonts = parsed.context.enumerateIndirectObjects().filter(([, object]) => object.get?.(PDFName.of('Type'))?.toString() === '/FontDescriptor');
assert.ok(fonts.length >= 1);
fonts.forEach(([, descriptor]) => assert.ok(descriptor.get(PDFName.of('FontFile2')), 'every font is embedded'));
try {
  execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' }).split('\n').slice(2).filter(Boolean)
    .forEach((line) => assert.match(line, /\byes\s+yes\s+yes\b/, `font embedded, subset, with Unicode map: ${line}`));
  execFileSync('pdftoppm', ['-r', '96', '-png', pdfPath, path.join(screenshotDir, 'pdf')]);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
step(`PDF: ${pdf.numPages} Letter pages, searchable with spaces, redaction gone, footnote, table, list, footer, line numbers and picture printed, fonts embedded, PDF/A-2b`);

assert.deepEqual(errors, []);
await browser.close();
console.log(`PASS: filing PDFs (screenshots and the PDF in ${screenshotDir})`);
