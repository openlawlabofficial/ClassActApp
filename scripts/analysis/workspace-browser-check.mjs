/** Exercises the actual ClassAct shell and its browser analysis worker. */
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';
import { generateHigherOrderCase } from './fixtures/higher-order-case.mjs';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

const page = await browser.newPage();
const errors = [];
try {
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(error.stack || error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|frame-ancestors.*ignored/.test(message.text())) errors.push(message.text());
  });
  const data = generateSyntheticCase();
  const parity = generateHigherOrderCase('parity3', { noise: 3 });
  await page.goto(base);
  await page.evaluate(async ({ data, parity }) => {
    const { openDatabase } = await import('/lib/db.js');
    const db = await openDatabase();
    await db.addRecords('campaigns', [data.campaign, parity.campaign]);
    await db.addRecords('participantFilings', [...data.participantFilings, ...parity.participantFilings]);
    await db.addRecord('assets', { id: 'workspace-test-evidence', campaign_id: data.campaign.id, participant_id: data.participantFilings[0].id, filename: 'Declaration.pdf', type: 'application/pdf' });
  }, { data, parity });
  await page.reload();
  await page.getByRole('link', { name: new RegExp(data.campaign.title) }).click();
  await page.getByRole('navigation', { name: 'Campaign', exact: true }).getByRole('link', { name: 'Data', exact: true }).click();
  await page.getByRole('heading', { name: 'Data Studio', exact: true }).waitFor();

  const nav = page.getByRole('navigation', { name: 'Data workspaces' });
  await page.getByLabel('Group by', { exact: true }).selectOption('occupation');
  await page.getByRole('button', { name: 'Run analysis', exact: true }).click();
  await page.locator('classact-analysis-chart svg').first().waitFor();
  await page.getByLabel('View as', { exact: true }).selectOption('table');
  await page.getByRole('table', { name: 'Count by Occupation' }).waitFor();
  await page.getByRole('button', { name: 'Save analysis', exact: true }).click();
  await page.locator('dialog[open]').getByLabel('Title').fill('Occupation counts');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('heading', { name: 'Occupation counts' }).waitFor();
  await page.getByRole('button', { name: 'New dashboard' }).click();
  await page.locator('dialog[open]').getByLabel('Title').fill('Case dashboard');
  await page.locator('dialog[open]').getByLabel('Occupation counts').check();
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('heading', { name: 'Case dashboard' }).waitFor();
  console.log('Studio saves and reopens analyses and dashboards.');

  await nav.getByRole('link', { name: 'Explore' }).click();
  await page.locator('.data-finding').first().waitFor();
  const initialTitles = await page.locator('.data-finding h2').allTextContents();
  await page.getByRole('button', { name: 'Investigate', exact: true }).first().click();
  await page.locator('dialog[open]').getByText('Reproducibility and methods').waitFor();
  await page.locator('dialog[open]').getByRole('button', { name: 'Save to Data Studio' }).click();
  await page.locator('dialog[open]').getByLabel('Title').fill('Explore finding');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: /Saved findings/ }).count(), 0);
  await page.getByRole('button', { name: 'View in Data Studio', exact: true }).click();
  await page.getByRole('heading', { name: 'Explore finding', exact: true }).waitFor();
  const library = page.locator('.data-library');
  await library.getByRole('row', { name: /Explore finding.*Explore/ }).waitFor();
  await library.getByRole('row', { name: /Occupation counts.*Data Studio/ }).waitFor();
  await nav.getByRole('link', { name: 'Explore' }).click();
  await page.getByRole('button', { name: 'Refresh discoveries' }).click();
  await page.getByText('Discovery round 2', { exact: false }).waitFor();
  const newTitles = await page.locator('.data-finding h2').allTextContents();
  assert.ok(newTitles.length > 0 && !newTitles.every((title) => initialTitles.includes(title)), 'refresh uses unseen discoveries');
  console.log('Explore investigates and refreshes findings, with saved findings in Studio.');

  await nav.getByRole('link', { name: 'Class Cohesion' }).click();
  const scope = page.getByRole('region', { name: 'Active model and class definition' });
  await scope.getByText('360 / 360', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Groups and shared patterns' }).click();
  await page.getByRole('heading', { name: 'Discovered participant groups' }).waitFor();
  assert.ok(await page.getByRole('button', { name: /^Group [1-9] ·/ }).count() >= 3);
  await page.getByRole('button', { name: /^Group 1 ·/ }).click();
  await page.getByText('Group members', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Use group in definition', exact: true }).click();
  await page.getByLabel('Definition name').fill('Focused cohort');
  await page.getByLabel('Definition type').selectOption('subclass');
  await page.getByRole('button', { name: 'Apply definition', exact: true }).click();
  await scope.getByText('Focused cohort', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save applied scenario' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  assert.ok(await page.getByText(/leave the second definition/).count());
  await page.getByRole('button', { name: 'Certification Analysis' }).click();
  for (const title of ['Numerosity', 'Commonality', 'Typicality', 'Adequacy', 'Predominance', 'Superiority']) {
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
  }
  await page.getByLabel('Certification route').selectOption('b2');
  await page.getByRole('heading', { name: 'Conduct generally applicable to the class', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Final injunctive or declaratory relief for the class as a whole', exact: true }).waitFor();
  assert.ok(await page.getByText('Proposed subclass · Rule 23(c)(5)', { exact: true }).count());
  await page.getByLabel('Certification route').selectOption('b3');
  await page.getByRole('button', { name: 'Whole class baseline' }).click();
  await scope.getByText('360 / 360', { exact: true }).waitFor();
  const typical = page.locator('#criterion-typicality');
  const before = await typical.locator('.data-criterion__value').textContent();
  const prune = typical.getByRole('checkbox', { name: /^Prune / }).first();
  await prune.check();
  await page.getByText(/record is pruned|records are pruned/).waitFor();
  await typical.getByText(/before pruning 1 record/).waitFor();
  assert.notEqual(await typical.locator('.data-criterion__value').textContent(), '', `typicality was ${before}`);
  await page.getByRole('button', { name: 'Exclude pruned records from the class definition' }).click();
  await page.getByRole('heading', { name: 'Class Definition', exact: true }).waitFor();
  await page.getByRole('cell', { name: 'Pruned in Certification Analysis' }).first().waitFor();
  await page.getByRole('button', { name: 'Reset to whole class' }).click();
  await scope.getByText('360 / 360', { exact: true }).waitFor();
  console.log('Cohesion reports clusters, Rule 23 criteria with outlier pruning, and compares subclass evidence.');

  await page.goto(`${base}/#/c/${parity.campaign.id}/data/cohesion`);
  await scope.getByText('600 / 600', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Discoveries & Outliers' }).click();
  const lead = page.locator('.data-insight').filter({ hasText: /Emergent/ }).filter({ hasText: /Contract.*Shift.*Site|Shift.*Contract.*Site/i }).first();
  await lead.getByRole('button', { name: 'Investigate' }).click();
  await page.locator('dialog[open]').getByRole('columnheader', { name: 'Expected from lower-order model' }).waitFor();
  assert.ok(await page.locator('dialog[open]').getByText(/Participants in over-represented combinations/).count());
  await page.locator('dialog[open]').getByRole('button', { name: 'Use members in definition' }).click();
  await page.getByLabel('Definition name').fill('Higher-order members');
  await page.getByRole('button', { name: 'Apply definition' }).click();
  await scope.getByText('Higher-order members', { exact: true }).waitFor();
  assert.ok(!await scope.getByText('600 / 600', { exact: true }).count());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await nav.getByRole('link', { name: 'Data Studio' }).click();
  await page.getByRole('heading', { name: 'Analysis builder' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile workspace fits viewport');
  const sampleId = 'sample-campaign-006';
  await page.evaluate(async (sampleId) => {
    const { openDatabase } = await import('/lib/db.js');
    const { parseCSV } = await import('/lib/utils.js');
    const existingSamples = async (name, key) => {
      const { headers, rows } = parseCSV(await (await fetch(`/templates/sample-${name}.csv`)).text());
      const keyIndex = headers.indexOf(key);
      return rows.filter((row) => row[keyIndex] !== sampleId)
        .map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index]])));
    };
    const db = await openDatabase();
    const campaigns = await existingSamples('campaigns', 'id');
    campaigns[0].title = 'Locally edited sample campaign';
    await db.addRecords('campaigns', campaigns);
    await db.addRecords('participantFilings', await existingSamples('participants', 'campaign_id'));
  }, sampleId);
  await page.goto(`${base}/#/settings`);
  const loadSamples = page.getByRole('button', { name: 'Load sample data', exact: true });
  await loadSamples.click();
  await page.getByText('Added 1 sample campaign and 50 fictional participants.', { exact: true }).waitFor();
  await page.reload();
  await loadSamples.click();
  await page.getByText('Sample data is already loaded', { exact: true }).waitFor();
  await page.goto(`${base}/#/campaigns`);
  await page.getByRole('link', { name: /Locally edited sample campaign/ }).waitFor();
  await page.getByRole('link', { name: /Distribution Center Pay Practices/ }).click();
  await page.getByRole('navigation', { name: 'Campaign', exact: true }).getByRole('link', { name: 'Data', exact: true }).click();
  await page.getByText(/50 participant records/).waitFor();
  await page.getByLabel('Group by', { exact: true }).selectOption('work_shift');
  await page.getByRole('button', { name: 'Run analysis', exact: true }).click();
  await page.getByLabel('View as', { exact: true }).selectOption('table');
  const shiftCounts = page.getByRole('table', { name: /^Count by Work shift$/i });
  for (const shift of ['Day', 'Evening', 'Night']) await shiftCounts.getByRole('cell', { name: shift, exact: true }).waitFor();
  await nav.getByRole('link', { name: 'Explore' }).click();
  await page.locator('.data-finding').first().waitFor();
  const kinds = await page.locator('.data-finding .data-card__eyebrow > span:first-child').allTextContents();
  const simple = kinds.filter((kind) => ['Key figure', 'Breakdown', 'Over time', 'Typical value', 'Distribution'].includes(kind));
  assert.ok(simple.length > kinds.length / 2, `Explore leads with simple statistics (${kinds.join(', ')})`);
  console.log('The 50-participant sample loads after the original samples and supports Studio and Explore.');
  assert.deepEqual(errors, []);
  console.log('Data workspace browser check passed.');
} catch (error) {
  console.error('Browser diagnostics', { url: page.url(), errors, excerpt: (await page.locator('body').innerText()).slice(0, 1400) });
  throw error;
} finally {
  await browser.close();
  await server.close();
}
