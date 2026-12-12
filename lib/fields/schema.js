/**
 * Participant field definitions for a campaign.
 *
 * Core fields (the intake columns ClassAct has always had) have fixed
 * definitions. Every other column found in a campaign's participant records
 * is a custom field: its type is inferred once (lib/fields/infer.js) and kept
 * on the campaign record (`campaign.participantFieldSchema`), so records
 * imported later are read with the same types. A stored definition changes
 * only when the values no longer fit it (it is then widened by inferring
 * from every value), when it was inferred from too few values to be
 * reliable, or never, when a person chose the type.
 *
 * Core and custom differ only in where the definition comes from. Display,
 * editing, search and Data treat them the same way.
 */
import { DATE_TYPES, FIELD_TYPES, NUMERIC_TYPES, fieldLabel, inferFieldDefinition, topOptions } from './infer.js';
import {
  DURATION_UNITS, coarserPrecision, formatCurrency, formatDateSpan, formatDateTimeValue, formatDuration, formatNumber,
  formatRange, isMissing, isoAtPrecision, parseBoolean, parseDateValue, parseDuration, parseNumeric, parseRangeValue, splitMulti,
} from './values.js';

export const SCHEMA_VERSION = 1;

/**
 * Bookkeeping columns that are not participant information. `party_role`
 * (proposed plaintiff or plaintiff) is case administration, managed in
 * Search and Submissions rather than as an intake field.
 */
export const SYSTEM_KEYS = new Set([
  'id', 'campaign_id', 'created_at', 'updated_at', 'importBatchId', 'participant_id', 'user_id', 'owner_id', 'email_eq', 'file',
  'party_role',
]);

/** The standard intake fields, with fixed types. */
export const CORE_PARTICIPANT_FIELDS = [
  { key: 'full_legal_name', label: 'Full legal name', type: 'identifier', personal: true, role: 'name' },
  { key: 'email', label: 'Email', type: 'identifier', personal: true, role: 'email', input: 'email' },
  { key: 'age', label: 'Age', type: 'number', integer: true, unit: 'years' },
  { key: 'occupation', label: 'Occupation', type: 'category' },
  { key: 'national_origin', label: 'National origin', type: 'category' },
  { key: 'full_address', label: 'Address', type: 'text', personal: true, multiline: true },
  { key: 'protected_classes', label: 'Protected classes', type: 'multiCategory', separator: ';' },
  { key: 'selected_policies_or_practices', label: 'Policies or practices', type: 'multiCategory', separator: ';', multiline: true },
  { key: 'additional_policy_or_practice', label: 'Additional policy or practice', type: 'longText' },
  { key: 'relationship_to_harm', label: 'Relationship to harm', type: 'category', multiline: true },
  { key: 'date_or_timeframe_of_harm', label: 'Harm timeframe', type: 'dateRange' },
  { key: 'relief_sought', label: 'Relief sought', type: 'multiCategory', separator: ';', multiline: true },
  { key: 'what_happened', label: 'What happened', type: 'longText' },
  { key: 'who_did_it', label: 'Who did it', type: 'longText' },
  { key: 'why_it_happened', label: 'Why it happened', type: 'longText' },
  { key: 'what_the_harm_was', label: 'What the harm was', type: 'longText' },
].map((field) => ({ ...field, core: true }));

export const CORE_KEYS = new Set(CORE_PARTICIPANT_FIELDS.map((field) => field.key));
const CORE_BY_KEY = new Map(CORE_PARTICIPANT_FIELDS.map((field) => [field.key, field]));

export const isCustomKey = (key) => !SYSTEM_KEYS.has(key) && !CORE_KEYS.has(key);
const blank = (value) => isMissing(value) || (typeof value === 'string' && !value.trim());

/* Reading values ---------------------------------------------------------- */

/**
 * Interprets a stored value according to its field definition.
 * @returns {{missing:boolean, valid:boolean, value?:unknown, parsed?:object}}
 *   `value` is canonical: numbers (percentages in points, durations in the
 *   field's unit), booleans, string arrays, or a parsed date/range object.
 */
