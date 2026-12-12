/**
 * Simple summaries for Explore: plain descriptive statements about one
 * characteristic at a time, without tests or combinations.
 *
 *   share       the most common value and the share of participants holding it
 *               (“44% of participants are located in Phoenix”)
 *   breakdown   how participants divide across the values of a characteristic,
 *               shown as a pie chart when the values are disjoint and few
 *               (“Participants by city”), or how many fall in each month or year
 *   average     the median of a numeric characteristic, and the total of a claim amount
 *
 * Breakdowns over time come in two forms: how many participants fall in each
 * month or year of a date (one series), and the same counts split by a
 * characteristic with a few values (one line per value, “over-time-by”).
 *
 * Summaries always describe the whole scoped population (`g.scopeRows`),
 * never the exploration sample used for large populations: a total or a count
 * of participants cannot be estimated from a sample the way a median or a
 * share can, and these findings have no recheck that would correct them.
 *
 * Values held by 70% or more of all participants are reported by the
 * distributions generator (the “dominant value” finding), so they are not
 * repeated here. discover.js reserves the majority of the feed for these
 * simple findings (see SIMPLE_KINDS and SIMPLE_SHARE there).
 */
import { createFinding } from './finding.js';
import { countLabel, countStatement, factPhrase, joined, missingEntries, statement, valueLabel } from './language.js';
import { frequencies, histogram, summarize, wilsonInterval } from '../stats/descriptive.js';
import { epochDayToDate } from '../data/values.js';
import { barSpec, histogramSpec, lineSpec } from '../viz/spec.js';
import { valueFormatOf } from '../viz/format.js';

const NOMINAL = new Set(['categorical', 'ordinal', 'binary', 'multi']);
const MAX_SLICES = 7;
/** Lines in a breakdown over time: the most common values, with the rest as “Other”. */
const MAX_LINES = 4;
const MONEY = /damag|wage|loss|amount|owed|usd|\bpay|compens|refund|dollar/i;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pct = (v) => `${Math.round(v * 100)}%`;
const fmt = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : Number.isInteger(v) ? String(v) : v.toFixed(1));
const lowerFirst = (text) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
const withUnit = (field, value) => {
  if (!field.unit || field.label.includes(`(${field.unit})`)) return fmt(value);
  return `${fmt(value)} ${value === 1 ? field.unit.replace(/s$/, '') : field.unit}`;
};
const LOCATION_PREFERENCE = ['address.city', 'address.state', 'address.postal_prefix'];

/**
 * Characteristics derived from one source (city, state and postal area of an
 * address) restate each other. Keep one of them when they divide participants
 * into the same number of groups, preferring the most familiar (city).
 */
function withoutRestatements(fields) {
  const kept = [];
  const levelsByFamily = new Map();
  const rank = (f) => (LOCATION_PREFERENCE.includes(f.derivation) ? LOCATION_PREFERENCE.indexOf(f.derivation) : LOCATION_PREFERENCE.length);
  for (const field of [...fields].sort((a, b) => rank(a) - rank(b))) {
    if (!field.familyExclusive || !NOMINAL.has(field.type)) {
      kept.push(field);
      continue;
    }
    const seen = levelsByFamily.get(field.family) || new Set();
    const levels = field.categories?.length ?? field.distinct;
    if (seen.has(levels)) continue;
    seen.add(levels);
    levelsByFamily.set(field.family, seen);
    kept.push(field);
  }
  return fields.filter((field) => kept.includes(field));
}

/** Categories for a chart: the most common values, the rest as “Other”, and unrecorded entries when disjoint. */
function slices(entries, missing, disjoint) {
  const room = MAX_SLICES - (missing ? 1 : 0);
  const shown = disjoint && entries.length > room ? entries.slice(0, room - 1) : entries.slice(0, disjoint ? room : 10);
  const categories = shown.map((e) => valueLabel(e.value));
  const values = shown.map((e) => e.count);
  if (disjoint && entries.length > shown.length) {
    categories.push('Other');
    values.push(entries.slice(shown.length).reduce((sum, e) => sum + e.count, 0));
  }
  if (disjoint && missing) {
    categories.push('Not recorded');
    values.push(missing);
  }
  return { categories, values };
}

