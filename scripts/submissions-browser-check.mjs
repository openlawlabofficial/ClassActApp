// Browser check of Documents and Submissions against the dev server
// (npm run dev -- --host 127.0.0.1): the document editor reached from
// Documents, a submission started from a document and taken through every
// step to a confirmed filing, a second filing in the case it opened, party
// roles, the filing package download, the schedule, search, an old
// document address, archiving and a reload.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const step = (message) => console.log(`  ✓ ${message}`);
const tab = (name) => page.locator('.app-tab', { hasText: name }).click();
const requirement = (id) => page.locator(`[data-requirement="${id}"]`);

await page.goto(baseUrl);
await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
await page.getByRole('button', { name: 'New campaign' }).first().click();
await page.locator('#campaign-field-title').fill('Filing campaign');
await page.locator('#campaignCourt-id').selectOption('us-cand');
await page.locator('#campaignCourt-division').fill('Oakland');
await page.getByRole('button', { name: 'Create campaign' }).click();
await page.waitForURL(/#\/c\//);
const campaignUrl = page.url().replace(/\/$/, '');
step('campaign created with a default court');

// Participants to name as plaintiffs.
const participants = ['Ana Rivera', 'Ben Okafor', 'Cara Lin'];
await page.evaluate(async (names) => {
  const campaignId = location.hash.split('/')[2];
  const request = indexedDB.open('classact-db');
  const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const tx = db.transaction('participantFilings', 'readwrite');
  names.forEach((name, index) => tx.objectStore('participantFilings').put({ id: `p-${index}`, campaign_id: campaignId, full_legal_name: name, email: `${index}@example.test`, created_at: new Date().toISOString() }));
  await new Promise((resolve) => { tx.oncomplete = resolve; });
}, participants);
await page.reload();
await tab('Submissions');
for (const name of ['Ana Rivera', 'Ben Okafor']) {
  await page.locator('#party-add-participant').selectOption({ label: name });
  await page.locator('#party-add-role').selectOption('proposed_plaintiff');
  await page.getByRole('button', { name: 'Assign' }).click();
  await page.locator('.party-list__item', { hasText: name }).waitFor();
}
step('two participants assigned the Proposed plaintiff role');

// A document drafted and moved to Review in the unchanged editor.
await tab('Documents');
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('Class Action Complaint');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({ index: 1 });
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
await page.locator('#begin-draft-blank').click();
await page.locator('.tiptap').first().click();
await page.keyboard.type('UNITED STATES DISTRICT COURT. Plaintiff Ben Okafor, SSN 123-45-6789, brings this class action. His card 4111 1111 1111 1111 was charged.');
await page.keyboard.press('Enter');
await page.keyboard.type('Private draft label: Cedar Valley.');
await page.keyboard.press('Enter');
await page.keyboard.type('Public heading: Cedar');
await page.keyboard.press('Shift+Enter');
await page.keyboard.type('Valley.');
await page.waitForTimeout(600);
await page.locator('#submission-move-review').click();
await page.locator('#submission-review-confirm-proceed').click();
await page.locator('#submission-review').waitFor();
// The card number is redacted in Review (taken out when the document is filed); the SSN is left for the privacy scan to find.
await page.locator('#review-redact-toggle').click();
for (const phrase of ['4111 1111 1111 1111', 'Cedar Valley']) {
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
  }, phrase));
  await page.locator('#review-redaction-mark').click();
}
await page.locator('#review-redaction-done').click();
assert.equal(await page.locator('#review-content-container [data-redaction="marked"]').count(), 2);
assert.equal(await page.locator('#submission-review-back').innerText(), 'Documents');
await page.locator('#submission-review-back').click();
await page.waitForURL(/\/documents$/);
const documentId = await page.evaluate(() => JSON.parse(localStorage.getItem('submissions')).find((item) => item.title === 'Class Action Complaint').id);
step('document drafted and reviewed in the editor, a card number redacted in Review; Back returns to Documents');

// An old document address under Submissions goes to Documents.
await page.goto(`${campaignUrl}/submissions/${documentId}`);
await page.waitForURL(new RegExp(`/documents/${documentId}$`));
await page.locator('#submission-review').waitFor();
await page.locator('#submission-review-back').click();
step('old submissions/<document> address redirects to the document');

