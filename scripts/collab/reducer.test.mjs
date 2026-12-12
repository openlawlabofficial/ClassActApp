// Unit tests for the workspace reducer (lib/collab/reducer.js): the merge
// and conflict rules, permissions, campaign membership and determinism.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { applyOperation, readRecordState, readDocumentState, KEYS } from '../../lib/collab/reducer.js';
import { createMemoryStore } from '../../lib/collab/memory-store.js';
import { flattenRecord, unflattenRecord, elementPath } from '../../lib/collab/model.js';
import { randomId, bytesToBase64 } from '../../lib/collab/canonical.js';
import { stateVectorObject } from '../../lib/collab/doc-merge.js';
import { createFiling } from '../../lib/filings.js';

const hex = (char) => char.repeat(64);
const PEOPLE = { owner: hex('a'), bea: hex('b'), cal: hex('c'), dee: hex('d'), eve: hex('e') };
const WRITERS = { owner: hex('1'), bea: hex('2'), cal: hex('3'), dee: hex('4'), eve: hex('5') };
let clock = Date.parse('2026-11-01T09:00:00Z');
const ts = () => new Date((clock += 1000)).toISOString();

function op(by, t, body) {
  return { id: randomId(), by: PEOPLE[by], ts: ts(), t, ...body };
}

async function apply(store, name, operation, extra = {}) {
  return applyOperation(store, operation, { writer: WRITERS[name], isBootstrap: name === 'owner', host: { addWriter() {}, removeWriter() {} }, ...extra });
}

/** A device's local copy of shared records, with what it has seen of each. */
class Device {
  constructor(name) {
    this.name = name;
    this.records = new Map();
  }

  learn(store, collection, id) {
    return store.get(KEYS.record(collection, id)).then((state) => {
      const read = readRecordState(state, { preferAuthor: PEOPLE[this.name] });
      if (!read) return;
      this.records.set(`${collection}/${id}`, { values: read.values, heads: read.heads, recordHeads: read.recordHeads, deleted: read.deleted });
    });
  }

  local(collection, id) {
    return this.records.get(`${collection}/${id}`) || { values: {}, heads: {}, recordHeads: [] };
  }

  put(collection, id, cid, changes) {
    const current = this.local(collection, id);
    const operation = op(this.name, 'rec.put', { coll: collection, rid: id, cid, rbase: current.recordHeads, set: {} });
    const next = { values: { ...current.values }, heads: { ...current.heads }, recordHeads: [operation.id] };
    for (const [path, value] of Object.entries(changes)) {
      operation.set[path] = { v: value, base: current.heads[path] || [] };
      if (value === undefined) delete next.values[path];
      else next.values[path] = value;
      next.heads[path] = [operation.id];
    }
    this.records.set(`${collection}/${id}`, next);
    return operation;
  }

  del(collection, id, cid) {
    const current = this.local(collection, id);
    this.records.delete(`${collection}/${id}`);
    return op(this.name, 'rec.del', { coll: collection, rid: id, cid, rbase: current.recordHeads });
  }
}

async function workspace({ members = ['bea', 'cal'], roles = {}, attorneys = [], conflicts = {} } = {}) {
  const store = createMemoryStore();
  await apply(store, 'owner', op('owner', 'ws.genesis', { name: 'Smith v. Acme', displayName: 'Olive', defaultRole: 'editor' }));
  for (const name of members) {
    const result = await apply(store, 'owner', op('owner', 'member.add', {
      member: PEOPLE[name], writer: WRITERS[name], role: roles[name] || 'editor', displayName: name,
      attorney: attorneys.includes(name), conflicts: conflicts[name],
    }));
    assert.equal(result.status, 'applied', `adding ${name}`);
  }
  await apply(store, 'owner', op('owner', 'campaign.include', { campaign: 'c1', title: 'Overtime' }));
  return store;
}

const conflicts = async (store) => (await store.list('conflicts/')).map((entry) => entry.value);

test('different people adding different records merge', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'bea', bea.put('participantFilings', 'p1', 'c1', { full_legal_name: 'Ann', campaign_id: 'c1' }));
  await apply(store, 'cal', cal.put('participantFilings', 'p2', 'c1', { full_legal_name: 'Ben', campaign_id: 'c1' }));
  assert.ok(await store.get(KEYS.record('participantFilings', 'p1')));
  assert.ok(await store.get(KEYS.record('participantFilings', 'p2')));
  assert.deepEqual(await conflicts(store), []);
});

test('different fields of the same record merge', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'bea', bea.put('participantFilings', 'p1', 'c1', { full_legal_name: 'Ann', age: '30', campaign_id: 'c1' }));
  await cal.learn(store, 'participantFilings', 'p1');
  await bea.learn(store, 'participantFilings', 'p1');
  const fromBea = bea.put('participantFilings', 'p1', 'c1', { age: '31' });
  const fromCal = cal.put('participantFilings', 'p1', 'c1', { occupation: 'Driver' });
  await apply(store, 'bea', fromBea);
  await apply(store, 'cal', fromCal);
  const read = readRecordState(await store.get(KEYS.record('participantFilings', 'p1')));
  assert.equal(read.values.age, '31');
  assert.equal(read.values.occupation, 'Driver');
  assert.equal(read.values.full_legal_name, 'Ann');
  assert.deepEqual(read.conflicted, []);
  assert.deepEqual(await conflicts(store), []);
});

test('the same field changed to the same value merges, and later edits do not conflict', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' }));
  await cal.learn(store, 'deadlines', 'd1');
  await bea.learn(store, 'deadlines', 'd1');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply brief' }));
  await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { name: 'Reply brief' }));
  assert.deepEqual(await conflicts(store), []);
  await bea.learn(store, 'deadlines', 'd1');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply brief (filed)' }));
  assert.deepEqual(await conflicts(store), []);
  assert.equal(readRecordState(await store.get(KEYS.record('deadlines', 'd1'))).values.name, 'Reply brief (filed)');
});

test('the same field changed to different values needs a decision, and resolving is shared', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'] });
  const [bea, cal, dee] = ['bea', 'cal', 'dee'].map((name) => new Device(name));
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply', date: '2026-12-01', campaign_id: 'c1' }));
  for (const device of [bea, cal]) await device.learn(store, 'deadlines', 'd1');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { date: '2026-12-03' }));
  await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { date: '2026-12-05' }));
  let open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.equal(open[0].kind, 'field');
  assert.equal(open[0].path, 'date');
  assert.deepEqual(open[0].candidates.map((candidate) => candidate.value).sort(), ['2026-12-03', '2026-12-05']);
  assert.deepEqual(open[0].candidates.map((candidate) => candidate.by).sort(), [PEOPLE.bea, PEOPLE.cal].sort());

  // Each device keeps showing its own value until someone decides.
  assert.equal(readRecordState(await store.get(KEYS.record('deadlines', 'd1')), { preferAuthor: PEOPLE.bea }).values.date, '2026-12-03');
  assert.equal(readRecordState(await store.get(KEYS.record('deadlines', 'd1')), { preferAuthor: PEOPLE.cal }).values.date, '2026-12-05');

  // Bea edits again without deciding: the conflict stays, with her new value.
  await bea.learn(store, 'deadlines', 'd1');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { date: '2026-12-04' }));
  open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.deepEqual(open[0].candidates.map((candidate) => candidate.value).sort(), ['2026-12-04', '2026-12-05']);

  // Unrelated changes keep flowing while it is open.
  await apply(store, 'cal', cal.put('deadlines', 'd2', 'c1', { name: 'Hearing', campaign_id: 'c1' }));
  assert.ok(await store.get(KEYS.record('deadlines', 'd2')));

  // Dee chooses, having seen both: one value, conflict closed.
  const state = await store.get(KEYS.record('deadlines', 'd1'));
  const all = state.p.date.map((head) => head[0]);
  const choice = op('dee', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase: state.h.map((head) => head[0]), resolves: 'field:deadlines:d1:date', set: { date: { v: '2026-12-05', base: all } } });
  await apply(store, 'dee', choice);
  assert.deepEqual(await conflicts(store), []);
  assert.equal(readRecordState(await store.get(KEYS.record('deadlines', 'd1'))).values.date, '2026-12-05');
});