function nominalSummaries(g, field) {
  const { dataset, rows } = g;
  const column = rows.map((r) => dataset.columns[field.key][r]);
  const freq = frequencies(column);
  const recorded = rows.length - freq.missing;
  if (recorded < 10 || !freq.entries.length) return [];
  const out = [];
  const disjoint = field.type !== 'multi';
  const label = lowerFirst(field.label);

  // The share holding the most common value (or, for narrative terms, mentioning the term).
  const top = field.positiveOnly ? freq.entries.find((e) => e.value === 'true') : freq.entries[0];
  const tied = !field.positiveOnly && freq.entries[1]?.count === top?.count;
  const share = top ? top.count / recorded : 0;
  const dominant = !field.positiveOnly && top && top.count / rows.length >= 0.7;
  if (top && !tied && !dominant && share >= (field.positiveOnly ? 0.15 : 0.2)) {
    const next = field.positiveOnly ? null : freq.entries[1];
    const ci = wilsonInterval(top.count, recorded);
    out.push(createFinding({
      kind: 'share',
      subject: { field: field.key, aspect: 'leading', value: top.value },
      title: `${pct(share)} of participants ${factPhrase(field, top.value)}`,
      summary: countStatement(top.count, 'participant', 'match', `this value out of ${fmt(recorded)} with a recorded entry`)
        + missingEntries(freq.missing, 'participant')
        + (next ? ` The next most common is “${valueLabel(next.value)}” at ${pct(next.count / recorded)}.` : ''),
      fields: [field.key],
      coverage: { count: top.count, share: top.count / rows.length },
      measures: { share, count: top.count, recorded, missing: freq.missing, ci, disjoint, values: freq.entries.slice(0, 8) },
      test: { n: recorded, effect: share, effectKind: 'share' },
      visualization: field.positiveOnly
        ? barSpec({ title: field.label, categories: ['Mention', 'No mention'], values: [top.count, recorded - top.count], highlight: 0 })
        : barSpec({ title: field.label, ...slices(freq.entries, 0, disjoint), highlight: 0 }),
      spec: { analysis: { type: 'distribution', field: field.key } },
      complexity: 1,
      usefulness: field.positiveOnly ? 0.35 : share >= 0.5 ? 0.7 : 0.6,
    }));
  }

  // How participants divide across the values.
  const fragmented = freq.entries.length > 12 && freq.entries[0].count / recorded < 0.2;
  const nearUnique = freq.entries.length > 0.8 * recorded;
  if (!field.positiveOnly && freq.entries.length >= 2 && !fragmented && !nearUnique) {
    const { categories, values } = slices(freq.entries, freq.missing, disjoint);
    const leaders = freq.entries.slice(0, 3).map((e) => `“${valueLabel(e.value)}” (${pct(e.count / recorded)})`);
    out.push(createFinding({
      kind: 'breakdown',
      subject: { field: field.key, aspect: 'breakdown' },
      title: `Participants by ${label}`,
      summary: `The most common recorded values are ${joined(leaders)}.`
        + (disjoint ? '' : ' Participants can list more than one value, so the shares may add up to more than 100%.')
        + missingEntries(freq.missing, 'participant'),
      fields: [field.key],
      coverage: { count: recorded, share: recorded / rows.length },
      measures: { disjoint, levels: freq.entries.length, recorded, missing: freq.missing, values: freq.entries.slice(0, 12) },
      test: { n: recorded, effect: freq.entries[0].count / recorded, effectKind: 'share' },
      visualization: barSpec({ title: `Participants by ${label}`, categories, values, horizontal: !disjoint || categories.length > MAX_SLICES }),
      spec: { analysis: { type: 'aggregate', groupBy: [field.key], measures: [{ agg: 'count' }], includeMissing: disjoint } },
      complexity: 1,
      usefulness: disjoint && categories.length <= MAX_SLICES ? 0.75 : 0.6,
    }));
  }
  return out;
}

