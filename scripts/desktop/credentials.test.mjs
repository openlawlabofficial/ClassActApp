// Saved credentials (desktop/credentials.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCredentialStore } from '../../desktop/credentials.mjs';

// A stand-in for safeStorage: reversible, but not the plain text.
const osStore = {
  kind: 'os',
  encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).reverse().toString('base64')}`),
  decrypt: async (bytes) => Buffer.from(String(bytes).replace(/^sealed:/, ''), 'base64').reverse().toString(),
};

async function setup(initial = osStore) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-credentials-'));
  let current = initial;
  const store = createCredentialStore(dir, () => current);
  return { dir, store, use: (next) => { current = next; } };
}

test('a token is saved encrypted, read back by the main process, and removed', async () => {
  const { dir, store } = await setup();
  assert.deepEqual(await store.status('courtlistener-token'), { saved: false, protection: 'os' });
  const status = await store.save('courtlistener-token', '  abc123token  ');
  assert.deepEqual(status, { saved: true, readable: true, protection: 'os' });
  assert.equal(await store.get('courtlistener-token'), 'abc123token');
  const file = path.join(dir, 'courtlistener-token.json');
  const raw = await fs.readFile(file, 'utf8');
  assert.doesNotMatch(raw, /abc123token/);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await store.remove('courtlistener-token'), { saved: false, protection: 'os' });
  assert.equal(await store.get('courtlistener-token'), null);
});

test('only known credentials, and only valid tokens', async () => {
  const { store } = await setup();
  await assert.rejects(store.save('github-token', 'x'), /Unknown credential/);
  await assert.rejects(store.status('../escape'), /Unknown credential/);
  await assert.rejects(store.save('courtlistener-token', 'Token abc'), /without the Token prefix/);
  await assert.rejects(store.save('courtlistener-token', ''), /Paste only/);
});

test('without a credential store the file is private, and says so', async () => {
  const { store } = await setup({ kind: 'file' });
  assert.equal((await store.save('courtlistener-token', 'plain')).protection, 'file');
  assert.equal(await store.get('courtlistener-token'), 'plain');
});

test('a protected token is never silently readable when the store goes away', async () => {
  const { store, use } = await setup();
  await store.save('courtlistener-token', 'secret');
  use({ kind: 'file' });
  assert.deepEqual(await store.status('courtlistener-token'), { saved: true, readable: false, protection: 'os' });
  await assert.rejects(store.get('courtlistener-token'), /not available/);
  // Saving again replaces it (here as a private file).
  await store.save('courtlistener-token', 'again');
  assert.equal(await store.get('courtlistener-token'), 'again');
});
