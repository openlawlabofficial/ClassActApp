// Drives Document view's tools in a real browser against an imported
// memorandum: the "/", "`" and "\" palettes (and that none of them leaves
// its key in the document), their Editor settings switches, citation search
// with a mocked CourtListener, detected citations, footnotes printed at the
// foot of the page, pictures kept across a reload, the Home toolbar's
// paragraph controls, the ribbon tabs and galleries, rulers and zoom, find and replace, manual
// page breaks, and the review render carrying footnotes and pictures.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/editor-tools-browser-check.mjs
// Set CHROMIUM_PATH when Playwright's own browser does not match the
// installed Playwright version; screenshots go to SCREENSHOT_DIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const fixture = 'scripts/fixtures/filings/memorandum-sections.pdf';
const screenshotDir = process.env.SCREENSHOT_DIR || os.tmpdir();
const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';

// A PNG of the given size filled with noise, so it does not compress below
// the inline limit when it is meant to be stored in IndexedDB.
function png(width, height, noisy) {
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
    for (let x = 0; x < width * 3; x += 1) row[1 + x] = noisy ? Math.floor(Math.random() * 256) : (x % 3 === 2 ? 200 : 60);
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
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(baseUrl);
await page.evaluate(() => localStorage.setItem('submissions', JSON.stringify([{ id: 'tools-test', title: 'Tools test', date: '2026-12-01', status: 'draft', submissionType: 'motion' }])));
await page.reload();
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Tools campaign');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Editor tools browser test');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.route('**/api/recap/search?**', (route) => route.fulfill({ json: { results: [{ caseName: 'Lumen Orchards v. Cascade Cold Storage', recap_documents: [{ id: 1, is_available: true, filepath_local: 'gov.uscourts.test.pdf', description: 'Memorandum' }] }] } }));
await page.route('**/api/recap/document?**', (route) => route.fulfill({ contentType: 'application/pdf', body: fs.readFileSync(fixture) }));
await page.route('**/api/recap/layout-ocr', (route) => route.fulfill({ status: 503, json: { error: 'Layout service unavailable in test' } }));
// CourtListener, mocked.
const courtListenerCalls = [];
await page.route('**/api/recap/opinions?**', (route) => {
  courtListenerCalls.push(route.request().url());
  route.fulfill({ json: { opinions: [{ caseName: 'Bell Atlantic Corp. v. Twombly', citations: ['550 U.S. 544'], court: 'SCOTUS', dateFiled: '2007-05-21', year: 2007, url: 'https://www.courtlistener.com/opinion/145730/bell-atlantic-corp-v-twombly/', clusterId: 145730 }] } });
});
await page.route('**/api/recap/citation-lookup', (route) => {
  courtListenerCalls.push(route.request().url());
  const { text } = JSON.parse(route.request().postData() || '{}');
  const known = /556 U\.S\. 662/.test(text);
  route.fulfill({ json: { citations: [{ citation: '556 U.S. 662', normalized: '556 U.S. 662', status: known ? 200 : 404, error: known ? '' : 'Citation not found.', clusters: known ? [{ caseName: 'Ashcroft v. Iqbal', url: 'https://www.courtlistener.com/opinion/1/ashcroft-v-iqbal/', year: 2009 }] : [] }] } });
});
await page.locator('#begin-draft-recap-query').fill('Lumen');
await page.locator('#begin-draft-recap-query').press('Enter');
await page.locator('[data-recap-import]').click();
await page.locator('.tiptap [data-classact-section]').first().waitFor({ timeout: 15000 });
await page.waitForTimeout(600);
await page.addStyleTag({ content: '.app-bar, header { position: static !important; }' });

const editor = page.locator('.tiptap');
const palette = page.locator('.editor-palette');
const editorText = () => editor.evaluate((element) => {
  const copy = element.cloneNode(true);
  copy.querySelectorAll('.document-page-gap, .document-page-end, .document-page-start').forEach((node) => node.remove());
  return copy.textContent;
});
const countChar = async (character) => (await editorText()).split(character).length - 1;

