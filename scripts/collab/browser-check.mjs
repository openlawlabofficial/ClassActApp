// Browser check of collaboration across two independent ClassAct instances
// (each its own server, collaboration runtime, storage and identity) on a
// private Hyperswarm testnet: the connectivity icon's states, creating and
// joining a workspace (including a wrong password), choosing which
// campaigns are shared and their tags, live document editing with remote
// cursors, record edits, an offline conflict decided in the interface,
// display names, the panel's fixed dark styling in both themes, and the
// page catching up after its connection to the runtime drops and returns.
// Permissions: member settings (role in front, attorney status and conflict
// permissions folded), an editor's restricted action blocked online with
// nothing changed, a permission request granted from the other instance,
// an approval recorded offline held for review and allowed once, the red
// banner for conflicts from one's own changes, going offline and online,
// and the app bar at narrow window widths.
//
//   npm run test:collab-browser
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import WebSocket from 'ws';
import { startInstances } from './instances.mjs';

const shots = process.env.SCREENSHOT_DIR || null;
const step = (message) => console.log(`  ✓ ${message}`);
const env = await startInstances(2, { basePort: Number(process.env.COLLAB_BASE_PORT) || 5311 });
const [serverA, serverB] = env.instances;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const errors = [];

/**
 * Each page's connection to its runtime goes through Playwright, so a test
 * can drop it and keep it down without restarting anything or reloading the
 * page. While it is down, new connections open but stay silent (no `ready`).
 */
async function openPage(server) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const link = { down: false, live: new Set(), parked: new Set() };
  await context.routeWebSocket(/\/__classact\/native$/, (ws) => {
    if (link.down) {
      link.parked.add(ws);
      return;
    }
    link.live.add(ws);
    ws.onClose(() => link.live.delete(ws));
    ws.connectToServer();
  });
  const page = await context.newPage();
  page.runtimeLink = {
    drop() {
      link.down = true;
      for (const ws of link.live) ws.close();
      link.live.clear();
    },
    restore() {
      link.down = false;
      for (const ws of link.parked) ws.close();
      link.parked.clear();
    },
  };
  page.on('pageerror', (error) => errors.push(`${server.port}: ${error.message}`));
  await page.goto(`${server.url}/#/campaigns`);
  await page.locator('[data-testid="connectivity"]').waitFor();
  return page;
}

