/**
 * End-to-end test of the packaged desktop app (not the dev server): two
 * independent copies, each with its own data folder and identity, driven
 * through Chromium's DevTools protocol, on a private Hyperswarm testnet.
 *
 *   npm run desktop:pack            (or a release build)
 *   npm run test:desktop-packaged -- --app release/linux-unpacked/classact
 *   sudo scripts/desktop/offline.sh node scripts/desktop/packaged-e2e.mjs --app …   (no network at all)
 *   … --next-app <a newer build>    also install-over-the-top: the newer version opens the same data
 *
 * Covers: the page loads from the bundled files with the bridge and without
 * Node.js; campaigns and a document survive a restart, including an edit
 * made just before quitting; the CourtListener token is kept by the main
 * process (the page cannot read it) and the proxy answers offline with a
 * clear error; creating and joining a workspace (a wrong password first,
 * then waiting with no data until an owner checks the code and lets them in);
 * only the chosen campaign is shared; live document editing both ways; a
 * record edit; the collaboration runtime crashing and restarting by itself;
 * both apps restarting and the workspace reopening; permissions between the
 * copies (an editor's online filing blocked with nothing changed; an
 * approval recorded offline, kept across a restart while offline, held for
 * review and allowed once; conflict permissions set to None; attorney
 * status letting an editor approve as themselves without changing their
 * role); optionally an upgrade; and that no page ever requested anything
 * from the network.
 *
 * Linux (and macOS) only: it quits the apps with SIGTERM and finds the
 * runtime's process with ps.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import createTestnet from 'hyperdht/testnet.js';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.findIndex((entry) => entry === `--${name}` || entry.startsWith(`--${name}=`));
  if (index < 0) return null;
  return args[index].includes('=') ? args[index].slice(args[index].indexOf('=') + 1) : args[index + 1];
};
const defaultApp = {
  linux: 'release/linux-unpacked/classact',
  darwin: `release/mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}/ClassAct.app/Contents/MacOS/ClassAct`,
}[process.platform];
const appPath = path.resolve(option('app') || process.env.CLASSACT_APP || defaultApp);
const nextAppPath = option('next-app') ? path.resolve(option('next-app')) : null;
const shots = option('screenshots');
const keep = args.includes('--keep');

const step = (message) => console.log(`  ✓ ${message}`);
// A device waiting to be let in asks again every 30 s; the copies under test ask every 2 s.
process.env.CLASSACT_JOIN_RETRY_MS = '2000';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-packaged-'));
const testnet = await createTestnet(3, { host: '127.0.0.1' });
const bootstrap = testnet.bootstrap.map(({ host, port }) => `${host}:${port}`).join(',');
const running = new Set();
const pageErrors = [];
const outbound = [];

async function launch(name, { dataDir, app = appPath }) {
  const launchArgs = ['--data-dir', dataDir, '--remote-debugging-port=0', '--no-update-check', '--dht-bootstrap', bootstrap, '--dht-host', '127.0.0.1'];
  if (process.getuid?.() === 0) launchArgs.push('--no-sandbox');
  const child = spawn(app, launchArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  const output = [];
  const instance = { name, child, dataDir, output, browser: null, page: null };
  running.add(instance);
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name}: no DevTools endpoint.\n${output.join('')}`)), 60000);
    const read = (chunk) => {
      output.push(String(chunk));
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(output.join(''));
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', (code) => reject(new Error(`${name} exited (${code}) during start-up.\n${output.join('')}`)));
  });
  instance.browser = await chromium.connectOverCDP(endpoint);
  const context = instance.browser.contexts()[0];
  const started = Date.now();
  while (!instance.page) {
    instance.page = context.pages().find((page) => page.url().startsWith('classact://app/')) || null;
    if (!instance.page) {
      if (Date.now() - started > 60000) throw new Error(`${name}: the app page never opened`);
      await sleep(200);
    }
  }
  const { page } = instance;
  page.on('pageerror', (error) => pageErrors.push(`${name}: ${error.message}`));
  page.on('request', (request) => {
    const url = request.url();
    if (!/^(classact:|blob:|data:|about:)/.test(url)) outbound.push(`${name}: ${url}`);
  });
  await page.locator('[data-testid="connectivity"]').waitFor({ timeout: 60000 });
  return instance;
}

async function quit(instance) {
  if (instance.child.exitCode !== null) return;
  const exited = new Promise((resolve) => instance.child.once('exit', resolve));
  await instance.browser?.close().catch(() => {});
  instance.child.kill('SIGTERM');
  const code = await Promise.race([exited, sleep(30000).then(() => 'timeout')]);
  running.delete(instance);
  if (code === 'timeout') {
    instance.child.kill('SIGKILL');
    throw new Error(`${instance.name} did not quit within 30 s`);
  }
}

const url = (hash) => `classact://app/${hash}`;
// Caret keys follow each platform's conventions in Chromium: on macOS, Home
// and End only scroll, and the line end and document start are Cmd+Right
// and Cmd+Up.
const caret = process.platform === 'darwin'
  ? { lineEnd: 'Meta+ArrowRight', documentStart: 'Meta+ArrowUp' }
  : { lineEnd: 'End', documentStart: 'Control+Home' };
const panel = (page) => page.locator('dialog.ws-panel');
// With no network interface but loopback (scripts/desktop/offline.sh),
// Chromium reports navigator.onLine = false, so the icon shows "working
// offline" (grey) even while members sync over the private testnet; the
// data checks below still prove the exchange.
let connectedTone = 'ok';
const tone = async (page, wanted, timeout = 60000) => {
  const expected = wanted === 'ok' ? connectedTone : wanted;
  await page.waitForFunction((value) => document.querySelector('[data-testid="connectivity"]')?.dataset.tone === value, expected, { timeout });
};
async function openPanel(page) {
  if (!await panel(page).isVisible().catch(() => false)) await page.locator('[data-testid="connectivity"]').click();
  await panel(page).waitFor();
}
async function closePanel(page) {
  if (await panel(page).isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'detached' }).catch(() => {});
}
async function newCampaign(page, title) {
  await page.getByRole('link', { name: 'ClassAct, all campaigns' }).click();
  await page.getByRole('button', { name: 'New campaign' }).first().click();
  await page.locator('dialog[open] #campaign-field-title').fill(title);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await page.waitForURL(/#\/c\//);
  await page.locator('dialog.dialog').waitFor({ state: 'detached' });
}
async function editCaseType(page, title, value) {
  await page.goto(url('#/campaigns'));
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Edit details…' }).click();
  await page.locator('dialog[open] #campaign-field-case_type').fill(value);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('dialog.dialog').waitFor({ state: 'detached' });
}
/** The editor's text without other people's cursors and their name labels. */
const editorHas = (page, text, timeout = 45000) => page.waitForFunction((expected) => {
  const editor = document.querySelector('.tiptap');
  if (!editor) return false;
  const clone = editor.cloneNode(true);
  clone.querySelectorAll('[class*="collaboration-carets"], [class*="collaboration-cursor"]').forEach((node) => node.remove());
  return clone.textContent.includes(expected);
}, text, { timeout });
const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
/** This copy's member id, once its collaboration runtime is up. */
async function memberIdOf(page) {
  const started = Date.now();
  while (Date.now() - started < 60000) {
    const reply = await page.evaluate(() => window.classactNative.request('runtime.info', {}));
    if (reply.ok) {
      assert.match(reply.result.memberId, /^[0-9a-f]{64}$/);
      return reply.result.memberId;
    }
    await sleep(250);
  }
  throw new Error('the collaboration runtime did not answer');
}
/**
 * Waits until this copy's runtime reports `memberId` connected. Without a
 * network interface the icon is grey either way, so this is the proof that
 * a change made now reaches the other member at once.
 */
