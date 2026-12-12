// Tests for the native runtime's cryptography (native/crypto.js, native/keystore.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';

process.env.CLASSACT_KDF = 'fast';
const crypto = await import('../../native/crypto.js');
const { createKeystore } = await import('../../native/keystore.js');

test('identities sign operations that anyone can verify, and tampering is caught', () => {
  const identity = crypto.generateIdentity();
  const op = crypto.signOperation({ id: 'a'.repeat(32), t: 'rec.put', set: { name: { v: 'A', base: [] } } }, identity);
  assert.equal(op.by, crypto.toHex(identity.publicKey));
  assert.ok(crypto.verifyOperation(op));
  assert.ok(!crypto.verifyOperation({ ...op, set: { name: { v: 'B', base: [] } } }));
  const other = crypto.generateIdentity();
  assert.ok(!crypto.verifyOperation({ ...op, by: crypto.toHex(other.publicKey) }));
});

test('workspace topics ignore case and spacing but differ between names; passwords give different secrets', async () => {
  const one = await crypto.rendezvousTopic('Smith v. Acme');
  const two = await crypto.rendezvousTopic('  smith   V. ACME ');
  const other = await crypto.rendezvousTopic('Jones v. Acme');
  assert.deepEqual(one, two);
  assert.notDeepEqual(one, other);
  assert.ok(!one.toString('hex').includes(Buffer.from('smith').toString('hex')));
  const a = await crypto.passwordSecret('Smith v. Acme', 'correct horse');
  const b = await crypto.passwordSecret('smith v. acme', 'correct horse');
  const c = await crypto.passwordSecret('Smith v. Acme', 'correct horsE');
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

function handshakePair(joinerSecret, memberSecret) {
  const sessionId = crypto.randomBytes(64);
  const joinerKey = crypto.randomBytes(32);
  const memberKey = crypto.randomBytes(32);
  const joiner = new crypto.JoinHandshake({ secret: joinerSecret, sessionId, localKey: joinerKey, remoteKey: memberKey, role: 'joiner' });
  const member = new crypto.JoinHandshake({ secret: memberSecret, sessionId, localKey: memberKey, remoteKey: joinerKey, role: 'member' });
  return { joiner, member };
}

test('the join handshake succeeds with the right password and fails with a wrong one', async () => {
  const right = await crypto.passwordSecret('W', 'pass one');
  const wrong = await crypto.passwordSecret('W', 'pass two');
  {
    const { joiner, member } = handshakePair(right, right);
    assert.ok(member.receive(joiner.share));
    assert.ok(joiner.receive(member.share));
    assert.ok(joiner.checkConfirmation(member.confirmation()));
    assert.ok(member.checkConfirmation(joiner.confirmation()));
    const welcome = member.seal({ workspace: 'k' });
    assert.deepEqual(joiner.open(welcome), { workspace: 'k' });
  }
  {
    const { joiner, member } = handshakePair(wrong, right);
    assert.ok(member.receive(joiner.share));
    assert.ok(joiner.receive(member.share));
    assert.ok(!joiner.checkConfirmation(member.confirmation()));
    assert.ok(!member.checkConfirmation(joiner.confirmation()));
    assert.equal(joiner.open(member.seal({ workspace: 'k' })), null);
  }
});

test('the handshake refuses invalid or small-order points', async () => {
  const secret = await crypto.passwordSecret('W', 'p');
  const { member } = handshakePair(secret, secret);
  assert.equal(member.receive(Buffer.alloc(32)), false);
  const identity = Buffer.alloc(32);
  identity[0] = 1;
  assert.equal(member.receive(identity), false);
  assert.equal(member.receive(Buffer.alloc(5)), false);
});

test('a transcript from one connection is useless on another', async () => {
  const secret = await crypto.passwordSecret('W', 'p');
  const first = handshakePair(secret, secret);
  const second = handshakePair(secret, secret);
  assert.ok(second.member.receive(first.joiner.share));
  assert.ok(first.joiner.receive(first.member.share));
  assert.ok(!second.member.checkConfirmation(first.joiner.confirmation()));
});

test('workspace keys are sealed per member and operations are unreadable without the key', () => {
  const identity = crypto.generateIdentity();
  const epochKey = crypto.randomBytes(32);
  const sealed = crypto.sealFor(epochKey, identity.boxPublicKey);
  assert.deepEqual(crypto.openSealed(sealed, identity.boxPublicKey, identity.boxSecretKey), epochKey);
  const stranger = crypto.generateIdentity();
  assert.equal(crypto.openSealed(sealed, stranger.boxPublicKey, stranger.boxSecretKey), null);

  const op = crypto.signOperation({ id: 'b'.repeat(32), t: 'rec.put' }, identity);
  const envelope = crypto.sealOperation(op, 'e1', epochKey);
  assert.ok(!JSON.stringify(envelope).includes('rec.put'));
  assert.deepEqual(crypto.openOperation(envelope, epochKey), op);
  assert.equal(crypto.openOperation(envelope, crypto.randomBytes(32)), null);
  assert.equal(crypto.openOperation({ ...envelope, e: 'e2' }, epochKey), null, 'bound to its epoch');
});

test('membership and join proofs are bound to a connection', () => {
  const identity = crypto.generateIdentity();
  const session = crypto.randomBytes(64);
  const workspace = crypto.randomBytes(32);
  const proof = crypto.memberProof(identity, session, workspace);
  assert.ok(crypto.checkMemberProof(identity.publicKey, proof, session, workspace));
  assert.ok(!crypto.checkMemberProof(identity.publicKey, proof, crypto.randomBytes(64), workspace));
  const writer = crypto.randomBytes(32);
  const join = crypto.joinProof(identity, session, writer);
  assert.ok(crypto.checkJoinProof(identity.publicKey, join, session, writer));
  assert.ok(!crypto.checkJoinProof(identity.publicKey, join, session, crypto.randomBytes(32)));
});

test('the keystore keeps secrets encrypted on disk', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-keystore-'));
  const store = await createKeystore(directory);
  await store.write('identity', { secret: 'very secret value' });
  const raw = await fs.readFile(path.join(directory, 'identity.sealed'));
  assert.ok(!raw.toString('latin1').includes('very secret value'));
  const again = await createKeystore(directory);
  assert.deepEqual(await again.read('identity'), { secret: 'very secret value' });
  const stat = await fs.stat(path.join(directory, 'device.key'));
  assert.equal(stat.mode & 0o077, 0, 'device key readable only by its owner');
  await fs.rm(directory, { recursive: true, force: true });
});
