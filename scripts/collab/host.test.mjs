// Multi-instance tests of the collaboration runtime: several hosts, each
// with its own storage and identity, on a private Hyperswarm testnet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createNetwork, eventually, goOffline, goOnline, opId, readRecord } from './helpers.mjs';

async function filesUnder(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath || entry.path, entry.name));
}

const put = (collection, rid, cid, set, { rbase = [], resolves } = {}) => ({
  id: opId(), t: 'rec.put', coll: collection, rid, cid, rbase, resolves,
  set: Object.fromEntries(Object.entries(set).map(([path, value]) => [path, { v: value, base: [] }])),
});

test('create, join, share, sync and conflicts across devices', { timeout: 240000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const alex = await net.host('alex', { displayName: 'Alex' });
  const blair = await net.host('blair', { displayName: 'Blair' });
  const casey = await net.host('casey', { displayName: 'Casey' });

  const created = await alex.createWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river', admission: 'open' });
  assert.ok(/^[0-9a-f]{64}$/.test(created.id));
  assert.equal(created.info.role, 'owner');

  // (Admission on approval, hidden workspaces, closed joining, organisations
  // and extra passwords: security.test.mjs.)
  await t.test('a wrong password is reported as such', async () => {
    await assert.rejects(blair.joinWorkspace({ name: 'Smith v. Acme', password: 'wrong-password' }), (error) => error.code === 'wrong-password');
  });

  await t.test('a name nobody answers to is reported as unreachable', async () => {
    await assert.rejects(blair.joinWorkspace({ name: 'Nobody here', password: 'whatever-1' }), (error) => error.code === 'unreachable');
  });

  await t.test('the right name and password join, and the newcomer can write', async () => {
    const joined = await blair.joinWorkspace({ name: '  smith V. ACME ', password: 'tall-oak-river' });
    assert.equal(joined.id, created.id, 'same workspace id');
    assert.equal(joined.info.writable, true);
    assert.equal(joined.info.role, 'editor');
    const info = await eventually(async () => {
      const current = await alex.activeOrThrow().info();
      return current.members.length === 2 && current;
    }, { message: 'Alex sees Blair' });
    assert.deepEqual(info.members.map((member) => member.name).sort(), ['Alex', 'Blair']);
  });

  await t.test('shared campaigns and their records reach other members; private ones do not', async () => {
    await alex.submit([
      { id: opId(), t: 'campaign.include', campaign: 'c1', title: 'Overtime' },
      put('campaigns', 'c1', 'c1', { id: 'c1', title: 'Overtime' }),
      put('participantFilings', 'p1', 'c1', { id: 'p1', campaign_id: 'c1', full_legal_name: 'Ann Lee' }),
    ]);
    await assert.rejects(alex.submit([put('participantFilings', 'x1', 'c2', { id: 'x1', campaign_id: 'c2' })]).then(async () => {
      if (!await readRecord(alex, 'participantFilings', 'x1')) throw new Error('not shared');
    }));
    const record = await eventually(() => readRecord(blair, 'participantFilings', 'p1'), { message: 'Blair receives p1' });
    assert.equal(record.values.full_legal_name, 'Ann Lee');
    const info = await blair.activeOrThrow().info();
    assert.deepEqual(info.campaigns.map((campaign) => campaign.id), ['c1']);
  });

  await t.test('edits made offline on both sides merge, and a real clash becomes a conflict', async () => {
    const before = await readRecord(blair, 'participantFilings', 'p1');
    const base = before.recordHeads;
    await goOffline(blair);
    await alex.submit([{ id: opId(), t: 'rec.put', coll: 'participantFilings', rid: 'p1', cid: 'c1', rbase: base, set: { age: { v: '41', base: [] }, occupation: { v: 'Nurse', base: before.heads.occupation || [] } } }]);
    await blair.submit([{ id: opId(), t: 'rec.put', coll: 'participantFilings', rid: 'p1', cid: 'c1', rbase: base, set: { email: { v: 'ann@example.com', base: [] }, occupation: { v: 'Midwife', base: before.heads.occupation || [] } } }]);
    const offlineStatus = blair.activeOrThrow().statusSnapshot();
    assert.ok(offlineStatus.pendingOut >= 1, 'Blair has changes waiting');
    await goOnline(blair);
    const merged = await eventually(async () => {
      const record = await readRecord(alex, 'participantFilings', 'p1');
      return record?.values.email && record;
    }, { message: 'Alex receives Blair’s offline edit' });
    assert.equal(merged.values.age, '41');
    assert.deepEqual(merged.conflicted, ['occupation']);
    const conflicts = await eventually(async () => {
      const list = await blair.activeOrThrow().conflicts();
      return list.length && list;
    }, { message: 'Blair sees the conflict' });
    assert.equal(conflicts[0].path, 'occupation');
    await eventually(() => blair.activeOrThrow().statusSnapshot().pendingOut === 0, { message: 'Blair’s changes delivered' });

    // Resolving is shared.
    const state = await readRecord(alex, 'participantFilings', 'p1');
    const all = conflicts[0].candidates.flatMap((candidate) => candidate.ops);
    await alex.submit([{ id: opId(), t: 'rec.put', coll: 'participantFilings', rid: 'p1', cid: 'c1', rbase: state.recordHeads, resolves: conflicts[0].id, set: { occupation: { v: 'Midwife', base: all } } }]);
    await eventually(async () => (await blair.activeOrThrow().conflicts()).length === 0, { message: 'the decision reaches Blair' });
    assert.equal((await readRecord(blair, 'participantFilings', 'p1')).values.occupation, 'Midwife');
  });

  await t.test('changes travel through members in between', async () => {
    const joined = await casey.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' });
    assert.equal(joined.id, created.id);
    await eventually(() => readRecord(casey, 'participantFilings', 'p1'), { message: 'Casey catches up' });
    // Casey goes away; Alex writes while only Blair is around; Alex leaves;
    // Casey comes back and gets Alex's change from Blair.
    await goOffline(casey);
    await alex.submit([put('deadlines', 'd1', 'c1', { id: 'd1', campaign_id: 'c1', name: 'Reply brief' })]);
    await eventually(() => readRecord(blair, 'deadlines', 'd1'), { message: 'Blair receives d1' });
    await goOffline(alex);
    await goOnline(casey);
    const relayed = await eventually(() => readRecord(casey, 'deadlines', 'd1'), { message: 'Casey receives d1 via Blair' });
    assert.equal(relayed.values.name, 'Reply brief');
    await goOnline(alex);
  });

  await t.test('files are shared through members’ drives', async () => {
    const bytes = Buffer.from('%PDF-1.7 evidence bytes');
    const ref = await alex.activeOrThrow().putFile('asset-1', bytes);
    await alex.submit([{ id: opId(), t: 'file.add', file: 'asset-1', cid: 'c1', ...ref }]);
    const record = await eventually(() => blair.activeOrThrow().file('asset-1'), { message: 'Blair learns of the file' });
    const received = await blair.activeOrThrow().getFile(record);
    assert.equal(received.toString(), bytes.toString());
  });

  await t.test('display names change without creating a new member', async () => {
    await blair.setDisplayName('Blair Okafor');
    const info = await eventually(async () => {
      const current = await alex.activeOrThrow().info();
      return current.members.some((member) => member.name === 'Blair Okafor') && current;
    }, { message: 'the new name reaches Alex' });
    assert.equal(info.members.length, 3);
  });

  await t.test('removing a member shuts them out and changes the key', async () => {
    const caseyId = casey.memberId;
    await alex.removeMember(caseyId);
    const info = await alex.activeOrThrow().info();
    assert.ok(info.members.find((member) => member.id === caseyId).revoked);
    await alex.submit([put('deadlines', 'd2', 'c1', { id: 'd2', campaign_id: 'c1', name: 'After removal' })]);
    await eventually(() => readRecord(blair, 'deadlines', 'd2'), { message: 'Blair still syncs' });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal(await readRecord(casey, 'deadlines', 'd2'), null, 'Casey gets nothing new');
    await assert.rejects(casey.joinWorkspace({ name: 'Smith v. Acme', password: 'tall-oak-river' }), (error) => ['removed', 'unreachable', 'failed'].includes(error.code));
  });

  await t.test('renaming and a new password keep the workspace and change how to join', async () => {
    // A new password needs the current one, as a new name does.
    await assert.rejects(alex.configureWorkspace({ password: 'new-pass-phrase' }), (error) => error.code === 'password-needed');
    await assert.rejects(alex.configureWorkspace({ password: 'new-pass-phrase', currentPassword: 'not-the-password' }), (error) => error.code === 'wrong-password');
    await alex.configureWorkspace({ name: 'Smith v. Acme (2026)', password: 'new-pass-phrase', currentPassword: 'tall-oak-river' });
    const dana = await net.host('dana', { displayName: 'Dana' });
    await assert.rejects(dana.joinWorkspace({ name: 'Smith v. Acme (2026)', password: 'tall-oak-river' }), (error) => error.code === 'wrong-password');
    const joined = await dana.joinWorkspace({ name: 'Smith v. Acme (2026)', password: 'new-pass-phrase' });
    assert.equal(joined.id, created.id, 'identity of the workspace is unchanged');
    assert.equal(joined.info.name, 'Smith v. Acme (2026)');
  });

  await t.test('nothing readable is stored on disk', async () => {
    for (const host of [alex, blair]) {
      for (const file of await filesUnder(host.dataDir)) {
        const bytes = await fs.readFile(file);
        for (const secret of ['Ann Lee', 'Smith v. Acme', 'tall-oak-river', 'Reply brief', 'evidence bytes']) {
          assert.ok(!bytes.includes(Buffer.from(secret)), `${secret} found in ${path.relative(host.dataDir, file)}`);
        }
      }
    }
  });

  await t.test('a restarted device keeps its identity and saved workspaces and reconnects', async () => {
    const id = blair.memberId;
    await blair.closeWorkspace();
    await alex.submit([put('deadlines', 'd3', 'c1', { id: 'd3', campaign_id: 'c1', name: 'While Blair was away' })]);
    const again = await net.host('blair');
    assert.equal(again.memberId, id);
    assert.deepEqual(again.info().workspaces.map((workspace) => workspace.id), [created.id]);
    await again.openWorkspace(created.id);
    await eventually(() => readRecord(again, 'deadlines', 'd3'), { message: 'Blair catches up after restart' });
  });
});

