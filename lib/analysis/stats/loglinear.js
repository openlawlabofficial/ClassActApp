/**
 * Log-linear test of the highest-order interaction in a k-way contingency
 * table: does the joint distribution of k characteristics differ from what
 * all their (k−1)-way relationships together predict?
 *
 * The expected table is the maximum-likelihood fit of the hierarchical
 * log-linear model containing every (k−1)-way margin, found by iterative
 * proportional fitting (Deming & Stephan 1940; Bishop, Fienberg & Holland
 * 1975). The likelihood-ratio statistic
 *     G² = 2 Σ observed · ln(observed / expected)
 * is χ² with Π(levels − 1) degrees of freedom. A significant result is a
 * genuine k-way relationship: it cannot be explained by any combination of
 * single, pairwise, …, (k−1)-way structure. For k = 2 this is the ordinary
 * G-test of independence.
 *
 * Validated against statsmodels (Poisson GLM deviance of the model without
 * the k-way term) in scripts/analysis/higher-order.test.mjs.
 */
import { chiSquareSf } from './distributions.js';

/**
 * Counts a k-way table from integer codes (-1 = missing; such rows are skipped).
 * @param {Int32Array[]} codeArrays - one per variable
 * @param {number[]} dims - levels per variable
 * @param {ArrayLike<number>} [rows] - row positions to count (default all)
 */
export function countTable(codeArrays, dims, rows) {
  const size = dims.reduce((p, d) => p * d, 1);
  const table = new Float64Array(size);
  const k = dims.length;
  const n = codeArrays[0].length;
  const total = rows ? rows.length : n;
  const at = rows ? (i) => rows[i] : (i) => i;
  // Fast paths for the orders screened most often.
  if (k === 3) {
    const [a, b, c] = codeArrays;
    const [, db, dc] = dims;
    for (let i = 0; i < total; i += 1) {
      const r = at(i);
      const x = a[r];
      const y = b[r];
      const z = c[r];
      if (x >= 0 && y >= 0 && z >= 0) table[(x * db + y) * dc + z] += 1;
    }
    return table;
  }
  if (k === 4) {
    const [a, b, c, d] = codeArrays;
    const [, db, dc, dd] = dims;
    for (let i = 0; i < total; i += 1) {
      const r = at(i);
      const x = a[r];
      const y = b[r];
      const z = c[r];
      const w = d[r];
      if (x >= 0 && y >= 0 && z >= 0 && w >= 0) table[((x * db + y) * dc + z) * dd + w] += 1;
    }
    return table;
  }
  for (let i = 0; i < total; i += 1) {
    const r = at(i);
    let idx = 0;
    let skip = false;
    for (let j = 0; j < k; j += 1) {
      const c = codeArrays[j][r];
      if (c < 0) {
        skip = true;
        break;
      }
      idx = idx * dims[j] + c;
    }
    if (!skip) table[idx] += 1;
  }
  return table;
}

/** Strides for row-major indexing (last axis fastest). */
function stridesOf(dims) {
  const strides = new Array(dims.length);
  let s = 1;
  for (let j = dims.length - 1; j >= 0; j -= 1) {
    strides[j] = s;
    s *= dims[j];
  }
  return strides;
}

/** Index into the margin obtained by summing out axis j. */
const marginIndex = (idx, stride, dim) => (idx % stride) + Math.floor(idx / (stride * dim)) * stride;

/**
 * Fits the model with all (k−1)-way margins and tests the k-way term.
 * Empty levels must be removed beforehand (see compactTable).
 * @param {Float64Array} observed - row-major counts
 * @param {number[]} dims
 * @param {{maxIterations?: number, tolerance?: number}} [options]
 * @returns {{g2:number, df:number, p:number, n:number, fitted:Float64Array, iterations:number,
 *   excessShare:number, w:number, sparse:boolean, approximate:boolean, minExpected:number}}
 */