// Start a submission from the document.
await page.locator('.doc-row', { hasText: 'Class Action Complaint' }).locator('.icon-button').click();
await page.getByRole('menuitem', { name: /Start a submission/ }).click();
assert.equal(await page.locator('#new-filing-type').inputValue(), 'complaint', 'the title decides the filing type');
await page.getByRole('button', { name: 'Start submission' }).click();
await page.waitForURL(/\/submissions\/[^/]+\/case$/);
const filingUrl = page.url().replace(/\/case$/, '');
assert.deepEqual(await page.locator('.party-chip > span:not(.party-chip__role)').allInnerTexts(), ['Ana Rivera', 'Ben Okafor']);
assert.match(await page.locator('#filing-workspace .page-subtitle').innerText(), /Northern District of California · Oakland/);
await page.locator('#defendant-name').fill('Acme Logistics, Inc.');
await page.locator('.parties__column').nth(1).getByRole('button', { name: 'Add' }).click();
await requirement('parties-confirmed').getByRole('button', { name: /Confirm/ }).click();
await page.locator('#confirm-by').fill('Jordan Lee');
await page.getByRole('button', { name: 'Confirm', exact: true }).click();
await requirement('parties-confirmed').locator('.req__record').waitFor();
assert.equal(await page.locator('.filing-steps__link.is-done', { hasText: 'Court and case' }).count(), 1);
step('new case in the campaign court, proposed plaintiffs suggested, parties confirmed');

// Documents: the version to file, the cover sheet and a summons per defendant.
await page.locator('.filing-steps__link[href$="/documents"]').click();
assert.match(await requirement('cover-sheet').innerText(), /Civil cover sheet \(JS 44\)/);
await requirement('summons').getByRole('button', { name: 'Prepare summonses' }).click();
await page.locator('.package-row', { hasText: 'Proposed summons: Acme Logistics, Inc.' }).waitFor();
assert.equal(await page.locator('.package-row').count(), 2);
assert.match(await page.locator('.package-row', { hasText: 'Class Action Complaint' }).innerText(), /Version ready/);
await requirement('cover-sheet').getByRole('button', { name: 'Not needed…' }).click();
await page.locator('#text-dialog-value').fill('Filed separately by co-counsel');
await page.getByRole('button', { name: 'Mark not needed' }).click();
await requirement('cover-sheet').locator('.req__record', { hasText: 'Filed separately' }).waitFor();
const summonsDocument = await page.evaluate(() => JSON.parse(localStorage.getItem('submissions')).find((item) => item.title.startsWith('Summons:')).document);
assert.equal(summonsDocument.content.filter((node) => node.type === 'paragraph' && !node.content?.length).length, 0, 'no empty paragraphs in the generated summons');
assert.ok(summonsDocument.content.some((node) => node.attrs?.blankLinesBefore > 0), 'its blank lines are spacing on the block below');
step('summons prepared as a document (blank lines kept as spacing); cover sheet waived with a reason');

// Court rules and privacy: automatic checks and confirmations by a person.
await page.locator('.filing-steps__link[href$="/rules"]').click();
assert.ok(await page.locator('.req__kind--auto').count() >= 4);
assert.match(await page.locator('.filing__main').innerText(), /Numbered pleading lines/);
await page.locator('.filing-steps__link[href$="/privacy"]').click();
assert.match(await page.locator('.req__findings').innerText(), /123-45-6789/);
assert.doesNotMatch(await page.locator('.req__findings').innerText(), /4111/, 'redacted text is not scanned');
assert.match(await page.locator('[data-requirement^="privacy-scan:"]').first().innerText(), /2 redacted passages are left out of the scan/);
assert.equal(await page.locator('.req--attention .req__kind--auto').count() >= 1, true);
step('formatting checks against N.D. Cal. rules; SSN found by the privacy scan, the redacted card number not');

// Approval and payment.
await page.locator('.filing-steps__link[href$="/approval"]').click();
await page.getByRole('button', { name: 'Record approval…' }).click();
await page.locator('#approval-name').fill('Jordan Lee');
await page.getByRole('button', { name: 'Record approval', exact: true }).click();
await page.getByLabel(/Pay online when filing/).check();
await page.locator('#fee-amount').waitFor();
assert.equal(await page.locator('#fee-amount').inputValue(), '405');
await page.getByLabel(/Payment is arranged/).check();
await requirement('fee').locator('.req__status').waitFor();
assert.match(await requirement('fee').getAttribute('class'), /req--met/);
step('attorney approval recorded; $405 fee arranged');

// File: the package, the court's site and the submission.
await page.locator('.filing-steps__link[href$="/file"]').click();
assert.ok(await page.getByRole('button', { name: /Open CM\/ECF/ }).isVisible());
const downloadPackage = page.locator('.filing__main').getByRole('button', { name: 'Download package' });