// Puts the caret at the very end of an element's text by clicking just
// after its last character, as a user would (End only reaches the end of
// a visual line).
const caretAtEnd = async (locator) => {
  await locator.scrollIntoViewIfNeeded();
  const point = await locator.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let last = null;
    while (walker.nextNode()) if (walker.currentNode.textContent.trim()) last = walker.currentNode;
    const range = document.createRange();
    if (last) {
      range.setStart(last, Math.max(0, last.length - 1));
      range.setEnd(last, last.length);
    } else {
      range.selectNodeContents(element);
    }
    const rect = range.getBoundingClientRect();
    // Just past the last character: the end of the line, outside any
    // citation that ends the paragraph.
    return { x: rect.right + 4, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await page.keyboard.press('End');
  await page.waitForTimeout(80);
};
// A fresh empty line after the last paragraph of the preliminary statement.
const newLine = async () => {
  await caretAtEnd(editor.locator('[data-section-kind="preliminary-statement"] > .classact-section-content > p').last());
  await page.keyboard.press('Enter');
};

// --- "/" inserts, and leaves nothing behind -------------------------------
const slashes = await countChar('/');
const backticks = await countChar('`');
const backslashes = await countChar('\\');
await newLine();
await page.keyboard.type('/');
await palette.waitFor({ state: 'visible' });
assert.equal(await page.locator('.editor-palette__input').evaluate((input) => document.activeElement === input), true, 'the palette takes the typing');
assert.equal(await countChar('/'), slashes, '"/" is not typed into the document');
await page.keyboard.press('Escape');
await palette.waitFor({ state: 'hidden' });
assert.equal(await countChar('/'), slashes, 'Escape leaves no trace');
// Backspace on an empty search box closes it too.
await page.keyboard.type('/');
await page.keyboard.press('Backspace');
await palette.waitFor({ state: 'hidden' });
assert.equal(await countChar('/'), slashes);
// Searching and choosing inserts the node.
const signaturesBefore = await editor.locator('[data-signature-block]').count();
await page.keyboard.type('/');
await page.keyboard.type('signature');
assert.equal(await page.locator('.editor-palette__option.is-selected .editor-palette__label').innerText(), 'Signature block');
await page.screenshot({ path: path.join(screenshotDir, 'tools-insert-palette.png') });
await page.keyboard.press('Enter');
await palette.waitFor({ state: 'hidden' });
assert.equal(await editor.locator('[data-signature-block]').count(), signaturesBefore + 1, 'a signature block was inserted');
const signatureSlashes = (await editor.locator('[data-signature-block]').last().textContent()).split('/').length - 1;
assert.equal(await countChar('/'), slashes + signatureSlashes, 'only the inserted signature\'s own "/s/" adds slashes');
// "and/or" types normally: "/" after a letter is just a slash.
await newLine();
await page.keyboard.type('and/or');
assert.match(await editorText(), /and\/or/);
// Pressing "/" twice types it once.
await page.keyboard.type(' ');
await page.keyboard.type('//');
await palette.waitFor({ state: 'hidden' });
assert.match(await editorText(), /and\/or \//);

// --- "`" finds a citation and inserts a citation node -------------------------
await page.keyboard.type(' See ');
await page.keyboard.type('`');
await palette.waitFor({ state: 'visible' });
await page.keyboard.type('twombly');
await page.locator('.editor-palette__option', { hasText: 'Bell Atlantic Corp. v. Twombly, 550 U.S. 544 (2007)' }).waitFor();
await page.screenshot({ path: path.join(screenshotDir, 'tools-citation-palette.png') });
await page.keyboard.press('Enter');
await palette.waitFor({ state: 'hidden' });
const inserted = editor.locator('cite[data-legal-citation]', { hasText: 'Twombly' });
assert.equal(await inserted.count(), 1);
assert.equal(await inserted.getAttribute('data-verified'), 'true');
assert.match(await inserted.getAttribute('data-url'), /courtlistener\.com/);
assert.equal(await countChar('`'), backticks, '"`" is not typed into the document');
assert.ok(courtListenerCalls.some((url) => /opinions\?q=twombly/.test(url)));

await page.keyboard.press('Control+Shift+k');
await palette.waitFor({ state: 'visible' });
await page.locator('.editor-palette__input').fill('twombly');
await page.locator('.editor-palette__option', { hasText: 'Go to occurrence 1' }).waitFor();
await page.keyboard.press('Enter');
assert.equal(await inserted.count(), 1);
assert.equal(await inserted.evaluate(node => node.classList.contains('ProseMirror-selectednode')), true);

// Clicking the citation opens its editor; verifying a typed cite works.
await inserted.click();
await page.locator('.editor-popover').waitFor({ state: 'visible' });
assert.equal(await page.locator('.editor-popover .editor-popover__input').first().inputValue(), 'Bell Atlantic Corp. v. Twombly, 550 U.S. 544 (2007)');
await page.keyboard.press('Escape');

// --- Detected citations in the text ---------------------------------------------
await caretAtEnd(editor.locator('p', { hasText: 'and/or' }));
await page.keyboard.type(' Ashcroft v. Iqbal, 556 U.S. 662, 678 (2009).');
await editor.locator('.citation-detected', { hasText: '556 U.S. 662' }).waitFor();
assert.ok(Number(await page.locator('#submission-draft-citations-count').innerText()) >= 2, `citation count ${await page.locator('#submission-draft-citations-count').innerText()}`);
await editor.locator('.citation-detected', { hasText: '556 U.S. 662' }).click();
await page.locator('.editor-popover', { hasText: 'Possible citation' }).waitFor();
await page.locator('.editor-popover button', { hasText: 'Verify' }).click();
await editor.locator('cite[data-legal-citation][data-verified="true"]', { hasText: 'Iqbal' }).waitFor();
assert.equal(await editor.locator('.citation-detected', { hasText: '556 U.S. 662' }).count(), 0);

// --- "\" jumps to a part of the document ------------------------------------------
await page.keyboard.type('\\');
await palette.waitFor({ state: 'visible' });
const groups = await page.locator('.editor-palette__group').allInnerTexts();
for (const group of ['GO TO', 'SECTIONS', 'FILING PARTS', 'CITATIONS', 'PAGES']) assert.ok(groups.map((text) => text.toUpperCase()).includes(group), `navigation shows ${group}: ${groups}`);
await page.keyboard.type('conclusion');
await page.screenshot({ path: path.join(screenshotDir, 'tools-navigation-palette.png') });
await page.keyboard.press('Enter');
await palette.waitFor({ state: 'hidden' });
const caretIn = await page.evaluate(() => {
  const selection = window.getSelection();
  const node = selection.anchorNode?.nodeType === 1 ? selection.anchorNode : selection.anchorNode?.parentElement;
  return node?.closest('[data-classact-section]')?.dataset.sectionKind;
});
assert.equal(caretIn, 'conclusion', 'the caret moved to the Conclusion section');
assert.equal(await countChar('\\'), backslashes, '"\\" is not typed into the document');

// --- Switches in Editor settings ------------------------------------------------------
await page.locator('#submission-draft-settings').click();
await page.screenshot({ path: path.join(screenshotDir, 'tools-settings.png') });
await page.locator('#editor-trigger-navigate').uncheck();
await page.locator('#submission-draft-settings-close').click();
await newLine();
await page.keyboard.type('a\\b');
assert.equal(await palette.isVisible(), false);
assert.match(await editorText(), /a\\b/, 'with the switch off "\\" types itself');
await page.locator('#submission-draft-settings').click();
await page.locator('#editor-trigger-navigate').check();
await page.locator('#submission-draft-settings-close').click();

// --- Footnotes ------------------------------------------------------------------------
await newLine();
await page.keyboard.type('A sentence with a note');
await page.locator('#draft-tab-references').click();
await page.locator('[data-insert-node="footnote"]').click();
await page.locator('.editor-popover textarea').waitFor();
await page.locator('.editor-popover textarea').fill('The note text, printed at the foot of the page.');
await page.locator('.editor-popover button', { hasText: 'Done' }).click();
const mark = editor.locator('sup[data-legal-footnote]');
assert.equal(await mark.count(), 1);
assert.equal(await mark.innerText(), '1');
await editor.locator('.document-footnotes', { hasText: 'The note text' }).waitFor();
// A second, earlier footnote renumbers the first.
await editor.locator('[data-section-kind="preliminary-statement"] > .classact-section-content > p').first().click();
await page.keyboard.press('Home');
await page.keyboard.press('ArrowRight');
await page.locator('[data-insert-node="footnote"]').click();
await page.locator('.editor-popover textarea').fill('An earlier note.');
await page.locator('.editor-popover button', { hasText: 'Done' }).click();
assert.deepEqual(await mark.allInnerTexts(), ['1', '2']);
// Abandoning a new footnote leaves no mark.
await page.locator('[data-insert-node="footnote"]').click();
await page.locator('.editor-popover textarea').waitFor();
await page.keyboard.press('Escape');
assert.equal(await mark.count(), 2, 'an empty abandoned footnote is removed');

// --- Pictures -------------------------------------------------------------------------
await newLine();
const fileInput = page.locator('.editor-image-input');
await page.locator('#draft-tab-insert').click();
await page.locator('[data-insert-node="image"]').click();
await fileInput.setInputFiles({ name: 'small-exhibit.png', mimeType: 'image/png', buffer: png(40, 20, false) });
await editor.locator('figure[data-document-image] img[src^="data:image/png"]').waitFor();
await newLine();
await page.locator('[data-insert-node="image"]').click();
await fileInput.setInputFiles({ name: 'large-exhibit.png', mimeType: 'image/png', buffer: png(400, 300, true) });
// Too large to carry inline: kept in IndexedDB and shown from there.
await editor.locator('figure[data-document-image] img[src^="blob:"]').waitFor();
assert.equal(await editor.locator('figure[data-document-image]').count(), 2);
// Selecting a picture shows its controls; 50% resizes it.
await editor.locator('figure[data-document-image]').first().click();
await page.locator('#draft-tab-picture-format').click();
await page.locator('[data-picture-width="50"]').click();
assert.equal(await editor.locator('figure[data-document-image]').first().getAttribute('data-width'), '50');
await page.waitForFunction(() => document.querySelector('[data-picture-width="50"]').getAttribute('aria-pressed') === 'true');

// --- Home toolbar: paragraph formatting --------------------------------------------------
await page.locator('#draft-tab-home').click();
const target = editor.locator('[data-section-kind="statement-of-facts"] p').first();
// The editor reads the caret from the page's selection a moment after a click.
const clickIn = async (locator, options) => {
  await locator.click(options);
  await page.waitForTimeout(120);
};
await clickIn(target);
const lineHeight = () => target.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight) / parseFloat(getComputedStyle(element).fontSize));
await page.locator('#draft-line-spacing').selectOption('1');
assert.equal(await target.getAttribute('data-line-spacing'), '1');
assert.ok(Math.abs((await lineHeight()) - 1) < 0.05, 'single spacing applied');
await page.locator('#draft-line-spacing').selectOption('2');
assert.ok(Math.abs((await lineHeight()) - 2) < 0.05, 'double spacing applied');
await page.locator('[data-ribbon-panel="home"] [data-align="center"]').click();
assert.equal(await target.getAttribute('data-text-align'), 'center');
assert.equal(await target.evaluate((element) => getComputedStyle(element).textAlign), 'center');
await page.locator('[data-ribbon-panel="home"] [data-align="justify"]').click();
assert.equal(await target.evaluate((element) => getComputedStyle(element).textAlign), 'justify');
assert.equal(await page.locator('[data-ribbon-panel="home"] [data-align="justify"]').getAttribute('aria-pressed'), 'true');
await page.locator('#draft-indent-increase').click();
assert.match(await target.getAttribute('style'), /margin-left:\s*36pt/);
await page.locator('#draft-indent-decrease').click();
// The toolbar follows the caret.
const heading = editor.locator('[data-section-kind="argument"] h2, [data-section-kind="argument"] h1').first();
await clickIn(heading);
assert.match(await page.locator('#draft-paragraph-style').inputValue(), /^h[1-6]$/);
await clickIn(target);
await page.locator('#draft-tab-picture-format').waitFor({ state: 'hidden' });
assert.equal(await page.locator('#draft-paragraph-style').inputValue(), 'p');
await page.locator('[data-ribbon-style="title"]').click();
assert.match(await target.innerHTML(), /font-size:\s*26pt/);
await page.waitForFunction(() => document.querySelector('[data-ribbon-style="title"]').getAttribute('aria-pressed') === 'true');
await page.locator('[data-ribbon-style="p"]').click();
assert.doesNotMatch(await target.innerHTML(), /font-size:\s*26pt/);
assert.equal(await page.locator('#draft-line-spacing').inputValue(), '2');
// Strikethrough and font size.
await clickIn(target, { clickCount: 3 });
await page.locator('#draft-format-strike').click();
assert.ok(await target.locator('s').count() >= 1);
await page.locator('#draft-format-strike').click();
await page.locator('#draft-font-size').selectOption('14');
assert.match(await target.innerHTML(), /font-size:\s*14pt/);