test('two people resolving the same conflict differently at once reopen it; the same way closes it', async () => {
  for (const [first, second, expected] of [['2026-12-03', '2026-12-05', 1], ['2026-12-05', '2026-12-05', 0]]) {
    const store = await workspace({ members: ['bea', 'cal', 'dee'] });
    const [bea, cal] = [new Device('bea'), new Device('cal')];
    await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { date: '2026-12-01', campaign_id: 'c1' }));
    await cal.learn(store, 'deadlines', 'd1');
    await bea.learn(store, 'deadlines', 'd1');
    await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { date: '2026-12-03' }));
    await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { date: '2026-12-05' }));
    const state = await store.get(KEYS.record('deadlines', 'd1'));
    const all = state.p.date.map((head) => head[0]);
    const rbase = state.h.map((head) => head[0]);
    await apply(store, 'bea', op('bea', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase, set: { date: { v: first, base: all } } }));
    await apply(store, 'dee', op('dee', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase, set: { date: { v: second, base: all } } }));
    assert.equal((await conflicts(store)).length, expected);
  }
});

test('deleting a record everyone had seen applies', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' }));
  await cal.learn(store, 'deadlines', 'd1');
  await apply(store, 'cal', cal.del('deadlines', 'd1', 'c1'));
  const read = readRecordState(await store.get(KEYS.record('deadlines', 'd1')));
  assert.equal(read.deleted, true);
  assert.deepEqual(await conflicts(store), []);
});

test('deleting a record someone edited unseen asks for a decision, in either order', async () => {
  for (const order of ['edit-first', 'delete-first']) {
    const store = await workspace({ members: ['bea', 'cal', 'dee'] });
    const [bea, cal, dee] = ['bea', 'cal', 'dee'].map((name) => new Device(name));
    await apply(store, 'bea', bea.put('participantFilings', 'p1', 'c1', { full_legal_name: 'Ann', campaign_id: 'c1' }));
    await cal.learn(store, 'participantFilings', 'p1');
    await bea.learn(store, 'participantFilings', 'p1');
    const edit = bea.put('participantFilings', 'p1', 'c1', { occupation: 'Nurse' });
    const removal = cal.del('participantFilings', 'p1', 'c1');
    if (order === 'edit-first') {
      await apply(store, 'bea', edit);
      await apply(store, 'cal', removal);
    } else {
      await apply(store, 'cal', removal);
      await apply(store, 'bea', edit);
    }
    const open = await conflicts(store);
    assert.equal(open.length, 1, order);
    assert.equal(open[0].kind, 'delete');
    assert.deepEqual(open[0].candidates.map((candidate) => candidate.choice), ['delete', 'keep']);
    let read = readRecordState(await store.get(KEYS.record('participantFilings', 'p1')));
    assert.equal(read.deleted, false, 'the edited record stays until decided');
    assert.equal(read.values.occupation, 'Nurse');

    // Keep: a write that has seen the pending deletion.
    await dee.learn(store, 'participantFilings', 'p1');
    await apply(store, 'dee', op('dee', 'rec.put', { coll: 'participantFilings', rid: 'p1', cid: 'c1', rbase: read.recordHeads, resolves: open[0].id, set: {} }));
    assert.deepEqual(await conflicts(store), []);
    read = readRecordState(await store.get(KEYS.record('participantFilings', 'p1')));
    assert.equal(read.deleted, false);
    assert.equal(read.values.occupation, 'Nurse');
  }
});

test('choosing deletion in a delete conflict removes the record', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'] });
  const [bea, cal] = [new Device('bea'), new Device('cal')];
  await apply(store, 'bea', bea.put('participantFilings', 'p1', 'c1', { full_legal_name: 'Ann', campaign_id: 'c1' }));
  await cal.learn(store, 'participantFilings', 'p1');
  await bea.learn(store, 'participantFilings', 'p1');
  await apply(store, 'bea', bea.put('participantFilings', 'p1', 'c1', { occupation: 'Nurse' }));
  await apply(store, 'cal', cal.del('participantFilings', 'p1', 'c1'));
  const read = readRecordState(await store.get(KEYS.record('participantFilings', 'p1')));
  await apply(store, 'dee', op('dee', 'rec.del', { coll: 'participantFilings', rid: 'p1', cid: 'c1', rbase: read.recordHeads, resolves: 'delete:participantFilings:p1' }));
  assert.deepEqual(await conflicts(store), []);
  assert.equal(readRecordState(await store.get(KEYS.record('participantFilings', 'p1'))).deleted, true);
});

test('items added to the same list by different people merge; removing an item someone edited asks', async () => {
  const store = await workspace();
  const [bea, cal] = [new Device('bea'), new Device('cal')];
  const filing = { id: 'f1', campaign_id: 'c1', title: 'Complaint', tasks: [{ id: 't1', label: 'Serve' }], history: [{ at: '2026-11-01T09:00:00Z', event: 'Created' }] };
  await apply(store, 'bea', bea.put('filings', 'f1', 'c1', flattenRecord('filings', filing).paths));
  await cal.learn(store, 'filings', 'f1');
  await bea.learn(store, 'filings', 'f1');
  const withBea = { ...filing, tasks: [...filing.tasks, { id: 't2', label: 'Pay fee' }], history: [...filing.history, { at: '2026-11-02T09:00:00Z', event: 'Task added' }] };
  const withCal = { ...filing, tasks: [...filing.tasks, { id: 't3', label: 'Draft summons' }], history: [...filing.history, { at: '2026-11-02T10:00:00Z', event: 'Task added' }] };
  const changed = (device, record) => {
    const { paths } = flattenRecord('filings', record, { previousOrders: { [elementPath('tasks', 'k', 't1')]: 0 } });
    const local = device.local('filings', 'f1').values;
    return Object.fromEntries(Object.entries(paths).filter(([path, value]) => JSON.stringify(local[path]) !== JSON.stringify(value)));
  };
  await apply(store, 'bea', bea.put('filings', 'f1', 'c1', changed(bea, withBea)));
  await apply(store, 'cal', cal.put('filings', 'f1', 'c1', changed(cal, withCal)));
  assert.deepEqual(await conflicts(store), []);
  const merged = unflattenRecord('filings', readRecordState(await store.get(KEYS.record('filings', 'f1'))).values);
  assert.deepEqual(merged.tasks.map((task) => task.id).sort(), ['t1', 't2', 't3']);
  assert.equal(merged.history.length, 3);

  // Bea removes t1 while Cal (not having seen that) renames it.
  await bea.learn(store, 'filings', 'f1');
  await cal.learn(store, 'filings', 'f1');
  const t1 = elementPath('tasks', 'k', 't1');
  await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { [t1]: undefined }));
  await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { [t1]: { id: 't1', label: 'Serve defendant', __o: 0 } }));
  const open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.ok(open[0].candidates.some((candidate) => candidate.removed));
});

test('"last changed" times never conflict', async () => {
  const store = await workspace();
  const [bea, cal] = [new Device('bea'), new Device('cal')];
  await apply(store, 'bea', bea.put('documents', 'doc1', 'c1', { title: 'Brief', lastDraftUpdatedAt: '2026-11-01T09:00:00Z', campaign_id: 'c1' }));
  await cal.learn(store, 'documents', 'doc1');
  await bea.learn(store, 'documents', 'doc1');
  await apply(store, 'bea', bea.put('documents', 'doc1', 'c1', { lastDraftUpdatedAt: '2026-11-01T09:05:00Z' }));
  await apply(store, 'cal', cal.put('documents', 'doc1', 'c1', { lastDraftUpdatedAt: '2026-11-01T09:04:00Z' }));
  assert.deepEqual(await conflicts(store), []);
  assert.equal(readRecordState(await store.get(KEYS.record('documents', 'doc1'))).values.lastDraftUpdatedAt, '2026-11-01T09:05:00Z');
});

