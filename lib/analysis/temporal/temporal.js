/**
 * Temporal pattern analysis: aggregation into time series, trends
 * (Mann–Kendall with Sen's slope), change points (PELT), unusual periods,
 * event-window comparisons and overlap of reported harm periods.
 *
 * Dates are epoch days throughout.
 */
import { chiSquareIndependence } from '../stats/tests.js';
import { normalTwoSided } from '../stats/distributions.js';
import { epochDayToDate, formatEpochDay, toEpochDay } from '../data/values.js';
import { tieSizes } from '../stats/descriptive.js';
import { gammaln, logChoose } from '../stats/distributions.js';

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Bucket start for a day at an interval. */
export function bucketStart(day, interval) {
  const d = epochDayToDate(day);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (interval) {
    case 'day':
      return day;
    case 'week':
      return day - ((d.getUTCDay() + 6) % 7);
    case 'quarter':
      return toEpochDay(y, Math.floor(m / 3) * 3, 1);
    case 'year':
      return toEpochDay(y, 0, 1);
    default:
      return toEpochDay(y, m, 1);
  }
}

export function nextBucket(start, interval) {
  const d = epochDayToDate(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (interval) {
    case 'day': return start + 1;
    case 'week': return start + 7;
    case 'quarter': return toEpochDay(y, m + 3, 1);
    case 'year': return toEpochDay(y + 1, 0, 1);
    default: return toEpochDay(y, m + 1, 1);
  }
}

/** Intervals from finest to coarsest. */
export const INTERVALS = ['day', 'week', 'month', 'quarter', 'year'];
const FINEST_FOR_PRECISION = { day: 'day', month: 'month', year: 'year' };

/** Intervals that a field recorded at `precision` can be grouped by without inventing detail. */
export function intervalsFor(precision = 'day') {
  return INTERVALS.slice(INTERVALS.indexOf(FINEST_FOR_PRECISION[precision] || 'day'));
}

/**
 * The requested interval, made coarser when the field's values are less
 * precise: a field recorded by month is never grouped by day or week.
 */
export function clampInterval(interval, precision = 'day') {
  const allowed = intervalsFor(precision);
  return allowed.includes(interval) ? interval : allowed[0];
}

export function bucketLabel(start, interval) {
  const d = epochDayToDate(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (interval) {
    case 'day':
    case 'week':
      return formatEpochDay(start, 'day');
    case 'quarter':
      return `Q${Math.floor(m / 3) + 1} ${y}`;
    case 'year':
      return String(y);
    default:
      return `${MONTH[m]} ${y}`;
  }
}

/** Picks an interval giving roughly 8–60 buckets for the span. */
export function chooseInterval(minDay, maxDay) {
  const span = maxDay - minDay;
  if (span <= 60) return 'day';
  if (span <= 400) return 'week';
  if (span <= 365 * 5) return 'month';
  if (span <= 365 * 15) return 'quarter';
  return 'year';
}

/**
 * Aggregates a temporal column into a complete series (empty buckets kept).
 * @param {(number|null)[]} days
 * @param {object} [options]
 * @param {number[]} [options.rows]
 * @param {string} [options.interval]
 * @param {(number|null)[]} [options.values] - numeric values to aggregate
 * @param {'count'|'sum'|'mean'} [options.agg='count']
 */
export function timeSeries(days, options = {}) {
  const rows = options.rows || days.map((_, i) => i);
  const present = rows.filter((r) => days[r] !== null && days[r] !== undefined);
  if (!present.length) return { interval: options.interval || 'month', buckets: [] };
  let min = Infinity;
  let max = -Infinity;
  for (const r of present) {
    if (days[r] < min) min = days[r];
    if (days[r] > max) max = days[r];
  }
  const interval = clampInterval(options.interval || chooseInterval(min, max), options.precision);
  const buckets = [];
  const index = new Map();
  for (let start = bucketStart(min, interval); start <= max; start = nextBucket(start, interval)) {
    index.set(start, buckets.length);
    buckets.push({ start, end: nextBucket(start, interval) - 1, label: bucketLabel(start, interval), count: 0, sum: 0, n: 0, rows: [] });
  }
  for (const r of present) {
    const bucket = buckets[index.get(bucketStart(days[r], interval))];
    bucket.count += 1;
    bucket.rows.push(r);
    const v = options.values ? options.values[r] : null;
    if (typeof v === 'number' && Number.isFinite(v)) {
      bucket.sum += v;
      bucket.n += 1;
    }
  }
  const agg = options.agg || 'count';
  for (const bucket of buckets) {
    bucket.value = agg === 'sum' ? bucket.sum : agg === 'mean' ? (bucket.n ? bucket.sum / bucket.n : null) : bucket.count;
  }
  return { interval, buckets, agg };
}

/**
 * Mann–Kendall trend test (with tie correction) and Sen's slope, as
 * pymannkendall.original_test.
 * @param {number[]} values
 */
export function mannKendall(values) {
  const x = values.filter((v) => v !== null && Number.isFinite(v));
  const n = x.length;
  if (n < 4) return { n, s: 0, z: 0, p: null, slope: null, trend: 'insufficient data' };
  let s = 0;
  const slopes = [];
  for (let i = 0; i < n - 1; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      s += Math.sign(x[j] - x[i]);
      slopes.push((x[j] - x[i]) / (j - i));
    }
  }
  const ties = tieSizes(x);
  const varS = (n * (n - 1) * (2 * n + 5) - ties.reduce((acc, t) => acc + t * (t - 1) * (2 * t + 5), 0)) / 18;
  const z = s > 0 ? (s - 1) / Math.sqrt(varS) : s < 0 ? (s + 1) / Math.sqrt(varS) : 0;
  const p = varS > 0 ? normalTwoSided(z) : 1;
  slopes.sort((a, b) => a - b);
  const mid = slopes.length / 2;
  const slope = slopes.length % 2 ? slopes[Math.floor(mid)] : (slopes[mid - 1] + slopes[mid]) / 2;
  const tau = s / (0.5 * n * (n - 1));
  return { n, s, varS, z, p, tau, slope, trend: p < 0.05 ? (z > 0 ? 'increasing' : 'decreasing') : 'no trend' };
}

/**
 * Change-point detection by penalised optimal partitioning with the L2 cost
 * (changes in mean): minimises Σ segment costs + penalty × (segments − 1)
 * subject to a minimum segment length. This is the optimum PELT (Killick et
 * al. 2012) targets; the search is exact (O(n²)) for series up to
 * `exactLimit` points and applies PELT pruning beyond that. Validated
 * against ruptures.Pelt(model="l2", jump=1).
 * @param {number[]} signal
 * @param {object} [options]
 * @param {number} [options.penalty] - default 2·σ²·ln(n), σ² from a robust (MAD of differences) estimate
 * @param {number} [options.minSize=2]
 * @param {number} [options.exactLimit=3000]
 * @returns {{breakpoints:number[], penalty:number, segments:{start:number,end:number,mean:number}[]}}
 *   breakpoints are segment end indices (exclusive) ending with n, as in ruptures
 */
export function pelt(signal, options = {}) {
  const y = Float64Array.from(signal);
  const n = y.length;
  const minSize = Math.max(1, options.minSize ?? 2);
  const exactLimit = options.exactLimit ?? 3000;
  const cs = new Float64Array(n + 1);
  const cs2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    cs[i + 1] = cs[i] + y[i];
    cs2[i + 1] = cs2[i] + y[i] * y[i];
  }
  let penalty = options.penalty;
  if (penalty === undefined) {
    const diffs = [];
    for (let i = 1; i < n; i += 1) diffs.push(Math.abs(y[i] - y[i - 1]));
    diffs.sort((a, b) => a - b);
    const sigma = diffs.length ? diffs[Math.floor(diffs.length / 2)] / 0.6745 / Math.SQRT2 : 0;
    const total = n ? cs2[n] / n - (cs[n] / n) ** 2 : 0;
    const variance = sigma > 0 ? sigma * sigma : total > 0 ? total : 1;
    penalty = 2 * variance * Math.log(Math.max(2, n));
  }
  if (n < 2 * minSize) return { breakpoints: n ? [n] : [], penalty, segments: n ? [segmentOf(y, 0, n)] : [] };
  const cost = (s, e) => {
    const sum = cs[e] - cs[s];
    return cs2[e] - cs2[s] - (sum * sum) / (e - s);
  };
  const F = new Float64Array(n + 1).fill(Infinity);
  const last = new Int32Array(n + 1).fill(-1);
  F[0] = -penalty;
  let candidates = [0];
  const prune = n > exactLimit;
  for (let t = minSize; t <= n; t += 1) {
    let best = Infinity;
    let bestS = -1;
    for (const s of candidates) {
      if (t - s < minSize || !Number.isFinite(F[s])) continue;
      const v = F[s] + cost(s, t) + penalty;
      if (bestS < 0 || v < best - 1e-9 * Math.max(1, Math.abs(best))) {
        best = v;
        bestS = s;
      }
    }
    F[t] = best;
    last[t] = bestS;
    if (prune) candidates = candidates.filter((s) => t - s < minSize || F[s] + cost(s, t) <= F[t]);
    if (Number.isFinite(F[t]) && t <= n - minSize) candidates.push(t);
  }
  const breakpoints = [];
  for (let t = n; t > 0; t = last[t]) breakpoints.push(t);
  breakpoints.reverse();
  const segments = [];
  let start = 0;
  for (const end of breakpoints) {
    segments.push(segmentOf(y, start, end));
    start = end;
  }
  return { breakpoints, penalty, segments, cost: F[n] };
}

