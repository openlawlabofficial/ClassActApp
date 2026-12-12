import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  highestInteractionTest, indicatorTableFromSubsetCounts, countTable, compactTable, marginalTable, monteCarloHighestInteraction,
} from '../../lib/analysis/stats/loglinear.js';
import { chiSquareSf } from '../../lib/analysis/stats/distributions.js';
import { createRng } from '../../lib/analysis/core/random.js';
import { buildCaseDataset, createAnalysisEngine } from '../../lib/analysis/index.js';
import { generateHigherOrderCase } from './fixtures/higher-order-case.mjs';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';

const ref = JSON.parse(readFileSync(new URL('./fixtures/reference-loglinear.json', import.meta.url), 'utf8'));
const engine = createAnalysisEngine({ backend: 'inline' });
const strong = (r) => r.evidence.tier === 'supported' || r.evidence.tier === 'robust';

async function cohesionFor(scenario, request = {}) {
  const c = generateHigherOrderCase(scenario);
  const ds = buildCaseDataset(c, { referenceDate: '2024-12-31' });
  await engine.loadDataset(ds);
  const res = await engine.cohesion({ dataset: ds.id, seed: 'higher-order', ...request });
  return { c, ds, res, h: res.result.higherOrder };
}

test('log-linear highest-order test matches statsmodels (G², df, p, fitted values)', () => {
  for (const t of ref.tables) {
    const r = highestInteractionTest(Float64Array.from(t.counts), t.dims);
    assert.ok(Math.abs(r.g2 - t.g2) < 1e-6 * Math.max(1, t.g2), `${t.name}: G² ${r.g2} vs ${t.g2}`);
    assert.equal(r.df, t.df, `${t.name} df`);
    assert.ok(Math.abs(r.p - t.p) <= 1e-6 * Math.max(t.p, 1e-300) + 1e-12, `${t.name}: p ${r.p} vs ${t.p}`);
    t.fitted.forEach((f, i) => assert.ok(Math.abs(r.fitted[i] - f) < 1e-6, `${t.name} fitted ${i}`));
  }
});

test('χ² tails are accurate far into the tail (no underflow to 0)', () => {
  const extreme = ref.tables.find((t) => t.name === 'parity 2x2x2x2');
  const p = chiSquareSf(extreme.g2, extreme.df);
  assert.ok(p > 0 && Math.abs(p - extreme.p) / extreme.p < 1e-6, `${p} vs ${extreme.p}`);
});

test('presence tables from subset supports equal direct counts; margins and compaction are consistent', () => {
  const rng = createRng('ie');
  const n = 300;
  const k = 4;
  const rows = Array.from({ length: n }, () => Array.from({ length: k }, () => (rng.next() < 0.4 + 0.1 * rng.int(3) ? 1 : 0)));
  const countMask = (mask) => rows.filter((r) => r.every((v, j) => !(mask & (1 << j)) || v === 1)).length;
  const fromSupports = indicatorTableFromSubsetCounts(k, countMask);
  const codes = Array.from({ length: k }, (_, j) => Int32Array.from(rows, (r) => r[j]));
  assert.deepEqual(Array.from(fromSupports), Array.from(countTable(codes, [2, 2, 2, 2])));
  const ab = marginalTable(fromSupports, [2, 2, 2, 2], [0, 1]);
  assert.deepEqual(Array.from(ab.table), Array.from(countTable(codes.slice(0, 2), [2, 2])));
  const compact = compactTable(Float64Array.from([3, 0, 4, 0, 5, 0]), [3, 2]);
  assert.deepEqual(compact.dims, [3, 1]);
});

test('Monte-Carlo check separates real structure from noise', () => {
  const parity = ref.tables.find((t) => t.name === 'parity 2x2x2');
  const fit = highestInteractionTest(Float64Array.from(parity.counts), parity.dims);
  assert.ok(monteCarloHighestInteraction(fit.fitted, parity.dims, fit.g2, createRng('mc'), 199).p <= 0.005);
  const flat = ref.tables.find((t) => t.name === 'no three-way 2x3x2');
  const flatFit = highestInteractionTest(Float64Array.from(flat.counts), flat.dims);
  assert.ok(monteCarloHighestInteraction(flatFit.fitted, flat.dims, flatFit.g2, createRng('mc'), 199).p > 0.5);
});

