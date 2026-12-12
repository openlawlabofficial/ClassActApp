/**
 * Data Studio: executes a declarative analysis spec. Every analysis a user
 * builds — and every finding saved from Explore or Class Cohesion — is one of
 * these specs, so it can be re-run when the data changes and reproduced
 * exactly from its saved parameters.
 *
 * StudioSpec:
 *   {
 *     population?: { filter?, rowIds?, excludeRowIds? },
 *     directives?: { include, exclude, require, prioritise, targets },
 *     analysis: { type, ...type-specific parameters },
 *     visualization?: { type?, title? }   // optional override of the default chart
 *   }
 */
import * as ss from 'simple-statistics';
import { ValidationError } from '../core/errors.js';
import { BitSet } from '../core/bitset.js';
import { resolvePopulation } from '../data/filter.js';
import { formatValue } from '../data/dataset.js';
import { describeItem } from '../data/itemize.js';
import { summarize, histogram, frequencies } from '../stats/descriptive.js';
import { chiSquareIndependence, fisherExact, kruskalWallis, mannWhitney, pearson, spearman } from '../stats/tests.js';
import { benjaminiHochberg } from '../stats/multiple.js';
import { bucketStart, clampInterval, nextBucket, pelt, mannKendall } from '../temporal/temporal.js';
import { measureFormatOf, valueFormatOf } from '../viz/format.js';
import { fpGrowth, fpMax, closedItemsets } from '../patterns/fpgrowth.js';
import { apriori } from '../patterns/apriori.js';
import { associationRules } from '../patterns/rules.js';
import { discoverSubgroups } from '../subgroups/search.js';
import { screenInteractions } from '../interactions/associations.js';
import { hdbscan } from '../clustering/hdbscan.js';
import { dbscan, suggestEps } from '../clustering/dbscan.js';
import { kmeans, kprototypes } from '../clustering/partitional.js';
import { linkage, cutTree, suggestCuts } from '../clustering/hierarchical.js';
import { silhouette } from '../clustering/validation.js';
import { profileClusters } from '../clustering/profile.js';
import { isolationForest, localOutlierFactor, patternOutlierFactor, rankNormalise } from '../outliers/outliers.js';
import { pca, pcoa, umap, tsne, trustworthiness, PROJECTION_CAVEAT } from '../projection/projection.js';
import { prepare, rowIdsOf } from '../operations/prepare.js';
import { analyzeCohesion } from '../cohesion/cohesion.js';
import { JsQueryBackend, groupLabel } from './query.js';
import {
  barSpec, boxOf, boxSpec, heatmapSpec, histogramSpec, lineSpec, patternBarsSpec, projectionSpec, scatterSpec, stackedBarSpec, tableSpec,
} from '../viz/spec.js';

export const STUDIO_TYPES = [
  'summary', 'distribution', 'aggregate', 'crosstab', 'correlation', 'compare', 'timeseries', 'scatter',
  'patterns', 'subgroups', 'interactions', 'clusters', 'outliers', 'projection', 'cohesion',
];

const fieldOf = (dataset, key) => {
  const field = dataset.fields.find((f) => f.key === key);
  if (!field) throw new ValidationError(`Unknown field “${key}”.`, { field: key });
  return field;
};

/**
 * @param {object} dataset
 * @param {object} spec - StudioSpec
 * @param {import('../core/context.js').ExecutionContext} ctx
 * @param {{queryBackend?: object}} [options]
 */
export async function runStudio(dataset, spec, ctx, options = {}) {
  if (!spec || !spec.analysis || !STUDIO_TYPES.includes(spec.analysis.type)) {
    throw new ValidationError(`Analysis type must be one of: ${STUDIO_TYPES.join(', ')}.`);
  }
  const backend = options.queryBackend || new JsQueryBackend();
  const rows = resolvePopulation(dataset, spec.population);
  const a = spec.analysis;
  const env = { dataset, spec, ctx, rows, backend, a };
  ctx.uses('studio.query');
  let result;
  switch (a.type) {
    case 'summary': result = summary(env); break;
    case 'distribution': result = distribution(env); break;
    case 'aggregate': result = await aggregate(env); break;
    case 'crosstab': result = await crosstab(env); break;
    case 'correlation': result = correlation(env); break;
    case 'compare': result = compare(env); break;
    case 'timeseries': result = await timeseries(env); break;
    case 'scatter': result = scatter(env); break;
    case 'patterns': result = patterns(env); break;
    case 'subgroups': result = subgroups(env); break;
    case 'interactions': result = interactions(env); break;
    case 'clusters': result = await clusters(env); break;
    case 'outliers': result = await outliers(env); break;
    case 'projection': result = await projection(env); break;
    case 'cohesion': result = (await analyzeCohesion(dataset, spec, ctx)).report; break;
    default: throw new ValidationError(`Unsupported analysis type “${a.type}”.`);
  }
  if (spec.visualization && result.visualization) {
    result.visualization = { ...result.visualization, ...(spec.visualization.title ? { title: spec.visualization.title } : {}) };
  }
  return { type: a.type, population: { count: rows.length, total: dataset.rowCount }, queryBackend: backend.name, ...result };
}

