// The runtime's device key across credential-store changes (native/keystore.js).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createKeystore } from '../../native/keystore.js';

const protector = {
  encrypt: async (bytes) => Buffer.concat([Buffer.from('P:'), Buffer.from(bytes).reverse()]),
  decrypt: async (bytes) => Buffer.from(bytes).subarray(2).reverse(),
};
const broken = { encrypt: protector.encrypt, decrypt: async () => { throw new Error('keyring locked'); } };
const dir = () => fs.mkdtemp(path.join(os.tmpdir(), 'classact-keystore-'));
const list = async (directory) => (await fs.readdir(directory)).sort();

test('with a credential store the device key is only kept protected', async () => {
  const directory = await dir();
  const keystore = await createKeystore(directory, { protector });
  await keystore.write('identity', { id: 'me' });
  assert.deepEqual(await list(directory), ['device.key.protected', 'identity.sealed']);
  const again = await createKeystore(directory, { protector });
  assert.deepEqual(await again.read('identity'), { id: 'me' });
});

test('a plain device key moves under the credential store once one exists', async () => {
  const directory = await dir();
  const plain = await createKeystore(directory);
  await plain.write('identity', { id: 'me' });
  assert.deepEqual(await list(directory), ['device.key', 'identity.sealed']);
  const upgraded = await createKeystore(directory, { protector });
  assert.deepEqual(await upgraded.read('identity'), { id: 'me' }, 'same key, same identity');
  assert.deepEqual(await list(directory), ['device.key.protected', 'identity.sealed']);
});

test('a protected key is never replaced when the store is missing or refuses', async () => {
  const directory = await dir();
  const keystore = await createKeystore(directory, { protector });
  await keystore.write('identity', { id: 'me' });
  const before = await fs.readFile(path.join(directory, 'device.key.protected'));
  await assert.rejects(createKeystore(directory), (error) => error.code === 'credential-store-unavailable');
  await assert.rejects(createKeystore(directory, { protector: broken }), (error) => error.code === 'credential-store-refused');
  assert.deepEqual(await list(directory), ['device.key.protected', 'identity.sealed'], 'no new key was written');
  assert.deepEqual(await fs.readFile(path.join(directory, 'device.key.protected')), before);
  assert.deepEqual(await (await createKeystore(directory, { protector })).read('identity'), { id: 'me' });
});