export function highestInteractionTest(observed, dims, options = {}) {
  const maxIterations = options.maxIterations ?? 200;
  const tolerance = options.tolerance ?? 1e-9;
  const k = dims.length;
  const size = observed.length;
  const strides = stridesOf(dims);
  const n = observed.reduce((s, v) => s + v, 0);
  const fitted = new Float64Array(size).fill(n > 0 ? n / size : 0);
  if (k < 2 || n === 0) {
    return { g2: 0, df: 0, p: 1, n, fitted, iterations: 0, excessShare: 0, w: 0, sparse: true, approximate: true, minExpected: 0 };
  }
  // Margin index of every cell for each summed-out axis, computed once.
  const marginOf = dims.map((d, j) => {
    const map = new Int32Array(size);
    for (let idx = 0; idx < size; idx += 1) map[idx] = marginIndex(idx, strides[j], d);
    return map;
  });
  // Observed margins for each axis summed out: these are the (k−1)-way margins.
  const margins = dims.map((d, j) => {
    const m = new Float64Array(size / d);
    const map = marginOf[j];
    for (let idx = 0; idx < size; idx += 1) m[map[idx]] += observed[idx];
    return m;
  });
  const fitMargins = dims.map((d) => new Float64Array(size / d));
  let iterations = 0;
  for (; iterations < maxIterations; iterations += 1) {
    let maxChange = 0;
    for (let j = 0; j < k; j += 1) {
      const map = marginOf[j];
      const fit = fitMargins[j];
      const target = margins[j];
      fit.fill(0);
      for (let idx = 0; idx < size; idx += 1) fit[map[idx]] += fitted[idx];
      for (let idx = 0; idx < size; idx += 1) {
        const mi = map[idx];
        const next = fit[mi] > 0 ? (fitted[idx] * target[mi]) / fit[mi] : 0;
        const change = Math.abs(next - fitted[idx]);
        if (change > maxChange) maxChange = change;
        fitted[idx] = next;
      }
    }
    if (maxChange <= tolerance * Math.max(1, n)) {
      iterations += 1;
      break;
    }
  }
  let g2 = 0;
  let excess = 0;
  let zeroFitted = 0;
  let small = 0;
  let minExpected = Infinity;
  for (let idx = 0; idx < size; idx += 1) {
    const o = observed[idx];
    const e = fitted[idx];
    if (e <= 1e-12) {
      zeroFitted += 1;
      continue;
    }
    if (o > 0) g2 += 2 * o * Math.log(o / e);
    if (o > e) excess += o - e;
    if (e < 5) small += 1;
    if (e < minExpected) minExpected = e;
  }
  g2 = Math.max(0, g2);
  const nominalDf = dims.reduce((p, d) => p * (d - 1), 1);
  // Cells fixed at zero by empty lower-order margins carry no information.
  const df = Math.max(1, nominalDf - zeroFitted);
  return {
    g2,
    df,
    p: chiSquareSf(g2, df),
    n,
    fitted,
    iterations,
    excessShare: excess / n,
    w: Math.sqrt(g2 / n),
    sparse: minExpected < 1 || small / Math.max(1, size - zeroFitted) > 0.2,
    approximate: zeroFitted > 0,
    minExpected: Number.isFinite(minExpected) ? minExpected : 0,
  };
}

/**
 * Drops levels that never occur so degrees of freedom are not inflated.
 * @returns {{table: Float64Array, dims: number[], levelMaps: number[][]}} levelMaps[j][newLevel] = old level
 */
export function compactTable(table, dims) {
  const k = dims.length;
  const strides = stridesOf(dims);
  const used = dims.map((d) => new Float64Array(d));
  for (let idx = 0; idx < table.length; idx += 1) {
    if (!table[idx]) continue;
    for (let j = 0; j < k; j += 1) used[j][Math.floor(idx / strides[j]) % dims[j]] += table[idx];
  }
  const levelMaps = used.map((u) => [...u.keys()].filter((l) => u[l] > 0));
  const newDims = levelMaps.map((m) => m.length);
  if (newDims.every((d, j) => d === dims[j])) return { table, dims, levelMaps };
  const remap = levelMaps.map((m, j) => {
    const r = new Int32Array(dims[j]).fill(-1);
    m.forEach((old, i) => { r[old] = i; });
    return r;
  });
  const newStrides = stridesOf(newDims);
  const out = new Float64Array(newDims.reduce((p, d) => p * Math.max(1, d), 1));
  for (let idx = 0; idx < table.length; idx += 1) {
    if (!table[idx]) continue;
    let nidx = 0;
    for (let j = 0; j < k; j += 1) nidx += remap[j][Math.floor(idx / strides[j]) % dims[j]] * newStrides[j];
    out[nidx] += table[idx];
  }
  return { table: out, dims: newDims, levelMaps };
}

