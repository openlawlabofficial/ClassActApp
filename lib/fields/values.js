/**
 * Parsing and display of typed participant values.
 *
 * Participant records keep the values exactly as they were imported or
 * typed (usually strings). These helpers interpret a stored value according
 * to its field definition, without changing what is stored:
 *
 *   parseNumeric        "1,200", "$45.50", "USD 3", "12%", "(300)"
 *   parseDuration       "3 hours", "1h 30m", "2 weeks", "PT2H30M"
 *   parseDateValue      exact, partial (month, year) and timestamped dates,
 *                       each with its precision
 *   parseRangeValue     date ranges, keeping the precision of each end
 *
 * Partial dates are never completed: "2024-02" is the month of February
 * 2024 (a span from the 1st to the 29th), not the 1st of February.
 * Calendar values are epoch days (UTC), as in the analytical engine.
 */
import {
  epochDayToDate, isMissing, parseBoolean, parseDateSpan, splitMulti, toEpochDay,
} from '../analysis/data/values.js';

export { isMissing, parseBoolean, splitMulti };

const DAY_MS = 86400000;

/* Numbers, currency and percentages ------------------------------------- */

export const CURRENCY_CODES = new Set([
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'INR', 'CHF', 'SEK', 'NOK', 'DKK', 'MXN', 'BRL',
  'ZAR', 'SGD', 'HKD', 'KRW', 'PLN', 'ILS', 'NGN', 'PHP',
]);
const SYMBOL_CURRENCY = { '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', '₩': 'KRW', '₪': 'ILS', '₦': 'NGN', '₱': 'PHP', US$: 'USD' };
const SYMBOLS = ['US$', '$', '£', '€', '¥', '₹', '₩', '₪', '₦', '₱'];
const CODE_RE = new RegExp(`^(?:(${[...CURRENCY_CODES].join('|')})\\s*)?(.*?)(?:\\s*(${[...CURRENCY_CODES].join('|')}))?$`, 'i');
const NUMBER_BODY = /^([-+])?\s*(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?$/;

/**
 * Parses a number that may carry a currency symbol or code, a percent sign,
 * thousands separators or accounting parentheses.
 * @returns {{value:number, symbol:string|null, currency:string|null, percent:boolean, leadingZero:boolean}|null}
 */
export function parseNumeric(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw, symbol: null, currency: null, percent: false, leadingZero: false } : null;
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text || !/\d/.test(text) || text.length > 40) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  const codeMatch = CODE_RE.exec(text);
  let currency = null;
  if (codeMatch && (codeMatch[1] || codeMatch[3])) {
    if (codeMatch[1] && codeMatch[3]) return null;
    currency = (codeMatch[1] || codeMatch[3]).toUpperCase();
    text = codeMatch[2].trim();
  }
  let sign = '';
  if (/^[-+]/.test(text)) {
    sign = text[0];
    text = text.slice(1).trim();
  }
  let symbol = null;
  for (const candidate of SYMBOLS) {
    if (text.startsWith(candidate)) {
      symbol = candidate;
      text = text.slice(candidate.length).trim();
      break;
    }
    if (text.endsWith(candidate) && candidate !== '$') {
      symbol = candidate;
      text = text.slice(0, -candidate.length).trim();
      break;
    }
  }
  let percent = false;
  if (text.endsWith('%')) {
    percent = true;
    text = text.slice(0, -1).trim();
  }
  if (percent && (symbol || currency)) return null;
  const match = NUMBER_BODY.exec(`${sign}${text}`);
  if (!match || (!match[2] && !match[3])) return null;
  let value = Number(`${match[1] || ''}${(match[2] || '0').replace(/,/g, '')}${match[3] || ''}`);
  if (!Number.isFinite(value)) return null;
  if (negative) value = -value;
  if (!currency && symbol && SYMBOL_CURRENCY[symbol]) currency = SYMBOL_CURRENCY[symbol];
  return { value, symbol: symbol === 'US$' ? '$' : symbol, currency, percent, leadingZero: /^0\d/.test(match[2] || '') };
}

