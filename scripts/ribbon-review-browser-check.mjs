// Drives the editor's ribbon and the Review screen in a real browser
// against an imported memorandum: the editor bar and its panels, one
// ribbon for both views (with Structure view's unavailable tools greyed),
// the table grid and its contextual tabs, visible cell selection, colours,
// symbols, change case, the format painter, word count and pictures; then
// Review: the viewfinder, select-then-comment, Track changes (insertions,
// deletions, a typed replacement, accept, markup modes, undo), a reload,
// and Redraft making the tracked changes in the draft.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/ribbon-review-browser-check.mjs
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
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const step = (message) => console.log(`  ✓ ${message}`);

await page.goto(baseUrl);
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Ribbon campaign');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Ribbon and review test');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.route('**/api/recap/search?**', (route) => route.fulfill({ json: { results: [{ caseName: 'Lumen Orchards v. Cascade Cold Storage', recap_documents: [{ id: 1, is_available: true, filepath_local: 'gov.uscourts.test.pdf', description: 'Memorandum' }] }] } }));
await page.route('**/api/recap/document?**', (route) => route.fulfill({ contentType: 'application/pdf', body: fs.readFileSync(fixture) }));
await page.route('**/api/recap/layout-ocr', (route) => route.fulfill({ status: 503, json: { error: 'Layout service unavailable in test' } }));
await page.locator('#begin-draft-recap-query').fill('Lumen');
await page.locator('#begin-draft-recap-query').press('Enter');
await page.locator('[data-recap-import]').click();
await page.locator('.tiptap [data-classact-section]').first().waitFor({ timeout: 15000 });
await page.waitForTimeout(600);

const editor = page.locator('.tiptap');
const intro = editor.locator('[data-section-kind="preliminary-statement"] > .classact-section-content > p').last();
// Note: a Playwright screenshot can blur the page and drop an editor
// selection, so screenshots are taken after the commands that need one.
const caretAtEnd = async (locator) => {
  await locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.closest('.tiptap').focus();
  });
  await page.waitForTimeout(120);
};

console.log('Editor bar and ribbon');
await page.waitForFunction(() => document.querySelector('[data-check="content"]').classList.contains('is-complete'));
step('the checklist follows the imported content');
await page.locator('#submission-draft-sidebar-toggle').click();
const docked = await page.evaluate(() => ({
  side: document.getElementById('submission-draft-sidebar').getBoundingClientRect().right,
  main: document.querySelector('#submission-draft .draft-main').getBoundingClientRect().left,
}));
assert.ok(docked.side <= docked.main + 1, `the sources panel sits beside the document: ${JSON.stringify(docked)}`);
await page.locator('#submission-draft-sidebar-float-toggle').click();
assert.equal(await page.locator('#submission-draft-sidebar').isVisible(), false);
step('the sources panel docks beside the document and closes');

await caretAtEnd(intro);
await page.keyboard.press('Enter');
await page.locator('#draft-tab-insert').click();
await page.locator('[popovertarget="ribbon-menu-table"]').click();
await page.locator('#ribbon-menu-table [data-rows="4"][data-cols="5"]').hover();
assert.equal(await page.locator('#ribbon-menu-table [data-table-grid-label]').textContent(), '4 × 5 table');
await page.locator('#ribbon-menu-table [data-rows="4"][data-cols="5"]').click();
const table = editor.locator('table').last();
await table.waitFor();
assert.equal(await table.locator('tr').count(), 4);
assert.equal(await table.locator('tr').first().locator('th, td').count(), 5);
await page.waitForFunction(() => document.querySelector('#draft-tab-table-design').getAttribute('aria-selected') === 'true');
step('the table grid inserts 4 × 5 and opens Table Design');
const first = await table.locator('tr').nth(1).locator('td').nth(0).boundingBox();
const third = await table.locator('tr').nth(1).locator('td').nth(2).boundingBox();
await page.mouse.move(first.x + 10, first.y + 10);
await page.mouse.down();
await page.mouse.move(third.x + 20, third.y + 10, { steps: 6 });
await page.mouse.up();
assert.ok(await table.locator('.selectedCell').count() >= 3, 'dragged cells are selected');
assert.notEqual(await table.locator('.selectedCell').first().evaluate((cell) => getComputedStyle(cell, '::after').backgroundColor), 'rgba(0, 0, 0, 0)', 'selected cells are shaded');
await page.locator('#draft-tab-table-layout').click();
await page.locator('[data-table-command="mergeCells"]').click();
assert.equal(await table.locator('tr').nth(1).locator('td').count(), 3);
step('a cell selection is visible and merges');

