import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';
import { buildCaseDataset } from '../../lib/analysis/data/case-dataset.js';
import { createContext } from '../../lib/analysis/core/context.js';
import { IntermediateCache } from '../../lib/analysis/operations/prepare.js';
import { runStudio, STUDIO_TYPES } from '../../lib/analysis/studio/run.js';
import { JsQueryBackend, aggregateToSql, normaliseAggregate } from '../../lib/analysis/studio/query.js';
import { DuckDbQueryBackend, loadDuckDbNode } from '../../lib/analysis/studio/duckdb.js';
import { toEChartsOption } from '../../lib/analysis/viz/echarts.js';
import { filterRows } from '../../lib/analysis/data/filter.js';

const synthetic = generateSyntheticCase();
const dataset = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
const ctx = () => createContext({ budget: 'quick', seed: 'studio', cache: new IntermediateCache() });
let duck;

before(async () => {
  duck = new DuckDbQueryBackend(loadDuckDbNode);
  await duck.load(dataset);
});
after(() => duck?.close());

const AGGREGATES = [
  { groupBy: ['occupation'], measures: [{ agg: 'count' }, { agg: 'share' }, { agg: 'median', field: 'claimed_damages' }, { agg: 'mean', field: 'age' }] },
  { groupBy: ['protected_classes'], measures: [{ agg: 'count' }, { agg: 'max', field: 'claimed_damages' }] },
  { groupBy: [{ field: 'created_at', interval: 'month' }], measures: [{ agg: 'count' }, { agg: 'sum', field: 'unpaid_hours_per_week' }] },
  { groupBy: [{ field: 'created_at', interval: 'week' }, 'shift'], measures: [{ agg: 'count' }], includeMissing: false },
  { groupBy: ['injury_reported', { field: 'age', binWidth: 10 }], measures: [{ agg: 'count' }, { agg: 'min', field: 'claimed_damages' }] },
  { groupBy: ['full_address.state'], measures: [{ agg: 'distinct', field: 'occupation' }, { agg: 'distinct', field: 'protected_classes' }], filter: { field: 'claimed_damages', op: 'gt', value: 5000 } },
  { groupBy: [], measures: [{ agg: 'count' }, { agg: 'median', field: 'age' }], filter: { all: [{ field: 'protected_classes', op: 'contains', value: 'AGE' }, { field: 'date_or_timeframe_of_harm', op: 'overlaps', value: ['2023-01-01', '2023-06-30'] }] } },
  { groupBy: ['occupation'], measures: [{ agg: 'count', as: 'n' }], sort: [{ by: 'n', dir: 'desc' }], limit: 3, filter: { any: [{ field: 'occupation', op: 'in', value: ['server', 'Bartender'] }, { not: { field: 'shift', op: 'present' } }] } },
  { groupBy: ['shift'], measures: [{ agg: 'count' }], filter: { field: 'created_at', op: 'between', value: ['2024-03-01', '2024-09-30'] } },
];

const close = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)) : a === b);

test('JS and DuckDB backends agree on every aggregate spec', async () => {
  const js = new JsQueryBackend();
  for (const spec of AGGREGATES) {
    const a = js.aggregate(dataset, spec);
    const b = await duck.aggregate(dataset, spec);
    assert.deepEqual(b.columns, a.columns);
    assert.equal(b.rows.length, a.rows.length, `rows for ${JSON.stringify(spec)}\nSQL: ${b.sql}`);
    assert.equal(b.total, a.total);
    a.rows.forEach((row, i) => row.forEach((v, j) => assert.ok(close(b.rows[i][j], v), `${JSON.stringify(spec.groupBy)} row ${i} col ${j}: duckdb ${b.rows[i][j]} vs js ${v}\nSQL: ${b.sql}`)));
    assert.deepEqual(b.labels, a.labels);
  }
});

test('JS and DuckDB agree when restricted to a population', async () => {
  const rows = filterRows(dataset, { field: 'selected_policies_or_practices', op: 'eq', value: 'Automatic clock-out at 40 hours' });
  const spec = { groupBy: ['shift'], measures: [{ agg: 'count' }, { agg: 'share' }] };
  const a = new JsQueryBackend().aggregate(dataset, spec, rows);
  const b = await duck.aggregate(dataset, spec, rows);
  assert.deepEqual(b.rows, a.rows);
});

test('aggregate specs are validated', () => {
  assert.throws(() => normaliseAggregate(dataset, { groupBy: ['nope'] }), /Unknown field/);
  assert.throws(() => normaliseAggregate(dataset, { measures: [{ agg: 'mean', field: 'occupation' }] }), /numeric/);
  assert.throws(() => normaliseAggregate(dataset, { measures: [{ agg: 'mode' }] }), /Unknown aggregate/);
  assert.match(aggregateToSql(dataset, normaliseAggregate(dataset, AGGREGATES[0])), /GROUP BY g0/);
});