/* Durations -------------------------------------------------------------- */

export const DURATION_UNITS = {
  seconds: 1, minutes: 60, hours: 3600, days: 86400, weeks: 604800, months: 2629800, years: 31557600,
};
const UNIT_ORDER = ['seconds', 'minutes', 'hours', 'days', 'weeks', 'months', 'years'];
const UNIT_WORDS = [
  ['years', /^(?:years?|yrs?|y)$/i], ['months', /^(?:months?|mos?|mths?)$/i], ['weeks', /^(?:weeks?|wks?|w)$/i],
  ['days', /^(?:days?|d)$/i], ['hours', /^(?:hours?|hrs?|h)$/i], ['minutes', /^(?:minutes?|mins?|m)$/i],
  ['seconds', /^(?:seconds?|secs?|s)$/i],
];
const ISO_DURATION = /^P(?!$)(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?=\d)(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i;

/**
 * Parses a length of time written with units.
 * @returns {{seconds:number, unit:string}|null} unit is the largest unit used
 */
export function parseDuration(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 60) return null;
  const iso = ISO_DURATION.exec(text);
  if (iso) {
    const parts = [['years', iso[1]], ['months', iso[2]], ['weeks', iso[3]], ['days', iso[4]], ['hours', iso[5]], ['minutes', iso[6]], ['seconds', iso[7]]]
      .filter(([, v]) => v !== undefined);
    if (!parts.length) return null;
    const seconds = parts.reduce((sum, [unit, v]) => sum + Number(v) * DURATION_UNITS[unit], 0);
    return { seconds, unit: largestUnit(parts.map(([unit]) => unit)) };
  }
  const tokens = text.toLowerCase().replace(/,|\band\b/g, ' ').match(/\d+(?:\.\d+)?|[a-z]+/g);
  if (!tokens || tokens.join('').length < text.replace(/[\s,]|and/gi, '').length) return null;
  let seconds = 0;
  const units = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const amount = Number(tokens[i]);
    const word = tokens[i + 1];
    if (!Number.isFinite(amount) || !word || /\d/.test(word)) return null;
    const unit = UNIT_WORDS.find(([, re]) => re.test(word))?.[0];
    if (!unit) return null;
    seconds += amount * DURATION_UNITS[unit];
    units.push(unit);
  }
  return units.length ? { seconds, unit: largestUnit(units) } : null;
}

const largestUnit = (units) => units.reduce((best, unit) => (UNIT_ORDER.indexOf(unit) > UNIT_ORDER.indexOf(best) ? unit : best), units[0]);

/* Dates ------------------------------------------------------------------ */

export const PRECISION_RANK = { day: 0, month: 1, year: 2 };
/** The coarser of two precisions. */
export const coarserPrecision = (a, b) => (!a ? b : !b ? a : PRECISION_RANK[a] >= PRECISION_RANK[b] ? a : b);

const TIME_TAIL = /^(.*?\d)(?:\s*,\s*|\s+|T)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([ap])?\.?\s*(?:m\.?)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i;

/** Excel's serial day 25569 is 1 January 1970. */
export const excelSerialToEpochDay = (serial) => Math.floor(serial) - 25569;

/**
 * Parses one date: exact ("2024-02-15", "15 March 2024", "3/15/2024"),
 * partial ("2024-02", "March 2024", "2024") or with a time of day
 * ("2024-02-15T09:30:00Z", "3/15/2024 9:30 AM").
 * @param {unknown} raw
 * @param {{excelSerial?:boolean, epoch?:'s'|'ms', yyyymmdd?:boolean, year?:boolean}} [hints]
 *   number encodings accepted for this field (only when the field name says it holds dates)
 * @returns {{start:number,end:number,precision:'day'|'month'|'year',time?:{hour:number,minute:number,second:number},ms?:number,zoned?:boolean}|null}
 */