await caretAtEnd(intro);
await page.keyboard.press('Enter');
await page.keyboard.type('the court finds');
await page.keyboard.press('Shift+Home');
await page.locator('#draft-tab-home').click();
await page.locator('[data-ribbon-action="highlight"]').click();
await page.locator('[popovertarget="ribbon-menu-color"]').click();
await page.locator('#ribbon-menu-color [data-swatch-value="#185abd"]').click();
await page.locator('[popovertarget="ribbon-menu-case"]').click();
await page.locator('#ribbon-menu-case [data-case="title"]').click();
const styled = editor.locator('p', { hasText: 'The Court Finds' });
assert.equal(await styled.count(), 1, 'Capitalise Each Word');
assert.ok(await styled.locator('[style*="background-color"]').count() >= 1, 'highlighted');
assert.ok(await styled.locator('[style*="color: rgb(24, 90, 189)"], [style*="color: #185abd"]').count() >= 1, 'font colour applied');
await page.keyboard.press('End');
await page.locator('#draft-tab-insert').click();
await page.locator('[popovertarget="ribbon-menu-symbol"]').click();
await page.locator('#ribbon-menu-symbol [data-symbol="§"]').click();
assert.match(await styled.textContent(), /§$/);
step('highlight, font colour, change case and symbols');

