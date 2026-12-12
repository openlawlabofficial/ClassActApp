// Drives redaction, blank lines and the end of Review in a real browser:
// - Enter on an empty line leaves spacing, not an empty block.
// - The draft editor has no redaction tool: redaction is done in Review.
// - Redaction mode in Review, taken out at export: marks set on the pages
//   are kept in the draft too (without making the render a "Previous
//   draft"); Review shows grey boxes that open to show the words; a click
//   selects a redaction to unmark it; the exported print and XML hold none
//   of the words; a word typed inside one with Track changes reaches the
//   draft inside the redaction, which survives a Structure view edit and
//   comes back in the next Review.
// - Taken out on leaving: Take out and close deletes the words from the
//   draft and the pages, Undo puts them back, and leaving another way
//   (Redraft) takes them out too; the next render holds none of them.
// - Mark as ready, shown as Ready in Review and in Documents; the sheet
//   keeps black ink in dark mode.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/redaction-browser-check.mjs
// Set CHROMIUM_PATH when Playwright's own browser does not match the
// installed Playwright version; screenshots go to SCREENSHOT_DIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const screenshotDir = process.env.SCREENSHOT_DIR || os.tmpdir();
const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';
const SECRETS = ['Maria', 'Garcia', 'Elm Street'];

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
// Capture the sanitized HTML from the DOCX print view.
await page.addInitScript(() => {
  window.open = () => ({ document: { write: (html) => { window.__printed = html; }, close() {} }, print() {} });
});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const step = (message) => console.log(`  ✓ ${message}`);

await page.goto(baseUrl);
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Redaction campaign');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Redaction test');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.getByRole('button', { name: 'Create blank document' }).click();
const editor = page.locator('.tiptap');
await editor.click();

const paragraphs = () => page.evaluate(() => [...document.querySelectorAll('.tiptap > p')]
  .map((p) => `${p.textContent}${p.dataset.blankLines ? ` +${p.dataset.blankLines}` : ''}`));
