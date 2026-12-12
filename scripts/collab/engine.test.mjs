// The page-side engine (lib/collab-client/engine.js) against a fake runtime
// bridge, an in-memory metadata store and an in-memory copy of the app's
// data: what happens when the connection to the runtime drops and comes
// back with the same workspace still active.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollaboration } from '../../lib/collab-client/engine.js';
import { flattenRecord } from '../../lib/collab/model.js';

/** The `classact-collab` IndexedDB database's interface, in memory. */
function memoryMeta() {
  const stores = { records: new Map(), docs: new Map(), outbox: new Map() };
  let seq = 0;
  const keyOf = (store, value) => (store === 'outbox' ? (value.seq ??= ++seq) : value.key);
  const clone = (value) => structuredClone(value);
  return {
    stores,
    async get(store, key) { return stores[store].has(key) ? clone(stores[store].get(key)) : undefined; },
    async put(store, value) { stores[store].set(keyOf(store, value), clone(value)); },
    async putMany(store, values) { for (const value of values) stores[store].set(keyOf(store, value), clone(value)); },
    async delete(store, key) { stores[store].delete(key); },
    async deleteMany(store, keys) { for (const key of keys) stores[store].delete(key); },
    async byWorkspace(store, ws) { return [...stores[store].values()].filter((value) => value.ws === ws).map(clone); },
    async clearWorkspace(ws) {
      for (const map of Object.values(stores)) for (const [key, value] of map) if (value.ws === ws) map.delete(key);
    },
  };
}

/** The runtime as the page sees it: requests while connected, events it sends. */
function fakeRuntime() {
  const listeners = new Map();
  const runtime = {
    connected: true,
    submitted: [],
    records: new Map(),
    workspace: {
      id: 'w1', name: 'Smith v. Acme', me: 'me', role: 'editor', writable: true,
      campaigns: [{ id: 'c1', title: 'Overtime', included: true }], members: [],
    },
    send(event, data) {
      for (const listener of listeners.get(event) || []) listener(data);
    },
  };
  const handlers = {
    'workspace.info': () => runtime.workspace,
    'workspace.status': () => ({ state: 'ready', connectedMembers: [] }),
    'workspace.conflicts': () => runtime.conflicts || [],
    'workspace.activity': () => [],
    'workspace.requests': () => [],
    'workspace.goOffline': () => { runtime.offline = true; return { state: 'online', offline: true, networkOnline: false, connectedMembers: [] }; },
    'workspace.goOnline': () => { runtime.offline = false; return { state: 'online', offline: false, connectedMembers: [] }; },
    'workspace.manifest': () => ({
      campaigns: runtime.workspace.campaigns,
      records: [...runtime.records.values()].map((state) => [state.collection, state.id, state.campaignId, state.rev]),
      docs: [],
    }),
    'workspace.records': ({ keys }) => keys.map((key) => runtime.records.get(key)).filter(Boolean),
    'workspace.submit': ({ ops }) => {
      if (runtime.submitError) throw Object.assign(new Error(runtime.submitError.message), { code: runtime.submitError.code });
      runtime.submitted.push(...ops);
      return ops.map((op) => runtime.judge?.(op) || { id: op.id, status: 'applied' });
    },
  };
  runtime.bridge = {
    get state() { return runtime.connected ? 'ready' : 'lost'; },
    async request(method, params = {}) {
      if (!runtime.connected) throw Object.assign(new Error('The collaboration service is not available on this device.'), { code: 'runtime-unavailable' });
      if (!handlers[method]) throw Object.assign(new Error(`unexpected ${method}`), { code: 'unexpected' });
      return structuredClone(handlers[method](params));
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(listener);
      return () => listeners.get(event).delete(listener);
    },
  };
  /** A record another member changed, as `workspace.records` returns it. */
  runtime.remoteRecord = (collection, record, rev) => {
    const { paths } = flattenRecord(collection, record);
    runtime.records.set(`rec/${collection}/${record.id}`, {
      collection, id: record.id, campaignId: record.campaign_id, deleted: false, pendingDelete: false,
      values: paths, heads: Object.fromEntries(Object.keys(paths).map((path) => [path, [`op-${rev}`]])),
      recordHeads: [`op-${rev}`], rev, conflicted: [],
    });
  };
  return runtime;
}

/** The app's data, as the engine reads and writes it. */
function memoryData() {
  const collections = new Map();
  const table = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  return {
    rebinds: 0,
    async list(collection) { return [...table(collection).values()].map((record) => structuredClone(record)); },
    async get(collection, id) { const record = table(collection).get(String(id)); return record ? structuredClone(record) : null; },
    async write(collection, record) { table(collection).set(String(record.id), structuredClone(record)); },
    async remove(collection, id) { table(collection).delete(String(id)); },
    async afterRemote() {},
    campaignOfDocument: () => null,
    documentDerived: (record) => record,
    rebindEditor() { this.rebinds += 1; },
  };
}