function summary({ dataset, rows, a }) {
  const keys = a.fields || dataset.fields.filter((f) => f.eligible).map((f) => f.key);
  const out = keys.map((key) => {
    const field = fieldOf(dataset, key);
    const values = rows.map((r) => dataset.columns[key][r]);
    const present = values.filter((v) => v !== null && v !== undefined);
    const base = { field: key, label: field.label, type: field.type, completeness: rows.length ? present.length / rows.length : 0, missing: rows.length - present.length };
    if (field.type === 'numeric') return { ...base, stats: summarize(present) };
    if (field.type === 'temporal') {
      const s = present.length ? summarize(present) : { n: 0 };
      return { ...base, earliest: present.length ? formatValue(field, s.min) : null, latest: present.length ? formatValue(field, s.max) : null, median: present.length ? formatValue(field, Math.round(s.median)) : null };
    }
    if (field.type === 'interval') return base;
    const f = frequencies(values);
    return { ...base, distinct: f.entries.length, top: f.entries.slice(0, 10) };
  });
  return {
    fields: out,
    visualization: tableSpec({
      title: 'Summary',
      columns: ['Field', 'Type', 'Recorded', 'Typical value'],
      rows: out.map((f) => [f.label, f.type, f.completeness, f.stats ? `median ${formatValue(fieldOf(dataset, f.field), f.stats.median)}` : f.top ? f.top[0]?.value ?? '' : f.median ?? '']),
    }),
  };
}

function distribution({ dataset, rows, a }) {
  const field = fieldOf(dataset, a.field);
  const values = rows.map((r) => dataset.columns[field.key][r]);
  if (field.type === 'numeric') {
    const present = values.filter((v) => typeof v === 'number');
    const h = histogram(present, { bins: a.bins });
    const edgeFormat = field.format === 'currency' || field.format === 'percent' ? valueFormatOf(field) : undefined;
    return { field: field.key, stats: summarize(present), histogram: h, missing: values.length - present.length, visualization: histogramSpec({ title: `Distribution of ${field.label}`, edges: h.edges, counts: h.counts, unit: field.unit, edgeFormat }) };
  }
  if (field.type === 'temporal' || field.type === 'interval') {
    return timeseriesSync({ dataset, rows, field, interval: a.interval });
  }
  const f = frequencies(values);
  const top = f.entries.slice(0, a.limit ?? 20);
  const label = (v) => (field.type === 'binary' ? (v === 'true' ? 'Yes' : 'No') : v);
  return {
    field: field.key,
    frequencies: f.entries,
    missing: f.missing,
    visualization: barSpec({ title: field.label, categories: top.map((e) => label(e.value)), values: top.map((e) => (a.share ? e.count / rows.length : e.count)), valueLabel: a.share ? 'Share' : 'Participants' }),
  };
}

async function aggregate({ dataset, rows, a, backend }) {
  const res = await backend.aggregate(dataset, { filter: a.filter, groupBy: a.groupBy || [], measures: a.measures, includeMissing: a.includeMissing, sort: a.sort, limit: a.limit }, rows);
  const groupCount = (a.groupBy || []).length;
  const measureIdx = groupCount;
  const firstMeasure = (a.measures || [])[0];
  const valueFormat = firstMeasure?.field ? measureFormatOf(fieldOf(dataset, firstMeasure.field), firstMeasure.agg) : null;
  let visualization;
  if (groupCount === 1) {
    const g = typeof a.groupBy[0] === 'string' ? { field: a.groupBy[0] } : a.groupBy[0];
    const field = fieldOf(dataset, g.field);
    const categories = res.labels.map((l) => l[0]);
    const values = res.rows.map((r) => r[measureIdx]);
    visualization = field.type === 'temporal'
      ? lineSpec({ title: res.columnLabels[measureIdx], x: categories, series: [{ name: res.columnLabels[measureIdx], values }], valueFormat })
      : barSpec({ title: `${res.columnLabels[measureIdx]} by ${field.label}`, categories, values, valueLabel: res.columnLabels[measureIdx], valueFormat });
  } else if (groupCount === 2) {
    const xs = [...new Set(res.labels.map((l) => l[0]))];
    const ys = [...new Set(res.labels.map((l) => l[1]))];
    const values = ys.map((y) => xs.map((x) => {
      const k = res.labels.findIndex((l) => l[0] === x && l[1] === y);
      return k >= 0 ? res.rows[k][measureIdx] : null;
    }));
    visualization = heatmapSpec({ title: res.columnLabels[measureIdx], xCategories: xs, yCategories: ys, values, valueLabel: res.columnLabels[measureIdx], valueFormat });
  } else {
    // Calculated dates and amounts are shown in their own terms, never as raw numbers.
    const formats = (a.measures || []).map((m) => (m.field ? measureFormatOf(fieldOf(dataset, m.field), m.agg) : null));
    visualization = tableSpec({ title: 'Results', columns: res.columnLabels, rows: res.rows.map((r, i) => [...res.labels[i], ...r.slice(groupCount).map((v, j) => (formats[j] && typeof v === 'number' ? formatValue({ ...fieldOf(dataset, a.measures[j].field) }, v) : v))]) });
  }
  return { table: res, visualization };
}