const textTop = (text) => page.evaluate((text) => {
  const p = [...document.querySelectorAll('.tiptap > p')].find((item) => item.textContent.startsWith(text));
  const range = document.createRange();
  range.selectNodeContents(p);
  return range.getClientRects()[0].top;
}, text);
// Selects the first occurrence of `text` in the page, as a person would by
// dragging over it.
const selectText = (text) => page.evaluate((text) => {
  const walker = document.createTreeWalker(document.querySelector('.tiptap'), NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const index = walker.currentNode.nodeValue.indexOf(text);
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(walker.currentNode, index);
    range.setEnd(walker.currentNode, index + text.length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.querySelector('.tiptap').focus();
    return true;
  }
  return false;
}, text);
const storedSubmission = () => page.evaluate(() => JSON.parse(localStorage.getItem('submissions')).find((item) => item.title === 'Redaction test'));

console.log('Blank lines');
await page.keyboard.type('Plaintiff Maria Garcia lives at 12 Elm Street in Springfield.');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.keyboard.type('She worked there for nine years.');
await page.waitForTimeout(300);
assert.deepEqual(await paragraphs(), ['Plaintiff Maria Garcia lives at 12 Elm Street in Springfield.', 'She worked there for nine years. +2']);
const pitch = (await textTop('She worked')) - (await textTop('Plaintiff'));
const lineHeight = await editor.locator('p').first().evaluate((p) => parseFloat(getComputedStyle(p).lineHeight));
assert.ok(Math.abs(pitch - 3 * lineHeight) < 1, `two blank lines keep their space: ${pitch} vs ${3 * lineHeight}`);
step('Enter on empty lines leaves spacing on the next paragraph, not empty blocks');
await page.keyboard.press('Home');
await page.keyboard.press('Backspace');
assert.deepEqual(await paragraphs(), ['Plaintiff Maria Garcia lives at 12 Elm Street in Springfield.', 'She worked there for nine years. +1']);
step('Backspace at the start of a paragraph removes one blank line');
await page.keyboard.press('End');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await editor.locator('p').first().click();
await page.keyboard.press('End');
await page.waitForTimeout(200);
assert.equal((await paragraphs()).filter((text) => text.startsWith(' +') || text === '').length >= 1, true, 'the empty line at the end stays while drafting');

// This passage spans a full sheet even before accounting for the other
// paragraphs. Enhanced privacy should release that space across pages.
const longPassage = 'Private statement '.repeat(280).trim();
await editor.locator('p').last().click();
await page.keyboard.press('End');
await page.keyboard.insertText(longPassage);
await page.keyboard.press('Enter');
await page.keyboard.insertText('Visible text after the long passage.');

const draftFields = (submission) => JSON.stringify([submission.document, submission.draftAst, submission.draftText, submission.draftContent]);
const renderFields = (submission) => JSON.stringify(submission.reviewRenders.find((render) => render.id === submission.activeReviewRenderId));
const moveToReview = async () => {
  await page.waitForTimeout(700);
  await page.locator('#submission-move-review').click();
  await page.locator('#submission-review-confirm-proceed').click();
  await page.locator('#submission-review:not(.hidden) .review-document').waitFor({ timeout: 10000 });
};
const redraft = async () => {
  await page.locator('#submission-review-redraft').click();
  await page.locator('#submission-redraft-confirm-proceed').click();
  await editor.waitFor();
  await page.waitForTimeout(400);
};
const pages = page.locator('#review-content-container');
const bar = page.locator('#review-redaction-bar');
// Selects the first occurrence of `text` on the Review pages.
const selectOnPages = (text) => page.evaluate((text) => {
  const root = document.querySelector('#review-content-container');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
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
}, text);
const redactOnPages = async (text) => {
  assert.ok(await selectOnPages(text), `"${text}" is on the pages`);
  await page.locator('#review-redaction-mark').click();
  await page.waitForTimeout(150);
};
const markedOnPages = () => pages.locator('[data-redaction="marked"]').evaluateAll((boxes) => boxes.map((box) => box.textContent));
const draftMarks = (submission) => {
  const found = [];
  const visit = (node) => {
    const mark = node.marks?.find((item) => item.type === 'redaction');
    if (mark) found.push(`${mark.attrs.state}:${node.text ?? node.attrs?.text ?? ''}`);
    (node.content || []).forEach(visit);
  };
  visit(submission.document);
  return found;
};

console.log('No redaction in the draft editor');
await page.locator('#draft-tab-review').click();
assert.equal(await page.locator('#document-ribbon [data-ribbon-action="redact"], #draft-redaction-bar').count(), 0, 'the draft ribbon has no Redact');
step('the draft editor has no redaction tool');

await moveToReview();
console.log('Redaction mode in Review: taken out at export');
const reviewedAt = (await storedSubmission()).lastDraftUpdatedAt;
assert.ok(await bar.isHidden());
assert.ok(await page.locator('#review-redactions-toggle').isHidden(), 'nothing redacted yet, nothing to show');
await page.locator('#review-redact-toggle').click();
assert.ok(await bar.isVisible(), 'Redact opens the redaction bar');
assert.equal(await page.locator('#review-redact-toggle').getAttribute('aria-pressed'), 'true');
assert.ok(await bar.locator('input[value="export"]').isChecked(), 'taken out at export is the default');
assert.match(await page.locator('#review-comment-mode-hint').textContent(), /select text, then Redact selection/);
await redactOnPages('Maria Garcia');
await redactOnPages('12 Elm Street');
assert.deepEqual(await markedOnPages(), ['Maria Garcia', '12 Elm Street']);
assert.match(await page.locator('#review-redaction-count').textContent(), /2 redactions marked/);
const marking = await pages.locator('[data-redaction="marked"]').first().evaluate((span) => ({ color: getComputedStyle(span).color, background: getComputedStyle(span).backgroundImage }));
assert.notEqual(marking.color, 'rgba(0, 0, 0, 0)', 'the words stay readable while redacting');
assert.equal(marking.background, 'none', 'a grey box, not the hatch');
let stored = await storedSubmission();
assert.deepEqual(draftMarks(stored), ['marked:Maria Garcia', 'marked:12 Elm Street'], 'the draft keeps the marks');
assert.equal((renderFields(stored).match(/data-redaction=\\"marked\\"/g) || []).length >= 2, true, 'the render keeps them');
assert.equal(stored.lastDraftUpdatedAt, reviewedAt, "the draft's updated time does not move");
assert.ok(await page.locator('#submission-review-badge').isHidden(), 'the render is not a previous draft');
await page.screenshot({ path: path.join(screenshotDir, 'redaction-review-mode-export.png') });
step('Redact selection marks text on the Review pages and in the draft, and the render stays current');

// A click on a redaction selects it; Redact selection then unmarks it.
await pages.locator('[data-redaction="marked"]', { hasText: '12 Elm Street' }).click();
await page.locator('#review-redaction-mark').click();
await page.waitForTimeout(150);
assert.deepEqual(await markedOnPages(), ['Maria Garcia']);
assert.deepEqual(draftMarks(await storedSubmission()), ['marked:Maria Garcia'], 'unmarked in the draft too');
await redactOnPages('12 Elm Street');
assert.deepEqual(await markedOnPages(), ['Maria Garcia', '12 Elm Street']);
step('a click selects a redaction, and Redact selection unmarks it');

await page.locator('#review-redaction-done').click();
assert.ok(await bar.isHidden());
assert.equal(await page.locator('#review-redact-toggle').getAttribute('aria-pressed'), 'false');
const review = await page.evaluate(() => {
  const root = document.querySelector('#review-content-container');
  return [...root.querySelectorAll('[data-redaction="marked"]')].map((box) => ({ text: box.textContent, color: getComputedStyle(box).color }));
});
assert.deepEqual(review.map((box) => box.text), ['Maria Garcia', '12 Elm Street'], 'Done keeps the marks');
review.forEach((box) => assert.equal(box.color, 'rgba(0, 0, 0, 0)', 'the words are hidden under a grey box'));
assert.ok(await page.locator('#review-redactions-toggle').isVisible(), 'Review offers Show redacted text');
await page.locator('#review-redactions-toggle').click();
assert.notEqual(await pages.locator('[data-redaction="marked"]').first().evaluate((box) => getComputedStyle(box).color), 'rgba(0, 0, 0, 0)');
await page.screenshot({ path: path.join(screenshotDir, 'redaction-review-shown.png') });
await page.locator('#review-redactions-toggle').click();
step('Done keeps the words, as grey boxes that open to show them');

async function exportPdf() {
  page.once('dialog', (dialog) => dialog.accept('pdf'));
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.locator('#submission-export-action').click()]);
  const bytes = new Uint8Array(fs.readFileSync(await download.path()));
  const pdf = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  try {
    const first = await pdf.getPage(1);
    const { items } = await first.getTextContent();
    const { fnArray, argsArray } = await first.getOperatorList();
    const rects = fnArray.flatMap((op, index) => {
      if (op !== OPS.constructPath) return [];
      const bounds = argsArray[index][2];
      return bounds ? [Array.from(bounds)] : [];
    });
    const metadata = await pdf.getMetadata();
    assert.equal(metadata.info.Title, 'Redacted document');
    assert.equal(await pdf.getAttachments(), null);
    assert.deepEqual(await first.getAnnotations(), []);
    const text = items.map((item) => item.str).join(' ');
    SECRETS.forEach((secret) => assert.ok(!text.includes(secret), `the PDF holds no "${secret}"`));
    assert.match(text, /Plaintiff .*lives at .*in Springfield/);
    return { rects, items, pages: pdf.numPages };
  } finally {
    await pdf.destroy();
  }
}
const wrapped = await page.evaluate(async () => {
  const { redactRenderedPages } = await import('/lib/editor-redaction.js');
  const { sanitizeRedactedPages, verifyRedactedHtml } = await import('/lib/redaction-export.js');
  const css = '.redaction__rectangle {}';
  const check = async (mode) => {
    const root = document.createElement('div');
    root.innerHTML = '<p style="width:200px;font:16px/24px Arial" title="hidden-copy">Before '
      + '<span data-redaction="marked">something long that needs <strong>more than one line with markup</strong></span>'
      + ' <em>After</em></p><!-- comment-copy --><ins class="track-change" data-author="revision-copy">inserted-copy</ins>'
      + '<span hidden>hidden-text-copy</span>';
    document.body.appendChild(root);
    const paragraph = root.firstElementChild;
    const after = root.querySelector('em');
    const position = () => [after.offsetLeft, after.offsetTop, paragraph.offsetHeight];
    try {
      const before = position();
      const { phrases } = redactRenderedPages(root, { mode });
      const result = { before, after: position(), rectangles: root.querySelectorAll('.redaction__rectangle').length };
      await sanitizeRedactedPages(root, css);
      verifyRedactedHtml(root.innerHTML, css, phrases);
      return { ...result, html: root.innerHTML };
    } finally {
      root.remove();
    }
  };
  return { layout: await check('layout'), enhanced: await check('enhanced') };
});
assert.equal(wrapped.layout.rectangles, 3);
assert.deepEqual(wrapped.layout.before, wrapped.layout.after, 'a wrapped, mixed-format passage preserves the following text position');
assert.equal(wrapped.enhanced.rectangles, 1);
assert.ok(wrapped.enhanced.after[2] < wrapped.enhanced.before[2], 'the fixed-width rectangle replaces all the wrapped lines');
for (const { html } of Object.values(wrapped)) {
  assert.doesNotMatch(html, /something long|more than one line|hidden-copy|comment-copy|revision-copy|inserted-copy|hidden-text-copy/);
}
const originalWidths = await pages.locator('[data-redaction="marked"]').evaluateAll((marks) => marks.map((span) => {
  const sheet = span.closest('.review-document__page');
  const scale = sheet.getBoundingClientRect().width / sheet.offsetWidth;
  return span.getBoundingClientRect().width / scale * 0.75;
}));
const layout = await exportPdf();
for (const width of originalWidths) {
  assert.equal(layout.rects.filter(([left, , right]) => Math.abs(right - left - width) < 1).length, 1, `a rectangle the width of each passage: ${width}, ${JSON.stringify(layout.rects)}`);
}
await page.locator('#review-redact-toggle').click();
await page.locator('#review-redaction-mode').selectOption('enhanced');
assert.match(await bar.textContent(), /Use only where layout changes are permitted/);
await page.locator('#review-redaction-done').click();
const enhanced = await exportPdf();
assert.equal(enhanced.rects.filter(([left, , right]) => Math.abs(right - left - 36) < 0.01).length, 2, 'both rectangles are exactly 36 PDF points wide');
const trailingX = ({ items }) => items.find((item) => item.str.includes('Springfield')).transform[4];
assert.ok(trailingX(enhanced) < trailingX(layout), 'surrounding text reflows after fixed-width redaction');
await page.locator('#review-redact-toggle').click();
await redactOnPages(longPassage);
await page.locator('#review-redaction-done').click();
const repaginated = await exportPdf();
assert.ok(repaginated.pages < enhanced.pages, 'fixed-width redaction repaginates the document across its original sheet boundaries');
assert.ok(repaginated.items.some((item) => item.str.includes('Visible text after')), 'reflow retains public text that was on a later page');
assert.ok(repaginated.items.every((item) => !item.str.includes('Private statement')));
await page.locator('#review-redact-toggle').click();
await redactOnPages(longPassage);
await page.locator('#review-redaction-mode').selectOption('layout');
await page.locator('#review-redaction-done').click();
page.once('dialog', (dialog) => dialog.accept('xml'));
const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#submission-export-action').click()]);
const xml = fs.readFileSync(await download.path(), 'utf8');
SECRETS.forEach((secret) => assert.ok(!xml.includes(secret), `the XML holds no "${secret}"`));
assert.equal((xml.match(/█/g) || []).length, 2);
assert.doesNotMatch(xml, /<!--|data-|classAct/);
page.once('dialog', (dialog) => dialog.accept('docx'));
await page.locator('#submission-export-action').click();
await page.waitForFunction(() => Boolean(window.__printed));
const htmlBody = await page.evaluate(() => new DOMParser().parseFromString(window.__printed, 'text/html').body.innerHTML);
assert.equal((htmlBody.match(/class="redaction__rectangle"/g) || []).length, 2);
assert.doesNotMatch(htmlBody, /Maria|Garcia|Elm Street|<!--|data-id=|data-change-id=|data-note=|redaction__word/);
step('the exported print/PDF and XML hold none of the words');