const tone = (page) => page.locator('[data-testid="connectivity"]').getAttribute('data-tone');
async function waitForTone(page, expected, timeout = 45000) {
  await page.waitForFunction((value) => document.querySelector('[data-testid="connectivity"]')?.dataset.tone === value, expected, { timeout });
}
const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const panel = (page) => page.locator('dialog.ws-panel');
async function openPanel(page) {
  if (!await panel(page).isVisible().catch(() => false)) await page.locator('[data-testid="connectivity"]').click();
  await panel(page).waitFor();
}
async function closePanel(page) {
  if (await panel(page).isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'detached' }).catch(() => {});
}
async function pauseSync(page, offline) {
  const url = new URL(page.url());
  const socket = new WebSocket(`ws://${url.host}/__classact/native`, { origin: url.origin });
  try {
    await new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.event === 'ready') {
          socket.send(JSON.stringify({ id: 1, method: offline ? 'workspace.goOffline' : 'workspace.goOnline' }));
        } else if (message.id === 1) {
          if (message.error) reject(new Error(message.error.message));
          else resolve();
        }
      });
    });
  } finally {
    socket.close();
  }
}
async function newCampaign(page, title) {
  await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
  await page.getByRole('button', { name: 'New campaign' }).first().click();
  await page.locator('dialog[open] #campaign-field-title').fill(title);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await page.waitForURL(/#\/c\//);
  await page.locator('dialog.dialog').waitFor({ state: 'detached' });
}
async function editField(page, title, field, value) {
  await page.goto(`${new URL(page.url()).origin}/#/campaigns`);
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Edit details…' }).click();
  await page.locator(`dialog[open] #campaign-field-${field}`).fill(value);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('dialog.dialog').waitFor({ state: 'detached' });
}
const editCaseType = (page, title, value) => editField(page, title, 'case_type', value);

async function checkMembership(a, b) {
  await newCampaign(b, 'Local-only campaign');
  await openPanel(b);
  const disconnect = panel(b).getByRole('button', { name: 'Disconnect', exact: true });
  const paint = await disconnect.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.color, style.getPropertyValue('--collab-warn').trim()];
  });
  assert.equal(paint[0], 'rgb(232, 184, 95)');
  assert.equal(paint[1], '#e8b85f');
  await disconnect.click();
  const connect = panel(b).getByRole('button', { name: 'Connect', exact: true });
  await connect.waitFor();
  await connect.click();
  await panel(b).getByRole('button', { name: 'Leave workspace', exact: true }).click();
  const leave = b.getByRole('alertdialog');
  assert.equal(await leave.getByRole('checkbox', { name: /Forget this workspace/ }).isChecked(), false);
  await leave.getByRole('checkbox', { name: /Delete local copies/ }).check();
  await leave.getByRole('button', { name: 'Leave workspace' }).click();
  await panel(b).getByRole('button', { name: 'Rejoin', exact: true }).waitFor();
  await closePanel(b);
  await b.goto(`${serverB.url}/#/campaigns`);
  await b.locator('.campaign-row', { hasText: 'Local-only campaign' }).waitFor();
  await b.locator('.campaign-row', { hasText: 'Overtime' }).waitFor({ state: 'detached' });
  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Leave workspace' }).click();
  await a.getByRole('alertdialog').getByRole('heading', { name: 'The sole owner cannot leave' }).waitFor();
  await a.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await a.getByRole('alertdialog').waitFor({ state: 'detached' });
  await panel(a).getByRole('button', { name: 'Workspace settings' }).click();
  await a.getByRole('dialog', { name: 'Workspace settings' }).getByRole('button', { name: 'Dissolve Workspace' }).click();
  await a.getByRole('alertdialog').getByRole('button', { name: 'Dissolve Workspace' }).click();
  await panel(a).getByRole('button', { name: 'Create a workspace' }).waitFor();
  await closePanel(a);
  await a.goto(`${serverA.url}/#/campaigns`);
  await a.locator('.campaign-row', { hasText: 'Overtime' }).waitFor();
  step('disconnect reconnects, leave can delete local copies, and an owner can dissolve while keeping data');

}

