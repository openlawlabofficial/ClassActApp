import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';
import {
  buildCaseDataset, buildDataset, createAnalysisEngine, createAnalysisStore, memoryAdapter, createNativeBackend, CancelledError,
  ValidationError, toEChartsOption, normaliseRequest,
} from '../../lib/analysis/index.js';
import { displayGroup } from '../../lib/analysis/discovery/discover.js';
import { presentation } from '../../screens/data/presentation.js';
import { createNativeReferenceServer } from './native-reference-server.mjs';

const synthetic = generateSyntheticCase();
const dataset = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
const engine = createAnalysisEngine({ backend: 'inline' });

before(async () => {
  await engine.loadDataset(dataset);
});

const SIMPLE = ['share', 'breakdown', 'average', 'distribution'];
const refsOf = (findings, round) => findings.map((f) => ({ id: f.id, kind: f.kind, fields: f.fields, round }));

const stripVolatile = (envelope) => {
  const copy = JSON.parse(JSON.stringify(envelope));
  delete copy.provenance.computedAt;
  delete copy.provenance.durationMs;
  return copy;
};

test('profile describes every field, eligibility and data quality', async () => {
  const res = await engine.profile({ dataset: dataset.id });
  assert.equal(res.kind, 'dataset.profile');
  assert.equal(res.status, 'complete');
  const byKey = new Map(res.result.fields.map((f) => [f.key, f]));
  assert.equal(byKey.get('email').eligible, false);
  assert.equal(byKey.get('full_legal_name').role, 'pii');
  assert.equal(byKey.get('full_address.state').eligible, true);
  assert.equal(byKey.get('date_or_timeframe_of_harm.duration_days').type, 'numeric');
  assert.ok(res.result.dataQuality.overallCompleteness > 0.8);
  assert.ok(!JSON.stringify(res.result.summaries).includes('@example.test'), 'no email addresses in profile summaries');
});

test('discovery is reproducible: same request and seed give identical results', async () => {
  const request = { dataset: dataset.id, seed: 'repro', budget: 'quick' };
  const a = await engine.discover(request);
  const b = await engine.discover(request);
  assert.deepEqual(stripVolatile(a), stripVolatile(b));
  assert.ok(a.result.findings.length >= 10);
  assert.ok(Object.keys(a.provenance.algorithms).length >= 5);
  assert.equal(a.provenance.dataset.version, dataset.version);
});

test('discovery surfaces planted structure with evidence tiers, visualisations and specs', async () => {
  const res = await engine.discover({ dataset: dataset.id, seed: 'planted' });
  const findings = res.result.findings;
  const kinds = new Set(findings.map((f) => f.kind));
  assert.ok(kinds.size >= 6, `diverse feed (${[...kinds]})`);
  for (const f of findings) {
    assert.ok(['lead', 'supported', 'robust', 'limited'].includes(f.evidence.tier));
    assert.ok(f.title && f.summary);
    assert.ok(f.scores.total >= 0);
    if (f.visualization) assert.ok(toEChartsOption(f.visualization));
    if (f.evidence.tier === 'robust') assert.ok(f.evidence.replication?.replicated);
    if (f.evidence.q !== null) assert.ok(f.evidence.q >= f.evidence.p - 1e-12, 'q-values are never below p-values');
  }
  assert.ok(findings.some((f) => f.evidence.tier === 'robust'));
  // Each round draws from the candidates in proportion to their strength, so
  // the planted structure surfaces within the first few refreshes.
  const surfaced = [...findings];
  for (let round = 1; round < 3; round += 1) {
    // eslint-disable-next-line no-await-in-loop
    const next = await engine.discover({ dataset: dataset.id, seed: 'planted', params: { history: { round, seen: refsOf(surfaced, round - 1) } } });
    surfaced.push(...next.result.findings);
  }
  for (const kind of ['pattern', 'subgroup', 'change-point']) assert.ok(surfaced.some((f) => f.kind === kind), `a ${kind} within three rounds`);
  const candidates = await engine.discover({ dataset: dataset.id, seed: 'planted', params: { maxFindings: 10000 } });
  const change = candidates.result.findings.filter((f) => f.kind === 'change-point').sort((a, b) => b.scores.total - a.scores.total)[0];
  assert.match(change.summary, /Press coverage/, 'the strongest change is the one at the press coverage');
});

