/**
 * The analytical dataset: a column store of typed, canonical values with a
 * schema describing every field's type, role, lineage and eligibility.
 *
 * It is plain JSON-serialisable data so it can be posted to a worker, sent to
 * a native engine, hashed for a data version and stored with a snapshot.
 *
 * Canonical values by type:
 *   numeric   number | null
 *   categorical, ordinal  string | null
 *   binary    boolean | null
 *   multi     string[] | null
 *   temporal  epoch day (integer) | null
 *   interval  [startDay, endDay] | null
 *
 * Temporal and interval fields carry `datePrecision` ('day' | 'month' |
 * 'year'): the coarsest precision of their recorded values. A value
 * recorded only as "2024-02" is the start of February in the column, and
 * the precision tells every consumer (grouping, filters, labels, charts)
 * not to treat it as an exact day.
 *
 * Fields may also carry display metadata from field overrides: `unit`,
 * `format` ('currency' | 'percent' | 'duration' | 'datetime'), `currency`,
 * `symbol`, `origin` ('core' | 'custom') and `valueType` (the participant
 * field type it came from).
 *   text, identifier  string | null
 */
import { fingerprint } from '../core/hash.js';
import { ValidationError } from '../core/errors.js';
import { inferField } from './infer.js';
import {
  coarsestPrecision, formatEpochDay, humaniseKey, isMissing, normaliseCategory, parseAddress, parseBoolean,
  parseDateOrRange, parseNumber, splitMulti,
} from './values.js';
import { selectKeywords } from './text.js';

export const DATASET_SCHEMA_VERSION = 1;

const SKIP_KEYS = new Set(['file', 'importBatchId', 'campaign_id', 'blob', 'data']);
const DISPLAY_PROPS = ['unit', 'format', 'currency', 'symbol', 'origin', 'valueType'];

/** A date or range already parsed upstream ({start, end, precision}). */
const isSpan = (value) => value && typeof value === 'object' && !Array.isArray(value) && Number.isFinite(value.start);

function parseTemporal(value, referenceDay) {
  if (isMissing(value)) return null;
  if (isSpan(value)) {
    const end = Number.isFinite(value.end) ? value.end : value.openEnded ? Math.max(value.start, referenceDay) : value.start;
    return { start: value.start, end, precision: value.precision || 'day', openEnded: Boolean(value.openEnded), isRange: Boolean(value.isRange) };
  }
  return parseDateOrRange(typeof value === 'string' ? value : String(value), referenceDay);
}

/**
 * Builds a dataset from row records.
 * @param {object[]} records
 * @param {object} [options]
 * @param {string} [options.id]
 * @param {string} [options.name]
 * @param {string} [options.idField='id']
 * @param {string} [options.referenceDate] - ISO date for open-ended ranges ("Present"); defaults to today
 * @param {Record<string, object>} [options.fieldOverrides] - per-key {type, role, label, eligible, order}
 * @param {string[]} [options.skipKeys]
 * @param {boolean} [options.deriveText=true]
 * @param {Record<string, object>} [options.fieldSources] - per-key source label
 * @param {object} [options.meta]
 */
