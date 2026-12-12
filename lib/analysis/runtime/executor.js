/**
 * The executor: holds loaded datasets and reusable intermediate results,
 * and runs analysis requests. The same executor runs inside the Web Worker,
 * inline (tests, fallback) and behind the reference native service, so every
 * backend produces identical results for identical requests.
 */
import { ExecutionContext } from '../core/context.js';
import { AnalysisError, ValidationError } from '../core/errors.js';
import { fingerprint } from '../core/hash.js';
import { assertDataset } from '../data/dataset.js';
import { dataQuality } from '../data/quality.js';
import { resolveDirectives } from '../data/directives.js';
import { IntermediateCache } from '../operations/prepare.js';
import { discover } from '../discovery/discover.js';
import { analyzeCohesion, cohesionBridge } from '../cohesion/cohesion.js';
import { runStudio } from '../studio/run.js';
import { JsQueryBackend } from '../studio/query.js';
import { DuckDbQueryBackend } from '../studio/duckdb.js';
import { GENERATORS } from '../discovery/generators.js';
import { capabilities, createEnvelope, normaliseRequest, requestFingerprint, toPlain } from './protocol.js';

/**
 * @param {object} [options]
 * @param {string} [options.backendName='inline']
 * @param {() => Promise<object>} [options.duckdbLoader] - enables the DuckDB query backend
 * @param {number} [options.duckdbThreshold=20000] - rows above which 'auto' uses DuckDB
 */
