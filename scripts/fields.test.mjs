/**
 * Participant field typing, campaign-level definitions, typed display and
 * editing, relevance ordering, and the way custom fields and dates reach
 * Data (datasets, grouping, filters, charts and tables).
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseCSV } from '../lib/utils.js';
import {
  analysisInput, editorFor, formatFieldValue, inferFieldDefinition, rankFields, readValue, resolveFieldSchema, serializeInput,
  syncFieldSchema, withFieldPreferences,
} from '../lib/fields/index.js';
import { buildCaseDataset } from '../lib/analysis/data/case-dataset.js';
import { formatValue } from '../lib/analysis/data/dataset.js';
import { compileFilter } from '../lib/analysis/data/filter.js';
import { filterToSql, JsQueryBackend } from '../lib/analysis/studio/query.js';
import { runStudio } from '../lib/analysis/studio/run.js';
import { ExecutionContext } from '../lib/analysis/core/context.js';
import { toEChartsOption } from '../lib/analysis/viz/echarts.js';
import { presentation } from '../screens/data/presentation.js';

const type = (key, values) => inferFieldDefinition(key, values)?.type;
const DAY_MS = 86400000;
const looksLikeDayCount = (text) => /^\s*-?\d{4,6}(?:\.\d+)?\s*$/.test(String(text));

async function sampleParticipants() {
  const { headers, rows } = parseCSV(await readFile(new URL('../public/templates/sample-participants.csv', import.meta.url), 'utf8'));
  return rows.map((row) => Object.fromEntries(headers.map((header, i) => [header, row[i] ?? ''])));
}

test('additional fields are typed from their names and values', () => {
  const hours = inferFieldDefinition('weekly_unpaid_hours', ['2', '3.5', '', '6', '18.5', '4']);
  assert.equal(hours.type, 'number', 'a measurement, not a category or identifier');
  assert.equal(hours.unit, 'hours');
  const wages = inferFieldDefinition('estimated_lost_wages_usd', ['1234', '', '5600', '890']);
  assert.equal(wages.type, 'currency');
  assert.equal(wages.currency, 'USD');
  assert.equal(wages.label, 'Estimated lost wages (USD)');
  assert.equal(type('work_shift', ['Day', 'Night', 'Day', 'Evening', '', 'Day']), 'category');

  assert.equal(type('refund_amount', ['$45.50', '$12', '$1,200.00']), 'currency');
  assert.equal(type('overtime_pct', ['12%', '5%', '']), 'percentage');
  assert.equal(inferFieldDefinition('approval_share_pct', ['0.5', '0.25']).scale, 'fraction');
  assert.equal(type('injury_reported', ['yes', 'no', 'Yes']), 'boolean');
  assert.equal(type('symptoms', ['headache; nausea', 'nausea', 'headache; dizziness']), 'multiCategory');
  assert.equal(type('notes', ['The device overheated after two weeks of normal use and burned my hand badly.', 'It stopped charging after the update and the company refused to replace it under warranty.']), 'longText');
  assert.equal(type('severity', ['low', 'high', 'medium', 'low']), 'category');
  assert.deepEqual(inferFieldDefinition('severity', ['low', 'high', 'medium', 'low']).order, ['low', 'medium', 'high']);

  assert.equal(type('purchase_date', ['2024-02-15', '2024-01-20', '2023-12-01']), 'date');
  assert.equal(inferFieldDefinition('purchase_month', ['2024-02', '2024-03']).precision, 'month');
  assert.equal(type('incident_period', ['March 2023 - August 2023', 'Jan 2024 to Present', '2023-05']), 'dateRange');
  assert.equal(type('submitted_at', ['2024-01-20T09:30:00Z', '2024-01-21T10:00:00Z']), 'datetime');
  assert.equal(type('shift_length', ['8 hours', '7.5 hours', '1h 30m']), 'duration');
  assert.equal(inferFieldDefinition('shift_length', ['8 hours', '90 minutes', '7 hours']).unit, 'hours');
});

test('numbers are told apart from identifiers, codes and dates', () => {
  assert.equal(type('claim_number', ['10023', '10024', '10025', '10026', '10027']), 'identifier');
  assert.equal(type('serial_number', ['A12-334', 'B99-001', 'C11-002', 'D11-003', 'E21-004']), 'identifier');
  assert.equal(type('zip', ['02139', '10001', '02139']), 'category', 'leading zeros mark a code');
  assert.equal(type('purchase_year', ['2021', '2022', '2021']), 'date');
  assert.equal(inferFieldDefinition('purchase_year', ['2021', '2022']).precision, 'year');
  assert.equal(type('purchase_date', ['45321', '45000', '44800']), 'date', 'spreadsheet serial dates in a date column');
  assert.equal(type('days_since_purchase', ['12', '340', '41']), 'number', 'a count of days is a number, not a date');
  assert.equal(type('lost_wages', ['2016', '1950', '2100']), 'currency', 'four-digit amounts are not years without a date name');
  assert.equal(type('tip_count', ['3', '4', '3']), 'number');
  assert.equal(type('manager_name', ['Bob', 'Alice']), 'identifier');
  assert.equal(type('employer_name', ['Acme', 'Acme', 'Beta Corp']), 'category');
  assert.equal(type('contact_phone', ['555-123-4567', '(555) 222-1111']), 'identifier');
});

test('missing values never decide or remove a type, and uncertain fields stay text', () => {
  assert.equal(inferFieldDefinition('weekly_unpaid_hours', ['', 'N/A', 'unknown', null]), null, 'nothing to infer from');
  assert.equal(type('weekly_unpaid_hours', ['', 'n/a', '4', '', '6.5', null, '-']), 'number');
  assert.equal(type('odd', ['about 5', '6', 'n/a']), 'text');
  assert.equal(type('store', ['Phoenix', 'Reno']), 'text', 'two different short values: too few to call a category');
  assert.equal(type('mixed', ['2024-01-03', 'last spring', 'unsure']), 'text');
});

test('partial dates keep their precision when read, shown and edited', () => {
  const def = inferFieldDefinition('purchase_date', ['2024-02-15', '2024-03', '2024']);
  assert.equal(def.precision, 'year', 'the field as a whole is only as precise as its least precise value');
  assert.equal(readValue(def, '2024-02').parsed.precision, 'month');
  assert.equal(readValue(def, '2024-02').parsed.end - readValue(def, '2024-02').parsed.start, 28, 'February 2024 is a span, not its first day');
  assert.equal(formatFieldValue(def, '2024-02', { locale: 'en-GB' }), 'Feb 2024');
  assert.equal(formatFieldValue(def, '2024-02-15', { locale: 'en-GB' }), '15 Feb 2024');
  assert.equal(formatFieldValue(def, '2024', { locale: 'en-GB' }), '2024');
  assert.deepEqual(editorFor(def, '2024-02'), { control: 'month', value: '2024-02' });
  assert.equal(editorFor(def, '2024-02-15').control, 'date');
  const range = inferFieldDefinition('incident_period', ['March 2023 - August 2023', '2024-01-05 to 2024-02', 'Since May 2022']);
  assert.equal(formatFieldValue(range, '2024-01-05 to 2024-02', { locale: 'en-GB' }), '5 Jan 2024 – Feb 2024');
  assert.equal(formatFieldValue(range, 'Since May 2022', { locale: 'en-GB' }), 'May 2022 – present');
  assert.deepEqual(analysisInput(def, '2024-02'), { start: readValue(def, '2024-02').parsed.start, end: readValue(def, '2024-02').parsed.end, precision: 'month', openEnded: false, isRange: false });
});

test('typed editing saves comparable values and leaves untouched values exactly as stored', () => {
  const money = inferFieldDefinition('estimated_lost_wages_usd', ['1,234', '5600', '890']);
  assert.equal(serializeInput(money, '1,234', '1234'), undefined, 'unchanged control keeps "1,234" as written');
  assert.equal(serializeInput(money, '1,234', '1500.5'), '1500.5');
  const flag = inferFieldDefinition('injury_reported', ['yes', 'no', 'yes']);
  assert.equal(editorFor(flag, 'yes').control, 'boolean');
  assert.equal(serializeInput(flag, 'yes', 'no'), 'No');
  const share = inferFieldDefinition('overtime_pct', ['12%', '5%']);
  assert.equal(serializeInput(share, '12%', '15'), '15%');
  const length = inferFieldDefinition('shift_length', ['8 hours', '7.5 hours']);
  assert.equal(serializeInput(length, '8 hours', '9'), '9 hours');
  // A value that does not fit its type is kept in a plain text control, never discarded.
  const hours = inferFieldDefinition('weekly_unpaid_hours', ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
  assert.equal(editorFor(hours, 'about 5').control, 'text');
  assert.equal(editorFor(hours, 'about 5').value, 'about 5');
  assert.equal(formatFieldValue(hours, 'about 5'), 'about 5');
});

test('campaign field definitions stay consistent as later records arrive', () => {
  const first = [
    { id: 'a', campaign_id: 'c', weekly_unpaid_hours: '4', work_shift: 'Day', full_legal_name: 'A' },
    { id: 'b', campaign_id: 'c', weekly_unpaid_hours: '6', work_shift: 'Night', full_legal_name: 'B' },
    { id: 'c', campaign_id: 'c', weekly_unpaid_hours: '', work_shift: 'Day', full_legal_name: 'C' },
    { id: 'd', campaign_id: 'c', weekly_unpaid_hours: '7', work_shift: 'Day', full_legal_name: 'D' },
    { id: 'e', campaign_id: 'c', weekly_unpaid_hours: '5', work_shift: 'Night', full_legal_name: 'E' },
  ];
  const initial = syncFieldSchema(null, first);
  assert.deepEqual(Object.keys(initial.schema.fields), ['weekly_unpaid_hours', 'work_shift'], 'only additional columns; core and bookkeeping columns are not redefined');
  assert.equal(initial.schema.fields.weekly_unpaid_hours.type, 'number');
  assert.deepEqual(initial.added.map((f) => f.key), ['weekly_unpaid_hours', 'work_shift']);
  assert.equal(syncFieldSchema(initial.schema, first).changed, false, 'the same records change nothing');

  // A later import with blanks and one odd value keeps the type.
  const later = [...first, { id: 'f', campaign_id: 'c', weekly_unpaid_hours: '' }, { id: 'g', campaign_id: 'c', weekly_unpaid_hours: '3.5', work_shift: 'Evening' }];
  const kept = syncFieldSchema(initial.schema, later).schema;
  assert.equal(kept.fields.weekly_unpaid_hours.type, 'number');
  assert.ok(kept.fields.work_shift.options.includes('Evening'));
  const odd = syncFieldSchema(kept, [...later, ...Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, weekly_unpaid_hours: String(i) })), { id: 'x', weekly_unpaid_hours: 'about 5' }]).schema;
  assert.equal(odd.fields.weekly_unpaid_hours.type, 'number', 'one stray value does not change the campaign type');
  assert.equal(odd.fields.weekly_unpaid_hours.nonconforming, 1);
  // When most values no longer fit, the type widens instead of misreading them.
  const widened = syncFieldSchema(kept, [...later, ...Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, weekly_unpaid_hours: `around ${i} or so` }))]).schema;
  assert.equal(widened.fields.weekly_unpaid_hours.type, 'text');
  // A type a person chose is never changed automatically.
  const locked = withFieldPreferences(kept, { types: { work_shift: 'text' } });
  assert.equal(syncFieldSchema(locked, later).schema.fields.work_shift.type, 'text');
  // Columns that disappear (an undone import) take their definitions with them.
  assert.deepEqual(Object.keys(syncFieldSchema(kept, first.map(({ work_shift, ...rest }) => rest)).schema.fields), ['weekly_unpaid_hours']);
});

test('the sample campaigns: extra columns are recognised only where they hold values', async () => {
  const records = await sampleParticipants();
  const pay = records.filter((r) => r.campaign_id === 'sample-campaign-006');
  const { schema } = syncFieldSchema(null, pay);
  assert.deepEqual(Object.fromEntries(Object.entries(schema.fields).map(([key, def]) => [key, def.type])), {
    estimated_lost_wages_usd: 'currency', weekly_unpaid_hours: 'number', work_shift: 'category',
  });
  const other = records.filter((r) => r.campaign_id === 'sample-campaign-001');
  assert.deepEqual(syncFieldSchema(null, other).schema.fields, {}, 'empty columns from other campaigns add no fields');
});

test('Data uses the campaign types for custom fields and leaves core fields to the engine', async () => {
  const records = await sampleParticipants();
  const campaign = { id: 'sample-campaign-006', title: 'Pay practices' };
  const dataset = buildCaseDataset({ campaign, participantFilings: records }, { referenceDate: '2025-06-01' });
  const field = (key) => dataset.fields.find((f) => f.key === key);
  assert.equal(field('weekly_unpaid_hours').type, 'numeric');
  assert.equal(field('weekly_unpaid_hours').unit, 'hours');
  assert.equal(field('estimated_lost_wages_usd').format, 'currency');
  assert.equal(field('estimated_lost_wages_usd').label, 'Estimated lost wages (USD)');
  assert.equal(field('work_shift').type, 'categorical');
  assert.ok(field('weekly_unpaid_hours').eligible && field('work_shift').eligible && field('estimated_lost_wages_usd').eligible);
  assert.equal(field('weekly_unpaid_hours').missing, 5, 'missing values stay missing without changing the type');
  assert.equal(formatValue(field('estimated_lost_wages_usd'), 1234), '$1,234');
  assert.equal(field('age').type, 'numeric');
  assert.equal(field('date_or_timeframe_of_harm').type, 'interval');
  assert.equal(field('age').origin, undefined, 'core fields keep the engine’s own inference');
  assert.equal(field('work_shift').origin, 'custom');

  // The same types in participant records and in Data.
  const schema = resolveFieldSchema(campaign, records.filter((r) => r.campaign_id === campaign.id));
  assert.equal(schema.byKey.get('estimated_lost_wages_usd').type, 'currency');
  const row = dataset.rowIds.indexOf('sample-pay-practices-participant-02');
  const raw = records.find((r) => r.id === 'sample-pay-practices-participant-02');
  assert.equal(dataset.columns.weekly_unpaid_hours[row], readValue(schema.byKey.get('weekly_unpaid_hours'), raw.weekly_unpaid_hours).value);

  // Custom fields work in Data Studio like any other field.
  const ctx = new ExecutionContext({ seed: 1, budget: 'quick' });
  const grouped = await runStudio(dataset, { analysis: { type: 'aggregate', groupBy: ['work_shift'], measures: [{ agg: 'median', field: 'weekly_unpaid_hours' }, { agg: 'sum', field: 'estimated_lost_wages_usd' }] } }, ctx);
  assert.deepEqual(grouped.table.labels.map((l) => l[0]), ['Day', 'Evening', 'Night']);
  const compared = await runStudio(dataset, { analysis: { type: 'compare', field: 'estimated_lost_wages_usd', groupBy: 'work_shift' } }, ctx);
  assert.equal(compared.visualization.encoding.valueFormat.kind, 'currency');
  const filtered = await runStudio(dataset, { population: { filter: { field: 'work_shift', op: 'eq', value: 'night' } }, analysis: { type: 'aggregate', groupBy: [], measures: [{ agg: 'count' }] } }, ctx);
  assert.ok(filtered.table.rows[0][0] > 0);
});

function datedDataset() {
  const values = ['2024-01-15', '2024-02', '2024-02-20', '2024-03', '2024-05-02', '2024-05', '', '2024-07-30', '2024-08', '2024-09-09', '2024-10', '2024-11-11'];
  const participantFilings = values.map((purchase_date, i) => ({
    id: `p${i}`, campaign_id: 'c', purchase_date, units: String(1 + (i % 4)), product_model: i % 2 ? 'X200' : 'Z9',
    purchase_price: `$${100 + i * 10}`,
  }));
  return buildCaseDataset({ campaign: { id: 'c', title: 'Defective chargers', description: 'Chargers model X200 and Z9 purchased in 2024 overheat.' }, participantFilings }, { referenceDate: '2025-01-01' });
}

test('dates are temporal throughout Data, at the precision they were recorded', async () => {
  const dataset = datedDataset();
  const field = dataset.fields.find((f) => f.key === 'purchase_date');
  assert.equal(field.type, 'temporal');
  assert.equal(field.datePrecision, 'month', 'mixed exact and month values are analysed by month');
  assert.equal(formatValue(field, dataset.columns.purchase_date[1]), 'Feb 2024', 'never “1 Feb 2024”');
  const ctx = new ExecutionContext({ seed: 1, budget: 'quick' });

  // Grouping: never finer than the recorded precision, always in calendar order.
  const byDay = await runStudio(dataset, { analysis: { type: 'aggregate', groupBy: [{ field: 'purchase_date', interval: 'day' }], measures: [{ agg: 'count' }] } }, ctx);
  assert.ok(byDay.table.labels.every(([label]) => /^[A-Z][a-z]{2} \d{4}$|^Missing$/.test(label)), byDay.table.labels.join(', '));
  const quarters = await runStudio(dataset, { analysis: { type: 'aggregate', groupBy: [{ field: 'purchase_date', interval: 'quarter' }], measures: [{ agg: 'count' }], includeMissing: false } }, ctx);
  assert.deepEqual(quarters.table.labels.map((l) => l[0]), ['Q1 2024', 'Q2 2024', 'Q3 2024', 'Q4 2024']);
  const years = await runStudio(dataset, { analysis: { type: 'timeseries', dateField: 'purchase_date', interval: 'week' } }, ctx);
  assert.equal(years.interval, 'month');
  assert.equal(years.x[0], 'Jan 2024');
  const comparison = await runStudio(dataset, { analysis: { type: 'compare', field: 'units', groupBy: 'purchase_date' } }, ctx);
  const months = comparison.visualization.data.categories;
  assert.deepEqual(months, [...months].sort((a, b) => Date.parse(`1 ${a}`) - Date.parse(`1 ${b}`)), 'chronological, not alphabetical');

  // Filters compare at the recorded precision: a February value is “on or after 15 Feb”.
  const ids = (filter) => dataset.rowIds.filter((_, i) => compileFilter(dataset, filter)(i));
  assert.ok(ids({ field: 'purchase_date', op: 'gte', value: '2024-02-15' }).includes('p1'));
  assert.ok(ids({ field: 'purchase_date', op: 'lt', value: '2024-02-25' }).every((id) => ['p0'].includes(id)));
  assert.deepEqual(ids({ field: 'purchase_date', op: 'eq', value: '2024-05-17' }), ['p4', 'p5']);
  assert.match(filterToSql(dataset, { field: 'purchase_date', op: 'gte', value: '2024-02-15' }), /date_trunc\('month'/);

  // Earliest and latest dates are dates.
  const latest = await runStudio(dataset, { analysis: { type: 'aggregate', groupBy: ['product_model'], measures: [{ agg: 'max', field: 'purchase_date' }] } }, ctx);
  assert.equal(latest.visualization.encoding.valueFormat.kind, 'date');
  const model = presentation(latest, { dataset, analysis: { type: 'aggregate', groupBy: ['product_model'], measures: [{ agg: 'max', field: 'purchase_date' }] } });
  assert.ok(model.table.rows.every((row) => /^[A-Z][a-z]{2} \d{4}$/.test(row[1])), JSON.stringify(model.table.rows));
});

test('date axes and tooltips show calendar dates, not day numbers', async () => {
  const dataset = datedDataset();
  const ctx = new ExecutionContext({ seed: 1, budget: 'quick' });
  const scatter = await runStudio(dataset, { analysis: { type: 'scatter', x: 'purchase_date', y: 'purchase_price' } }, ctx);
  const option = toEChartsOption(scatter.visualization);
  assert.equal(option.xAxis.type, 'time');
  assert.equal(option.useUTC, true);
  const tick = option.xAxis.axisLabel.formatter(scatter.visualization.data.points[0][0] * DAY_MS);
  assert.match(tick, /^[A-Z][a-z]{2} 2024$/);
  const tip = option.tooltip.formatter({ value: option.series[0].data[0], seriesName: 'all' });
  assert.match(tip, /Purchase date: [A-Z][a-z]{2} 2024/);
  assert.match(tip, /Purchase price: \$\d/);
  assert.ok(!tip.split(/\n/).some((line) => looksLikeDayCount(line.split(': ')[1])), tip);
  const table = presentation(scatter, { dataset, analysis: { type: 'scatter', x: 'purchase_date', y: 'purchase_price' } }).table;
  assert.ok(table.rows.every(([x]) => !looksLikeDayCount(x)), 'the table view shows dates too');

  const box = await runStudio(dataset, { analysis: { type: 'compare', field: 'purchase_date', groupBy: 'product_model' } }, ctx);
  const boxOption = toEChartsOption(box.visualization);
  assert.match(boxOption.yAxis.axisLabel.formatter(box.visualization.data.boxes[0][2]), /^[A-Z][a-z]{2} 2024$/);
  assert.match(boxOption.tooltip.formatter({ name: 'X200', data: box.visualization.data.boxes[0] }), /Median: [A-Z][a-z]{2} 2024/);

  // A result saved before charts carried formats still shows dates.
  const old = structuredClone(scatter);
  delete old.visualization.encoding.xFormat;
  const recovered = presentation(old, { dataset, analysis: { type: 'scatter', x: 'purchase_date', y: 'purchase_price' } });
  assert.equal(recovered.spec.encoding.xFormat.kind, 'date');
});

test('profiles order core and custom fields by relevance to the campaign', () => {
  const participants = Array.from({ length: 12 }, (_, i) => ({
    id: `p${i}`, campaign_id: 'c', full_legal_name: `Person ${i}`, age: String(30 + i), occupation: 'Customer',
    product_model: i % 3 ? 'X200' : 'Z9', purchase_date: `2024-0${1 + (i % 9)}-1${i % 9}`, reported_defect: i % 2 ? 'Overheating' : 'Battery swelling',
  }));
  const campaign = { id: 'c', title: 'Defective chargers', description: 'Chargers sold as model X200 or Z9 overheat; the reported defect and purchase date decide eligibility.' };
  const schema = resolveFieldSchema(campaign, participants);
  const ranked = rankFields(schema, participants, campaign, { exclude: new Set(['full_legal_name', 'email']) }).map((r) => r.def.key);
  const position = (key) => ranked.indexOf(key);
  for (const key of ['product_model', 'purchase_date', 'reported_defect']) {
    assert.ok(position(key) < position('occupation'), `${key} ranks above the constant core field occupation (${ranked.join(', ')})`);
  }
  // A person's choice leads every profile, whatever the field's origin.
  const featured = { ...campaign, participantFieldSchema: withFieldPreferences(syncFieldSchema(null, participants).schema, { featured: ['age'], hidden: ['occupation'] }) };
  const chosen = rankFields(resolveFieldSchema(featured, participants), participants, featured);
  assert.equal(chosen[0].def.key, 'age');
  assert.equal(chosen.find((r) => r.def.key === 'occupation').hidden, true);
});
