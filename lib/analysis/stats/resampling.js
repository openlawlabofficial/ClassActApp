/**
 * Resampling: bootstrap confidence intervals, permutation tests and
 * split-half (discovery / validation) partitions. All take a seeded RNG.
 */

/**
 * Percentile bootstrap interval for a statistic of row indices.
 * @param {number} n - number of rows
 * @param {(rows: Int32Array) => number} statistic
 * @param {import('../core/random.js').Rng} rng
 */
export function bootstrapInterval(n, statistic, rng, { runs = 200, confidence = 0.95 } = {}) {
  const values = [];
  for (let b = 0; b < runs; b += 1) {
    const value = statistic(rng.bootstrapIndices(n));
    if (Number.isFinite(value)) values.push(value);
  }
  if (values.length < runs * 0.5) return { ci: null, runs: values.length };
  values.sort((a, b) => a - b);
  const lo = values[Math.floor(((1 - confidence) / 2) * (values.length - 1))];
  const hi = values[Math.ceil((1 - (1 - confidence) / 2) * (values.length - 1))];
  return { ci: [lo, hi], runs: values.length, sd: stdev(values) };
}

function stdev(values) {
  const m = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, values.length - 1));
}

/**
 * Permutation p-value: how often a statistic of shuffled labels is at least
 * as extreme as the observed one (with the +1 correction).
 * @param {unknown[]} labels
 * @param {(labels: unknown[]) => number} statistic - larger = more extreme
 */
export function permutationPValue(labels, statistic, rng, { runs = 200 } = {}) {
  const observed = statistic(labels);
  let extreme = 0;
  for (let b = 0; b < runs; b += 1) {
    if (statistic(rng.shuffle(labels)) >= observed - 1e-12) extreme += 1;
  }
  return { observed, p: (extreme + 1) / (runs + 1), runs };
}

/**
 * Deterministic split of row indices into discovery and validation halves.
 * @returns {{discovery: number[], validation: number[]}}
 */
export function splitHalf(rows, rng, share = 0.5) {
  const shuffled = rng.shuffle(rows);
  const cut = Math.round(shuffled.length * share);
  return {
    discovery: shuffled.slice(0, cut).sort((a, b) => a - b),
    validation: shuffled.slice(cut).sort((a, b) => a - b),
  };
}