test('most of the feed is simple statistics: key shares, breakdowns and typical values', async () => {
  const res = await engine.discover({ dataset: dataset.id, seed: 'simple', params: { maxFindings: 16 } });
  const findings = res.result.findings;
  const simple = findings.filter((f) => ['share', 'breakdown', 'average', 'distribution'].includes(f.kind));
  assert.ok(simple.length >= 9 && simple.length > findings.length / 2, `simple findings are the majority (${simple.length}/${findings.length})`);
  assert.ok(['share', 'breakdown', 'average', 'distribution'].includes(findings[0].kind), 'the feed opens with a simple finding');
  assert.ok(findings.some((f) => !['share', 'breakdown', 'average', 'distribution'].includes(f.kind)), 'connections still appear');
  // Every simple statement about one characteristic is available across refreshes.
  const all = await engine.discover({ dataset: dataset.id, seed: 'simple', params: { maxFindings: 400, generators: ['summaries'] } });
  const breakdown = all.result.findings.find((f) => f.kind === 'breakdown' && f.fields[0] === 'full_address.city');
  assert.ok(breakdown, 'participants by city');
  assert.equal(breakdown.title, 'Participants by city (from address)');
  assert.ok(breakdown.visualization.data.categories.length <= 7, 'few enough slices for a pie');
  assert.equal(breakdown.measures.disjoint, true);
  assert.equal(breakdown.visualization.data.values.reduce((a, b) => a + b, 0), res.result.population.count, 'the breakdown counts every participant once');
  const located = all.result.findings.find((f) => f.kind === 'share' && /^\d+% of participants are located in /.test(f.title));
  assert.ok(located, 'a share statement about where participants are located');
  const median = all.result.findings.find((f) => f.kind === 'average' && f.fields[0] === 'claimed_damages' && f.subject.aspect === 'median');
  assert.match(median.title, /^The median for “Claimed damages” is [\d,]+$/i);
  // City and postal area restate the address: only levels that divide participants differently are summarised.
  const restated = all.result.findings.filter((f) => f.kind === 'breakdown' && f.fields[0].startsWith('full_address.'));
  assert.equal(new Set(restated.map((f) => f.measures.levels)).size, restated.length);
  const onlyComplex = await engine.discover({ dataset: dataset.id, seed: 'simple', params: { maxFindings: 16, simpleShare: 0 } });
  assert.ok(onlyComplex.result.findings.every((f) => !['share', 'breakdown', 'average'].includes(f.kind)));
});

test('summaries count and total every participant in scope when exploration uses a sample', async () => {
  const records = Array.from({ length: 5000 }, (_, i) => ({
    id: `big-${i}`, claimed_damages: i % 50 === 0 ? null : 101 + (i % 2000), site: i % 5 < 2 ? 'North' : 'South',
  }));
  const recorded = records.filter((r) => r.claimed_damages !== null);
  const exact = recorded.reduce((sum, r) => sum + r.claimed_damages, 0);
  const big = buildDataset(records, { id: 'sampled-totals' });
  await engine.loadDataset(big);
  const res = await engine.discover({ dataset: big.id, seed: 'totals', params: { maxFindings: 50, generators: ['summaries'] } });
  assert.ok(res.completeness.sampled, 'exploration ran on a sample');
  const total = res.result.findings.find((f) => f.subject.aspect === 'total' && f.fields[0] === 'claimed_damages');
  assert.equal(total.measures.sum, exact);
  assert.equal(total.measures.n, recorded.length);
  assert.equal(total.title, `Participants report ${exact.toLocaleString('en-US')} in claimed damages in total`);
  const share = res.result.findings.find((f) => f.kind === 'share' && f.fields[0] === 'site');
  assert.equal(share.measures.count, 3000);
  assert.equal(share.measures.recorded, 5000);
  const breakdown = res.result.findings.find((f) => f.kind === 'breakdown' && f.fields[0] === 'site');
  assert.equal(breakdown.visualization.data.values.reduce((a, b) => a + b, 0), 5000);
  const recomputed = await engine.recomputeFinding({ dataset: big.id, seed: 'totals', params: { findingId: total.id, generators: ['summaries'] } });
  assert.equal(recomputed.result.finding.measures.sum, exact, 'a saved total is recomputed over the whole population');
  await engine.unloadDataset(big.id);
});