test('permissions across devices: offline restricted changes are held, decided and kept across restarts', { timeout: 240000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  let olive = await net.host('olive', { displayName: 'Olive' });
  let bea = await net.host('bea', { displayName: 'Bea' });
  const created = await olive.createWorkspace({ name: 'Doe v. Widget', password: 'quiet-harbour-lamp', admission: 'open' });
  await bea.joinWorkspace({ name: 'Doe v. Widget', password: 'quiet-harbour-lamp' });
  await olive.submit([
    { id: opId(), t: 'campaign.include', campaign: 'c1', title: 'Overtime' },
    put('campaigns', 'c1', 'c1', { id: 'c1', title: 'Overtime' }),
    put('filings', 'f1', 'c1', { id: 'f1', campaign_id: 'c1', title: 'Complaint', status: 'preparing', submission: null, approval: null }),
  ]);
  const shared = await eventually(() => readRecord(bea, 'filings', 'f1'), { message: 'Bea receives the submission' });
  const beaId = bea.memberId;

  await t.test('editors keep preparing; attorney status and conflict permissions are separate settings', async () => {
    const info = await bea.activeOrThrow().info();
    assert.deepEqual([info.role, info.attorney, info.conflicts], ['editor', false, 'default']);
    await assert.rejects(bea.setMemberSettings(olive.memberId, { attorney: true }), (error) => error.code === 'not-allowed');
    await olive.setMemberSettings(beaId, { conflicts: 'full' });
    await olive.setMemberSettings(beaId, { conflicts: 'default' });
    const member = (await olive.activeOrThrow().info()).members.find((entry) => entry.id === beaId);
    assert.deepEqual([member.role, member.attorney, member.conflicts], ['editor', false, 'default']);
  });

  await t.test('going offline keeps the workspace open and keeps recording changes', async () => {
    const status = await bea.setOffline(true);
    assert.equal(status.offline, true);
    assert.equal(bea.activeOrThrow().record.id, created.id, 'still in the workspace');
    assert.equal(bea.info().workspaces[0].offline, true, 'the choice is remembered');
    assert.equal(bea.activeOrThrow().statusSnapshot().connectedMembers.length, 0);
    const [filed, titled] = await bea.submit([
      { id: opId(), t: 'rec.put', coll: 'filings', rid: 'f1', cid: 'c1', rbase: shared.recordHeads, set: {
        status: { v: 'submitted', base: shared.heads.status }, submission: { v: { submittedAt: '2026-11-26T10:00:00Z', submittedBy: 'Bea', method: 'efiling', note: '' }, base: shared.heads.submission },
      } },
      { id: opId(), t: 'rec.put', coll: 'filings', rid: 'f1', cid: 'c1', rbase: shared.recordHeads, set: { title: { v: 'Complaint (as filed)', base: shared.heads.title } } },
    ]);
    assert.equal(filed.status, 'held', 'recording filing needs more than editing');
    assert.deepEqual(filed.needs, ['recordFiling']);
    assert.equal(titled.status, 'applied');
    const mine = await readRecord(bea, 'filings', 'f1');
    assert.equal(mine.values.status, 'submitted', 'Bea keeps seeing her held change');
    assert.equal(mine.values.title, 'Complaint (as filed)');
    assert.equal(mine.held.length, 1);
  });

  await t.test('held changes survive a restart while offline, even when everyone restarts', async () => {
    await bea.shutdown();
    // Olive restarts too, so her runtime no longer has Bea's log loaded:
    // Bea's change must still be announced to her when Bea reconnects.
    await olive.shutdown();
    olive = await net.host('olive');
    await olive.openWorkspace(created.id);
    bea = await net.host('bea');
    await bea.openWorkspace(created.id);
    assert.equal(bea.activeOrThrow().statusSnapshot().offline, true, 'still offline after the restart');
    const mine = await readRecord(bea, 'filings', 'f1');
    assert.equal(mine.values.status, 'submitted');
    assert.equal((await readRecord(olive, 'filings', 'f1')).values.title, 'Complaint', 'nothing reached Olive while Bea was offline');
  });

  await t.test('on reconnecting, the held change reaches others as one permission conflict; permitted ones merge', async () => {
    await bea.setOffline(false);
    const conflict = await eventually(async () => (await olive.activeOrThrow().conflicts()).find((entry) => entry.kind === 'permission'), { message: 'Olive sees the held change' });
    assert.equal(conflict.member, beaId);
    assert.equal(conflict.count, 1);
    assert.deepEqual(conflict.needs, ['recordFiling']);
    const theirs = await eventually(async () => {
      const record = await readRecord(olive, 'filings', 'f1');
      return record?.values.title === 'Complaint (as filed)' && record;
    }, { message: 'the permitted change merges' });
    assert.equal(theirs.values.status, 'preparing', 'the held one does not apply on its own');

    // Olive allows it once: it applies everywhere, and Bea's permissions stay as they were.
    await olive.submit([{ id: opId(), t: 'perm.decide', conflict: conflict.id, decision: 'once', ops: conflict.ops }]);
    await eventually(async () => (await readRecord(olive, 'filings', 'f1')).values.status === 'submitted', { message: 'applied for Olive' });
    await eventually(async () => {
      const record = await readRecord(bea, 'filings', 'f1');
      return record.values.status === 'submitted' && !record.held && (await bea.activeOrThrow().conflicts()).length === 0;
    }, { message: 'the decision reaches Bea' });
    const member = (await olive.activeOrThrow().info()).members.find((entry) => entry.id === beaId);
    assert.deepEqual([member.role, member.attorney], ['editor', false]);
  });

  await t.test('a permission request is answered from another device', async () => {
    const [request] = await bea.submit([{ id: opId(), t: 'perm.request', need: { attorney: true }, needs: ['attorneyApprove'], action: 'give attorney approval', cid: 'c1' }]);
    assert.equal(request.status, 'applied');
    const seen = await eventually(async () => (await olive.activeOrThrow().requests()).find((entry) => entry.by === beaId && entry.status === 'open'), { message: 'Olive sees the request' });
    await olive.submit([{ id: opId(), t: 'perm.answer', request: seen.id, decision: 'grant' }]);
    const info = await eventually(async () => {
      const current = await bea.activeOrThrow().info();
      return current.attorney && current;
    }, { message: 'Bea becomes an attorney' });
    assert.equal(info.role, 'editor', 'her role is unchanged');
  });
});