export function parseDateValue(raw, hints = {}) {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    const day = Math.floor(raw.getTime() / DAY_MS);
    return { start: day, end: day, precision: 'day', ms: raw.getTime(), zoned: true };
  }
  if (typeof raw === 'number') return parseNumericDate(raw, hints);
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const numeric = parseNumericDate(Number(text), hints, text);
    if (numeric) return numeric;
    if (!/^\d{4}$/.test(text)) return null;
  }
  const timed = TIME_TAIL.exec(text);
  if (timed && !/^\d{4}$/.test(timed[1].trim())) {
    const date = parseDateSpan(timed[1].trim());
    let hour = Number(timed[2]);
    const minute = Number(timed[3]);
    const second = Number(timed[4] || 0);
    const meridiem = timed[5]?.toLowerCase();
    if (date && date.precision === 'day' && minute < 60 && second < 60 && (meridiem ? hour >= 1 && hour <= 12 : hour < 24)) {
      if (meridiem === 'p' && hour < 12) hour += 12;
      if (meridiem === 'a' && hour === 12) hour = 0;
      const zone = timed[6];
      if (zone) {
        const offset = /^(?:Z|UTC|GMT)$/i.test(zone) ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
        const ms = date.start * DAY_MS + ((hour * 60 + minute - offset) * 60 + second) * 1000;
        const day = Math.floor(ms / DAY_MS);
        return { start: day, end: day, precision: 'day', time: { hour, minute, second }, ms, zoned: true };
      }
      return { start: date.start, end: date.start, precision: 'day', time: { hour, minute, second }, ms: date.start * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000, zoned: false };
    }
  }
  const span = parseDateSpan(text);
  return span ? { ...span } : null;
}