test('refreshing explores new ground: the next round is mostly new and dismissed findings never return', async () => {
  const first = await engine.discover({ dataset: dataset.id, seed: 'feed' });
  const seen = refsOf(first.result.findings, 0);
  const dismissed = [seen.find((f) => f.kind === 'association' || f.kind === 'group-difference')].filter(Boolean);
  const second = await engine.discover({ dataset: dataset.id, seed: 'feed', params: { history: { round: 1, seen, dismissed } } });
  const firstIds = new Set(seen.map((f) => f.id));
  const repeated = second.result.findings.filter((f) => firstIds.has(f.id));
  assert.ok(repeated.length <= second.result.findings.length / 3, `the next round is mostly new (${repeated.length} repeated)`);
  assert.equal(second.result.feed.repeated, repeated.length);
  assert.equal(second.result.feed.round, 1);
  assert.equal(second.result.feed.seed, 'feed/feed/1');
  assert.equal(second.result.feed.excludedAsDismissed, dismissed.length);
  assert.notDeepEqual(second.result.feed.variant, first.result.feed.variant, 'refresh varies parameters');
  // Across a few rounds the XOR escalation interaction (invisible to single factors) is found.
  let history = { round: 1, seen: [...seen, ...refsOf(second.result.findings, 1)], dismissed };
  const all = [...first.result.findings, ...second.result.findings];
  for (let round = 2; round <= 5; round += 1) {
    // eslint-disable-next-line no-await-in-loop
    const next = await engine.discover({ dataset: dataset.id, seed: 'feed', params: { history: { ...history, round } } });
    all.push(...next.result.findings);
    history = { ...history, seen: [...history.seen, ...refsOf(next.result.findings, round)] };
  }
  assert.ok(all.slice(first.result.findings.length).every((f) => !dismissed.some((d) => d.id === f.id)), 'a dismissed finding is never shown again');
  assert.ok(new Set(all.map((f) => f.id)).size > all.length * 0.6, 'most of what six rounds show is different');
  assert.ok(all.some((f) => f.kind === 'interaction' && f.fields.includes('complaint_escalated') && f.fields.includes('shift') && f.fields.includes('manager')), 'XOR interaction discovered within five refreshes');
});

