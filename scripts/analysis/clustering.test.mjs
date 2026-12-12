import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DistanceMatrix, euclidean, gowerMatrix } from '../../lib/analysis/distance/matrix.js';
import { buildGowerFeatures, gowerDistance, explainDistance } from '../../lib/analysis/distance/gower.js';
import { hdbscan } from '../../lib/analysis/clustering/hdbscan.js';
import { dbscan, suggestEps } from '../../lib/analysis/clustering/dbscan.js';
import { kmeans, kprototypes } from '../../lib/analysis/clustering/partitional.js';
import { linkage, cutTree, suggestCuts } from '../../lib/analysis/clustering/hierarchical.js';
import { silhouette, adjustedRandIndex, clusterJaccard } from '../../lib/analysis/clustering/validation.js';
import { isolationForest, localOutlierFactor, patternOutlierFactor, rankNormalise } from '../../lib/analysis/outliers/outliers.js';
import { pca, pcoa, umap, tsne, trustworthiness } from '../../lib/analysis/projection/projection.js';
import { spearman } from '../../lib/analysis/stats/tests.js';
import { createRng } from '../../lib/analysis/core/random.js';
import { buildDataset } from '../../lib/analysis/data/dataset.js';
import { encode } from '../../lib/analysis/stats/information.js';

const ref = JSON.parse(readFileSync(new URL('./fixtures/reference-clustering.json', import.meta.url), 'utf8'));
const matrix = DistanceMatrix.fromPoints(ref.X, euclidean);

test('HDBSCAN matches sklearn’s pipeline exactly (eom and leaf, stable edge order)', () => {
  const res = hdbscan(matrix, { minClusterSize: ref.hdbscan.min_cluster_size, minSamples: ref.hdbscan.min_samples });
  assert.deepEqual(Array.from(res.labels), ref.hdbscan_stable.labels);
  res.probabilities.forEach((p, i) => assert.ok(Math.abs(p - ref.hdbscan_stable.probabilities[i]) < 1e-9, `prob ${i}`));
  const leaf = hdbscan(matrix, { minClusterSize: ref.hdbscan_leaf.min_cluster_size, minSamples: ref.hdbscan_leaf.min_samples, clusterSelectionMethod: 'leaf' });
  assert.deepEqual(Array.from(leaf.labels), ref.hdbscan_stable.leaf_labels);
  // GLOSH: noise points score higher than clustered points on average.
  const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const noise = Array.from(res.outlierScores).filter((_, i) => res.labels[i] < 0);
  const members = Array.from(res.outlierScores).filter((_, i) => res.labels[i] >= 0);
  assert.ok(mean(noise) > mean(members));
});

test('HDBSCAN agrees with the public sklearn estimator up to MST tie order', () => {
  // sklearn sorts MST edges with an unstable sort; points whose edges tie
  // with a split may land on either side. Everything else must agree.
  const res = hdbscan(matrix, { minClusterSize: ref.hdbscan.min_cluster_size, minSamples: ref.hdbscan.min_samples });
  const disagreements = Array.from(res.labels).filter((l, i) => l !== ref.hdbscan.labels[i]).length;
  assert.ok(disagreements <= 2, `${disagreements} disagreements`);
  assert.ok(adjustedRandIndex(res.labels, ref.hdbscan.labels) > 0.95);
  const leaf = hdbscan(matrix, { minClusterSize: ref.hdbscan_leaf.min_cluster_size, minSamples: ref.hdbscan_leaf.min_samples, clusterSelectionMethod: 'leaf' });
  assert.ok(adjustedRandIndex(leaf.labels, ref.hdbscan_leaf.labels) > 0.9);
});

test('DBSCAN matches sklearn', () => {
  const res = dbscan(matrix, { eps: ref.dbscan.eps, minSamples: ref.dbscan.min_samples });
  assert.deepEqual(Array.from(res.labels), ref.dbscan.labels);
  assert.ok(suggestEps(matrix, 4) > 0);
});

test('LOF matches sklearn negative_outlier_factor_', () => {
  const res = localOutlierFactor(matrix, ref.lof.k);
  res.scores.forEach((s, i) => assert.ok(Math.abs(s - ref.lof.scores[i]) < 1e-6, `lof ${i}: ${s} vs ${ref.lof.scores[i]}`));
});