test('three-way relationship with no individual or pairwise signal is found, emergent and robust', async () => {
  const { c, h, res } = await cohesionFor('parity3');
  const planted = h.relationships.filter((r) => [...r.fields].sort().join() === [...c.truth.fields].sort().join());
  assert.equal(planted.length, 1);
  const rel = planted[0];
  assert.equal(rel.order, 3);
  assert.equal(rel.kind, 'co-occurrence');
  assert.equal(rel.emergent, true);
  assert.equal(rel.evidence.tier, 'robust');
  assert.ok(rel.lowerOrder.tests.every((l) => l.order === 2 && l.pAdjusted >= 0.05), 'no pairwise signal');
  assert.equal(rel.configurations.over.length, 4, 'the four even combinations are over-represented');
  const truth = new Set(c.truth.membersOfPlanted);
  const precision = rel.members.rowIds.filter((id) => truth.has(id)).length / rel.members.rowIds.length;
  assert.ok(precision > 0.97, `members are the planted participants (${precision})`);
  assert.ok(h.relationships.filter(strong).every((r) => r.fields.every((f) => c.truth.fields.includes(f))), 'no false relationships with noise fields');
  assert.ok(res.result.metrics.higherOrderStructure.value > 0.85);
  // The frequent patterns of the planted combination are flagged as more than lower-order structure.
  const pattern = res.result.patterns.find((p) => p.items.length === 3 && p.items.every((i) => c.truth.fields.includes(i.field)));
  assert.equal(pattern.lowerOrder.explainedByLowerOrder, false);
});

test('four-way relationship with no lower-order signal is found as four-way, not as a three-way', async () => {
  const { c, h } = await cohesionFor('parity4');
  const strongOnes = h.relationships.filter(strong);
  assert.equal(strongOnes.length, 1);
  const rel = strongOnes[0];
  assert.deepEqual([...rel.fields].sort(), [...c.truth.fields].sort());
  assert.equal(rel.order, 4);
  assert.equal(rel.emergent, true, 'no pairwise or three-way relationship among the four');
  assert.ok(rel.lowerOrder.tests.some((l) => l.order === 3));
  // Deep mode screens every four-way set of whole characteristics too.
  const deep = await cohesionFor('parity4', { budget: 'deep' });
  assert.ok(deep.h.relationships.some((r) => r.order === 4 && r.source === 'field' && r.emergent));
});

test('three-way relationship over multi-level characteristics is found below the pattern support threshold', async () => {
  const { c, h } = await cohesionFor('multilevel');
  const rel = h.relationships.find((r) => [...r.fields].sort().join() === [...c.truth.fields].sort().join());
  assert.ok(rel, 'found');
  assert.equal(rel.source, 'field');
  assert.equal(rel.emergent, true);
  assert.equal(rel.evidence.tier, 'robust');
  assert.equal(rel.configurations.over.length, 9, 'the nine combinations with (a + b + c) mod 3 = 0');
});

test('an outcome that depends on a three-way combination is found with and without a target', async () => {
  const withTarget = await cohesionFor('outcome3', { directives: { targets: ['injury_reported'] } });
  const rel = withTarget.h.relationships.find((r) => r.fields.includes('injury_reported'));
  assert.equal(rel.kind, 'outcome-linked');
  assert.equal(rel.order, 4);
  assert.equal(rel.emergent, true, 'no factor or pair of factors predicts the outcome');
  assert.equal(rel.outcome.target, 'injury_reported');
  assert.ok(rel.outcome.rates[0].rate > 0.8 && rel.outcome.rates[rel.outcome.rates.length - 1].rate < 0.2);
  assert.ok(rel.summary.includes(rel.outcome.label));
  assert.ok(rel.summary.includes(rel.outcome.rates[0].configuration));
  assert.match(rel.summary, /compared with/);
  const without = await cohesionFor('outcome3');
  assert.ok(without.h.relationships.some((r) => r.order === 4 && r.fields.includes('injury_reported') && r.emergent && strong(r)));
});