test('every refresh keeps the mix of key figures, breakdowns, timelines and connections, repeating simple statistics', async () => {
  const store = createAnalysisStore({ adapter: memoryAdapter() });
  const shown = new Map();
  const repeats = { simple: 0, other: 0 };
  for (let round = 0; round < 10; round += 1) {
    // eslint-disable-next-line no-await-in-loop
    const history = await store.historyForRequest(dataset.id);
    // eslint-disable-next-line no-await-in-loop
    const feed = await engine.discover({ dataset: dataset.id, seed: 'mix', params: { maxFindings: 16, history } });
    // eslint-disable-next-line no-await-in-loop
    await store.recordDiscovery(dataset.id, feed);
    const findings = feed.result.findings;
    assert.equal(feed.result.feed.round, round);
    assert.equal(findings.length, 16);
    const groups = {};
    for (const f of findings) groups[displayGroup(f)] = (groups[displayGroup(f)] || 0) + 1;
    assert.ok(findings.filter((f) => SIMPLE.includes(f.kind)).length >= 9, `round ${round}: mostly simple statistics`);
    assert.ok(SIMPLE.includes(findings[0].kind), `round ${round}: opens with a simple statistic`);
    assert.ok(groups.figure >= 3, `round ${round}: key figures (${JSON.stringify(groups)})`);
    assert.ok(groups.breakdown >= 2, `round ${round}: breakdowns`);
    assert.ok(groups.timeline >= 2, `round ${round}: timelines`);
    assert.ok(groups.connection >= 2 && groups.connection <= 6, `round ${round}: some connections, not a feed of them`);
    assert.ok(findings.some((f) => presentation(null, { finding: f }).alternatives[0] === 'pie'), `round ${round}: a pie chart`);
    assert.ok(findings.filter((f) => presentation(null, { finding: f }).alternatives[0] === 'statistic').length >= 3, `round ${round}: key statistics`);
    for (const f of findings) {
      if (shown.has(f.id)) repeats[SIMPLE.includes(f.kind) ? 'simple' : 'other'] += 1;
      shown.set(f.id, round);
    }
    const sameTheme = findings.filter((f, i) => findings.some((g, j) => j < i && f.kind === g.kind && f.title === g.title));
    assert.deepEqual(sameTheme.map((f) => f.title), [], `round ${round}: no card repeats another in the same round`);
  }
  assert.ok(repeats.simple > repeats.other, `simple statistics come back more than connections (${JSON.stringify(repeats)})`);
  assert.ok(repeats.simple >= 20, 'simple statistics are shown again in later rounds');
});

test('refresh feeds are seeded: the same seed, round and history give the same feed', async () => {
  const history = { round: 3, seen: [], dismissed: [] };
  const a = await engine.discover({ dataset: dataset.id, seed: 'same', params: { history } });
  const b = await engine.discover({ dataset: dataset.id, seed: 'same', params: { history } });
  assert.deepEqual(a.result.findings.map((f) => f.id), b.result.findings.map((f) => f.id));
  assert.equal(a.result.feed.seed, 'same/feed/3');
  const other = await engine.discover({ dataset: dataset.id, seed: 'same', params: { history: { ...history, round: 8 } } });
  assert.notDeepEqual(other.result.findings.map((f) => f.id), a.result.findings.map((f) => f.id), 'another round draws another feed');
  // A finding drawn in any round can be recomputed from its round and seed.
  const finding = other.result.findings.find((f) => !SIMPLE.includes(f.kind));
  const recomputed = await engine.recomputeFinding({ dataset: dataset.id, seed: 'same', params: { findingId: finding.id, history: { round: 8 } } });
  assert.equal(recomputed.result.reproduced, true);
});

test('breakdowns over time split by a characteristic give one line per value', async () => {
  const all = await engine.discover({ dataset: dataset.id, params: { maxFindings: 400, generators: ['summaries'] } });
  const lines = all.result.findings.filter((f) => f.subject.aspect === 'over-time-by');
  assert.ok(lines.length >= 3);
  const byShift = lines.find((f) => f.subject.by === 'shift');
  assert.ok(byShift, 'participants over time, split by shift');
  assert.equal(byShift.kind, 'breakdown');
  assert.equal(byShift.visualization.type, 'line');
  const series = byShift.visualization.data.series;
  assert.ok(series.length >= 2 && series.length <= 4);
  const counted = series.reduce((sum, s) => sum + s.values.reduce((a, b) => a + b, 0), 0);
  assert.equal(counted, byShift.measures.recorded, 'every participant with a date and a shift is counted once');
  assert.deepEqual(byShift.spec.analysis, { type: 'timeseries', dateField: byShift.subject.field, interval: byShift.subject.interval, groupBy: 'shift' });
  assert.ok(presentation(null, { finding: byShift }).alternatives.includes('line'));
  const studio = await engine.run({ kind: 'studio.run', dataset: dataset.id, params: { analysis: byShift.spec.analysis } });
  assert.equal(studio.result.visualization.data.series.length, new Set(dataset.columns.shift.filter((v) => v !== null && v !== undefined)).size, 'Data Studio draws the same split');
});

