/**
 * What this device knows about shared records, kept apart from the app's
 * own data (IndexedDB database `classact-collab`): for each shared record,
 * which shared changes its local copy reflects (so the next change can say
 * what its author had seen), the shared documents' Yjs state, and changes
 * waiting to be handed to the runtime.
 *
 * Losing this database loses no data: the next connection compares every
 * shared record again.
 */
const DB_NAME = 'classact-collab';
const DB_VERSION = 1;

function request(value) {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}

export async function openMetaStore(indexedDB = globalThis.indexedDB) {
  const open = indexedDB.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' }).createIndex('ws', 'ws');
    if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'key' }).createIndex('ws', 'ws');
    if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true }).createIndex('ws', 'ws');
  };
  const db = await request(open);

  const run = (store, mode, action) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    let result;
    Promise.resolve(action(tx.objectStore(store))).then((value) => { result = value; }, reject);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

  return {
    get: (store, key) => run(store, 'readonly', (os) => request(os.get(key))),
    put: (store, value) => run(store, 'readwrite', (os) => request(os.put(value))),
    putMany: (store, values) => run(store, 'readwrite', (os) => Promise.all(values.map((value) => request(os.put(value))))),
    delete: (store, key) => run(store, 'readwrite', (os) => request(os.delete(key))),
    deleteMany: (store, keys) => run(store, 'readwrite', (os) => Promise.all(keys.map((key) => request(os.delete(key))))),
    byWorkspace: (store, ws) => run(store, 'readonly', (os) => request(os.index('ws').getAll(ws))),
    async clearWorkspace(ws) {
      for (const store of ['records', 'docs', 'outbox']) {
        const keys = await run(store, 'readonly', (os) => request(os.index('ws').getAllKeys(ws)));
        await run(store, 'readwrite', (os) => Promise.all(keys.map((key) => request(os.delete(key)))));
      }
    },
  };
}

export const recordKey = (ws, collection, id) => `${ws}|${collection}/${id}`;
export const docKey = (ws, docId) => `${ws}|${docId}`;
