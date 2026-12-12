// The data folder across versions: markers, snapshots, migrations, downgrades (desktop/data-layout.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BACKUPS_DIR, DATA_LAYOUT, MARKER_FILE, prepareDataDirectory } from '../../desktop/data-layout.mjs';

async function folder() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'classact-data-'));
}
const read = async (dir) => JSON.parse(await fs.readFile(path.join(dir, MARKER_FILE), 'utf8'));
const backups = async (dir) => (await fs.readdir(path.join(dir, BACKUPS_DIR)).catch(() => [])).sort();

test('a new folder is stamped and not backed up', async () => {
  const dir = await folder();
  const result = await prepareDataDirectory(dir, { appVersion: '1.0.0' });
  assert.equal(result.status, 'fresh');
  assert.equal((await read(dir)).layout, DATA_LAYOUT);
  assert.deepEqual(await backups(dir), []);
  assert.equal((await prepareDataDirectory(dir, { appVersion: '1.0.0' })).status, 'current');
});

test('a new version snapshots the databases and keys first, and keeps the data', async () => {
  const dir = await folder();
  await prepareDataDirectory(dir, { appVersion: '1.0.0' });
  await fs.mkdir(path.join(dir, 'IndexedDB', 'classact_app_0.indexeddb.leveldb'), { recursive: true });
  await fs.writeFile(path.join(dir, 'IndexedDB', 'classact_app_0.indexeddb.leveldb', '000003.log'), 'campaigns');
  await fs.mkdir(path.join(dir, 'collaboration', 'keys'), { recursive: true });
  await fs.writeFile(path.join(dir, 'collaboration', 'keys', 'identity.sealed'), 'sealed');
  await fs.mkdir(path.join(dir, 'collaboration', 'workspaces', 'w1'), { recursive: true });
  await fs.writeFile(path.join(dir, 'collaboration', 'workspaces', 'w1', 'big'), 'x');

  const result = await prepareDataDirectory(dir, { appVersion: '1.1.0', now: new Date('2026-01-02T03:04:05Z') });
  assert.equal(result.status, 'upgraded');
  const [snapshot] = await backups(dir);
  assert.match(snapshot, /^2026-01-02T03-04-05-000Z before 1\.1\.0 from 1\.0\.0$/);
  const base = path.join(dir, BACKUPS_DIR, snapshot);
  assert.equal(await fs.readFile(path.join(base, 'IndexedDB', 'classact_app_0.indexeddb.leveldb', '000003.log'), 'utf8'), 'campaigns');
  assert.equal(await fs.readFile(path.join(base, 'collaboration', 'keys', 'identity.sealed'), 'utf8'), 'sealed');
  await assert.rejects(fs.access(path.join(base, 'collaboration', 'workspaces')), 'workspace stores are not copied');
  // The live data is untouched.
  assert.equal(await fs.readFile(path.join(dir, 'IndexedDB', 'classact_app_0.indexeddb.leveldb', '000003.log'), 'utf8'), 'campaigns');
  const marker = await read(dir);
  assert.equal(marker.lastOpenedBy, '1.1.0');
  assert.equal(marker.createdBy, '1.0.0');
  assert.deepEqual(marker.history.map(({ from, to }) => [from, to]), [['1.0.0', '1.1.0']]);
});

test('only the newest snapshots are kept; large databases are left out', async () => {
  const dir = await folder();
  await prepareDataDirectory(dir, { appVersion: '1.0.0' });
  await fs.mkdir(path.join(dir, 'IndexedDB'), { recursive: true });
  await fs.writeFile(path.join(dir, 'IndexedDB', 'data'), Buffer.alloc(2048));
  await fs.mkdir(path.join(dir, 'credentials'));
  await fs.writeFile(path.join(dir, 'credentials', 'courtlistener-token.json'), '{}');
  for (const [index, version] of ['1.1.0', '1.2.0', '1.3.0', '1.4.0'].entries()) {
    await prepareDataDirectory(dir, { appVersion: version, now: new Date(Date.UTC(2026, 0, index + 1)), keep: 3, limitBytes: 1024 });
  }
  const names = await backups(dir);
  assert.equal(names.length, 3);
  assert.match(names[0], /before 1\.2\.0/);
  const newest = path.join(dir, BACKUPS_DIR, names[2]);
  await assert.rejects(fs.access(path.join(newest, 'IndexedDB')), 'over the limit: databases skipped');
  await fs.access(path.join(newest, 'credentials', 'courtlistener-token.json'));
});

test('a folder from before the layout was versioned is adopted', async () => {
  const dir = await folder();
  await fs.mkdir(path.join(dir, 'Local Storage', 'leveldb'), { recursive: true });
  await fs.writeFile(path.join(dir, 'Local Storage', 'leveldb', 'CURRENT'), 'MANIFEST-1');
  const result = await prepareDataDirectory(dir, { appVersion: '1.0.0' });
  assert.equal(result.status, 'upgraded');
  assert.equal((await read(dir)).layout, DATA_LAYOUT);
  assert.equal((await backups(dir)).length, 1);
});

test('a folder from a newer layout is refused and left untouched', async () => {
  const dir = await folder();
  const marker = { layout: DATA_LAYOUT + 1, lastOpenedBy: '9.0.0', history: [] };
  await fs.writeFile(path.join(dir, MARKER_FILE), JSON.stringify(marker));
  const result = await prepareDataDirectory(dir, { appVersion: '1.0.0' });
  assert.equal(result.status, 'too-new');
  assert.deepEqual(await read(dir), marker);
  assert.deepEqual(await backups(dir), []);
});
