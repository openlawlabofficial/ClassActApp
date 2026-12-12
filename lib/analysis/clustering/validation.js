/**
 * Cluster validation: silhouette (sklearn.metrics.silhouette_samples with a
 * precomputed matrix; noise excluded), adjusted Rand index
 * (sklearn.metrics.adjusted_rand_score) and cluster-wise Jaccard stability
 * (Hennig 2007) for comparing solutions under resampling.
 */

/**
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 * @param {Int32Array|number[]} labels - -1 = noise (excluded)
 */
export function silhouette(matrix, labels) {
  const n = matrix.n;
  const clusters = [...new Set(Array.from(labels).filter((l) => l >= 0))].sort((a, b) => a - b);
  const samples = new Float64Array(n).fill(NaN);
  if (clusters.length < 2) return { mean: null, samples, perCluster: {} };
  const sizes = new Map(clusters.map((c) => [c, 0]));
  for (const l of labels) if (l >= 0) sizes.set(l, sizes.get(l) + 1);
  const sums = new Float64Array(clusters.length);
  const pos = new Map(clusters.map((c, i) => [c, i]));
  let total = 0;
  let count = 0;
  const perCluster = {};
  for (let i = 0; i < n; i += 1) {
    const li = labels[i];
    if (li < 0) continue;
    sums.fill(0);
    for (let j = 0; j < n; j += 1) {
      if (j === i || labels[j] < 0) continue;
      sums[pos.get(labels[j])] += matrix.get(i, j);
    }
    const own = sizes.get(li);
    if (own <= 1) {
      samples[i] = 0;
    } else {
      const a = sums[pos.get(li)] / (own - 1);
      let b = Infinity;
      for (const c of clusters) if (c !== li) b = Math.min(b, sums[pos.get(c)] / sizes.get(c));
      samples[i] = Math.max(a, b) > 0 ? (b - a) / Math.max(a, b) : 0;
    }
    total += samples[i];
    count += 1;
    perCluster[li] = (perCluster[li] || 0) + samples[i];
  }
  for (const c of clusters) perCluster[c] /= sizes.get(c);
  return { mean: count ? total / count : null, samples, perCluster };
}

const choose2 = (x) => (x * (x - 1)) / 2;

/** Adjusted Rand index between two labelings (noise treated as its own label). */
export function adjustedRandIndex(a, b) {
  const n = a.length;
  const table = new Map();
  const rows = new Map();
  const cols = new Map();
  for (let i = 0; i < n; i += 1) {
    const key = `${a[i]}|${b[i]}`;
    table.set(key, (table.get(key) || 0) + 1);
    rows.set(a[i], (rows.get(a[i]) || 0) + 1);
    cols.set(b[i], (cols.get(b[i]) || 0) + 1);
  }
  let index = 0;
  for (const v of table.values()) index += choose2(v);
  let sumA = 0;
  for (const v of rows.values()) sumA += choose2(v);
  let sumB = 0;
  for (const v of cols.values()) sumB += choose2(v);
  const expected = (sumA * sumB) / choose2(n);
  const max = (sumA + sumB) / 2;
  if (max === expected) return 1;
  return (index - expected) / (max - expected);
}

/**
 * For each cluster in `reference`, the best Jaccard match among clusters of
 * `other` restricted to rows present in both (rowMap: other row → reference row).
 * @param {Int32Array} reference - labels over all rows
 * @param {Int32Array} other - labels over a resample
 * @param {ArrayLike<number>} rowMap - reference row index of each resample row
 */
export function clusterJaccard(reference, other, rowMap) {
  const refSets = new Map();
  const present = new Set(Array.from(rowMap));
  present.forEach((r) => {
    const l = reference[r];
    if (l < 0) return;
    if (!refSets.has(l)) refSets.set(l, new Set());
    refSets.get(l).add(r);
  });
  const otherSets = new Map();
  Array.from(rowMap).forEach((r, k) => {
    const l = other[k];
    if (l < 0) return;
    if (!otherSets.has(l)) otherSets.set(l, new Set());
    otherSets.get(l).add(r);
  });
  const out = {};
  for (const [label, set] of refSets) {
    let best = 0;
    for (const candidate of otherSets.values()) {
      let inter = 0;
      for (const r of set) if (candidate.has(r)) inter += 1;
      const j = inter / (set.size + candidate.size - inter);
      if (j > best) best = j;
    }
    out[label] = best;
  }
  return out;
}
