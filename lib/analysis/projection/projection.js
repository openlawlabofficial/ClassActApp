/**
 * Dimensionality reduction for exploring structure. These are supporting
 * views only: two-dimensional projections distort distances and apparent
 * separations, so results always carry that caveat and never decide on
 * their own whether a group exists.
 *
 *   PCA    numeric features, standardised (SVD via ml-matrix) — sklearn.decomposition.PCA
 *   PCoA   classical MDS of any distance matrix (e.g. Gower), top eigenvectors by subspace iteration
 *   UMAP   umap-js with neighbours from the distance matrix and a seeded RNG
 *   t-SNE  exact t-SNE (van der Maaten & Hinton 2008) on the distance matrix, seeded
 */
import { Matrix, SVD } from 'ml-matrix';
import { UMAP } from 'umap-js';

export const PROJECTION_CAVEAT = 'Two-dimensional projections distort distances and can exaggerate or hide separations between groups. Use them to explore, not to establish that a group exists.';

/**
 * @param {number[][]} rows - numeric feature vectors (NaN replaced by column means)
 * @param {{components?: number, standardise?: boolean}} [options]
 */
export function pca(rows, { components = 2, standardise = true } = {}) {
  const n = rows.length;
  const d = rows[0]?.length || 0;
  const means = new Float64Array(d);
  const sds = new Float64Array(d).fill(1);
  for (let j = 0; j < d; j += 1) {
    let s = 0;
    let m = 0;
    for (const r of rows) if (!Number.isNaN(r[j])) { s += r[j]; m += 1; }
    means[j] = m ? s / m : 0;
    if (standardise) {
      let v = 0;
      for (const r of rows) if (!Number.isNaN(r[j])) v += (r[j] - means[j]) ** 2;
      sds[j] = m > 1 ? Math.sqrt(v / (m - 1)) || 1 : 1;
    }
  }
  const X = new Matrix(n, d);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < d; j += 1) {
      const v = Number.isNaN(rows[i][j]) ? means[j] : rows[i][j];
      X.set(i, j, (v - means[j]) / sds[j]);
    }
  }
  const svd = new SVD(X, { autoTranspose: true });
  const S = svd.diagonal;
  const V = svd.rightSingularVectors;
  const U = svd.leftSingularVectors;
  const k = Math.min(components, S.length);
  const totalVar = S.reduce((s, v) => s + v * v, 0);
  const embedding = [];
  for (let i = 0; i < n; i += 1) {
    const row = [];
    for (let c = 0; c < k; c += 1) row.push(U.get(i, c) * S[c]);
    embedding.push(row);
  }
  const loadings = [];
  for (let c = 0; c < k; c += 1) {
    const vec = [];
    for (let j = 0; j < d; j += 1) vec.push(V.get(j, c));
    // Deterministic sign: largest-magnitude loading positive (as sklearn's svd_flip on V).
    let maxIdx = 0;
    for (let j = 1; j < d; j += 1) if (Math.abs(vec[j]) > Math.abs(vec[maxIdx])) maxIdx = j;
    if (vec[maxIdx] < 0) {
      for (let j = 0; j < d; j += 1) vec[j] = -vec[j];
      for (const row of embedding) row[c] = -row[c];
    }
    loadings.push(vec);
  }
  return {
    embedding,
    explainedVarianceRatio: S.slice(0, k).map((s) => (totalVar ? (s * s) / totalVar : 0)),
    loadings,
    means: Array.from(means),
    scales: Array.from(sds),
  };
}