export function readValue(def, raw) {
  if (blank(raw)) return { missing: true, valid: true };
  const text = Array.isArray(raw) ? raw.join(`${def.separator || ';'} `) : String(raw).trim();
  switch (def.type) {
    case 'number':
    case 'currency': {
      const parsed = parseNumeric(typeof raw === 'number' ? raw : text);
      return parsed && !parsed.percent ? { missing: false, valid: true, value: parsed.value, parsed } : { missing: false, valid: false };
    }
    case 'percentage': {
      const parsed = parseNumeric(typeof raw === 'number' ? raw : text);
      if (!parsed || parsed.symbol || parsed.currency) return { missing: false, valid: false };
      const points = !parsed.percent && def.scale === 'fraction' ? parsed.value * 100 : parsed.value;
      return { missing: false, valid: true, value: points, parsed };
    }
    case 'duration': {
      const plain = parseNumeric(typeof raw === 'number' ? raw : text);
      if (plain && !plain.percent && !plain.symbol && !plain.currency) return { missing: false, valid: true, value: plain.value };
      const parsed = parseDuration(text);
      return parsed ? { missing: false, valid: true, value: parsed.seconds / DURATION_UNITS[def.unit || 'hours'], parsed } : { missing: false, valid: false };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { missing: false, valid: true, value: raw };
      const parsed = parseBoolean(text);
      if (parsed !== null) return { missing: false, valid: true, value: parsed };
      if (text === '1' || text === '0') return { missing: false, valid: true, value: text === '1' };
      return { missing: false, valid: false };
    }
    case 'date':
    case 'datetime': {
      const parsed = parseDateValue(typeof raw === 'number' ? raw : text, def.numericDates || {});
      return parsed ? { missing: false, valid: true, value: parsed, parsed } : { missing: false, valid: false };
    }
    case 'dateRange': {
      const parsed = parseRangeValue(text);
      return parsed ? { missing: false, valid: true, value: parsed, parsed } : { missing: false, valid: false };
    }
    case 'multiCategory': {
      const items = Array.isArray(raw) ? raw.map((item) => String(item).trim()).filter(Boolean) : splitMulti(text, def.separator === '|' ? '|' : undefined);
      return items.length ? { missing: false, valid: true, value: items.map((item) => canonicalOption(def, item)) } : { missing: true, valid: true };
    }
    case 'category':
      return { missing: false, valid: true, value: canonicalOption(def, text) };
    default:
      return { missing: false, valid: true, value: text };
  }
}

function canonicalOption(def, text) {
  const value = String(text).trim().replace(/\s+/g, ' ');
  const match = def.options?.find((option) => option.toLowerCase() === value.toLowerCase());
  return match || value;
}

/** Whether a stored value fits the definition (missing values always fit). */
export const conforms = (def, raw) => readValue(def, raw).valid;

/* Display ------------------------------------------------------------------ */

/**
 * Readable text for a stored value, preserving the precision of dates. A
 * value that does not fit its type is shown exactly as stored.
 */
export function formatFieldValue(def, raw, { locale } = {}) {
  if (blank(raw)) return '';
  const read = readValue(def, raw);
  if (!read.valid) return Array.isArray(raw) ? raw.join(', ') : String(raw).trim();
  switch (def.type) {
    case 'number':
      return formatNumber(read.value, { locale, maximumFractionDigits: 2 });
    case 'currency':
      return formatCurrency(read.value, { currency: def.currency, symbol: def.symbol || read.parsed?.symbol, locale });
    case 'percentage':
      return `${formatNumber(read.value, { locale, maximumFractionDigits: 2 })}%`;
    case 'duration':
      return formatDuration(read.value, def.unit || 'hours', { locale });
    case 'boolean':
      return read.value ? 'Yes' : 'No';
    case 'date':
      return formatDateSpan(read.parsed, { locale });
    case 'datetime':
      return formatDateTimeValue(read.parsed, { locale });
    case 'dateRange':
      return formatRange(read.parsed, { locale });
    case 'multiCategory':
      return read.value.join(', ');
    default:
      return read.value;
  }
}

/** Text used to match a search query: the stored value and its readable form. */
export function searchText(def, raw) {
  if (blank(raw)) return '';
  const stored = Array.isArray(raw) ? raw.join(' ') : String(raw);
  const shown = formatFieldValue(def, raw);
  return shown && shown !== stored ? `${stored} ${shown}` : stored;
}

