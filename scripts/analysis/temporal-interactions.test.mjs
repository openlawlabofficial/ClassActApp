import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pelt, mannKendall, timeSeries, eventWindows, intervalOverlap, unusualPeriods } from '../../lib/analysis/temporal/temporal.js';
import { buildCaseDataset } from '../../lib/analysis/data/case-dataset.js';
import { resolveDirectives } from '../../lib/analysis/data/directives.js';
import { buildVariables } from '../../lib/analysis/interactions/variables.js';
import { screenAssociations, screenInteractions } from '../../lib/analysis/interactions/associations.js';
import { itemize } from '../../lib/analysis/data/itemize.js';
import { fitTree, interactionPaths } from '../../lib/analysis/interactions/tree.js';
import { BitSet } from '../../lib/analysis/core/bitset.js';
import { createRng } from '../../lib/analysis/core/random.js';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';

const ref = JSON.parse(readFileSync(new URL('./fixtures/reference-temporal.json', import.meta.url), 'utf8'));

test('change points match ruptures.Pelt(model="l2")', () => {
  for (const { signal, penalty, min_size: minSize, breakpoints } of ref.pelt) {
    assert.deepEqual(pelt(signal, { penalty, minSize }).breakpoints, breakpoints);
  }
});

test('optimal partitioning equals brute force on random signals', () => {
  const rng = createRng('pelt-brute');
  for (let trial = 0; trial < 20; trial += 1) {
    const n = 8 + rng.int(8);
    const y = Array.from({ length: n }, () => Math.round(rng.normal() * 3 + (rng.next() < 0.5 ? 0 : 4)));
    const penalty = 2 + rng.next() * 10;
    const minSize = 1 + rng.int(2);
    const res = pelt(y, { penalty, minSize });
    // brute force over all segmentations
    const cost = (s, e) => {
      const seg = y.slice(s, e);
      const m = seg.reduce((a, b) => a + b, 0) / seg.length;
      return seg.reduce((a, b) => a + (b - m) ** 2, 0);
    };
    let best = Infinity;
    for (let mask = 0; mask < 1 << (n - 1); mask += 1) {
      const cuts = [0];
      for (let i = 1; i < n; i += 1) if (mask & (1 << (i - 1))) cuts.push(i);
      cuts.push(n);
      let ok = true;
      let total = penalty * (cuts.length - 2);
      for (let k = 0; k < cuts.length - 1; k += 1) {
        if (cuts[k + 1] - cuts[k] < minSize) ok = false;
        total += cost(cuts[k], cuts[k + 1]);
      }
      if (ok) best = Math.min(best, total);
    }
    assert.ok(Math.abs(res.cost - best) < 1e-6, `trial ${trial}: ${res.cost} vs ${best}`);
  }
});

test('Mann–Kendall and Sen slope match pymannkendall', () => {
  for (const expected of ref.mann_kendall) {
    const r = mannKendall(expected.x);
    assert.equal(r.s, expected.s);
    assert.ok(Math.abs(r.varS - expected.var_s) < 1e-9);
    assert.ok(Math.abs(r.z - expected.z) < 1e-9);
    assert.ok(Math.abs(r.p - expected.p) < 1e-7);
    assert.ok(Math.abs(r.slope - expected.slope) < 1e-9);
    assert.ok(Math.abs(r.tau - expected.tau) < 1e-9);
  }
});

const synthetic = generateSyntheticCase();
const dataset = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
const { fields } = resolveDirectives(dataset, {});
const byKey = (key) => dataset.fields.find((f) => f.key === key);

test('time series, event windows and unusual periods find the planted intake surge', () => {
  const days = dataset.columns.created_at;
  const series = timeSeries(days, { interval: 'month' });
  assert.equal(series.buckets.length, 12);
  assert.equal(series.buckets.reduce((s, b) => s + b.count, 0), dataset.rowCount);
  const cp = pelt(series.buckets.map((b) => b.count), { minSize: 2 });
  assert.ok(cp.breakpoints.length >= 2, 'a change point is found');
  assert.ok(cp.breakpoints.some((b) => b >= 5 && b <= 7), `breakpoints ${cp.breakpoints}`);
  const [event] = dataset.meta.events;
  const windows = eventWindows(days, [event], {
    windowDays: 60,
    compositionFields: [{ key: 'occupation', label: 'Occupation', values: dataset.columns.occupation }],
  });
  assert.ok(windows[0].after > windows[0].before);
  assert.ok(windows[0].p < 0.001);
  assert.ok(Array.isArray(unusualPeriods(series.buckets)));
});

test('interval overlap finds the shared harm period', () => {
  const overlap = intervalOverlap(dataset.columns.date_or_timeframe_of_harm);
  assert.ok(overlap.peak.count > 0);
  assert.ok(overlap.buckets.length > 6);
});

test('association screening finds planted relationships and respects families', () => {
  const { vars } = buildVariables(dataset, fields);
  const { associations } = screenAssociations(vars);
  const find = (a, b) => associations.find((x) => x.variables.includes(a) && x.variables.includes(b));
  const unpaidDamages = find('unpaid_hours_per_week', 'claimed_damages');
  assert.ok(unpaidDamages && unpaidDamages.effect > 0.3 && unpaidDamages.p < 1e-6, 'unpaid hours ~ damages');
  const policyOccupation = find('selected_policies_or_practices', 'occupation');
  assert.ok(policyOccupation.effect > 0.5);
  assert.ok(!find('full_address.state', 'full_address.city'), 'same-family pair skipped');
  assert.ok(!find('date_or_timeframe_of_harm.start', 'date_or_timeframe_of_harm.end'));
});

test('interaction screening finds the XOR escalation that single factors miss', () => {
  const overtimeRows = [];
  dataset.rowIds.forEach((id, i) => {
    if (['overtime', 'bridge'].includes(synthetic.truth.groupById[id])) overtimeRows.push(i);
  });
  const selected = fields.filter((f) => ['shift', 'manager', 'complaint_escalated', 'occupation', 'national_origin'].includes(f.key));
  const { vars } = buildVariables(dataset, selected, { rows: overtimeRows });
  const target = vars.find((v) => v.key === 'complaint_escalated');
  const { interactions } = screenInteractions(vars, target);
  const top = interactions[0];
  assert.deepEqual([...top.fields].sort(), ['manager', 'shift']);
  assert.ok(top.synergy > 0.1 && top.p < 1e-6, `synergy ${top.synergy}`);
  assert.ok(top.miA < 0.05 && top.miB < 0.05, 'neither factor alone is informative');
});

test('decision tree exposes interaction paths', () => {
  const overtimeRows = [];
  dataset.rowIds.forEach((id, i) => {
    if (synthetic.truth.groupById[id] === 'overtime') overtimeRows.push(i);
  });
  const selected = fields.filter((f) => ['shift', 'manager'].includes(f.key));
  const it = itemize(dataset, selected, { rows: overtimeRows });
  const esc = dataset.columns.complaint_escalated;
  const positives = BitSet.fromIndices(overtimeRows.length, overtimeRows.flatMap((r, k) => (esc[r] ? [k] : [])));
  const tree = fitTree(it, { type: 'binary', positives }, { maxDepth: 2, minLeaf: 8, minGain: 0 });
  const paths = interactionPaths(tree, { minDifference: 0.2 });
  assert.ok(paths.length > 0);
  const labels = paths[0].conditions.map((c) => c.label).join(' & ');
  assert.match(labels, /Shift|Manager/);
});