function segmentOf(y, start, end) {
  let sum = 0;
  for (let i = start; i < end; i += 1) sum += y[i];
  return { start, end, mean: end > start ? sum / (end - start) : 0 };
}

/**
 * Buckets whose counts are unusually high or low relative to the series
 * (Poisson tail around the median count). Returns a z-like score per bucket.
 */
export function unusualPeriods(buckets, { threshold = 0.01 } = {}) {
  const counts = buckets.map((b) => b.count).sort((a, b) => a - b);
  if (counts.length < 4) return [];
  const baseline = Math.max(0.5, counts[Math.floor(counts.length / 2)]);
  const out = [];
  for (const bucket of buckets) {
    const k = bucket.count;
    const upper = poissonUpperTail(k, baseline);
    const lower = poissonLowerTail(k, baseline);
    const p = Math.min(1, 2 * Math.min(upper, lower));
    if (p < threshold) out.push({ ...bucketSummary(bucket), expected: baseline, p, direction: k > baseline ? 'high' : 'low' });
  }
  return out;
}

const bucketSummary = (b) => ({ start: b.start, end: b.end, label: b.label, count: b.count });

function poissonPmfLog(k, lambda) {
  return k * Math.log(lambda) - lambda - gammaln(k + 1);
}
function poissonUpperTail(k, lambda) {
  let p = 0;
  for (let i = 0; i < k; i += 1) p += Math.exp(poissonPmfLog(i, lambda));
  return Math.max(0, 1 - p);
}
function poissonLowerTail(k, lambda) {
  let p = 0;
  for (let i = 0; i <= k; i += 1) p += Math.exp(poissonPmfLog(i, lambda));
  return Math.min(1, p);
}