/**
 * Principal coordinates (classical MDS) of a distance matrix.
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 */
export function pcoa(matrix, { components = 2, iterations = 80, rng } = {}) {
  const n = matrix.n;
  // B = -1/2 J D² J (double centring), stored dense.
  const B = new Float64Array(n * n);
  const rowMean = new Float64Array(n);
  let grand = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const d2 = matrix.get(i, j) ** 2;
      B[i * n + j] = d2;
      rowMean[i] += d2;
    }
    rowMean[i] /= n;
    grand += rowMean[i];
  }
  grand /= n;
  for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) B[i * n + j] = -0.5 * (B[i * n + j] - rowMean[i] - rowMean[j] + grand);
  const k = Math.min(components, n);
  // Subspace iteration for the top-k eigenvectors.
  let Q = Array.from({ length: k }, (_, c) => Float64Array.from({ length: n }, (_, i) => (rng ? rng.normal() : Math.sin(i * (c + 1) + c))));
  const orthonormalise = (vectors) => {
    for (let c = 0; c < vectors.length; c += 1) {
      for (let p = 0; p < c; p += 1) {
        let dot = 0;
        for (let i = 0; i < n; i += 1) dot += vectors[c][i] * vectors[p][i];
        for (let i = 0; i < n; i += 1) vectors[c][i] -= dot * vectors[p][i];
      }
      let norm = 0;
      for (let i = 0; i < n; i += 1) norm += vectors[c][i] ** 2;
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < n; i += 1) vectors[c][i] /= norm;
    }
    return vectors;
  };
  Q = orthonormalise(Q);
  let eigenvalues = new Float64Array(k);
  for (let it = 0; it < iterations; it += 1) {
    const next = Q.map((q) => {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i += 1) {
        let s = 0;
        const row = i * n;
        for (let j = 0; j < n; j += 1) s += B[row + j] * q[j];
        out[i] = s;
      }
      return out;
    });
    eigenvalues = Float64Array.from(next.map((v, c) => v.reduce((s, x, i) => s + x * Q[c][i], 0)));
    Q = orthonormalise(next);
  }
  let trace = 0;
  for (let i = 0; i < n; i += 1) trace += Math.max(0, B[i * n + i]);
  const embedding = Array.from({ length: n }, (_, i) => Q.map((q, c) => q[i] * Math.sqrt(Math.max(0, eigenvalues[c]))));
  return { embedding, eigenvalues: Array.from(eigenvalues), explainedShare: Array.from(eigenvalues, (e) => (trace ? Math.max(0, e) / trace : 0)) };
}

/**
 * UMAP on a precomputed distance matrix.
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 */
export function umap(matrix, { rng, nNeighbors = 15, minDist = 0.1, nEpochs } = {}) {
  const n = matrix.n;
  const k = Math.max(2, Math.min(nNeighbors, n - 1));
  const knnIndices = [];
  const knnDistances = [];
  for (let i = 0; i < n; i += 1) {
    // umap-learn includes the point itself as its first neighbour.
    const hood = [{ index: i, distance: 0 }, ...matrix.neighbours(i, k - 1)];
    knnIndices.push(hood.map((h) => h.index));
    knnDistances.push(hood.map((h) => h.distance));
  }
  const model = new UMAP({
    nComponents: 2,
    nNeighbors: k,
    minDist,
    nEpochs: nEpochs ?? (n > 2000 ? 200 : 400),
    random: rng ? () => rng.next() : undefined,
    distanceFn: (a, b) => matrix.get(a[0], b[0]),
  });
  model.setPrecomputedKNN(knnIndices, knnDistances);
  const embedding = model.fit(Array.from({ length: n }, (_, i) => [i]));
  return { embedding, nNeighbors: k, minDist };
}