// --- Find and replace ------------------------------------------------------------------
await clickIn(target);
await page.keyboard.press('Control+f');
await page.locator('#draft-find-bar').waitFor({ state: 'visible' });
await page.locator('#draft-find-input').fill('Defendant');
const total = Number((await page.locator('#draft-find-status').innerText()).split(' of ')[1]);
assert.ok(total >= 2, `matches: ${await page.locator('#draft-find-status').innerText()}`);
assert.ok(await editor.locator('.find-match--current').count() === 1);
await page.locator('#draft-replace-input').fill('Respondent');
await page.locator('#draft-replace-one').click();
assert.match(await page.locator('#draft-find-status').innerText(), new RegExp(`of ${total - 1}$`));
await page.locator('#draft-replace-all').click();
assert.equal(await page.locator('#draft-find-status').innerText(), 'No matches');
assert.doesNotMatch(await editorText(), /Defendant/);
await page.keyboard.press('Control+z');
await page.locator('#draft-find-close').click();

// --- Manual page break -------------------------------------------------------------------
await caretAtEnd(editor.locator('[data-section-kind="statement-of-facts"] p').first());
await page.waitForTimeout(100);
await page.keyboard.type(' /');
await palette.waitFor({ state: 'visible' });
await page.keyboard.type('page break');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
const afterBreak = await editor.locator('[data-classact-type="page-break"]').evaluate((element) => {
  // The next page gap in document order, with no text between the two.
  const gap = Array.from(element.closest('.tiptap').querySelectorAll('.document-page-gap'))
    .find((candidate) => element.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (!gap) return false;
  const range = document.createRange();
  range.setStartAfter(element);
  range.setEndBefore(gap);
  return range.toString().trim() === '';
});
assert.equal(afterBreak, true, 'a new page starts right after the page break');

// Table commands operate on the selected cell.
await page.locator('#draft-tab-insert').click();
await page.locator('[data-insert-node="table"]').click();
const table = editor.locator('table').last();
await table.locator('td').first().click();
await page.locator('#draft-tab-table-design').click();
await page.locator('[data-table-style="column"]').click();
assert.deepEqual(await table.locator('tr').evaluateAll((rows) => rows.map((row) => row.firstElementChild.tagName)), ['TH', 'TH', 'TH']);
await page.locator('#draft-tab-table-layout').click();
await page.locator('[data-table-command="addRowAfter"]').click();
assert.equal(await table.locator('tr').count(), 4);
await page.locator('[data-table-command="deleteRow"]').click();
assert.equal(await table.locator('tr').count(), 3);

// --- Layout tab --------------------------------------------------------------------------
await page.locator('#draft-tab-layout').click();
await page.locator('#draft-layout-margin').selectOption('1.5');
await page.waitForTimeout(200);
assert.equal(await editor.evaluate((element) => element.style.getPropertyValue('--page-margin')), '1.5in');
await page.locator('#draft-layout-line-numbers').check();
await editor.locator('.document-line-gutter').first().waitFor();
assert.equal(await editor.locator('.document-line-gutter').first().locator('.document-line-gutter__number').count(), 28);
await page.locator('#draft-tab-insert').click();
await page.locator('#draft-layout-footer').fill('MEMORANDUM - CASE NO. 3:26-cv-00777');
await page.locator('#draft-layout-footer').press('Tab');
await editor.locator('.document-page-footer', { hasText: 'MEMORANDUM - CASE NO.' }).first().waitFor();
await page.locator('#draft-tab-special').click();
assert.equal(await page.locator('[data-insert-node="certificate-service"]').isVisible(), true);
assert.equal(await page.locator('[data-insert-node="table"]').isVisible(), false);
await page.locator('#draft-tab-view').click();
await page.locator('[data-ribbon-value="ruler"]').check();
assert.equal(await page.locator('.document-ruler:visible').count(), 2);
await page.locator('[data-document-pages]').filter({ hasText: /Page \d+ of [2-9]/ }).waitFor();
assert.match(await page.locator('[data-document-words]').textContent(), /[1-9].* words/);
await page.locator('[data-zoom-step="10"]').click();
assert.equal(await page.locator('[data-document-zoom]').textContent(), '110%');
assert.equal(await editor.evaluate((element) => getComputedStyle(element).zoom), '1.1');
await page.locator('.document-status [data-ribbon-action="fit"]').click();
await page.locator('[data-ribbon-value="ruler"]').uncheck();
await page.locator('#draft-tab-home').click();
await page.screenshot({ path: path.join(screenshotDir, 'tools-document.png'), fullPage: true });

// The page scrolls independently. Paper size and the toolbar survive compact mode.
const canvas = page.locator('#submission-document-editor');
for (const width of [1400, 960, 390]) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 950 });
  await page.locator('#draft-ribbon-toggle').scrollIntoViewIfNeeded();
  await page.locator('#draft-ribbon-toggle').click();
  assert.equal(await page.locator('#draft-ribbon-toggle').getAttribute('aria-expanded'), 'false');
  await page.waitForFunction(() => {
    const host = document.querySelector('#submission-document-editor');
    return host.scrollWidth <= host.clientWidth + 1;
  });
  const scroll = await canvas.evaluate(host => {
    const top = () => document.querySelector('.document-ribbon__nav').getBoundingClientRect().top;
    const before = top();
    host.scrollTop = host.scrollHeight;
    return { before, after: top(), offset: host.scrollTop, height: host.clientHeight };
  });
  const bounds = await canvas.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `Canvas outside ${width}px viewport: ${JSON.stringify(bounds)}`);
  assert.ok(scroll.offset > 100 && scroll.height < 950, `canvas at ${width}px: ${JSON.stringify(scroll)}`);
  assert.equal(scroll.before, scroll.after);
  await page.locator('#draft-tab-home').click();
  assert.equal(await page.locator('#draft-ribbon-toggle').getAttribute('aria-expanded'), 'true');
}
await page.setViewportSize({ width: 1400, height: 1000 });