async function connectedTo(page, memberId, timeout = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const reply = await page.evaluate(() => window.classactNative.request('workspace.status', {}));
    if (reply.ok && reply.result?.connectedMembers?.includes(memberId)) return;
    await sleep(250);
  }
  throw new Error(`not connected to ${memberId.slice(0, 8)}… within ${timeout / 1000} s`);
}
function runtimeProcess(instance) {
  const list = execFileSync('ps', ['-o', 'pid=,ppid=,args=', '-A'], { encoding: 'utf8' });
  const line = list.split('\n').find((entry) => {
    const [pid, ppid] = entry.trim().split(/\s+/);
    return Number(ppid) === instance.child.pid && /utility-sub-type=node\.mojom\.NodeService/.test(entry) && pid;
  });
  return line ? Number(line.trim().split(/\s+/)[0]) : null;
}

try {
  if (shots) await fs.mkdir(shots, { recursive: true });
  await fs.access(appPath);
  console.log(`Testing ${appPath}`);
  const dataA = path.join(root, 'alex');
  const dataB = path.join(root, 'blair');

  /* The app on its own ---------------------------------------------------------- */
  let a = await launch('alex', { dataDir: dataA });
  const facts = await a.page.evaluate(async () => ({
    origin: location.origin,
    online: navigator.onLine,
    desktop: Boolean(window.classactDesktop?.version),
    nodeVisible: typeof window.process !== 'undefined' || typeof window.require !== 'undefined',
    canReadCredentials: typeof window.classactDesktop?.credentials?.get === 'function',
    // classact:// is not allowed service workers at all (the call throws).
    serviceWorker: await navigator.serviceWorker?.getRegistrations().then((list) => list.length, () => 0) ?? 0,
  }));
  if (!facts.online) {
    connectedTone = 'idle';
    console.log('  (no network interface: navigator.onLine is false, so connected members show as "working offline")');
  }
  assert.equal(facts.origin, 'classact://app');
  assert.equal(facts.desktop, true);
  assert.equal(facts.nodeVisible, false);
  assert.equal(facts.canReadCredentials, false);
  assert.equal(facts.serviceWorker, 0, 'no service worker in the desktop app');
  await tone(a.page, 'idle');
  step('the packaged app opens from its own files, with the bridge and without Node.js, and no service worker');

  await newCampaign(a.page, 'Private matter');
  await newCampaign(a.page, 'Overtime');
  const campaignHash = new URL(a.page.url()).hash.replace(/\/$/, '');
  await a.page.goto(url(`${campaignHash}/documents`));
  await a.page.locator('#submission-add-toggle').click();
  await a.page.locator('#submission-form input[name=title]').fill('Joint brief');
  await a.page.locator('#submission-form input[name=date]').fill('2026-12-01');
  await a.page.locator('#submission-form-type').selectOption({ index: 1 });
  await a.page.locator('#submission-form button[type=submit]').click();
  await a.page.getByRole('button', { name: 'Begin draft', exact: true }).last().click();
  await a.page.locator('#begin-draft-blank').click();
  await a.page.locator('.tiptap').first().click();
  await a.page.keyboard.type('The reply is due in seven days.');
  const documentHash = new URL(a.page.url()).hash;
  await shot(a.page, '01-document');
  // Quit straight after typing: the page saves as it unloads.
  await sleep(250);
  await quit(a);
  a = await launch('alex', { dataDir: dataA });
  await a.page.goto(url('#/campaigns'));
  await a.page.locator('.campaign-row', { hasText: 'Private matter' }).waitFor();
  await a.page.locator('.campaign-row', { hasText: 'Overtime' }).waitFor();
  await a.page.goto(url(documentHash));
  await a.page.locator('.tiptap', { hasText: 'The reply is due in seven days.' }).first().waitFor({ timeout: 30000 });
  step('campaigns and a document survive quitting and reopening, including the last edit before quitting');

  // The CourtListener token: kept by the main process, never by the page.
  await a.page.goto(url('#/settings'));
  await a.page.locator('#courtlistener-api-token').fill('e2e-token-1234567890');
  await a.page.locator('#courtlistener-settings button[type=submit]').click();
  await a.page.locator('#courtlistener-token-status', { hasText: 'Token saved' }).waitFor();
  const stored = await a.page.evaluate(() => JSON.stringify({ ...localStorage }));
  assert.doesNotMatch(stored, /e2e-token-1234567890/, 'not in localStorage');
  const status = await a.page.evaluate(() => window.classactDesktop.credentials.status('courtlistener-token'));
  assert.equal(status.saved, true);
  assert.doesNotMatch(JSON.stringify(status), /e2e-token/);
  const file = await fs.readFile(path.join(dataA, 'credentials', 'courtlistener-token.json'), 'utf8');
  if (status.protection === 'os') assert.doesNotMatch(file, /e2e-token/);
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(dataA, 'credentials', 'courtlistener-token.json'))).mode & 0o777, 0o600);
  const recap = await a.page.evaluate(async () => {
    const response = await fetch('/api/recap/search?q=overtime');
    return { status: response.status, body: await response.json().catch(() => null) };
  });
  assert.ok([200, 401, 403, 429, 502].includes(recap.status), `CourtListener proxy answered ${recap.status}`);
  if (recap.status === 502) assert.match(recap.body.error, /Unable to reach CourtListener/);
  await a.page.locator('#courtlistener-token-remove').click();
  await a.page.locator('#courtlistener-token-status', { hasText: 'No personal token' }).waitFor();
  step(`the CourtListener token is saved (${status.protection === 'os' ? 'system credential store' : 'private file'}) out of the page's reach; the proxy answered ${recap.status}${recap.status === 502 ? ' (offline, explained)' : ''}`);

  /* Two people ------------------------------------------------------------------- */
  await a.page.goto(url(campaignHash));
  await openPanel(a.page);
  await panel(a.page).getByRole('button', { name: 'Create a workspace' }).click();
  const create = a.page.locator('dialog.ws-surface:not(.ws-panel)');
  await create.locator('#ws-create-name').fill('Smith v. Acme');
  await create.locator('#ws-create-password').fill('tall-oak-river');
  await create.locator('#ws-create-confirm').fill('tall-oak-river');
  await create.locator('#ws-create-display').fill('Alex');
  assert.equal(await create.locator('label.checkbox-field', { hasText: 'Overtime' }).locator('input').isChecked(), true);
  assert.equal(await create.locator('label.checkbox-field', { hasText: 'Private matter' }).locator('input').isChecked(), false);
  await create.getByRole('button', { name: 'Create workspace' }).click();
  await create.waitFor({ state: 'detached', timeout: 90000 });
  await closePanel(a.page);
  const memberA = await memberIdOf(a.page);
  step('a workspace created, sharing only the chosen campaign');

  const b = await launch('blair', { dataDir: dataB });
  await openPanel(b.page);
  await panel(b.page).getByRole('button', { name: 'Join a workspace' }).click();
  const join = b.page.locator('dialog.ws-surface:not(.ws-panel)');
  await join.locator('#ws-join-name').fill('smith v. acme');
  await join.locator('#ws-join-password').fill('wrong-password');
  await join.locator('#ws-join-display').fill('Blair');
  await join.getByRole('button', { name: 'Join' }).click();
  await join.locator('.callout--error', { hasText: 'password is not right' }).waitFor({ timeout: 90000 });
  await join.locator('#ws-join-password').fill('tall-oak-river');
  await join.getByRole('button', { name: 'Join' }).click();
  // Admission on approval: Blair waits, holding nothing of the workspace,
  // until Alex checks her code and lets her in.
  const code = (await join.locator('[data-testid="join-code"]').textContent({ timeout: 90000 })).trim();
  assert.match(code, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  const waiting = await b.page.evaluate(() => window.classactNative.request('runtime.info', {}));
  assert.equal(waiting.result.workspaces.length, 0, 'nothing saved while waiting');
  assert.equal(waiting.result.pending.length, 1);
  assert.equal(waiting.result.fingerprint, code);
  await shot(b.page, '02a-waiting');
  await join.locator('.dialog__footer').getByRole('button', { name: 'Close' }).click();
  await closePanel(b.page);
  await openPanel(a.page);
  await panel(a.page).getByRole('button', { name: 'Review' }).click({ timeout: 60000 });
  const decisions = a.page.locator('dialog.ws-surface:not(.ws-panel)').last();
  const asking = decisions.locator('[data-testid="join-request"]');
  await asking.waitFor({ timeout: 60000 });
  assert.equal((await asking.locator('[data-testid="join-request-code"]').textContent()).trim(), code, 'Alex sees Blair’s code');
  assert.equal(await asking.locator('[data-testid="join-role"]').inputValue(), 'editor');
  await shot(a.page, '02b-join-request');
  await asking.locator('[data-testid="join-admit"]').click();
  await decisions.locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 60000 });
  await a.page.keyboard.press('Escape');
  await closePanel(a.page);
  await tone(b.page, 'ok', 90000);
  await tone(a.page, 'ok', 90000);
  const memberB = await memberIdOf(b.page);
  assert.notEqual(memberA, memberB, 'separate identities');
  await b.page.goto(url('#/campaigns'));
  await b.page.locator('.campaign-row', { hasText: 'Overtime' }).locator('.workspace-tag', { hasText: 'Smith v. Acme' }).waitFor({ timeout: 60000 });
  assert.equal(await b.page.locator('.campaign-row', { hasText: 'Private matter' }).count(), 0);
  await shot(b.page, '02-joined');
  step('a second copy with its own identity asked to join (after a wrong password), waited with nothing until let in after its code was checked; only the shared campaign arrived');

  await b.page.goto(url(documentHash));
  await b.page.locator('.tiptap', { hasText: 'seven days' }).first().waitFor({ timeout: 60000 });
  await a.page.goto(url(documentHash));
  await a.page.locator('.tiptap', { hasText: 'seven days' }).first().click();
  await a.page.keyboard.press(caret.lineEnd);
  await a.page.keyboard.type(' Serve by hand.');
  await editorHas(b.page, 'Serve by hand.');
  await b.page.locator('.tiptap').first().click();
  await b.page.keyboard.press(caret.documentStart);
  await b.page.keyboard.type('Note: ');
  await editorHas(a.page, 'Note: The reply is due in seven days. Serve by hand.');
  await shot(a.page, '03-live-editing');
  step('the document arrived, and both edited it live');

  await editCaseType(b.page, 'Overtime', 'Wage and hour');
  await a.page.goto(url('#/campaigns'));
  await a.page.locator('.campaign-row', { hasText: 'Wage and hour' }).waitFor({ timeout: 45000 });
  step('a campaign edit travelled');

  /* Failures and restarts ------------------------------------------------------------ */
  const runtime = runtimeProcess(b);
  assert.ok(runtime, 'found the collaboration runtime process');
  process.kill(runtime, 'SIGKILL');
  await tone(b.page, 'error', 30000);
  await editCaseType(a.page, 'Overtime', 'Sent while Blair’s runtime was down');
  await tone(b.page, 'ok', 90000);
  await b.page.goto(url('#/campaigns'));
  await b.page.locator('.campaign-row', { hasText: 'Sent while Blair' }).waitFor({ timeout: 60000 });
  assert.notEqual(runtimeProcess(b), runtime, 'a new runtime process');
  step('the collaboration runtime crashed, restarted by itself, and the page caught up without a reload');

  await quit(b);
  await quit(a);
  a = await launch('alex', { dataDir: dataA });
  let b2 = await launch('blair', { dataDir: dataB });
  await tone(a.page, 'ok', 90000);
  await tone(b2.page, 'ok', 90000);
  await editCaseType(a.page, 'Overtime', 'After both restarted');
  await b2.page.goto(url('#/campaigns'));
  await b2.page.locator('.campaign-row', { hasText: 'After both restarted' }).waitFor({ timeout: 60000 });
  step('after both apps quit and reopened, the workspace reconnected by itself');

  /* Permissions between the two copies ------------------------------------------------------ */
  const dialogOf = (page) => page.locator('dialog.ws-surface:not(.ws-panel)').last();
  const filingsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('classact.filings') || '[]'));
  async function memberSettings(page, name) {
    await openPanel(page);
    await panel(page).getByRole('button', { name: 'Manage' }).click();
    const row = dialogOf(page).locator('[data-testid="member-row"]', { hasText: name });
    await row.waitFor();
    if (!await row.locator('details.ws-more').evaluate((element) => element.open)) await row.locator('details.ws-more > summary').click();
    return row;
  }
  async function closeDialogs(page) {
    await page.keyboard.press('Escape');
    await closePanel(page);
  }
  async function goOffline(page, offline) {
    await openPanel(page);
    const reply = await page.evaluate((paused) => window.classactNative.request(paused ? 'workspace.goOffline' : 'workspace.goOnline', {}), offline);
    assert.equal(reply.ok, true);
    await panel(page).locator('[data-testid="workspace-status"]', { hasText: offline ? /^Offline$/ : /^(Online|No network)/ }).waitFor();
    await closePanel(page);
  }

  let row = await memberSettings(a.page, 'Blair');
  assert.equal(await row.locator('[data-testid="member-role"]').inputValue(), 'editor');
  assert.equal(await row.locator('[data-testid="member-attorney"]').isChecked(), false);
  assert.equal(await row.locator('[data-testid="member-conflicts"]').inputValue(), 'default');
  await shot(a.page, '05-member-settings');
  await closeDialogs(a.page);

  await a.page.goto(url(`${campaignHash}/submissions`));
  await a.page.getByRole('button', { name: 'New submission' }).first().click();
  await a.page.getByRole('button', { name: 'Start submission' }).click();
  await a.page.waitForURL(/\/submissions\/[^/]+\/case$/);
  const filingHash = new URL(a.page.url()).hash.replace(/\/case$/, '');
  const filingId = filingHash.split('/').pop();
  await b2.page.waitForFunction((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').some((item) => item.id === id), filingId, { timeout: 60000, polling: 500 });
  // Online means connected to the workspace: with no network interface at
  // all (offline.sh) Blair is still connected to Alex over loopback, so the
  // action must be refused, not "kept for review" as if she were offline.
  await connectedTo(b2.page, memberA);
  await b2.page.goto(url(`${filingHash}/file`));
  await b2.page.getByRole('button', { name: 'Record submission…' }).click();
  const restricted = b2.page.locator('[data-testid="restricted-dialog"]');
  await restricted.waitFor();
  assert.match(await restricted.innerText(), /Nothing was changed/);
  assert.equal(await b2.page.locator('dialog', { hasText: 'Record the submission' }).count(), 0, 'the form never opened');
  assert.equal(await b2.page.locator('.toast', { hasText: 'Kept for review' }).count(), 0, 'not treated as offline');
  assert.equal(new URL(b2.page.url()).hash, `${filingHash}/file`);
  assert.equal(await b2.page.locator('.toast', { hasText: 'Submission recorded' }).count(), 0);
  assert.equal((await filingsOf(b2.page)).find((item) => item.id === filingId).status, 'preparing');
  await shot(b2.page, '06-restricted');
  await b2.page.keyboard.press('Escape');
  step('an editor recording a filing online is stopped before anything changes: no navigation, no success message');

  // Offline: Blair records an attorney's approval, quits and reopens while still offline.
  await goOffline(b2.page, true);
  await b2.page.goto(url(`${filingHash}/approval`));
  await b2.page.getByRole('button', { name: 'Record approval…' }).click();
  await b2.page.locator('#approval-name').fill('Dana Diaz');
  await b2.page.getByRole('button', { name: 'Record approval', exact: true }).click();
  await b2.page.locator('.kv', { hasText: 'Dana Diaz' }).waitFor();
  await sleep(1500);
  await quit(b2);
  b2 = await launch('blair', { dataDir: dataB });
  await b2.page.goto(url(`${filingHash}/approval`));
  await b2.page.locator('.kv', { hasText: 'Dana Diaz' }).waitFor({ timeout: 30000 });
  await openPanel(b2.page);
  assert.equal((await panel(b2.page).locator('[data-testid="workspace-status"]').textContent()).trim(), 'Offline', 'still offline after reopening');
  await closePanel(b2.page);
  assert.equal((await filingsOf(a.page)).find((item) => item.id === filingId).approval, null, 'nothing reached Alex while Blair was offline');
  await goOffline(b2.page, false);
  const banner = b2.page.locator('[data-testid="conflict-banner"]');
  await banner.waitFor({ timeout: 90000 });
  assert.match(await banner.innerText(), /require authorisation/);
  await shot(b2.page, '07-held-banner');
  await openPanel(a.page);
  await panel(a.page).getByRole('button', { name: 'Review' }).click();
  const held = dialogOf(a.page).locator('[data-testid="permission-conflict"]');
  await held.waitFor({ timeout: 60000 });
  await shot(a.page, '08-held-decision');
  await held.locator('[data-testid="decide-once"]').click();
  await dialogOf(a.page).locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 60000 });
  await closeDialogs(a.page);
  await a.page.waitForFunction((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').find((item) => item.id === id)?.approval?.attorneyName === 'Dana Diaz', filingId, { timeout: 60000, polling: 500 });
  await banner.waitFor({ state: 'detached', timeout: 60000 });
  row = await memberSettings(a.page, 'Blair');
  assert.equal(await row.locator('[data-testid="member-attorney"]').isChecked(), false, 'allowing once granted nothing');
  assert.equal(await row.locator('[data-testid="member-role"]').inputValue(), 'editor');
  step('an approval recorded offline survived a restart while offline, was held on reconnecting, and was allowed once without changing permissions');

  // Conflict permissions: None. Blair cannot decide a clash she caused, and the banner says so.
  await row.locator('[data-testid="member-conflicts"]').selectOption('none');
  await a.page.waitForFunction(() => [...document.querySelectorAll('[data-testid="member-row"]')].find((element) => element.textContent.includes('Blair'))?.textContent.includes('None conflict permissions'), null, { timeout: 30000 });
  await closeDialogs(a.page);
  await goOffline(b2.page, true);
  await editCaseType(b2.page, 'Overtime', 'Blair’s offline wording');
  await editCaseType(a.page, 'Overtime', 'Alex’s wording');
  await goOffline(b2.page, false);
  await banner.waitFor({ timeout: 90000 });
  assert.match(await banner.innerText(), /need another member’s decision/);
  await openPanel(b2.page);
  await panel(b2.page).getByRole('button', { name: 'Review' }).click();
  const clash = dialogOf(b2.page).locator('[data-testid="data-conflict"]');
  await clash.waitFor({ timeout: 30000 });
  assert.equal(await clash.getByRole('button', { name: 'Use this version' }).first().isDisabled(), true);
  await clash.locator('.ws-hint', { hasText: /conflict permissions are set to None/ }).waitFor();
  await shot(b2.page, '09-conflict-none');
  await closeDialogs(b2.page);
  await openPanel(a.page);
  await panel(a.page).getByRole('button', { name: 'Review' }).click();
  await dialogOf(a.page).locator('.ws-version', { hasText: 'Alex’s wording' }).getByRole('button', { name: 'Use this version' }).click();
  await dialogOf(a.page).locator('.ws-empty', { hasText: 'Nothing needs a decision' }).waitFor({ timeout: 60000 });
  await closeDialogs(a.page);
  await banner.waitFor({ state: 'detached', timeout: 60000 });
  step('with conflict permissions set to None, Blair could not decide the clash; the banner said so and went once Alex decided');

  // Attorney status, independent of the role: Blair approves as herself.
  row = await memberSettings(a.page, 'Blair');
  await row.locator('[data-testid="member-attorney"]').check();
  await a.page.waitForFunction(() => [...document.querySelectorAll('[data-testid="member-row"]')].find((element) => element.textContent.includes('Blair'))?.textContent.includes('Attorney'), null, { timeout: 30000 });
  assert.equal(await row.locator('[data-testid="member-role"]').inputValue(), 'editor', 'the role stays');
  await closeDialogs(a.page);
  await openPanel(b2.page);
  await panel(b2.page).locator('.dialog__description', { hasText: 'You are an editor and an attorney.' }).waitFor({ timeout: 60000 });
  await closePanel(b2.page);
  await b2.page.goto(url(`${filingHash}/approval`));
  await b2.page.getByRole('button', { name: 'Record again…' }).click();
  await b2.page.getByText('I approve this package as the attorney').waitFor();
  await b2.page.getByRole('button', { name: 'Approve', exact: true }).click();
  await b2.page.locator('.kv', { hasText: 'The attorney’s own approval in ClassAct' }).waitFor();
  await a.page.waitForFunction((id) => JSON.parse(localStorage.getItem('classact.filings') || '[]').find((item) => item.id === id)?.approval?.kind === 'personal', filingId, { timeout: 60000, polling: 500 });
  await shot(b2.page, '10-personal-approval');
  step('made an attorney, Blair (still an editor) approved as herself, and it reached Alex directly');

  /* Security settings ------------------------------------------------------------------------ */
  await openPanel(a.page);
  await panel(a.page).locator('[data-testid="ws-open-security"]').click();
  const security = dialogOf(a.page);
  await security.locator('[data-testid="ws-security-admission"]').waitFor();
  assert.equal(await security.locator('[data-testid="ws-security-admission"]').inputValue(), 'approval', 'new members wait for approval by default');
  await security.locator('[data-testid="ws-security-open"]').uncheck();
  await security.locator('[data-testid="ws-security-hidden"]').check();
  await shot(a.page, '11-security');
  await security.getByRole('button', { name: 'Save' }).click();
  await security.waitFor({ state: 'detached', timeout: 30000 });
  await closePanel(a.page);
  const settingsNow = (page) => page.evaluate(async () => (await window.classactNative.request('workspace.info', {})).result);
  const mine = await settingsNow(a.page);
  assert.deepEqual([mine.joinsOpen, mine.hidden], [false, true]);
  await b2.page.waitForFunction(async () => {
    const info = (await window.classactNative.request('workspace.info', {})).result;
    return info?.joinsOpen === false && info?.hidden === true;
  }, null, { timeout: 60000, polling: 500 });
  // Organisation keys, in Settings › Organisation.
  await a.page.goto(url('#/settings'));
  await a.page.locator('[data-testid="organisation-key-add"]').click();
  await a.page.locator('#org-key-name').fill('Acme LLP');
  await a.page.locator('.org-keys__form').getByRole('button', { name: 'Add', exact: true }).click();
  const organisationKey = (await a.page.locator('[data-testid="organisation-key"]').textContent({ timeout: 30000 })).trim();
  assert.match(organisationKey, /^([0-9a-f]{8}-){7}[0-9a-f]{8}$/);
  await shot(a.page, '12-organisation-key');
  step('security settings saved from the Security tab (requests closed, workspace hidden) reached the other member; an organisation key was created in Settings');

  /* Upgrade ------------------------------------------------------------------------------- */
  if (nextAppPath) {
    await quit(a);
    a = await launch('alex (new version)', { dataDir: dataA, app: nextAppPath });
    const version = await a.page.evaluate(() => window.classactDesktop.version);
    const marker = JSON.parse(await fs.readFile(path.join(dataA, 'classact-data.json'), 'utf8'));
    assert.equal(marker.lastOpenedBy, version);
    const backups = await fs.readdir(path.join(dataA, 'Backups'));
    assert.ok(backups.some((name) => name.includes(`before ${version}`)), `a snapshot before ${version}`);
    assert.equal(await memberIdOf(a.page), memberA, 'same identity');
    await a.page.goto(url('#/campaigns'));
    await a.page.locator('.campaign-row', { hasText: 'Private matter' }).waitFor();
    await a.page.goto(url(documentHash));
    await editorHas(a.page, 'Note: The reply is due in seven days. Serve by hand.', 30000);
    await tone(a.page, 'ok', 90000);
    step(`version ${version} opened the same data (snapshot taken first): campaigns, document, identity and workspace intact`);
  }

  await quit(a);
  await quit(b2);
  assert.deepEqual(outbound, [], 'pages made no network requests');
  step('no page requested anything from the network');
  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  console.log('\nPackaged app end-to-end test passed.');
} catch (error) {
  console.error('\nFAILED:', error);
  for (const instance of running) {
    console.error(`--- ${instance.name} output ---\n${instance.output.join('').split('\n').filter((line) => !/dbus|Fontconfig/.test(line)).slice(-40).join('\n')}`);
    await instance.page?.screenshot({ path: path.join(root, `${instance.name}-failure.png`) }).catch(() => {});
  }
  console.error(`Data and screenshots in ${root}`);
  process.exitCode = 1;
} finally {
  for (const instance of running) instance.child.kill('SIGKILL');
  await testnet.destroy();
  if (!keep && !process.exitCode) await fs.rm(root, { recursive: true, force: true });
}