// A saved render with an invalid redaction must never make an instructions-only ZIP.
await page.addInitScript((id) => {
  if (window !== window.top) return;
  // The app saves the current draft on unload. Change the fixture before
  // the app reads storage on the next load and restore it on the following one.
  const key = 'test.originalReviewHtml';
  const original = sessionStorage.getItem(key);
  if (original === '') return;
  const documents = JSON.parse(localStorage.getItem('submissions'));
  const doc = documents.find((entry) => entry.id === id);
  const render = doc.reviewRenders.find((entry) => entry.id === doc.activeReviewRenderId);
  if (original === null) {
    sessionStorage.setItem(key, render.html);
    render.html += '<span data-redaction="applied" data-redaction-box="layout">invalid box</span>';
  } else {
    sessionStorage.setItem(key, '');
    render.html = original;
  }
  localStorage.setItem('submissions', JSON.stringify(documents));
}, documentId);
await page.reload();
let emptyDownload = false;
const onEmptyDownload = () => { emptyDownload = true; };
page.on('download', onEmptyDownload);
await downloadPackage.click();
await page.locator('.toast--error', { hasText: 'Package not prepared' }).getByText(/redacted export failed validation/).waitFor();
assert.equal(emptyDownload, false);
assert.doesNotMatch(await requirement('package').getAttribute('class'), /req--met/);
page.off('download', onEmptyDownload);
step('an invalid redaction reports the error without downloading or marking the package prepared');
await page.reload();

