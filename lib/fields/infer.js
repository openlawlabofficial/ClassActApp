/**
 * Automatic typing of participant fields from their names and values.
 *
 * Every rule here is deterministic and runs on the device. A field is given
 * a structured type only when its values support it; otherwise it stays
 * text. Missing values (blank, "N/A", "unknown", …) never decide a type and
 * never make a field disappear.
 *
 * Types:
 *   text, longText                 free text (short entries, narratives)
 *   number, currency, percentage   measurements and amounts
 *   duration                       lengths of time written with units
 *   category, multiCategory        one value, or several separated by ; or |
 *   boolean                        yes / no
 *   date, datetime, dateRange      exact or partial dates, timestamps, periods
 *   identifier                     record numbers, codes, contact details
 */
import { ORDINAL_SCALES } from '../analysis/data/infer.js';
import {
  CURRENCY_CODES, DURATION_UNITS, coarserPrecision, isMissing, parseBoolean, parseDateValue, parseDuration,
  parseNumeric, parseRangeValue, splitMulti,
} from './values.js';

export const FIELD_TYPES = {
  text: { label: 'Text', analysis: 'categorical' },
  longText: { label: 'Long text', analysis: 'text' },
  number: { label: 'Number', analysis: 'numeric' },
  currency: { label: 'Currency', analysis: 'numeric' },
  percentage: { label: 'Percentage', analysis: 'numeric' },
  duration: { label: 'Duration', analysis: 'numeric' },
  category: { label: 'Category', analysis: 'categorical' },
  multiCategory: { label: 'Multiple categories', analysis: 'multi' },
  boolean: { label: 'Yes / no', analysis: 'binary' },
  date: { label: 'Date', analysis: 'temporal' },
  datetime: { label: 'Date and time', analysis: 'temporal' },
  dateRange: { label: 'Date range', analysis: 'interval' },
  identifier: { label: 'Identifier', analysis: 'identifier' },
};

export const NUMERIC_TYPES = new Set(['number', 'currency', 'percentage', 'duration']);
export const DATE_TYPES = new Set(['date', 'datetime', 'dateRange']);