// Changed in Review: a tracked insertion inside a redaction reaches the draft.
await page.locator('#review-track-toggle').click();
await page.evaluate(() => {
  const text = document.querySelector('#review-content-container [data-redaction="marked"]').firstChild;
  const range = document.createRange();
  range.setStart(text, 5);
  range.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
});
await page.keyboard.type(' Elena');
await page.waitForTimeout(300);
await page.locator('#review-track-toggle').click();
await redraft();
assert.equal(await editor.locator('[data-redaction="marked"]').first().textContent(), 'Maria Elena Garcia', 'the change lands inside the redaction');
const inDraft = await editor.locator('[data-redaction="marked"]').first().evaluate((span) => ({ color: getComputedStyle(span).color, outline: getComputedStyle(span).outlineStyle }));
assert.notEqual(inDraft.color, 'rgba(0, 0, 0, 0)', 'the words stay readable in the draft');
assert.equal(inDraft.outline, 'solid', 'shown as a grey box in the draft');
step('redacted text can be changed in Review, and Redraft keeps it redacted');

// A Structure view edit rebuilds the document from the blocks.
await page.locator('#submission-draft-view-block').click();
const block = page.locator('#submission-draft-editor .draft-block__content[contenteditable="true"]').last();
await block.click();
await page.keyboard.press('End');
await page.keyboard.type(' Still true.');
await page.locator('#submission-draft-view-document').click();
await page.waitForTimeout(400);
assert.equal(await editor.locator('[data-redaction="marked"]').count(), 2, 'the marks survive a Structure view edit');
step('the marks survive a Structure view edit');

