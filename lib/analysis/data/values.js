/**
 * Parsing of raw case values: missing markers, numbers, booleans, dates,
 * date ranges and multi-valued lists. Dates are represented as UTC epoch
 * days (integers), which avoids time-zone drift and serialises compactly.
 */

const MISSING = new Set(['', 'n/a', 'na', 'null', 'none provided', 'not provided', 'unknown', '-', '—', '?', 'undefined', 'nan']);

/** True when a raw value carries no information. */
export function isMissing(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'string') return MISSING.has(value.trim().toLowerCase());
  return false;
}

const NUMBER_RE = /^[-+]?(?:[$£€]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:\s*%)?$/;

/** Parses "1,200", "$45.50", "12%" and plain numbers. Returns null otherwise. */
export function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || !/\d/.test(text) || !NUMBER_RE.test(text)) return null;
  const n = Number(text.replace(/[$£€,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

const TRUE_VALUES = new Set(['true', 'yes', 'y', 't']);
const FALSE_VALUES = new Set(['false', 'no', 'n', 'f']);

/** Parses yes/no style values. 1/0 are left to numeric inference. */
export function parseBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (TRUE_VALUES.has(text)) return true;
  if (FALSE_VALUES.has(text)) return false;
  return null;
}

const MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const OPEN_END = /^(present|now|current|currently|ongoing|today|to date)$/i;
const DAY_MS = 86400000;

export const toEpochDay = (year, month, day) => Math.floor(Date.UTC(year, month, day) / DAY_MS);
export const epochDayToDate = (day) => new Date(day * DAY_MS);
export const epochDayToIso = (day) => epochDayToDate(day).toISOString().slice(0, 10);
const lastDayOfMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Date precisions from finest to coarsest. */
export const DATE_PRECISIONS = ['day', 'month', 'year'];
/** The coarser of two precisions (null-safe). */
export const coarsestPrecision = (a, b) => (!a ? b || null : !b ? a : DATE_PRECISIONS.indexOf(a) >= DATE_PRECISIONS.indexOf(b) ? a : b);

/**
 * Calendar text for an epoch day at a precision: "15 Feb 2024", "Feb 2024"
 * or "2024". A value recorded only to the month is never shown as a day.
 */
export function formatEpochDay(day, precision = 'day') {
  if (!Number.isFinite(day)) return '';
  const d = epochDayToDate(Math.round(day));
  const year = d.getUTCFullYear();
  if (precision === 'year') return String(year);
  if (precision === 'month') return `${MONTH_ABBR[d.getUTCMonth()]} ${year}`;
  return `${d.getUTCDate()} ${MONTH_ABBR[d.getUTCMonth()]} ${year}`;
}
const validYear = (year) => year >= 1900 && year <= 2200;

/**
 * Parses a single date expression into a span at its precision.
 * @returns {{start:number,end:number,precision:'day'|'month'|'year'}|null}
 */
export function parseDateSpan(value) {
  if (typeof value !== 'string') {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      const d = Math.floor(value.getTime() / DAY_MS);
      return { start: d, end: d, precision: 'day' };
    }
    return null;
  }
  const text = value.trim().replace(/\s+/g, ' ').replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  if (!text) return null;
  let m;
  // ISO date or timestamp: 2024-01-20, 2024-01-20T09:30:00Z
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
    if (!validYear(y) || mo > 11 || d < 1 || d > lastDayOfMonth(y, mo)) return null;
    if (/T|\s\d/.test(text.slice(10)) && /Z|[+-]\d{2}:?\d{2}$/.test(text)) {
      const t = Date.parse(text);
      if (!Number.isNaN(t)) {
        const day = Math.floor(t / DAY_MS);
        return { start: day, end: day, precision: 'day' };
      }
    }
    const day = toEpochDay(y, mo, d);
    return { start: day, end: day, precision: 'day' };
  }
  // Year-month: 2023-03 or 2023/03
  if ((m = /^(\d{4})[-/](\d{1,2})$/.exec(text))) {
    const [y, mo] = [Number(m[1]), Number(m[2]) - 1];
    if (!validYear(y) || mo > 11) return null;
    return { start: toEpochDay(y, mo, 1), end: toEpochDay(y, mo, lastDayOfMonth(y, mo)), precision: 'month' };
  }
  // US style m/d/y (or d/m/y when the first part can't be a month)
  if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/.exec(text))) {
    let [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += y < 50 ? 2000 : 1900;
    let mo = a - 1;
    let d = b;
    if (a > 12 && b <= 12) {
      mo = b - 1;
      d = a;
    }
    if (!validYear(y) || mo > 11 || d < 1 || d > lastDayOfMonth(y, mo)) return null;
    const day = toEpochDay(y, mo, d);
    return { start: day, end: day, precision: 'day' };
  }
  // Month name forms: "March 2023", "Mar 15, 2023", "15 March 2023"
  if ((m = /^([A-Za-z]+)\.? (\d{1,2}),? (\d{4})$/.exec(text)) && MONTHS[m[1].toLowerCase()] !== undefined) {
    const [mo, d, y] = [MONTHS[m[1].toLowerCase()], Number(m[2]), Number(m[3])];
    if (!validYear(y) || d < 1 || d > lastDayOfMonth(y, mo)) return null;
    const day = toEpochDay(y, mo, d);
    return { start: day, end: day, precision: 'day' };
  }
  if ((m = /^(\d{1,2}) ([A-Za-z]+)\.?,? (\d{4})$/.exec(text)) && MONTHS[m[2].toLowerCase()] !== undefined) {
    const [d, mo, y] = [Number(m[1]), MONTHS[m[2].toLowerCase()], Number(m[3])];
    if (!validYear(y) || d < 1 || d > lastDayOfMonth(y, mo)) return null;
    const day = toEpochDay(y, mo, d);
    return { start: day, end: day, precision: 'day' };
  }
  if ((m = /^([A-Za-z]+)\.?,? (\d{4})$/.exec(text)) && MONTHS[m[1].toLowerCase()] !== undefined) {
    const [mo, y] = [MONTHS[m[1].toLowerCase()], Number(m[2])];
    if (!validYear(y)) return null;
    return { start: toEpochDay(y, mo, 1), end: toEpochDay(y, mo, lastDayOfMonth(y, mo)), precision: 'month' };
  }
  // Bare year
  if ((m = /^(\d{4})$/.exec(text))) {
    const y = Number(m[1]);
    if (!validYear(y)) return null;
    return { start: toEpochDay(y, 0, 1), end: toEpochDay(y, 11, 31), precision: 'year' };
  }
  return null;
}