test('permissions are enforced on the data, not just on screen', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'], roles: { bea: 'viewer', cal: 'editor', dee: 'editor' } });
  // Dee joined when attorneys had a role of their own, as views written
  // then still record it: she reads as an editor who is an attorney.
  const { attorney: _a, conflicts: _c, ...oldDee } = await store.get(KEYS.member(PEOPLE.dee));
  await store.put(KEYS.member(PEOPLE.dee), { ...oldDee, role: 'attorney' });
  const bea = new Device('bea');
  const cal = new Device('cal');
  const dee = new Device('dee');
  const viewerChange = await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'X', campaign_id: 'c1' }));
  assert.equal(viewerChange.status, 'held', 'a viewer’s change is held, not applied');
  assert.equal(await store.get(KEYS.record('deadlines', 'd1')), null);
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { title: 'Complaint', campaign_id: 'c1' }))).status, 'applied');
  await cal.learn(store, 'filings', 'f1');
  await dee.learn(store, 'filings', 'f1');
  const approval = { attorneyName: 'Dee', approvedAt: '2026-11-02T09:00:00Z', fingerprint: 'abc', kind: 'personal', approverId: PEOPLE.dee };
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: { ...approval, approverId: PEOPLE.cal } }))).status, 'held', 'an editor’s approval is held');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval }))).reason, 'cannot approve or sign for someone else');
  assert.equal((await apply(store, 'dee', dee.put('filings', 'f1', 'c1', { approval }))).status, 'applied');
  assert.equal((await store.get(KEYS.member(PEOPLE.dee))).role, 'attorney', 'the stored record is left as it was');
  const approvals = await store.list('approvals/');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].value.by, PEOPLE.dee);
  assert.equal(approvals[0].value.fingerprint, 'abc');
  assert.equal(approvals[0].value.kind, 'personal');
  await cal.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'cal', cal.del('filings', 'f1', 'c1'))).status, 'held', 'deleting an approved filing needs more than editing');
  assert.equal(readRecordState(await store.get(KEYS.record('filings', 'f1'))).deleted, false);

  assert.equal((await apply(store, 'cal', op('cal', 'member.role', { member: PEOPLE.bea, role: 'editor' }))).status, 'ignored', 'editors cannot change roles');
  assert.equal((await apply(store, 'owner', op('owner', 'member.role', { member: PEOPLE.owner, role: 'admin' }))).reason, 'last owner');
  assert.equal((await apply(store, 'eve', op('eve', 'rec.put', { coll: 'deadlines', rid: 'd9', cid: 'c1', rbase: [], set: {} }))).reason, 'not a member');
  // An operation claiming a member but written by someone else's writer.
  assert.equal((await apply(store, 'cal', op('dee', 'rec.put', { coll: 'deadlines', rid: 'd9', cid: 'c1', rbase: [], set: {} }))).reason, 'writer not linked to author');
  // Editors may admit people only with the default role.
  assert.equal((await apply(store, 'cal', op('cal', 'member.add', { member: PEOPLE.eve, writer: WRITERS.eve, role: 'admin' }))).status, 'ignored');
  assert.equal((await apply(store, 'cal', op('cal', 'member.add', { member: PEOPLE.eve, writer: WRITERS.eve }))).status, 'applied');
  const eve = await store.get(KEYS.member(PEOPLE.eve));
  assert.equal(eve.role, 'editor');
  assert.equal(eve.attorney, false);
  assert.equal(eve.conflicts, 'default');
});

test('editors share new submissions whose approval, submission and confirmation start empty', async () => {
  const store = await workspace({ members: ['cal', 'dee'], roles: { cal: 'editor', dee: 'editor' }, attorneys: ['dee'] });
  const cal = new Device('cal');
  const dee = new Device('dee');
  // A submission exactly as the app creates it, split into paths the way
  // the engine captures it: the legal fields are explicit nulls.
  const filing = createFiling({ campaign: { id: 'c1', title: 'Overtime' }, id: 'f1', now: new Date('2026-11-02T09:00:00Z') });
  assert.equal(filing.approval, null);
  assert.equal(filing.submission, null);
  assert.equal(filing.confirmation, null);
  const { paths } = flattenRecord('filings', filing);
  for (const field of ['approval', 'submission', 'confirmation']) assert.ok(field in paths, `${field} is sent`);

  const created = await apply(store, 'cal', cal.put('filings', 'f1', 'c1', paths));
  assert.equal(created.status, 'applied', 'an editor may create an unapproved submission');
  const read = readRecordState(await store.get(KEYS.record('filings', 'f1')));
  assert.equal(read.values.approval, null);
  assert.equal(read.values.title, filing.title);
  assert.equal((await store.list('approvals/')).length, 0, 'empty legal fields are not logged as approvals');
  const createdEntry = (await store.list('activity/')).map((entry) => entry.value).find((entry) => entry.kind === 'record.created' && entry.rid === 'f1');
  assert.equal(createdEntry.legal, undefined, 'creating it is not reported as an approval or filing');

  // Writing the same emptiness again, and ordinary edits, still go through.
  await cal.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: null, notes: 'Draft' }))).status, 'applied');
  await cal.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { submission: undefined }))).status, 'applied', 'removing an empty field records nothing');

  // Recording an approval or filing still needs more than editing: held.
  await cal.learn(store, 'filings', 'f1');
  const approval = { attorneyName: 'Dee', approvedAt: '2026-11-03T09:00:00Z', fingerprint: 'abc', kind: 'recorded' };
  assert.deepEqual((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval }))).needs, ['recordApproval']);
  const submission = { submittedAt: '2026-11-03T10:00:00Z', submittedBy: 'Cal', method: 'efiling', note: '' };
  assert.deepEqual((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { submission, status: 'submitted' }))).needs, ['recordFiling']);

  // So does clearing one, whether the editor had seen it or not.
  const stale = new Device('cal');
  await stale.learn(store, 'filings', 'f1');
  await dee.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'dee', dee.put('filings', 'f1', 'c1', { approval }))).status, 'applied', 'an attorney who edits may record an approval');
  assert.equal((await store.list('approvals/')).length, 1);
  await cal.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: null }))).status, 'held', 'an editor cannot clear an approval');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: undefined }))).status, 'held');
  assert.equal((await apply(store, 'cal', stale.put('filings', 'f1', 'c1', { approval: null }))).status, 'held',
    'an empty value written beside an approval the editor had not seen would put it in doubt');
  assert.deepEqual(readRecordState(await store.get(KEYS.record('filings', 'f1'))).values.approval, approval);
  assert.equal((await apply(store, 'cal', cal.del('filings', 'f1', 'c1'))).status, 'held');

  // An attorney may clear it; the clearing is logged.
  await dee.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'dee', dee.put('filings', 'f1', 'c1', { approval: null }))).status, 'applied');
  const approvals = (await store.list('approvals/')).map((entry) => entry.value);
  assert.equal(approvals.length, 2);
  assert.equal(approvals[1].cleared, true);

  // An editor may delete a submission that holds no approval or filing.
  const second = createFiling({ campaign: { id: 'c1', title: 'Overtime' }, id: 'f2' });
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f2', 'c1', flattenRecord('filings', second).paths))).status, 'applied');
  await cal.learn(store, 'filings', 'f2');
  assert.equal((await apply(store, 'cal', cal.del('filings', 'f2', 'c1'))).status, 'applied');
  assert.equal(readRecordState(await store.get(KEYS.record('filings', 'f2'))).deleted, true);
});