await moveToReview();
assert.deepEqual(await markedOnPages(), ['Maria Elena Garcia', '12 Elm Street'], 'the next Review carries the redactions');
step('the next Review render carries the redactions');

console.log('Redaction mode in Review: taken out on leaving');
await page.locator('#review-redact-toggle').click();
await bar.locator('input[value="leave"]').check();
assert.equal((await page.locator('#review-redaction-done').textContent()).trim(), 'Take out and close');
assert.match(await bar.textContent(), /deleted from these pages and from the draft when you leave redaction/);
await redactOnPages('Springfield');
const hatch = await pages.locator('[data-redaction="marked"]', { hasText: 'Springfield' }).evaluate((span) => getComputedStyle(span).backgroundImage);
assert.match(hatch, /repeating-linear-gradient/, 'about to go: hatched in red');
await page.screenshot({ path: path.join(screenshotDir, 'redaction-review-mode-leave.png') });
await page.locator('#review-redaction-done').click();
await page.waitForFunction(() => !document.querySelector('#review-content-container [data-redaction="marked"]'));
const leaving = [...SECRETS, 'Elena', 'Springfield'];
let pagesText = await pages.textContent();
leaving.forEach((secret) => assert.ok(!pagesText.includes(secret), `the pages hold no "${secret}"`));
assert.equal(await pages.locator('[data-redaction="applied"]').count(), 3, 'three black bars');
stored = await storedSubmission();
assert.equal(stored.redactionTiming, 'leave', 'the setting is kept with the document');
leaving.forEach((secret) => {
  assert.ok(!draftFields(stored).includes(secret), `the saved draft holds no "${secret}"`);
  assert.ok(!renderFields(stored).includes(secret), `the saved render holds no "${secret}"`);
});
assert.ok(await page.locator('#submission-review-badge').isHidden(), 'the render is still current');
step('Take out and close deletes the marked words from the draft and the pages, and saves them');

