/**
 * The analysis request/result protocol shared by every backend — the
 * in-browser worker, inline execution and a future native local engine.
 * Requests and results are plain JSON so they can cross a worker boundary,
 * an HTTP connection to a local service, or be stored with a saved analysis.
 *
 * AnalysisRequest
 *   {
 *     apiVersion: 1,
 *     kind: 'dataset.profile' | 'explore.discover' | 'explore.recompute' |
 *           'cohesion.analyze' | 'cohesion.bridge' | 'studio.run',
 *     dataset: string,               id of a dataset loaded into the engine
 *     population?: { filter?, rowIds?, excludeRowIds? },
 *     directives?: { include?, exclude?, require?, prioritise?, targets?, roles? },
 *     params?: object,               kind-specific (see KIND_PARAMS)
 *     budget?: 'quick' | 'deep' | { mode, timeLimitMs, ... },
 *     seed?: string | number,
 *     requestId?: string
 *   }
 *
 * AnalysisResult (envelope)
 *   {
 *     apiVersion, kind, requestId, fingerprint,
 *     status: 'complete' | 'partial',   partial = truncated by budget or approximate
 *     result,                           kind-specific payload
 *     provenance: { engine, backend, algorithms, seed, budget, parameters, directives,
 *                   population, dataset: { id, version, rowCount }, computedAt, durationMs },
 *     completeness: { complete, approximate, sampled, truncated[], notes[] },
 *     warnings: string[],
 *     limitations: string[]
 *   }
 */
import { ValidationError } from '../core/errors.js';
import { fingerprint } from '../core/hash.js';
import { BUDGET_PRESETS, resolveBudget } from '../core/budget.js';
import { normaliseDirectives } from '../data/directives.js';
import { ALGORITHMS, API_VERSION, ENGINE_NAME, ENGINE_VERSION, algorithmVersions } from '../version.js';

export const REQUEST_KINDS = [
  'dataset.profile',
  'explore.discover',
  'explore.recompute',
  'cohesion.analyze',
  'cohesion.bridge',
  'studio.run',
];

/** Documented parameters per kind (for validation and the native contract). */
export const KIND_PARAMS = {
  'dataset.profile': [],
  'explore.discover': ['history', 'maxFindings', 'generators', 'includeSeen', 'simpleShare'],
  'explore.recompute': ['findingId', 'generator', 'generators', 'history'],
  'cohesion.analyze': ['options'],
  'cohesion.bridge': ['rowId', 'options'],
  'studio.run': ['analysis', 'visualization', 'queryBackend'],
};

/** Validates a request and fills defaults. Throws ValidationError. */
export function normaliseRequest(request) {
  if (!request || typeof request !== 'object') throw new ValidationError('A request object is required.');
  const apiVersion = request.apiVersion ?? API_VERSION;
  if (apiVersion !== API_VERSION) throw new ValidationError(`Unsupported apiVersion ${apiVersion}; this engine speaks ${API_VERSION}.`);
  if (!REQUEST_KINDS.includes(request.kind)) throw new ValidationError(`Unknown request kind “${request.kind}”. Expected one of ${REQUEST_KINDS.join(', ')}.`);
  if (typeof request.dataset !== 'string' || !request.dataset) throw new ValidationError('Request needs the id of a loaded dataset.');
  if (request.budget !== undefined && typeof request.budget === 'string' && !BUDGET_PRESETS[request.budget]) {
    throw new ValidationError(`Unknown budget “${request.budget}”; use “quick”, “deep” or an object.`);
  }
  const params = request.params || {};
  const unknown = Object.keys(params).filter((key) => !KIND_PARAMS[request.kind].includes(key));
  if (unknown.length) throw new ValidationError(`Unknown parameter(s) for ${request.kind}: ${unknown.join(', ')}.`);
  if (request.kind === 'cohesion.bridge' && !params.rowId) throw new ValidationError('cohesion.bridge needs params.rowId.');
  if (request.kind === 'studio.run' && !params.analysis?.type) throw new ValidationError('studio.run needs params.analysis with a type.');
  if (request.kind === 'explore.recompute' && !params.findingId) throw new ValidationError('explore.recompute needs params.findingId.');
  return {
    apiVersion,
    kind: request.kind,
    dataset: request.dataset,
    population: request.population || null,
    directives: normaliseDirectives(request.directives || {}),
    params,
    budget: resolveBudget(request.budget),
    seed: request.seed ?? 'classact',
    requestId: request.requestId || null,
  };
}