/** Decodes a row-major index into per-axis levels. */
export function cellLevels(idx, dims) {
  const out = new Array(dims.length);
  for (let j = dims.length - 1; j >= 0; j -= 1) {
    out[j] = idx % dims[j];
    idx = Math.floor(idx / dims[j]);
  }
  return out;
}

/** Sums out every axis not in `keep`, returning the sub-table and its dims. */
export function marginalTable(table, dims, keep) {
  const strides = stridesOf(dims);
  const subDims = keep.map((j) => dims[j]);
  const subStrides = stridesOf(subDims);
  const out = new Float64Array(subDims.reduce((p, d) => p * d, 1));
  for (let idx = 0; idx < table.length; idx += 1) {
    if (!table[idx]) continue;
    let sidx = 0;
    keep.forEach((j, a) => { sidx += (Math.floor(idx / strides[j]) % dims[j]) * subStrides[a]; });
    out[sidx] += table[idx];
  }
  return { table: out, dims: subDims };
}

/**
 * The 2^k table of k binary indicators from the counts of every subset
 * (inclusion–exclusion), e.g. from frequent-itemset supports. Bit j of a
 * cell index (most significant first) is 1 when item j is present.
 * @param {number} k
 * @param {(subsetMask: number) => number} countOfMask - rows having every item in the mask (mask 0 → n)
 */
export function indicatorTableFromSubsetCounts(k, countOfMask) {
  const size = 1 << k;
  const table = new Float64Array(size);
  const full = size - 1;
  for (let present = 0; present < size; present += 1) {
    const absent = full & ~present;
    let total = 0;
    // Enumerate subsets U of `absent`.
    for (let u = absent; ; u = (u - 1) & absent) {
      const sign = popcount(u) % 2 ? -1 : 1;
      total += sign * countOfMask(present | u);
      if (u === 0) break;
    }
    // Map the mask (bit j = item j) to row-major index (item 0 most significant).
    let idx = 0;
    for (let j = 0; j < k; j += 1) idx = idx * 2 + ((present >> j) & 1);
    table[idx] = Math.max(0, total);
  }
  return table;
}

function popcount(v) {
  let c = 0;
  while (v) {
    v &= v - 1;
    c += 1;
  }
  return c;
}

/**
 * Monte-Carlo check of the χ² approximation for sparse tables: simulates
 * tables of the same size from the fitted lower-order model and refits it,
 * returning the share of simulated G² at least as large as the observed one.
 * @param {Float64Array} fitted - fitted table under the lower-order model
 * @param {number[]} dims
 * @param {number} g2 - observed statistic
 * @param {import('../core/random.js').Rng} rng
 * @param {number} [simulations=999]
 */
export function monteCarloHighestInteraction(fitted, dims, g2, rng, simulations = 999) {
  const n = Math.round(fitted.reduce((s, v) => s + v, 0));
  const cumulative = new Float64Array(fitted.length);
  let acc = 0;
  for (let i = 0; i < fitted.length; i += 1) {
    acc += fitted[i] / n;
    cumulative[i] = acc;
  }
  let exceed = 0;
  const table = new Float64Array(fitted.length);
  for (let s = 0; s < simulations; s += 1) {
    table.fill(0);
    for (let r = 0; r < n; r += 1) {
      const u = rng.next() * acc;
      let lo = 0;
      let hi = cumulative.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cumulative[mid] < u) lo = mid + 1;
        else hi = mid;
      }
      table[lo] += 1;
    }
    const compact = compactTable(table, dims);
    if (compact.dims.some((d) => d < 2)) continue;
    if (highestInteractionTest(compact.table, compact.dims, { maxIterations: 100, tolerance: 1e-7 }).g2 >= g2 - 1e-9) exceed += 1;
  }
  return { p: (exceed + 1) / (simulations + 1), simulations };
}