function numericSummaries(g, field) {
  const { dataset, rows } = g;
  const present = [];
  for (const r of rows) if (Number.isFinite(dataset.columns[field.key][r])) present.push(dataset.columns[field.key][r]);
  if (present.length < 10) return [];
  const s = summarize(present);
  const missing = rows.length - present.length;
  const hist = histogram(present);
  const label = lowerFirst(field.label);
  const visualization = histogramSpec({ title: `Distribution of ${label}`, edges: hist.edges, counts: hist.counts, unit: field.unit, edgeFormat: field.format ? valueFormatOf(field) : undefined });
  const out = [createFinding({
    kind: 'average',
    subject: { field: field.key, aspect: 'median' },
    title: statement(`The median for “${field.label}”`, 'be', withUnit(field, s.median), { title: true }),
    summary: `The middle half of recorded values fall between ${withUnit(field, s.q1)} and ${withUnit(field, s.q3)}. Values range from ${fmt(s.min)} to ${fmt(s.max)} across ${countLabel(present.length, 'participant')}.`
      + missingEntries(missing, 'participant'),
    fields: [field.key],
    coverage: { count: present.length, share: present.length / rows.length },
    measures: { value: s.median, statistic: 'median', median: s.median, q1: s.q1, q3: s.q3, min: s.min, max: s.max, mean: s.mean, n: present.length, missing },
    test: { n: present.length, effect: 0.5, effectKind: 'relative' },
    visualization,
    spec: { analysis: { type: 'distribution', field: field.key } },
    complexity: 1,
    usefulness: 0.6,
  })];
  if ((field.format === 'currency' || MONEY.test(`${field.key} ${field.label}`)) && field.format !== 'percent' && s.min >= 0) {
    out.push(createFinding({
      kind: 'average',
      subject: { field: field.key, aspect: 'total' },
      title: `Participants report ${withUnit(field, s.sum)} in ${label} in total`,
      summary: `The total covers ${countLabel(present.length, 'participant')} with a recorded amount. The median is ${withUnit(field, s.median)} and the largest single amount is ${withUnit(field, s.max)}.`
        + missingEntries(missing, 'participant', 'recorded amount'),
      fields: [field.key],
      coverage: { count: present.length, share: present.length / rows.length },
      measures: { value: s.sum, statistic: 'total', sum: s.sum, median: s.median, max: s.max, n: present.length, missing },
      test: { n: present.length, effect: 0.4, effectKind: 'relative' },
      visualization,
      spec: { analysis: { type: 'aggregate', groupBy: [], measures: [{ agg: 'sum', field: field.key }] } },
      complexity: 1,
      usefulness: 0.55,
    }));
  }
  return out;
}

/**
 * Month buckets for spans up to three years, otherwise year buckets (always
 * years for dates recorded only by year); null when every date falls in one
 * bucket.
 */
function timeBuckets(dates, precision) {
  const monthIndex = (d) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  let first = Infinity;
  let last = -Infinity;
  for (const d of dates) {
    const m = monthIndex(d);
    if (m < first) first = m;
    if (m > last) last = m;
  }
  if (!Number.isFinite(first) || first === last) return null;
  const interval = last - first <= 36 && precision !== 'year' ? 'month' : 'year';
  const firstYear = Math.floor(first / 12);
  const size = interval === 'month' ? last - first + 1 : Math.floor(last / 12) - firstYear + 1;
  if (size < 2) return null;
  return {
    interval,
    size,
    bucketOf: interval === 'month' ? (d) => monthIndex(d) - first : (d) => d.getUTCFullYear() - firstYear,
    categories: Array.from({ length: size }, (_, i) => (interval === 'month' ? `${MONTHS[(first + i) % 12]} ${Math.floor((first + i) / 12)}` : String(firstYear + i))),
  };
}

function datedRows(g, field) {
  const { dataset, rows } = g;
  const dated = [];
  const dates = [];
  for (const r of rows) {
    const day = dataset.columns[field.key][r];
    if (Number.isFinite(day)) {
      dated.push(r);
      dates.push(epochDayToDate(day));
    }
  }
  return { dated, dates };
}

function temporalSummaries(g, field) {
  const { rows } = g;
  const { dates } = datedRows(g, field);
  if (dates.length < 10) return [];
  const buckets = timeBuckets(dates, field.datePrecision);
  if (!buckets) return [];
  const { interval, categories } = buckets;
  const counts = new Array(buckets.size).fill(0);
  for (const d of dates) counts[buckets.bucketOf(d)] += 1;
  const busiest = counts.indexOf(Math.max(...counts));
  const label = lowerFirst(field.label);
  return [createFinding({
    kind: 'breakdown',
    subject: { field: field.key, aspect: 'over-time', interval },
    title: `Participants by ${label} (${interval})`,
    summary: statement(`The busiest ${interval}`, 'be', `${categories[busiest]} with ${countLabel(counts[busiest], 'participant')}`, { tense: 'ps' })
      + ` Recorded dates run from ${categories[0]} to ${categories.at(-1)}.`
      + missingEntries(rows.length - dates.length, 'participant', 'recorded date'),
    fields: [field.key],
    coverage: { count: dates.length, share: dates.length / rows.length },
    measures: { disjoint: false, interval, recorded: dates.length, missing: rows.length - dates.length, busiest: { period: categories[busiest], count: counts[busiest] } },
    test: { n: dates.length, effect: Math.max(...counts) / dates.length, effectKind: 'share' },
    visualization: barSpec({ title: `Participants by ${label} (${interval})`, categories, values: counts, highlight: busiest }),
    spec: { analysis: { type: 'timeseries', dateField: field.key, interval } },
    complexity: 1,
    usefulness: 0.55,
  })];
}

