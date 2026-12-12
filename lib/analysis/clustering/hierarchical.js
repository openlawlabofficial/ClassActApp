/**
 * Agglomerative hierarchical clustering with the nearest-neighbour-chain
 * algorithm (O(n²) time and memory), producing a SciPy-compatible linkage
 * matrix: rows [a, b, distance, size], new clusters numbered n, n+1, ...
 * Methods: single, complete, average, weighted, ward (Lance–Williams).
 * Validated against scipy.cluster.hierarchy.linkage / fcluster.
 *
 * Ward linkage assumes Euclidean geometry; on Gower distances it is a
 * heuristic and is reported as such by the callers.
 */

const UPDATE = {
  single: (dKI, dKJ) => Math.min(dKI, dKJ),
  complete: (dKI, dKJ) => Math.max(dKI, dKJ),
  average: (dKI, dKJ, dIJ, ni, nj) => (ni * dKI + nj * dKJ) / (ni + nj),
  weighted: (dKI, dKJ) => (dKI + dKJ) / 2,
  ward: (dKI, dKJ, dIJ, ni, nj, nk) => Math.sqrt(((ni + nk) * dKI * dKI + (nj + nk) * dKJ * dKJ - nk * dIJ * dIJ) / (ni + nj + nk)),
};

/**
 * @param {import('../distance/matrix.js').DistanceMatrix} matrix
 * @param {'single'|'complete'|'average'|'weighted'|'ward'} [method='average']
 * @returns {number[][]} linkage matrix Z (n-1 rows)
 */
export function linkage(matrix, method = 'average') {
  const update = UPDATE[method];
  if (!update) throw new Error(`Unknown linkage method “${method}”.`);
  const n = matrix.n;
  if (n < 2) return [];
  // Working copy of distances between active clusters (by slot = original index of a member).
  const D = new Float64Array(matrix.data);
  const idx = (i, j) => (i < j ? n * i - (i * (i + 1)) / 2 + (j - i - 1) : n * j - (j * (j + 1)) / 2 + (i - j - 1));
  const size = new Int32Array(n).fill(1);
  const active = new Uint8Array(n).fill(1);
  const merges = [];
  const chain = [];
  let remaining = n;
  while (remaining > 1) {
    if (!chain.length) {
      for (let i = 0; i < n; i += 1) if (active[i]) { chain.push(i); break; }
    }
    for (;;) {
      const x = chain[chain.length - 1];
      const prev = chain.length > 1 ? chain[chain.length - 2] : -1;
      let y = -1;
      let best = Infinity;
      if (prev >= 0) {
        y = prev;
        best = D[idx(x, prev)];
      }
      for (let i = 0; i < n; i += 1) {
        if (!active[i] || i === x) continue;
        const d = D[idx(x, i)];
        if (d < best) {
          best = d;
          y = i;
        }
      }
      if (y === prev) {
        chain.pop();
        chain.pop();
        merges.push([Math.min(x, y), Math.max(x, y), best]);
        // Merge x into slot max(x,y)... keep the smaller slot (scipy convention: new cluster uses y's slot).
        const keep = Math.max(x, y);
        const drop = Math.min(x, y);
        const ni = size[drop];
        const nj = size[keep];
        for (let k = 0; k < n; k += 1) {
          if (!active[k] || k === keep || k === drop) continue;
          D[idx(k, keep)] = update(D[idx(k, drop)], D[idx(k, keep)], best, ni, nj, size[k]);
        }
        active[drop] = 0;
        size[keep] = ni + nj;
        remaining -= 1;
        break;
      }
      chain.push(y);
    }
  }
  return labelMerges(merges, n);
}

/** Sorts merges by distance (stable) and relabels to SciPy cluster ids via union-find. */
function labelMerges(merges, n) {
  const order = merges.map((m, i) => ({ m, i })).sort((a, b) => a.m[2] - b.m[2] || a.i - b.i);
  const parent = new Int32Array(2 * n - 1).fill(-1);
  const sizeOf = new Int32Array(2 * n - 1).fill(1);
  const find = (x) => {
    while (parent[x] !== -1) x = parent[x];
    return x;
  };
  const Z = [];
  let next = n;
  for (const { m } of order) {
    const a = find(m[0]);
    const b = find(m[1]);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    parent[lo] = next;
    parent[hi] = next;
    sizeOf[next] = sizeOf[lo] + sizeOf[hi];
    Z.push([lo, hi, m[2], sizeOf[next]]);
    next += 1;
  }
  return Z;
}

/**
 * Flat clusters from a linkage matrix (scipy fcluster).
 * @param {number[][]} Z
 * @param {{k?: number, distance?: number}} criterion - 'maxclust' via k, or 'distance' threshold
 * @returns {Int32Array} labels 0..m-1, numbered by first appearance
 */
export function cutTree(Z, { k, distance } = {}) {
  const n = Z.length + 1;
  const parent = new Int32Array(2 * n - 1).fill(-1);
  const merges = k !== undefined ? Math.max(0, n - Math.max(1, k)) : Z.filter((row) => row[2] <= distance).length;
  for (let r = 0; r < merges; r += 1) {
    parent[Z[r][0]] = n + r;
    parent[Z[r][1]] = n + r;
  }
  const rootOf = (x) => {
    while (parent[x] !== -1) x = parent[x];
    return x;
  };
  const labels = new Int32Array(n);
  const map = new Map();
  for (let i = 0; i < n; i += 1) {
    const root = rootOf(i);
    if (!map.has(root)) map.set(root, map.size);
    labels[i] = map.get(root);
  }
  return labels;
}

/** Merge heights suggest natural levels: the largest gaps between successive merges. */
export function suggestCuts(Z, { maxClusters = 12 } = {}) {
  const n = Z.length + 1;
  const out = [];
  for (let k = 2; k <= Math.min(maxClusters, n - 1); k += 1) {
    const upper = Z[n - k][2];
    const lower = Z[n - k - 1][2];
    out.push({ k, gap: upper - lower, height: (upper + lower) / 2 });
  }
  return out.sort((a, b) => b.gap - a.gap || a.k - b.k);
}