test('directives exclude, require and prioritise characteristics', async () => {
  const excluded = await engine.discover({ dataset: dataset.id, directives: { exclude: ['occupation', 'full_address.state', 'full_address.city', 'full_address.postal_prefix'] } });
  assert.ok(excluded.result.findings.every((f) => !f.fields.includes('occupation') && !f.fields.includes('full_address.state')));
  assert.ok(excluded.result.fields.excluded.some((e) => e.key === 'occupation' && /user/i.test(e.reason)));
  const required = await engine.discover({ dataset: dataset.id, directives: { require: ['shift'] }, params: { generators: ['patterns', 'rules'] } });
  assert.ok(required.result.findings.length > 0);
  assert.ok(required.result.findings.every((f) => f.fields.includes('shift')));
  const prioritised = await engine.discover({ dataset: dataset.id, directives: { prioritise: { claimed_damages: 3 } } });
  const top = prioritised.result.findings.slice(0, 8);
  assert.ok(top.filter((f) => f.fields.includes('claimed_damages')).length >= 3, 'prioritised field dominates the top of the feed');
});

test('a saved finding can be recomputed on current data', async () => {
  const res = await engine.discover({ dataset: dataset.id, seed: 'recompute' });
  const finding = res.result.findings.find((f) => f.kind === 'subgroup') || res.result.findings[0];
  const again = await engine.recomputeFinding({ dataset: dataset.id, seed: 'recompute', params: { findingId: finding.id } });
  assert.equal(again.result.reproduced, true);
  assert.equal(again.result.finding.id, finding.id);
});

test('cohesion report and bridging analysis through the engine', async () => {
  const res = await engine.cohesion({ dataset: dataset.id, seed: 'cohesion' });
  const r = res.result;
  for (const key of ['coverage', 'patternStrength', 'clusterStructure', 'fragmentation', 'crossGroupCommonality', 'outlierPrevalence', 'stability', 'completeness']) {
    assert.ok(typeof r.metrics[key].value === 'number', `${key} metric`);
    assert.ok(r.metrics[key].description, `${key} is explained`);
  }
  assert.ok(Math.abs(r.composite.parts.reduce((s, p) => s + p.contribution, 0) - r.composite.value) < 1e-12);
  assert.match(r.composite.caveat, /not a legally validated/);
  assert.ok(r.caveats.some((c) => /not a legal standard/.test(c)));
  const named = r.clusters.filter((c) => c.label >= 0);
  assert.equal(named.length, 4, 'four planted groups');
  // Each planted group maps to one cluster.
  for (const cluster of named) {
    const groups = new Set(cluster.rowIds.map((id) => synthetic.truth.groupById[id]).filter((g) => !['outlier', 'bridge'].includes(g)));
    assert.equal(groups.size, 1, `cluster ${cluster.label} is pure`);
  }
  const outlierTruth = r.outliers.filter((o) => synthetic.truth.groupById[o.rowId] === 'outlier').length;
  assert.ok(outlierTruth / r.outliers.length >= 0.7, 'outliers are mostly the planted unusual participants');
  const bridge = await engine.bridge({ dataset: dataset.id, seed: 'cohesion', params: { rowId: r.outliers[0].rowId } });
  const b = bridge.result;
  assert.equal(b.participant, r.outliers[0].rowId);
  assert.ok(b.nearest.length === 5);
  assert.ok(b.assumptions.length >= 4, 'classification under alternative settings');
  assert.ok(b.summary.length >= 2);
  assert.ok(b.differences.rareCharacteristics.length > 0, 'differences are reported, not suppressed');
  await assert.rejects(engine.bridge({ dataset: dataset.id, params: { rowId: 'nobody' } }), ValidationError);
});