async function until(condition, message, timeout = 3000) {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeout) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('reconnecting to the same workspace sends what waited and fetches what was missed, keeping the sessions', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const meta = memoryMeta();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });

  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1' && runtime.submitted.some((op) => op.coll === 'campaigns'), 'the workspace opens and shares the campaign');
  const rebindsWhenOpen = data.rebinds;

  // The connection to the runtime drops; the page keeps the workspace.
  runtime.connected = false;
  runtime.send('connection', 'lost');
  assert.equal(collab.state.workspace?.id, 'w1');

  // Meanwhile a deadline is added here, and another member adds one there.
  const submittedBefore = runtime.submitted.length;
  await data.write('deadlines', { id: 'd-here', campaign_id: 'c1', name: 'Reply brief' });
  collab.localWrite('deadlines', ['d-here']);
  await until(async () => (await meta.byWorkspace('outbox', 'w1')).length === 1, 'the change waits in the outbox');
  assert.equal(runtime.submitted.length, submittedBefore, 'nothing could be sent while disconnected');
  runtime.remoteRecord('deadlines', { id: 'd-there', campaign_id: 'c1', name: 'Class certification' }, 'r1');

  // It comes back with the same workspace active.
  runtime.connected = true;
  runtime.send('ready', { active: 'w1' });
  await until(() => runtime.submitted.some((op) => op.rid === 'd-here'), 'the waiting change is sent on reconnection');
  await until(async () => Boolean(await data.get('deadlines', 'd-there')), 'the missed change is fetched on reconnection');
  assert.equal((await meta.byWorkspace('outbox', 'w1')).length, 0, 'the outbox is empty');
  assert.equal((await data.get('deadlines', 'd-there')).name, 'Class certification');
  assert.equal(data.rebinds, rebindsWhenOpen, 'the editor binding and document sessions were not torn down');
  assert.equal(collab.state.workspace?.id, 'w1');
  assert.equal(runtime.submitted.filter((op) => op.rid === 'd-here').length, 1, 'the change was sent once');
});

test('a change made after reconnecting is shared as usual', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const meta = memoryMeta();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1' && runtime.submitted.length > 0, 'the workspace opens');
  runtime.connected = false;
  runtime.send('connection', 'lost');
  runtime.connected = true;
  runtime.send('ready', { active: 'w1' });
  await data.write('deadlines', { id: 'd-later', campaign_id: 'c1', name: 'Hearing' });
  collab.localWrite('deadlines', ['d-later']);
  await until(() => runtime.submitted.some((op) => op.rid === 'd-later'), 'the change is sent');
});

/* Permissions --------------------------------------------------------------------- */

test('a change held for permission stays on this device as made, and the interface is told', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const meta = memoryMeta();
  const held = [];
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta, onHeld: (info) => held.push(info) });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  await data.write('filings', { id: 'f1', campaign_id: 'c1', title: 'Complaint', status: 'preparing', submission: null });
  runtime.send('ready', { active: 'w1' });
  await until(() => runtime.submitted.some((op) => op.rid === 'f1'), 'the submission is shared');
  runtime.judge = (op) => (op.coll === 'filings' && op.set?.status ? { id: op.id, status: 'held', reason: 'needs permission', needs: ['recordFiling'] } : null);
  const pulls = [];
  const original = runtime.bridge.request;
  runtime.bridge.request = (method, params) => { if (method === 'workspace.records') pulls.push(params.keys); return original(method, params); };
  await data.write('filings', { id: 'f1', campaign_id: 'c1', title: 'Complaint', status: 'submitted', submission: { submittedAt: '2026-11-26T10:00:00Z' } });
  collab.localWrite('filings', ['f1']);
  await until(() => held.length === 1, 'the interface hears that the change is held');
  assert.deepEqual(held[0].needs, ['recordFiling']);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await data.get('filings', 'f1')).status, 'submitted', 'the held change is not put back');
  assert.equal(pulls.length, 0, 'the shared version is not fetched over it');
  assert.equal((await meta.byWorkspace('outbox', 'w1')).length, 0);
});

test('changes are never dropped from the outbox because of a technical error', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const meta = memoryMeta();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => runtime.submitted.length > 0, 'the workspace opens');
  runtime.submitError = { code: 'no-key', message: 'This device does not hold the workspace key.' };
  await data.write('deadlines', { id: 'd1', campaign_id: 'c1', name: 'Reply' });
  collab.localWrite('deadlines', ['d1']);
  await until(() => collab.state.submitIssue, 'the problem is reported');
  assert.equal((await meta.byWorkspace('outbox', 'w1')).length, 1, 'the change is still waiting');
  assert.equal(collab.indicator().tone, 'error');
  assert.match(collab.indicator().detail, /nothing was discarded/);
  runtime.submitError = null;
  collab.retry();
  await until(() => runtime.submitted.some((op) => op.rid === 'd1'), 'it is sent once the problem is gone');
  assert.equal((await meta.byWorkspace('outbox', 'w1')).length, 0);
  assert.equal(collab.state.submitIssue, null);
});