test('every studio analysis type runs and produces an ECharts-compatible visualisation', async () => {
  const specs = {
    summary: { type: 'summary' },
    distribution: { type: 'distribution', field: 'claimed_damages' },
    aggregate: { type: 'aggregate', groupBy: ['occupation'], measures: [{ agg: 'count' }] },
    crosstab: { type: 'crosstab', rows: 'shift', columns: 'injury_reported', normalize: 'row' },
    correlation: { type: 'correlation' },
    compare: { type: 'compare', field: 'claimed_damages', groupBy: 'selected_policies_or_practices' },
    timeseries: { type: 'timeseries', dateField: 'created_at', interval: 'week' },
    scatter: { type: 'scatter', x: 'unpaid_hours_per_week', y: 'claimed_damages', colorBy: 'shift' },
    patterns: { type: 'patterns', minSupport: 0.2 },
    subgroups: { type: 'subgroups', target: { field: 'injury_reported', value: true } },
    interactions: { type: 'interactions', target: 'complaint_escalated', factors: ['shift', 'manager', 'occupation'] },
    clusters: { type: 'clusters', algorithm: 'hdbscan' },
    outliers: { type: 'outliers' },
    projection: { type: 'projection', method: 'pcoa', colorBy: 'clusters' },
    cohesion: { type: 'cohesion' },
  };
  assert.deepEqual(Object.keys(specs).sort(), [...STUDIO_TYPES].sort());
  for (const [type, analysis] of Object.entries(specs)) {
    const res = await runStudio(dataset, { analysis }, ctx());
    assert.equal(res.type, type);
    const viz = res.visualization || res.visualizations?.patterns;
    assert.ok(viz, `${type} has a visualisation`);
    const option = toEChartsOption(viz);
    assert.ok(option.series || option.dataset, `${type} renders`);
    JSON.stringify(res);
  }
});

test('clustering algorithms through Data Studio recover planted groups', async () => {
  for (const algorithm of ['hdbscan', 'hierarchical', 'kprototypes', 'kmodes', 'dbscan']) {
    const res = await runStudio(dataset, { analysis: { type: 'clusters', algorithm, params: { k: 4 } } }, ctx());
    assert.ok(res.profiles.length >= 2, `${algorithm} found groups`);
    assert.ok(res.assignments.length === dataset.rowCount);
  }
  const crosstab = await runStudio(dataset, { analysis: { type: 'crosstab', rows: 'occupation', columns: 'selected_policies_or_practices' } }, ctx());
  assert.ok(crosstab.test.p < 1e-10);
});

test('studio results are reproducible for the same seed', async () => {
  const spec = { analysis: { type: 'projection', method: 'umap', colorBy: 'shift' }, population: { filter: { field: 'shift', op: 'present' } } };
  const a = await runStudio(dataset, spec, ctx());
  const b = await runStudio(dataset, spec, ctx());
  assert.deepEqual(a.points, b.points);
});

test('Studio can count actual case filings cumulatively by recorded method', async () => {
  const campaign = { id: 'submissions-example' };
  const caseDataset = buildCaseDataset({
    campaign,
    campaignSubmissions: [
      { id: 'paper-1', campaign_id: campaign.id, filed_at: '2025-01-02', filing_method: 'Paper' },
      { id: 'digital-1', campaign_id: campaign.id, filed_at: '2025-02-12', filing_method: 'Electronic' },
      { id: 'paper-2', campaign_id: campaign.id, filed_at: '2025-03-02', filing_method: 'Paper' },
      { id: 'draft-only', campaign_id: campaign.id, completedAt: '2025-02-04', submissionType: 'Motion' },
      { id: 'other-case', campaign_id: 'other-case', filed_at: '2025-03-02', filing_method: 'Paper' },
    ],
  }, { population: 'submissions' });
  const result = await runStudio(caseDataset, { analysis: {
    type: 'timeseries', dateField: 'submitted_on', groupBy: 'filing_method', interval: 'month', cumulative: true,
  } }, ctx());
  assert.deepEqual(result.x, ['Jan 2025', 'Feb 2025', 'Mar 2025']);
  assert.deepEqual(result.series, [{ name: 'Paper', values: [1, 1, 2] }, { name: 'Electronic', values: [0, 1, 1] }]);
  assert.equal(result.trend, null);
  assert.equal(caseDataset.rowCount, 4);
});

test('JS and DuckDB compare month-precision dates at month level', async () => {
  const values = ['2024-01-15', '2024-02', '2024-02-20', '2024-03', '2024-05-02', '2024-05', '', '2024-07-30', '2024-08', '2024-09-09', '2024-10', '2024-11-11'];
  const dated = buildCaseDataset({
    campaign: { id: 'dates', title: 'Dates' },
    participantFilings: values.map((purchase_date, i) => ({ id: `d${i}`, campaign_id: 'dates', purchase_date, units: String(1 + (i % 4)) })),
  }, { referenceDate: '2025-01-01' });
  assert.equal(dated.fields.find((f) => f.key === 'purchase_date').datePrecision, 'month');
  const js = new JsQueryBackend();
  const filters = [
    { field: 'purchase_date', op: 'gte', value: '2024-02-15' },
    { field: 'purchase_date', op: 'lt', value: '2024-05-17' },
    { field: 'purchase_date', op: 'gt', value: '2024-08-01' },
    { field: 'purchase_date', op: 'lte', value: '2024-03-01' },
    { field: 'purchase_date', op: 'eq', value: '2024-05-17' },
    { field: 'purchase_date', op: 'between', value: ['2024-02-25', '2024-05-01'] },
    { field: 'purchase_date', op: 'overlaps', value: ['2024-07-31', '2024-09-01'] },
  ];
  for (const filter of filters) {
    const spec = { groupBy: [{ field: 'purchase_date', interval: 'day' }], measures: [{ agg: 'count' }], filter, includeMissing: false };
    const a = js.aggregate(dated, spec);
    const b = await duck.aggregate(dated, spec);
    assert.deepEqual(b.rows, a.rows, `${JSON.stringify(filter)}\nSQL: ${b.sql}`);
    assert.deepEqual(b.labels, a.labels);
    assert.ok(a.labels.every(([label]) => /^[A-Z][a-z]{2} 2024$/.test(label)), 'grouped by month, never by day');
  }
});
