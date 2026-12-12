/**
 * Shared preparation for every operation: resolves the population and the
 * fields under analysis, and builds (and caches) the reusable intermediate
 * structures — itemisations, analysis variables, Gower features and
 * distance matrices — keyed by data version and parameters, so Explore,
 * Class Cohesion and Data Studio reuse each other's work.
 */
import { fingerprint } from '../core/hash.js';
import { resolveDirectives } from '../data/directives.js';
import { resolvePopulation } from '../data/filter.js';
import { itemize, itemsConflict } from '../data/itemize.js';
import { dataQuality } from '../data/quality.js';
import { buildVariables } from '../interactions/variables.js';
import { buildGowerFeatures } from '../distance/gower.js';
import { gowerMatrix } from '../distance/matrix.js';

/** A small LRU cache with an approximate size budget. */
export class IntermediateCache {
  constructor({ maxEntries = 48 } = {}) {
    this.maxEntries = maxEntries;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(key, build) {
    if (this.map.has(key)) {
      const value = this.map.get(key);
      this.map.delete(key);
      this.map.set(key, value);
      this.hits += 1;
      return value;
    }
    this.misses += 1;
    const value = build();
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value);
    return value;
  }

  /** Drops entries for datasets other than the given versions. */
  retain(versions) {
    const keep = new Set(versions);
    for (const key of [...this.map.keys()]) {
      const version = key.split('|')[0];
      if (!keep.has(version)) this.map.delete(key);
    }
  }

  clear() {
    this.map.clear();
  }

  stats() {
    return { entries: this.map.size, hits: this.hits, misses: this.misses };
  }
}

/**
 * @param {object} dataset
 * @param {object} request - { population, directives }
 * @param {import('../core/context.js').ExecutionContext} ctx
 * @param {{roles?: string[]}} [defaults]
 */
export function prepare(dataset, request, ctx, defaults = {}) {
  const cache = ctx.cache || new IntermediateCache();
  const resolved = resolveDirectives(dataset, request.directives || {}, defaults);
  for (const warning of resolved.warnings) ctx.warn(warning);
  const rows = resolvePopulation(dataset, request.population);
  const fieldKeys = resolved.fields.map((f) => f.key);
  const baseKey = `${dataset.version}|${fingerprint({ rows: request.population || null, fields: fieldKeys })}`;

  const prepared = {
    dataset,
    rows,
    n: rows.length,
    fields: resolved.fields,
    resolved,
    fieldByKey: new Map(dataset.fields.map((f) => [f.key, f])),
    quality: dataQuality(dataset, resolved.fields, rows),
    cacheKey: baseKey,
    conflicts: (a, b) => itemsConflict(a, b),

    /** Itemisation of the population (optionally a subset of positions). */
    itemization(options = {}) {
      const opts = { maxItemsPerField: ctx.budget.maxItemsPerField, ...options };
      const key = `${baseKey}|items|${fingerprint({ ...opts, rows: options.rows ? fingerprint(options.rows) : null })}`;
      return cache.get(key, () => itemize(dataset, resolved.fields, { ...opts, rows: options.rows || rows }));
    },

    variables(options = {}) {
      const key = `${baseKey}|vars|${fingerprint({ ...options, rows: options.rows ? fingerprint(options.rows) : null })}`;
      return cache.get(key, () => buildVariables(dataset, resolved.fields, { ...options, rows: options.rows || rows }));
    },

    /**
     * Rows used for pairwise (O(n²)) methods: all rows, or a seeded sample
     * when the population exceeds the budget.
     */
    pairwiseRows() {
      const limit = ctx.budget.maxPairwiseRows;
      if (rows.length <= limit) return { rows, sampled: false };
      const key = `${baseKey}|pairrows|${limit}|${ctx.seed}`;
      const sample = cache.get(key, () => {
        const picks = ctx.rng('pairwise-sample').sampleIndices(rows.length, limit);
        return picks.map((p) => rows[p]);
      });
      ctx.limit('sampled', `Distance-based methods used a random sample of ${limit} of ${rows.length} participants; the rest were assigned to the nearest sampled participant.`, { rows: limit, of: rows.length });
      return { rows: sample, sampled: true };
    },

    gower(subsetRows, weights) {
      const key = `${baseKey}|gower|${fingerprint({ r: fingerprint(subsetRows), w: weights ? [...weights.entries()] : null })}`;
      return cache.get(key, () => buildGowerFeatures(dataset, resolved.fields, { rows: subsetRows, weights }));
    },

    distanceMatrix(subsetRows, weights) {
      const key = `${baseKey}|matrix|${fingerprint({ r: fingerprint(subsetRows), w: weights ? [...weights.entries()] : null })}`;
      // Provenance is recorded whether or not the matrix comes from the cache.
      ctx.uses('distance.gower');
      return cache.get(key, () => gowerMatrix(prepared.gower(subsetRows, weights), ctx));
    },
  };
  return prepared;
}

/** Row ids for row indices (links results back to participants). */
export function rowIdsOf(dataset, indices) {
  return Array.from(indices, (i) => dataset.rowIds[i]);
}
