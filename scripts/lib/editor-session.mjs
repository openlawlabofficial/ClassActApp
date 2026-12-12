// Opens the app in a fresh browser page, creates a campaign and a document,
// and imports the memorandum fixture through Begin draft's RECAP search
// (mocked), leaving the editor in Document view. Shared by the browser
// checks that drive the submission editor.
import fs from 'node:fs';
import { chromium } from '@playwright/test';

export const baseUrl = process.env.APP_URL || 'http://127.0.0.1:5173';

export async function launch({ width = 1400, height = 1000 } = {}) {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { browser, page, errors };
}

export async function openImportedDocument(page, { fixture = 'scripts/fixtures/filings/memorandum-sections.pdf', campaign = 'Editor campaign', title = 'Editor browser test', participants = [] } = {}) {
  await page.goto(baseUrl);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.locator('#courtlistener-api-token').fill('browser-flow-token');
  await page.getByRole('button', { name: 'Save token', exact: true }).click();
  await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
  await page.getByRole('button', { name: 'New campaign' }).first().click();
  await page.locator('#campaign-field-title').fill(campaign);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  if (participants.length) {
    // Participants straight into this campaign's store, as intake would.
    await page.waitForURL(/#\/c\//);
    await page.evaluate(async (names) => {
      const campaignId = location.hash.split('/')[2];
      const request = indexedDB.open('classact-db');
      const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const tx = db.transaction('participantFilings', 'readwrite');
      names.forEach((name, index) => tx.objectStore('participantFilings').put({ id: `p-${index}`, participant_id: `P-${index + 1}`, campaign_id: campaignId, full_legal_name: name, occupation: 'Grower', created_at: new Date().toISOString() }));
      await new Promise((resolve) => { tx.oncomplete = resolve; });
    }, participants);
    await page.reload();
  }
  await page.locator('.app-tab', { hasText: 'Documents' }).click();
  await page.locator('#submission-add-toggle').click();
  await page.locator('#submission-form input[name=title]').fill(title);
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
  await dismissToasts(page);
}

// Notifications sit over the bottom of the editor; a check that points at
// something there takes them away first.
export function dismissToasts(page) {
  return page.evaluate(() => document.querySelectorAll('.toast').forEach((toast) => toast.remove()));
}

// The open document's stored record.
export function storedDocument(page) {
  return page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('submissions') || '[]');
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
    return records.find((record) => record.id === id) || records.find((record) => record.title === 'Editor browser test') || records[records.length - 1];
  });
}