await page.locator('#draft-tab-home').click();
const facts = editor.locator('[data-section-kind="statement-of-facts"] p').first();
await facts.evaluate((element) => {
  const text = element.firstChild;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 3);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  element.closest('.tiptap').focus();
});
await page.waitForTimeout(100);
await page.locator('#draft-format-bold').click();
await page.locator('[data-ribbon-action="format-painter"]').click();
const box = await facts.boundingBox();
await page.mouse.move(box.x + box.width - 140, box.y + 6);
await page.mouse.down();
await page.mouse.move(box.x + box.width - 40, box.y + 6, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(150);
assert.ok(await facts.locator('strong').count() >= 2, 'the format painter copied bold');
assert.equal(await page.locator('[data-ribbon-action="format-painter"]').getAttribute('aria-pressed'), 'false');
step('the format painter');

await page.locator('#draft-tab-review').click();
await page.locator('[data-ribbon-action="word-count"]').click();
await page.locator('#ribbon-menu-words dd').first().waitFor();
assert.match(await page.locator('#ribbon-menu-words').innerText(), /Words\s+[1-9]/);
await page.keyboard.press('Escape');
step('word count');

// Focus and feedback: the ribbon never takes the document's typing away,
// and what a command needs is said where it can be seen.
await caretAtEnd(intro);
await page.keyboard.press('Enter');
await page.keyboard.type('Focus line');
await page.locator('#draft-tab-insert').click();
await page.locator('#draft-tab-home').click();
await page.keyboard.type(' kept');
assert.equal(await editor.locator('p', { hasText: 'Focus line kept' }).count(), 1, 'typing after a tab click stays in the document');
await page.locator('#draft-tab-insert').click();
await page.locator('[popovertarget="ribbon-menu-symbol"]').click();
await page.keyboard.press('Escape');
assert.equal(await page.locator('#ribbon-menu-symbol').isVisible(), false);
await page.keyboard.type(' again');
assert.equal(await editor.locator('p', { hasText: 'Focus line kept again' }).count(), 1, 'Esc from a menu returns to the document');
await page.locator('#draft-tab-home').click();
await page.locator('[popovertarget="ribbon-menu-case"]').click();
await page.locator('#ribbon-menu-case [data-case="upper"]').click();
const message = page.locator('[data-document-message]');
assert.equal(await message.isVisible(), true, 'the status bar shows the message');
assert.match(await message.textContent(), /Select the text/);
await page.keyboard.press('Home');
await page.keyboard.press('Shift+End');
await page.locator('#draft-font-size').selectOption('16');
await page.locator('#draft-font-size-up').click();
assert.match(await editor.locator('p', { hasText: 'Focus line kept again' }).innerHTML(), /font-size:\s*18pt/, 'Grow starts from the selected text\'s size');
await page.keyboard.press('Control+Shift+Period');
assert.match(await editor.locator('p', { hasText: 'Focus line kept again' }).innerHTML(), /font-size:\s*20pt/, 'Ctrl+Shift+> grows');
step('tabs and menus keep the typing in the document; messages show in the status bar; font size grows from the selection');

await page.locator('#submission-draft-sidebar-toggle').click();
await page.keyboard.press('Control+f');
assert.equal(await page.locator('#draft-find-bar').isVisible(), true, 'Ctrl+F from outside the page opens Find');
await page.locator('#draft-find-close').click();
await page.locator('#submission-draft-sidebar-toggle').click();
let clearAsked = false;
page.once('dialog', (dialog) => { clearAsked = true; dialog.dismiss(); });
await page.locator('#draft-tab-file').click();
await page.locator('#submission-draft-clear').click();
assert.equal(clearAsked, true, 'Clear draft asks first');
assert.equal(await editor.locator('p', { hasText: 'Focus line kept again' }).count(), 1, 'cancelling keeps the draft');
step('Ctrl+F from anywhere on the screen; Clear draft asks first');

await caretAtEnd(intro);
await page.keyboard.press('Enter');
await page.locator('#draft-tab-insert').click();
await page.locator('[data-insert-node="image"]').click();
await page.locator('.editor-image-input').setInputFiles({ name: 'exhibit.png', mimeType: 'image/png', buffer: png(300, 160) });
const picture = editor.locator('figure[data-document-image] img').first();
await picture.waitFor();
await picture.click();
await page.locator('#draft-tab-picture-format').click();
await page.locator('[data-picture-align="right"]').click();
assert.equal(await editor.locator('figure[data-document-image]').first().getAttribute('data-align'), 'right');
await page.locator('[data-ribbon-action="picture-delete"]').click();
assert.equal(await editor.locator('figure[data-document-image]').count(), 0);
step('Picture Format positions and deletes a picture');
await page.locator('#draft-tab-home').click();
await page.screenshot({ path: path.join(screenshotDir, 'ribbon-document.png') });

await page.locator('#submission-draft-view-block').click();
await page.waitForTimeout(400);
assert.equal(await page.locator('#document-ribbon').isVisible(), true);
assert.equal(await page.locator('#draft-format-bold').isEnabled(), true);
assert.equal(await page.locator('#draft-paragraph-style').isEnabled(), true);
assert.equal(await page.locator('#draft-layout-margin').isEnabled(), true);
assert.equal(await page.locator('#submission-draft-blocks-lock-toggle').isEnabled(), true);
assert.equal(await page.locator('#draft-format-strike').isDisabled(), true);
assert.equal(await page.locator('[data-insert-node="table"]').isDisabled(), true);
assert.match(await page.locator('[data-insert-node="table"]').getAttribute('title'), /available in Document view/);
assert.equal(await page.locator('[data-ribbon-view-note]').isVisible(), true);
await page.screenshot({ path: path.join(screenshotDir, 'ribbon-structure.png') });
// Edits made in Structure view survive Detect sections and choosing the
// view already showing (both used to put back Document view's older copy).
const block = page.locator('#submission-draft-editor .draft-block[data-block-type="text"] > .draft-block__content[contenteditable="true"]').first();
await block.click();
await page.keyboard.press('End');
await page.keyboard.type(' Typed in Structure.');
await page.locator('#draft-tab-special').click();
await page.locator('#submission-draft-detect-sections').click();
await page.waitForTimeout(300);
await page.locator('#draft-tab-view').click();
await page.locator('[data-ribbon-action="view-structure"]').click();
await page.waitForTimeout(300);
assert.match(await block.textContent(), /Typed in Structure\./);
// The outline docks beside the blocks without covering them, and its ✕
// (inside it) closes it. A selected block's configuration takes its place;
// Outline brings it back.
const outlineToggle = page.locator('#submission-draft-tree-sidebar-toggle');
const outlinePanel = page.locator('#submission-draft-tree-sidebar');
const configPanel = page.locator('#submission-draft-config');
await outlineToggle.click();
const outline = await outlinePanel.boundingBox();
const closeBox = await page.locator('#submission-draft-tree-sidebar-float-toggle').boundingBox();
const blocksBox = await page.locator('#submission-draft .draft-main').boundingBox();
assert.ok(closeBox.x >= outline.x && closeBox.x + closeBox.width <= outline.x + outline.width, `✕ inside the outline: ${JSON.stringify({ outline, closeBox })}`);
assert.ok(outline.x >= blocksBox.x + blocksBox.width - 1, `the outline docks beside the blocks: ${JSON.stringify({ outline, blocksBox })}`);
await page.locator('#submission-draft-tree-sidebar-float-toggle').click();
assert.equal(await outlinePanel.isVisible(), false, '✕ closes the outline');
assert.equal(await outlineToggle.getAttribute('aria-pressed'), 'false');
await outlineToggle.click();
const blockFrame = page.locator('#submission-draft-editor .draft-block[data-block-type="text"]').nth(1);
await blockFrame.scrollIntoViewIfNeeded();
const frameBox = await blockFrame.boundingBox();
await page.mouse.click(frameBox.x + 24, frameBox.y + 2);
await configPanel.waitFor({ state: 'visible' });
assert.equal(await outlinePanel.isVisible(), false, 'the configuration takes the outline\'s place');
await outlineToggle.click();
assert.equal(await outlinePanel.isVisible(), true, 'Outline brings the outline forward');
assert.equal(await configPanel.isVisible(), false);
assert.equal(await outlineToggle.getAttribute('aria-pressed'), 'true');
// Too narrow to dock, it is a drawer below the editor bar that Esc puts away.
await page.setViewportSize({ width: 900, height: 1000 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(200);
const barBottom = await page.locator('#submission-status-panel').evaluate((bar) => bar.getBoundingClientRect().bottom);
const drawerTop = await outlinePanel.evaluate((panel) => panel.getBoundingClientRect().top);
assert.ok(drawerTop >= barBottom, `the drawer opens below the editor bar: ${drawerTop} vs ${barBottom}`);
await outlineToggle.focus();
await page.keyboard.press('Escape');
assert.equal(await outlinePanel.isVisible(), false, 'Esc closes the drawer');
await page.setViewportSize({ width: 1440, height: 1000 });
await page.locator('#submission-draft-view-document').click();
await page.waitForTimeout(400);
assert.equal(await page.locator('#submission-draft-blocks-lock-toggle').isDisabled(), true);
assert.equal(await page.locator('[data-insert-node="table"]').isEnabled(), true);
assert.match(await editor.textContent(), /Typed in Structure\./, 'Structure edits reach Document view');
step('Structure view has the same ribbon, its unavailable tools greyed; its edits survive Detect sections; the outline docks, closes and gives way to a block\'s configuration');

console.log('Review');
const factsId = await facts.getAttribute('data-id');
await page.locator('#submission-move-review').click();
await page.locator('#submission-review-confirm-proceed').click();
const content = page.locator('#review-content-container');
await content.locator('.review-document').waitFor({ timeout: 10000 });
await page.waitForTimeout(400);
const canvas = await page.locator('#submission-review-canvas').boundingBox();
const sheet = await page.locator('.review-document__page').first().boundingBox();
assert.ok(canvas.width > 900 && canvas.height > 600, `a large viewfinder: ${JSON.stringify(canvas)}`);
assert.ok(sheet.width <= canvas.width && sheet.width > canvas.width * 0.75, 'the page fills the viewfinder width');
assert.equal(await page.locator('#submission-primary-action').isVisible(), true);
assert.equal(await page.locator('#submission-export-action').isVisible(), true);
assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), 'the Review screen fits the window');
step('the viewfinder, with Export and Mark as submitted');

const reviewFacts = content.locator(`[data-id="${factsId}"]`);
const original = await reviewFacts.textContent();
await reviewFacts.evaluate((element) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    const index = text.data.indexOf('parties');
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(text, index);
    range.setEnd(text, index + 7);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
});
await page.locator('#review-comment-toggle').click();
await page.locator('#review-comment-input').fill('Name the parties.');
await page.locator('#review-comment-save').click();
await content.locator('mark.review-highlight').waitFor();
assert.equal(await page.locator('#review-comment-count').textContent(), '1');
step('select text, then New comment');