/**
 * Compares activity and composition before and after dated events.
 * Rate change: conditional binomial test of counts in equal windows.
 * Composition: chi-square of each categorical field's distribution before vs after.
 * @param {(number|null)[]} days - event-relative date per row (e.g. intake date)
 * @param {{id:string,label:string,day:number}[]} events
 * @param {object} [options]
 * @param {number} [options.windowDays=90]
 * @param {{key:string,label:string,values:(string|null)[]}[]} [options.compositionFields]
 */
export function eventWindows(days, events, options = {}) {
  const windowDays = options.windowDays ?? 90;
  const out = [];
  for (const event of events) {
    const before = [];
    const after = [];
    days.forEach((day, r) => {
      if (day === null || day === undefined) return;
      if (day >= event.day - windowDays && day < event.day) before.push(r);
      else if (day >= event.day && day < event.day + windowDays) after.push(r);
    });
    const k = before.length + after.length;
    let p = null;
    if (k > 0) {
      // Under equal rates, `after` ~ Binomial(k, 0.5).
      const x = after.length;
      let tail = 0;
      const pmf = (i) => Math.exp(logChoose(k, i) - k * Math.LN2);
      const observed = pmf(x);
      for (let i = 0; i <= k; i += 1) if (pmf(i) <= observed * (1 + 1e-7)) tail += pmf(i);
      p = Math.min(1, tail);
    }
    const composition = [];
    for (const field of options.compositionFields || []) {
      const levels = new Map();
      const table = [[], []];
      const add = (row, side) => {
        const value = field.values[row];
        if (value === null || value === undefined) return;
        const values = Array.isArray(value) ? value : [value];
        for (const v of values) {
          if (!levels.has(v)) {
            levels.set(v, levels.size);
            table[0].push(0);
            table[1].push(0);
          }
          table[side][levels.get(v)] += 1;
        }
      };
      before.forEach((r) => add(r, 0));
      after.forEach((r) => add(r, 1));
      if (levels.size < 2 || !before.length || !after.length) continue;
      const chi = chiSquareIndependence(table);
      if (chi.p === null) continue;
      const shares = [...levels.keys()].map((value, j) => ({
        value,
        before: table[0][j] / Math.max(1, table[0].reduce((a, b) => a + b, 0)),
        after: table[1][j] / Math.max(1, table[1].reduce((a, b) => a + b, 0)),
      })).sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
      composition.push({ field: field.key, label: field.label, chi2: chi.chi2, df: chi.df, p: chi.p, cramersV: chi.cramersV, valid: chi.valid, largestShift: shares[0] });
    }
    out.push({
      event,
      windowDays,
      before: before.length,
      after: after.length,
      rateRatio: before.length ? after.length / before.length : null,
      p,
      composition,
      rowsBefore: before,
      rowsAfter: after,
    });
  }
  return out;
}