async function crosstab({ dataset, rows, a, backend }) {
  const rowField = fieldOf(dataset, a.rows);
  const colField = fieldOf(dataset, a.columns);
  const res = await backend.aggregate(dataset, { filter: a.filter, groupBy: [a.rows, a.columns], measures: [{ agg: 'count', as: 'n' }], includeMissing: false }, rows);
  const rowLevels = [...new Set(res.rows.map((r) => r[0]))];
  const colLevels = [...new Set(res.rows.map((r) => r[1]))];
  const counts = rowLevels.map((rv) => colLevels.map((cv) => {
    const hit = res.rows.find((r) => r[0] === rv && r[1] === cv);
    return hit ? hit[2] : 0;
  }));
  const chi = chiSquareIndependence(counts);
  let test = { test: 'chi-square', chi2: chi.chi2, df: chi.df, p: chi.p, cramersV: chi.cramersV, valid: chi.valid };
  if (counts.length === 2 && counts[0].length === 2 && !chi.valid) {
    const f = fisherExact(counts[0][0], counts[0][1], counts[1][0], counts[1][1]);
    test = { ...test, test: 'fisher-exact', p: f.p, oddsRatio: f.oddsRatio };
  }
  const total = counts.flat().reduce((s, v) => s + v, 0);
  const normalize = a.normalize || 'none';
  const norm = counts.map((row, i) => row.map((v, j) => {
    if (normalize === 'row') return row.reduce((s, x) => s + x, 0) ? v / row.reduce((s, x) => s + x, 0) : 0;
    if (normalize === 'column') {
      const col = counts.reduce((s, r) => s + r[j], 0);
      return col ? v / col : 0;
    }
    if (normalize === 'all') return total ? v / total : 0;
    return v;
  }));
  const rowLabels = rowLevels.map((v) => groupLabel({ type: rowField.type }, v));
  const colLabels = colLevels.map((v) => groupLabel({ type: colField.type }, v));
  return {
    rows: rowLabels,
    columns: colLabels,
    counts,
    values: norm,
    normalize,
    test,
    caveats: ['Association between two characteristics does not show that one causes the other.'],
    visualization: normalize === 'row'
      ? stackedBarSpec({ title: `${colField.label} by ${rowField.label}`, categories: rowLabels, series: colLabels.map((c, j) => ({ name: c, values: norm.map((r) => r[j]) })) })
      : heatmapSpec({ title: `${rowField.label} × ${colField.label}`, xCategories: colLabels, yCategories: rowLabels, values: norm, valueLabel: normalize === 'none' ? 'Participants' : 'Share' }),
  };
}

function correlation({ dataset, rows, a }) {
  const keys = a.fields || dataset.fields.filter((f) => f.eligible && f.type === 'numeric' && !f.constant).map((f) => f.key);
  const method = a.method === 'pearson' ? pearson : spearman;
  const cols = keys.map((k) => rows.map((r) => dataset.columns[k][r]));
  const n = keys.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(1));
  const pairs = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const res = method(cols[i], cols[j]);
      matrix[i][j] = res.r;
      matrix[j][i] = res.r;
      pairs.push({ a: keys[i], b: keys[j], r: res.r, p: res.p, n: res.n, ci: res.ci });
    }
  }
  const q = benjaminiHochberg(pairs.map((p) => p.p));
  pairs.forEach((p, k) => { p.q = q[k]; });
  const labels = keys.map((k) => fieldOf(dataset, k).label);
  return {
    method: a.method === 'pearson' ? 'pearson' : 'spearman',
    fields: keys,
    matrix,
    pairs,
    caveats: ['Correlation is not causation; q-values control the false discovery rate across all pairs shown.'],
    visualization: heatmapSpec({ title: `${a.method === 'pearson' ? 'Pearson' : 'Spearman'} correlations`, xCategories: labels, yCategories: labels, values: matrix, valueLabel: 'Correlation', min: -1, max: 1 }),
  };
}

function compare({ dataset, rows, a }) {
  const field = fieldOf(dataset, a.field);
  const by = fieldOf(dataset, a.groupBy);
  // Dates group by month (or the field's coarser precision) and keep calendar order.
  const interval = by.type === 'temporal' ? clampInterval(a.interval || 'month', by.datePrecision) : null;
  const groups = new Map();
  const order = new Map();
  for (const r of rows) {
    const g = dataset.columns[by.key][r];
    const v = dataset.columns[field.key][r];
    if (g === null || g === undefined || v === null || v === undefined) continue;
    const keys = Array.isArray(g) ? g : [g];
    for (const raw of keys) {
      const k = interval ? bucketStart(raw, interval) : raw;
      const label = groupLabel({ type: by.type, interval }, k);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(v);
      order.set(label, k);
    }
  }
  const ordinal = by.type === 'ordinal' && by.order ? (label) => by.order.indexOf(label) : null;
  const byKey = (x, y) => {
    const [kx, ky] = [order.get(x[0]), order.get(y[0])];
    if (ordinal) return ordinal(x[0]) - ordinal(y[0]);
    if (typeof kx === 'number' && typeof ky === 'number') return kx - ky;
    return x[0].localeCompare(y[0]);
  };
  const entries = [...groups.entries()].filter(([, v]) => v.length > 0).sort(byKey);
  if (field.type === 'numeric' || field.type === 'temporal') {
    const sized = entries.filter(([, v]) => v.length >= 2);
    const test = sized.length === 2 ? { test: 'mann-whitney', ...mannWhitney(sized[0][1], sized[1][1]) } : sized.length > 2 ? { test: 'kruskal-wallis', ...kruskalWallis(sized.map(([, v]) => v)) } : null;
    return {
      groups: entries.map(([name, v]) => ({ name, n: v.length, ...summarize(v) })),
      test,
      visualization: boxSpec({ title: `${field.label} by ${by.label}`, groups: entries.map(([name, v]) => ({ name, box: boxOf(v), n: v.length })), valueLabel: field.label, valueFormat: valueFormatOf(field) }),
    };
  }
  // Categorical outcome: distribution per group with a chi-square test.
  const levels = [...new Set(entries.flatMap(([, v]) => v.flatMap((x) => (Array.isArray(x) ? x : [x])).map(String)))].sort();
  const table = entries.map(([, v]) => levels.map((l) => v.filter((x) => (Array.isArray(x) ? x.map(String).includes(l) : String(x) === l)).length));
  const chi = chiSquareIndependence(table);
  return {
    groups: entries.map(([name, v], i) => ({ name, n: v.length, counts: Object.fromEntries(levels.map((l, j) => [l, table[i][j]])) })),
    test: { test: 'chi-square', chi2: chi.chi2, df: chi.df, p: chi.p, cramersV: chi.cramersV, valid: chi.valid },
    visualization: stackedBarSpec({ title: `${field.label} by ${by.label}`, categories: entries.map(([name]) => name), series: levels.map((l, j) => ({ name: l, values: table.map((row) => (row.reduce((s, x) => s + x, 0) ? row[j] / row.reduce((s, x) => s + x, 0) : 0)) })) }),
  };
}