test('removed members are shut out and the workspace asks for new keys', async () => {
  const store = await workspace();
  const cal = new Device('cal');
  await apply(store, 'owner', op('owner', 'member.revoke', { member: PEOPLE.cal }));
  assert.equal((await store.get(KEYS.member(PEOPLE.cal))).revoked, true);
  assert.equal((await store.get(KEYS.workspace)).needsRekey, true);
  assert.equal((await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { name: 'X', campaign_id: 'c1' }))).reason, 'not a member');
  assert.equal((await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.cal, writer: WRITERS.cal }))).reason, 'member was removed');
  await apply(store, 'owner', op('owner', 'ws.rekey', { epoch: { id: 'e2', keys: { [PEOPLE.owner]: 'sealed-o', [PEOPLE.bea]: 'sealed-b', [PEOPLE.cal]: 'sealed-c' } } }));
  const config = await store.get(KEYS.workspace);
  assert.equal(config.epoch, 'e2');
  assert.equal(config.needsRekey, false);
  assert.equal(await store.get(KEYS.epochKey('e2', PEOPLE.cal)), null, 'no key is kept for a removed member');
});

test('only included campaigns are shared; removing one stops later changes but keeps its data', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  assert.equal((await apply(store, 'bea', bea.put('deadlines', 'x1', 'c2', { name: 'Private', campaign_id: 'c2' }))).reason, 'campaign not shared');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' }));
  assert.equal((await apply(store, 'bea', op('bea', 'campaign.exclude', { campaign: 'c1' }))).status, 'ignored', 'editors cannot remove campaigns');
  await apply(store, 'owner', op('owner', 'campaign.exclude', { campaign: 'c1' }));
  assert.equal((await store.get(KEYS.campaign('c1'))).included, false);
  assert.ok(await store.get(KEYS.record('deadlines', 'd1')), 'records stay');
  await bea.learn(store, 'deadlines', 'd1');
  assert.equal((await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply (late)' }))).reason, 'campaign not shared');
});

test('a repeated operation is applied once', async () => {
  const store = await workspace();
  const bea = new Device('bea');
  const operation = bea.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' });
  assert.equal((await apply(store, 'bea', operation)).status, 'applied');
  assert.equal((await apply(store, 'bea', operation)).reason, 'duplicate');
});

test('the same operations in the same order give the same view', async () => {
  const build = async () => {
    clock = Date.parse('2026-11-05T09:00:00Z');
    const store = createMemoryStore();
    return store;
  };
  const operations = [];
  const record = (name, operation) => operations.push([name, operation]);
  clock = Date.parse('2026-11-05T09:00:00Z');
  record('owner', op('owner', 'ws.genesis', { name: 'W', displayName: 'O' }));
  record('owner', op('owner', 'member.add', { member: PEOPLE.bea, writer: WRITERS.bea }));
  record('owner', op('owner', 'campaign.include', { campaign: 'c1', title: 'C' }));
  const bea = new Device('bea');
  record('bea', bea.put('deadlines', 'd1', 'c1', { name: 'A', campaign_id: 'c1' }));
  record('owner', op('owner', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase: [], set: { name: { v: 'B', base: [] } } }));
  const views = [];
  for (let run = 0; run < 2; run += 1) {
    const store = await build();
    for (const [name, operation] of operations) await apply(store, name, operation);
    views.push(JSON.stringify(store.snapshot()));
  }
  assert.equal(views[0], views[1]);
});

test('concurrent document edits to different places merge; rewriting the same words conflicts', async () => {
  const store = await workspace();
  const base = new Y.Doc();
  base.clientID = 1;
  base.getText('t').insert(0, 'The reply is due in seven days.');
  const genesis = Y.encodeStateAsUpdate(base);
  await apply(store, 'owner', op('owner', 'doc.update', { doc: 'doc1', cid: 'c1', genesis: true, u: bytesToBase64(genesis), sv: {}, sum: {} }));

  const fork = (clientID) => {
    const doc = new Y.Doc();
    doc.clientID = clientID;
    Y.applyUpdate(doc, genesis);
    return doc;
  };
  const change = (doc, edit, summary) => {
    const before = Y.encodeStateVector(doc);
    edit(doc.getText('t'));
    return { u: bytesToBase64(Y.encodeStateAsUpdate(doc, before)), sv: stateVectorObject(before), sum: summary };
  };
  const bea = fork(2);
  const cal = fork(3);
  // Different places: no conflict.
  const a = change(bea, (text) => text.insert(0, 'Note: '), { edited: ['p1'], touched: ['p1'] });
  const b = change(cal, (text) => text.insert(text.length, ' Serve by hand.'), { edited: ['p1'], touched: ['p1'] });
  await apply(store, 'bea', op('bea', 'doc.update', { doc: 'doc1', cid: 'c1', ...a }));
  await apply(store, 'cal', op('cal', 'doc.update', { doc: 'doc1', cid: 'c1', ...b }));
  assert.deepEqual(await conflicts(store), []);

  // Both rewrite "seven": conflict on that block.
  const sevenAt = (doc) => doc.getText('t').toString().indexOf('seven');
  const c = change(bea, (text) => { const at = sevenAt(bea); text.delete(at, 5); text.insert(at, 'ten'); }, { edited: ['p1'], touched: ['p1'], snapshots: { p1: 'ten' } });
  const d = change(cal, (text) => { const at = sevenAt(cal); text.delete(at, 5); text.insert(at, 'fourteen'); }, { edited: ['p1'], touched: ['p1'], snapshots: { p1: 'fourteen' } });
  await apply(store, 'bea', op('bea', 'doc.update', { doc: 'doc1', cid: 'c1', ...c }));
  await apply(store, 'cal', op('cal', 'doc.update', { doc: 'doc1', cid: 'c1', ...d }));
  const open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.equal(open[0].kind, 'doc');
  assert.equal(open[0].block, 'p1');
  assert.deepEqual(open[0].candidates.map((candidate) => candidate.snapshot).sort(), ['fourteen', 'ten']);

  // A second copy of the document offered as the shared one is not merged in.
  const other = new Y.Doc();
  other.getText('t').insert(0, 'Someone else’s copy');
  await apply(store, 'cal', op('cal', 'doc.update', { doc: 'doc1', cid: 'c1', genesis: true, u: bytesToBase64(Y.encodeStateAsUpdate(other)), sv: {}, sum: {} }));
  const { update: state } = await readDocumentState(store, 'doc1');
  const check = new Y.Doc();
  Y.applyUpdate(check, state);
  assert.ok(!check.getText('t').toString().includes('Someone else'));
});

/* Roles, attorney status and conflict permissions ------------------------------- */

const conflictsOf = async (store, kind) => (await conflicts(store)).filter((entry) => !kind || entry.kind === kind);

async function filingFor(store, author, device, id = 'f1') {
  const filing = createFiling({ campaign: { id: 'c1', title: 'Overtime' }, id, now: new Date('2026-11-02T09:00:00Z') });
  const result = await apply(store, author, device.put('filings', id, 'c1', flattenRecord('filings', filing).paths));
  assert.equal(result.status, 'applied');
  return filing;
}

test('editors prepare submissions; approval, signing and recording filing need more', async () => {
  const store = await workspace({ members: ['bea', 'cal'], roles: { bea: 'editor', cal: 'admin' } });
  const bea = new Device('bea');
  await filingFor(store, 'bea', bea);
  await bea.learn(store, 'filings', 'f1');
  // Ordinary preparation: documents, checks, fee, tasks, notes, history.
  const prep = await apply(store, 'bea', bea.put('filings', 'f1', 'c1', {
    notes: 'Draft complaint attached',
    [elementPath('confirmations', 'm', 'local-rules')]: { at: '2026-11-03T09:00:00Z', by: 'Bea', note: '' },
    [elementPath('confirmations', 'm', 'privacy-review')]: { at: '2026-11-03T09:05:00Z', by: 'Bea', note: '' },
    [elementPath('tasks', 'k', 't1')]: { id: 't1', label: 'Serve defendants', done: false, __o: 0 },
    [elementPath('history', 'l', 'h1')]: { at: '2026-11-03T09:06:00Z', event: 'Confirmed', detail: 'Local rules' },
    fee: { amount: 405, method: 'card', arrangedAt: '2026-11-03T09:10:00Z', note: '' },
    status: 'preparing',
  }));
  assert.equal(prep.status, 'applied', 'editors complete ordinary submission preparation');
  await bea.learn(store, 'filings', 'f1');
  const sign = { at: '2026-11-03T10:00:00Z', by: 'Bea', note: '', kind: 'recorded' };
  assert.deepEqual((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { [elementPath('confirmations', 'm', 'signatures')]: sign }))).needs, ['recordApproval'],
    'recording signatures needs more than editing');
  assert.deepEqual((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { status: 'submitted' }))).needs, ['recordFiling'],
    'marking it filed needs the authority to record filing');
  assert.deepEqual((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { status: 'rejected' }))).needs, ['recordFiling']);
});