/**
 * Exact t-SNE on a distance matrix.
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 */
export function tsne(matrix, { rng, perplexity = 30, iterations = 500, learningRate, ctx } = {}) {
  const n = matrix.n;
  const perp = Math.min(perplexity, Math.max(2, (n - 1) / 3));
  // Conditional probabilities by binary search on the precision per point.
  const P = new Float64Array(n * n);
  const target = Math.log(perp);
  for (let i = 0; i < n; i += 1) {
    let beta = 1;
    let lo = -Infinity;
    let hi = Infinity;
    const row = new Float64Array(n);
    for (let tries = 0; tries < 60; tries += 1) {
      let sum = 0;
      for (let j = 0; j < n; j += 1) {
        row[j] = j === i ? 0 : Math.exp(-(matrix.get(i, j) ** 2) * beta);
        sum += row[j];
      }
      let h = 0;
      for (let j = 0; j < n; j += 1) {
        if (j === i || sum === 0) continue;
        const p = row[j] / sum;
        if (p > 1e-12) h -= p * Math.log(p);
      }
      for (let j = 0; j < n; j += 1) row[j] = sum ? row[j] / sum : 0;
      if (Math.abs(h - target) < 1e-5) break;
      if (h > target) {
        lo = beta;
        beta = hi === Infinity ? beta * 2 : (beta + hi) / 2;
      } else {
        hi = beta;
        beta = lo === -Infinity ? beta / 2 : (beta + lo) / 2;
      }
    }
    for (let j = 0; j < n; j += 1) P[i * n + j] = row[j];
  }
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const v = Math.max((P[i * n + j] + P[j * n + i]) / (2 * n), 1e-12);
      P[i * n + j] = v;
      P[j * n + i] = v;
    }
  }
  const eta = learningRate ?? Math.max(n / 12 / 4, 50);
  const Y = Array.from({ length: n }, () => [rng.normal() * 1e-4, rng.normal() * 1e-4]);
  const gains = Array.from({ length: n }, () => [1, 1]);
  const update = Array.from({ length: n }, () => [0, 0]);
  const num = new Float64Array(n * n);
  for (let it = 0; it < iterations; it += 1) {
    if (ctx && (it & 15) === 0) {
      ctx.check();
      ctx.progress(it / iterations, 'Projecting (t-SNE)');
    }
    const exaggeration = it < 100 ? 12 : 1;
    const momentum = it < 250 ? 0.5 : 0.8;
    let sumQ = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = Y[i][0] - Y[j][0];
        const dy = Y[i][1] - Y[j][1];
        const q = 1 / (1 + dx * dx + dy * dy);
        num[i * n + j] = q;
        num[j * n + i] = q;
        sumQ += 2 * q;
      }
    }
    for (let i = 0; i < n; i += 1) {
      let gx = 0;
      let gy = 0;
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const q = num[i * n + j];
        const mult = (exaggeration * P[i * n + j] - q / sumQ) * q;
        gx += 4 * mult * (Y[i][0] - Y[j][0]);
        gy += 4 * mult * (Y[i][1] - Y[j][1]);
      }
      const grads = [gx, gy];
      for (let d = 0; d < 2; d += 1) {
        gains[i][d] = Math.sign(grads[d]) !== Math.sign(update[i][d]) ? gains[i][d] + 0.2 : Math.max(0.01, gains[i][d] * 0.8);
        update[i][d] = momentum * update[i][d] - eta * gains[i][d] * grads[d];
      }
    }
    for (let i = 0; i < n; i += 1) {
      Y[i][0] += update[i][0];
      Y[i][1] += update[i][1];
    }
  }
  return { embedding: Y, perplexity: perp, iterations };
}

/**
 * Trustworthiness (Venna & Kaski): how well a 2-D layout preserves each
 * point's nearest neighbours (1 = perfectly). Reported with every projection.
 */
export function trustworthiness(matrix, embedding, k = 5) {
  const n = matrix.n;
  const kk = Math.min(k, Math.floor((n - 1) / 2));
  if (kk < 1) return null;
  let penalty = 0;
  for (let i = 0; i < n; i += 1) {
    const original = Array.from({ length: n }, (_, j) => j).filter((j) => j !== i).sort((a, b) => matrix.get(i, a) - matrix.get(i, b) || a - b);
    const rankOf = new Map(original.map((j, r) => [j, r + 1]));
    const embedded = Array.from({ length: n }, (_, j) => j).filter((j) => j !== i)
      .sort((a, b) => dist2(embedding[i], embedding[a]) - dist2(embedding[i], embedding[b]) || a - b)
      .slice(0, kk);
    for (const j of embedded) penalty += Math.max(0, rankOf.get(j) - kk);
  }
  return 1 - (2 / (n * kk * (2 * n - 3 * kk - 1))) * penalty;
}

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