async function runBrowserChecks() {
  if (shots) await fs.mkdir(shots, { recursive: true });
  const a = await openPage(serverA);
  const b = await openPage(serverB);
  await waitForTone(a, 'idle');
  assert.match(await a.locator('[data-testid="connectivity"]').getAttribute('title'), /Not in a workspace/);
  step('grey icon while working independently');

  // Alex creates two campaigns and a workspace sharing only one of them.
  await newCampaign(a, 'Private matter');
  await newCampaign(a, 'Overtime');
  const campaignUrl = a.url().replace(/\/$/, '');
  const campaignPath = new URL(campaignUrl).hash;
  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Create a workspace' }).click();
  const create = a.locator('dialog.ws-surface:not(.ws-panel)');
  await create.locator('#ws-create-name').fill('Smith v. Acme');
  await create.locator('#ws-create-password').fill('tall-oak-river');
  await create.locator('#ws-create-confirm').fill('tall-oak-river');
  await create.locator('#ws-create-display').fill('Alex');
  const overtime = create.locator('label.checkbox-field', { hasText: 'Overtime' }).locator('input');
  const privateMatter = create.locator('label.checkbox-field', { hasText: 'Private matter' }).locator('input');
  assert.equal(await overtime.isChecked(), true, 'the open campaign is offered');
  assert.equal(await privateMatter.isChecked(), false);
  await shot(a, '01-create-dialog');
  await create.getByRole('button', { name: 'Create workspace' }).click();
  await create.waitFor({ state: 'detached', timeout: 60000 });
  await waitForTone(a, 'idle');
  assert.equal((await panel(a).locator('[data-testid="workspace-status"]').textContent()).trim(), 'Online · only you');
  assert.match(await a.locator('[data-testid="connectivity"]').getAttribute('title'), /no other member is/);
  await shot(a, '02-panel-active');
  await closePanel(a);
  step('workspace created; the icon stays grey while no one else is online');

  await a.goto(`${serverA.url}/#/campaigns`);
  await a.locator('.campaign-row', { hasText: 'Overtime' }).locator('.workspace-tag', { hasText: 'Smith v. Acme' }).waitFor();
  assert.equal(await a.locator('.campaign-row', { hasText: 'Private matter' }).locator('.workspace-tag').count(), 0);
  step('only the chosen campaign carries the workspace tag');

  // A document in the shared campaign.
  await a.goto(`${serverA.url}/${campaignPath}/documents`);
  await a.locator('#submission-add-toggle').click();
  await a.locator('#submission-form input[name=title]').fill('Joint brief');
  await a.locator('#submission-form input[name=date]').fill('2026-12-01');
  await a.locator('#submission-form-type').selectOption({ index: 1 });
  await a.locator('#submission-form button[type=submit]').click();
  await a.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
  await a.locator('#begin-draft-blank').click();
  await a.locator('.tiptap').first().click();
  await a.keyboard.type('The reply is due in seven days.');
  await a.waitForTimeout(1500);
  const documentHash = new URL(a.url()).hash;
  const schemas = await a.evaluate(() => window.__classactSchemas);
  assert.ok(schemas?.editor, 'the editor reported its schema');
  assert.equal(schemas.shared, schemas.editor, 'collaboration reads documents with the editor\u2019s schema');
  step('a document drafted in the shared campaign (shared schema matches the editor)');

  // Blair joins: a wrong password first.
  await openPanel(b);
  await panel(b).getByRole('button', { name: 'Join a workspace' }).click();
  const join = b.locator('dialog.ws-surface:not(.ws-panel)');
  await join.locator('#ws-join-name').fill('smith v. acme');
  await join.locator('#ws-join-password').fill('wrong-password');
  await join.locator('#ws-join-display').fill('Blair');
  await join.getByRole('button', { name: 'Join' }).click();
  await join.locator('.callout--error', { hasText: 'password is not right' }).waitFor({ timeout: 60000 });
  await shot(b, '03-wrong-password');
  step('a wrong password is explained as such');
  await join.locator('#ws-join-password').fill('tall-oak-river');
  await join.getByRole('button', { name: 'Join' }).click();
  // Admission on approval: Blair waits until Alex checks her code and lets her in.
  const code = (await join.locator('[data-testid="join-code"]').textContent({ timeout: 60000 })).trim();
  await shot(b, '03a-waiting-to-be-let-in');
  await join.locator('.dialog__footer').getByRole('button', { name: 'Close' }).click();
  await closePanel(b);
  await waitForTone(a, 'warn');
  assert.match(await a.locator('[data-testid="connectivity"]').getAttribute('title'), /asks to join/);
  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Review' }).click();
  const asking = a.locator('dialog.ws-surface:not(.ws-panel)').last().locator('[data-testid="join-request"]');
  await asking.waitFor({ timeout: 30000 });
  assert.equal((await asking.locator('[data-testid="join-request-code"]').textContent()).trim(), code, 'Alex sees Blair’s code');
  await shot(a, '03b-join-request');
  await asking.locator('[data-testid="join-admit"]').click();
  await asking.waitFor({ state: 'detached', timeout: 30000 });
  await a.keyboard.press('Escape');
  await closePanel(a);
  await waitForTone(b, 'ok');
  await waitForTone(a, 'ok');
  await openPanel(b);
  await panel(b).locator('[data-testid="workspace-status"]', { hasText: 'Online · 1 other' }).waitFor({ timeout: 30000 });
  await closePanel(b);
  await b.goto(`${serverB.url}/#/campaigns`);
  await b.locator('.campaign-row', { hasText: 'Overtime' }).locator('.workspace-tag', { hasText: 'Smith v. Acme' }).waitFor({ timeout: 45000 });
  assert.equal(await b.locator('.campaign-row', { hasText: 'Private matter' }).count(), 0, 'private campaigns stay private');
  step('joined; both icons green while connected, the shared campaign arrived with its tag, the private one did not');
  if (process.argv.includes('--membership')) {
    await checkMembership(a, b);
    assert.deepEqual(errors, [], 'no page errors');
    console.log('Workspace membership browser check passed.');
    return;
  }


  // The document arrives, and both edit it live.
  await b.goto(`${serverB.url}/${documentHash}`);
  await b.locator('.tiptap', { hasText: 'seven days' }).first().waitFor({ timeout: 45000 });
  step('the document arrived with its content');
  await a.locator('.tiptap').first().click();
  await a.keyboard.press('End');
  await a.keyboard.type(' Serve by hand.');
  await b.locator('.tiptap', { hasText: 'Serve by hand.' }).first().waitFor({ timeout: 30000 });
  await b.locator('.tiptap').first().click();
  await b.keyboard.press('Control+Home');
  await b.keyboard.type('Note: ');
  await a.locator('.tiptap', { hasText: 'Note: The reply is due in seven days. Serve by hand.' }).first().waitFor({ timeout: 30000 });
  await a.locator('.collaboration-carets__caret').first().waitFor({ timeout: 30000 });
  await shot(a, '04-live-cursor');
  step('simultaneous editing merges, with the other person’s cursor shown');

  // The editor's own tools still work on a shared document: undo and redo
  // (of this person's own changes), and Structure view.
  await a.locator('.tiptap p', { hasText: 'Serve by hand.' }).first().click();
  await a.keyboard.press('End');
  await a.keyboard.type(' Undo me.');
  await a.locator('.tiptap', { hasText: 'Undo me.' }).first().waitFor();
  await a.waitForTimeout(700);
  await a.keyboard.press('Control+z');
  await a.waitForFunction(() => !document.querySelector('.tiptap')?.textContent.includes('Undo me.'), null, { timeout: 10000 });
  const afterUndo = await a.evaluate(() => window.__classactEditor?.getText() ?? document.querySelector('.tiptap')?.textContent);
  assert.ok(afterUndo.includes('Note: The reply'), `undo kept the other person’s change (now: ${afterUndo})`);
  await a.keyboard.press('Control+Shift+z');
  await a.locator('.tiptap', { hasText: 'Undo me.' }).first().waitFor({ timeout: 10000 });
  try {
    await b.locator('.tiptap', { hasText: 'Undo me.' }).first().waitFor({ timeout: 30000 });
  } catch (error) {
    console.error('A:', await a.locator('.tiptap').first().textContent());
    console.error('B:', await b.locator('.tiptap').first().textContent());
    throw error;
  }
  await a.locator('#submission-draft-view-block').click();
  await a.locator('.draft-block', { hasText: 'Undo me.' }).first().waitFor({ timeout: 10000 });
  await a.locator('#submission-draft-view-document').click();
  await a.locator('.tiptap', { hasText: 'Undo me.' }).first().waitFor({ timeout: 10000 });
  step('undo, redo and Structure view work on the shared document');

  // A Structure edit made while the other person types elsewhere in the
  // document: loading the edit into the shared document keeps their typing.
  await a.locator('.tiptap p', { hasText: 'Undo me.' }).first().click();
  await a.keyboard.press('End');
  await a.keyboard.press('Enter');
  await a.keyboard.type('Second paragraph.');
  await b.locator('.tiptap', { hasText: 'Second paragraph.' }).first().waitFor({ timeout: 30000 });
  await a.locator('#submission-draft-view-block').click();
  await a.locator('.draft-block__content', { hasText: 'Undo me.' }).first().click();
  await a.keyboard.press('Control+End');
  await a.keyboard.type(' Edited in Structure.');
  await a.waitForTimeout(900);
  await b.locator('.tiptap p', { hasText: 'Second paragraph.' }).first().click();
  await b.keyboard.press('End');
  await b.keyboard.type(' Typed by Blair.');
  await a.waitForFunction(() => window.__classactEditor?.getText().includes('Typed by Blair.'), null, { timeout: 30000 });
  await a.locator('#submission-draft-view-document').click();
  for (const page of [a, b]) {
    await page.waitForFunction(() => {
      const text = window.__classactEditor?.getText() || '';
      return text.includes('Edited in Structure.') && text.includes('Typed by Blair.');
    }, null, { timeout: 30000 });
  }
  step('a Structure edit and the other person’s typing at the same time are both kept');

  // Evidence files travel with their records.
  await a.goto(`${serverA.url}/${campaignPath}`);
  await a.locator('input[aria-label="Upload evidence files"]').setInputFiles({ name: 'deposition-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Deposition of the warehouse manager, page 14.') });
  await a.locator('.file-list__name', { hasText: 'deposition' }).first().waitFor({ timeout: 30000 });
  await b.goto(`${serverB.url}/${campaignPath}`);
  await b.locator('.file-list__name', { hasText: 'deposition' }).first().waitFor({ timeout: 45000 });
  const received = await b.waitForFunction(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('classact-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const assets = await new Promise((resolve) => {
      const request = db.transaction('assets').objectStore('assets').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    const asset = assets.find((item) => item.filename === 'deposition-notes.txt');
    return asset?.file ? asset.file.text() : null;
  }, null, { timeout: 45000, polling: 500 });
  assert.equal(await received.jsonValue(), 'Deposition of the warehouse manager, page 14.');
  step('an evidence file and its contents reached the other member');

  // A record edit travels.
  await editCaseType(a, 'Overtime', 'Wage and hour');
  await b.goto(`${serverB.url}/#/campaigns`);
  await b.locator('.campaign-row', { hasText: 'Wage and hour' }).waitFor({ timeout: 30000 });
  step('a campaign edit reached the other member');

  // A clash: Blair goes offline (staying in the workspace) and both change the same field.
  await openPanel(b);
  await pauseSync(b, true);
  await panel(b).locator('[data-testid="workspace-status"]', { hasText: /^Offline$/ }).waitFor();
  assert.equal((await panel(b).locator('[data-testid="workspace-status"]').textContent()).trim(), 'Offline');
  await waitForTone(b, 'idle');
  await closePanel(b);
  await b.goto(`${serverB.url}/#/campaigns`);
  await b.locator('.campaign-row', { hasText: 'Wage and hour' }).locator('.workspace-tag', { hasText: 'Smith v. Acme' }).waitFor();
  step('going offline keeps the workspace, the campaign and its tag');
  await editCaseType(b, 'Overtime', 'Wage theft');
  await editCaseType(a, 'Overtime', 'Overtime pay');
  await openPanel(b);
  await pauseSync(b, false);
  await waitForTone(a, 'warn', 60000);
  await waitForTone(b, 'warn', 60000);
  assert.match(await a.locator('[data-testid="connectivity"]').getAttribute('title'), /clashed/);
  step('a change made while offline clashed and both icons show a decision is needed');
  await closePanel(b);
  const bannerB = b.locator('[data-testid="conflict-banner"]');
  await bannerB.waitFor({ timeout: 30000 });
  assert.equal((await bannerB.locator('.ws-banner__text').textContent()).trim(), 'Your offline changes have introduced conflicts. Review and resolve them in Workspaces.');
  const bannerA = a.locator('[data-testid="conflict-banner"]');
  await bannerA.waitFor({ timeout: 30000 });
  assert.match(await bannerA.innerText(), /^Your changes have introduced conflicts/, 'Alex was online, so his are not called offline changes');
  const bannerBox = await bannerB.boundingBox();
  const barBox = await b.locator('.app-bar__inner').boundingBox();
  assert.ok(Math.abs(bannerBox.y - (barBox.y + barBox.height)) <= 2, 'the banner sits right under the navigation bar');
  await shot(b, '05a-banner');
  step('a red banner under the bar says the conflicts came from their changes and they can resolve them');

  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Review' }).click();
  const decisions = a.locator('dialog.ws-surface:not(.ws-panel)');
  await decisions.locator('.ws-version', { hasText: 'Wage theft' }).waitFor();
  await decisions.locator('.ws-version', { hasText: 'Overtime pay' }).waitFor();
  await shot(a, '05-decision');
  await decisions.locator('.ws-version', { hasText: 'Overtime pay' }).getByRole('button', { name: 'Use this version' }).click();
  await decisions.locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 30000 });
  await a.keyboard.press('Escape');
  await waitForTone(a, 'ok');
  await waitForTone(b, 'ok', 60000);
  await b.goto(`${serverB.url}/#/campaigns`);
  await b.locator('.campaign-row', { hasText: 'Overtime pay' }).waitFor({ timeout: 30000 });
  await bannerB.waitFor({ state: 'detached', timeout: 30000 });
  await bannerA.waitFor({ state: 'detached', timeout: 30000 });
  step('the decision was shared, both icons are green again and the banners went away');

  // Display names.
  await b.goto(`${serverB.url}/#/settings`);
  await b.locator('#settings-display-name').fill('Blair Okafor');
  await b.waitForTimeout(1500);
  await openPanel(a);
  await panel(a).locator('.ws-members__name', { hasText: 'Blair Okafor' }).waitFor({ timeout: 30000 });
  assert.equal(await panel(a).locator('.ws-members__item').count(), 2, 'renaming did not add a member');
  step('a new display name reached the other member without a new member');

  // Permissions: Alex (owner) sees Blair's settings with the role in front and the rest folded.
  const dialogOf = (page) => page.locator('dialog.ws-surface:not(.ws-panel)').last();
  const openMembers = async () => {
    await openPanel(a);
    await panel(a).getByRole('button', { name: 'Manage' }).click();
    const members = dialogOf(a);
    await members.locator('[data-testid="member-row"]').first().waitFor();
    return members;
  };
  let members = await openMembers();
  let blairRow = members.locator('[data-testid="member-row"]', { hasText: 'Blair' });
  assert.equal(await blairRow.locator('[data-testid="member-role"]').inputValue(), 'editor');
  assert.equal(await blairRow.locator('details.ws-more').evaluate((element) => element.open), false, 'more settings start folded');
  await shot(a, '08-members');
  await blairRow.locator('details.ws-more > summary').click();
  assert.equal(await blairRow.locator('[data-testid="member-attorney"]').isChecked(), false);
  assert.equal(await blairRow.locator('[data-testid="member-conflicts"]').inputValue(), 'default');
  await shot(a, '09-members-more');
  await a.keyboard.press('Escape');
  await closePanel(a);
  step('members: the role selector in front, Is attorney and Conflict permissions folded away');

  // Alex starts a submission in the shared campaign.
  await a.goto(`${serverA.url}/${campaignPath}/submissions`);
  await a.getByRole('button', { name: 'New submission' }).first().click();
  await a.getByRole('button', { name: 'Start submission' }).click();
  await a.waitForURL(/\/submissions\/[^/]+\/case$/);
  const filingPath = new URL(a.url()).hash.replace(/\/case$/, '');
  const filingId = filingPath.split('/').pop();
  const filingOn = (page) => page.evaluate((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').find((item) => item.id === id) || null, filingId);
  await b.waitForFunction((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').some((item) => item.id === id), filingId, { timeout: 45000, polling: 500 });

  // Blair (editor) records it as filed while online: blocked before anything changes.
  await b.goto(`${serverB.url}/${filingPath}/file`);
  const recordButton = b.getByRole('button', { name: 'Record submission…' });
  await recordButton.click();
  const restricted = b.locator('[data-testid="restricted-dialog"]');
  await restricted.waitFor();
  assert.match(await restricted.innerText(), /Nothing was changed/);
  assert.match(await restricted.innerText(), /Recording filing/);
  assert.equal(new URL(b.url()).hash, `${filingPath}/file`, 'it stays where it was');
  assert.equal(await b.locator('.toast', { hasText: 'Submission recorded' }).count(), 0, 'no success message');
  assert.equal((await filingOn(b)).status, 'preparing', 'nothing changed');
  assert.equal(await b.locator('dialog', { hasText: 'Record the submission' }).count(), 0, 'the form never opened');
  await shot(b, '10-restricted');
  await restricted.locator('label.checkbox-field', { hasText: 'Attorney status' }).locator('input').check();
  await restricted.locator('#request-note').fill('Admitted in this court');
  await restricted.locator('[data-testid="send-request"]').click();
  await b.locator('.toast', { hasText: 'Request sent' }).waitFor({ timeout: 30000 });
  await b.keyboard.press('Escape');
  step('an editor recording a filing online is stopped with an explanation; nothing changes; a request is sent');

  await waitForTone(a, 'warn', 60000);
  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Review' }).click();
  let decide = dialogOf(a);
  const request = decide.locator('[data-testid="permission-request"]');
  await request.waitFor();
  assert.match(await request.innerText(), /Blair.* asks for attorney status/);
  assert.match(await request.innerText(), /Admitted in this court/);
  await shot(a, '11-request');
  await request.locator('[data-testid="request-grant"]').click();
  await decide.locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 30000 });
  await a.keyboard.press('Escape');
  await closePanel(a);
  await openPanel(b);
  await panel(b).locator('.dialog__description', { hasText: 'You are an editor and an attorney.' }).waitFor({ timeout: 45000 });
  await closePanel(b);
  await recordButton.click();
  await b.locator('dialog', { hasText: 'Record the submission' }).waitFor();
  await b.keyboard.press('Escape');
  step('the request was granted from the other instance; Blair stays an editor, now an attorney, and may record filing');

  // Alex takes attorney status back; the role does not change.
  members = await openMembers();
  blairRow = members.locator('[data-testid="member-row"]', { hasText: 'Blair' });
  await blairRow.locator('details.ws-more > summary').click();
  await blairRow.locator('[data-testid="member-attorney"]').uncheck();
  await a.waitForFunction(() => {
    const row = [...document.querySelectorAll('[data-testid="member-row"]')].find((element) => element.textContent.includes('Blair'));
    return row && !row.querySelector('[data-testid="member-attorney"]').checked && row.querySelector('[data-testid="member-role"]').value === 'editor';
  }, null, { timeout: 30000 });
  await a.keyboard.press('Escape');
  await closePanel(a);
  await openPanel(b);
  await panel(b).locator('.dialog__description', { hasText: 'You are an editor.' }).waitFor({ timeout: 45000 });

  // Blair goes offline and records an attorney's approval anyway.
  await pauseSync(b, true);
  await panel(b).locator('[data-testid="workspace-status"]', { hasText: /^Offline$/ }).waitFor();
  await closePanel(b);
  await b.goto(`${serverB.url}/${filingPath}/approval`);
  await b.getByRole('button', { name: 'Record approval…' }).click();
  await b.locator('.toast', { hasText: 'Kept for review' }).first().waitFor();
  await b.locator('#approval-name').fill('Dana Diaz');
  await b.getByRole('button', { name: 'Record approval', exact: true }).click();
  await b.locator('.kv', { hasText: 'Dana Diaz' }).waitFor();
  assert.equal((await filingOn(b)).approval.attorneyName, 'Dana Diaz', 'kept on Blair’s device');
  await openPanel(b);
  await pauseSync(b, false);
  await closePanel(b);
  const heldBanner = b.locator('[data-testid="conflict-banner"]');
  await heldBanner.waitFor({ timeout: 60000 });
  assert.equal((await heldBanner.locator('.ws-banner__text').textContent()).trim(), 'Some of your offline changes require authorisation. Review their status in Workspaces.');
  await waitForTone(b, 'warn', 30000);
  assert.match(await b.locator('[data-testid="connectivity"]').getAttribute('aria-label'), /need(s)? permission/);
  assert.doesNotMatch(await b.locator('[data-testid="connectivity"]').getAttribute('aria-label'), /waiting/);
  await shot(b, '12-held-banner');
  step('an approval recorded offline is kept, held for review on reconnecting, and the banner says it needs authorisation');

  await waitForTone(a, 'warn', 60000);
  assert.equal((await filingOn(a)).approval, null, 'not applied for anyone else yet');
  await openPanel(a);
  await panel(a).getByRole('button', { name: 'Review' }).click();
  decide = dialogOf(a);
  const held = decide.locator('[data-testid="permission-conflict"]');
  await held.waitFor({ timeout: 30000 });
  assert.match(await held.innerText(), /Blair.*changes need permission/);
  await held.locator('details.ws-held > summary').click();
  assert.match(await held.innerText(), /record an attorney’s approval/);
  await shot(a, '13-held-decision');
  await held.locator('[data-testid="decide-once"]').click();
  await decide.locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 30000 });
  await a.keyboard.press('Escape');
  await closePanel(a);
  await a.waitForFunction((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').find((item) => item.id === id)?.approval?.attorneyName === 'Dana Diaz', filingId, { timeout: 30000, polling: 500 });
  await heldBanner.waitFor({ state: 'detached', timeout: 45000 });
  members = await openMembers();
  blairRow = members.locator('[data-testid="member-row"]', { hasText: 'Blair' });
  await blairRow.locator('details.ws-more > summary').click();
  assert.equal(await blairRow.locator('[data-testid="member-attorney"]').isChecked(), false, 'allowing once changed no permissions');
  await a.keyboard.press('Escape');
  await closePanel(a);
  step('allowed once from the other instance: applied everywhere, Blair’s permissions unchanged, the banner gone');

  // The app bar at narrow desktop widths: nothing overlaps.
  for (const width of [1280, 1024, 900, 800, 740]) {
    await b.setViewportSize({ width, height: 800 });
    await b.goto(`${serverB.url}/${filingPath}/approval`);
    const overlaps = await b.evaluate(() => {
      const tabs = document.querySelector('.app-tabs').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.app-bar__brand, .switcher, .app-tab, .app-bar__actions > *, .app-bar__corner .button')].map((element) => {
        const box = element.getBoundingClientRect();
        const clipped = element.classList.contains('app-tab') ? { left: Math.max(box.left, tabs.left), right: Math.min(box.right, tabs.right) } : box;
        return { left: clipped.left, right: clipped.right, top: box.top, bottom: box.bottom };
      }).filter((box) => box.right - box.left > 0);
      let count = 0;
      for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
        const [p, q] = [boxes[i], boxes[j]];
        if (p.right > q.left + 0.5 && q.right > p.left + 0.5 && p.bottom > q.top && q.bottom > p.top) count += 1;
      }
      return count;
    });
    assert.equal(overlaps, 0, `nothing overlaps in the app bar at ${width}px`);
    if (width === 800) await shot(b, '14-narrow-bar');
  }
  await b.setViewportSize({ width: 1360, height: 900 });
  step('the app bar keeps navigation and utilities apart at narrow desktop widths');
  await openPanel(a);

  // The panel looks the same in light and dark mode.
  const panelColours = () => panel(a).evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.backgroundColor, style.color];
  });
  await a.emulateMedia({ colorScheme: 'light' });
  const light = await panelColours();
  const lightBody = await a.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await shot(a, '06-panel-light');
  await a.emulateMedia({ colorScheme: 'dark' });
  const dark = await panelColours();
  const darkBody = await a.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await shot(a, '07-panel-dark');
  assert.notEqual(lightBody, darkBody, 'the app itself changes theme');
  assert.deepEqual(light, dark, 'the workspace panel does not');
  step('the workspace panel keeps its ink appearance in light and dark mode');
  await closePanel(a);

  // Blair's page loses its connection to the runtime and gets it back, in
  // the same page and the same workspace. Meanwhile each side changes
  // something: Blair's change waits on this page, Alex's is never announced
  // to it. Both must arrive once the connection is back.
  b.runtimeLink.drop();
  await waitForTone(b, 'error', 30000);
  await editField(b, 'Overtime', 'policy_or_practice', 'Unpaid overtime while offline');
  await editCaseType(a, 'Overtime', 'Missed while disconnected');
  await a.waitForTimeout(1500);
  b.runtimeLink.restore();
  await waitForTone(b, 'ok', 60000);
  await a.locator('.campaign-row', { hasText: 'Unpaid overtime while offline' }).waitFor({ timeout: 45000 });
  await b.locator('.campaign-row', { hasText: 'Missed while disconnected' }).waitFor({ timeout: 45000 });
  step('after the connection to the runtime returns, the page sends what waited and fetches what it missed, without a reload');

  // A technical failure: Blair's collaboration service stops.
  await env.stop(serverB);
  await waitForTone(b, 'error', 30000);
  assert.match(await b.locator('[data-testid="connectivity"]').getAttribute('title'), /lost contact/);
  step('red icon when the collaboration service stops');

  // Restarting reopens the workspace and catches up.
  await editCaseType(a, 'Overtime', 'While Blair was away');
  await env.start(serverB);
  await b.goto(`${serverB.url}/#/campaigns`);
  await waitForTone(b, 'ok', 60000);
  await b.locator('.campaign-row', { hasText: 'While Blair was away' }).waitFor({ timeout: 45000 });
  await b.goto(`${serverB.url}/${documentHash}`);
  await b.locator('.tiptap', { hasText: 'Undo me.' }).first().waitFor({ timeout: 45000 });
  step('after a restart the workspace reopens by itself and catches up');

  await checkMembership(a, b);

  assert.deepEqual(errors, [], 'no page errors');
  console.log('Collaboration browser check passed.');
}

try {
  await runBrowserChecks();
} catch (error) {
  console.error(error);
  console.error(errors.join('\n'));
  for (const server of env.instances) console.error(`--- ${server.port}\n${server.output.join('').slice(-3000)}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await env.destroy();
}