/* Editing ------------------------------------------------------------------ */

/**
 * Describes the form control for a field and the value to show in it. When
 * the stored value does not fit the type, a plain text control keeps it
 * intact rather than discarding it.
 * @returns {{control:'text'|'textarea'|'number'|'date'|'month'|'year'|'datetime'|'boolean'|'email', value:string, options?:string[], hint?:string, step?:string}}
 */
export function editorFor(def, raw) {
  const read = readValue(def, raw);
  const stored = blank(raw) ? '' : Array.isArray(raw) ? raw.join(`${def.separator || ';'} `) : String(raw);
  const fallback = { control: def.multiline || def.type === 'longText' ? 'textarea' : 'text', value: stored };
  if (!read.valid) return { ...fallback, hint: `Kept as written; expected ${FIELD_TYPES[def.type]?.label.toLowerCase() || 'text'}.` };
  switch (def.type) {
    case 'number':
    case 'currency':
    case 'percentage':
    case 'duration':
      return {
        control: 'number', value: read.missing ? '' : String(roundForInput(read.value)), step: 'any',
        hint: def.type === 'duration' ? `In ${def.unit || 'hours'}` : def.type === 'percentage' ? 'Percent' : def.type === 'currency' ? (def.currency || def.symbol || undefined) : undefined,
      };
    case 'boolean':
      return { control: 'boolean', value: read.missing ? '' : read.value ? 'yes' : 'no' };
    case 'date': {
      const precision = read.missing ? dominantPrecision(def) : read.parsed.precision;
      const value = read.missing ? '' : isoAtPrecision(read.parsed.start, precision);
      return { control: precision === 'day' ? 'date' : precision === 'month' ? 'month' : 'year', value };
    }
    case 'datetime': {
      if (read.missing) return { control: 'datetime', value: '' };
      if (!read.parsed.time) return { control: 'date', value: isoAtPrecision(read.parsed.start, 'day') };
      const d = new Date(read.parsed.ms);
      const pad = (v) => String(v).padStart(2, '0');
      const value = read.parsed.zoned
        ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
        : `${d.toISOString().slice(0, 16)}`;
      return { control: 'datetime', value };
    }
    case 'dateRange':
      return { control: 'text', value: stored, hint: 'For example: March 2023 – August 2023' };
    case 'category':
      return { control: 'text', value: stored, options: def.options || [] };
    case 'multiCategory':
      return { control: def.multiline ? 'textarea' : 'text', value: stored, options: def.options || [], hint: `Separate values with ${def.separator === '|' ? '|' : ';'}` };
    case 'longText':
      return { control: 'textarea', value: stored };
    default:
      return { ...fallback, control: def.input === 'email' ? 'email' : fallback.control };
  }
}

const roundForInput = (value) => Math.round(value * 1e6) / 1e6;

/** The precision most values of a date field are recorded at (for new entries). */
export function dominantPrecision(def) {
  const counts = def.precisionCounts;
  if (!counts) return def.precision || 'day';
  return ['day', 'month', 'year'].reduce((best, p) => ((counts[p] || 0) > (counts[best] || 0) ? p : best), 'day');
}

/**
 * Converts a submitted form value back to the stored form. Returns
 * `undefined` when the control still shows its initial value, so an
 * untouched value is saved exactly as it was.
 */
export function serializeInput(def, raw, submitted) {
  const initial = editorFor(def, raw);
  const value = String(submitted ?? '').trim();
  if (value === String(initial.value).trim()) return undefined;
  if (!value) return '';
  switch (initial.control) {
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) return value;
      if (def.type === 'percentage') return def.scale === 'fraction' ? String(roundForInput(n / 100)) : `${n}%`;
      if (def.type === 'duration') return `${n} ${def.unit || 'hours'}`;
      return String(n);
    }
    case 'boolean':
      return value === 'yes' ? 'Yes' : value === 'no' ? 'No' : '';
    case 'datetime':
      return value.length === 16 ? `${value}:00` : value;
    default:
      return value;
  }
}

/* Definitions -------------------------------------------------------------- */

