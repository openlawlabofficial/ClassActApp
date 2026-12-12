// How people join a workspace, across several runtimes on a private
// testnet: admission on approval ("Provisional": no keys until admitted),
// declining, hidden workspaces that give no sign they exist, closing
// joining, organisation keys and extra passwords, and workspaces whose
// credentials predate them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetwork, eventually, opId, readRecord } from './helpers.mjs';
import * as crypto from '../../native/crypto.js';

const put = (collection, rid, cid, set) => ({
  id: opId(), t: 'rec.put', coll: collection, rid, cid, rbase: [],
  set: Object.fromEntries(Object.entries(set).map(([path, value]) => [path, { v: value, base: [] }])),
});
const rejectsWith = (promise, code) => assert.rejects(promise, (error) => {
  assert.equal(error.code, code, `${error.code}: ${error.message}`);
  return true;
});

test('admission on approval: a newcomer waits with nothing until an owner admits them', { timeout: 240000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const alex = await net.host('alex', { displayName: 'Alex' });
  const blair = await net.host('blair', { displayName: 'Blair' });
  const created = await alex.createWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
  assert.equal(created.info.admission, 'approval', 'new workspaces admit on approval');
  await alex.submit([
    { id: opId(), t: 'campaign.include', campaign: 'c1', title: 'Overtime' },
    put('campaigns', 'c1', 'c1', { id: 'c1', title: 'Overtime' }),
  ]);

  const asked = await blair.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
  assert.ok(asked.pending, 'Blair waits');
  assert.equal(asked.fingerprint, blair.info().fingerprint);
  assert.equal(blair.active, null, 'nothing opened');
  assert.deepEqual(blair.info().workspaces, [], 'no workspace saved, so no keys');
  assert.equal(blair.info().pending.length, 1);

  const request = await eventually(async () => (await alex.activeOrThrow().info()).joinRequests[0], { message: 'Alex sees the request' });
  assert.equal(request.member, blair.memberId);
  assert.equal(request.name, 'Blair');
  assert.equal(request.fingerprint, blair.info().fingerprint, 'the same code on both sides');
  assert.equal((await alex.activeOrThrow().info()).members.length, 1, 'not a member yet');

  const admitted = new Promise((resolve) => blair.on('join', (event) => { if (event.stage === 'admitted') resolve(event); }));
  await alex.admitRequest(blair.memberId, { role: 'viewer' });
  assert.equal((await alex.activeOrThrow().info()).joinRequests.length, 0, 'answered');
  const event = await admitted;
  assert.equal(event.id, created.id);
  const info = await eventually(async () => blair.active && await blair.activeOrThrow().info(), { message: 'Blair is in' });
  assert.equal(info.role, 'viewer', 'with the role chosen when admitting');
  assert.equal(blair.info().pending.length, 0);
  const record = await eventually(() => readRecord(blair, 'campaigns', 'c1'), { message: 'shared data arrives once admitted' });
  assert.equal(record.values.title, 'Overtime');

  await t.test('a declined request stays declined', async () => {
    const casey = await net.host('casey', { displayName: 'Casey' });
    await casey.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
    await eventually(async () => (await alex.activeOrThrow().info()).joinRequests.some((entry) => entry.member === casey.memberId), { message: 'the request arrives' });
    const declined = new Promise((resolve) => casey.on('join', (update) => { if (update.stage === 'declined') resolve(update); }));
    await alex.declineRequest(casey.memberId);
    await declined;
    assert.equal(casey.info().pending.length, 0);
    assert.equal(casey.active, null);
    await rejectsWith(casey.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' }), 'declined');
  });

  await t.test('only owners and administrators admit; an editor cannot', async () => {
    await alex.setMemberSettings(blair.memberId, { role: 'editor' });
    const dana = await net.host('dana', { displayName: 'Dana' });
    await dana.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
    await eventually(async () => (await blair.activeOrThrow().info()).joinRequests.some((entry) => entry.member === dana.memberId), { message: 'Blair sees the request too' });
    await rejectsWith(blair.admitRequest(dana.memberId, { role: 'editor' }), 'not-allowed');
    await alex.admitRequest(dana.memberId, { role: 'editor' });
    await eventually(async () => dana.active && (await dana.activeOrThrow().info()).role === 'editor', { message: 'Dana is in' });
  });

  await t.test('switching to open admission lets people straight in with the default role', async () => {
    await alex.configureWorkspace({ admission: 'open', defaultRole: 'viewer' });
    const erin = await net.host('erin', { displayName: 'Erin' });
    const joined = await erin.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
    assert.equal(joined.info.role, 'viewer');
  });
});

test('hidden workspaces give no sign they exist; closed joining answers nobody', { timeout: 240000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const alex = await net.host('alex', { displayName: 'Alex' });
  const blair = await net.host('blair', { displayName: 'Blair' });
  await alex.createWorkspace({ name: 'Quiet matter', password: 'harbour-lamp-9', hidden: true, admission: 'open' });

  // A wrong password looks exactly like a name nobody uses.
  await rejectsWith(blair.joinWorkspace({ name: 'Quiet matter', password: 'wrong-guess-1' }), 'unreachable');
  await rejectsWith(blair.joinWorkspace({ name: 'Nobody uses this', password: 'harbour-lamp-9' }), 'unreachable');
  const joined = await blair.joinWorkspace({ name: 'quiet MATTER', password: 'harbour-lamp-9' });
  assert.equal(joined.info.hidden, true);

  await t.test('closing joining: even the right name and password reach nobody; reopening works', async () => {
    await alex.configureWorkspace({ joinsOpen: false });
    await eventually(async () => (await blair.activeOrThrow().info()).joinsOpen === false, { message: 'Blair sees it closed' });
    const casey = await net.host('casey', { displayName: 'Casey' });
    await rejectsWith(casey.joinWorkspace({ name: 'Quiet matter', password: 'harbour-lamp-9' }), 'unreachable');
    await alex.configureWorkspace({ joinsOpen: true });
    await eventually(() => casey.joinWorkspace({ name: 'Quiet matter', password: 'harbour-lamp-9' }).then(() => true, () => false), { timeout: 60000, interval: 1000, message: 'Casey joins once it is open again' });
  });

  await t.test('showing it again: a wrong password is reported as such', async () => {
    await alex.configureWorkspace({ hidden: false });
    const dana = await net.host('dana', { displayName: 'Dana' });
    await eventually(() => dana.joinWorkspace({ name: 'Quiet matter', password: 'wrong-guess-1' }).then(() => false, (error) => error.code === 'wrong-password'), { timeout: 60000, interval: 1000, message: 'the name topic answers again' });
  });
});

test('organisation keys and extra passwords', { timeout: 240000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const alex = await net.host('alex', { displayName: 'Alex' });
  const blair = await net.host('blair', { displayName: 'Blair' });
  const { id: acme } = await alex.addOrganisation({ name: 'Acme LLP' });
  const { key } = alex.revealOrganisation(acme);
  assert.match(key, /^([0-9a-f]{8}-){7}[0-9a-f]{8}$/);
  assert.equal(JSON.stringify(alex.listOrganisations()).includes(key.replaceAll('-', '')), false, 'listing never shows the key');

  await rejectsWith(alex.createWorkspace({ name: 'Doe v. Widget', password: 'first-part-1', extraPasswords: ['first-part-1'] }), 'invalid');
  const created = await alex.createWorkspace({ name: 'Doe v. Widget', password: 'first-part-1', extraPasswords: ['second'], requireOrganisation: true, admission: 'open' });
  assert.equal(created.info.organisation, 'Acme LLP');
  assert.equal(created.info.passwords, 2);

  // No organisation selected on Blair's device.
  await rejectsWith(blair.joinWorkspace({ name: 'Doe v. Widget', passwords: ['first-part-1', 'second'] }), 'org-required');
  // The same name with another key fails like a wrong password.
  await blair.addOrganisation({ name: 'Acme LLP' });
  await rejectsWith(blair.joinWorkspace({ name: 'Doe v. Widget', passwords: ['first-part-1', 'second'] }), 'wrong-password');
  // The right organisation, but one password short.
  const { id: real } = await blair.addOrganisation({ name: 'acme llp', key });
  assert.equal(blair.listOrganisations().find((entry) => entry.id === real).fingerprint, alex.listOrganisations()[0].fingerprint, 'fingerprints match');
  await rejectsWith(blair.joinWorkspace({ name: 'Doe v. Widget', password: 'first-part-1' }), 'wrong-password');
  // Everything, the passwords in either order.
  const joined = await blair.joinWorkspace({ name: 'Doe v. Widget', passwords: ['second', 'first-part-1'] });
  assert.equal(joined.id, created.id);

  await t.test('no longer requiring the organisation needs the current passwords', async () => {
    await rejectsWith(alex.configureWorkspace({ requireOrganisation: false }), 'password-needed');
    await rejectsWith(alex.configureWorkspace({ requireOrganisation: false, currentPasswords: ['first-part-1'] }), 'wrong-password');
    const info = await alex.configureWorkspace({ requireOrganisation: false, currentPasswords: ['second', 'first-part-1'] });
    assert.equal(info.organisation, null);
    const casey = await net.host('casey', { displayName: 'Casey' });
    await eventually(() => casey.joinWorkspace({ name: 'Doe v. Widget', passwords: ['first-part-1', 'second'] }).then(() => true, () => false), { timeout: 60000, interval: 1000, message: 'Casey joins without an organisation' });
  });
});

test('workspaces whose credentials predate these settings still let people join', { timeout: 120000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const alex = await net.host('alex', { displayName: 'Alex' });
  const blair = await net.host('blair', { displayName: 'Blair' });
  await alex.createWorkspace({ name: 'Old style', password: 'old-style-pass', admission: 'open' });
  // Put back the original credentials: name topic and version 1 secret, no hidden topic.
  const [topic, prs] = await Promise.all([crypto.rendezvousTopic('Old style'), crypto.passwordSecret('Old style', 'old-style-pass')]);
  await alex.activeOrThrow().submit([{ id: opId(), t: 'ws.config', credentials: { topic: crypto.toHex(topic), prs: crypto.toB64(prs) } }]);
  assert.equal((await alex.activeOrThrow().info()).credentialsVersion, 1);
  await rejectsWith(blair.joinWorkspace({ name: 'Old style', password: 'not-this-one' }), 'wrong-password');
  const joined = await blair.joinWorkspace({ name: 'Old style', password: 'old-style-pass' });
  assert.equal(joined.info.name, 'Old style');
  // Hiding it needs the password, to derive the hidden topic.
  await rejectsWith(alex.configureWorkspace({ hidden: true }), 'password-needed');
  const info = await alex.configureWorkspace({ hidden: true, currentPassword: 'old-style-pass' });
  assert.equal(info.hidden, true);
  assert.equal(info.credentialsVersion, 2);
});