export function buildDataset(records, options = {}) {
  if (!Array.isArray(records)) throw new ValidationError('Dataset records must be an array.');
  const idField = options.idField || 'id';
  const referenceDay = options.referenceDate
    ? Math.floor(Date.parse(options.referenceDate) / 86400000)
    : Math.floor(Date.now() / 86400000);
  const skip = new Set([...SKIP_KEYS, ...(options.skipKeys || [])]);
  const overrides = options.fieldOverrides || {};
  const rowIds = records.map((record, index) => String(record?.[idField] ?? `row-${index}`));

  const keys = [];
  const seen = new Set();
  for (const record of records) {
    for (const key of Object.keys(record || {})) {
      if (seen.has(key) || skip.has(key) || key === idField) continue;
      seen.add(key);
      keys.push(key);
    }
  }

  const fields = [];
  const columns = {};
  const add = (field, values) => {
    fields.push(field);
    columns[field.key] = values;
  };

  for (const key of keys) {
    const raw = records.map((record) => record?.[key]);
    const override = overrides[key] || {};
    const inferred = override.type ? { ...inferField(key, raw, { referenceDay }), ...override } : inferField(key, raw, { referenceDay });
    const base = {
      key,
      label: override.label || humaniseKey(key),
      type: inferred.type,
      role: override.role || inferred.role,
      source: options.fieldSources?.[key] || 'record',
      derivedFrom: null,
      derivation: null,
      reliability: 'high',
    };
    if (inferred.order) base.order = override.order || inferred.order;
    if (inferred.reason) base.note = inferred.reason;
    for (const prop of DISPLAY_PROPS) if (override[prop] !== undefined && override[prop] !== null) base[prop] = override[prop];

    if (inferred.address) {
      add({ ...base, type: 'text', role: 'pii' }, raw.map((value) => (isMissing(value) ? null : String(value))));
      deriveAddressFields(key, base.label, raw, add);
      continue;
    }

    switch (inferred.type) {
      case 'numeric':
        add(base, raw.map((value) => (isMissing(value) ? null : parseNumber(typeof value === 'number' ? value : String(value)))));
        break;
      case 'binary':
        add(base, raw.map((value) => {
          if (isMissing(value)) return null;
          if (typeof value === 'boolean') return value;
          const parsed = parseBoolean(String(value));
          if (parsed !== null) return parsed;
          const num = parseNumber(String(value));
          return num === null ? null : num !== 0;
        }));
        break;
      case 'temporal': {
        const parsed = raw.map((value) => parseTemporal(value, referenceDay));
        base.datePrecision = parsed.reduce((p, value) => (value ? coarsestPrecision(p, value.precision) : p), null) || 'day';
        add(base, parsed.map((value) => (value ? value.start : null)));
        break;
      }
      case 'interval': {
        const parsed = raw.map((value) => parseTemporal(value, referenceDay));
        base.datePrecision = parsed.reduce((p, value) => (value ? coarsestPrecision(p, value.precision) : p), null) || 'day';
        add(base, parsed.map((value) => (value ? [value.start, value.end] : null)));
        deriveIntervalFields(key, base.label, parsed, add, base.datePrecision);
        break;
      }
      case 'multi':
        add(base, raw.map((value) => {
          if (isMissing(value)) return null;
          const items = splitMulti(value).map(normaliseCategory);
          return items.length ? items.sort() : null;
        }));
        break;
      case 'ordinal':
      case 'categorical':
        add(base, raw.map((value) => (isMissing(value) ? null : normaliseCategory(Array.isArray(value) ? value.join('; ') : value))));
        if (base.type === 'ordinal') {
          // Canonicalise case to the scale's spelling.
          const col = columns[key];
          for (let i = 0; i < col.length; i += 1) if (col[i] !== null) col[i] = col[i].toLowerCase();
        }
        break;
      case 'text':
        add(base, raw.map((value) => (isMissing(value) ? null : String(value))));
        if (options.deriveText !== false && base.role === 'text') deriveKeywordFields(key, base.label, columns[key], add);
        break;
      default:
        add(base, raw.map((value) => (isMissing(value) ? null : String(value))));
    }
  }

  const dataset = {
    kind: 'classact.dataset',
    schemaVersion: DATASET_SCHEMA_VERSION,
    id: options.id || 'dataset',
    name: options.name || options.id || 'Dataset',
    rowCount: records.length,
    rowIds,
    fields,
    columns,
    meta: { referenceDay, ...(options.meta || {}) },
  };
  finaliseFields(dataset);
  for (const field of dataset.fields) {
    const override = overrides[field.key];
    if (override && typeof override.eligible === 'boolean') {
      field.eligible = override.eligible;
      field.eligibilityOverride = override.eligible;
      if (!override.eligible) field.eligibilityReason = 'Excluded in the dataset settings';
    }
  }
  dataset.version = datasetVersion(dataset);
  return dataset;
}

function deriveAddressFields(key, label, raw, add) {
  const parsed = raw.map((value) => parseAddress(typeof value === 'string' ? value : ''));
  const derived = [
    ['state', 'State / region', parsed.map((p) => p.state)],
    ['city', 'City', parsed.map((p) => p.city)],
    ['postal_prefix', 'Postal area', parsed.map((p) => p.postalPrefix)],
  ];
  for (const [suffix, name, values] of derived) {
    if (values.every((value) => value === null)) continue;
    add({
      key: `${key}.${suffix}`,
      label: `${name} (from ${label.toLowerCase()})`,
      // Location fields derived from one address restate each other, so
      // they are never combined into one pattern or rule.
      family: key,
      familyExclusive: true,
      type: 'categorical',
      role: 'attribute',
      source: 'derived',
      derivedFrom: key,
      derivation: `address.${suffix}`,
      reliability: 'medium',
    }, values);
  }
}

