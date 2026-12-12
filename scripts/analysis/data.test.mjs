import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV } from '../../lib/utils.js';
import { parseDateOrRange, parseDateSpan, parseNumber, splitMulti, isMissing, parseAddress, toEpochDay } from '../../lib/analysis/data/values.js';
import { inferField } from '../../lib/analysis/data/infer.js';
import { buildDataset, subsetDataset, assertDataset } from '../../lib/analysis/data/dataset.js';
import { buildCaseDataset } from '../../lib/analysis/data/case-dataset.js';
import { filterRows, resolvePopulation } from '../../lib/analysis/data/filter.js';
import { itemize, itemToFilter, itemsConflict } from '../../lib/analysis/data/itemize.js';
import { resolveDirectives } from '../../lib/analysis/data/directives.js';
import { createRng } from '../../lib/analysis/core/random.js';
import { fingerprint, stableStringify } from '../../lib/analysis/core/hash.js';
import { BitSet } from '../../lib/analysis/core/bitset.js';
import { createContext } from '../../lib/analysis/core/context.js';

const day = (y, m, d) => toEpochDay(y, m - 1, d);

test('values: numbers, missing markers, multi-valued cells, addresses', () => {
  assert.equal(parseNumber('$1,200.50'), 1200.5);
  assert.equal(parseNumber('45%'), 45);
  assert.equal(parseNumber('12 weeks'), null);
  assert.equal(parseNumber('1,2,3'), null);
  assert.ok(isMissing(' N/A '));
  assert.ok(isMissing(''));
  assert.ok(!isMissing('0'));
  assert.deepEqual(splitMulti('age; national_origin; age'), ['age', 'national_origin']);
  assert.deepEqual(splitMulti('["a","b"]'), ['a', 'b']);
  assert.deepEqual(splitMulti('a | b'), ['a', 'b']);
  assert.deepEqual(parseAddress('1234 Industrial Blvd, Unit A, Phoenix, AZ 85001'), { state: 'AZ', city: 'Phoenix', postalPrefix: '850' });
});

test('values: dates and date ranges at their precision', () => {
  assert.deepEqual(parseDateSpan('2024-01-20T09:30:00Z'), { start: day(2024, 1, 20), end: day(2024, 1, 20), precision: 'day' });
  assert.deepEqual(parseDateSpan('March 2023'), { start: day(2023, 3, 1), end: day(2023, 3, 31), precision: 'month' });
  assert.deepEqual(parseDateSpan('2023-02'), { start: day(2023, 2, 1), end: day(2023, 2, 28), precision: 'month' });
  assert.equal(parseDateSpan('03/15/2023').start, day(2023, 3, 15));
  assert.equal(parseDateSpan('15/03/2023').start, day(2023, 3, 15));
  assert.equal(parseDateSpan('Feb 30, 2023'), null);
  const ref = day(2024, 6, 1);
  const range = parseDateOrRange('March 2023 - August 2023', ref);
  assert.deepEqual([range.start, range.end, range.isRange], [day(2023, 3, 1), day(2023, 8, 31), true]);
  const open = parseDateOrRange('September 2023 - Present', ref);
  assert.equal(open.end, ref);
  assert.equal(open.openEnded, true);
  assert.equal(parseDateOrRange('since 2022', ref).start, day(2022, 1, 1));
  assert.equal(parseDateOrRange('March - August 2023', ref).start, day(2023, 3, 1));
  assert.equal(parseDateOrRange('sometime last year', ref), null);
});