test('requests are validated with clear errors', async () => {
  assert.throws(() => normaliseRequest({ kind: 'explore.discover' }), /dataset/);
  assert.throws(() => normaliseRequest({ kind: 'magic', dataset: 'x' }), /Unknown request kind/);
  assert.throws(() => normaliseRequest({ kind: 'explore.discover', dataset: 'x', params: { bogus: 1 } }), /Unknown parameter/);
  assert.throws(() => normaliseRequest({ kind: 'studio.run', dataset: 'x', params: {} }), /analysis/);
  assert.throws(() => normaliseRequest({ kind: 'studio.run', dataset: 'x', apiVersion: 99, params: { analysis: { type: 'summary' } } }), /apiVersion/);
  await assert.rejects(engine.discover({ dataset: 'not-loaded' }), /not loaded/);
  await assert.rejects(engine.studio({ dataset: dataset.id, params: { analysis: { type: 'aggregate', groupBy: ['nope'] } } }), /Unknown field/);
});

test('progress is reported and cancellation stops a running analysis', async () => {
  const events = [];
  await engine.cohesion({ dataset: dataset.id, seed: 'progress' }, { onProgress: (p) => events.push(p) });
  assert.ok(events.length >= 5);
  assert.ok(events.every((e) => e.fraction >= 0 && e.fraction <= 1 && typeof e.message === 'string'));
  assert.equal(events[events.length - 1].fraction, 1);
  const controller = new AbortController();
  const pending = engine.discover({ dataset: dataset.id, seed: 'cancel', budget: 'deep' }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, (error) => error instanceof CancelledError || error.code === 'cancelled');
});

test('budgets bound computation and report what was cut short', async () => {
  const res = await engine.discover({ dataset: dataset.id, budget: { mode: 'quick', timeLimitMs: 1, maxPairTests: 5 } });
  assert.equal(res.status, 'partial');
  assert.equal(res.completeness.complete, false);
  assert.ok(res.limitations.some((l) => /budget|stopped|Skipped/i.test(l)));
});

test('large populations are sampled for pairwise methods and say so', async () => {
  const big = generateSyntheticCase({ n: 2200, seed: 'big' });
  const ds = buildCaseDataset(big, { referenceDate: '2024-12-31' });
  const e = createAnalysisEngine({ backend: 'inline' });
  await e.loadDataset(ds);
  const res = await e.cohesion({ dataset: ds.id, budget: { mode: 'quick', maxPairwiseRows: 600, stabilityRuns: 2 } });
  assert.equal(res.status, 'partial');
  assert.equal(res.completeness.approximate, true);
  assert.equal(res.result.population.analysedForDistances, 600);
  assert.ok(res.limitations.some((l) => /sample/.test(l)));
});

test('the native protocol returns the same results as inline execution', async () => {
  const server = createNativeReferenceServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const native = createAnalysisEngine({ backend: 'native', nativeUrl: `http://127.0.0.1:${port}` });
    const caps = await native.capabilities();
    assert.equal(caps.apiVersion, 1);
    assert.ok(caps.kinds.includes('cohesion.analyze'));
    await native.loadDataset(dataset);
    const request = { dataset: dataset.id, seed: 'native', params: { analysis: { type: 'crosstab', rows: 'shift', columns: 'injury_reported' } } };
    const viaNative = await native.studio(request);
    const viaInline = await engine.studio(request);
    const strip = (env) => ({ ...stripVolatile(env), provenance: { ...stripVolatile(env).provenance, backend: null } });
    assert.deepEqual(strip(viaNative), strip(viaInline));
    assert.equal(viaNative.provenance.backend, 'native-reference');
    assert.throws(() => createNativeBackend({ url: 'https://example.com' }), /this device/);
  } finally {
    server.close();
  }
});