test('K-Means with fixed init matches sklearn; k-means++ restarts reach sklearn inertia', () => {
  const res = kmeans(ref.X, { k: 3, init: ref.kmeans_init.init });
  assert.deepEqual(Array.from(res.labels), ref.kmeans_init.labels);
  assert.ok(Math.abs(res.inertia - ref.kmeans_init.inertia) < 1e-6);
  const best = kmeans(ref.X, { k: 3, rng: createRng('km'), nInit: 10 });
  assert.ok(best.inertia <= ref.kmeans_best_inertia * 1.001, `${best.inertia} vs ${ref.kmeans_best_inertia}`);
});

test('hierarchical linkage matches scipy for all methods', () => {
  for (const [method, expected] of Object.entries(ref.linkage)) {
    const Z = linkage(matrix, method);
    const heights = Z.map((r) => r[2]);
    const expHeights = expected.Z.map((r) => r[2]);
    heights.forEach((h, i) => assert.ok(Math.abs(h - expHeights[i]) < 1e-9, `${method} height ${i}: ${h} vs ${expHeights[i]}`));
    Z.forEach((row, i) => assert.equal(row[3], expected.Z[i][3], `${method} size ${i}`));
    const labels = cutTree(Z, { k: 3 });
    assert.equal(adjustedRandIndex(labels, expected.maxclust3), 1, `${method} fcluster`);
  }
  assert.ok(suggestCuts(linkage(matrix, 'average'))[0].k >= 2);
});

test('silhouette and ARI match sklearn', () => {
  const res = { labels: Int32Array.from(ref.hdbscan.labels) };
  const keep = [];
  res.labels.forEach((l, i) => { if (l >= 0) keep.push(i); });
  const sub = new DistanceMatrix(keep.length);
  for (let a = 0; a < keep.length; a += 1) for (let b = a + 1; b < keep.length; b += 1) sub.set(a, b, matrix.get(keep[a], keep[b]));
  const s = silhouette(sub, keep.map((i) => res.labels[i]));
  assert.ok(Math.abs(s.mean - ref.silhouette_hdbscan_no_noise) < 1e-9);
  assert.ok(Math.abs(adjustedRandIndex(ref.ari.a, ref.ari.b) - ref.ari.value) < 1e-12);
  const jac = clusterJaccard(Int32Array.from([0, 0, 1, 1]), Int32Array.from([5, 5, 6]), [0, 1, 2]);
  assert.deepEqual(jac, { 0: 1, 1: 1 });
});

test('Isolation Forest ranks like sklearn and is seeded', () => {
  const pts = ref.X.map((p) => Float64Array.from(p));
  const a = isolationForest(pts, { rng: createRng('iso'), trees: 300 });
  const b = isolationForest(pts, { rng: createRng('iso'), trees: 300 });
  assert.deepEqual(a.scores, b.scores);
  const rho = spearman(Array.from(a.scores), ref.isolation_forest_scores).r;
  assert.ok(rho > 0.85, `rank correlation with sklearn ${rho}`);
  const top = Array.from(rankNormalise(a.scores)).map((s, i) => [s, i]).sort((x, y) => y[0] - x[0]).slice(0, 8).map(([, i]) => i);
  assert.ok(top.filter((i) => i >= 100).length >= 5, 'planted noise points rank as most anomalous');
});

test('PCA matches sklearn explained variance and components (up to sign)', () => {
  const res = pca(ref.pca.X, { components: 2 });
  res.explainedVarianceRatio.forEach((v, i) => assert.ok(Math.abs(v - ref.pca.explained_variance_ratio[i]) < 1e-9));
  res.loadings.forEach((vec, c) => vec.forEach((v, j) => assert.ok(Math.abs(Math.abs(v) - Math.abs(ref.pca.components[c][j])) < 1e-9)));
});