await page.locator('.toast', { hasText: '3 redactions taken out' }).getByRole('button', { name: 'Undo' }).click();
await page.waitForFunction(() => document.querySelectorAll('#review-content-container [data-redaction="marked"]').length === 3);
assert.ok(draftFields(await storedSubmission()).includes('Springfield'), 'Undo puts the words back in the draft');
await page.locator('#review-redact-toggle').click();
await page.locator('#review-redaction-done').click();
await page.waitForFunction(() => !document.querySelector('#review-content-container [data-redaction="marked"]'));
assert.ok(!draftFields(await storedSubmission()).includes('Springfield'));
step('Undo puts the words back; leaving again takes them out');

await page.locator('#review-redact-toggle').click();
await redactOnPages('nine years');
await page.locator('#submission-review-redraft').click();
stored = await storedSubmission();
assert.ok(!draftFields(stored).includes('nine years'), 'Redraft leaves redaction and takes them out too');
assert.ok(await bar.isHidden());
await page.locator('#submission-redraft-confirm-cancel').click();
step('leaving Redaction mode another way takes them out too');

await redraft();
await moveToReview();
const render = await page.evaluate(() => document.querySelector('#review-content-container .review-document').outerHTML);
[...leaving, 'nine years'].forEach((secret) => assert.ok(!render.includes(secret), `the render holds no "${secret}"`));
assert.ok(await page.locator('#review-redactions-toggle').isHidden(), 'nothing left to show');
step('the next render holds none of the words');
await page.screenshot({ path: path.join(screenshotDir, 'redaction-review-leave.png') });