test('controls: pairwise-only structure and independent data produce no higher-order relationships', async () => {
  const pairwise = await cohesionFor('pairwise');
  assert.equal(pairwise.h.relationships.filter(strong).length, 0);
  const pattern = pairwise.res.result.patterns.find((p) => p.items.length === 3 && p.items.every((i) => ['shift', 'contract', 'site'].includes(i.field)));
  assert.ok(pattern.lift > 1.5, 'looks impressive against full independence…');
  assert.equal(pattern.lowerOrder.explainedByLowerOrder, true, '…but is explained by the pairwise relationship');
  const nul = await cohesionFor('null');
  assert.equal(nul.h.relationships.filter(strong).length, 0);
  assert.equal(nul.res.result.metrics.higherOrderStructure.value, 0);
});

test('bridging reports higher-order connections and differences for a participant', async () => {
  const { ds, h } = await cohesionFor('parity3');
  const rel = h.relationships[0];
  const member = rel.members.rowIds[0];
  const outsider = ds.rowIds.find((id) => !rel.members.rowIds.includes(id));
  const a = await engine.bridge({ dataset: ds.id, seed: 'higher-order', params: { rowId: member } });
  assert.equal(a.result.higherOrder.connections.length, 1);
  assert.ok(a.result.higherOrder.connections[0].sharedWith > 50);
  assert.ok(a.result.summary.some((line) => /more common than the characteristics' lower-order relationships predict/.test(line)));
  const b = await engine.bridge({ dataset: ds.id, seed: 'higher-order', params: { rowId: outsider } });
  assert.equal(b.result.higherOrder.differences.length, 1, 'an unusual combination is reported, not hidden');
});

test('realistic case: the planted interaction is found and existing cohesion results are unchanged', async () => {
  const synthetic = generateSyntheticCase();
  const ds = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
  await engine.loadDataset(ds);
  const withHigher = await engine.cohesion({ dataset: ds.id, seed: 'realistic' });
  const without = await engine.cohesion({ dataset: ds.id, seed: 'realistic', params: { options: { higherOrder: false } } });
  const rel = withHigher.result.higherOrder.relationships.find((r) => ['complaint_escalated', 'shift', 'manager'].every((f) => r.fields.includes(f)) && r.order === 3);
  assert.ok(rel && strong(rel), 'complaint escalation × shift × manager');
  assert.equal(withHigher.result.composite.value, without.result.composite.value, 'composite unchanged');
  assert.deepEqual(withHigher.result.clusters.map((c) => c.rowIds), without.result.clusters.map((c) => c.rowIds), 'clusters unchanged');
  assert.deepEqual(withHigher.result.outliers, without.result.outliers, 'outliers unchanged');
  assert.equal(without.result.higherOrder, null);
  // Reproducible.
  const again = await engine.cohesion({ dataset: ds.id, seed: 'realistic' });
  assert.deepEqual(again.result.higherOrder, withHigher.result.higherOrder);
  // Explore does not run the higher-order search.
  const feed = await engine.discover({ dataset: ds.id, seed: 'realistic' });
  assert.ok(!('cohesion.higherOrder' in feed.provenance.algorithms));
  assert.ok('cohesion.higherOrder' in withHigher.provenance.algorithms);
});

test('a small test budget truncates the screen and says so', async () => {
  const { res, h } = await cohesionFor('parity3', { budget: { mode: 'quick', higherOrderMaxTests: 20 } });
  assert.equal(h.summary.truncated, true);
  assert.ok(res.limitations.some((l) => /Higher-order screening stopped/.test(l)));
  assert.equal(res.status, 'partial');
});