function deriveIntervalFields(key, label, parsed, add, datePrecision = 'day') {
  const common = { source: 'derived', derivedFrom: key, family: key, role: 'attribute', reliability: 'medium' };
  add({ ...common, key: `${key}.start`, label: `${label}: start`, type: 'temporal', derivation: 'interval.start', datePrecision },
    parsed.map((value) => (value ? value.start : null)));
  add({ ...common, key: `${key}.end`, label: `${label}: end`, type: 'temporal', derivation: 'interval.end', datePrecision },
    parsed.map((value) => (value ? value.end : null)));
  add({ ...common, key: `${key}.duration_days`, label: `${label}: duration (days)`, type: 'numeric', derivation: 'interval.duration', unit: 'days' },
    parsed.map((value) => (value ? value.end - value.start + 1 : null)));
  if (parsed.some((value) => value?.openEnded)) {
    add({ ...common, key: `${key}.ongoing`, label: `${label}: ongoing`, type: 'binary', derivation: 'interval.ongoing' },
      parsed.map((value) => (value ? Boolean(value.openEnded) : null)));
  }
}

function deriveKeywordFields(key, label, texts, add) {
  const nonEmpty = texts.filter((text) => text).length;
  if (nonEmpty < 8) return;
  const { keywords, termsPerRow } = selectKeywords(texts, { minCount: Math.max(3, Math.ceil(nonEmpty * 0.05)), maxTerms: 30 });
  // Terms that always appear together (template wording) say the same thing:
  // keep one representative and list the others as co-occurring terms.
  const kept = [];
  for (const { term } of keywords) {
    const rows = new Set();
    termsPerRow.forEach((terms, i) => { if (terms.includes(term)) rows.add(i); });
    const twin = kept.find((other) => {
      let inter = 0;
      for (const r of rows) if (other.rows.has(r)) inter += 1;
      return inter / (rows.size + other.rows.size - inter) >= 0.85;
    });
    if (twin) twin.alsoTerms.push(term);
    else kept.push({ term, rows, alsoTerms: [] });
    if (kept.length >= 15) break;
  }
  for (const { term, alsoTerms } of kept) {
    add({
      key: `${key}~${term}`,
      label: `${label} mentions “${term}”`,
      type: 'binary',
      role: 'attribute',
      source: 'derived',
      derivedFrom: key,
      derivation: 'text.keyword',
      family: key,
      term,
      coTerms: alsoTerms,
      positiveOnly: true,
      reliability: 'low',
    }, texts.map((text, i) => (text ? termsPerRow[i].includes(term) : null)));
  }
}

/** Computes per-field statistics and default eligibility. */
function finaliseFields(dataset) {
  const n = dataset.rowCount;
  for (const field of dataset.fields) {
    const values = dataset.columns[field.key];
    let missing = 0;
    const counts = new Map();
    for (const value of values) {
      if (value === null || value === undefined) {
        missing += 1;
        continue;
      }
      if (field.type === 'multi') {
        for (const item of value) counts.set(item, (counts.get(item) || 0) + 1);
      } else if (field.type === 'interval') {
        counts.set(`${value[0]}-${value[1]}`, 1 + (counts.get(`${value[0]}-${value[1]}`) || 0));
      } else {
        counts.set(value, (counts.get(value) || 0) + 1);
      }
    }
    field.missing = missing;
    field.completeness = n ? (n - missing) / n : 0;
    field.distinct = counts.size;
    if (['categorical', 'ordinal', 'multi', 'binary'].includes(field.type)) {
      const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || (String(a[0]) < String(b[0]) ? -1 : 1));
      field.categories = entries.map(([value, count]) => ({ value, count }));
      if (field.type === 'ordinal' && field.order) {
        field.categories.sort((a, b) => field.order.indexOf(a.value) - field.order.indexOf(b.value));
      } else if (field.type === 'ordinal') {
        field.categories.sort((a, b) => (String(a.value) < String(b.value) ? -1 : 1));
        field.order = field.categories.map((c) => c.value);
      }
    }
    field.constant = field.distinct === 1 && missing < n;
    const { eligible, reason } = defaultEligibility(field, n);
    field.eligible = eligible;
    if (reason) field.eligibilityReason = reason;
  }
}

function defaultEligibility(field, n) {
  if (field.role === 'identifier') return { eligible: false, reason: 'Identifier' };
  if (field.role === 'pii') return { eligible: false, reason: 'Personal identifying information' };
  if (field.type === 'text') return { eligible: false, reason: 'Free text (recurring terms are derived separately)' };
  if (field.type === 'empty' || field.missing === n) return { eligible: false, reason: 'No values recorded' };
  if (field.type === 'interval') return { eligible: false, reason: 'Analysed through its derived start, end and duration' };
  if (n >= 20 && field.completeness < 0.05) return { eligible: false, reason: 'Almost entirely missing' };
  return { eligible: true };
}

