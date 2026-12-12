/**
 * Hypothesis tests and effect sizes, matching SciPy's conventions (validated
 * in scripts/analysis/stats.test.mjs against scipy.stats golden values).
 */
import { chiSquareSf, fSf, logChoose, normalTwoSided, tTwoSided } from './distributions.js';
import { rank, tieSizes } from './descriptive.js';

const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const variance = (xs, m = mean(xs)) => xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1);

/** Pairs where both values are finite numbers. */
export function completePairs(x, y) {
  const xs = [];
  const ys = [];
  for (let i = 0; i < x.length; i += 1) {
    const a = x[i];
    const b = y[i];
    if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
      xs.push(a);
      ys.push(b);
    }
  }
  return [xs, ys];
}

function pearsonR(xs, ys) {
  const n = xs.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return NaN;
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
}

function correlationResult(r, n, method) {
  if (!Number.isFinite(r) || n < 3) return { method, r: Number.isFinite(r) ? r : null, n, p: null, ci: null };
  const df = n - 2;
  const t = Math.abs(r) >= 1 ? Infinity : r * Math.sqrt(df / (1 - r * r));
  const p = Number.isFinite(t) ? tTwoSided(t, df) : 0;
  let ci = null;
  if (n > 3) {
    const z = Math.atanh(Math.max(-0.999999, Math.min(0.999999, r)));
    const se = 1 / Math.sqrt(n - 3);
    ci = [Math.tanh(z - 1.959963984540054 * se), Math.tanh(z + 1.959963984540054 * se)];
  }
  return { method, r, n, p, ci, df };
}

/** Pearson correlation with t-test p-value and Fisher-z 95% interval. */
export function pearson(x, y) {
  const [xs, ys] = completePairs(x, y);
  return correlationResult(xs.length >= 2 ? pearsonR(xs, ys) : NaN, xs.length, 'pearson');
}

/** Spearman rank correlation (scipy.stats.spearmanr). */
export function spearman(x, y) {
  const [xs, ys] = completePairs(x, y);
  if (xs.length < 2) return correlationResult(NaN, xs.length, 'spearman');
  return correlationResult(pearsonR(Array.from(rank(xs)), Array.from(rank(ys))), xs.length, 'spearman');
}

/**
 * Chi-square test of independence on an r×c table of counts (no Yates
 * correction), with Cramér's V and the smallest expected count.
 * @param {number[][]} table
 */
export function chiSquareIndependence(table) {
  const rows = table.filter((row) => row.some((v) => v > 0));
  const colTotals = [];
  for (const row of rows) row.forEach((v, j) => { colTotals[j] = (colTotals[j] || 0) + v; });
  const keepCols = colTotals.map((total, j) => (total > 0 ? j : -1)).filter((j) => j >= 0);
  const t = rows.map((row) => keepCols.map((j) => row[j]));
  const r = t.length;
  const c = keepCols.length;
  const n = t.reduce((s, row) => s + row.reduce((a, b) => a + b, 0), 0);
  if (r < 2 || c < 2 || n === 0) return { chi2: 0, df: 0, p: null, cramersV: 0, n, minExpected: 0, valid: false };
  const rowTotals = t.map((row) => row.reduce((a, b) => a + b, 0));
  const cols = keepCols.map((j) => colTotals[j]);
  let chi2 = 0;
  let minExpected = Infinity;
  let lowExpected = 0;
  for (let i = 0; i < r; i += 1) {
    for (let j = 0; j < c; j += 1) {
      const expected = (rowTotals[i] * cols[j]) / n;
      minExpected = Math.min(minExpected, expected);
      if (expected < 5) lowExpected += 1;
      chi2 += (t[i][j] - expected) ** 2 / expected;
    }
  }
  const df = (r - 1) * (c - 1);
  const cramersV = Math.sqrt(chi2 / (n * Math.min(r - 1, c - 1)));
  return {
    chi2, df, p: chiSquareSf(chi2, df), cramersV, n, minExpected,
    // Cochran's rule: no expected count below 1 and at most 20% below 5.
    valid: minExpected >= 1 && lowExpected / (r * c) <= 0.2,
  };
}

/**
 * Fisher's exact test for a 2×2 table [[a, b], [c, d]], two-sided as in
 * scipy.stats.fisher_exact (tables no more likely than the observed one).
 */
export function fisherExact(a, b, c, d) {
  const row1 = a + b;
  const col1 = a + c;
  const n = a + b + c + d;
  const lo = Math.max(0, col1 - (n - row1));
  const hi = Math.min(row1, col1);
  const logDenom = logChoose(n, col1);
  const prob = (x) => Math.exp(logChoose(row1, x) + logChoose(n - row1, col1 - x) - logDenom);
  const observed = prob(a);
  let p = 0;
  for (let x = lo; x <= hi; x += 1) {
    const px = prob(x);
    if (px <= observed * (1 + 1e-7)) p += px;
  }
  const oddsRatio = b * c === 0 ? (a * d === 0 ? NaN : Infinity) : (a * d) / (b * c);
  return { p: Math.min(1, p), oddsRatio };
}

