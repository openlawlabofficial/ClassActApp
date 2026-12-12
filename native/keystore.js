/**
 * Secrets at rest. Everything the runtime must keep secret (identity keys,
 * saved workspaces' keys and join secrets) is encrypted with a device key.
 * In the desktop app the device key is itself protected by the operating
 * system's credential store (Keychain, DPAPI, libsecret) through a
 * `protector`; without one it lives in a file only this user can read.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { aeadDecrypt, aeadEncrypt, randomBytes } from './crypto.js';

export class KeystoreError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function readIfPresent(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Opens (or creates) the device key. The key is never replaced while a
 * stored one exists: a new key would make the identity and saved
 * workspaces unreadable. So:
 * - a key kept in a plain file is moved under the credential store once
 *   one is available (written protected first, then the file removed);
 * - a protected key with no credential store available (or one that cannot
 *   decrypt it) is an error, not a reason to start again.
 */
async function openDeviceKey(directory, protector) {
  const plainFile = path.join(directory, 'device.key');
  const protectedFile = path.join(directory, 'device.key.protected');
  const [plain, sealed] = await Promise.all([readIfPresent(plainFile), readIfPresent(protectedFile)]);
  if (sealed) {
    if (!protector) {
      throw new KeystoreError('credential-store-unavailable', 'ClassAct could not unlock your collaboration identity: the system credential store is not available. Unlock or start it (for example GNOME Keyring or KWallet) and restart ClassAct.');
    }
    try {
      return Buffer.from(await protector.decrypt(sealed));
    } catch (error) {
      throw Object.assign(new KeystoreError('credential-store-refused', 'ClassAct could not unlock your collaboration identity with the system credential store. If you changed your login password or keyring, restore the keyring and restart ClassAct.'), { cause: error });
    }
  }
  if (plain) {
    if (protector) {
      await fs.writeFile(protectedFile, Buffer.from(await protector.encrypt(plain)), { mode: 0o600 });
      const check = Buffer.from(await protector.decrypt(await fs.readFile(protectedFile)));
      if (!check.equals(plain)) {
        await fs.rm(protectedFile, { force: true });
        throw new KeystoreError('credential-store-refused', 'The system credential store did not keep the device key correctly.');
      }
      await fs.rm(plainFile, { force: true });
    }
    return plain;
  }
  const deviceKey = randomBytes(32);
  if (protector) await fs.writeFile(protectedFile, Buffer.from(await protector.encrypt(deviceKey)), { mode: 0o600 });
  else await fs.writeFile(plainFile, deviceKey, { mode: 0o600 });
  return deviceKey;
}

export async function createKeystore(directory, { protector = null } = {}) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const deviceKey = await openDeviceKey(directory, protector);
  if (deviceKey.length !== 32) throw new Error('The device key is damaged.');

  return {
    seal(value, label) {
      return aeadEncrypt(Buffer.from(JSON.stringify(value)), deviceKey, `classact/keystore/${label}`);
    },
    open(sealed, label) {
      const plain = aeadDecrypt(sealed, deviceKey, `classact/keystore/${label}`);
      return plain ? JSON.parse(plain.toString('utf8')) : null;
    },
    async write(name, value) {
      const file = path.join(directory, `${name}.sealed`);
      const temp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(temp, this.seal(value, name), { mode: 0o600 });
      await fs.rename(temp, file);
    },
    async read(name) {
      try {
        return this.open(await fs.readFile(path.join(directory, `${name}.sealed`)), name);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async remove(name) {
      await fs.rm(path.join(directory, `${name}.sealed`), { force: true });
    },
  };
}