test('PCoA, UMAP and t-SNE preserve neighbourhoods and are reproducible', () => {
  const small = DistanceMatrix.fromPoints(ref.X.slice(0, 100), euclidean);
  const mds = pcoa(small, { components: 2 });
  assert.ok(trustworthiness(small, mds.embedding, 5) > 0.95);
  const u1 = umap(small, { rng: createRng('u'), nEpochs: 150 });
  const u2 = umap(small, { rng: createRng('u'), nEpochs: 150 });
  assert.deepEqual(u1.embedding, u2.embedding);
  assert.ok(trustworthiness(small, u1.embedding, 5) > 0.9);
  const t = tsne(small, { rng: createRng('t'), iterations: 250, perplexity: 15 });
  assert.ok(trustworthiness(small, t.embedding, 5) > 0.9);
});

test('K-Modes / K-Prototypes recover the planted categorical clusters like the kmodes package', () => {
  const { rows, truth, numeric, kmodes_labels: kmodesLabels, kprototypes_labels: kprotoLabels } = ref.categorical;
  const categorical = [0, 1, 2, 3].map((f) => encode(rows.map((r) => r[f])).codes);
  const km = kprototypes({ categorical }, { k: 3, rng: createRng('kmodes'), nInit: 5 });
  assert.ok(adjustedRandIndex(km.labels, truth) >= adjustedRandIndex(kmodesLabels, truth) - 0.05);
  const kp = kprototypes({ numeric: [Float64Array.from(numeric)], categorical }, { k: 3, rng: createRng('kproto'), nInit: 5 });
  assert.ok(adjustedRandIndex(kp.labels, truth) >= adjustedRandIndex(kprotoLabels, truth) - 0.05);
  assert.ok(adjustedRandIndex(kp.labels, truth) > 0.8);
});

test('Gower distance handles mixed types, missing values and explains itself', () => {
  const ds = buildDataset([
    { id: 'a', age: 30, role: 'Server', tags: 'x; y', period: 'January 2023 - June 2023', note: 'overtime unpaid every week' },
    { id: 'b', age: 40, role: 'Server', tags: 'x', period: 'March 2023 - August 2023', note: 'overtime unpaid' },
    { id: 'c', age: 50, role: 'Engineer', tags: 'z', period: '2021', note: 'hiring age' },
    { id: 'd', age: null, role: 'Engineer', tags: '', period: '', note: '' },
  ], { referenceDate: '2024-01-01', deriveText: false });
  const fields = ds.fields.filter((f) => ['age', 'role', 'tags', 'period.start', 'period.duration_days'].includes(f.key));
  const gower = buildGowerFeatures(ds, fields);
  assert.deepEqual(gower.features.map((f) => f.type).sort(), ['categorical', 'interval', 'multi', 'numeric']);
  const ab = gowerDistance(gower, 0, 1);
  // age: 10/20; role: 0; tags: 1 - 1/2; period: 1 - overlap(Mar–Jun)/union(Jan–Aug)
  const overlap = (Date.UTC(2023, 6, 1) - Date.UTC(2023, 2, 1)) / 864e5;
  const union = (Date.UTC(2023, 8, 1) - Date.UTC(2023, 0, 1)) / 864e5;
  const expected = (0.5 + 0 + 0.5 + (1 - overlap / union)) / 4;
  assert.ok(Math.abs(ab.distance - expected) < 1e-12, `${ab.distance} vs ${expected}`);
  // Missing values are skipped, not counted as differences.
  const cd = gowerDistance(gower, 2, 3);
  assert.equal(cd.compared, 1);
  assert.equal(cd.distance, 0);
  const explanation = explainDistance(gower, 2, 3);
  assert.equal(explanation.shared[0].key, 'role');
  assert.ok(explanation.notCompared.length >= 2);
  const m = gowerMatrix(gower);
  assert.ok(Math.abs(m.get(0, 1) - expected) < 1e-12);
});

test('pattern outlier factor flags rows without common combinations', () => {
  const transactions = [[0, 1], [0, 1], [0, 1, 2], [0, 1], [3]];
  const itemsets = [{ items: [0], count: 4 }, { items: [1], count: 4 }, { items: [0, 1], count: 4 }];
  const res = patternOutlierFactor(itemsets, transactions, 5);
  assert.equal(res.scores[4], 1);
  assert.equal(res.scores[0], 0);
});