function timeseriesSync({ dataset, rows, field, interval }) {
  // Helper for distribution() of temporal fields (count per bucket).
  const days = field.type === 'interval' ? dataset.columns[field.key].map((v) => (v ? v[0] : null)) : dataset.columns[field.key];
  const bucket = clampInterval(interval || 'month', field.datePrecision);
  const counts = new Map();
  for (const r of rows) {
    const d = days[r];
    if (d === null || d === undefined) continue;
    const start = bucketStart(d, bucket);
    counts.set(start, (counts.get(start) || 0) + 1);
  }
  const ordered = [...counts.entries()].sort(([a], [b]) => a - b)
    .map(([start, count]) => [groupLabel({ type: 'temporal', interval: bucket }, start), count]);
  return { field: field.key, counts: ordered, visualization: lineSpec({ title: field.label, x: ordered.map(([k]) => k), series: [{ name: 'Records', values: ordered.map(([, v]) => v) }] }) };
}

async function timeseries({ dataset, rows, a, backend, ctx }) {
  const field = fieldOf(dataset, a.dateField);
  if (field.type !== 'temporal') throw new ValidationError(`“${field.label}” is not a date field.`);
  const interval = clampInterval(a.interval || 'month', field.datePrecision);
  const measure = a.measure || { agg: 'count', as: 'value' };
  const groupBy = [{ field: field.key, interval }, ...(a.groupBy ? [a.groupBy] : [])];
  const res = await backend.aggregate(dataset, { filter: a.filter, groupBy, measures: [{ ...measure, as: 'value' }], includeMissing: false }, rows);
  // Complete the timeline (empty buckets = 0 for counts).
  const values = new Map();
  const keys = new Set();
  for (const row of res.rows) {
    const [bucket] = row;
    const key = a.groupBy ? row[1] : null;
    if (!values.has(bucket)) values.set(bucket, new Map());
    values.get(bucket).set(key, row.at(-1));
    keys.add(key);
  }
  const starts = [...values.keys()].sort((x, y) => x - y);
  const timeline = [];
  if (starts.length) {
    for (let d = starts[0]; d <= starts.at(-1); d = nextBucket(d, interval)) timeline.push(d);
  }
  const grouping = a.groupBy ? fieldOf(dataset, typeof a.groupBy === 'string' ? a.groupBy : a.groupBy.field) : null;
  const fill = measure.agg === 'count' || measure.agg === 'share' || measure.agg === 'sum' ? 0 : null;
  const series = [...keys].map((key) => ({
    name: grouping ? groupLabel(grouping, key) : 'All records',
    values: timeline.map((d) => {
      const bucket = values.get(d);
      return bucket?.has(key) ? bucket.get(key) : fill;
    }),
  }));
  if (a.cumulative && measure.agg === 'count') {
    for (const s of series) {
      let total = 0;
      s.values = s.values.map((value) => (total += value));
    }
  }
  const labels = timeline.map((d) => groupLabel({ type: 'temporal', interval }, d));
  let changePoints = null;
  let trend = null;
  if (!a.cumulative && a.changePoints !== false && series.length === 1 && timeline.length >= 6) {
    ctx.uses('temporal.pelt', 'temporal.trend');
    const values = series[0].values.map((v) => v ?? 0);
    const cp = pelt(values, { minSize: 2, penalty: a.penalty });
    changePoints = { breakpoints: cp.breakpoints.slice(0, -1).map((b) => labels[b]), segments: cp.segments.map((s) => ({ from: labels[s.start], to: labels[s.end - 1], mean: s.mean })), penalty: cp.penalty };
    trend = mannKendall(values);
  }
  const events = (dataset.meta?.events || []).filter((e) => !a.events || a.events.includes(e.id));
  const markers = events.map((e) => ({ x: groupLabel({ type: 'temporal', interval }, bucketStart(e.day, interval)), label: e.label })).filter((m) => labels.includes(m.x));
  return {
    interval,
    x: labels,
    series,
    changePoints,
    trend,
    visualization: lineSpec({
      title: a.cumulative && measure.agg === 'count' ? `Cumulative records by ${field.label.toLowerCase()}` : `${field.label} per ${interval}`,
      valueLabel: a.cumulative && measure.agg === 'count' ? 'Cumulative records' : measure.label || (measure.agg === 'count' ? 'Records' : measure.agg === 'share' ? 'Share' : `${measure.agg} · ${fieldOf(dataset, measure.field).label}`),
      x: labels,
      series,
      valueFormat: measure.field ? measureFormatOf(fieldOf(dataset, measure.field), measure.agg) : undefined,
      markers: [...markers, ...(changePoints?.breakpoints || []).map((b) => ({ x: b, label: 'Change' }))],
      segments: changePoints?.segments.length > 1 ? changePoints.segments.map((s) => ({ from: s.from, to: s.to, label: `mean ${s.mean.toFixed(1)}` })) : [],
    }),
  };
}

