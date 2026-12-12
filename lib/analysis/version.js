/**
 * Versions recorded with every analytical result so a saved analysis can say
 * exactly which code produced it. Bump an algorithm's version whenever a
 * change could alter its output for the same input and parameters.
 */

/** Version of the request/result protocol shared by every backend. */
export const API_VERSION = 1;

/** Version of the browser engine as a whole. */
export const ENGINE_VERSION = '1.3.0';

export const ENGINE_NAME = 'classact-js';

/**
 * Per-algorithm implementation versions. `reference` names the library the
 * implementation is validated against (see scripts/analysis/fixtures), which
 * is also what a native engine would run.
 */
export const ALGORITHMS = {
  // 1.1.0: campaign field definitions for custom participant fields; date precision.
  'dataset.infer': { version: '1.1.0' },
  'stats.descriptive': { version: '1.0.0', library: 'simple-statistics@8.0.0' },
  'stats.tests': { version: '1.0.1', library: 'jstat@1.9.6', reference: 'scipy.stats' },
  'stats.fdr': { version: '1.0.0', reference: 'statsmodels.stats.multitest (fdr_bh)' },
  'patterns.fpgrowth': { version: '1.0.0', reference: 'mlxtend.frequent_patterns.fpgrowth' },
  'patterns.fpmax': { version: '1.0.0', reference: 'mlxtend.frequent_patterns.fpmax' },
  'patterns.apriori': { version: '1.0.0', reference: 'mlxtend.frequent_patterns.apriori' },
  'patterns.rules': { version: '1.0.0', reference: 'mlxtend.frequent_patterns.association_rules' },
  'subgroups.beam': { version: '1.0.0', reference: 'pysubgroup.BeamSearch' },
  'interactions.mi': { version: '1.0.0' },
  'temporal.pelt': { version: '1.0.0', reference: 'ruptures.Pelt (model="l2")' },
  'temporal.trend': { version: '1.0.0', reference: 'pymannkendall.original_test' },
  'distance.gower': { version: '1.0.0', reference: 'gower (Gower 1971)' },
  'clustering.hdbscan': { version: '1.0.0', reference: 'sklearn.cluster.HDBSCAN' },
  'clustering.dbscan': { version: '1.0.0', reference: 'sklearn.cluster.DBSCAN' },
  'clustering.kmeans': { version: '1.0.0', reference: 'sklearn.cluster.KMeans' },
  'clustering.kmodes': { version: '1.0.0', reference: 'kmodes.KModes / KPrototypes (Huang init)' },
  'clustering.hierarchical': { version: '1.0.0', reference: 'scipy.cluster.hierarchy.linkage' },
  'outliers.isolationForest': { version: '1.0.0', reference: 'sklearn.ensemble.IsolationForest' },
  'outliers.lof': { version: '1.0.0', reference: 'sklearn.neighbors.LocalOutlierFactor' },
  'outliers.glosh': { version: '1.0.0', reference: 'hdbscan GLOSH outlier_scores_' },
  'outliers.patterns': { version: '1.0.0', reference: 'FPOF (He et al. 2005)' },
  'projection.pca': { version: '1.0.0', library: 'ml-matrix@6.15.1', reference: 'sklearn.decomposition.PCA' },
  'projection.umap': { version: '1.0.0', library: 'umap-js@1.4.0', reference: 'umap-learn' },
  'projection.tsne': { version: '1.0.0', reference: 'sklearn.manifold.TSNE (exact)' },
  'cohesion.profile': { version: '1.2.0' },
  'cohesion.higherOrder': { version: '1.0.0', reference: 'log-linear models (statsmodels GLM Poisson deviance)' },
  'stats.loglinear': { version: '1.0.0', reference: 'statsmodels GLM Poisson (no highest-order term)' },
  'discovery.ranking': { version: '1.0.0' },
  // 1.2.0: dates grouped and filtered at their recorded precision.
  'studio.query': { version: '1.2.0' },
  'studio.duckdb': { version: '1.1.0', library: '@duckdb/duckdb-wasm@1.32.0' },
};

/** The versions of the algorithms a result used, for provenance. */
export function algorithmVersions(names) {
  const out = {};
  for (const name of names) {
    if (ALGORITHMS[name]) out[name] = ALGORITHMS[name].version;
  }
  return out;
}
