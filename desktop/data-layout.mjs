/**
 * The desktop app's data folder and how it is carried from one version of
 * the app to the next.
 *
 *   <data folder>/
 *     classact-data.json   layout version and which app versions used it
 *     IndexedDB/, Local Storage/ …   the page's own data (Chromium)
 *     collaboration/       the collaboration runtime: sealed identity and
 *                          keys (keys/), workspaces' encrypted stores
 *     credentials/         saved credentials, encrypted (credentials.mjs)
 *     desktop.json         window and tray preferences
 *     logs/                main.log
 *     Backups/             snapshots taken before a version change
 *
 * The folder is outside the installation, so installing, updating or
 * uninstalling the app never replaces it. Before a different app version
 * first opens it, the page's databases, the collaboration keys and the
 * credentials are copied to Backups/ (the newest three are kept), then any
 * layout migrations run. A folder written by a newer layout than this app
 * understands is left untouched and the app refuses to open it.
 *
 * Runs before Electron is ready, so nothing has the databases open yet.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export const DATA_LAYOUT = 1;
export const MARKER_FILE = 'classact-data.json';
export const BACKUPS_DIR = 'Backups';

// What a snapshot holds: the page's storage, the runtime's keys, the
// credentials and preferences. Workspace stores are not copied (they can be
// large and are replicated by the other members).
const SNAPSHOT_ENTRIES = ['IndexedDB', 'Local Storage', 'WebStorage', path.join('collaboration', 'keys'), 'credentials', 'desktop.json', MARKER_FILE];
const CONTENT_HINTS = ['IndexedDB', 'Local Storage', 'collaboration', 'credentials'];

/**
 * Layout migrations, keyed by the layout they produce. Each receives the
 * data folder and must be safe to run again if it was interrupted.
 */
export const MIGRATIONS = {
  // 0 → 1: folders from builds before the layout was versioned. The
  // locations are unchanged; the folder only gains its marker.
  1: async () => {},
};

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function sizeOf(target) {
  let stat;
  try {
    stat = await fs.lstat(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of await fs.readdir(target)) total += await sizeOf(path.join(target, entry));
  return total;
}

async function readMarker(dir) {
  try {
    const marker = JSON.parse(await fs.readFile(path.join(dir, MARKER_FILE), 'utf8'));
    return marker && typeof marker === 'object' ? marker : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    // A damaged marker is treated as an unversioned folder: snapshot, then rewrite.
    return { layout: 0, damaged: true };
  }
}

async function writeMarker(dir, marker) {
  const file = path.join(dir, MARKER_FILE);
  const temporary = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temporary, file);
}

function stamp(date) {
  return date.toISOString().replace(/[:.]/g, '-');
}

/** Copies the small, irreplaceable parts of the folder into Backups/. */
export async function snapshot(dir, { reason, now = new Date(), limitBytes = 1024 ** 3, keep = 3, log = () => {} }) {
  const target = path.join(dir, BACKUPS_DIR, `${stamp(now)} ${reason}`.replace(/[^\w .-]/g, '_'));
  const present = [];
  for (const entry of SNAPSHOT_ENTRIES) if (await exists(path.join(dir, entry))) present.push(entry);
  if (!present.length) return null;
  let total = 0;
  for (const entry of present) total += await sizeOf(path.join(dir, entry));
  const skipped = [];
  await fs.mkdir(target, { recursive: true, mode: 0o700 });
  for (const entry of present) {
    // Over the limit, keep only the keys, credentials and preferences.
    if (total > limitBytes && ['IndexedDB', 'Local Storage', 'WebStorage'].includes(entry)) {
      skipped.push(entry);
      continue;
    }
    await fs.mkdir(path.dirname(path.join(target, entry)), { recursive: true });
    await fs.cp(path.join(dir, entry), path.join(target, entry), { recursive: true, preserveTimestamps: true });
  }
  if (skipped.length) log(`snapshot left out ${skipped.join(', ')} (${Math.round(total / 1024 ** 2)} MB is over the limit)`);
  await pruneSnapshots(dir, keep);
  return { path: target, skipped };
}

async function pruneSnapshots(dir, keep) {
  const root = path.join(dir, BACKUPS_DIR);
  let entries;
  try {
    entries = (await fs.readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return;
  }
  for (const name of entries.slice(0, Math.max(0, entries.length - keep))) {
    await fs.rm(path.join(root, name), { recursive: true, force: true });
  }
}

/**
 * Makes the folder ready for this app version.
 * Returns { status, marker, snapshot }: status is 'fresh', 'current',
 * 'upgraded' (version or layout changed) or 'too-new' (written by a newer
 * layout; nothing was touched).
 */
export async function prepareDataDirectory(dir, { appVersion, now = new Date(), log = () => {}, limitBytes, keep } = {}) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  let marker = await readMarker(dir);
  if (!marker) {
    let hasContent = false;
    for (const hint of CONTENT_HINTS) if (await exists(path.join(dir, hint))) hasContent = true;
    if (!hasContent) {
      marker = { layout: DATA_LAYOUT, createdBy: appVersion, createdAt: now.toISOString(), lastOpenedBy: appVersion, history: [] };
      await writeMarker(dir, marker);
      return { status: 'fresh', marker, snapshot: null };
    }
    marker = { layout: 0, createdBy: null, lastOpenedBy: null, history: [] };
  }
  const layout = Number.isInteger(marker.layout) ? marker.layout : 0;
  if (layout > DATA_LAYOUT) return { status: 'too-new', marker, snapshot: null };
  if (layout === DATA_LAYOUT && marker.lastOpenedBy === appVersion) return { status: 'current', marker, snapshot: null };

  const from = marker.lastOpenedBy || 'an earlier version';
  const backup = await snapshot(dir, { reason: `before ${appVersion} from ${from}`, now, log, limitBytes, keep });
  for (let next = layout + 1; next <= DATA_LAYOUT; next += 1) {
    log(`migrating the data folder to layout ${next}`);
    await MIGRATIONS[next](dir, { log });
  }
  const history = Array.isArray(marker.history) ? marker.history.slice(-19) : [];
  history.push({ from: marker.lastOpenedBy || null, to: appVersion, layout: DATA_LAYOUT, at: now.toISOString(), backup: backup ? path.basename(backup.path) : null });
  const next = {
    layout: DATA_LAYOUT,
    createdBy: marker.createdBy || null,
    createdAt: marker.createdAt || null,
    lastOpenedBy: appVersion,
    history,
  };
  await writeMarker(dir, next);
  return { status: 'upgraded', marker: next, snapshot: backup };
}