function scatter({ dataset, rows, a }) {
  const x = fieldOf(dataset, a.x);
  const y = fieldOf(dataset, a.y);
  const color = a.colorBy ? fieldOf(dataset, a.colorBy) : null;
  const points = [];
  for (const r of rows) {
    const xv = dataset.columns[x.key][r];
    const yv = dataset.columns[y.key][r];
    if (typeof xv !== 'number' || typeof yv !== 'number') continue;
    points.push([xv, yv, color ? groupLabel({ type: color.type }, Array.isArray(dataset.columns[color.key][r]) ? dataset.columns[color.key][r][0] : dataset.columns[color.key][r]) : null, dataset.rowIds[r]]);
  }
  const reg = points.length >= 3 ? ss.linearRegression(points.map((p) => [p[0], p[1]])) : null;
  const rho = spearman(points.map((p) => p[0]), points.map((p) => p[1]));
  const r = pearson(points.map((p) => p[0]), points.map((p) => p[1]));
  return {
    n: points.length,
    regression: reg ? { slope: reg.m, intercept: reg.b, rSquared: ss.rSquared(points.map((p) => [p[0], p[1]]), ss.linearRegressionLine(reg)) } : null,
    spearman: rho,
    pearson: r,
    visualization: scatterSpec({ title: `${y.label} against ${x.label}`, points: points.map((p) => [p[0], p[1], p[2]]), xLabel: x.label, yLabel: y.label, regression: reg && { slope: reg.m, intercept: reg.b }, xFormat: valueFormatOf(x), yFormat: valueFormatOf(y) }),
  };
}

function patterns({ dataset, spec, ctx, a }) {
  const prepared = prepare(dataset, spec, ctx, { roles: ['attribute', 'process'] });
  const it = prepared.itemization({ numericBins: a.numericBins, includeMissing: a.includeMissing });
  const minSupport = a.minSupport ?? ctx.budget.minSupport;
  const minCount = Math.max(1, Math.ceil(minSupport * it.rowCount - 1e-9));
  const opts = { minCount, maxLength: a.maxLength ?? ctx.budget.maxPatternLength, maxItemsets: ctx.budget.maxItemsets, conflicts: (x, y) => prepared.conflicts(it.items[x], it.items[y]), ctx };
  const algorithm = a.algorithm || 'fpgrowth';
  ctx.uses(algorithm === 'apriori' ? 'patterns.apriori' : algorithm === 'fpmax' ? 'patterns.fpmax' : 'patterns.fpgrowth');
  const mined = algorithm === 'apriori' ? apriori(it.transactions, opts) : fpGrowth(it.transactions, opts);
  if (mined.truncated) ctx.limit('truncated', mined.reason, { stage: 'patterns' });
  let sets = mined.itemsets;
  if (algorithm === 'fpmax') sets = fpMax(it.transactions, opts).itemsets;
  if (algorithm === 'closed') sets = closedItemsets(sets);
  const minLength = a.minLength ?? 1;
  const describe = (set) => ({ items: set.items.map((i) => describeItem(it.items[i])), label: set.items.map((i) => it.items[i].label).join(' · '), count: set.count, support: set.count / it.rowCount });
  const itemsets = sets.filter((s) => s.items.length >= minLength).sort((x, y) => y.count - x.count || y.items.length - x.items.length).slice(0, a.limit ?? 200).map(describe);
  let rules = null;
  if (a.rules !== false) {
    ctx.uses('patterns.rules');
    const res = associationRules(mined.itemsets, it.rowCount, { minConfidence: a.minConfidence ?? 0.6, minLift: a.minLift ?? 1, maxConsequent: a.maxConsequent ?? 1 });
    const q = benjaminiHochberg(res.rules.map((r) => r.p));
    rules = res.rules.map((r, k) => ({
      antecedent: r.antecedent.map((i) => describeItem(it.items[i])),
      consequent: r.consequent.map((i) => describeItem(it.items[i])),
      label: `${r.antecedent.map((i) => it.items[i].label).join(' · ')} → ${r.consequent.map((i) => it.items[i].label).join(' · ')}`,
      support: r.support, confidence: r.confidence, lift: r.lift, leverage: r.leverage,
      conviction: Number.isFinite(r.conviction) ? r.conviction : null, zhang: r.zhang, jaccard: r.jaccard, certainty: r.certainty, kulczynski: r.kulczynski,
      p: r.p, q: q[k],
    })).sort((x, y) => y.lift - x.lift || y.confidence - x.confidence).slice(0, a.ruleLimit ?? 200);
  }
  return {
    algorithm,
    minSupport,
    itemCount: it.items.length,
    itemsets,
    rules,
    truncated: mined.truncated,
    caveats: ['Rules describe co-occurrence, not causation.'],
    visualization: patternBarsSpec({ title: 'Most common combinations', patterns: itemsets.filter((s) => s.items.length >= Math.max(2, minLength)).slice(0, 12).map((s) => ({ label: s.label, items: s.items.map((i) => i.id), share: s.support, count: s.count })) }),
  };
}

