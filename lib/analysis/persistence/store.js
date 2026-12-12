/**
 * Saved analyses, snapshots, collections (dashboards) and discovery history.
 *
 * A saved analysis keeps the full request that produced it — data source and
 * population, characteristics, filters and directives, methods and
 * parameters, budget and seed, visualisation settings — together with the
 * provenance of its latest result (data version, engine and algorithm
 * versions, calculation date) and its limitations. It can therefore be:
 *   live     recalculated whenever the case data changes (stale until then)
 *   frozen   kept exactly as computed, with snapshots preserving each run
 *
 * Storage stays on this device, in a separate IndexedDB database
 * (`classact-analysis`) linked to campaigns by id. Results reference
 * participants by record id only; names, emails and addresses are never
 * part of analytical results.
 */
import { ValidationError } from '../core/errors.js';
import { fingerprint } from '../core/hash.js';
import { API_VERSION, ENGINE_VERSION } from '../version.js';

export const ANALYSIS_DB_NAME = 'classact-analysis';
export const ANALYSIS_DB_VERSION = 1;
export const SAVED_SCHEMA_VERSION = 1;

const STORES = {
  analyses: { keyPath: 'id', indexes: [['campaignId', 'campaignId']] },
  snapshots: { keyPath: 'id', indexes: [['analysisId', 'analysisId'], ['campaignId', 'campaignId']] },
  collections: { keyPath: 'id', indexes: [['campaignId', 'campaignId']] },
  history: { keyPath: 'key', indexes: [['campaignId', 'campaignId']] },
};

const randomId = (prefix) => `${prefix}-${(globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)}`;
const now = () => new Date().toISOString();
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** In-memory adapter (tests, private browsing fallback). */
export function memoryAdapter() {
  const stores = Object.fromEntries(Object.keys(STORES).map((name) => [name, new Map()]));
  return {
    kind: 'memory',
    async get(store, key) {
      return clone(stores[store].get(key)) ?? null;
    },
    async put(store, value) {
      stores[store].set(value[STORES[store].keyPath], clone(value));
    },
    async delete(store, key) {
      stores[store].delete(key);
    },
    async byIndex(store, index, value) {
      return [...stores[store].values()].filter((v) => v[index] === value).map(clone);
    },
    async all(store) {
      return [...stores[store].values()].map(clone);
    },
  };
}

/** IndexedDB adapter. */
export function indexedDbAdapter({ dbName = ANALYSIS_DB_NAME, indexedDB: idb = globalThis.indexedDB } = {}) {
  if (!idb) throw new ValidationError('IndexedDB is not available in this environment.');
  let dbPromise = null;
  const open = () => {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = idb.open(dbName, ANALYSIS_DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const [name, def] of Object.entries(STORES)) {
            if (db.objectStoreNames.contains(name)) continue;
            const store = db.createObjectStore(name, { keyPath: def.keyPath });
            for (const [indexName, keyPath] of def.indexes) store.createIndex(indexName, keyPath);
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => db.close();
          resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('The analysis database is blocked by another open ClassAct tab.'));
      });
    }
    return dbPromise;
  };
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = fn(transaction.objectStore(store));
      // A missing key gives request.result === undefined, which must read as "absent".
      transaction.oncomplete = () => resolve(request && typeof request === 'object' && 'readyState' in request ? request.result : request);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  };
  return {
    kind: 'indexeddb',
    async get(store, key) {
      return (await tx(store, 'readonly', (s) => s.get(key))) ?? null;
    },
    put: (store, value) => tx(store, 'readwrite', (s) => { s.put(value); }),
    delete: (store, key) => tx(store, 'readwrite', (s) => { s.delete(key); }),
    byIndex: (store, index, value) => tx(store, 'readonly', (s) => s.index(index).getAll(value)),
    all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  };
}

/**
 * @param {object} [options]
 * @param {object} [options.adapter] - memoryAdapter() or indexedDbAdapter(); defaults to IndexedDB when available
 */
