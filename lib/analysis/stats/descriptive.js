/**
 * Descriptive statistics, distributions and interval estimates.
 */
import * as ss from 'simple-statistics';
import { normalInv, tInv } from './distributions.js';

/** Finite numbers from a column. */
export function numericValues(values) {
  const out = [];
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) out.push(value);
  return out;
}

/**
 * Summary of a numeric sample.
 * @param {number[]} values - finite numbers
 */
export function summarize(values, { confidence = 0.95 } = {}) {
  const n = values.length;
  if (n === 0) return { n: 0 };
  const sorted = Float64Array.from(values).sort();
  const mean = ss.mean(values);
  const sd = n > 1 ? ss.sampleStandardDeviation(values) : 0;
  const se = n > 1 ? sd / Math.sqrt(n) : NaN;
  const t = n > 1 ? tInv(1 - (1 - confidence) / 2, n - 1) : NaN;
  const q1 = ss.quantileSorted(sorted, 0.25);
  const q3 = ss.quantileSorted(sorted, 0.75);
  return {
    n,
    mean,
    sd,
    se,
    meanCI: n > 1 ? [mean - t * se, mean + t * se] : null,
    min: sorted[0],
    q1,
    median: ss.quantileSorted(sorted, 0.5),
    q3,
    max: sorted[n - 1],
    iqr: q3 - q1,
    skewness: n > 2 && sd > 0 ? ss.sampleSkewness(values) : 0,
    kurtosis: n > 3 && sd > 0 ? ss.sampleKurtosis(values) : 0,
    sum: ss.sum(values),
  };
}

/**
 * Wilson score interval for a proportion.
 * @returns {[number, number]}
 */
export function wilsonInterval(successes, n, confidence = 0.95) {
  if (n === 0) return [0, 1];
  const z = normalInv(1 - (1 - confidence) / 2);
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Proportion with its Wilson interval. */
export function proportion(successes, n, confidence = 0.95) {
  return { count: successes, n, share: n ? successes / n : 0, ci: wilsonInterval(successes, n, confidence) };
}

/**
 * Histogram with Freedman–Diaconis bin width (Sturges for tiny samples).
 * @returns {{edges:number[], counts:number[]}}
 */
export function histogram(values, { bins } = {}) {
  const n = values.length;
  if (n === 0) return { edges: [], counts: [] };
  const sorted = Float64Array.from(values).sort();
  const min = sorted[0];
  const max = sorted[n - 1];
  if (min === max) return { edges: [min, max], counts: [n] };
  let k = bins;
  if (!k) {
    const iqr = ss.quantileSorted(sorted, 0.75) - ss.quantileSorted(sorted, 0.25);
    const width = 2 * iqr * n ** (-1 / 3);
    k = width > 0 ? Math.ceil((max - min) / width) : Math.ceil(Math.log2(n) + 1);
    k = Math.min(40, Math.max(Math.ceil(Math.log2(n) + 1), k));
  }
  const width = (max - min) / k;
  const edges = Array.from({ length: k + 1 }, (_, i) => min + i * width);
  edges[k] = max;
  const counts = new Array(k).fill(0);
  for (const value of sorted) counts[Math.min(k - 1, Math.floor((value - min) / width))] += 1;
  return { edges, counts };
}

/** Frequency table of categorical values (multi-valued cells count each item). */
export function frequencies(values) {
  const counts = new Map();
  let missing = 0;
  for (const value of values) {
    if (value === null || value === undefined) {
      missing += 1;
    } else if (Array.isArray(value)) {
      for (const item of value) counts.set(String(item), (counts.get(String(item)) || 0) + 1);
    } else {
      counts.set(String(value), (counts.get(String(value)) || 0) + 1);
    }
  }
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return { entries: entries.map(([value, count]) => ({ value, count })), missing, n: values.length };
}

/** Shannon entropy (bits) of a frequency list, normalised to [0,1] by log2(k). */
export function normalisedEntropy(counts) {
  const total = counts.reduce((sum, c) => sum + c, 0);
  if (total === 0 || counts.length < 2) return 0;
  let h = 0;
  for (const c of counts) if (c > 0) h -= (c / total) * Math.log2(c / total);
  return h / Math.log2(counts.length);
}

/** Average ranks (ties share the mean rank), 1-based. */
export function rank(values) {
  const n = values.length;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const ranks = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[order[j + 1]] === values[order[i]]) j += 1;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[order[k]] = r;
    i = j + 1;
  }
  return ranks;
}

/** Sizes of tie groups, for tie corrections. */
export function tieSizes(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.values()].filter((c) => c > 1);
}

/** Robust z-scores (median / MAD), for unusual-value detection. */
export function robustZ(values) {
  const sorted = Float64Array.from(values).sort();
  const median = ss.quantileSorted(sorted, 0.5);
  const mad = ss.medianAbsoluteDeviation(values) * 1.4826;
  return values.map((v) => (mad > 0 ? (v - median) / mad : 0));
}