test('administrators record approval and filing whether or not they are attorneys, but never approve as someone', async () => {
  const store = await workspace({ members: ['cal'], roles: { cal: 'admin' } });
  const cal = new Device('cal');
  await filingFor(store, 'cal', cal);
  await cal.learn(store, 'filings', 'f1');
  const recorded = { attorneyName: 'Dana Diaz', barNumber: '123', approvedAt: '2026-11-03T09:00:00Z', fingerprint: 'p1', kind: 'recorded', recordedById: PEOPLE.cal };
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: recorded }))).status, 'applied', 'an administrator records an attorney’s approval');
  await cal.learn(store, 'filings', 'f1');
  const submission = { submittedAt: '2026-11-03T10:00:00Z', submittedBy: 'Cal', method: 'efiling', note: '' };
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { submission, status: 'submitted' }))).status, 'applied', 'and records filing');
  await cal.learn(store, 'filings', 'f1');
  const personal = { ...recorded, kind: 'personal', approverId: PEOPLE.cal, approvedAt: '2026-11-04T09:00:00Z' };
  assert.deepEqual((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: personal }))).needs, ['attorneyApprove'],
    'an administrator who is not an attorney cannot give attorney approval');
  const asSomeone = { ...personal, approverId: PEOPLE.dee };
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: asSomeone }))).reason, 'cannot approve or sign for someone else');
  // Made an attorney, the same administrator approves personally; the role stays.
  assert.equal((await apply(store, 'owner', op('owner', 'member.update', { member: PEOPLE.cal, attorney: true }))).status, 'applied');
  const member = await store.get(KEYS.member(PEOPLE.cal));
  assert.equal(member.role, 'admin');
  assert.equal(member.attorney, true);
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: personal }))).status, 'applied');
});

test('attorney status works independently of the role, and needs editing access', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'], roles: { bea: 'editor', cal: 'viewer', dee: 'editor' }, attorneys: ['bea', 'cal'] });
  const bea = new Device('bea');
  const cal = new Device('cal');
  const dee = new Device('dee');
  await filingFor(store, 'dee', dee);
  for (const device of [bea, cal, dee]) await device.learn(store, 'filings', 'f1');
  const signature = (who) => ({ at: '2026-11-03T10:00:00Z', by: who, note: '', kind: 'personal', signerId: PEOPLE[who] });
  const approval = (who) => ({ attorneyName: who, approvedAt: '2026-11-03T09:00:00Z', fingerprint: 'p1', kind: 'personal', approverId: PEOPLE[who] });
  assert.equal((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { approval: approval('bea') }))).status, 'applied', 'an attorney editor approves');
  await bea.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { [elementPath('confirmations', 'm', 'signatures')]: signature('bea') }))).status, 'applied', 'and signs');
  await bea.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { status: 'submitted', submission: { submittedAt: '2026-11-03T11:00:00Z', submittedBy: 'Bea', method: 'efiling', note: '' } }))).status, 'applied', 'and records filing');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { notes: 'x' }))).status, 'held', 'an attorney who is a viewer still cannot edit');
  assert.deepEqual((await apply(store, 'dee', dee.put('filings', 'f1', 'c1', { [elementPath('confirmations', 'm', 'signatures')]: signature('dee') }))).needs, ['attorneySign']);
  // Changing attorney status or conflict permissions leaves the role as it is.
  await apply(store, 'owner', op('owner', 'member.update', { member: PEOPLE.bea, attorney: false }));
  await apply(store, 'owner', op('owner', 'member.update', { member: PEOPLE.bea, conflicts: 'full' }));
  const after = await store.get(KEYS.member(PEOPLE.bea));
  assert.deepEqual([after.role, after.attorney, after.conflicts], ['editor', false, 'full']);
  assert.equal((await apply(store, 'dee', op('dee', 'member.update', { member: PEOPLE.dee, attorney: true }))).status, 'ignored', 'editors cannot change their own settings');
  assert.equal((await apply(store, 'owner', op('owner', 'member.update', { member: PEOPLE.bea, conflicts: 'sometimes' }))).reason, 'invalid conflict setting');
});

test('only owners make owners, and administrators cannot change owners', async () => {
  const store = await workspace({ members: ['bea', 'cal'], roles: { bea: 'admin', cal: 'editor' } });
  assert.equal((await apply(store, 'bea', op('bea', 'member.update', { member: PEOPLE.cal, role: 'owner' }))).status, 'ignored');
  assert.equal((await apply(store, 'bea', op('bea', 'member.update', { member: PEOPLE.owner, attorney: true }))).status, 'ignored');
  assert.equal((await apply(store, 'bea', op('bea', 'member.update', { member: PEOPLE.cal, role: 'admin', attorney: true }))).status, 'applied');
  const cal = await store.get(KEYS.member(PEOPLE.cal));
  assert.deepEqual([cal.role, cal.attorney], ['admin', true]);
});

async function approvalClash(store) {
  // Two attorneys approve the same package at the same time, differently.
  const bea = new Device('bea');
  const dee = new Device('dee');
  await filingFor(store, 'owner', new Device('owner'));
  await bea.learn(store, 'filings', 'f1');
  await dee.learn(store, 'filings', 'f1');
  const approval = (who, fingerprint) => ({ attorneyName: who, approvedAt: '2026-11-03T09:00:00Z', fingerprint, kind: 'personal', approverId: PEOPLE[who] });
  await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { approval: approval('bea', 'p1') }));
  await apply(store, 'dee', dee.put('filings', 'f1', 'c1', { approval: approval('dee', 'p2') }));
  const [conflict] = await conflictsOf(store, 'field');
  assert.equal(conflict.path, 'approval');
  return conflict;
}

function choose(name, conflict, candidate, extra = {}) {
  return op(name, 'rec.put', {
    coll: conflict.coll, rid: conflict.rid, cid: conflict.cid, rbase: [], resolves: conflict.id,
    set: { [conflict.path]: { v: candidate.value, base: conflict.candidates.flatMap((entry) => entry.ops) } }, ...extra,
  });
}

test('conflict permissions decide who may decide which conflicts', async () => {
  const store = await workspace({
    members: ['bea', 'cal', 'dee', 'eve'],
    roles: { bea: 'editor', cal: 'editor', dee: 'editor', eve: 'editor' },
    attorneys: ['bea', 'dee'],
    conflicts: { cal: 'full', eve: 'none' },
  });
  const conflict = await approvalClash(store);
  // Eve: no conflict permissions at all.
  assert.equal((await apply(store, 'eve', choose('eve', conflict, conflict.candidates[0]))).reason, 'not allowed to decide conflicts');
  // An editor with default permissions who could not approve cannot choose between approvals.
  await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.eve, writer: WRITERS.eve }));
  await apply(store, 'owner', op('owner', 'member.update', { member: PEOPLE.eve, conflicts: 'default' }));
  assert.equal((await apply(store, 'eve', choose('eve', conflict, conflict.candidates[0]))).reason, 'not allowed to decide this conflict');
  // Full: Cal chooses Dee's approval without being an attorney; it stays Dee's.
  const full = conflict.candidates.find((candidate) => candidate.value.approverId === PEOPLE.dee);
  const invented = { ...full, value: { ...full.value, fingerprint: 'p3' } };
  assert.equal((await apply(store, 'cal', choose('cal', conflict, invented))).reason, 'cannot approve or sign for someone else',
    'full conflict permissions only choose between versions; they never write a new approval');
  assert.equal((await apply(store, 'cal', choose('cal', conflict, full))).status, 'applied');
  assert.deepEqual(await conflictsOf(store, 'field'), []);
  const value = readRecordState(await store.get(KEYS.record('filings', 'f1'))).values.approval;
  assert.equal(value.approverId, PEOPLE.dee);
  // Cal still cannot approve or edit beyond what an editor can.
  const cal = new Device('cal');
  await cal.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'cal', cal.put('filings', 'f1', 'c1', { approval: null }))).status, 'held');
});

