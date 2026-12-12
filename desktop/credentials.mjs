/**
 * Credentials the desktop app keeps for the user (today: the personal
 * CourtListener API token). Each is encrypted with the operating system's
 * credential store through Electron's safeStorage (macOS Keychain, Windows
 * DPAPI, Linux Secret Service/KWallet) and written to its own file in the
 * app's data folder. The page can save, replace and remove a credential and
 * ask whether one is saved; it can never read one back. The main process
 * adds the token to CourtListener requests itself (desktop/protocol.mjs).
 *
 * Where no credential store is available (some Linux desktops), the value
 * is kept in a file only this user account can read, and the status says
 * so. A value saved with the credential store is never silently replaced:
 * if the store later becomes unavailable, it reads as "locked" until the
 * store is back or the user saves the token again.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export const CREDENTIALS = {
  'courtlistener-token': {
    label: 'CourtListener API token',
    validate(value) {
      const token = String(value ?? '').trim();
      if (!token || /\s/.test(token) || token.length > 4096) throw new Error('Paste only your API token, without the Token prefix or spaces.');
      return token;
    },
  },
};

const FORMAT = 1;

/**
 * @param {string} directory  where the encrypted files go
 * @param {() => {kind: 'os'|'file', encrypt(text): Promise<Buffer>, decrypt(buffer): Promise<string>}} protection
 *        the current protection (called each time: the OS store can come and go)
 */
export function createCredentialStore(directory, protection) {
  const fileFor = (name) => {
    if (!Object.prototype.hasOwnProperty.call(CREDENTIALS, name)) throw new Error(`Unknown credential ${name}.`);
    return path.join(directory, `${name}.json`);
  };

  async function readEntry(name) {
    try {
      return JSON.parse(await fs.readFile(fileFor(name), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (error instanceof SyntaxError) return { damaged: true };
      throw error;
    }
  }

  return {
    /** What the page may know: whether it is saved, and how it is protected. */
    async status(name) {
      const entry = await readEntry(name);
      if (!entry) return { saved: false, protection: protection().kind };
      if (entry.damaged || entry.v !== FORMAT) return { saved: true, readable: false, protection: entry.protection || 'file' };
      let readable = true;
      try {
        await this.get(name);
      } catch {
        readable = false;
      }
      return { saved: true, readable, protection: entry.protection };
    },

    /** Main process only. */
    async get(name) {
      const entry = await readEntry(name);
      if (!entry) return null;
      if (entry.damaged || entry.v !== FORMAT) throw new Error('The saved credential is damaged.');
      const bytes = Buffer.from(entry.data, 'base64');
      if (entry.protection === 'os') {
        const current = protection();
        if (current.kind !== 'os') throw new Error('The system credential store is not available.');
        return await current.decrypt(bytes);
      }
      return bytes.toString('utf8');
    },

    async save(name, value) {
      const clean = CREDENTIALS[name] ? CREDENTIALS[name].validate(value) : fileFor(name);
      const current = protection();
      const data = current.kind === 'os' ? await current.encrypt(clean) : Buffer.from(clean, 'utf8');
      const entry = { v: FORMAT, protection: current.kind, savedAt: new Date().toISOString(), data: Buffer.from(data).toString('base64') };
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const file = fileFor(name);
      const temporary = `${file}.${process.pid}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(entry), { mode: 0o600 });
      await fs.rename(temporary, file);
      return this.status(name);
    },

    async remove(name) {
      await fs.rm(fileFor(name), { force: true });
      return this.status(name);
    },
  };
}
