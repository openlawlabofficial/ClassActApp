/**
 * Multifactorial outlier detection:
 *   Isolation Forest  (Liu, Ting & Zhou 2008) — sklearn.ensemble.IsolationForest scoring
 *   Local Outlier Factor (Breunig et al. 2000) — sklearn.neighbors.LocalOutlierFactor (precomputed)
 *   Pattern-based (FPOF, He et al. 2005) — participants poorly covered by frequent patterns
 * Scores are oriented so that larger = more unusual.
 */

const EULER = 0.5772156649015329;

/** Average path length of an unsuccessful BST search (c(n) in the paper). */
export function averagePathLength(n) {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + EULER) - (2 * (n - 1)) / n;
}

/**
 * Isolation Forest on numeric feature vectors (missing values as NaN are
 * sent down a random branch deterministically per tree).
 * @param {Float64Array[]|number[][]} points
 * @param {object} options
 * @param {import('../core/random.js').Rng} options.rng
 * @param {number} [options.trees=200]
 * @param {number} [options.sampleSize=256]
 * @returns {{scores: Float64Array}} anomaly score in (0, 1]; > 0.5 suggests an outlier
 */
export function isolationForest(points, options) {
  const { rng } = options;
  const n = points.length;
  const dims = points[0]?.length || 0;
  const trees = options.trees ?? 200;
  const psi = Math.min(options.sampleSize ?? 256, n);
  const maxDepth = Math.ceil(Math.log2(Math.max(2, psi)));
  const forest = [];
  for (let t = 0; t < trees; t += 1) {
    const r = rng.fork(`itree-${t}`);
    const sample = r.sampleIndices(n, psi);
    forest.push(buildTree(points, sample, 0, maxDepth, dims, r));
  }
  const cPsi = averagePathLength(psi);
  const scores = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let total = 0;
    for (const tree of forest) total += pathLength(points[i], tree, 0);
    const mean = total / trees;
    scores[i] = cPsi > 0 ? 2 ** (-mean / cPsi) : 0.5;
  }
  return { scores, trees, sampleSize: psi };
}

function buildTree(points, indices, depth, maxDepth, dims, rng) {
  if (depth >= maxDepth || indices.length <= 1) return { size: indices.length };
  // Choose a feature with spread among this node's points.
  const candidates = [];
  for (let d = 0; d < dims; d += 1) {
    let min = Infinity;
    let max = -Infinity;
    for (const i of indices) {
      const v = points[i][d];
      if (Number.isNaN(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (max > min) candidates.push([d, min, max]);
  }
  if (!candidates.length) return { size: indices.length };
  const [feature, min, max] = candidates[rng.int(candidates.length)];
  const split = rng.uniform(min, max);
  const missingLeft = rng.next() < 0.5;
  const left = [];
  const right = [];
  for (const i of indices) {
    const v = points[i][feature];
    if (Number.isNaN(v) ? missingLeft : v < split) left.push(i);
    else right.push(i);
  }
  return {
    feature,
    split,
    missingLeft,
    left: buildTree(points, left, depth + 1, maxDepth, dims, rng),
    right: buildTree(points, right, depth + 1, maxDepth, dims, rng),
  };
}

function pathLength(point, node, depth) {
  if (node.size !== undefined) return depth + averagePathLength(node.size);
  const v = point[node.feature];
  const goLeft = Number.isNaN(v) ? node.missingLeft : v < node.split;
  return pathLength(point, goLeft ? node.left : node.right, depth + 1);
}

/**
 * Local Outlier Factor on a distance matrix, as sklearn's
 * LocalOutlierFactor(metric='precomputed'): exactly k neighbours (ties
 * broken by index), reachability = max(k-distance(o), d(p, o)).
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 * @param {number} [k=20]
 * @returns {{scores: Float64Array, k: number}} LOF (≈1 inlier, ≫1 outlier)
 */
export function localOutlierFactor(matrix, k = 20) {
  const n = matrix.n;
  const kk = Math.max(1, Math.min(k, n - 1));
  const neighbours = [];
  const kDistance = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const hood = matrix.neighbours(i, kk);
    neighbours.push(hood.map((h) => h.index));
    kDistance[i] = hood[hood.length - 1].distance;
  }
  const lrd = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    for (const j of neighbours[i]) sum += Math.max(kDistance[j], matrix.get(i, j));
    // sklearn adds 1e-10 to avoid division by zero for duplicates.
    lrd[i] = 1 / (sum / neighbours[i].length + 1e-10);
  }
  const scores = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    for (const j of neighbours[i]) sum += lrd[j];
    scores[i] = sum / neighbours[i].length / lrd[i];
  }
  return { scores, k: kk, neighbours };
}

/**
 * Frequent-pattern outlier factor: for each participant, the summed support
 * of the frequent patterns they match, relative to the maximum. Low values
 * mean the participant shares few of the common combinations.
 * @param {{items:number[], count:number}[]} itemsets
 * @param {ArrayLike<number>[]} transactions
 * @param {number} n
 * @returns {{scores: Float64Array, coverage: Float64Array}} score = 1 − normalised FPOF (larger = more unusual)
 */
export function patternOutlierFactor(itemsets, transactions, n) {
  const fpof = new Float64Array(transactions.length);
  const matched = new Int32Array(transactions.length);
  const sets = itemsets.filter((s) => s.items.length >= 1);
  transactions.forEach((t, r) => {
    const has = new Set(t);
    let sum = 0;
    for (const set of sets) {
      if (set.items.every((item) => has.has(item))) {
        sum += set.count / n;
        matched[r] += 1;
      }
    }
    fpof[r] = sum;
  });
  const max = Math.max(...fpof, 1e-12);
  const scores = Float64Array.from(fpof, (v) => 1 - v / max);
  const coverage = Float64Array.from(matched, (m) => (sets.length ? m / sets.length : 0));
  return { scores, coverage, fpof };
}

/** Rank-normalises scores to [0, 1] (1 = most unusual) so methods can be combined. */
export function rankNormalise(scores) {
  const n = scores.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => scores[a] - scores[b] || a - b);
  const out = new Float64Array(n);
  order.forEach((i, r) => { out[i] = n > 1 ? r / (n - 1) : 0; });
  return out;
}