test('saved analyses: live recalculation, frozen snapshots, collections, history and cascade delete', async () => {
  const store = createAnalysisStore({ adapter: memoryAdapter() });
  const request = { kind: 'studio.run', dataset: dataset.id, seed: 's', params: { analysis: { type: 'aggregate', groupBy: ['shift'], measures: [{ agg: 'count' }] } } };
  const result = await engine.run(request);
  const live = await store.saveAnalysis({ title: 'Shifts', request, result, campaignId: synthetic.campaign.id, origin: 'studio' });
  assert.equal(live.mode, 'live');
  assert.equal(live.latest.dataVersion, dataset.version);
  assert.deepEqual(live.request, request);
  assert.ok(live.latest.algorithms['studio.query']);

  const frozen = await store.saveAnalysis({ title: 'Frozen cohesion', request: { kind: 'cohesion.analyze', dataset: dataset.id, seed: 's' }, result: await engine.cohesion({ dataset: dataset.id, seed: 's' }), mode: 'frozen', campaignId: synthetic.campaign.id, origin: 'cohesion' });
  assert.equal(frozen.snapshotIds.length, 1);

  // Case data changes: one participant removed.
  const changed = buildCaseDataset({ ...synthetic, participantFilings: synthetic.participantFilings.slice(1) }, { referenceDate: '2024-12-31' });
  assert.equal(changed.id, dataset.id);
  assert.notEqual(changed.version, dataset.version);
  const e2 = createAnalysisEngine({ backend: 'inline' });
  await e2.loadDataset(changed);
  const staleIds = await store.markStale(changed.id, changed.version);
  assert.deepEqual(staleIds, [live.id]);
  const recalculated = await store.recalculate(live.id, e2);
  assert.equal(recalculated.analysis.stale, false);
  assert.equal(recalculated.analysis.latest.dataVersion, changed.version);
  assert.equal(recalculated.comparison.dataChanged, true);

  const frozenAgain = await store.recalculate(frozen.id, e2);
  assert.equal(frozenAgain.analysis.result.provenance.dataset.version, dataset.version, 'frozen result unchanged');
  const snapshots = await store.listSnapshots(frozen.id);
  assert.equal(snapshots.length, 2);
  assert.notEqual(snapshots[0].summary.dataVersion, snapshots[1].summary.dataVersion);

  const updated = await store.updateAnalysis(live.id, { request: { ...request, params: { analysis: { type: 'aggregate', groupBy: ['manager'] } } } });
  assert.equal(updated.stale, true);

  const dashboard = await store.saveCollection({ title: 'Overview', kind: 'dashboard', campaignId: synthetic.campaign.id, items: [{ analysisId: live.id, layout: { w: 6, h: 4 } }, { analysisId: frozen.id }] });
  assert.equal(dashboard.kind, 'dashboard');
  await assert.rejects(store.saveCollection({ title: 'Bad', items: [{ analysisId: 'missing' }] }), /No saved analysis/);

  const feed = await engine.discover({ dataset: dataset.id, params: { history: await store.historyForRequest(dataset.id) } });
  const history = await store.recordDiscovery(dataset.id, feed);
  assert.equal(history.round, 1);
  assert.equal(history.seen.length, feed.result.findings.length);
  await store.markFinding(dataset.id, feed.result.findings[0], 'dismissed');
  const h2 = await store.historyForRequest(dataset.id);
  assert.equal(h2.dismissed.length, 1);
  assert.ok(h2.seen.every((ref) => ref.round === 0), 'each seen finding records the round it was shown in');
  const next = await engine.discover({ dataset: dataset.id, params: { history: h2 } });
  assert.ok(next.result.findings.every((f) => f.id !== feed.result.findings[0].id), 'the dismissed finding is not shown again');
  assert.ok(next.result.findings.filter((f) => h2.seen.some((s) => s.id === f.id)).length < next.result.findings.length / 2, 'the next round is mostly new');
  const h3 = await store.recordDiscovery(dataset.id, next);
  assert.equal(h3.round, 2);
  const again = next.result.findings.find((f) => h2.seen.some((s) => s.id === f.id));
  if (again) assert.equal(h3.seen.find((s) => s.id === again.id).round, 1, 'a finding shown again takes the newer round');

  await store.deleteAnalysis(frozen.id);
  assert.equal((await store.getCollection(dashboard.id)).items.length, 1, 'deleted analyses leave collections');
  await store.deleteCampaign(synthetic.campaign.id);
  assert.equal((await store.listAnalyses({ campaignId: synthetic.campaign.id })).length, 0);
  assert.equal((await store.listCollections({ campaignId: synthetic.campaign.id })).length, 0);
});

after(() => engine.dispose());