const RANGE_SPLIT = /\s+(?:-|–|—|to|through|until|thru)\s+|\s*[–—]\s*/i;

/**
 * Parses a date or a date range ("March 2023 - August 2023",
 * "September 2023 - Present").
 * @param {string} value
 * @param {number} referenceDay - epoch day used for open-ended ranges
 * @returns {{start:number,end:number,precision:string,openEnded:boolean,isRange:boolean}|null}
 */
export function parseDateOrRange(value, referenceDay) {
  if (typeof value !== 'string') {
    const span = parseDateSpan(value);
    return span ? { ...span, openEnded: false, isRange: false } : null;
  }
  const text = value.trim();
  if (!text) return null;
  const single = parseDateSpan(text);
  if (single) return { ...single, openEnded: false, isRange: false };
  // "since March 2023" / "from March 2023"
  const since = /^(?:since|from|starting|beginning)\s+(.+)$/i.exec(text);
  if (since) {
    const span = parseDateSpan(since[1]);
    if (span) return { start: span.start, end: Math.max(span.end, referenceDay), precision: span.precision, openEnded: true, isRange: true };
  }
  const parts = text.split(RANGE_SPLIT).map((part) => part.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  const left = parseDateSpan(parts[0]);
  if (!left) {
    // "March - August 2023": borrow the year from the right side.
    const right = parseDateSpan(parts[1]);
    const monthOnly = MONTHS[parts[0].toLowerCase().replace(/\.$/, '')];
    if (right && monthOnly !== undefined) {
      const y = epochDayToDate(right.start).getUTCFullYear();
      const start = toEpochDay(y, monthOnly, 1);
      if (start <= right.end) return { start, end: right.end, precision: 'month', openEnded: false, isRange: true };
    }
    return null;
  }
  if (OPEN_END.test(parts[1])) {
    return { start: left.start, end: Math.max(left.end, referenceDay), precision: left.precision, openEnded: true, isRange: true };
  }
  const right = parseDateSpan(parts[1]);
  if (!right) return null;
  const start = Math.min(left.start, right.start);
  const end = Math.max(left.end, right.end);
  const precision = left.precision === 'day' && right.precision === 'day' ? 'day' : left.precision === 'year' || right.precision === 'year' ? 'year' : 'month';
  return { start, end, precision, openEnded: false, isRange: true };
}

/** Splits a multi-valued cell ("age; national_origin", "a | b", JSON array). */
export function splitMulti(value, separator) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter((item) => item && !isMissing(item));
  if (typeof value !== 'string') return [];
  const text = value.trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return splitMulti(parsed);
    } catch {
      // not JSON; fall through
    }
  }
  const sep = separator || (text.includes(';') ? ';' : text.includes('|') ? '|' : null);
  const parts = sep ? text.split(sep) : [text];
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const item = part.trim();
    if (!item || isMissing(item)) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Canonical form for categorical comparison: trimmed, single-spaced. */
export function normaliseCategory(value) {
  return String(value).trim().replace(/\s+/g, ' ');
}

/** "national_origin" -> "National origin" */
export function humaniseKey(key) {
  const text = String(key).replace(/^response\./, '').replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const US_STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'.split(' '));

/**
 * Extracts coarse, non-identifying location attributes from an address.
 * @returns {{state:string|null, city:string|null, postalPrefix:string|null}}
 */
export function parseAddress(value) {
  if (typeof value !== 'string' || !value.trim()) return { state: null, city: null, postalPrefix: null };
  const text = value.trim();
  const us = /,\s*([^,]+?),\s*([A-Z]{2})\s+(\d{5})(?:-\d{4})?\s*(?:,?\s*(?:USA|US|United States))?$/.exec(text);
  if (us && US_STATES.has(us[2])) {
    return { state: us[2], city: normaliseCategory(us[1]), postalPrefix: us[3].slice(0, 3) };
  }
  const stateOnly = /,\s*([A-Z]{2})\b(?:\s+\d{5})?/.exec(text);
  if (stateOnly && US_STATES.has(stateOnly[1])) return { state: stateOnly[1], city: null, postalPrefix: null };
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  return { state: null, city: parts.length >= 3 ? parts[parts.length - 2] : null, postalPrefix: null };
}