/**
 * Mann–Whitney U (two-sided, asymptotic with tie and continuity correction,
 * as scipy.stats.mannwhitneyu(method='asymptotic')). Effect size is the
 * rank-biserial correlation (= Cliff's delta) of x relative to y.
 */
export function mannWhitney(x, y) {
  const n1 = x.length;
  const n2 = y.length;
  if (n1 === 0 || n2 === 0) return { u: null, p: null, effect: null, n1, n2 };
  const all = x.concat(y);
  const ranks = rank(all);
  let r1 = 0;
  for (let i = 0; i < n1; i += 1) r1 += ranks[i];
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const n = n1 + n2;
  const tieTerm = tieSizes(all).reduce((s, t) => s + (t ** 3 - t), 0);
  const sigma = Math.sqrt(((n1 * n2) / 12) * ((n + 1) - tieTerm / (n * (n - 1))));
  const mu = (n1 * n2) / 2;
  const u = Math.max(u1, n1 * n2 - u1);
  const z = sigma > 0 ? (u - mu - 0.5) / sigma : 0;
  return {
    u: u1,
    z,
    p: sigma > 0 ? Math.min(1, normalTwoSided(z)) : 1,
    effect: (2 * u1) / (n1 * n2) - 1,
    n1,
    n2,
  };
}

/** Kruskal–Wallis H with tie correction; effect size epsilon². */
export function kruskalWallis(groups) {
  const valid = groups.filter((g) => g.length > 0);
  const k = valid.length;
  const all = valid.flat();
  const n = all.length;
  if (k < 2 || n <= k) return { h: null, df: k - 1, p: null, epsilonSquared: null, n };
  const ranks = rank(all);
  let offset = 0;
  let h = 0;
  for (const group of valid) {
    let sum = 0;
    for (let i = 0; i < group.length; i += 1) sum += ranks[offset + i];
    offset += group.length;
    h += (sum * sum) / group.length;
  }
  h = (12 / (n * (n + 1))) * h - 3 * (n + 1);
  const tieTerm = tieSizes(all).reduce((s, t) => s + (t ** 3 - t), 0);
  const correction = 1 - tieTerm / (n ** 3 - n);
  if (correction > 0) h /= correction;
  return { h, df: k - 1, p: chiSquareSf(h, k - 1), epsilonSquared: Math.max(0, h / (n - 1)), n };
}

/** Welch's t-test with Cohen's d (pooled SD) and Hedges' g. */
export function welchT(x, y) {
  const n1 = x.length;
  const n2 = y.length;
  if (n1 < 2 || n2 < 2) return { t: null, df: null, p: null, d: null, n1, n2 };
  const m1 = mean(x);
  const m2 = mean(y);
  const v1 = variance(x, m1);
  const v2 = variance(y, m2);
  const se = Math.sqrt(v1 / n1 + v2 / n2);
  const t = se > 0 ? (m1 - m2) / se : 0;
  const df = se > 0 ? (v1 / n1 + v2 / n2) ** 2 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1)) : n1 + n2 - 2;
  const pooled = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const d = pooled > 0 ? (m1 - m2) / pooled : 0;
  const g = d * (1 - 3 / (4 * (n1 + n2) - 9));
  return { t, df, p: se > 0 ? tTwoSided(t, df) : 1, d, g, meanDiff: m1 - m2, n1, n2 };
}

/** One-way ANOVA with eta². */
export function oneWayAnova(groups) {
  const valid = groups.filter((g) => g.length > 0);
  const k = valid.length;
  const all = valid.flat();
  const n = all.length;
  if (k < 2 || n <= k) return { f: null, p: null, etaSquared: null };
  const grand = mean(all);
  let ssb = 0;
  let ssw = 0;
  for (const g of valid) {
    const m = mean(g);
    ssb += g.length * (m - grand) ** 2;
    for (const v of g) ssw += (v - m) ** 2;
  }
  const dfb = k - 1;
  const dfw = n - k;
  const f = ssw > 0 ? ssb / dfb / (ssw / dfw) : Infinity;
  return { f, dfb, dfw, p: Number.isFinite(f) ? fSf(f, dfb, dfw) : 0, etaSquared: ssb / (ssb + ssw) };
}

/** Plain-language size of an effect, using conventional thresholds. */
export function effectMagnitude(kind, value) {
  const v = Math.abs(value ?? 0);
  const scales = {
    r: [0.1, 0.3, 0.5],
    d: [0.2, 0.5, 0.8],
    cramersV: [0.1, 0.3, 0.5],
    delta: [0.147, 0.33, 0.474],
    epsilonSquared: [0.01, 0.08, 0.26],
    etaSquared: [0.01, 0.06, 0.14],
    lift: [1.2, 1.5, 2],
    w: [0.1, 0.3, 0.5],
  };
  const [small, medium, large] = scales[kind] || scales.r;
  if (kind === 'lift') {
    const ratio = Math.max(v, v > 0 ? 1 / v : 0);
    return ratio >= large ? 'large' : ratio >= medium ? 'medium' : ratio >= small ? 'small' : 'negligible';
  }
  return v >= large ? 'large' : v >= medium ? 'medium' : v >= small ? 'small' : 'negligible';
}