test('ordinary conflicts are decided with default permissions; a viewer with full permissions only chooses', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'], roles: { bea: 'editor', cal: 'editor', dee: 'viewer' }, conflicts: { dee: 'full' } });
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' }));
  await bea.learn(store, 'deadlines', 'd1');
  await cal.learn(store, 'deadlines', 'd1');
  await apply(store, 'bea', bea.put('deadlines', 'd1', 'c1', { name: 'Reply brief' }));
  await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { name: 'Reply memo' }));
  const [conflict] = await conflictsOf(store, 'field');
  assert.equal((await apply(store, 'dee', choose('dee', conflict, { value: 'Something else' }))).reason, 'not allowed to decide this conflict');
  assert.equal((await apply(store, 'dee', choose('dee', conflict, conflict.candidates[1]))).status, 'applied');
  assert.deepEqual(await conflictsOf(store, 'field'), []);
});

/* Held changes and decisions ----------------------------------------------------- */

test('restricted changes made offline are held together, and permitted ones apply', async () => {
  const store = await workspace({ members: ['bea', 'cal'], roles: { bea: 'editor', cal: 'admin' } });
  const bea = new Device('bea');
  await filingFor(store, 'bea', bea);
  await bea.learn(store, 'filings', 'f1');
  // Offline: Bea records the filing, then keeps working on the same submission.
  const submission = { submittedAt: '2026-11-03T10:00:00Z', submittedBy: 'Bea', method: 'efiling', note: '' };
  const filed = bea.put('filings', 'f1', 'c1', { status: 'submitted', submission, updatedAt: '2026-11-03T10:00:00Z' });
  const later = bea.put('filings', 'f1', 'c1', { notes: 'Filed as one entry', status: 'confirmed', updatedAt: '2026-11-03T10:05:00Z' });
  const tidy = bea.put('filings', 'f1', 'c1', { title: 'Complaint (filed)', updatedAt: '2026-11-03T10:06:00Z' });
  assert.equal((await apply(store, 'bea', filed)).status, 'held');
  assert.equal((await apply(store, 'bea', later)).status, 'held', 'a later restricted change is held with it');
  assert.equal((await apply(store, 'bea', tidy)).status, 'applied', 'a permitted change goes through on its own');
  const [conflict] = await conflictsOf(store, 'permission');
  assert.equal(conflict.member, PEOPLE.bea);
  assert.equal(conflict.count, 2);
  assert.deepEqual(conflict.needs, ['recordFiling']);
  assert.deepEqual(conflict.ops, [filed.id, later.id]);
  assert.equal(conflict.items.length, 2);
  assert.ok(conflict.actions.includes('record filing with the court'));
  let read = readRecordState(await store.get(KEYS.record('filings', 'f1')));
  assert.equal(read.values.status, 'preparing');
  assert.equal(read.values.title, 'Complaint (filed)');
  assert.deepEqual(read.conflicted, [], 'a permitted change after a held one does not clash with what the held one replaced');
  assert.equal(await store.get(KEYS.heldRecord(PEOPLE.bea, 'filings', 'f1')), 2);

  // Allowed once by an administrator: applied in order, as Bea's.
  const decide = op('cal', 'perm.decide', { conflict: conflict.id, decision: 'once', ops: conflict.ops });
  assert.equal((await apply(store, 'cal', decide)).status, 'applied');
  read = readRecordState(await store.get(KEYS.record('filings', 'f1')));
  assert.equal(read.values.status, 'confirmed', 'the later held change replaces the earlier one, as Bea intended');
  assert.deepEqual(read.values.submission, submission);
  assert.equal(read.values.notes, 'Filed as one entry');
  assert.equal(read.values.title, 'Complaint (filed)');
  assert.deepEqual(read.conflicted, []);
  assert.equal(read.updatedBy, PEOPLE.bea);
  assert.deepEqual(await conflictsOf(store, 'permission'), []);
  assert.equal(await store.get(KEYS.heldRecord(PEOPLE.bea, 'filings', 'f1')), null);
  const activity = (await store.list('activity/')).map((entry) => entry.value);
  assert.ok(activity.some((entry) => entry.kind === 'permission.allowed' && entry.by === PEOPLE.cal && entry.applied === 2));

  // Once means once: Bea's next restricted change is held again.
  await bea.learn(store, 'filings', 'f1');
  assert.equal((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { status: 'rejected' }))).status, 'held');
  assert.equal((await store.get(KEYS.member(PEOPLE.bea))).role, 'editor', 'allowing once never changes permissions');
});

test('granting permissions applies the held changes; denying drops them; only reviewed changes are decided', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'], roles: { bea: 'editor', cal: 'admin', dee: 'viewer' } });
  const bea = new Device('bea');
  const dee = new Device('dee');
  await filingFor(store, 'cal', new Device('cal'));
  await bea.learn(store, 'filings', 'f1');
  const approval = { attorneyName: 'Bea', approvedAt: '2026-11-03T09:00:00Z', fingerprint: 'p1', kind: 'personal', approverId: PEOPLE.bea };
  const approve = bea.put('filings', 'f1', 'c1', { approval });
  assert.deepEqual((await apply(store, 'bea', approve)).needs, ['attorneyApprove']);
  let [conflict] = await conflictsOf(store, 'permission');
  // Someone who manages members but chooses settings that are not enough: it stays held.
  assert.equal((await apply(store, 'cal', op('cal', 'perm.decide', { conflict: conflict.id, decision: 'grant', ops: conflict.ops, grant: { conflicts: 'full' } }))).status, 'applied');
  [conflict] = await conflictsOf(store, 'permission');
  assert.equal(conflict.count, 1);
  // Bea cannot authorise her own change; an editor cannot grant.
  assert.equal((await apply(store, 'bea', op('bea', 'perm.decide', { conflict: conflict.id, decision: 'once', ops: conflict.ops }))).reason, 'cannot authorise own changes');
  assert.equal((await apply(store, 'owner', op('owner', 'perm.decide', { conflict: conflict.id, decision: 'grant', ops: conflict.ops, grant: { attorney: true } }))).status, 'applied');
  const member = await store.get(KEYS.member(PEOPLE.bea));
  assert.deepEqual([member.role, member.attorney, member.conflicts], ['editor', true, 'full']);
  assert.deepEqual(readRecordState(await store.get(KEYS.record('filings', 'f1'))).values.approval, approval);

  // Dee (viewer) edits offline twice; the decision reviewed only the first.
  await dee.learn(store, 'filings', 'f1');
  const first = dee.put('filings', 'f1', 'c1', { notes: 'One' });
  const second = dee.put('filings', 'f1', 'c1', { title: 'Two' });
  await apply(store, 'dee', first);
  [conflict] = await conflictsOf(store, 'permission');
  const reviewed = conflict.ops;
  await apply(store, 'dee', second);
  assert.equal((await apply(store, 'cal', op('cal', 'perm.decide', { conflict: conflict.id, decision: 'deny', ops: reviewed }))).status, 'applied');
  [conflict] = await conflictsOf(store, 'permission');
  assert.deepEqual(conflict.ops, [second.id], 'a change that arrived after the review is still waiting');
  assert.equal(readRecordState(await store.get(KEYS.record('filings', 'f1'))).values.notes, '');
  // Dee withdraws her own remaining change.
  assert.equal((await apply(store, 'dee', op('dee', 'perm.decide', { conflict: conflict.id, decision: 'deny', ops: conflict.ops }))).status, 'applied');
  assert.deepEqual(await conflictsOf(store, 'permission'), []);
  const kinds = (await store.list('activity/')).map((entry) => entry.value.kind);
  assert.ok(kinds.includes('permission.denied') && kinds.includes('permission.withdrawn') && kinds.includes('permission.granted'));
});

