/**
 * DBSCAN (Ester et al. 1996) on a precomputed distance matrix, matching
 * sklearn.cluster.DBSCAN(metric='precomputed'): a point is core when at least
 * `minSamples` points (itself included) lie within `eps`; clusters are grown
 * from core points in index order; unreachable points are noise (-1).
 */
export function dbscan(matrix, { eps, minSamples = 5 } = {}) {
  const n = matrix.n;
  const neighbourhoods = [];
  const isCore = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const hood = [];
    for (let j = 0; j < n; j += 1) if (matrix.get(i, j) <= eps) hood.push(j);
    neighbourhoods.push(hood);
    if (hood.length >= minSamples) isCore[i] = 1;
  }
  const labels = new Int32Array(n).fill(-1);
  let label = 0;
  for (let start = 0; start < n; start += 1) {
    if (labels[start] !== -1 || !isCore[start]) continue;
    const stack = [];
    let i = start;
    for (;;) {
      if (labels[i] === -1) {
        labels[i] = label;
        if (isCore[i]) for (const j of neighbourhoods[i]) if (labels[j] === -1) stack.push(j);
      }
      if (!stack.length) break;
      i = stack.pop();
    }
    label += 1;
  }
  return { labels, coreSamples: Array.from(isCore).flatMap((c, i) => (c ? [i] : [])), clusterCount: label };
}

/**
 * Suggests eps from the k-distance curve: the distance to the k-th neighbour
 * at the point of maximum curvature (a common heuristic, reported as such).
 */
export function suggestEps(matrix, k = 4) {
  const kd = [];
  for (let i = 0; i < matrix.n; i += 1) {
    const row = Array.from(matrix.row(i)).sort((a, b) => a - b);
    kd.push(row[Math.min(k, row.length - 1)]);
  }
  kd.sort((a, b) => a - b);
  const m = kd.length;
  if (m < 3) return kd[m - 1] || 0;
  // Knee: farthest point from the line joining the ends.
  const [x1, y1, x2, y2] = [0, kd[0], m - 1, kd[m - 1]];
  let best = 0;
  let bestIdx = Math.floor(m * 0.9);
  for (let i = 0; i < m; i += 1) {
    const d = Math.abs((y2 - y1) * i - (x2 - x1) * kd[i] + x2 * y1 - y2 * x1);
    if (d > best) {
      best = d;
      bestIdx = i;
    }
  }
  return kd[bestIdx];
}