function parseNumericDate(value, hints, text = String(value)) {
  if (!Number.isFinite(value)) return null;
  if (hints.epoch === 'ms' && /^\d{12,13}$/.test(text)) {
    const day = Math.floor(value / DAY_MS);
    return { start: day, end: day, precision: 'day', ms: value, zoned: true, time: timeOf(value) };
  }
  if (hints.epoch === 's' && /^\d{9,10}$/.test(text)) {
    const ms = value * 1000;
    const day = Math.floor(ms / DAY_MS);
    return { start: day, end: day, precision: 'day', ms, zoned: true, time: timeOf(ms) };
  }
  if (hints.yyyymmdd && /^\d{8}$/.test(text)) {
    const span = parseDateSpan(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}`);
    if (span) return span;
  }
  if (hints.year && /^\d{4}$/.test(text)) {
    const span = parseDateSpan(text);
    if (span) return span;
  }
  if (hints.excelSerial && value >= 20000 && value < 80000 && Number.isInteger(value)) {
    const day = excelSerialToEpochDay(value);
    return { start: day, end: day, precision: 'day', serial: true };
  }
  return null;
}

const timeOf = (ms) => {
  const d = new Date(ms);
  return { hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() };
};

const RANGE_SPLIT = /\s+(?:-|–|—|to|through|until|thru)\s+|\s*[–—]\s*/i;
const OPEN_END = /^(present|now|current|currently|ongoing|today|to date)$/i;
const OPEN_START = /^(?:since|from|starting|beginning)\s+(.+)$/i;
const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

/**
 * Parses a date range, keeping the precision of each end
 * ("March 2023 - August 2023", "2024-01-05 to 2024-02", "Since May 2022").
 * A single date is a range that starts and ends on it.
 * @returns {{start:object, end:object|null, openEnded:boolean, single:boolean}|null}
 *   `end` is null for open-ended ranges ("Present").
 */
export function parseRangeValue(raw) {
  if (typeof raw !== 'string') {
    const single = parseDateValue(raw);
    return single ? { start: single, end: single, openEnded: false, single: true } : null;
  }
  const text = raw.trim();
  if (!text) return null;
  const single = /^\d{4}-\d{1,2}(?:-\d{1,2})?$/.test(text) ? parseDateValue(text) : null;
  if (single) return { start: single, end: single, openEnded: false, single: true };
  const since = OPEN_START.exec(text);
  if (since) {
    const start = parseDateValue(since[1]);
    return start ? { start, end: null, openEnded: true, single: false } : null;
  }
  const parts = text.split(RANGE_SPLIT).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 1) {
    const value = parseDateValue(text);
    return value ? { start: value, end: value, openEnded: false, single: true } : null;
  }
  if (parts.length !== 2) return null;
  let start = parseDateValue(parts[0]);
  const openEnded = OPEN_END.test(parts[1]);
  const end = openEnded ? null : parseDateValue(parts[1]);
  if (!openEnded && !end) return null;
  if (!start && end) {
    // "March - August 2023": the start borrows the end's year.
    const month = MONTHS[parts[0].toLowerCase().replace(/\.$/, '')];
    if (month === undefined) return null;
    const year = epochDayToDate(end.start).getUTCFullYear();
    const lo = toEpochDay(year, month, 1);
    start = { start: lo, end: toEpochDay(year, month + 1, 1) - 1, precision: 'month' };
  }
  if (!start) return null;
  if (end && end.end < start.start) return { start: end, end: start, openEnded, single: false };
  return { start, end, openEnded, single: false };
}

/* Display ---------------------------------------------------------------- */

const formatters = new Map();
function intl(kind, locale, options) {
  const key = `${kind}|${locale || ''}|${JSON.stringify(options)}`;
  if (!formatters.has(key)) {
    formatters.set(key, kind === 'date' ? new Intl.DateTimeFormat(locale, options) : new Intl.NumberFormat(locale, options));
  }
  return formatters.get(key);
}

/** "15 Feb 2024", "Feb 2024" or "2024" (order follows the locale). */
export function formatDateSpan(span, { locale } = {}) {
  if (!span) return '';
  const date = epochDayToDate(span.start);
  if (span.precision === 'year') return String(date.getUTCFullYear());
  if (span.precision === 'month') return intl('date', locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
  return intl('date', locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

export function formatDateTimeValue(parsed, { locale } = {}) {
  if (!parsed?.time) return formatDateSpan(parsed, { locale });
  const options = { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (parsed.zoned) return intl('date', locale, options).format(new Date(parsed.ms));
  return intl('date', locale, { ...options, timeZone: 'UTC' }).format(new Date(parsed.ms));
}

export function formatRange(range, { locale } = {}) {
  if (!range) return '';
  const from = formatDateSpan(range.start, { locale });
  if (range.single) return from;
  if (range.openEnded) return `${from} – present`;
  const to = formatDateSpan(range.end, { locale });
  return from === to ? from : `${from} – ${to}`;
}

export function formatNumber(value, { locale, maximumFractionDigits = 2, minimumFractionDigits = 0 } = {}) {
  return intl('number', locale, { maximumFractionDigits, minimumFractionDigits }).format(value);
}

export function formatCurrency(value, { currency, symbol, locale } = {}) {
  const fraction = Number.isInteger(value) ? 0 : 2;
  if (currency) {
    try {
      return intl('number', locale, { style: 'currency', currency, minimumFractionDigits: fraction, maximumFractionDigits: 2 }).format(value);
    } catch {
      // Unknown to this browser's Intl data: fall through.
    }
  }
  const body = formatNumber(Math.abs(value), { locale, minimumFractionDigits: fraction, maximumFractionDigits: 2 });
  return `${value < 0 ? '−' : ''}${symbol || ''}${body}`;
}

const SINGULAR = { seconds: 'second', minutes: 'minute', hours: 'hour', days: 'day', weeks: 'week', months: 'month', years: 'year' };
export function formatDuration(value, unit, { locale } = {}) {
  const amount = formatNumber(value, { locale, maximumFractionDigits: 2 });
  return `${amount} ${value === 1 ? SINGULAR[unit] || unit : unit}`;
}

/** ISO text for an epoch day at a precision: "2024-02-15", "2024-02", "2024". */
export function isoAtPrecision(day, precision) {
  const iso = epochDayToDate(day).toISOString();
  return precision === 'year' ? iso.slice(0, 4) : precision === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);
}
