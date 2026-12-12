/**
 * Browser check of automatic field typing in the real app: loads the sample
 * data through the normal importer, then verifies the participant profile,
 * typed editing, Search (custom fields and saved analyses) and Data charts
 * with custom fields and dates. Run with `npm run test:fields-browser`.
 * Set SCREENSHOTS=<dir> to save screenshots of each step.
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const shots = process.env.SCREENSHOTS;
if (shots) await mkdir(shots, { recursive: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const shot = (name) => (shots ? page.screenshot({ path: `${shots}/${name}.png`, fullPage: false }) : null);
const errors = [];
const dayCount = /^-?\d{4,6}$/;

try {
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(error.stack || error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|frame-ancestors.*ignored/.test(message.text())) errors.push(message.text());
  });
  await page.goto(`${base}/#/settings`);
  await page.getByRole('button', { name: 'Load sample data' }).click();
  await page.getByText('Sample data loaded').waitFor();

  // The campaign keeps typed definitions for its additional columns.
  const stored = await page.evaluate(async () => {
    const { openDatabase } = await import('/lib/db.js');
    const db = await openDatabase();
    const campaigns = await db.getAll('campaigns');
    return Object.fromEntries(campaigns.map((c) => [c.id, Object.fromEntries(Object.entries(c.participantFieldSchema?.fields || {}).map(([k, d]) => [k, d.type]))]));
  });
  assert.deepEqual(stored['sample-campaign-006'], { estimated_lost_wages_usd: 'currency', weekly_unpaid_hours: 'number', work_shift: 'category' });
  assert.deepEqual(stored['sample-campaign-001'], {});
  console.log('Sample import recognised and stored the additional fields per campaign.');

  // Profile: core and custom fields together, typed, empty fields left out.
  const campaign = 'sample-campaign-006';
  await page.goto(`${base}/#/c/${campaign}/search/participant/sample-pay-practices-participant-02`);
  const facts = page.getByRole('definition').locator('xpath=..').filter({ has: page.locator('dt') });
  await page.locator('.record__facts').waitFor();
  const factText = await page.locator('.record__facts').innerText();
  assert.match(factText, /WORK SHIFT\s+Day/i);
  assert.match(factText, /ESTIMATED LOST WAGES \(USD\)\s+\$[\d,]+/i);
  assert.ok(!/Additional details/i.test(await page.locator('.search__detail').innerText()));
  assert.ok(await facts.count() > 0);
  await shot('profile');
  console.log('Profile shows custom and core fields together, ordered by relevance.');

  // Typed editing: a currency field edits as a number and saves.
  await page.getByRole('button', { name: 'Edit' }).click();
  const wages = page.getByLabel('Estimated lost wages (USD)');
  assert.equal(await wages.getAttribute('type'), 'number');
  assert.equal(await page.getByLabel('Work shift').getAttribute('list') !== null, true, 'categories suggest known values');
  await wages.fill('2500.5');
  await shot('edit');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('.record__facts').getByText('$2,500.50').waitFor();
  console.log('Custom fields edit with typed controls and save.');

  // Arrange fields: make a field prominent for the whole campaign.
  await page.getByRole('button', { name: 'Arrange fields' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Show Weekly unpaid hours in profiles').selectOption('featured');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const firstFact = await page.locator('.record__facts dt').first().innerText();
  assert.match(firstFact, /weekly unpaid hours/i);
  console.log('A field can be made prominent for every profile in the campaign.');

  // Search finds participants by custom field values.
  await page.goto(`${base}/#/c/${campaign}/search`);
  await page.getByRole('searchbox', { name: 'Search this campaign' }).fill('evening');
  await page.getByText(/Work shift:/).first().waitFor();
  console.log('Search matches custom field values.');

  // Data: custom currency and a date on a scatter plot; axes read as dates.
  await page.goto(`${base}/#/c/${campaign}/data`);
  await page.getByRole('heading', { name: 'Data Studio', exact: true }).waitFor();
  await page.getByLabel('Analysis to run', { exact: true }).selectOption('scatter');
  await page.getByLabel('X variable', { exact: true }).selectOption({ label: 'Intake date' });
  await page.getByLabel('Y variable', { exact: true }).selectOption({ label: 'Estimated lost wages (USD)' });
  await page.getByRole('button', { name: 'Run analysis', exact: true }).click();
  await page.locator('classact-analysis-chart svg').first().waitFor();
  await page.waitForTimeout(300);
  const labels = await page.locator('classact-analysis-chart svg text').allTextContents();
  assert.ok(labels.some((text) => /^(\d{1,2} )?[A-Z][a-z]{2}( \d{4})?$|^\d{4}$/.test(text.trim())), `calendar ticks: ${labels.join(' | ')}`);
  assert.ok(!labels.some((text) => dayCount.test(text.trim().replace(/,/g, '')) && Number(text.trim().replace(/,/g, '')) > 15000), `no day numbers: ${labels.join(' | ')}`);
  assert.ok(labels.some((text) => /^\$/.test(text.trim())), 'currency axis');
  await shot('scatter');
  await page.getByLabel('View as', { exact: true }).selectOption('table');
  const firstCell = await page.locator('.data-result table tbody tr td').first().innerText();
  assert.match(firstCell, /^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
  console.log('Date axes, tooltips data and tables show calendar dates.');

  // Group a custom measure by a custom category and save it.
  await page.getByLabel('Analysis to run', { exact: true }).selectOption('aggregate');
  await page.getByLabel('Group by', { exact: true }).selectOption({ label: 'Work shift' });
  await page.getByLabel('Calculation', { exact: true }).selectOption('median');
  await page.getByLabel('Field to calculate', { exact: true }).selectOption({ label: 'Weekly unpaid hours' });
  await page.getByRole('button', { name: 'Run analysis', exact: true }).click();
  await page.locator('.data-result').getByRole('cell', { name: 'Night', exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Save analysis', exact: true }).click();
  await page.locator('dialog[open]').getByLabel('Title').fill('Unpaid hours by shift');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('heading', { name: 'Unpaid hours by shift' }).waitFor();
  console.log('Custom fields group and summarise in Data Studio.');

  // Saved analyses are found in Search and open in Data Studio.
  await page.goto(`${base}/#/c/${campaign}/search`);
  await page.getByRole('searchbox', { name: 'Search this campaign' }).fill('unpaid hours by');
  const result = page.getByRole('button', { name: /Unpaid hours by shift/ });
  await result.waitFor();
  await shot('search-analysis');
  await result.click();
  await page.getByRole('heading', { name: 'Unpaid hours by shift' }).waitFor();
  assert.match(page.url(), /\/data\/studio\//);
  console.log('Saved analyses are searchable and open from Search.');

  // Explore runs with the custom fields.
  await page.getByRole('navigation', { name: 'Data workspaces' }).getByRole('link', { name: 'Explore' }).click();
  await page.locator('.data-finding').first().waitFor({ timeout: 60000 });
  await shot('explore');
  console.log('Explore runs over the typed fields.');

  assert.deepEqual(errors, []);
  console.log('Field browser check passed.');
} finally {
  await browser.close();
  await server.close();
}