test('inference: types and roles from names and values', () => {
  assert.equal(inferField('email', ['a@b.c']).role, 'pii');
  assert.equal(inferField('full_legal_name', ['A B']).role, 'pii');
  assert.equal(inferField('id', ['1', '2']).type, 'identifier');
  assert.equal(inferField('age', ['34', '52', '', '45']).type, 'numeric');
  assert.equal(inferField('consent', ['yes', 'no', 'Yes']).type, 'binary');
  assert.equal(inferField('flag', ['0', '1', '1']).type, 'binary');
  assert.equal(inferField('zip', ['85001', '98101']).type, 'categorical');
  assert.equal(inferField('timeframe', ['March 2023 - August 2023', 'April 2023', '2022']).type, 'interval');
  assert.equal(inferField('created_at', ['2024-01-20T09:30:00Z', '2024-02-01T00:00:00Z']).role, 'process');
  assert.equal(inferField('classes', ['age; sex', 'age', 'sex; race']).type, 'multi');
  assert.deepEqual(inferField('severity', ['Low', 'high', 'medium']).order, ['low', 'medium', 'high']);
  assert.equal(inferField('story', ['I was told to keep working past my shift without pay every single week.', 'Different long narrative text that describes events in detail here.']).type, 'text');
  assert.equal(inferField('nothing', ['', null]).type, 'empty');
});

test('the ClassAct sample CSV becomes a typed dataset with derived characteristics', () => {
  const { headers, rows } = parseCSV(readFileSync(new URL('../../public/templates/sample-participants.csv', import.meta.url), 'utf8'));
  const records = rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
  const ds = buildCaseDataset({ campaign: { id: 'sample-campaign-001', title: 'Sample' }, participantFilings: records.filter((r) => r.campaign_id === 'sample-campaign-001') }, { referenceDate: '2024-06-01' });
  assert.equal(ds.rowCount, 2);
  const all = buildCaseDataset({ campaign: null, participantFilings: records }, { referenceDate: '2024-06-01' });
  const f = new Map(all.fields.map((x) => [x.key, x]));
  assert.equal(f.get('selected_policies_or_practices').label, 'Reported policy or practice');
  assert.equal(f.get('protected_classes').type, 'multi');
  assert.equal(f.get('date_or_timeframe_of_harm').type, 'interval');
  assert.equal(f.get('date_or_timeframe_of_harm.duration_days').type, 'numeric');
  assert.equal(f.get('date_or_timeframe_of_harm.ongoing').type, 'binary');
  assert.equal(f.get('full_address.state').familyExclusive, true);
  assert.equal(f.get('full_address').eligible, false);
  assert.equal(f.get('email').eligible, false);
  assert.ok([...f.keys()].some((k) => k.startsWith('what_happened~')), 'keyword characteristics derived from narratives');
  assert.equal(all.columns['date_or_timeframe_of_harm.ongoing'].filter(Boolean).length, 2);
  assert.doesNotThrow(() => assertDataset(JSON.parse(JSON.stringify(all))));
});

test('dataset versions change with the data and are stable otherwise', () => {
  const records = [{ id: 'a', x: '1', y: 'p' }, { id: 'b', x: '2', y: 'q' }];
  const a = buildDataset(records, { referenceDate: '2024-01-01' });
  const b = buildDataset(JSON.parse(JSON.stringify(records)), { referenceDate: '2024-01-01' });
  assert.equal(a.version, b.version);
  const c = buildDataset([{ ...records[0], x: '3' }, records[1]], { referenceDate: '2024-01-01' });
  assert.notEqual(a.version, c.version);
  const sub = subsetDataset(a, [1]);
  assert.equal(sub.rowCount, 1);
  assert.equal(sub.rowIds[0], 'b');
  assert.notEqual(sub.version, a.version);
  const overridden = buildDataset(records, { referenceDate: '2024-01-01', fieldOverrides: { x: { type: 'categorical', label: 'Ex' }, y: { eligible: false } } });
  assert.equal(overridden.fields.find((f) => f.key === 'x').type, 'categorical');
  assert.equal(overridden.fields.find((f) => f.key === 'y').eligible, false);
});

