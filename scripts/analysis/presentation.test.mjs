import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presentation } from '../../screens/data/presentation.js';
import { barSpec, lineSpec } from '../../lib/analysis/viz/spec.js';

test('only disjoint, complete category counts offer a pie chart', () => {
  const spec = barSpec({ title: 'Jurisdiction', categories: ['Maine', 'Ohio'], values: [4, 1] });
  const result = {
    visualization: spec, population: { count: 5 },
    table: { columnLabels: ['Jurisdiction', 'Count'], labels: [['Maine'], ['Ohio']], rows: [['Maine', 4], ['Ohio', 1]] },
  };
  const analysis = { type: 'aggregate', groupBy: ['state'], measures: [{ agg: 'count' }] };
  const model = (type, overrides = {}) => presentation(result, { dataset: { fields: [{ key: 'state', type }] }, analysis: { ...analysis, ...overrides } });
  assert.ok(model('categorical').alternatives.includes('pie'));
  assert.ok(!model('multi').alternatives.includes('pie'));
  assert.ok(!model('categorical', { limit: 2 }).alternatives.includes('pie'));
  assert.ok(!model('categorical', { measures: [{ agg: 'median', field: 'age' }] }).alternatives.includes('pie'));
});

test('ordered and cumulative series retain their temporal relationship', () => {
  const spec = lineSpec({ title: 'Intake', x: ['Jan 2025', 'Feb 2025'], series: [{ name: 'Paper', values: [1, 3] }] });
  const model = presentation({ visualization: spec }, { analysis: { type: 'timeseries', cumulative: true } });
  assert.deepEqual(model.alternatives, ['line', 'table']);
  assert.deepEqual(model.table.rows, [['Jan 2025', 1], ['Feb 2025', 3]]);
});

test('Explore breakdowns open as a pie and key figures as a statistic', () => {
  const visualization = barSpec({ title: 'Participants by city', categories: ['Reno', 'Elko', 'Not recorded'], values: [40, 8, 2] });
  const breakdown = presentation(null, { finding: { kind: 'breakdown', measures: { disjoint: true }, visualization } });
  assert.equal(breakdown.alternatives[0], 'pie');
  const multi = presentation(null, { finding: { kind: 'breakdown', measures: { disjoint: false }, visualization } });
  assert.ok(!multi.alternatives.includes('pie'), 'overlapping categories never form a pie');
  const share = presentation(null, { finding: { kind: 'share', measures: { share: 0.85, disjoint: true }, visualization } });
  assert.equal(share.alternatives[0], 'statistic');
  assert.equal(share.headline, '85%');
  assert.ok(share.alternatives.includes('pie'));
  const median = presentation(null, { finding: { kind: 'average', measures: { value: 2464 }, visualization } });
  assert.equal(median.alternatives[0], 'statistic');
});