/** Content version: changes whenever any value, field or row changes. */
export function datasetVersion(dataset) {
  return fingerprint({
    s: dataset.schemaVersion,
    r: dataset.rowIds,
    f: dataset.fields.map((field) => [field.key, field.type, field.role]),
    c: dataset.fields.map((field) => dataset.columns[field.key]),
  });
}

export function fieldIndex(dataset) {
  const map = new Map();
  for (const field of dataset.fields) map.set(field.key, field);
  return map;
}

export function getField(dataset, key) {
  const field = dataset.fields.find((item) => item.key === key);
  if (!field) throw new ValidationError(`Unknown field “${key}”.`, { field: key });
  return field;
}

/**
 * A dataset restricted to the given rows (in the given order). Field
 * statistics are recomputed; the version reflects the subset.
 */
export function subsetDataset(dataset, indices, { id, name } = {}) {
  const columns = {};
  for (const field of dataset.fields) {
    const source = dataset.columns[field.key];
    columns[field.key] = Array.from(indices, (i) => source[i]);
  }
  const fields = dataset.fields.map((field) => {
    const copy = { ...field };
    delete copy.categories;
    return copy;
  });
  const subset = {
    ...dataset,
    id: id || dataset.id,
    name: name || dataset.name,
    rowCount: indices.length,
    rowIds: Array.from(indices, (i) => dataset.rowIds[i]),
    fields,
    columns,
    meta: { ...dataset.meta, parentVersion: dataset.version },
  };
  const eligibilityOverrides = new Map(dataset.fields.map((field) => [field.key, field.eligibilityOverride]));
  finaliseFields(subset);
  for (const field of subset.fields) {
    if (eligibilityOverrides.get(field.key) !== undefined) {
      field.eligible = eligibilityOverrides.get(field.key);
      field.eligibilityOverride = eligibilityOverrides.get(field.key);
    }
  }
  subset.version = datasetVersion(subset);
  return subset;
}

/**
 * Validates that an object is a usable dataset (e.g. one received from
 * another context) and returns it.
 */
export function assertDataset(dataset) {
  if (!dataset || dataset.kind !== 'classact.dataset') throw new ValidationError('Expected a ClassAct dataset.');
  if (!Array.isArray(dataset.fields) || !dataset.columns || !Array.isArray(dataset.rowIds)) {
    throw new ValidationError('The dataset is missing fields, columns or row identifiers.');
  }
  for (const field of dataset.fields) {
    const column = dataset.columns[field.key];
    if (!Array.isArray(column) || column.length !== dataset.rowCount) {
      throw new ValidationError(`Column “${field.key}” does not have one value per row.`);
    }
  }
  return dataset;
}

const groupDigits = (value, decimals) => {
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  return `${value < 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction ? `.${fraction}` : ''}`;
};

/**
 * Display text for a canonical value: calendar dates at the field's
 * precision, amounts with their currency, percentages and durations with
 * their unit. Deterministic (no locale), so results read the same anywhere.
 */
export function formatValue(field, value) {
  if (value === null || value === undefined) return 'Missing';
  switch (field.type) {
    case 'temporal':
      return formatEpochDay(value, field.datePrecision);
    case 'interval': {
      const from = formatEpochDay(value[0], field.datePrecision);
      const to = formatEpochDay(value[1], field.datePrecision);
      return from === to ? from : `${from} – ${to}`;
    }
    case 'binary':
      return value ? 'Yes' : 'No';
    case 'multi':
      return value.join('; ');
    case 'numeric':
      return formatMeasure(field, value);
    default:
      return String(value);
  }
}

/** A number in the field's terms ("$1,200", "12.5%", "3.5 hours", "19 Jan 2024" for dates). */
export function formatMeasure(field, value) {
  if (!Number.isFinite(value)) return String(value);
  if (field?.type === 'temporal' || field?.type === 'interval') return formatEpochDay(value, field.datePrecision);
  const decimals = Number.isInteger(value) ? 0 : 2;
  if (field?.format === 'currency') {
    const prefix = field.symbol || (field.currency === 'USD' ? '$' : field.currency === 'GBP' ? '£' : field.currency === 'EUR' ? '€' : '');
    const body = groupDigits(Math.abs(value), decimals);
    return `${value < 0 ? '-' : ''}${prefix}${body}${prefix ? '' : field.currency ? ` ${field.currency}` : ''}`;
  }
  if (field?.format === 'percent') return `${groupDigits(value, decimals)}%`;
  if (field?.format === 'duration' && field.unit) return `${groupDigits(value, decimals)} ${value === 1 ? field.unit.replace(/s$/, '') : field.unit}`;
  return Math.abs(value) >= 1000 ? groupDigits(value, decimals) : Number.isInteger(value) ? String(value) : value.toFixed(2);
}
