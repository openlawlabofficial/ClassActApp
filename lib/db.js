/**
 * IndexedDB database layer for the ClassAct application.
 * Provides CRUD operations for all data stores.
 */

import { notifyLocalWrite } from './sync-hooks.js';

const DB_NAME = 'classact-db';
const DB_VERSION = 4;

/**
 * Object store names used in the database.
 */
export const STORES = {
  CAMPAIGNS: 'campaigns',
  PARTICIPANT_FILINGS: 'participantFilings',
  JOIN_FORM_RESPONSES: 'joinFormResponses',
  CAMPAIGN_SUBMISSIONS: 'campaignSubmissions',
  IMPORTS: 'imports',
  ASSETS: 'assets',
  // Pictures inserted into documents (documentImage nodes reference them by
  // id), kept apart from evidence assets.
  DOCUMENT_IMAGES: 'documentImages',
  // Frozen copies of the document versions a submission was filed with, so
  // a filing record survives later edits or deletion of the document.
  FILED_DOCUMENTS: 'filedDocuments',
};

/**
 * Opens the IndexedDB database and returns a database interface.
 * Creates object stores if they don't exist.
 * @returns {Promise<DatabaseInterface>} - Database interface object
 */
export async function openDatabase() {
  const request = indexedDB.open(DB_NAME, DB_VERSION);

  return new Promise((resolve, reject) => {
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.CAMPAIGNS)) {
        db.createObjectStore(STORES.CAMPAIGNS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.PARTICIPANT_FILINGS)) {
        db.createObjectStore(STORES.PARTICIPANT_FILINGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.JOIN_FORM_RESPONSES)) {
        db.createObjectStore(STORES.JOIN_FORM_RESPONSES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.CAMPAIGN_SUBMISSIONS)) {
        db.createObjectStore(STORES.CAMPAIGN_SUBMISSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.IMPORTS)) {
        db.createObjectStore(STORES.IMPORTS, { keyPath: 'importedAt' });
      }
      if (!db.objectStoreNames.contains(STORES.ASSETS)) {
        db.createObjectStore(STORES.ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.DOCUMENT_IMAGES)) {
        db.createObjectStore(STORES.DOCUMENT_IMAGES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.FILED_DOCUMENTS)) {
        db.createObjectStore(STORES.FILED_DOCUMENTS, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      resolve(createDatabaseInterface(db));
    };

    request.onerror = () => reject(request.error);
  });
}

/**
 * Creates the database interface with CRUD methods.
 * @param {IDBDatabase} db - The IndexedDB database instance
 * @returns {DatabaseInterface} - Database interface object
 */
function createDatabaseInterface(db) {
  return {
    /**
     * Adds multiple records to a store.
     * @param {string} store - Store name
     * @param {object[]} records - Records to add
     * @returns {Promise<void>}
     */
    addRecords: (store, records) => addRecords(db, store, records).then(() => notifyLocalWrite(store, records.map((record) => record.id))),

    /**
     * Adds a single record to a store.
     * @param {string} store - Store name
     * @param {object} record - Record to add
     * @returns {Promise<void>}
     */
    addRecord: (store, record) => addRecord(db, store, record).then(() => notifyLocalWrite(store, [record.id])),

    /**
     * Gets one record by key, or null.
     * @param {string} store - Store name
     * @param {string} key - Record key
     * @returns {Promise<object|null>}
     */
    getRecord: (store, key) => getRecord(db, store, key),

    /**
     * Gets all records from a store.
     * @param {string} store - Store name
     * @returns {Promise<object[]>}
     */
    getAll: (store) => getAll(db, store),

    /**
     * Deletes records by keys from a store.
     * @param {string} store - Store name
     * @param {string[]} keys - Keys to delete
     * @returns {Promise<void>}
     */
    deleteRecords: (store, keys) => deleteRecords(db, store, keys).then(() => notifyLocalWrite(store, keys || [])),

    /**
     * Adds an import record.
     * @param {object} entry - Import entry
     * @returns {Promise<void>}
     */
    addImport: (entry) => addRecord(db, STORES.IMPORTS, entry),

    /** Adds missing sample rows and their import history in one transaction. */
    addMissingSampleData: (batches) => addMissingSampleData(db, batches).then((counts) => {
      for (const batch of batches) notifyLocalWrite(batch.type, batch.records.map((record) => record.id));
      return counts;
    }),

    /**
     * Gets all import records.
     * @returns {Promise<object[]>}
     */
    getImports: () => getAll(db, STORES.IMPORTS),
  };
}

function addMissingSampleData(db, batches) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.IMPORTS, ...batches.map((batch) => batch.type)], 'readwrite');
    const imports = tx.objectStore(STORES.IMPORTS);
    const counts = {};
    tx.oncomplete = () => resolve(counts);
    tx.onabort = () => reject(tx.error);

    const importKeys = imports.getAllKeys();
    importKeys.onsuccess = () => {
      const timestamps = new Set(importKeys.result);
      let time = Date.now();
      for (const { type, filename, typeLabel, records } of batches) {
        const store = tx.objectStore(type);
        const existingKeys = store.getAllKeys();
        existingKeys.onsuccess = () => {
          const existingIds = new Set(existingKeys.result);
          const missing = records.filter((record) => !existingIds.has(record.id));
          counts[type] = missing.length;
          if (!missing.length) return;

          let importedAt = new Date(time++).toISOString();
          while (timestamps.has(importedAt)) importedAt = new Date(time++).toISOString();
          timestamps.add(importedAt);
          for (const record of missing) store.add({ ...record, importBatchId: importedAt });

          const campaignId = missing[0].campaign_id;
          imports.add({
            filename, type, typeLabel, count: missing.length, importedAt,
            campaignId: campaignId && missing.every((record) => record.campaign_id === campaignId) ? campaignId : null,
          });
        };
      }
    };
  });
}

/**
 * Adds multiple records to a store using put (upsert).
 * @param {IDBDatabase} db - Database instance
 * @param {string} storeName - Store name
 * @param {object[]} records - Records to add
 * @returns {Promise<void>}
 */
function addRecords(db, storeName, records) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    records.forEach((record) => {
      store.put(record);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Adds a single record to a store using put (upsert).
 * @param {IDBDatabase} db - Database instance
 * @param {string} storeName - Store name
 * @param {object} record - Record to add
 * @returns {Promise<void>}
 */
function addRecord(db, storeName, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Deletes multiple records by keys.
 * @param {IDBDatabase} db - Database instance
 * @param {string} storeName - Store name
 * @param {string[]} keys - Keys to delete
 * @returns {Promise<void>}
 */
function deleteRecords(db, storeName, keys) {
  return new Promise((resolve, reject) => {
    if (!keys || keys.length === 0) {
      resolve();
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    keys.forEach((key) => {
      store.delete(key);
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getRecord(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Gets all records from a store.
 * @param {IDBDatabase} db - Database instance
 * @param {string} storeName - Store name
 * @returns {Promise<object[]>}
 */
function getAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}