export function createExecutor(options = {}) {
  const backendName = options.backendName || 'inline';
  const datasets = new Map();
  const cache = new IntermediateCache({ maxEntries: options.maxCacheEntries ?? 64 });
  const cohesionStates = new Map();
  const js = new JsQueryBackend();
  const duckdb = options.duckdbLoader ? new DuckDbQueryBackend(options.duckdbLoader) : null;
  const duckdbThreshold = options.duckdbThreshold ?? 20000;

  const pickQueryBackend = (preference, dataset) => {
    if (preference === 'duckdb') {
      if (!duckdb) throw new AnalysisError('backend_unavailable', 'DuckDB is not available in this engine.');
      return duckdb;
    }
    if (preference === 'auto' && duckdb && dataset.rowCount >= duckdbThreshold) return duckdb;
    return js;
  };

  const rememberCohesion = (key, state) => {
    cohesionStates.delete(key);
    cohesionStates.set(key, state);
    while (cohesionStates.size > 3) cohesionStates.delete(cohesionStates.keys().next().value);
  };

  const handlers = {
    async 'dataset.profile'(dataset, request, ctx) {
      const resolved = resolveDirectives(dataset, request.directives, { roles: ['attribute', 'process'] });
      const summary = await runStudio(dataset, { population: request.population, analysis: { type: 'summary', fields: dataset.fields.filter((f) => f.type !== 'text' && f.role !== 'pii' && f.role !== 'identifier').map((f) => f.key) } }, ctx);
      return {
        dataset: { id: dataset.id, name: dataset.name, version: dataset.version, rowCount: dataset.rowCount, meta: dataset.meta },
        fields: dataset.fields.map((f) => ({
          key: f.key, label: f.label, type: f.type, role: f.role, source: f.source, derivedFrom: f.derivedFrom, derivation: f.derivation,
          eligible: f.eligible, eligibilityReason: f.eligibilityReason || null, reliability: f.reliability, completeness: f.completeness,
          distinct: f.distinct, constant: f.constant, categories: f.categories ? f.categories.slice(0, 20) : null, order: f.order || null, note: f.note || null,
          datePrecision: f.datePrecision || null, valueType: f.valueType || null, format: f.format || null, unit: f.unit || null,
          currency: f.currency || null, symbol: f.symbol || null, origin: f.origin || null,
        })),
        analysed: resolved.fields.map((f) => f.key),
        excluded: resolved.excluded,
        summaries: summary.fields,
        dataQuality: dataQuality(dataset, resolved.fields),
      };
    },

    async 'explore.discover'(dataset, request, ctx) {
      return discover(dataset, { population: request.population, directives: request.directives, ...request.params }, ctx);
    },

    async 'explore.recompute'(dataset, request, ctx) {
      const { findingId, generator } = request.params;
      const generators = request.params.generators || (generator ? [generator] : GENERATORS.map((g) => g.key));
      const res = await discover(dataset, {
        population: request.population,
        directives: request.directives,
        history: request.params.history || {},
        generators,
        includeSeen: true,
        maxFindings: 10000,
      }, ctx);
      const finding = res.findings.find((f) => f.id === findingId) || null;
      return {
        findingId,
        reproduced: Boolean(finding),
        finding,
        note: finding ? null : 'This finding does not appear under the current data and settings: it may no longer meet the thresholds, or the characteristics involved have changed.',
      };
    },

    async 'cohesion.analyze'(dataset, request, ctx) {
      const key = cohesionKey(dataset, request);
      const { report, state } = await analyzeCohesion(dataset, { population: request.population, directives: request.directives, options: request.params.options }, ctx);
      if (state) rememberCohesion(key, { state, completeness: structuredCopy(ctx.completeness), algorithms: [...ctx.algorithms] });
      return report;
    },

    async 'cohesion.bridge'(dataset, request, ctx) {
      const key = cohesionKey(dataset, request);
      let entry = cohesionStates.get(key);
      if (!entry) {
        const { state } = await analyzeCohesion(dataset, { population: request.population, directives: request.directives, options: request.params.options }, ctx);
        if (!state) throw new ValidationError('Too few participants for a cohesion analysis.');
        entry = { state, completeness: structuredCopy(ctx.completeness), algorithms: [...ctx.algorithms] };
        rememberCohesion(key, entry);
      } else {
        // Carry the provenance of the cohesion run the bridge builds on.
        for (const name of entry.algorithms) ctx.uses(name);
        if (entry.completeness.sampled) ctx.limit('sampled', entry.completeness.sampled.message, entry.completeness.sampled);
      }
      ctx.uses('distance.gower');
      return cohesionBridge(entry.state, request.params.rowId, ctx);
    },

    async 'studio.run'(dataset, request, ctx) {
      const preference = request.params.queryBackend || 'js';
      let queryBackend = pickQueryBackend(preference, dataset);
      if (queryBackend === duckdb) {
        try {
          await duckdb.load(dataset);
          ctx.uses('studio.duckdb');
        } catch (error) {
          if (preference !== 'auto') throw error;
          ctx.warn(`DuckDB was unavailable (${error.message}); the JavaScript query engine was used instead.`);
          queryBackend = js;
        }
      }
      return runStudio(dataset, {
        population: request.population,
        directives: request.directives,
        analysis: request.params.analysis,
        visualization: request.params.visualization,
      }, ctx, { queryBackend });
    },
  };

  return {
    backendName,

    describe() {
      return capabilities(backendName, {
        queryBackends: ['js', ...(duckdb ? ['duckdb'] : [])],
        datasets: [...datasets.values()].map((d) => ({ id: d.id, version: d.version, rowCount: d.rowCount })),
        cache: cache.stats(),
      });
    },

    loadDataset(dataset) {
      assertDataset(dataset);
      const previous = datasets.get(dataset.id);
      datasets.set(dataset.id, dataset);
      if (previous && previous.version !== dataset.version) {
        cache.retain([...datasets.values()].map((d) => d.version));
        for (const key of [...cohesionStates.keys()]) if (key.startsWith(`${previous.version}|`)) cohesionStates.delete(key);
      }
      return { id: dataset.id, version: dataset.version, rowCount: dataset.rowCount, fields: dataset.fields.length };
    },

    unloadDataset(id) {
      datasets.delete(id);
      cache.retain([...datasets.values()].map((d) => d.version));
    },

    hasDataset(id, version) {
      const d = datasets.get(id);
      return Boolean(d && (!version || d.version === version));
    },

    clearCache() {
      cache.clear();
      cohesionStates.clear();
    },

    /**
     * @param {object} rawRequest
     * @param {object} [runOptions]
     * @param {(p: object) => void} [runOptions.onProgress]
     * @param {{aborted: boolean}} [runOptions.signal]
     * @param {Int32Array} [runOptions.cancelFlag]
     */
    async execute(rawRequest, runOptions = {}) {
      const startedAt = Date.now();
      const request = normaliseRequest(rawRequest);
      const dataset = datasets.get(request.dataset);
      if (!dataset) throw new AnalysisError('dataset_not_loaded', `Dataset “${request.dataset}” is not loaded in this engine.`);
      const ctx = new ExecutionContext({
        signal: runOptions.signal,
        cancelFlag: runOptions.cancelFlag,
        onProgress: runOptions.onProgress,
        budget: request.budget,
        seed: `${request.seed}`,
        cache,
      });
      ctx.check();
      const result = await handlers[request.kind](dataset, request, ctx);
      ctx.check();
      return toPlain(createEnvelope({ request, dataset, result, ctx, backend: backendName, startedAt }));
    },

    requestFingerprint: (raw) => requestFingerprint(normaliseRequest(raw)),
  };
}

function cohesionKey(dataset, request) {
  return `${dataset.version}|${fingerprint({ p: request.population, d: request.directives, o: request.params.options || null, b: request.budget, s: request.seed })}`;
}

function structuredCopy(value) {
  return JSON.parse(JSON.stringify(value));
}