// --- Structure view and back ----------------------------------------------------------
await page.locator('[data-draft-view="block"]').click();
const structure = page.locator('#submission-draft-editor');
// The same ribbon, with what Structure view cannot use greyed out.
assert.equal(await page.locator('#document-ribbon').isVisible(), true);
assert.equal(await page.locator('#draft-font-family').isEnabled(), true);
assert.equal(await page.locator('#draft-format-bold').isEnabled(), true);
assert.equal(await page.locator('#draft-format-strike').isDisabled(), true);
assert.equal(await page.locator('[data-insert-node="table"]').isDisabled(), true);
await structure.locator('.draft-block[data-block-label="Picture:"]').first().waitFor();
assert.equal(await structure.locator('.draft-block[data-block-label="Picture:"]').count(), 2);
await structure.locator('.draft-block[data-block-label="Picture:"] img[src^="blob:"]').waitFor();
assert.equal(await structure.locator('.draft-block[data-block-label="Page break:"]').count(), 1);
await page.locator('[data-draft-view="document"]').click();
await page.waitForTimeout(400);
assert.equal(await editor.locator('cite[data-legal-citation][data-verified="true"]').count(), 2, 'citations survive Structure view');
assert.deepEqual(await editor.locator('sup[data-legal-footnote]').allInnerTexts(), ['1', '2'], 'footnotes survive Structure view');
assert.equal(await editor.locator('figure[data-document-image]').count(), 2, 'pictures survive Structure view');