test('a viewer’s changes are sent for review instead of being kept back silently', async () => {
  const runtime = fakeRuntime();
  runtime.workspace.role = 'viewer';
  const data = memoryData();
  const meta = memoryMeta();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1', 'the workspace opens');
  await data.write('deadlines', { id: 'd1', campaign_id: 'c1', name: 'Reply' });
  collab.localWrite('deadlines', ['d1']);
  await until(() => runtime.submitted.some((op) => op.rid === 'd1'), 'the change is sent, for the workspace to hold');
});

test('checks say what an action needs before it is taken', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => memoryMeta() });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1', 'the workspace opens');
  const before = { id: 'f1', campaign_id: 'c1', status: 'preparing', submission: null, approval: null, notes: '' };
  const edit = collab.check({ campaignId: 'c1', collection: 'filings', before, after: { ...before, notes: 'x' } });
  assert.equal(edit.allowed, true, 'an editor prepares submissions');
  const file = collab.check({ campaignId: 'c1', collection: 'filings', before, after: { ...before, status: 'submitted', submission: { submittedAt: 'x' } } });
  assert.equal(file.allowed, false);
  assert.deepEqual(file.missing, ['recordFiling']);
  assert.ok(file.actions.includes('record filing with the court'));
  const elsewhere = collab.check({ campaignId: 'c2', collection: 'filings', before, after: { ...before, status: 'submitted' } });
  assert.equal(elsewhere.allowed, true, 'campaigns that are not shared are not restricted');
});

test('a live connection to another member counts as online for restricted actions, whatever the network guess says', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => memoryMeta() });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1' && collab.state.status, 'the workspace opens');
  const before = { id: 'f1', campaign_id: 'c1', status: 'preparing', submission: null, approval: null, notes: '' };
  const recordFiling = () => collab.check({ campaignId: 'c1', collection: 'filings', before, after: { ...before, status: 'submitted', submission: { submittedAt: 'x' } } });
  const status = (fields) => runtime.send('status', { state: 'online', offline: false, networkOnline: true, connectedMembers: [], ...fields });

  // No network interface but loopback: Chromium's navigator.onLine is false.
  collab.state.online = false;
  status({});
  assert.equal(collab.isOffline(), true, 'no network and nobody connected is offline');
  assert.equal(recordFiling().offline, true, 'so a restricted change may be made, and is kept for review');

  status({ connectedMembers: ['me', 'bea'] });
  assert.equal(collab.isOffline(), false, 'connected to another member is online, whatever navigator.onLine says');
  const verdict = recordFiling();
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.offline, false, 'so a restricted change is refused before anything changes');

  status({ connectedMembers: ['me'] });
  assert.equal(collab.isOffline(), true, 'this device alone is not a connection');
  status({ networkOnline: false, connectedMembers: ['bea'] });
  assert.equal(collab.isOffline(), false, 'a member still connected outranks the network’s own guess too');
  status({ offline: true, networkOnline: false, connectedMembers: ['bea'] });
  assert.equal(collab.isOffline(), true, 'going offline by choice is always offline');

  // With a network, unchanged: online (restricted actions refused) even with nobody else connected.
  collab.state.online = true;
  status({ connectedMembers: [] });
  assert.equal(collab.isOffline(), false);
  assert.equal(recordFiling().offline, false);
});

test('going offline keeps the workspace, its campaigns and its tags', async () => {
  const runtime = fakeRuntime();
  const data = memoryData();
  const meta = memoryMeta();
  const collab = createCollaboration({ bridge: runtime.bridge, data, schema: () => null, openMeta: async () => meta });
  await data.write('campaigns', { id: 'c1', title: 'Overtime' });
  runtime.send('ready', { active: 'w1' });
  await until(() => collab.state.workspace?.id === 'w1', 'the workspace opens');
  await collab.goOffline();
  assert.equal(runtime.offline, true);
  assert.equal(collab.state.workspace?.id, 'w1');
  assert.equal(collab.sharedIn('c1'), 'Smith v. Acme', 'the campaign keeps its tag');
  assert.equal(collab.indicator().label, 'Offline');
  await data.write('deadlines', { id: 'd-offline', campaign_id: 'c1', name: 'Reply' });
  collab.localWrite('deadlines', ['d-offline']);
  await until(() => runtime.submitted.some((op) => op.rid === 'd-offline'), 'changes keep being recorded while offline');
  await collab.goOnline();
  assert.equal(runtime.offline, false);
});