const caretAt = (word, after = true) => reviewFacts.evaluate((element, { word, after }) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest('ins, del')) continue;
    const index = node.data.indexOf(word);
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, after ? index + word.length : index);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.closest('[contenteditable="true"]').focus();
    return true;
  }
  return false;
}, { word, after });
await page.locator('#review-track-toggle').click();
assert.equal(await content.getAttribute('contenteditable'), 'true');
assert.ok(await caretAt('signed'));
await page.keyboard.type(' and dated');
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
assert.equal(await content.locator('ins.track-change').textContent(), ' and dat', 'typed words are green insertions; backspace takes back your own');
assert.ok(await caretAt('storage'));
await page.keyboard.press('Control+Backspace');
assert.equal(await content.locator('del.track-change').textContent(), 'storage', 'deleted words stay, struck through');
await reviewFacts.evaluate((element) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest('ins, del')) continue;
    const index = node.data.indexOf('Section');
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 7);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
});
await page.keyboard.type('Clause');
assert.equal(await content.locator('ins.track-change').count(), 2);
assert.equal(await content.locator('del.track-change').count(), 2);
const look = await page.evaluate(() => ({
  ins: getComputedStyle(document.querySelector('#review-content-container ins.track-change')).textDecorationLine,
  del: getComputedStyle(document.querySelector('#review-content-container del.track-change')).textDecorationLine,
}));
assert.deepEqual(look, { ins: 'underline', del: 'line-through' });
assert.equal(await page.locator('#review-change-count').textContent(), '4');
step('Track changes: insertion, deletion and a typed replacement');
await page.locator('#review-change-next').click();
await page.locator('#review-change-next').click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(() => window.scrollY), 0, 'stepping through changes scrolls the pages, not the screen');