test('deciding held changes follows conflict permissions', async () => {
  const store = await workspace({
    members: ['bea', 'cal', 'dee', 'eve'],
    roles: { bea: 'editor', cal: 'editor', dee: 'editor', eve: 'admin' },
    attorneys: ['dee'],
    conflicts: { cal: 'full', eve: 'none' },
  });
  const bea = new Device('bea');
  await filingFor(store, 'bea', bea);
  await bea.learn(store, 'filings', 'f1');
  await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { approval: { attorneyName: 'Dana', approvedAt: '2026-11-03T09:00:00Z', kind: 'recorded' } }));
  const [conflict] = await conflictsOf(store, 'permission');
  const once = (name) => apply(store, name, op(name, 'perm.decide', { conflict: conflict.id, decision: 'once', ops: conflict.ops }));
  assert.equal((await once('eve')).reason, 'not allowed to decide', 'an administrator with no conflict permissions cannot');
  assert.equal((await apply(store, 'eve', op('eve', 'perm.decide', { conflict: conflict.id, decision: 'grant', ops: conflict.ops, grant: { role: 'admin' } }))).status, 'applied',
    'but may still grant permissions, which is managing members');
  assert.deepEqual(await conflictsOf(store, 'permission'), []);

  // The same situation decided by others.
  const store2 = await workspace({ members: ['bea', 'cal', 'dee', 'eve'], roles: { bea: 'editor', cal: 'editor', dee: 'editor', eve: 'editor' }, attorneys: ['dee'], conflicts: { cal: 'full' } });
  const bea2 = new Device('bea');
  await filingFor(store2, 'bea', bea2);
  await bea2.learn(store2, 'filings', 'f1');
  await apply(store2, 'bea', bea2.put('filings', 'f1', 'c1', { approval: { attorneyName: 'Dana', approvedAt: '2026-11-03T09:00:00Z', kind: 'recorded' } }));
  const [held] = await conflictsOf(store2, 'permission');
  const decide = (name, decision) => apply(store2, name, op(name, 'perm.decide', { conflict: held.id, decision, ops: held.ops }));
  assert.equal((await decide('eve', 'once')).reason, 'not allowed to decide', 'an editor who cannot record approvals cannot allow one');
  assert.equal((await decide('eve', 'deny')).reason, 'not allowed to decide');
  assert.equal((await decide('cal', 'grant')).reason, 'not allowed', 'full conflict permissions do not let anyone change permissions');
  assert.equal((await decide('dee', 'once')).status, 'applied', 'an attorney who edits could record it, so may allow it');
  assert.equal(readRecordState(await store2.get(KEYS.record('filings', 'f1'))).values.approval.attorneyName, 'Dana');
});

test('a held change that is denied leaves later changes of its author standing', async () => {
  const store = await workspace({ members: ['bea', 'cal'], roles: { bea: 'editor', cal: 'admin' } });
  const bea = new Device('bea');
  await filingFor(store, 'bea', bea);
  await bea.learn(store, 'filings', 'f1');
  const held = bea.put('filings', 'f1', 'c1', { status: 'submitted', notes: 'Filed' });
  await apply(store, 'bea', held);
  const [conflict] = await conflictsOf(store, 'permission');
  await apply(store, 'cal', op('cal', 'perm.decide', { conflict: conflict.id, decision: 'deny', ops: conflict.ops }));
  // Bea's device had not heard yet and edits the notes again, on top of her held change.
  assert.equal((await apply(store, 'bea', bea.put('filings', 'f1', 'c1', { notes: 'Filed, awaiting receipt' }))).status, 'applied');
  const read = readRecordState(await store.get(KEYS.record('filings', 'f1')));
  assert.equal(read.values.notes, 'Filed, awaiting receipt');
  assert.equal(read.values.status, 'preparing');
  assert.deepEqual(read.conflicted, []);
});

test('held deletions, documents and files wait for a decision too', async () => {
  const store = await workspace({ members: ['bea', 'cal'], roles: { bea: 'viewer', cal: 'editor' } });
  const bea = new Device('bea');
  const cal = new Device('cal');
  await apply(store, 'cal', cal.put('deadlines', 'd1', 'c1', { name: 'Reply', campaign_id: 'c1' }));
  await bea.learn(store, 'deadlines', 'd1');
  assert.equal((await apply(store, 'bea', bea.del('deadlines', 'd1', 'c1'))).status, 'held');
  assert.equal((await apply(store, 'bea', op('bea', 'file.add', { file: 'assets-a1', cid: 'c1', drive: hex('9'), path: '/files/a', size: 1, hash: 'h' }))).status, 'held');
  const ydoc = new Y.Doc();
  ydoc.getText('t').insert(0, 'Hello');
  assert.equal((await apply(store, 'bea', op('bea', 'doc.update', { doc: 'doc1', cid: 'c1', genesis: true, u: bytesToBase64(Y.encodeStateAsUpdate(ydoc)), sv: {}, sum: {} }))).status, 'held');
  const [conflict] = await conflictsOf(store, 'permission');
  assert.equal(conflict.count, 3);
  assert.deepEqual(conflict.items.map((item) => item.label), ['deletion', 'file', 'document edit']);
  assert.equal((await apply(store, 'cal', op('cal', 'perm.decide', { conflict: conflict.id, decision: 'once', ops: conflict.ops }))).status, 'applied');
  assert.equal(readRecordState(await store.get(KEYS.record('deadlines', 'd1'))).deleted, true);
  assert.ok(await store.get(KEYS.file('assets-a1')));
  assert.ok(await readDocumentState(store, 'doc1'));
  assert.equal((await store.get(KEYS.member(PEOPLE.bea))).role, 'viewer');
});

/* Permission requests ------------------------------------------------------------- */

test('members request permissions; those who manage members grant or deny them', async () => {
  const store = await workspace({ members: ['bea', 'cal', 'dee'], roles: { bea: 'editor', cal: 'editor', dee: 'admin' } });
  const ask = op('bea', 'perm.request', { need: { attorney: true }, needs: ['attorneyApprove'], action: 'give attorney approval', cid: 'c1', coll: 'filings', rid: 'f1', note: 'I am admitted in this court' });
  assert.equal((await apply(store, 'bea', ask)).status, 'applied');
  let request = await store.get(KEYS.request(ask.id));
  assert.equal(request.status, 'open');
  assert.equal(request.action, 'give attorney approval');
  assert.equal((await apply(store, 'cal', op('cal', 'perm.answer', { request: ask.id, decision: 'grant' }))).reason, 'not allowed');
  assert.equal((await apply(store, 'bea', op('bea', 'perm.answer', { request: ask.id, decision: 'grant' }))).reason, 'cannot answer own request');
  assert.equal((await apply(store, 'dee', op('dee', 'perm.answer', { request: ask.id, decision: 'grant' }))).status, 'applied');
  request = await store.get(KEYS.request(ask.id));
  assert.equal(request.status, 'granted');
  assert.equal(request.decidedBy, PEOPLE.dee);
  const bea = await store.get(KEYS.member(PEOPLE.bea));
  assert.deepEqual([bea.role, bea.attorney], ['editor', true], 'granting attorney status does not change the role');
  assert.equal((await apply(store, 'bea', op('bea', 'perm.request', { need: { attorney: true } }))).reason, 'already allowed');

  // A newer request replaces an open one; denying and withdrawing close them.
  const first = op('cal', 'perm.request', { need: { role: 'admin' }, action: 'record filing with the court' });
  const second = op('cal', 'perm.request', { need: { attorney: true }, action: 'sign as the filing attorney' });
  await apply(store, 'cal', first);
  await apply(store, 'cal', second);
  assert.equal((await store.get(KEYS.request(first.id))).status, 'replaced');
  assert.equal((await apply(store, 'dee', op('dee', 'perm.answer', { request: second.id, decision: 'deny', note: 'Not admitted here' }))).status, 'applied');
  assert.equal((await store.get(KEYS.request(second.id))).answer, 'Not admitted here');
  assert.equal((await store.get(KEYS.member(PEOPLE.cal))).attorney, false);
  const third = op('cal', 'perm.request', { need: { conflicts: 'full' } });
  await apply(store, 'cal', third);
  assert.equal((await apply(store, 'cal', op('cal', 'perm.answer', { request: third.id, decision: 'withdraw' }))).status, 'applied');
  assert.equal((await store.get(KEYS.request(third.id))).status, 'withdrawn');
});