// --- Persistence across a reload ------------------------------------------------------------
await page.waitForTimeout(1200);
await page.reload();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
const open = page.getByRole('button', { name: /Continue draft|Open draft|Edit draft/ }).first();
if (await open.isVisible().catch(() => false)) await open.click();
await page.locator('.tiptap figure[data-document-image] img[src^="blob:"]').waitFor({ timeout: 15000 });
assert.equal(await page.locator('.tiptap figure[data-document-image]').first().getAttribute('data-width'), '50');
assert.deepEqual(await page.locator('.tiptap sup[data-legal-footnote]').allInnerTexts(), ['1', '2']);
assert.equal(await page.locator('.tiptap cite[data-legal-citation][data-verified="true"]').count(), 2);
assert.equal(await page.locator('#draft-layout-margin').inputValue(), '1.5');
assert.equal(await page.locator('.tiptap').evaluate((element) => element.style.getPropertyValue('--page-margin')), '1.5in');
assert.ok(await page.locator('.tiptap .document-line-gutter').count() >= 1);

// --- Review render ----------------------------------------------------------------------------
await page.locator('[data-draft-view="block"]').click();
const structureTable = structure.locator('.draft-block--table').last();
await structureTable.click();
await page.keyboard.press('Delete');
await structureTable.waitFor({ state: 'detached' });
await page.locator('#submission-move-review').click();
if (await page.locator('#submission-review-confirm-proceed').isVisible()) await page.locator('#submission-review-confirm-proceed').click();
await page.locator('#submission-review .review-document').waitFor({ timeout: 10000 });
const review = page.locator('#submission-review .review-document');
assert.equal(await review.locator('table').count(), 0, 'deleted table does not reappear in Review');
await review.locator('.document-footnotes', { hasText: 'The note text' }).waitFor();
await review.locator('figure[data-document-image] img[src^="blob:"]').first().waitFor();
assert.equal(await review.locator('figure[data-document-image]').count(), 2);
assert.ok(await review.locator('.review-document__gutter').count() >= 2);
assert.equal(await review.locator('.document-image__controls').count(), 0);
await page.screenshot({ path: path.join(screenshotDir, 'tools-review.png'), fullPage: true });

assert.deepEqual(errors, []);
await browser.close();
console.log('PASS: trigger palettes without artefacts, switches, citation search and detection, footnotes, pictures, toolbar, find and replace, page breaks, layout, reload and review');