console.log('Mark as ready');
await page.locator('#submission-primary-action').click();
assert.equal(await page.locator('#submission-review-status').textContent(), 'Ready');
assert.ok(await page.locator('#submission-primary-action').isHidden());
step('Mark as ready shows Ready');

console.log('Dark mode');
await page.emulateMedia({ colorScheme: 'dark' });
const ink = await page.locator('#submission-review .review-document__page p').first().evaluate((p) => getComputedStyle(p).color);
const [red, green, blue] = ink.match(/\d+/g).map(Number);
assert.ok(red < 60 && green < 60 && blue < 60, `the sheet keeps dark ink in dark mode: ${ink}`);
step('the sheet keeps dark ink in dark mode');
await page.emulateMedia({ colorScheme: 'light' });

await page.locator('#submission-review-back').click();
await page.waitForURL(/\/documents$/);
const row = page.locator('.doc-row', { hasText: 'Redaction test' });
assert.match(await row.locator('.badge').first().innerText(), /^Ready$/);
assert.equal(await page.locator('#documents-ready-title').innerText(), 'Ready');
assert.equal(await page.locator('#documents-ready-title').locator('xpath=ancestor::section[1]').locator('.doc-row', { hasText: 'Redaction test' }).count(), 1);
step('Documents lists it under Ready');

assert.deepEqual(errors, []);
await browser.close();
console.log('redaction browser check passed');
