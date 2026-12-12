/**
 * ClassAct analytical engine — public interface for Data Studio, Explore and
 * Class Cohesion. Everything computes on the user's device: in a Web Worker
 * by default, inline where workers are unavailable, or in a native local
 * engine speaking the same protocol. See docs/analysis/README.md.
 *
 * Typical use:
 *
 *   import { createAnalysisEngine, buildCaseDataset, createAnalysisStore, toEChartsOption } from './lib/analysis/index.js';
 *
 *   const engine = createAnalysisEngine();
 *   const store = createAnalysisStore();
 *   const dataset = buildCaseDataset({ campaign, participantFilings, joinFormResponses, assets, deadlines, submissions });
 *   await engine.loadDataset(dataset);
 *   const history = await store.historyForRequest(dataset.id);
 *   const feed = await engine.discover({ dataset: dataset.id, params: { history } }, { onProgress, signal });
 *   await store.recordDiscovery(dataset.id, feed);
 *   chart.setOption(toEChartsOption(feed.result.findings[0].visualization));
 */

export { API_VERSION, ENGINE_NAME, ENGINE_VERSION, ALGORITHMS } from './version.js';

// Engine and backends
export { createAnalysisEngine, createInlineBackend, createWorkerBackend, createNativeBackend } from './runtime/client.js';
export { createExecutor } from './runtime/executor.js';
export { REQUEST_KINDS, KIND_PARAMS, normaliseRequest, requestFingerprint } from './runtime/protocol.js';
export { AnalysisError, CancelledError, ValidationError } from './core/errors.js';
export { BUDGET_PRESETS, resolveBudget } from './core/budget.js';

// Data
export { buildDataset, datasetVersion, subsetDataset, formatValue } from './data/dataset.js';
export { buildCaseDataset, CASE_FIELD_LABELS } from './data/case-dataset.js';
export { FILTER_OPS, filterRows } from './data/filter.js';
export { resolveDirectives, normaliseDirectives } from './data/directives.js';

// Analyses (for direct, synchronous use in tools and tests)
export { STUDIO_TYPES } from './studio/run.js';
export { FINDING_KINDS, CAUSATION_CAVEAT, LEGAL_CAVEAT } from './discovery/finding.js';
export { DEFAULT_COMPOSITE_WEIGHTS } from './cohesion/cohesion.js';
export { certificationIndicators } from './cohesion/certification.js';
export { PROJECTION_CAVEAT } from './projection/projection.js';

// Persistence
export { createAnalysisStore, memoryAdapter, indexedDbAdapter, compareResults, summariseResult, ANALYSIS_DB_NAME } from './persistence/store.js';

// Visualisation
export { VIZ_TYPES } from './viz/spec.js';
export { toEChartsOption } from './viz/echarts.js';