const STABLE_PROPS = ['type', 'label', 'currency', 'symbol', 'scale', 'unit', 'integer', 'precision', 'separator', 'order', 'personal', 'format', 'numericDates', 'locked'];

/**
 * Reconciles a stored definition with the values now recorded for the
 * field. Keeps the type while at least 90% of recorded values fit it;
 * otherwise infers again from every value (which widens the type, down to
 * text when nothing else fits).
 */
export function reconcileDefinition(key, existing, rawValues) {
  const inferred = inferFieldDefinition(key, rawValues);
  if (!existing) return inferred;
  if (!inferred) return existing;
  const present = rawValues.filter((value) => !blank(value));
  const fitting = present.filter((value) => conforms(existing, value)).length;
  const share = present.length ? fitting / present.length : 1;
  if (existing.locked) return { ...existing, observed: present.length, nonconforming: present.length - fitting };
  if (share < 0.9 || (existing.confidence === 'low' && inferred.confidence !== 'low')) {
    return { ...inferred, label: existing.labelEdited ? existing.label : inferred.label, labelEdited: existing.labelEdited };
  }
  const next = { ...existing, observed: present.length, confidence: inferred.type === existing.type ? inferred.confidence : existing.confidence };
  if (existing.type === 'number' && existing.integer && present.some((value) => !Number.isInteger(readValue(existing, value).value ?? 0))) next.integer = false;
  if (existing.type === 'date' && inferred.type === 'date') {
    next.precision = coarserPrecision(existing.precision, inferred.precision);
    next.precisionCounts = inferred.precisionCounts;
  }
  if (existing.type === 'dateRange' && inferred.type === 'dateRange') next.precision = coarserPrecision(existing.precision, inferred.precision);
  if (existing.type === 'category' || existing.type === 'multiCategory') {
    const values = existing.type === 'category'
      ? present.map((value) => String(value))
      : present.flatMap((value) => readValue(existing, value).value || []);
    next.options = topOptions([...values]);
  }
  delete next.nonconforming;
  if (share < 1) next.nonconforming = present.length - fitting;
  return next;
}

const sameDefinition = (a, b) => STABLE_PROPS.every((prop) => JSON.stringify(a?.[prop] ?? null) === JSON.stringify(b?.[prop] ?? null))
  && JSON.stringify(a?.options ?? null) === JSON.stringify(b?.options ?? null);

/**
 * Brings a campaign's stored custom field definitions up to date with its
 * participant records. Returns the schema to store and whether it changed.
 * @param {object|null} stored - campaign.participantFieldSchema
 * @param {object[]} participants - the campaign's participant records
 */
export function syncFieldSchema(stored, participants) {
  const previous = stored?.fields || {};
  const keys = new Set();
  for (const record of participants) for (const key of Object.keys(record || {})) if (isCustomKey(key)) keys.add(key);
  const fields = {};
  const added = [];
  for (const key of [...keys].sort()) {
    const values = participants.map((record) => record?.[key]);
    const before = previous[key] ? { ...previous[key], key } : null;
    const next = reconcileDefinition(key, before, values);
    if (!next) continue;
    fields[key] = next;
    if (!before) added.push(next);
  }
  const featured = (stored?.featured || []).filter((key) => CORE_KEYS.has(key) || fields[key]);
  const schema = { version: SCHEMA_VERSION, fields, featured, ...(stored?.hidden ? { hidden: stored.hidden } : {}) };
  const changed = !stored || Object.keys(previous).length !== Object.keys(fields).length
    || Object.keys(fields).some((key) => !sameDefinition(previous[key], fields[key]))
    || JSON.stringify(stored.featured || []) !== JSON.stringify(featured);
  return { schema, changed, added };
}

const memo = new WeakMap();

/**
 * Every participant field of a campaign — core first in their usual order,
 * then custom fields with stored or inferred definitions — together with the
 * campaign's display preferences. Pure and memoised per records array.
 * @returns {{fields:object[], byKey:Map<string,object>, featured:string[]}}
 */
