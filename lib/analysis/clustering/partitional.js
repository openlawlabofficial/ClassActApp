/**
 * Partitional clustering with a fixed number of clusters:
 *   K-Means       numeric features (Lloyd's algorithm, k-means++ seeding) — sklearn.cluster.KMeans
 *   K-Modes       categorical features (Huang 1998, matching dissimilarity) — kmodes.KModes
 *   K-Prototypes  mixed features (Huang 1997; γ weights categorical mismatches) — kmodes.KPrototypes
 * All seeding draws from the supplied seeded RNG; several restarts keep the
 * lowest-cost solution, ties broken by restart order.
 */

function sqDist(a, b) {
  let s = 0;
  for (let k = 0; k < a.length; k += 1) s += (a[k] - b[k]) ** 2;
  return s;
}

/** k-means++ seeding. */
export function kmeansPlusPlus(points, k, rng) {
  const n = points.length;
  const centres = [Float64Array.from(points[rng.int(n)])];
  const d2 = new Float64Array(n).fill(Infinity);
  while (centres.length < k) {
    const last = centres[centres.length - 1];
    let total = 0;
    for (let i = 0; i < n; i += 1) {
      d2[i] = Math.min(d2[i], sqDist(points[i], last));
      total += d2[i];
    }
    if (total === 0) {
      centres.push(Float64Array.from(points[rng.int(n)]));
      continue;
    }
    let target = rng.next() * total;
    let chosen = n - 1;
    for (let i = 0; i < n; i += 1) {
      target -= d2[i];
      if (target <= 0) {
        chosen = i;
        break;
      }
    }
    centres.push(Float64Array.from(points[chosen]));
  }
  return centres;
}

/**
 * Lloyd's K-Means.
 * @param {ArrayLike<number>[]} points
 * @param {object} options
 * @param {number} options.k
 * @param {import('../core/random.js').Rng} [options.rng]
 * @param {number[][]} [options.init] - explicit initial centres
 * @param {number} [options.nInit=4]
 * @param {number} [options.maxIter=300]
 * @param {number} [options.tol=1e-4] - relative to the mean feature variance, as sklearn
 */
export function kmeans(points, options) {
  const { k, rng, init, nInit = init ? 1 : 4, maxIter = 300 } = options;
  const n = points.length;
  const dims = points[0]?.length || 0;
  let tolerance = options.tol ?? 1e-4;
  // sklearn scales tol by the mean variance of the features.
  let varSum = 0;
  for (let d = 0; d < dims; d += 1) {
    let m = 0;
    for (const p of points) m += p[d];
    m /= n;
    let v = 0;
    for (const p of points) v += (p[d] - m) ** 2;
    varSum += v / n;
  }
  tolerance *= varSum / Math.max(1, dims);
  let best = null;
  for (let run = 0; run < nInit; run += 1) {
    let centres = init ? init.map((c) => Float64Array.from(c)) : kmeansPlusPlus(points, k, rng.fork(`kmeans-${run}`));
    const labels = new Int32Array(n);
    let iterations = 0;
    for (; iterations < maxIter; iterations += 1) {
      for (let i = 0; i < n; i += 1) {
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < k; c += 1) {
          const d = sqDist(points[i], centres[c]);
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
        labels[i] = bestC;
      }
      const sums = Array.from({ length: k }, () => new Float64Array(dims));
      const counts = new Int32Array(k);
      for (let i = 0; i < n; i += 1) {
        counts[labels[i]] += 1;
        const s = sums[labels[i]];
        for (let d = 0; d < dims; d += 1) s[d] += points[i][d];
      }
      const next = sums.map((s, c) => (counts[c] ? s.map((v) => v / counts[c]) : centres[c]));
      let shift = 0;
      for (let c = 0; c < k; c += 1) shift += sqDist(next[c], centres[c]);
      centres = next;
      if (shift <= tolerance) {
        iterations += 1;
        break;
      }
    }
    // Final assignment to the final centres.
    let inertia = 0;
    for (let i = 0; i < n; i += 1) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c += 1) {
        const d = sqDist(points[i], centres[c]);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      labels[i] = bestC;
      inertia += bestD;
    }
    if (!best || inertia < best.inertia - 1e-12) best = { labels: Int32Array.from(labels), centres: centres.map((c) => Array.from(c)), inertia, iterations };
  }
  return best;
}