/**
 * Participants per month or year of a date, one line for each value of a
 * characteristic with a few values (“Participants by start date, split by
 * shift”). Descriptive only: no test of whether the lines differ.
 */
function timelineSummaries(g, dateField, groups) {
  const { dataset, rows } = g;
  const { dated, dates } = datedRows(g, dateField);
  if (dated.length < 20) return [];
  const buckets = timeBuckets(dates, dateField.datePrecision);
  if (!buckets || buckets.size < 3) return [];
  const { interval, categories } = buckets;
  const bucket = dates.map(buckets.bucketOf);
  const dateLabel = lowerFirst(dateField.label);
  const out = [];
  for (const field of groups) {
    if (field.family && field.family === dateField.family) continue;
    const column = dated.map((r) => dataset.columns[field.key][r]);
    const freq = frequencies(column);
    const recorded = dated.length - freq.missing;
    if (recorded < 20 || freq.entries.length < 2 || freq.entries.length > 12) continue;
    const shown = freq.entries.length > MAX_LINES ? freq.entries.slice(0, MAX_LINES - 1) : freq.entries;
    if (shown.at(-1).count < 5) continue;
    const other = freq.entries.length > shown.length;
    const index = new Map(shown.map((e, i) => [e.value, i]));
    const lines = [...shown.map((e) => valueLabel(e.value)), ...(other ? ['Other'] : [])]
      .map((name) => ({ name, values: new Array(buckets.size).fill(0), total: 0 }));
    column.forEach((value, k) => {
      if (value === null || value === undefined) return;
      const line = lines[index.get(String(value)) ?? (other ? shown.length : -1)];
      if (!line) return;
      line.values[bucket[k]] += 1;
      line.total += 1;
    });
    const peaks = lines.slice(0, 2).map((line) => {
      const at = line.values.indexOf(Math.max(...line.values));
      return `“${line.name}” peaks in ${categories[at]} (${countLabel(line.values[at], 'participant')})`;
    });
    const label = lowerFirst(field.label);
    const title = `Participants by ${dateLabel} (${interval}), split by ${label}`;
    out.push(createFinding({
      kind: 'breakdown',
      subject: { field: dateField.key, by: field.key, aspect: 'over-time-by', interval },
      title,
      summary: `${joined(peaks)}. Dates run from ${categories[0]} to ${categories.at(-1)}.`
        + (other ? ` Values other than the ${shown.length} most common are combined as “Other”.` : '')
        + missingEntries(rows.length - recorded, 'participant', `recorded date and ${label}`),
      fields: [dateField.key, field.key],
      coverage: { count: recorded, share: recorded / rows.length },
      measures: { disjoint: false, interval, recorded, missing: rows.length - recorded, lines: lines.map(({ name, total }) => ({ name, total })) },
      test: { n: recorded, effect: lines[0].total / recorded, effectKind: 'share' },
      visualization: lineSpec({ title, x: categories, series: lines }),
      spec: { analysis: { type: 'timeseries', dateField: dateField.key, interval, groupBy: field.key } },
      complexity: 2,
      usefulness: 0.6,
    }));
  }
  return out;
}

export function summariesGenerator(g) {
  const scope = { ...g, rows: g.scopeRows ?? g.rows };
  const fields = withoutRestatements(scope.fields);
  const groups = fields.filter((f) => NOMINAL.has(f.type) && f.type !== 'multi' && !f.positiveOnly);
  const out = [];
  for (const field of fields) {
    if (NOMINAL.has(field.type)) out.push(...nominalSummaries(scope, field));
    else if (field.type === 'numeric') out.push(...numericSummaries(scope, field));
    else if (field.type === 'temporal') out.push(...temporalSummaries(scope, field), ...timelineSummaries(scope, field, groups));
  }
  return out;
}