/** Identity of a request's analytical content (excludes requestId). */
export function requestFingerprint(normalised) {
  const { requestId, ...rest } = normalised;
  return fingerprint(rest);
}

const LIMITATIONS = {
  'explore.discover': [
    'Automatic exploration tests many combinations; some patterns will be coincidental. Findings marked “lead” are not statistically supported.',
    'Associations and patterns do not show causation.',
  ],
  'explore.recompute': ['Associations and patterns do not show causation.'],
  'cohesion.analyze': [
    'Statistical cohesion is not a legal standard and does not decide whether certification requirements are met.',
    'Groups and outliers depend on the characteristics included and their weights.',
  ],
  'cohesion.bridge': ['Similarity measures compare recorded characteristics only; missing information is skipped, not treated as a difference.'],
  'studio.run': [],
  'dataset.profile': [],
};

/** Wraps a result with provenance, completeness and limitations. */
export function createEnvelope({ request, dataset, result, ctx, backend, startedAt }) {
  const completeness = ctx.completeness;
  const limitations = [...(LIMITATIONS[request.kind] || [])];
  if (completeness.sampled) limitations.push(completeness.sampled.message);
  for (const t of completeness.truncated) limitations.push(t.message);
  return {
    apiVersion: API_VERSION,
    kind: request.kind,
    requestId: request.requestId,
    fingerprint: requestFingerprint(request),
    status: completeness.complete && !completeness.approximate ? 'complete' : 'partial',
    result,
    provenance: {
      engine: { name: ENGINE_NAME, version: ENGINE_VERSION },
      backend,
      algorithms: algorithmVersions([...ctx.algorithms].sort()),
      seed: request.seed,
      budget: request.budget,
      parameters: request.params,
      directives: request.directives,
      population: request.population,
      dataset: { id: dataset.id, version: dataset.version, rowCount: dataset.rowCount, name: dataset.name, campaignId: dataset.meta?.campaignId ?? null },
      computedAt: new Date().toISOString(),
      durationMs: Math.round(ctx.elapsedMs ? ctx.elapsedMs() : Date.now() - startedAt),
    },
    completeness,
    warnings: ctx.warnings,
    limitations,
  };
}

/**
 * Makes a value safe for JSON and structured clone: typed arrays become
 * arrays, BitSets become row-index arrays, non-finite numbers become null
 * with the original kept as a string where meaningful.
 */
export function toPlain(value, depth = 0) {
  if (depth > 60) return null;
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : value === Infinity ? 'Infinity' : value === -Infinity ? '-Infinity' : null;
  if (typeof value !== 'object') return typeof value === 'function' ? undefined : value;
  if (ArrayBuffer.isView(value)) return Array.from(value, (v) => toPlain(v, depth + 1));
  if (Array.isArray(value)) return value.map((v) => toPlain(v, depth + 1));
  if (value.words instanceof Uint32Array && typeof value.toArray === 'function') return value.toArray();
  if (value instanceof Map) return Object.fromEntries([...value.entries()].map(([k, v]) => [k, toPlain(v, depth + 1)]));
  if (value instanceof Set) return [...value].map((v) => toPlain(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    if (typeof v === 'function') continue;
    const plain = toPlain(v, depth + 1);
    if (plain !== undefined) out[key] = plain;
  }
  return out;
}

/** Engine capabilities, as reported by every backend. */
export function capabilities(backend, extra = {}) {
  return {
    apiVersion: API_VERSION,
    engine: { name: ENGINE_NAME, version: ENGINE_VERSION },
    backend,
    kinds: REQUEST_KINDS,
    params: KIND_PARAMS,
    budgets: Object.keys(BUDGET_PRESETS),
    algorithms: algorithmVersions(Object.keys(ALGORITHMS)),
    ...extra,
  };
}