test('join-form responses and evidence files attach to participants', () => {
  const ds = buildCaseDataset({
    campaign: { id: 'c1' },
    participantFilings: [
      { id: 'p1', campaign_id: 'c1', age: '30', email: 'a@x.test' },
      { id: 'p2', campaign_id: 'c1', age: '40', email: 'b@x.test' },
      { id: 'p3', campaign_id: 'other', age: '50' },
    ],
    joinFormResponses: [{ id: 'j1', campaign_id: 'c1', participant_id: 'p1', responses: JSON.stringify({ shift: 'night', hours: { weekly: 50 } }) }],
    assets: [{ id: 'f1', campaign_id: 'c1', participant_id: 'p2', type: 'application/pdf', filename: 'x.pdf' }, { id: 'f2', campaign_id: 'c1', participant_id: 'p2', type: 'image/png' }],
    deadlines: [{ id: 'd1', campaign_id: 'c1', title: 'Hearing', date: '2024-05-01' }],
  }, { referenceDate: '2024-06-01' });
  assert.equal(ds.rowCount, 2);
  assert.deepEqual(ds.columns['response.shift'], ['night', null]);
  assert.deepEqual(ds.columns['response.hours.weekly'], [50, null]);
  assert.deepEqual(ds.columns.evidence_count, [0, 2]);
  assert.deepEqual(ds.columns.evidence_types, [null, ['image', 'pdf']]);
  assert.equal(ds.fields.find((f) => f.key === 'response.shift').source, 'joinFormResponses');
  assert.equal(ds.meta.events[0].label, 'Hearing');
});

test('filters cover every operator and combine', () => {
  const ds = buildDataset([
    { id: 'a', age: '30', role: 'Server', tags: 'x; y', when: '2023-01-15', period: 'January 2023 - March 2023', ok: 'yes' },
    { id: 'b', age: '50', role: 'Engineer', tags: 'y', when: '2023-06-01', period: 'May 2023', ok: 'no' },
    { id: 'c', age: '', role: 'server', tags: '', when: '2024-02-01', period: '2024', ok: 'yes' },
  ], { referenceDate: '2024-12-31' });
  const ids = (filter) => filterRows(ds, filter).map((i) => ds.rowIds[i]);
  assert.deepEqual(ids({ field: 'role', op: 'eq', value: 'SERVER' }), ['a', 'c']);
  assert.deepEqual(ids({ field: 'role', op: 'neq', value: 'server' }), ['b']);
  assert.deepEqual(ids({ field: 'age', op: 'gt', value: 40 }), ['b']);
  assert.deepEqual(ids({ field: 'age', op: 'missing' }), ['c']);
  assert.deepEqual(ids({ field: 'tags', op: 'contains', value: 'Y' }), ['a', 'b']);
  assert.deepEqual(ids({ field: 'tags', op: 'eq', value: 'x' }), ['a']);
  assert.deepEqual(ids({ field: 'when', op: 'between', value: ['2023-01-01', '2023-12-31'] }), ['a', 'b']);
  assert.deepEqual(ids({ field: 'when', op: 'lte', value: '2023-06' }), ['a', 'b']);
  assert.deepEqual(ids({ field: 'period', op: 'overlaps', value: ['2023-03-01', '2023-05-15'] }), ['a', 'b']);
  assert.deepEqual(ids({ field: 'ok', op: 'eq', value: true }), ['a', 'c']);
  assert.deepEqual(ids({ any: [{ field: 'age', op: 'lt', value: 40 }, { not: { field: 'tags', op: 'present' } }] }), ['a', 'c']);
  assert.deepEqual(ids({ field: 'role', op: 'in', value: ['engineer', 'pilot'] }), ['b']);
  assert.deepEqual(resolvePopulation(ds, { rowIds: ['c', 'a'], excludeRowIds: ['a'] }).map((i) => ds.rowIds[i]), ['c']);
  assert.throws(() => filterRows(ds, { field: 'nope', op: 'eq', value: 1 }), /unknown field/);
  assert.throws(() => filterRows(ds, { field: 'age', op: 'like', value: 1 }), /operator/);
});

