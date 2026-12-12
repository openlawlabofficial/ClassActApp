// Import a synthetic two-page motion through the RECAP UI.
// Search and download transport are intercepted for reproducibility; the
// PDF bytes are parsed by the real application. Start the app first:
//   npm run dev -- --host 127.0.0.1
//   node scripts/stokes-browser-check.mjs
// Screenshots go to SCREENSHOT_DIR (default: the OS temp directory).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const fixture = process.env.RECAP_FIXTURE || 'scripts/fixtures/filings/service-motion.pdf';
const screenshotDir = process.env.SCREENSHOT_DIR || os.tmpdir();
const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';

// CHROMIUM_PATH points at a preinstalled browser when Playwright's own
// download does not match this project's Playwright version.
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(baseUrl);
await page.evaluate(() => localStorage.setItem('submissions', JSON.stringify([{ id: 'audit-test', title: 'RECAP test', date: '2026-12-01', status: 'draft', submissionType: 'motion' }])));
await page.reload();
await page.getByRole('link', { name: 'Settings' }).click();
await page.locator('#courtlistener-api-token').fill('browser-flow-token');
await page.getByRole('button', { name: 'Save token', exact: true }).click();
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Audit campaign');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.locator('.app-tab', { hasText: 'Documents' }).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('RECAP browser test');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.route('**/api/recap/search?**', (route) => route.fulfill({ json: { results: [{ caseName: 'Sample v. Department of Education', recap_documents: [{ id: 1, is_available: true, filepath_local: 'gov.uscourts.test.pdf', description: 'Synthetic filing' }] }] } }));
await page.route('**/api/recap/document?**', (route) => route.fulfill({ contentType: 'application/pdf', body: fs.readFileSync(fixture) }));
await page.route('**/api/recap/layout-ocr', (route) => route.fulfill({ status: 503, json: { error: 'Layout service unavailable in test' } }));
await page.locator('#begin-draft-recap-query').fill('Sample');
await page.locator('#begin-draft-recap-query').press('Enter');
await page.locator('[data-recap-import]').click();
await page.locator('.tiptap [data-title-block]').waitFor({ timeout: 15000 });

const editor = page.locator('.tiptap');
const text = await editor.innerText();
assert.match(text, /Respectfully submitted/);
assert.match(text, /MORGAN Q\. EXAMPLE/);
assert.doesNotMatch(text, /Case 1:26-cv-00042-TST\s+Document 20/);
// The body is one paragraph, not centred.
const body = editor.locator('p').filter({ hasText: 'The United States of America moves' }).first();
assert.match(await body.innerText(), /Plaintiff to Effect Proper Service/);
assert.notEqual(await body.evaluate((element) => getComputedStyle(element).textAlign), 'center');
// The double-spaced body keeps the filing's line spacing.
const bodyLineHeight = await body.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight) / parseFloat(getComputedStyle(element).fontSize));
assert.ok(Math.abs(bodyLineHeight - 2.15) < 0.05, `body line height ${bodyLineHeight}`);
// The main signature block stops before the certificates.
const signatureText = await editor.locator('[data-signature-block]').first().innerText();
assert.match(signatureText, /JORDAN R\. SAMPLE/);
assert.doesNotMatch(signatureText, /CERTIFICAT/);
assert.equal(await editor.locator('[data-certificate-block]').count(), 2);
// No stray footer page number.
assert.ok(!(await editor.locator('p').allInnerTexts()).some((value) => value.trim() === '2'));
// Document view is paginated: page gaps with page numbers, from measurement.
await page.waitForTimeout(500);
const pageLabels = await page.locator('.tiptap .document-page-number').allInnerTexts();
assert.ok(pageLabels.length >= 2, `expected page labels, got ${JSON.stringify(pageLabels)}`);
assert.match(pageLabels[0], /Page 1 of \d+/);
await page.screenshot({ path: path.join(screenshotDir, 'stokes-document.png'), fullPage: true });

// Structure view: fields, merged per party; split lines are named by role.
await page.locator('[data-draft-view="block"]').click();
const fieldValues = await page.locator('.draft-fields__input').evaluateAll((elements) => elements.map((element) => element.value));
assert.ok(fieldValues.includes('AVERY SAMPLE, on behalf of\nminor X.Y.'), 'party name is one field');
assert.ok(fieldValues.includes('minor X.Y.') === false);
assert.ok(fieldValues.some((value) => /^UNITED STATES’S CROSS-MOTION TO DISMISS, OR,\nIN THE ALTERNATIVE/.test(value)), 'title is one field');
assert.ok(fieldValues.includes('MORGAN Q. EXAMPLE\nUnited States Attorney'));
assert.ok(fieldValues.includes('/s/ Jordan R. Sample'));
const structureText = await page.locator('#submission-draft-editor').innerText();
assert.doesNotMatch(structureText, /Untitled \d+/);
await page.screenshot({ path: path.join(screenshotDir, 'stokes-structure.png'), fullPage: true });

// Editing a grouped field in Structure view rewrites each printed line.
const partyInput = page.locator('.draft-fields__input').filter({ hasText: '' }).and(page.locator('textarea')).first();
await partyInput.fill('JANE ROE, on behalf of\nminor A.B.');
await partyInput.dispatchEvent('change');
await page.locator('[data-draft-view="document"]').click();
const captionText = await editor.locator('[data-caption-block]').innerText();
assert.match(captionText, /JANE ROE, on behalf of/);
assert.match(captionText, /minor A\.B\.,/);
assert.doesNotMatch(captionText, /AVERY/);

// The review render uses the editor's own pages: same count, and each page
// starts with the same block Document view starts it with.
await page.waitForTimeout(500);
const editorPages = await page.evaluate(() => {
  const content = document.querySelector('.tiptap');
  const starts = [content.querySelector(':scope > :not(.document-page-start)')];
  content.querySelectorAll(':scope > .document-page-gap').forEach((gap) => starts.push(gap.nextElementSibling));
  // Certificate labels are editor chrome. Compare the printable heading and body.
  return starts.map((element) => (element.querySelector(':scope > .certificate-block-content') || element).textContent.trim().slice(0, 40));
});
await page.locator('#submission-move-review').click();
if (await page.locator('#submission-review-confirm-proceed').isVisible()) await page.locator('#submission-review-confirm-proceed').click();
await page.locator('#submission-review .review-document').waitFor({ timeout: 10000 });
const reviewPages = await page.evaluate(() => Array.from(document.querySelectorAll('#submission-review .review-document__page'))
  .map((sheet) => {
    const first = sheet.querySelector('.review-document__body > *');
    return (first.querySelector(':scope > .certificate-block-content') || first).textContent.trim().slice(0, 40);
  }));
assert.deepEqual(reviewPages, editorPages);
assert.match(await page.locator('#submission-review .review-document__footer').first().innerText(), /Page 1 of 2/);
await page.screenshot({ path: path.join(screenshotDir, 'stokes-review.png'), fullPage: true });

assert.deepEqual(errors, []);
await browser.close();
console.log('PASS: Service motion synthetic PDF import, fields, spacing, pagination, both editor views and review pages');