/** Splits snake_case, kebab-case, dotted and camelCase names into lower-case words. */
export function nameTokens(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

const has = (tokens, words) => tokens.some((token) => words.has(token));
const words = (list) => new Set(list.split(' '));

const ID_WORDS = words('id ids uuid guid key ref reference serial sku number num no nbr code account order ticket invoice receipt case claim policy tracking confirmation barcode imei vin');
const ID_TAIL = words('id ids uuid guid ref reference serial sku number num no nbr code');
const PERSONAL_WORDS = words('surname firstname lastname email phone mobile telephone fax ssn passport street');
const THING_WORDS = words('product company employer store brand business organization organisation facility site plan program programme model item department school hospital location city project policy device vehicle manufacturer vendor retailer team unit branch shift role job position product_line');
const COUNT_WORDS = words('count number num qty quantity');
const LOCATION_CODE_WORDS = words('zip zipcode postal postcode');
const DATE_WORDS = words('date dates dob day dated timestamp datetime time when since until period timeframe month year birthday anniversary deadline');
const DATE_EDGE = words('on at');
const YEAR_WORDS = words('year yr yyyy');
const DURATION_WORDS = words('duration length elapsed tenure');
const PERCENT_WORDS = words('percent percentage pct pc');
const MONEY_WORDS = words('wage wages salary salaries pay payment payments paycheck cost costs price prices amount amounts damage damages loss losses fee fees refund refunds compensation earnings income owed balance dollars dollar rent debt charge charges penalty penalties premium premiums bill bills reimbursement settlement spend spent tip tips bonus bonuses deduction deductions overcharge overcharges');
const UNIT_WORDS = {
  hours: 'hours', hour: 'hours', hrs: 'hours', hr: 'hours', minutes: 'minutes', minute: 'minutes', mins: 'minutes',
  seconds: 'seconds', secs: 'seconds', days: 'days', weeks: 'weeks', months: 'months', years: 'years', miles: 'miles',
  km: 'km', kilometres: 'km', kilometers: 'km', kg: 'kg', lbs: 'lb', lb: 'lb', meters: 'm', metres: 'm', feet: 'ft', ft: 'ft',
  people: 'people', employees: 'people', workers: 'people', children: 'people', units: 'units', items: 'items', times: 'times',
};
const BOOLEAN_PREFIX = words('is was has had have did does can should were are');
const BOOLEAN_TAIL = words('flag flagged yn bool boolean');

/**
 * Human label for a field name: "estimated_lost_wages_usd" → "Estimated lost
 * wages (USD)", "overtimePct" → "Overtime (%)".
 */
export function fieldLabel(key) {
  const tokens = nameTokens(String(key).replace(/^response\./, ''));
  if (!tokens.length) return String(key);
  let suffix = '';
  const last = tokens[tokens.length - 1];
  if (tokens.length > 1 && CURRENCY_CODES.has(last.toUpperCase())) {
    suffix = ` (${tokens.pop().toUpperCase()})`;
  } else if (tokens.length > 1 && (last === 'pct' || last === 'percent' || last === 'percentage')) {
    tokens.pop();
    suffix = ' (%)';
  }
  const acronyms = { id: 'ID', ids: 'IDs', url: 'URL', uuid: 'UUID', sku: 'SKU', vin: 'VIN', dob: 'DOB', imei: 'IMEI', usd: 'USD' };
  const text = tokens.map((token) => acronyms[token] || token).join(' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${suffix}`;
}

function nameUnit(tokens) {
  for (let i = tokens.length - 1; i >= 0; i -= 1) if (UNIT_WORDS[tokens[i]]) return UNIT_WORDS[tokens[i]];
  return null;
}

function nameCurrency(tokens) {
  const code = tokens.find((token) => CURRENCY_CODES.has(token.toUpperCase()));
  return code ? code.toUpperCase() : null;
}

const mostCommon = (values) => {
  const counts = new Map();
  for (const value of values) if (value !== null && value !== undefined) counts.set(value, (counts.get(value) || 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (!best || count > best[1]) best = [value, count];
  return best ? best[0] : null;
};

const isEmail = (text) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
const isPhone = (text) => /^\+?[\d\s().-]{7,}$/.test(text) && (text.match(/\d/g) || []).length >= 7 && /[\s().+-]/.test(text)
  && !parseRangeValue(text);

/** People's names and contact details; "product_name" or "employer_name" name things, not people. */
function isPersonalName(tokens) {
  if (has(tokens, PERSONAL_WORDS) && !has(tokens, COUNT_WORDS)) return true;
  if (tokens.includes('e') && tokens.includes('mail')) return true;
  const at = tokens.lastIndexOf('name');
  if (at < 0 || has(tokens, COUNT_WORDS)) return false;
  return !tokens.slice(0, at).some((token) => THING_WORDS.has(token));
}
const isUrl = (text) => /^(?:https?:\/\/|www\.)\S+$/i.test(text);
const isCode = (text) => /^[A-Za-z0-9][A-Za-z0-9_\-/#.]*$/.test(text) && /\d/.test(text) && text.length <= 40;

function confidenceFor(n, share) {
  if (n >= 10 && share >= 0.95) return 'high';
  if (n >= 5 && share >= 0.9) return 'medium';
  return 'low';
}

function dateHints(tokens) {
  const named = has(tokens, DATE_WORDS) || DATE_EDGE.has(tokens[tokens.length - 1]) || DATE_EDGE.has(tokens[0]);
  return {
    named,
    hints: named ? { excelSerial: true, yyyymmdd: true, year: true, epoch: has(tokens, words('timestamp at time')) ? 'auto' : null } : {},
  };
}

/**
 * Infers a field definition from the values recorded for it.
 * @param {string} key
 * @param {unknown[]} rawValues - one value per record (missing values allowed)
 * @returns {object|null} null when no value is recorded, so no type can be inferred
 */
export function inferFieldDefinition(key, rawValues) {
  const tokens = nameTokens(key);
  const present = rawValues.filter((value) => !isMissing(value) && !(typeof value === 'string' && !value.trim()));
  const n = present.length;
  if (!n) return null;
  const label = fieldLabel(key);
  const make = (type, extra = {}, share = 1) => ({ key, label, type, ...extra, confidence: confidenceFor(n, share), observed: n });

  // Lists supplied as arrays are multi-valued by construction.
  if (present.every((value) => Array.isArray(value))) {
    return make('multiCategory', { separator: ';', options: topOptions(present.flatMap((value) => value.map(String))) });
  }
  const strings = present.map((value) => (Array.isArray(value) ? value.join('; ') : value instanceof Date ? value.toISOString() : String(value).trim()));
  const distinct = new Set(strings.map((value) => value.toLowerCase()));
  const distinctRatio = distinct.size / n;

  // Personal contact details and people's names are identifiers, whatever their values.
  if (isPersonalName(tokens) || strings.every(isEmail) || (strings.filter(isPhone).length / n >= 0.9 && !strings.some((s) => /[a-z]/i.test(s)))) {
    return make('identifier', { personal: true });
  }

  // Booleans.
  const named = BOOLEAN_PREFIX.has(tokens[0]) || BOOLEAN_TAIL.has(tokens[tokens.length - 1]);
  if (present.every((value) => typeof value === 'boolean') || strings.every((value) => parseBoolean(value) !== null && !/^[tf]$/i.test(value))) {
    return make('boolean');
  }
  if (named && strings.every((value) => value === '0' || value === '1' || parseBoolean(value) !== null)) {
    return make('boolean');
  }

  const { named: dateNamed, hints } = dateHints(tokens);
  const unit = nameUnit(tokens);

  // Numbers (and number-encoded identifiers and dates).
  const numbers = strings.map((value) => parseNumeric(value));
  const numericShare = numbers.filter(Boolean).length / n;
  if (numericShare >= 0.95) {
    const parsed = numbers.filter(Boolean);
    const plainDigits = strings.every((value) => /^\d+$/.test(value));
    // Codes: leading zeros, postal codes or very long digit strings are not quantities.
    if (plainDigits && (parsed.some((p) => p.leadingZero) || has(tokens, LOCATION_CODE_WORDS) || strings.some((s) => s.length >= 9 && !dateNamed))) {
      return distinctRatio >= 0.9 && n >= 5 ? make('identifier') : make('category', { options: topOptions(strings) });
    }
    if (dateNamed && plainDigits && !unit) {
      const numericDates = epochHints(strings, hints);
      const dates = strings.map((value) => parseDateValue(value, numericDates));
      const share = dates.filter(Boolean).length / n;
      if (share >= 0.95) return dateDefinition(make, dates, share, numericDates);
    }
    const idNamed = has(tokens, ID_WORDS) && ID_TAIL.has(tokens[tokens.length - 1]);
    if (idNamed && plainDigits && !unit) {
      return distinctRatio >= 0.9 || n < 5 ? make('identifier') : make('category', { options: topOptions(strings) });
    }
    const percentMarked = parsed.filter((p) => p.percent).length / parsed.length >= 0.5;
    const percentNamed = has(tokens, PERCENT_WORDS);
    if (percentMarked || (percentNamed && !parsed.some((p) => p.symbol || p.currency))) {
      const values = parsed.map((p) => p.value);
      const fraction = !percentMarked && values.every((v) => v >= 0 && v <= 1) && values.some((v) => !Number.isInteger(v));
      return make('percentage', { scale: fraction ? 'fraction' : 'points', integer: values.every(Number.isInteger) }, numericShare);
    }
    const marked = parsed.filter((p) => p.symbol || p.currency);
    const code = mostCommon(marked.map((p) => p.currency)) || nameCurrency(tokens);
    if (marked.length / parsed.length >= 0.5 || nameCurrency(tokens) || (!unit && has(tokens, MONEY_WORDS) && !has(tokens, COUNT_WORDS))) {
      return make('currency', { currency: code, symbol: mostCommon(marked.map((p) => p.symbol)) || null }, numericShare);
    }
    const values = parsed.map((p) => p.value);
    if (has(tokens, DURATION_WORDS) && unit && DURATION_UNITS[unit]) {
      return make('duration', { unit }, numericShare);
    }
    return make('number', { unit: unit || null, integer: values.every(Number.isInteger) }, numericShare);
  }

  // Durations written with units ("3 hours", "1h 30m").
  const durations = strings.map((value) => (parseNumeric(value) ? 'plain' : parseDuration(value)));
  const durationShare = durations.filter(Boolean).length / n;
  if (durationShare >= 0.9 && durations.some((d) => d && d !== 'plain')) {
    const best = mostCommon(durations.filter((d) => d && d !== 'plain').map((d) => d.unit));
    return make('duration', { unit: unit && DURATION_UNITS[unit] ? unit : best }, durationShare);
  }

  // Dates, timestamps and date ranges.
  const dates = strings.map((value) => parseDateValue(value, hints));
  const dateShare = dates.filter(Boolean).length / n;
  const ranges = strings.map((value) => parseRangeValue(value));
  const rangeShare = ranges.filter(Boolean).length / n;
  const realRanges = ranges.filter((r) => r && !r.single).length;
  if (rangeShare >= 0.9 && realRanges / n >= 0.2) {
    let precision = null;
    for (const range of ranges.filter(Boolean)) {
      precision = coarserPrecision(precision, range.start.precision);
      if (range.end) precision = coarserPrecision(precision, range.end.precision);
    }
    return make('dateRange', { precision }, rangeShare);
  }
  if (dateShare >= 0.9) return dateDefinition(make, dates, dateShare, dateNamed ? { ...hints, epoch: null } : null);

  // Several values per entry, separated by ; or |, that recur across records.
  const listed = strings.filter((value) => /[;|]/.test(value) || /^\[.*\]$/.test(value)).length;
  if (listed / n >= 0.15) {
    const items = strings.flatMap((value) => splitMulti(value));
    const itemSet = new Set(items.map((item) => item.toLowerCase()));
    const meanItem = items.reduce((sum, item) => sum + item.length, 0) / Math.max(1, items.length);
    if (itemSet.size < items.length && meanItem <= 60) {
      const separator = mostCommon(strings.map((value) => (value.includes(';') ? ';' : value.includes('|') ? '|' : null))) || ';';
      return make('multiCategory', { separator, options: topOptions(items) });
    }
  }

  const meanLength = strings.reduce((sum, value) => sum + value.length, 0) / n;
  const wordy = strings.filter((value) => value.split(/\s+/).length >= 6).length / n;
  if (strings.some((value) => /\n/.test(value)) || meanLength >= 80 || (meanLength >= 40 && distinctRatio >= 0.5) || (wordy >= 0.5 && distinctRatio >= 0.8)) {
    return make('longText');
  }
  if (strings.every(isUrl)) return make('text', { format: 'url' });

  // Record numbers and codes that are different for every record.
  if (n >= 5 && distinctRatio === 1 && strings.every(isCode) && (has(tokens, ID_WORDS) || strings.every((s) => /[A-Za-z]/.test(s) && /\d/.test(s)))) {
    return make('identifier');
  }

  // Repeating short values are categories; with too few records to tell, text.
  const repeats = distinct.size < n;
  if (repeats && meanLength <= 60 && (distinct.size <= 20 || distinctRatio <= 0.5)) {
    const order = ordinalOrder([...distinct]);
    return make('category', { options: topOptions(strings), ...(order ? { order } : {}) });
  }
  return make('text');
}

/** Number-encoded timestamps need consistent widths: 10 digits (seconds) or 13 (milliseconds). */
function epochHints(strings, hints) {
  if (hints.epoch !== 'auto') return { ...hints, epoch: null };
  if (strings.every((s) => /^\d{13}$/.test(s))) return { ...hints, epoch: 'ms' };
  if (strings.every((s) => /^\d{10}$/.test(s))) return { ...hints, epoch: 's' };
  return { ...hints, epoch: null };
}

/**
 * `numericDates` records which number encodings (Excel serial days, epoch
 * timestamps, yyyymmdd, bare years) this field accepts, so later values are
 * read the same way.
 */
function dateDefinition(make, dates, share, numericDates) {
  const parsed = dates.filter(Boolean);
  const timed = parsed.filter((d) => d.time).length;
  const counts = { day: 0, month: 0, year: 0 };
  let precision = null;
  for (const d of parsed) {
    counts[d.precision] += 1;
    precision = coarserPrecision(precision, d.precision);
  }
  const extra = numericDates ? { numericDates } : {};
  if (timed / parsed.length >= 0.5) return make('datetime', { precision: 'day', ...extra }, share);
  return make('date', { precision, precisionCounts: counts, ...extra }, share);
}

function ordinalOrder(distinctLower) {
  for (const scale of ORDINAL_SCALES) {
    if (distinctLower.length >= 2 && distinctLower.every((value) => scale.includes(value))) return scale.filter((value) => distinctLower.includes(value));
  }
  return null;
}

/** The most common values (canonical spelling = first seen), for pickers. */
export function topOptions(values, limit = 40) {
  const counts = new Map();
  for (const value of values) {
    const text = String(value).trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const key = text.toLowerCase();
    const entry = counts.get(key) || { value: text, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1)).slice(0, limit).map((entry) => entry.value);
}