/**
 * K-Prototypes (K-Modes when there are no numeric features).
 * @param {{numeric: Float64Array[], categorical: Int32Array[]}} data - per-feature columns; NaN / -1 = missing
 * @param {object} options
 * @param {number} options.k
 * @param {number} [options.gamma] - categorical weight; default 0.5 × mean numeric SD (Huang)
 * @param {import('../core/random.js').Rng} [options.rng]
 * @param {{numeric:number[], categorical:number[]}[]} [options.init]
 * @param {number} [options.nInit=4]
 * @param {number} [options.maxIter=100]
 */
export function kprototypes(data, options) {
  const { k, rng, init, nInit = init ? 1 : 4, maxIter = 100 } = options;
  const numeric = data.numeric || [];
  const categorical = data.categorical || [];
  const n = (numeric[0] || categorical[0]).length;
  let gamma = options.gamma;
  if (gamma === undefined) {
    if (!numeric.length) gamma = 1;
    else {
      let sdSum = 0;
      for (const col of numeric) {
        const vals = Array.from(col).filter((v) => !Number.isNaN(v));
        const m = vals.reduce((s, v) => s + v, 0) / vals.length;
        sdSum += Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / vals.length);
      }
      gamma = 0.5 * (sdSum / numeric.length);
    }
  }
  const levelCounts = categorical.map((col) => Math.max(0, ...col) + 1);

  const cost = (i, centre) => {
    let num = 0;
    for (let f = 0; f < numeric.length; f += 1) {
      const v = numeric[f][i];
      if (!Number.isNaN(v) && !Number.isNaN(centre.numeric[f])) num += (v - centre.numeric[f]) ** 2;
    }
    let cat = 0;
    for (let f = 0; f < categorical.length; f += 1) {
      const v = categorical[f][i];
      if (v >= 0 && v !== centre.categorical[f]) cat += 1;
    }
    return num + gamma * cat;
  };

  const updateCentres = (labels, previous) => Array.from({ length: k }, (_, c) => {
    const members = [];
    for (let i = 0; i < n; i += 1) if (labels[i] === c) members.push(i);
    if (!members.length) return previous[c];
    const num = numeric.map((col) => {
      let s = 0;
      let m = 0;
      for (const i of members) if (!Number.isNaN(col[i])) { s += col[i]; m += 1; }
      return m ? s / m : NaN;
    });
    const cat = categorical.map((col, f) => {
      const counts = new Int32Array(levelCounts[f]);
      for (const i of members) if (col[i] >= 0) counts[col[i]] += 1;
      let mode = -1;
      let best = 0;
      for (let v = 0; v < counts.length; v += 1) if (counts[v] > best) { best = counts[v]; mode = v; }
      return mode;
    });
    return { numeric: num, categorical: cat };
  });

  let best = null;
  for (let run = 0; run < nInit; run += 1) {
    let centres;
    if (init) {
      centres = init.map((c) => ({ numeric: [...(c.numeric || [])], categorical: [...(c.categorical || [])] }));
    } else {
      // Huang-style: distinct random rows as initial prototypes.
      const r = rng.fork(`kproto-${run}`);
      const chosen = r.sampleIndices(n, Math.min(n, k));
      centres = r.shuffle(chosen).map((i) => ({ numeric: numeric.map((col) => col[i]), categorical: categorical.map((col) => col[i]) }));
    }
    const labels = new Int32Array(n).fill(-1);
    let iterations = 0;
    for (; iterations < maxIter; iterations += 1) {
      let moves = 0;
      for (let i = 0; i < n; i += 1) {
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < centres.length; c += 1) {
          const d = cost(i, centres[c]);
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
        if (labels[i] !== bestC) moves += 1;
        labels[i] = bestC;
      }
      centres = updateCentres(labels, centres);
      if (moves === 0) break;
    }
    let total = 0;
    for (let i = 0; i < n; i += 1) total += cost(i, centres[labels[i]]);
    if (!best || total < best.cost - 1e-12) best = { labels: Int32Array.from(labels), centres, cost: total, gamma, iterations: iterations + 1 };
  }
  return best;
}