/**
 * How many participants' reported harm periods cover each bucket — the
 * period most participants share.
 * @param {([number, number]|null)[]} intervals
 */
export function intervalOverlap(intervals, { interval, precision } = {}) {
  const present = intervals.filter(Boolean);
  if (!present.length) return { buckets: [], peak: null };
  const min = Math.min(...present.map((v) => v[0]));
  const max = Math.max(...present.map((v) => v[1]));
  const step = clampInterval(interval || (max - min > 365 * 6 ? 'quarter' : 'month'), precision);
  const buckets = [];
  for (let start = bucketStart(min, step); start <= max; start = nextBucket(start, step)) {
    const end = nextBucket(start, step) - 1;
    let count = 0;
    for (const [s, e] of present) if (s <= end && e >= start) count += 1;
    buckets.push({ start, end, label: bucketLabel(start, step), count, share: count / present.length });
  }
  const peak = buckets.reduce((best, b) => (b.count > (best?.count ?? -1) ? b : best), null);
  // Longest contiguous run where at least half the participants are covered.
  let run = null;
  let current = null;
  for (const b of buckets) {
    if (b.share >= 0.5) {
      current = current ? { ...current, end: b.end, endLabel: b.label } : { start: b.start, end: b.end, startLabel: b.label, endLabel: b.label };
      if (!run || current.end - current.start > run.end - run.start) run = current;
    } else {
      current = null;
    }
  }
  return { interval: step, buckets, peak, majorityPeriod: run, participants: present.length };
}