const ids = await page.locator('#submission-review-change-list [data-change-id]').evaluateAll((items) => items.map((item) => item.dataset.changeId));
await page.locator(`[data-change-accept="${ids[1]}"]`).click();
assert.equal(await content.locator(`[data-change-id="${ids[1]}"][data-status="accepted"]`).count(), 1);
await page.locator('#review-markup').selectOption('final');
assert.equal(await content.getAttribute('contenteditable'), null, 'no editing without markup');
assert.equal(await content.locator('del.track-change').first().evaluate((element) => getComputedStyle(element).display), 'none');
await page.locator('#review-markup').selectOption('all');
const marks = await content.locator('.track-change').count();
await content.press('Control+z');
await content.press('Control+y');
assert.equal(await content.locator('.track-change').count(), marks);
step('accept, markup modes, undo and redo');
await page.screenshot({ path: path.join(screenshotDir, 'review-tracking.png') });

await page.waitForTimeout(800);
await page.reload();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.getByRole('button', { name: /Continue review/ }).first().click();
await content.locator('.review-document').waitFor();
assert.equal(await content.locator('ins.track-change').count(), 2);
assert.equal(await content.locator('del.track-change').count(), 2);
assert.equal(await content.locator('mark.review-highlight').textContent(), 'parties', 'the comment keeps its place among the changes');
step('changes and comments survive a reload');

await page.locator('#submission-review-redraft').click();
assert.match(await page.locator('#submission-redraft-changes-summary').textContent(), /1 accepted change/);
await page.locator('#submission-redraft-confirm-proceed').click();
await editor.waitFor();
await page.waitForTimeout(600);
const redrafted = await editor.locator(`[data-id="${factsId}"]`).textContent();
assert.equal(redrafted, original.replace('signed', 'signed and dat').replace('a storage agreement', 'a  agreement').replace('Section 4', 'Clause 4'));
step('Redraft makes the tracked changes in the draft');

assert.deepEqual(errors, []);
await browser.close();
console.log('PASS: editor bar, one ribbon for both views, focus and feedback, contextual tabs, ribbon tools, Structure edits kept, review viewfinder, comments and tracked changes through redraft');
