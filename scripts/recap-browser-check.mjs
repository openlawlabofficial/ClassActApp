import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const fixture = process.env.RECAP_FIXTURE || 'corporate-disclosure.pdf';
const browser = await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e=>errors.push(e.message));
await page.goto('http://127.0.0.1:5173');
await page.evaluate(()=>localStorage.setItem('submissions', JSON.stringify([{id:'audit-test',title:'RECAP test',date:'2026-12-01',status:'draft',submissionType:'motion'}])));
await page.reload();
await page.getByRole('link', {name:'Settings'}).click();
await page.locator('#courtlistener-api-token').fill('browser-flow-token');
await page.getByRole('button', {name:'Save token',exact:true}).click();
await page.getByRole('link', {name:'ClassAct, all campaigns'}).click();
await page.getByRole('button', {name:'New campaign'}).first().click();
await page.locator('#campaign-field-title').fill('Audit campaign');
await page.getByRole('button', {name:'Create campaign'}).click();
await page.locator('.app-tab', {hasText:'Documents'}).click();
await page.locator('#submission-add-toggle').click();
await page.locator('#submission-form input[name=title]').fill('RECAP browser test');
await page.locator('#submission-form input[name=date]').fill('2026-12-01');
await page.locator('#submission-form-type').selectOption({index:1});
await page.locator('#submission-form button[type=submit]').click();
await page.getByRole('button', {name:'Begin draft',exact:true}).last().click();
await page.route('**/api/recap/search?**', route=>route.fulfill({json:{results:[{caseName:'Demo',recap_documents:[{id:1,is_available:true,filepath_local:'gov.uscourts.test.pdf',description:'Synthetic filing'}]}]}}));
await page.route('**/api/recap/document?**', route=>route.fulfill({contentType:'application/pdf',body:fs.readFileSync('scripts/fixtures/filings/' + fixture)}));
await page.route('**/api/recap/document-text?**', route=> { assert.equal(route.request().headers()['x-classact-courtlistener-token'], 'browser-flow-token'); return route.fulfill({json:{plainText: 'Case 1:26-cv-00001 Document 1 Filed 11/17/26 Page 1 of 1\nRepeated OCR header\nRepeated OCR header\nRepeated OCR header\n' + Array.from({length:20}, (_, index) => `${index + 1} SCANNED PAGE TWO recovered line ${String.fromCharCode(65 + index)}`).join('\n')}}) });
await page.route('**/api/recap/layout-ocr', route=>route.fulfill({status:503,json:{error:'Layout service unavailable in test'}}));
await page.locator('#begin-draft-recap-query').fill('Demo');
await page.locator('#begin-draft-recap-query').press('Enter');
await page.locator('[data-recap-import]').click();
await page.waitForTimeout(2000);
if (fixture !== 'corporate-disclosure.pdf') {
  const count = await page.evaluate(()=>JSON.parse(localStorage.getItem('submissionTemplates')||'[]').length);
  if (fixture === 'diagnostic-scan.pdf') {
    assert.equal(count, 1);
    const importedText = await page.locator('.tiptap').innerText();
    assert.match(importedText, /SCANNED PAGE TWO/);
    assert.doesNotMatch(importedText, /Repeated OCR header|Filed 11\/17\/26|\b1 SCANNED|\b20 SCANNED/);
    const savedTemplates = await page.evaluate(()=>localStorage.getItem('submissionTemplates'));
    assert.doesNotMatch(savedTemplates, /Repeated OCR header|Filed 11\/17\/26|20 SCANNED/);
  } else {
    assert.equal(count, 0);
    assert.match(await page.locator('.recap-result__notice').innerText(), /No template was saved/);
    // Rejection is the default; importing the readable pages is an explicit
    // choice, and the unreadable page is marked where it belongs.
    await page.locator('.recap-result__notice button').click();
    await page.waitForTimeout(1000);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('submissionTemplates')||'[]').length), 1);
    assert.match(await page.locator('.tiptap').innerText(), /\[Page \d+ of the original filing could not be read/);
    assert.match(await page.locator('body').innerText(), /Imported with unreadable pages/);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: RECAP OCR coverage check for ' + fixture);
  await browser.close();
  process.exit(0);
}
assert.match(await page.locator('.tiptap').innerText(), /CERTIFICATE OF SERVICE/);
await page.locator('.tiptap').click();
await page.keyboard.press('Control+End');
await page.keyboard.type(' Browser verification edit.');
await page.waitForTimeout(750);
assert.match(await page.evaluate(()=>localStorage.getItem('submissions')), /Browser verification edit/);
await page.locator('[data-draft-view="block"]').click();
await page.locator('[data-draft-view="document"]').click();
assert.match(await page.locator('.tiptap').innerText(), /Browser verification edit/);
// A failed write must not claim success or discard the in-memory edit.
await page.evaluate(() => {
  window.originalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (key === 'submissions') throw new DOMException('Injected quota failure', 'QuotaExceededError');
    return window.originalSetItem.call(this, key, value);
  };
});
await page.locator('.tiptap').click();
await page.keyboard.press('Control+End');
await page.keyboard.type(' Recoverable edit.');
await page.waitForTimeout(750);
assert.match(await page.locator('#submission-draft-status').innerText(), /not saved/);
assert.doesNotMatch(await page.evaluate(()=>localStorage.getItem('submissions')), /Recoverable edit/);
await page.evaluate(()=>Storage.prototype.setItem = window.originalSetItem);
await page.keyboard.type(' Retry.');
await page.waitForTimeout(750);
assert.match(await page.evaluate(()=>localStorage.getItem('submissions')), /Recoverable edit/);
// Reimporting the same PDF must neither duplicate its template nor silently replace work.
await page.locator('#draft-tab-file').click();
await page.locator('#submission-begin-draft').click();
await page.locator('#begin-draft-recap-query').fill('Demo again');
await page.locator('#begin-draft-recap-query').press('Enter');
page.once('dialog', dialog => dialog.dismiss());
await page.locator('[data-recap-import]').click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('submissionTemplates')).length), 1);
assert.match(await page.locator('.tiptap').innerText(), /Recoverable edit/);
await page.keyboard.press('Escape');
// Failed replacement leaves both editor views and storage on the previous draft.
const storedDraftDocument = () => page.evaluate(()=>JSON.parse(localStorage.getItem('submissions')).find(item=>item.title==='RECAP browser test').document);
const beforeReplacement = await storedDraftDocument();
for (const action of ['#begin-draft-use-template', '#begin-draft-blank', '[data-recap-import]']) {
  await page.locator('#draft-tab-file').click();
  await page.locator('#submission-begin-draft').click();
  await page.evaluate(() => {
    Storage.prototype.setItem = function(key, value) {
      if (key === 'submissions') throw new DOMException('Injected replacement quota failure', 'QuotaExceededError');
      return window.originalSetItem.call(this, key, value);
    };
  });
  page.once('dialog', dialog => dialog.accept());
  await page.locator(action).click();
  await page.waitForTimeout(500);
  assert.deepEqual(await storedDraftDocument(), beforeReplacement);
  assert.match(await page.locator('.tiptap').innerText(), /Recoverable edit/);
  assert.match(await page.locator('body').innerText(), /Draft could not be replaced/);
  await page.evaluate(()=>Storage.prototype.setItem = window.originalSetItem);
  await page.keyboard.press('Escape');
  await page.locator('[data-draft-view="block"]').click();
  await page.locator('[data-draft-view="document"]').click();
  assert.match(await page.locator('.tiptap').innerText(), /Recoverable edit/);
}
await page.evaluate(() => {
  Storage.prototype.setItem = function(key, value) {
    if (key === 'submissions') throw new DOMException('Injected review quota failure', 'QuotaExceededError');
    return window.originalSetItem.call(this, key, value);
  };
});
await page.locator('#submission-move-review').click();
if (await page.locator('#submission-review-confirm-proceed').isVisible()) await page.locator('#submission-review-confirm-proceed').click();
await page.waitForTimeout(500);
assert.equal(await page.locator('#submission-review').isVisible(), false);
assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('submissions')).find(item=>item.title==='RECAP browser test').status), 'draft');
await page.evaluate(()=>Storage.prototype.setItem = window.originalSetItem);
await page.locator('#submission-move-review').click();
if (await page.locator('#submission-review-confirm-proceed').isVisible()) await page.locator('#submission-review-confirm-proceed').click();
await page.waitForTimeout(750);
assert.equal(await page.locator('#submission-review-validation-list').innerText(), '');
assert.equal(await page.locator('#submission-review').isVisible(), true);
assert.deepEqual(errors, []);
assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('submissionTemplates')||'[]').length), 1);
await page.reload();
assert.match(await page.evaluate(()=>localStorage.getItem('submissions')), /Recoverable edit/);
await page.locator('.app-tab', {hasText:'Documents'}).click(); // templates live in Documents
const templateCount = () => page.evaluate(()=>JSON.parse(localStorage.getItem('submissionTemplates')||'[]').length);
const convertDocument = async (fixture) => {
  await page.locator('#template-document-import-input').setInputFiles('scripts/fixtures/filings/' + fixture);
  await page.locator('[data-template-convert][aria-busy="false"]').waitFor();
};
for (const fixture of ['diagnostic-scan.pdf', 'diagnostic-hybrid.pdf']) {
  await convertDocument(fixture);
  assert.equal(await templateCount(), 1, fixture + ' must not create an incomplete template');
  assert.match(await page.locator('body').innerText(), /No template was saved/);
}
// Restore helper after navigation, then inject only the template storage failure.
await page.reload();
await page.locator('.app-tab', {hasText:'Documents'}).click(); // templates live in Documents
await page.evaluate(() => {
  window.originalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (key === 'submissionTemplates') throw new DOMException('Injected template quota failure', 'QuotaExceededError');
    return window.originalSetItem.call(this, key, value);
  };
});
await convertDocument('diagnostic-digital.pdf');
assert.equal(await templateCount(), 1);
await page.evaluate(()=>Storage.prototype.setItem = window.originalSetItem);
for (let attempt = 0; attempt < 2; attempt++) {
  await convertDocument('diagnostic-digital.pdf');
  assert.equal(await templateCount(), 2, 'retry must create one template');
}
assert.deepEqual(errors, []);
console.log('PASS: synthetic PDF import, edit, views, durable reload, review, failed saves, incomplete-page rejection, idempotent template retry');
await browser.close();
