// Browser check (starts its own dev server): Documents grouped In progress,
// Ready, History and Archive with the archive settings; Submissions grouped
// by case, with a case selected from Cases and unselected again; and a stat
// saved from Explore listing its linked participant filings with names in
// Data Studio.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { generateSyntheticCase } from './analysis/fixtures/synthetic-case.mjs';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const step = (message) => console.log(`  ✓ ${message}`);
const shot = (name) => (process.env.SCREENSHOT_DIR ? page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/${name}.png`, fullPage: true }) : null);
const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();

try {
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(error.stack || error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|frame-ancestors.*ignored/.test(message.text())) errors.push(message.text());
  });

  const data = generateSyntheticCase();
  const campaign = {
    ...data.campaign,
    proceedings: [
      { id: 'case-rivera', title: 'Rivera v. Acme', caseNumber: '3:26-cv-01234', court: { id: 'us-cand' }, plaintiffs: [{ name: 'Ana Rivera' }], defendants: [{ name: 'Acme Logistics, Inc.' }] },
      { id: 'case-state', caseNumber: 'CGC-26-555', court: { id: 'us-cand' }, plaintiffs: [{ name: 'Ben Okafor' }], defendants: [{ name: 'Acme Logistics, Inc.' }] },
    ],
  };
  const doc = (id, title, fields = {}) => ({
    id, title, campaign_id: campaign.id, status: 'draft', submissionType: 'Motion', createdAt: daysAgo(300), lastDraftUpdatedAt: daysAgo(250), ...fields,
  });
  const documents = [
    doc('doc-draft', 'Draft motion'),
    doc('doc-ready', 'Ready declaration', { completedAt: daysAgo(3) }),
    doc('doc-filed', 'Filed complaint', { completedAt: daysAgo(30) }),
    doc('doc-old', 'Old opposition', { completedAt: daysAgo(200) }),
    doc('doc-archived', 'Archived reply', { completedAt: daysAgo(400), archivedAt: daysAgo(100), archivedBy: 'settings' }),
  ];
  const filing = (id, title, status, proceedingId, documentIds, submittedDaysAgo = 20, extra = {}) => ({
    id, title, campaign_id: campaign.id, filingType: 'motion', caseMode: 'existing', proceedingId, status,
    items: documentIds.map((documentId) => ({ source: 'document', documentId, role: 'main' })),
    submission: status === 'submitted' || status === 'confirmed' ? { submittedAt: daysAgo(submittedDaysAgo), submittedBy: 'Test' } : null,
    confirmation: status === 'confirmed' ? { confirmedAt: daysAgo(submittedDaysAgo - 1), filedDate: daysAgo(submittedDaysAgo - 1).slice(0, 10) } : null,
    ...extra,
  });
  const filings = [
    filing('f-rivera-filed', 'Motion to compel', 'submitted', 'case-rivera', ['doc-filed']),
    filing('f-rivera-old', 'Opposition', 'confirmed', 'case-rivera', ['doc-old'], 120),
    filing('f-state', 'State motion', 'preparing', 'case-state', ['doc-ready']),
    filing('f-new', 'Class Action Complaint', 'preparing', null, ['doc-draft'], 0, { filingType: 'complaint', caseMode: 'new' }),
  ];

  // Documents and submissions are seeded before the app starts: on leaving a
  // page the app writes the documents it holds back to storage.
  await page.addInitScript(({ documents, filings }) => {
    if (sessionStorage.getItem('archive-check-seeded')) return;
    sessionStorage.setItem('archive-check-seeded', '1');
    localStorage.setItem('submissions', JSON.stringify(documents));
    localStorage.setItem('classact.filings', JSON.stringify(filings));
  }, { documents, filings });
  await page.goto(base);
  await page.evaluate(async ({ campaign, participants }) => {
    const { openDatabase } = await import('/lib/db.js');
    const db = await openDatabase();
    await db.addRecords('campaigns', [campaign]);
    await db.addRecords('participantFilings', participants);
  }, { campaign, participants: data.participantFilings });
  await page.reload();
  await page.getByRole('link', { name: new RegExp(campaign.title) }).waitFor();
  await page.goto(`${base}/#/c/${encodeURIComponent(campaign.id)}/documents`);

  /* Documents ------------------------------------------------------------------ */
  const groupRows = (id) => page.locator(`#${id}`).locator('xpath=ancestor::section[1]').locator('.doc-row__title');
  await page.locator('#documents-history-title').waitFor();
  assert.deepEqual(await groupRows('documents-open-title').allTextContents(), ['Draft motion']);
  assert.deepEqual(await groupRows('documents-ready-title').allTextContents(), ['Ready declaration']);
  // The opposition was filed 120 days ago: past the default 90 days, so it moved to the archive on opening.
  assert.deepEqual(await groupRows('documents-history-title').allTextContents(), ['Filed complaint']);
  assert.match(await page.locator('#documents-history-title').locator('xpath=ancestor::section[1]').locator('.doc-row__meta').innerText(), /Filed .* · Moves to the archive /);
  await page.getByRole('button', { name: 'Show archive (2)' }).click();
  assert.deepEqual(await groupRows('documents-archive-title').allTextContents(), ['Old opposition', 'Archived reply']);
  assert.match(await page.locator('.doc-row', { hasText: 'Old opposition' }).locator('.doc-row__meta').innerText(), /Archived .* by the archive settings · Kept until you delete it/);
  await shot('documents');
  step('Documents grouped In progress, Ready, History and Archive; History past 90 days archived on opening');

  await page.locator('.doc-row', { hasText: 'Filed complaint' }).getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Move to archive' }).click();
  await page.getByText('Moved to the archive', { exact: true }).waitFor();
  assert.equal(await groupRows('documents-history-title').count(), 0);
  await page.locator('.toast').filter({ hasText: 'Moved to the archive' }).getByRole('button', { name: 'Undo' }).click();
  await groupRows('documents-history-title').filter({ hasText: 'Filed complaint' }).waitFor();
  // Filed, so restoring it brings it back to History, where its time starts again.
  await page.locator('.doc-row', { hasText: 'Old opposition' }).getByRole('button', { name: 'Restore', exact: true }).click();
  await groupRows('documents-history-title').filter({ hasText: 'Old opposition' }).waitFor();
  assert.match(await page.locator('.doc-row', { hasText: 'Old opposition' }).locator('.doc-row__meta').innerText(), /Moves to the archive (?!today)/);
  step('a document moved to the archive by hand and undone; another restored from the archive');

  await page.locator('#documents-history-title').locator('xpath=ancestor::section[1]').getByRole('button', { name: 'Archive settings' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Move documents in History to the archive').selectOption({ label: 'Never: keep it in History' });
  await dialog.getByLabel('Delete archived documents').selectOption({ label: '30 days after archiving' });
  await dialog.getByText('deletes 1 archived document (“Archived reply”)').waitFor();
  await shot('archive-settings');
  await dialog.getByRole('button', { name: 'Save and delete' }).click();
  await page.getByText('1 archived document deleted').waitFor();
  assert.equal(await page.locator('.doc-row', { hasText: 'Archived reply' }).count(), 0);
  assert.match(await page.locator('#documents-history-title').locator('xpath=ancestor::section[1]').locator('.section__description').innerText(),
    /stay in History until you archive them\. Archived documents are deleted 30 days after archiving\./);
  const stored = await page.evaluate(() => ({ docs: JSON.parse(localStorage.getItem('submissions')).map((entry) => entry.id), settings: JSON.parse(localStorage.getItem('classact.documentArchive')) }));
  assert.ok(!stored.docs.includes('doc-archived') && stored.docs.includes('doc-old'));
  assert.deepEqual(stored.settings, { archiveAfterDays: null, deleteAfterDays: 30 });
  step('archive settings saved: History kept, archived documents past 30 days deleted after a warning');

  /* Submissions ------------------------------------------------------------------ */
  await page.goto(`${base}/#/c/${encodeURIComponent(campaign.id)}/submissions`);
  await page.getByRole('heading', { name: 'All Submissions', level: 1 }).waitFor();
  const groupTitles = await page.locator('.submissions-page__main .filing-group .section__title').allTextContents();
  assert.deepEqual(groupTitles, ['Rivera v. Acme', 'Okafor v. Acme Logistics, Inc.', 'New cases']);
  const riveraRows = page.locator('#filings-case-case-rivera').locator('xpath=ancestor::section[1]').locator('.filing-row__title');
  assert.deepEqual(await riveraRows.allTextContents(), ['Motion to compel', 'Opposition']);
  await shot('submissions-all');
  step('All Submissions grouped by case, with new cases after');

  const riveraCase = page.locator('.case-list__select', { hasText: 'Rivera v. Acme' });
  await riveraCase.click();
  await page.getByRole('heading', { name: 'Submissions for Rivera v. Acme', level: 1 }).waitFor();
  assert.equal(await riveraCase.getAttribute('aria-pressed'), 'true');
  await shot('submissions-case');
  const shown = await page.locator('.submissions-page__main .filing-row__title').allTextContents();
  assert.deepEqual(shown.sort(), ['Motion to compel', 'Opposition']);
  assert.deepEqual(await page.locator('.submissions-page__main .filing-group .section__title').allTextContents(), ['Submitted', 'Confirmed']);
  await page.getByRole('button', { name: 'New submission', exact: true }).click();
  assert.equal(await page.locator('dialog[open] #new-filing-case').inputValue(), 'case-rivera');
  assert.equal(await page.locator('dialog[open] input[name=caseMode][value=existing]').isChecked(), true);
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();
  await riveraCase.click();
  await page.getByRole('heading', { name: 'All Submissions', level: 1 }).waitFor();
  assert.equal(await riveraCase.getAttribute('aria-pressed'), 'false');
  await page.locator('#filings-case-case-state').locator('xpath=ancestor::section[1]').getByRole('button', { name: /Show only/ }).click();
  await page.getByRole('heading', { name: 'Submissions for Okafor v. Acme Logistics, Inc.', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'All Submissions', exact: true }).click();
  await page.getByRole('heading', { name: 'All Submissions', level: 1 }).waitFor();
  step('selecting a case shows its submissions; selecting it again, or All Submissions, shows them all');

  /* Data: a stat saved from Explore ------------------------------------------------ */
  await page.goto(`${base}/#/c/${encodeURIComponent(campaign.id)}/data/explore`);
  await page.locator('.data-finding').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Investigate', exact: true }).first().click();
  const investigate = page.locator('dialog[open]');
  await investigate.locator('summary', { hasText: /Linked participant filings|Participant filings included/ }).click();
  const investigateTable = investigate.locator('.data-table').last();
  assert.deepEqual((await investigateTable.locator('th').allTextContents()).slice(0, 2), ['Participant filing', 'Name']);
  const names = new Set(data.participantFilings.map((participant) => participant.full_legal_name));
  const firstName = await investigateTable.locator('tbody tr').first().locator('td').nth(1).innerText();
  assert.ok(names.has(firstName), `the saved participant name is shown (${firstName})`);
  await investigate.getByRole('button', { name: 'Save to Data Studio' }).click();
  await page.locator('dialog[open]').getByLabel('Title').fill('Saved Explore stat');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'View in Data Studio', exact: true }).first().click();
  await page.getByRole('heading', { name: 'Saved Explore stat', exact: true }).waitFor();
  const linked = page.locator('.data-linked-records');
  await linked.waitFor();
  assert.match(await linked.locator('summary').first().innerText(), /Linked participant filings \(\d+\)/);
  const savedRow = linked.locator('tbody tr').first();
  const link = savedRow.locator('a.data-record');
  assert.match(await link.getAttribute('href'), /#\/c\/.+\/search\/participant\//);
  assert.ok(names.has(await savedRow.locator('td').nth(1).innerText()), 'saved stat lists names beside the filings');
  const savedRecord = await page.evaluate(async () => {
    const { createAnalysisStore } = await import('/lib/analysis/persistence/store.js');
    const all = await createAnalysisStore().listAnalyses();
    return all.find((entry) => entry.title === 'Saved Explore stat');
  });
  assert.ok(Array.isArray(savedRecord.finding.linkedRowIds) && savedRecord.finding.linkedRowIds.length > 0, 'the linked filings are kept with the saved stat');
  await linked.scrollIntoViewIfNeeded();
  if (process.env.SCREENSHOT_DIR) await linked.screenshot({ path: `${process.env.SCREENSHOT_DIR}/data-linked.png` });
  step('a stat saved from Explore lists its linked participant filings with names in Data Studio');

  assert.deepEqual(errors, []);
  console.log('PASS: Documents groups and archive settings, Submissions by case, linked participant filings on saved stats');
} finally {
  await browser.close();
  await server.close();
}