test('disconnect, leave and dissolve have distinct membership effects', { timeout: 120000 }, async (t) => {
  const net = await createNetwork();
  t.after(() => net.destroy());
  const owner = await net.host('owner');
  const editor = await net.host('editor');
  const offline = await net.host('offline');
  const credentials = { name: 'Membership test', password: 'a-shared-password' };
  const { id } = await owner.createWorkspace({ ...credentials, admission: 'open' });
  await assert.rejects(owner.leaveWorkspace({ forget: true, deleteLocalCopies: true }), { code: 'last-owner' });
  assert.equal(owner.info().active, id);

  await editor.joinWorkspace(credentials);
  await editor.closeWorkspace();
  assert.equal(editor.info().active, null);
  assert.equal(editor.info().workspaces[0].left, false);
  assert.equal((await editor.openWorkspace(id)).info.role, 'editor');
  await owner.setMemberSettings(editor.memberId, { role: 'admin', attorney: true, conflicts: 'none' });
  await eventually(async () => (await editor.activeOrThrow().info()).role === 'admin');
  await assert.rejects(editor.dissolveWorkspace(), { code: 'not-allowed' });

  const firstDirectory = editor.activeOrThrow().directory;
  await editor.leaveWorkspace();
  assert.equal(editor.info().active, null);
  assert.equal(editor.info().workspaces[0].left, true);
  await assert.rejects(editor.openWorkspace(id), { code: 'left' });
  await eventually(async () => (await owner.activeOrThrow().info()).members.find((member) => member.id === editor.memberId)?.revoked);
  assert.ok((await fs.stat(firstDirectory)).isDirectory());
  const rejoined = await eventually(() => editor.joinWorkspace(credentials), { message: 'the editor rejoins after leaving' });
  assert.equal(rejoined.info.role, 'editor');
  assert.equal(rejoined.info.attorney, false);
  assert.equal(rejoined.info.conflicts, 'default');

  const secondDirectory = editor.activeOrThrow().directory;
  await editor.leaveWorkspace({ forget: true, deleteLocalCopies: true });
  assert.equal(editor.info().workspaces.length, 0);
  for (const directory of [firstDirectory, secondDirectory]) {
    await eventually(async () => fs.stat(directory).then(() => false, (error) => error.code === 'ENOENT'), { message: 'the local workspace copy is deleted' });
  }
  await editor.joinWorkspace(credentials);
  assert.equal((await offline.joinWorkspace(credentials)).info.writable, true);
  const offlineDirectory = offline.activeOrThrow().directory;
  await offline.closeWorkspace();
  await owner.dissolveWorkspace();
  assert.equal(owner.info().active, null);
  assert.equal(owner.info().workspaces.length, 0);
  await eventually(() => editor.info().workspaces.length === 0);
  await offline.openWorkspace(id).catch((error) => {
    assert.equal(error.code, 'dissolved');
  });
  await eventually(() => offline.info().workspaces.length === 0, { message: 'the disconnected member receives dissolution on reconnect' });
  assert.ok((await fs.stat(offlineDirectory)).isDirectory());
});