function subgroups({ dataset, spec, ctx, a }) {
  if (!a.target?.field) throw new ValidationError('Subgroup discovery needs a target field.');
  const prepared = prepare(dataset, spec, ctx, { roles: ['attribute', 'process'] });
  const it = prepared.itemization({ numericBins: a.numericBins });
  const field = fieldOf(dataset, a.target.field);
  const column = prepared.rows.map((r) => dataset.columns[field.key][r]);
  let target;
  if (field.type === 'numeric') target = { type: 'numeric', values: Float64Array.from(column, (v) => (typeof v === 'number' ? v : NaN)) };
  else {
    const want = a.target.value ?? true;
    const hit = (v) => (Array.isArray(v) ? v.includes(want) : v === want || String(v) === String(want));
    target = { type: 'binary', positives: BitSet.fromIndices(it.rowCount, column.flatMap((v, i) => (v !== null && v !== undefined && hit(v) ? [i] : []))) };
  }
  ctx.uses('subgroups.beam');
  const res = discoverSubgroups(it, target, {
    strategy: a.strategy || 'beam',
    depth: a.depth ?? ctx.budget.subgroupDepth,
    beamWidth: a.beamWidth ?? ctx.budget.beamWidth,
    resultSize: a.resultSize ?? 10,
    minCount: a.minCount ?? Math.max(5, Math.ceil(0.03 * it.rowCount)),
    direction: a.direction || 'both',
    a: a.generality ?? 1,
    candidateItems: it.items.filter((item) => item.field !== field.key && item.family !== (field.family || field.key)).map((item) => item.index),
    conflicts: prepared.conflicts,
    ctx,
  });
  if (res.truncated) ctx.limit('truncated', 'Subgroup search stopped when the time budget ran out.', { stage: 'subgroups' });
  const groups = res.subgroups.map((g) => {
    const members = g.rows.toArray();
    let test;
    if (target.type === 'binary') {
      const tp = g.rows.andCount(target.positives);
      const pos = target.positives.count();
      test = { test: 'fisher-exact', ...fisherExact(tp, g.count - tp, pos - tp, it.rowCount - g.count - (pos - tp)), rate: tp / g.count };
    } else {
      const set = new Set(members);
      const ins = [];
      const outs = [];
      target.values.forEach((v, i) => { if (!Number.isNaN(v)) (set.has(i) ? ins : outs).push(v); });
      test = { test: 'mann-whitney', ...mannWhitney(ins, outs), median: ins.length ? ss.median(ins) : null, medianOthers: outs.length ? ss.median(outs) : null };
    }
    return { items: g.items.map((i) => describeItem(it.items[i])), label: g.items.map((i) => it.items[i].label).join(' · '), count: g.count, share: g.count / it.rowCount, quality: g.quality, statistic: g.stat, test, rowIds: members.map((p) => dataset.rowIds[prepared.rows[p]]) };
  });
  const q = benjaminiHochberg(groups.map((g) => g.test.p));
  groups.forEach((g, k) => { g.test.q = q[k]; });
  return {
    target: { field: field.key, value: a.target.value ?? null, baseline: res.baseline },
    strategy: res.strategy,
    evaluated: res.evaluated,
    subgroups: groups,
    caveats: ['Subgroups are found by searching many combinations; q-values adjust for the subgroups reported, not for every combination searched.'],
    visualization: barSpec({ title: `${field.label}${a.target.value !== undefined && a.target.value !== null ? `: ${a.target.value}` : ''} by subgroup`, categories: ['All participants', ...groups.map((g) => g.label)], values: [res.baseline, ...groups.map((g) => g.statistic)], valueLabel: target.type === 'binary' ? 'Share' : 'Mean', horizontal: true }),
  };
}

function interactions({ dataset, spec, ctx, a }) {
  if (!a.target) throw new ValidationError('Interaction analysis needs a target field.');
  const prepared = prepare(dataset, spec, ctx, { roles: ['attribute', 'process'] });
  const { vars } = prepared.variables();
  const target = vars.find((v) => v.key === a.target && v.kind === 'discrete');
  if (!target) throw new ValidationError(`“${a.target}” must be a categorical or yes/no field among the analysed fields.`);
  const pool = a.factors ? vars.filter((v) => a.factors.includes(v.field) || v.key === target.key) : vars;
  ctx.uses('interactions.mi');
  const res = screenInteractions(pool, target, { maxPairs: ctx.budget.maxPairTests, ctx });
  const q = benjaminiHochberg(res.interactions.map((i) => i.p));
  res.interactions.forEach((i, k) => { i.q = q[k]; });
  const top = res.interactions.slice(0, a.limit ?? 20);
  return {
    target: target.key,
    tested: res.tested,
    interactions: top,
    caveats: ['Interaction information measures joint association, not causal interaction.'],
    visualization: barSpec({ title: `Factor pairs that jointly inform ${target.label}`, categories: top.map((i) => `${i.labels[0]} × ${i.labels[1]}`), values: top.map((i) => i.synergy), valueLabel: 'Synergy (nats)', horizontal: true }),
  };
}

function distanceSetup(dataset, spec, ctx) {
  const prepared = prepare(dataset, spec, ctx, { roles: ['attribute'] });
  const { rows: sampleRows } = prepared.pairwiseRows();
  const weights = prepared.resolved.priority.size ? new Map(prepared.resolved.priority) : undefined;
  const matrix = prepared.distanceMatrix(sampleRows, weights);
  return { prepared, sampleRows, matrix };
}