test('itemisation: labelled items, row sets, conflicts and round-trip to filters', () => {
  const ds = buildCaseDataset({ campaign: null, participantFilings: Array.from({ length: 40 }, (_, i) => ({
    id: `p${i}`, age: String(20 + i), shift: i % 2 ? 'Night' : 'Day', full_address: `1 Main St, ${i % 3 ? 'Phoenix' : 'Tucson'}, AZ 8500${i % 3}`, protected_classes: i % 4 ? 'age' : 'age; sex',
  })) }, { referenceDate: '2024-01-01' });
  const { fields } = resolveDirectives(ds, {});
  const it = itemize(ds, fields);
  const byId = new Map(it.items.map((x) => [x.id, x]));
  assert.equal(byId.get('shift=Night').count, 20);
  assert.equal(byId.get('protected_classes∋sex').count, 10);
  const ageItems = it.items.filter((x) => x.field === 'age');
  assert.equal(ageItems.reduce((s, x) => s + x.count, 0), 40, 'numeric bins partition the values');
  for (const item of it.items) {
    const rows = filterRows(ds, itemToFilter(item, ds.fields.find((f) => f.key === item.field)));
    assert.deepEqual(rows, item.rows.toArray(), `filter round-trip for ${item.id}`);
  }
  const city = it.items.find((x) => x.field === 'full_address.city');
  const state = it.items.find((x) => x.field === 'full_address.state');
  assert.ok(itemsConflict(city, state), 'fields derived from one address never combine');
  assert.ok(!itemsConflict(byId.get('protected_classes∋sex'), byId.get('protected_classes∋age')), 'values of a multi-valued field can co-occur');
  assert.equal(it.transactions.length, 40);
});

test('directives resolve include, exclude, require, prioritise and roles', () => {
  const ds = buildDataset([{ id: 'a', x: '1', y: 'p', z: 'q', created_at: '2024-01-01' }, { id: 'b', x: '2', y: 'r', z: 's', created_at: '2024-02-01' }], { referenceDate: '2024-06-01' });
  const r = resolveDirectives(ds, { exclude: ['y'], require: [{ field: 'z', value: 'q' }], prioritise: { x: 3 }, targets: ['x'] }, { roles: ['attribute'] });
  assert.deepEqual(r.fields.map((f) => f.key).sort(), ['x', 'z']);
  assert.ok(r.excluded.some((e) => e.key === 'created_at' && /Role/.test(e.reason)));
  assert.equal(r.priority.get('x'), 3);
  assert.deepEqual(r.required, [{ field: 'z', value: 'q' }]);
  const only = resolveDirectives(ds, { include: ['y'], directivesUnknown: true, exclude: ['nope'] });
  assert.deepEqual(only.fields.map((f) => f.key), ['y']);
  assert.ok(only.warnings.some((w) => /nope/.test(w)));
});

test('core: seeded RNG streams, canonical hashing, bit sets and cancellation', () => {
  const a = createRng('seed');
  const b = createRng('seed');
  assert.deepEqual(Array.from({ length: 5 }, () => a.next()), Array.from({ length: 5 }, () => b.next()));
  assert.notDeepEqual(createRng('seed').fork('x').next(), createRng('seed').fork('y').next());
  const sample = createRng('s').sampleIndices(100, 10);
  assert.equal(new Set(sample).size, 10);
  assert.deepEqual(sample, [...sample].sort((x, y) => x - y));
  assert.equal(stableStringify({ b: 1, a: [NaN, 2] }), '{"a":[null,2],"b":1}');
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
  const bits = BitSet.fromIndices(70, [1, 33, 69]);
  assert.equal(bits.count(), 3);
  assert.deepEqual(bits.toArray(), [1, 33, 69]);
  assert.equal(BitSet.full(70).count(), 70);
  assert.equal(bits.and(BitSet.fromIndices(70, [33, 34])).count(), 1);
  const ctx = createContext({ budget: 'quick' });
  ctx.cancel();
  assert.throws(() => ctx.check(), (e) => e.code === 'cancelled');
});