export function createAnalysisStore(options = {}) {
  const adapter = options.adapter || (globalThis.indexedDB ? indexedDbAdapter() : memoryAdapter());

  const requireAnalysis = async (id) => {
    const analysis = await adapter.get('analyses', id);
    if (!analysis) throw new ValidationError(`No saved analysis with id “${id}”.`);
    return analysis;
  };

  const store = {
    adapter: adapter.kind,

    /**
     * Saves an analysis from a request and (optionally) its result envelope.
     * @param {object} input
     * @param {string} input.title
     * @param {object} input.request - the AnalysisRequest (without dataset contents)
     * @param {object} [input.result] - the AnalysisResult envelope
     * @param {'live'|'frozen'} [input.mode='live']
     * @param {'studio'|'explore'|'cohesion'} [input.origin='studio']
     * @param {object} [input.finding] - the Explore/Cohesion finding being saved
     */
    async saveAnalysis(input) {
      if (!input?.title) throw new ValidationError('A saved analysis needs a title.');
      if (!input.request?.kind) throw new ValidationError('A saved analysis needs the request that produced it.');
      const createdAt = now();
      const provenance = input.result?.provenance || null;
      const record = {
        id: input.id || randomId('analysis'),
        kind: 'classact.savedAnalysis',
        schemaVersion: SAVED_SCHEMA_VERSION,
        apiVersion: API_VERSION,
        title: input.title,
        description: input.description || '',
        notes: input.notes || '',
        tags: input.tags || [],
        campaignId: input.campaignId ?? provenance?.dataset?.campaignId ?? null,
        datasetId: input.request.dataset,
        mode: input.mode === 'frozen' ? 'frozen' : 'live',
        origin: { environment: input.origin || 'studio', findingId: input.finding?.id ?? null },
        request: clone(input.request),
        requestFingerprint: fingerprint({ ...input.request, requestId: undefined }),
        scenario: input.scenario ? clone(input.scenario) : null,
        finding: input.finding ? clone(input.finding) : null,
        visualization: clone(input.visualization ?? input.request.params?.visualization ?? input.finding?.visualization ?? null),
        latest: input.result ? summariseResult(input.result) : null,
        result: input.result ? clone(input.result) : null,
        limitations: input.result?.limitations || [],
        stale: false,
        snapshotIds: [],
        createdAt,
        updatedAt: createdAt,
      };
      await adapter.put('analyses', record);
      if (record.mode === 'frozen' && input.result) await store.createSnapshot(record.id, input.result, { label: 'Saved' });
      return store.getAnalysis(record.id);
    },

    getAnalysis: (id) => adapter.get('analyses', id),

    async listAnalyses({ campaignId } = {}) {
      const list = campaignId ? await adapter.byIndex('analyses', 'campaignId', campaignId) : await adapter.all('analyses');
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async updateAnalysis(id, patch) {
      const analysis = await requireAnalysis(id);
      const allowed = ['title', 'description', 'notes', 'tags', 'visualization', 'mode'];
      const next = { ...analysis, updatedAt: now() };
      for (const key of allowed) if (patch[key] !== undefined) next[key] = clone(patch[key]);
      if (patch.request) {
        // Changing assumptions makes it a different analysis: keep the old result until recalculated.
        next.request = clone(patch.request);
        next.requestFingerprint = fingerprint({ ...patch.request, requestId: undefined });
        next.stale = true;
      }
      if (patch.result) {
        if (analysis.mode === 'frozen') throw new ValidationError('A frozen analysis must be saved as a new analysis or recalculated as a snapshot.');
        next.result = clone(patch.result);
        next.latest = summariseResult(patch.result);
        next.limitations = patch.result.limitations || [];
        next.stale = false;
      }
      await adapter.put('analyses', next);
      return next;
    },

    async deleteAnalysis(id) {
      const analysis = await adapter.get('analyses', id);
      if (!analysis) return;
      for (const snapshotId of analysis.snapshotIds || []) await adapter.delete('snapshots', snapshotId);
      await adapter.delete('analyses', id);
      for (const collection of await adapter.all('collections')) {
        if (collection.items.some((item) => item.analysisId === id)) {
          await adapter.put('collections', { ...collection, items: collection.items.filter((item) => item.analysisId !== id), updatedAt: now() });
        }
      }
    },

    /** Marks live analyses stale when the dataset version differs from their latest result. */
    async markStale(datasetId, dataVersion) {
      const changed = [];
      for (const analysis of await adapter.all('analyses')) {
        if (analysis.datasetId !== datasetId || analysis.mode !== 'live') continue;
        const stale = analysis.latest?.dataVersion !== dataVersion;
        if (stale !== analysis.stale) {
          await adapter.put('analyses', { ...analysis, stale });
          changed.push(analysis.id);
        }
      }
      return changed;
    },

    /**
     * Recalculates a saved analysis with an engine (dataset already loaded).
     * Live analyses take the new result; frozen ones keep their result and
     * gain a snapshot, so earlier results are never overwritten.
     * @returns {Promise<{analysis: object, result: object, comparison: object|null}>}
     */
    async recalculate(id, engine, { onProgress, signal, request: override } = {}) {
      const analysis = await requireAnalysis(id);
      const request = override ? { ...analysis.request, ...override } : analysis.request;
      const result = await engine.run(request, { onProgress, signal });
      const comparison = analysis.result ? compareResults(analysis.result, result) : null;
      let next;
      if (analysis.mode === 'frozen') {
        await store.createSnapshot(id, result, { label: 'Recalculated' });
        next = await adapter.get('analyses', id);
      } else {
        next = { ...analysis, result: clone(result), latest: summariseResult(result), limitations: result.limitations || [], stale: false, updatedAt: now() };
        await adapter.put('analyses', next);
      }
      return { analysis: next, result, comparison };
    },

    /** Freezes a result as an immutable snapshot of the analysis. */
    async createSnapshot(analysisId, result, { label } = {}) {
      const analysis = await requireAnalysis(analysisId);
      const snapshot = {
        id: randomId('snapshot'),
        analysisId,
        campaignId: analysis.campaignId,
        label: label || 'Snapshot',
        request: clone(analysis.request),
        result: clone(result),
        summary: summariseResult(result),
        createdAt: now(),
        engineVersion: ENGINE_VERSION,
      };
      await adapter.put('snapshots', snapshot);
      await adapter.put('analyses', { ...analysis, snapshotIds: [...(analysis.snapshotIds || []), snapshot.id], updatedAt: now() });
      return snapshot;
    },

    getSnapshot: (id) => adapter.get('snapshots', id),

    async listSnapshots(analysisId) {
      return (await adapter.byIndex('snapshots', 'analysisId', analysisId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    /** Dashboards and collections: ordered references to saved analyses with layout hints. */
    async saveCollection(input) {
      if (!input?.title) throw new ValidationError('A collection needs a title.');
      const existing = input.id ? await adapter.get('collections', input.id) : null;
      const record = {
        id: input.id || randomId('collection'),
        kind: input.kind === 'dashboard' ? 'dashboard' : 'collection',
        title: input.title,
        description: input.description || '',
        campaignId: input.campaignId ?? null,
        items: (input.items || []).map((item) => ({ analysisId: item.analysisId, layout: item.layout || null, note: item.note || '' })),
        createdAt: existing?.createdAt || now(),
        updatedAt: now(),
      };
      for (const item of record.items) await requireAnalysis(item.analysisId);
      await adapter.put('collections', record);
      return record;
    },

    getCollection: (id) => adapter.get('collections', id),

    async listCollections({ campaignId } = {}) {
      const list = campaignId ? await adapter.byIndex('collections', 'campaignId', campaignId) : await adapter.all('collections');
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    deleteCollection: (id) => adapter.delete('collections', id),

    /**
     * Discovery history for a dataset: findings seen, saved and dismissed,
     * and the refresh round, passed to engine.discover as params.history.
     */
    async getHistory(datasetId) {
      const record = await adapter.get('history', datasetId);
      return record || { key: datasetId, campaignId: null, round: 0, seen: [], saved: [], dismissed: [], runs: [] };
    },

    /**
     * Records a discovery run (all returned findings become “seen” in that
     * round, so later rounds can tell how recently each was shown) and
     * advances the refresh round.
     */
    async recordDiscovery(datasetId, envelope, { campaignId = null } = {}) {
      const history = await store.getHistory(datasetId);
      const findings = envelope.result?.findings || [];
      const shownIn = envelope.result?.feed?.round ?? history.round;
      const seen = mergeRefs(history.seen, findings.map((f) => ({ ...refOf(f), round: shownIn })));
      const next = {
        ...history,
        campaignId: campaignId ?? history.campaignId ?? envelope.provenance?.dataset?.campaignId ?? null,
        round: (envelope.result?.feed?.nextRound ?? history.round + 1),
        seen: seen.slice(-2000),
        runs: [...history.runs, { at: now(), round: envelope.result?.feed?.round ?? history.round, findings: findings.length, dataVersion: envelope.provenance?.dataset?.version ?? null }].slice(-100),
      };
      await adapter.put('history', next);
      return next;
    },

    /** Marks a finding saved or dismissed (dismissed findings are avoided in later refreshes). */
    async markFinding(datasetId, finding, status) {
      if (!['saved', 'dismissed', 'seen'].includes(status)) throw new ValidationError('Status must be saved, dismissed or seen.');
      const history = await store.getHistory(datasetId);
      const ref = refOf(finding);
      const without = (list) => list.filter((f) => f.id !== ref.id);
      const next = {
        ...history,
        saved: status === 'saved' ? mergeRefs(without(history.saved), [ref]) : without(history.saved),
        dismissed: status === 'dismissed' ? mergeRefs(without(history.dismissed), [ref]) : without(history.dismissed),
        seen: mergeRefs(history.seen, [ref]),
      };
      await adapter.put('history', next);
      return next;
    },

    async resetHistory(datasetId) {
      await adapter.delete('history', datasetId);
    },

    /** History in the form engine.discover expects. */
    async historyForRequest(datasetId) {
      const h = await store.getHistory(datasetId);
      return { round: h.round, seen: h.seen, saved: h.saved, dismissed: h.dismissed };
    },

    /** Removes everything linked to a campaign (call when the campaign is deleted). */
    async deleteCampaign(campaignId) {
      for (const analysis of await adapter.byIndex('analyses', 'campaignId', campaignId)) await store.deleteAnalysis(analysis.id);
      for (const collection of await adapter.byIndex('collections', 'campaignId', campaignId)) await adapter.delete('collections', collection.id);
      for (const history of await adapter.byIndex('history', 'campaignId', campaignId)) await adapter.delete('history', history.key);
      for (const snapshot of await adapter.byIndex('snapshots', 'campaignId', campaignId)) await adapter.delete('snapshots', snapshot.id);
    },
  };
  return store;
}

const refOf = (finding) => ({ id: finding.id, kind: finding.kind, fields: finding.fields || [], title: finding.title || '' });

/** Adds or updates references, keeping what is already known (such as the round shown) and moving updated ones to the end. */
function mergeRefs(existing, added) {
  const map = new Map(existing.map((r) => [r.id, r]));
  for (const r of added) {
    const previous = map.get(r.id);
    map.delete(r.id);
    map.set(r.id, { ...previous, ...r });
  }
  return [...map.values()];
}

/** The essentials of a result envelope, for lists and staleness checks. */
export function summariseResult(envelope) {
  return {
    kind: envelope.kind,
    status: envelope.status,
    dataVersion: envelope.provenance?.dataset?.version ?? null,
    rowCount: envelope.provenance?.dataset?.rowCount ?? null,
    computedAt: envelope.provenance?.computedAt ?? null,
    engine: envelope.provenance?.engine ?? null,
    backend: envelope.provenance?.backend ?? null,
    algorithms: envelope.provenance?.algorithms ?? {},
    fingerprint: envelope.fingerprint ?? null,
  };
}

/**
 * Compares two results of the same analysis: whether the data or engine
 * changed, and how headline measures moved.
 */
export function compareResults(before, after) {
  const pick = (env) => {
    const r = env.result || {};
    const out = {};
    if (r.metrics) for (const [k, v] of Object.entries(r.metrics)) out[`metrics.${k}`] = v?.value ?? null;
    if (r.composite) out['composite'] = r.composite.value;
    if (r.findings) out['findings'] = r.findings.length;
    if (r.population) out['population'] = r.population.count;
    if (r.finding?.test) {
      out['finding.p'] = r.finding.test.p;
      out['finding.effect'] = r.finding.test.effect;
    }
    if (r.reproduced !== undefined) out['finding.reproduced'] = r.reproduced;
    return out;
  };
  const a = pick(before);
  const b = pick(after);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return {
    dataChanged: before.provenance?.dataset?.version !== after.provenance?.dataset?.version,
    engineChanged: before.provenance?.engine?.version !== after.provenance?.engine?.version,
    algorithmsChanged: JSON.stringify(before.provenance?.algorithms) !== JSON.stringify(after.provenance?.algorithms),
    sameRequest: before.fingerprint === after.fingerprint,
    measures: keys.map((key) => ({ key, before: a[key] ?? null, after: b[key] ?? null, changed: a[key] !== b[key] })),
  };
}