export function resolveFieldSchema(campaign, participants) {
  const records = participants || [];
  let perCampaign = memo.get(records);
  if (!perCampaign) {
    perCampaign = new Map();
    memo.set(records, perCampaign);
  }
  const stored = campaign?.participantFieldSchema || null;
  const cached = perCampaign.get(campaign?.id ?? null);
  if (cached && cached.stored === stored) return cached.schema;
  const { schema } = syncFieldSchema(stored, records);
  const custom = Object.values(schema.fields).map((def) => ({ ...def, core: false, label: def.label || fieldLabel(def.key) }));
  const fields = [...CORE_PARTICIPANT_FIELDS, ...custom];
  const result = { fields, byKey: new Map(fields.map((def) => [def.key, def])), featured: schema.featured, custom };
  perCampaign.set(campaign?.id ?? null, { stored, schema: result });
  return result;
}

/** Definition for any participant key (core, custom or an unknown column). */
export function definitionFor(schema, key) {
  return schema?.byKey?.get(key) || CORE_BY_KEY.get(key) || { key, label: fieldLabel(key), type: 'text', core: false };
}

/** Updates a stored schema with a person's choices (prominence, type, label). */
export function withFieldPreferences(stored, { featured, hidden, types = {}, labels = {} } = {}) {
  const fields = { ...(stored?.fields || {}) };
  for (const [key, type] of Object.entries(types)) {
    if (!fields[key] || !FIELD_TYPES[type] || fields[key].type === type) continue;
    fields[key] = { ...fields[key], type, locked: true };
    if (type === 'date' && !fields[key].precision) fields[key].precision = 'day';
    if (type === 'dateRange' && !fields[key].precision) fields[key].precision = 'day';
    if (type === 'duration' && !fields[key].unit) fields[key].unit = 'hours';
    if (type === 'multiCategory' && !fields[key].separator) fields[key].separator = ';';
  }
  for (const [key, label] of Object.entries(labels)) {
    if (fields[key] && label && label !== fields[key].label) fields[key] = { ...fields[key], label, labelEdited: true };
  }
  return { version: SCHEMA_VERSION, ...(stored || {}), fields, featured: featured ?? stored?.featured ?? [], hidden: hidden ?? stored?.hidden ?? [] };
}

/* Data ----------------------------------------------------------------------- */

/**
 * The analytical type, role and display metadata of a definition, as a
 * dataset field override (lib/analysis/data/dataset.js).
 */
export function analysisOverride(def) {
  const override = { type: FIELD_TYPES[def.type]?.analysis || 'categorical', label: def.label, origin: def.core ? 'core' : 'custom', valueType: def.type };
  if (def.type === 'category' && def.order) {
    override.type = 'ordinal';
    override.order = def.order;
  }
  if (def.type === 'longText') override.role = 'text';
  if (def.personal && def.type !== 'text') override.role = 'pii';
  if (def.type === 'identifier' && !def.personal) override.role = 'identifier';
  if (def.type === 'currency') Object.assign(override, { format: 'currency', currency: def.currency || null, symbol: def.symbol || null, ...(def.currency ? { unit: def.currency } : {}) });
  if (def.type === 'percentage') Object.assign(override, { format: 'percent', unit: '%' });
  if (def.type === 'duration') Object.assign(override, { format: 'duration', unit: def.unit || 'hours' });
  if (def.type === 'number' && def.unit) override.unit = def.unit;
  if (def.type === 'datetime') override.format = 'datetime';
  return override;
}

/**
 * A stored value in the form the analytical dataset reads for the
 * definition's analytical type (numbers, booleans, lists, date spans).
 * Values that do not fit are passed on as text, so the engine treats them
 * as unreadable rather than inventing a value.
 */
export function analysisInput(def, raw) {
  const read = readValue(def, raw);
  if (read.missing) return null;
  if (!read.valid) return NUMERIC_TYPES.has(def.type) || DATE_TYPES.has(def.type) || def.type === 'boolean' ? null : String(raw);
  if (def.type === 'date' || def.type === 'datetime') {
    return { start: read.parsed.start, end: def.type === 'datetime' ? read.parsed.start : read.parsed.end, precision: read.parsed.precision, openEnded: false, isRange: false };
  }
  if (def.type === 'dateRange') {
    const { start, end, openEnded } = read.parsed;
    return { start: start.start, end: end ? end.end : null, precision: coarserPrecision(start.precision, end?.precision), openEnded, isRange: !read.parsed.single };
  }
  return read.value;
}