async function clusters({ dataset, spec, ctx, a }) {
  const { prepared, sampleRows, matrix } = distanceSetup(dataset, spec, ctx);
  await ctx.yieldNow(0);
  const params = a.params || {};
  const algorithm = a.algorithm || 'hdbscan';
  let labels;
  let extra = {};
  switch (algorithm) {
    case 'hdbscan': {
      ctx.uses('clustering.hdbscan');
      const mcs = params.minClusterSize ?? Math.max(5, Math.round(0.03 * sampleRows.length));
      const res = hdbscan(matrix, { minClusterSize: mcs, minSamples: params.minSamples, clusterSelectionMethod: params.clusterSelectionMethod });
      labels = res.labels;
      extra = { probabilities: Array.from(res.probabilities), outlierScores: Array.from(res.outlierScores), clusters: res.clusters, minClusterSize: mcs };
      break;
    }
    case 'dbscan': {
      ctx.uses('clustering.dbscan');
      const eps = params.eps ?? suggestEps(matrix, (params.minSamples ?? 5) - 1);
      const res = dbscan(matrix, { eps, minSamples: params.minSamples ?? 5 });
      labels = res.labels;
      extra = { eps, epsSuggested: params.eps === undefined };
      break;
    }
    case 'hierarchical': {
      ctx.uses('clustering.hierarchical');
      const Z = linkage(matrix, params.method || 'average');
      const k = params.k ?? suggestCuts(Z)[0]?.k ?? 2;
      labels = cutTree(Z, params.distance !== undefined ? { distance: params.distance } : { k });
      extra = { linkage: Z, method: params.method || 'average', k, suggestedCuts: suggestCuts(Z).slice(0, 5) };
      if (params.method === 'ward') ctx.warn('Ward linkage assumes Euclidean distances; on mixed-type (Gower) distances it is a heuristic.');
      break;
    }
    case 'kmeans':
    case 'kmodes':
    case 'kprototypes': {
      ctx.uses(algorithm === 'kmeans' ? 'clustering.kmeans' : 'clustering.kmodes');
      const gower = prepared.gower(sampleRows);
      const k = params.k ?? 3;
      const numeric = gower.features.filter((f) => f.type === 'numeric').map((f) => Float64Array.from(f.values, (v) => (Number.isNaN(v) ? NaN : v / f.range)));
      const categorical = gower.features.filter((f) => f.type === 'categorical').map((f) => f.codes);
      if (algorithm === 'kmeans') {
        if (!numeric.length) throw new ValidationError('K-Means needs numeric characteristics; use K-Modes or K-Prototypes for categorical ones.');
        const points = sampleRows.map((_, i) => numeric.map((col) => (Number.isNaN(col[i]) ? 0.5 : col[i])));
        const res = kmeans(points, { k, rng: ctx.rng('kmeans'), nInit: params.nInit ?? 5 });
        labels = res.labels;
        extra = { k, inertia: res.inertia, note: 'Numeric characteristics scaled to [0, 1]; missing values set to the midpoint.' };
      } else {
        const res = kprototypes({ numeric: algorithm === 'kmodes' ? [] : numeric, categorical }, { k, rng: ctx.rng('kprototypes'), nInit: params.nInit ?? 5, gamma: params.gamma });
        labels = res.labels;
        extra = { k, cost: res.cost, gamma: res.gamma };
      }
      break;
    }
    default:
      throw new ValidationError(`Unknown clustering algorithm “${algorithm}”.`);
  }
  const sil = silhouette(matrix, labels);
  const it = prepared.itemization({ rows: sampleRows });
  const numericVars = prepared.variables({ rows: sampleRows }).vars.filter((v) => v.kind === 'numeric' && !v.temporal);
  const profiles = profileClusters(it, labels, { numeric: numericVars }).map((p) => ({
    ...p,
    rowIds: rowIdsOf(dataset, sampleRows.filter((_, i) => labels[i] === p.label)),
  }));
  return {
    algorithm,
    params,
    assignments: sampleRows.map((r, i) => ({ rowId: dataset.rowIds[r], label: labels[i] })),
    silhouette: sil.mean,
    profiles,
    ...extra,
    caveats: ['Groups depend on the characteristics included, their weights and the algorithm; compare alternatives before relying on them.'],
    visualization: barSpec({ title: 'Group sizes', categories: profiles.map((p) => (p.label < 0 ? 'Not in a group' : `Group ${p.label + 1}`)), values: profiles.map((p) => p.size) }),
  };
}