test('held changes and decisions are deterministic', async () => {
  const run = async () => {
    clock = Date.parse('2026-11-05T09:00:00Z');
    const ids = { n: 0 };
    const fixed = (name, t, body) => ({ id: String(++ids.n).padStart(32, '0'), by: PEOPLE[name], ts: ts(), t, ...body });
    const store = createMemoryStore();
    await apply(store, 'owner', fixed('owner', 'ws.genesis', { name: 'W', displayName: 'O' }));
    await apply(store, 'owner', fixed('owner', 'member.add', { member: PEOPLE.bea, writer: WRITERS.bea, role: 'viewer' }));
    await apply(store, 'owner', fixed('owner', 'campaign.include', { campaign: 'c1', title: 'C' }));
    await apply(store, 'bea', fixed('bea', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase: [], set: { name: { v: 'A', base: [] }, campaign_id: { v: 'c1', base: [] } } }));
    await apply(store, 'bea', fixed('bea', 'rec.put', { coll: 'deadlines', rid: 'd1', cid: 'c1', rbase: ['00000000000000000000000000000004'], set: { name: { v: 'B', base: ['00000000000000000000000000000004'] } } }));
    const conflict = await store.get(KEYS.conflict(`perm:${PEOPLE.bea}`));
    await apply(store, 'owner', fixed('owner', 'perm.decide', { conflict: conflict.id, decision: 'once', ops: conflict.ops }));
    return store.snapshot();
  };
  const first = await run();
  assert.deepEqual(await run(), first);
  assert.equal(readRecordState(first['rec/deadlines/d1']).values.name, 'B');
});

/* Joining: admission on approval, and the security settings ------------------------------------- */

test('admission on approval: nobody new is added without a request an owner or administrator admits', async () => {
  const store = createMemoryStore();
  await apply(store, 'owner', op('owner', 'ws.genesis', { name: 'Smith v. Acme', displayName: 'Olive', defaultRole: 'editor', admission: 'approval', joinsOpen: true }));
  // An editor, admitted the usual way, so someone other than the owner answers joins.
  await apply(store, 'owner', op('owner', 'ws.config', { admission: 'open' }));
  assert.equal((await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.bea, writer: WRITERS.bea, boxKey: hex('9'), displayName: 'Bea' }))).status, 'applied');
  await apply(store, 'owner', op('owner', 'ws.config', { admission: 'approval' }));
  assert.equal((await store.get(KEYS.workspace)).admission, 'approval');

  // Bea (an editor) answers Cal's join: she may record the request, not admit him.
  const directly = await apply(store, 'bea', op('bea', 'member.add', { member: PEOPLE.cal, writer: WRITERS.cal, boxKey: hex('8'), displayName: 'Cal' }));
  assert.deepEqual([directly.status, directly.reason], ['ignored', 'no join request']);
  assert.equal((await apply(store, 'bea', op('bea', 'join.request', { member: PEOPLE.cal, writer: WRITERS.cal, boxKey: hex('8'), displayName: 'Cal' }))).status, 'applied');
  const request = await store.get(KEYS.joinRequest(PEOPLE.cal));
  assert.equal(request.status, 'open');
  assert.equal(request.via, PEOPLE.bea);
  assert.equal(await store.get(KEYS.member(PEOPLE.cal)) ?? null, null, 'not a member while waiting');
  const byEditor = await apply(store, 'bea', op('bea', 'member.add', { member: PEOPLE.cal, writer: WRITERS.cal, boxKey: hex('8'), role: 'editor' }));
  assert.deepEqual([byEditor.status, byEditor.reason], ['ignored', 'not allowed to add members']);
  // Admitting must name the device that asked.
  const otherDevice = await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.cal, writer: WRITERS.dee, boxKey: hex('8'), role: 'editor' }));
  assert.deepEqual([otherDevice.status, otherDevice.reason], ['ignored', 'not the requesting device']);
  assert.equal((await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.cal, writer: WRITERS.cal, boxKey: hex('8'), role: 'viewer' }))).status, 'applied');
  assert.equal((await store.get(KEYS.member(PEOPLE.cal))).role, 'viewer');
  assert.equal((await store.get(KEYS.joinRequest(PEOPLE.cal))).status, 'admitted');

  // Declining: editors cannot; the request stays declined and cannot be renewed.
  await apply(store, 'bea', op('bea', 'join.request', { member: PEOPLE.dee, writer: WRITERS.dee, boxKey: hex('7'), displayName: 'Dee' }));
  assert.equal((await apply(store, 'bea', op('bea', 'join.decline', { member: PEOPLE.dee }))).reason, 'not allowed');
  assert.equal((await apply(store, 'owner', op('owner', 'join.decline', { member: PEOPLE.dee }))).status, 'applied');
  assert.equal((await apply(store, 'bea', op('bea', 'join.request', { member: PEOPLE.dee, writer: WRITERS.dee, boxKey: hex('7') }))).reason, 'declined');
  assert.equal((await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.dee, writer: WRITERS.dee, boxKey: hex('7'), role: 'editor' }))).reason, 'no join request');
});

test('workspaces from before admission settings keep admitting straight away; the settings need credentials where the secret changes', async () => {
  const store = createMemoryStore();
  await apply(store, 'owner', op('owner', 'ws.genesis', { name: 'Old', displayName: 'Olive', defaultRole: 'editor' }));
  const config = await store.get(KEYS.workspace);
  assert.deepEqual([config.admission, config.joinsOpen, config.hidden], ['open', true, false]);
  assert.equal((await apply(store, 'owner', op('owner', 'member.add', { member: PEOPLE.bea, writer: WRITERS.bea, boxKey: hex('9') }))).status, 'applied');
  // No hidden topic yet: hiding needs new credentials, as do the organisation and passwords.
  assert.equal((await apply(store, 'owner', op('owner', 'ws.config', { hidden: true }))).reason, 'needs new credentials');
  assert.equal((await apply(store, 'owner', op('owner', 'ws.config', { organisation: 'Acme LLP' }))).reason, 'needs new credentials');
  const credentials = { kdf: 'v2', topic: hex('6'), hiddenTopic: hex('5'), prs: 'c2VjcmV0' };
  assert.equal((await apply(store, 'owner', op('owner', 'ws.config', { credentials, hidden: true, organisation: 'Acme LLP', passwords: 3 }))).status, 'applied');
  const next = await store.get(KEYS.workspace);
  assert.deepEqual([next.hidden, next.organisation, next.passwords], [true, 'Acme LLP', 3]);
  assert.equal((await store.get(KEYS.credentials)).hiddenTopic, hex('5'));
  // Only those who manage the workspace change it; closing joining is one such change.
  assert.equal((await apply(store, 'bea', op('bea', 'ws.config', { joinsOpen: false }))).reason, 'not allowed');
  assert.equal((await apply(store, 'owner', op('owner', 'ws.config', { joinsOpen: false }))).status, 'applied');
  assert.equal((await store.get(KEYS.workspace)).joinsOpen, false);
});
