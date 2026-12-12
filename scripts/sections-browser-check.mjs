// Imports a memorandum with nested headings through the RECAP UI and checks
// that sections are found and nested, that every block is labelled by what
// it is in Structure view and the tree, that "Detect sections" rebuilds the
// same structure, and that pages (including a page break inside a section)
// agree between Document view and the review render.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/sections-browser-check.mjs
// Set CHROMIUM_PATH when Playwright's own browser does not match the
// installed Playwright version; screenshots go to SCREENSHOT_DIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const fixture = process.env.RECAP_FIXTURE || 'scripts/fixtures/filings/memorandum-sections.pdf';
const screenshotDir = process.env.SCREENSHOT_DIR || os.tmpdir();
const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(baseUrl);
await page.evaluate(() => localStorage.setItem('submissions', JSON.stringify([{ id: 'sections-test', title: 'Sections test', date: '2026-12-01', status: 'draft', submissionType: 'motion' }])));
await page.reload();
await page.getByRole('link', { name: 'Settings' }).click();
await page.locator('#courtlistener-api-token').fill('browser-flow-token');
await page.getByRole('button', { name: 'Save token', exact: true }).click();
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Sections campaign');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Sections browser test');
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

// Document view: sections add nothing to the page -- each heading appears
// once, with no generated section title.
const editor = page.locator('.tiptap');
assert.equal(await editor.locator('.classact-section-title').count(), 0);
assert.equal((await editor.innerText()).match(/III\. ARGUMENT/g).length, 1);
const sectionKinds = await editor.locator('[data-classact-section]').evaluateAll((elements) => elements.map((element) => element.dataset.sectionKind || ''));
assert.deepEqual(sectionKinds, ['memorandum', 'preliminary-statement', 'statement-of-facts', 'argument', '', '', '', '', 'conclusion']);
// Pagination passes through sections.
const pageNumbers = await editor.locator('.document-page-number').allInnerTexts();
assert.ok(pageNumbers.length >= 2, `pages: ${JSON.stringify(pageNumbers)}`);
assert.ok(await editor.locator('[data-classact-section] .document-page-gap').count() >= 1, 'a page ends inside a section');
await page.addStyleTag({ content: '.app-bar, header { position: static !important; }' });
await page.screenshot({ path: path.join(screenshotDir, 'sections-document.png'), fullPage: true });

// Structure view: every block is labelled by what it is, and sections nest.
await page.locator('[data-draft-view="block"]').click();
const structure = page.locator('#submission-draft-editor');
const labels = await structure.locator('.draft-block').evaluateAll((elements) => elements.map((element) => element.dataset.blockLabel));
assert.ok(!labels.includes('Text:') && !labels.includes('Block:'), `generic labels: ${JSON.stringify(labels)}`);
for (const label of ['Court heading:', 'Caption:', 'Memorandum:', 'Introduction:', 'Facts:', 'Argument:', 'Conclusion:', 'Section:', 'Paragraph:', 'Closing:', 'Signature:']) {
  assert.ok(labels.includes(label), `missing ${label}`);
}
const nesting = await structure.locator('.draft-block[data-block-label="Argument:"]').evaluate((argument) => {
  const sections = (element) => Array.from(element.querySelectorAll(':scope > .draft-block__children > .draft-block[data-block-family="section"]'));
  return sections(argument).map((section) => [section.querySelector('.draft-block__section-title').textContent.trim(), sections(section).map((child) => child.querySelector('.draft-block__section-title').textContent.trim())]);
});
assert.deepEqual(nesting, [
  ['A. Plaintiff Is Entitled to Judgment on the Contract Claim', ['1. The Agreement Is Unambiguous', '2. Defendant Breached the Agreement']],
  ["B. Defendant's Affirmative Defenses Fail", []],
]);
// A section's heading is its title, not a duplicate child block.
assert.equal(await structure.locator('.draft-block[data-block-label="Argument:"] > .draft-block__children > .draft-block[data-block-family="heading"]').count(), 0);
await page.screenshot({ path: path.join(screenshotDir, 'sections-structure.png'), fullPage: true });

// The tree sidebar shows the same hierarchy with typed labels.
await page.locator('#submission-draft-tree-sidebar-toggle').click();
const tree = await page.locator('.draft-tree').first().evaluate((root) => {
  const read = (list) => Array.from(list.querySelectorAll(':scope > .draft-tree__item')).map((item) => {
    const type = item.querySelector(':scope > .draft-tree__node .draft-tree__type')?.textContent.trim();
    const label = item.querySelector(':scope > .draft-tree__node .draft-tree__label')?.textContent.trim();
    const children = item.querySelector(':scope > .draft-tree');
    return children ? [type, label, read(children)] : [type, label];
  });
  return read(root);
});
const flat = JSON.stringify(tree);
assert.match(flat, /"Argument","III\. ARGUMENT",\[/);
assert.match(flat, /"Caption","Case No\. 3:26-cv-00777-SB"/);
assert.doesNotMatch(flat, /"Text"/);

// Detect sections again: same structure, one notification. (The outline is
// closed with its ✕ first.)
await page.locator('#submission-draft-tree-sidebar-float-toggle').click();
// Detect sections is on the Filing tab.
await page.locator('#draft-tab-special').click();
await page.locator('#submission-draft-detect-sections').click();
await page.waitForTimeout(300);
assert.match(await page.locator('body').innerText(), /9 sections detected/);
assert.deepEqual(await structure.locator('.draft-block[data-block-family="section"]').count(), 9);

// Review pages start with the same blocks as Document view's pages.
await page.locator('[data-draft-view="document"]').click();
await page.waitForTimeout(500);
const editorStarts = await page.evaluate(() => {
  const content = document.querySelector('.tiptap');
  const starts = [content.querySelector(':scope > :not(.document-page-start)')];
  content.querySelectorAll('.document-page-gap').forEach((gap) => starts.push(gap.nextElementSibling));
  return starts.map((element) => element?.textContent.trim().slice(0, 40));
});
await page.locator('#submission-move-review').click();
if (await page.locator('#submission-review-confirm-proceed').isVisible()) await page.locator('#submission-review-confirm-proceed').click();
await page.locator('#submission-review .review-document').waitFor({ timeout: 10000 });
const reviewStarts = await page.evaluate(() => Array.from(document.querySelectorAll('#submission-review .review-document__page'))
  .map((sheet) => sheet.querySelector('.review-document__body > *')?.textContent.trim().slice(0, 40)));
assert.deepEqual(reviewStarts, editorStarts);
// A section continued on a later sheet keeps its container there.
assert.ok(await page.locator('#submission-review .review-document__page:nth-child(2) [data-classact-section]').count() >= 1);
await page.screenshot({ path: path.join(screenshotDir, 'sections-review.png'), fullPage: true });

assert.deepEqual(errors, []);
await browser.close();
console.log('PASS: section detection and nesting, typed Structure view and tree, re-detection, paginated review');