async function outliers({ dataset, spec, ctx, a }) {
  const { prepared, sampleRows, matrix } = distanceSetup(dataset, spec, ctx);
  const methods = a.methods || ['lof', 'isolationForest', 'glosh', 'patterns'];
  const scores = {};
  if (methods.includes('lof')) {
    ctx.uses('outliers.lof');
    scores.lof = Array.from(localOutlierFactor(matrix, a.k ?? Math.max(5, Math.min(20, Math.round(sampleRows.length / 20)))).scores);
  }
  if (methods.includes('glosh')) {
    ctx.uses('outliers.glosh');
    scores.glosh = Array.from(hdbscan(matrix, { minClusterSize: Math.max(5, Math.round(0.03 * sampleRows.length)) }).outlierScores);
  }
  if (methods.includes('isolationForest')) {
    ctx.uses('outliers.isolationForest');
    const gower = prepared.gower(sampleRows);
    const points = sampleRows.map((_, i) => Float64Array.from(gower.features.flatMap((f) => {
      if (f.type === 'numeric') return [Number.isNaN(f.values[i]) ? NaN : f.values[i] / f.range];
      if (f.type === 'categorical') return f.levels.slice(0, 6).map((_, l) => (f.codes[i] < 0 ? NaN : f.codes[i] === l ? 1 : 0));
      return [];
    })));
    if (points[0]?.length) scores.isolationForest = Array.from(isolationForest(points, { rng: ctx.rng('isolation-forest'), trees: a.trees ?? 200 }).scores);
  }
  if (methods.includes('patterns')) {
    ctx.uses('outliers.patterns');
    const it = prepared.itemization({ rows: sampleRows });
    const mined = fpGrowth(it.transactions, { minCount: Math.max(3, Math.ceil(ctx.budget.minSupport * it.rowCount)), maxLength: 3, maxItemsets: ctx.budget.maxItemsets, conflicts: (x, y) => prepared.conflicts(it.items[x], it.items[y]), ctx });
    scores.patterns = Array.from(patternOutlierFactor(mined.itemsets, it.transactions, it.rowCount).scores);
  }
  const ranks = Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, rankNormalise(v)]));
  const keys = Object.keys(ranks);
  const participants = sampleRows.map((r, i) => ({
    rowId: dataset.rowIds[r],
    scores: Object.fromEntries(keys.map((k) => [k, scores[k][i]])),
    combinedRank: keys.reduce((s, k) => s + ranks[k][i], 0) / Math.max(1, keys.length),
    topByMethods: keys.filter((k) => ranks[k][i] >= 0.95),
  })).sort((x, y) => y.combinedRank - x.combinedRank);
  return {
    methods: keys,
    participants,
    consensus: participants.filter((p) => p.topByMethods.length >= 2).map((p) => p.rowId),
    caveats: ['Unusual is not the same as unsuitable; use bridging analysis in Class Cohesion to see what connects a participant to the class.'],
    visualization: tableSpec({ title: 'Most unusual participants', columns: ['Participant', 'Combined rank', ...keys], rows: participants.slice(0, 20).map((p) => [p.rowId, p.combinedRank, ...keys.map((k) => p.scores[k])]) }),
  };
}

async function projection({ dataset, spec, ctx, a }) {
  const { prepared, sampleRows, matrix } = distanceSetup(dataset, spec, ctx);
  const method = a.method || 'pcoa';
  let embedding;
  let extra = {};
  const limit = method === 'tsne' ? Math.min(ctx.budget.maxPairwiseRows, 1000) : Infinity;
  let rowsUsed = sampleRows;
  let m = matrix;
  if (sampleRows.length > limit) {
    const picks = ctx.rng('projection-sample').sampleIndices(sampleRows.length, limit);
    rowsUsed = picks.map((p) => sampleRows[p]);
    m = new matrix.constructor(picks.length);
    for (let i = 0; i < picks.length; i += 1) for (let j = i + 1; j < picks.length; j += 1) m.set(i, j, matrix.get(picks[i], picks[j]));
    ctx.limit('sampled', `t-SNE used ${limit} participants.`, { rows: limit, of: sampleRows.length });
  }
  switch (method) {
    case 'pca': {
      ctx.uses('projection.pca');
      const numeric = prepared.fields.filter((f) => f.type === 'numeric' && !f.constant);
      if (numeric.length < 2) throw new ValidationError('PCA needs at least two numeric characteristics; use PCoA, UMAP or t-SNE for mixed data.');
      const res = pca(rowsUsed.map((r) => numeric.map((f) => (typeof dataset.columns[f.key][r] === 'number' ? dataset.columns[f.key][r] : NaN))), { components: 2 });
      embedding = res.embedding;
      extra = { explainedVarianceRatio: res.explainedVarianceRatio, loadings: res.loadings.map((vec) => Object.fromEntries(numeric.map((f, j) => [f.key, vec[j]]))) };
      break;
    }
    case 'umap':
      ctx.uses('projection.umap');
      embedding = umap(m, { rng: ctx.rng('umap'), nNeighbors: a.nNeighbors, minDist: a.minDist }).embedding;
      break;
    case 'tsne':
      ctx.uses('projection.tsne');
      embedding = tsne(m, { rng: ctx.rng('tsne'), perplexity: a.perplexity, iterations: a.iterations, ctx }).embedding;
      break;
    default: {
      const res = pcoa(m, { components: 2, rng: ctx.rng('pcoa') });
      embedding = res.embedding;
      extra = { explainedShare: res.explainedShare };
    }
  }
  let groups = null;
  if (a.colorBy === 'clusters') {
    groups = hdbscan(m, { minClusterSize: Math.max(5, Math.round(0.03 * rowsUsed.length)) }).labels;
  } else if (a.colorBy) {
    const field = fieldOf(dataset, a.colorBy);
    const levels = new Map();
    groups = rowsUsed.map((r) => {
      const v = dataset.columns[field.key][r];
      const key = v === null || v === undefined ? 'Missing' : groupLabel({ type: field.type }, Array.isArray(v) ? v[0] : v);
      if (!levels.has(key)) levels.set(key, levels.size);
      return levels.get(key);
    });
    extra.groupLabels = Object.fromEntries([...levels.entries()].map(([k, v]) => [v, k]));
  }
  const trust = rowsUsed.length <= 1500 ? trustworthiness(m, embedding, 5) : null;
  return {
    method,
    points: rowsUsed.map((r, i) => ({ rowId: dataset.rowIds[r], x: embedding[i][0], y: embedding[i][1], group: groups ? groups[i] : null })),
    trustworthiness: trust,
    ...extra,
    caveats: [PROJECTION_CAVEAT],
    visualization: projectionSpec({
      title: `${method.toUpperCase()} projection`,
      points: rowsUsed.map((r, i) => [embedding[i][0], embedding[i][1], groups ? groups[i] : -1, dataset.rowIds[r]]),
      groupLabels: extra.groupLabels,
      method,
      caveat: PROJECTION_CAVEAT,
      trust,
    }),
  };
}