const [download] = await Promise.all([page.waitForEvent('download'), downloadPackage.click()]);
const zipPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'classact-package-')), 'package.zip');
await download.saveAs(zipPath);
let packaged = null;
try {
  packaged = execFileSync('python3', ['-I', '-c', 'import sys,zipfile,os;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()));z.extractall(os.path.dirname(sys.argv[1]))', zipPath], { encoding: 'utf8' }).trim();
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (packaged) {
  // Only what is uploaded, plus the instruction sheet; no manifest, no HTML documents.
  assert.equal(packaged, '00-filing-instructions-not-for-filing.html|01-class-action-complaint.pdf');
  const folder = path.dirname(zipPath);
  const sheet = fs.readFileSync(path.join(folder, '00-filing-instructions-not-for-filing.html'), 'utf8');
  assert.match(sheet, /This sheet is not filed/);
  assert.match(sheet, /Missing from this package:<\/strong><ul><li>Proposed summons: Acme Logistics, Inc\. No version to file/, 'the summons not yet reviewed is listed as missing');
  assert.doesNotMatch(sheet, /Filed separately by co-counsel/, 'reasons for items marked not needed stay in ClassAct');
  const bytes = new Uint8Array(fs.readFileSync(path.join(folder, '01-class-action-complaint.pdf')));
  assert.equal(new TextDecoder().decode(bytes.slice(0, 8)), '%PDF-1.7');
  const latin = new TextDecoder('latin1').decode(bytes);
  assert.match(latin, /pdfaid:part>2</, 'PDF/A-2 identification');
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const parsed = await PDFDocument.load(bytes, { updateMetadata: false });
  const intent = parsed.catalog.lookup(PDFName.of('OutputIntents')).lookup(0);
  assert.equal(intent.get(PDFName.of('S')).toString(), '/GTS_PDFA1', 'PDF/A output intent');
  assert.equal(parsed.getTitle(), 'Redacted document');
  assert.equal(parsed.getAuthor(), undefined);
  assert.equal(parsed.getSubject(), undefined);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false }).promise;
  const first = await pdf.getPage(1);
  const [, , width, height] = first.view;
  assert.deepEqual([Math.round(width), Math.round(height)], [612, 792], 'US Letter');
  let text = '';
  for (let number = 1; number <= pdf.numPages; number += 1) {
    // eslint-disable-next-line no-await-in-loop
    const content = await (await pdf.getPage(number)).getTextContent();
    text += `${content.items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('')}\n`;
  }
  const flat = text.replace(/\s+/g, ' ');
  assert.match(flat, /UNITED STATES DISTRICT COURT\. Plaintiff Ben Okafor/, 'the text is searchable, with its spaces');
  assert.match(flat, /123-45-6789/);
  assert.doesNotMatch(flat, /4111/, 'the redacted card number is not in the PDF');
  assert.match(flat, /Public heading: Cedar Valley/, 'the visible occurrence split by a hard line break is retained');
  assert.equal(flat.match(/Cedar Valley/g)?.length, 1, 'the marked occurrence is omitted');
  try {
    const listed = execFileSync('pdffonts', [path.join(folder, '01-class-action-complaint.pdf')], { encoding: 'utf8' });
    listed.split('\n').slice(2).filter(Boolean).forEach((line) => assert.match(line, /\byes\s+yes\s+yes\b/, `font embedded, subset, with Unicode map: ${line}`));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
await requirement('package').locator('.req__status').waitFor();
assert.match(await requirement('package').getAttribute('class'), /req--met/);
assert.equal(await page.evaluate((url) => JSON.parse(localStorage.getItem('classact.filings')).find((filing) => url.endsWith(filing.id)).status, filingUrl), 'preparing', 'downloading or opening the court site records nothing');
await page.getByRole('button', { name: 'Record submission…' }).click();
await page.getByRole('button', { name: 'Record submission', exact: true }).click();
await page.waitForURL(/\/track$/);
assert.match(await page.locator('#filing-workspace .filing__title-row .status-pill').innerText(), /Submitted/);
step('package downloaded: the complaint as text-searchable PDF/A (Letter, fonts embedded, redaction taken out) and a not-for-filing instruction sheet; submission recorded explicitly; status Submitted');

// Track: the court's confirmation, the case it opened and follow-ups.
await page.getByRole('button', { name: 'Record confirmation…' }).click();
await page.locator('#confirm-case').fill('4:26-cv-09999');
await page.locator('#confirm-docket').fill('1');
await page.getByRole('button', { name: 'Record confirmation', exact: true }).click();
await page.locator('#filing-workspace .filing__title-row .status-pill', { hasText: 'Confirmed' }).waitFor();
await page.locator('.suggestion', { hasText: '4(m)' }).getByRole('button', { name: 'Add' }).click();
await page.locator('.task', { hasText: '4(m)' }).waitFor();
// 90 days after the filed date, which defaults to today.
const serviceDue = new Date();
serviceDue.setDate(serviceDue.getDate() + 90);
assert.match(await page.locator('.task', { hasText: '4(m)' }).innerText(), new RegExp(`Due ${serviceDue.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`));
assert.match(await page.locator('#filing-workspace .package-files').last().innerText(), /Filed copy/);
// The filed copy is the PDF that was in the package: the same version gives the same file.
const [filedCopy] = await Promise.all([page.waitForEvent('download'), page.locator('#filing-workspace .package-files').last().getByRole('button', { name: 'Filed copy' }).first().click()]);
assert.match(filedCopy.suggestedFilename(), /-as-filed\.pdf$/);
const filedPath = path.join(path.dirname(zipPath), 'filed-copy.pdf');
await filedCopy.saveAs(filedPath);
if (packaged) assert.ok(fs.readFileSync(filedPath).equals(fs.readFileSync(path.join(path.dirname(zipPath), '01-class-action-complaint.pdf'))), 'the filed copy is byte for byte the PDF in the package');
step('confirmation recorded; Rule 4(m) service deadline added; filed copy kept as the packaged PDF');

// The case is in the campaign and the plaintiffs are now Plaintiffs.
await page.goto(`${campaignUrl}/submissions`);
assert.match(await page.locator('.case-list').innerText(), /4:26-cv-09999/);
assert.equal(await page.locator('.party-list__item select').first().inputValue(), 'plaintiff');
await page.getByRole('button', { name: 'New submission' }).first().click();
await page.locator('#new-filing-type').selectOption('motion');
await page.getByRole('button', { name: 'Start submission' }).click();
await page.waitForURL(/\/case$/);
assert.match(await page.locator('#filing-workspace .eyebrow').innerText(), /4:26-cv-09999/);
assert.deepEqual(await page.locator('.party-chip > span:not(.party-chip__role)').allInnerTexts(), ['Ana Rivera', 'Ben Okafor']);
assert.equal(await page.locator('[data-requirement="cover-sheet"]').count(), 0);
step('a motion in the new case keeps its number and its named parties');

// Schedule, search and Documents.
await page.goto(`${campaignUrl}/schedule`);
assert.match(await page.locator('#schedule-agenda-view').innerText(), /Serve the summons/);
await page.goto(`${campaignUrl}/search`);
await page.locator('.search__types, [role="tablist"], .chip-group').first().waitFor().catch(() => {});
assert.match(await page.locator('#browser').innerText(), /Submissions/);
await page.goto(`${campaignUrl}/documents`);
assert.match(await page.locator('.doc-row').filter({ has: page.locator('.doc-row__title', { hasText: /^Class Action Complaint$/ }) }).innerText(), /In submissions?:/);
step('follow-up on the schedule; submissions in search; documents show where they are used');

// Archive, then reload: records persist.
await page.goto(`${campaignUrl}/submissions`);
const complaintRow = page.locator('.filing-row').filter({ has: page.locator('.filing-row__title', { hasText: /^Class Action Complaint$/ }) });
await complaintRow.locator('.icon-button').click();
await page.getByRole('menuitem', { name: 'Archive' }).click();
await complaintRow.waitFor({ state: 'detached' });
await page.reload();
await page.getByRole('button', { name: /Show archived \(1\)/ }).click();
assert.match(await complaintRow.innerText(), /Archived/);
step('archived submissions leave active tracking and survive a reload');

// Phone: six tabs fit the bottom bar.
await page.setViewportSize({ width: 390, height: 844 });
const tabs = await page.locator('.app-tab').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
assert.equal(new Set(tabs.map(Math.round)).size, 1, 'all tabs on one row');

assert.deepEqual(errors, []);
console.log('PASS: Documents and the unchanged editor, Submissions from court and case to confirmed filing, party roles, package, schedule, search, legacy addresses, archive');
await browser.close();
