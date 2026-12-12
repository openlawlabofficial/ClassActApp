/**
 * Locale-aware date formatting through Intl, so month names, weekday
 * order and relative phrasing follow the user's browser settings.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parses a calendar date ("2026-11-17") as local midnight, never UTC. */
export function parseDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Accepts a Date, an ISO timestamp or a calendar date string. */
export function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (!value) return null;
  const dateOnly = parseDateOnly(value);
  if (dateOnly) return dateOnly;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from, to) {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS);
}

const formatters = new Map();
function formatter(options) {
  const key = JSON.stringify(options);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(undefined, options));
  return formatters.get(key);
}

/** "17 Nov 2026" (order follows the locale). Returns '' for empty input. */
export function formatDate(value, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const date = toDate(value);
  return date ? formatter(options).format(date) : '';
}

export function formatDateTime(value) {
  return formatDate(value, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatTime(date) {
  return formatter({ hour: 'numeric', minute: '2-digit' }).format(date);
}

export function formatMonthYear(year, month) {
  return formatter({ month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
}

export function formatWeekdayLong(date) {
  return formatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "today", "tomorrow", "in 12 days", "3 days ago". */
export function formatRelativeDay(value, now = new Date()) {
  const date = toDate(value);
  if (!date) return '';
  const days = daysBetween(now, date);
  if (Math.abs(days) >= 60) return relative.format(Math.round(days / 30), 'month');
  return relative.format(days, 'day');
}

// Regions whose calendars conventionally start on Sunday, used only when
// the browser cannot report the locale's week (Intl.Locale weekInfo).
const SUNDAY_FIRST_REGIONS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'KR', 'TW', 'HK', 'IL', 'PH', 'IN', 'ZA', 'SA', 'PE', 'CO', 'VE', 'GT']);

/** First day of the week for the user's locale, 0 = Sunday … 6 = Saturday. */
export function firstDayOfWeek() {
  try {
    const locale = new Intl.Locale(navigator.language || 'en-US');
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    if (info?.firstDay) return info.firstDay % 7;
    const region = locale.maximize().region;
    return SUNDAY_FIRST_REGIONS.has(region) ? 0 : 1;
  } catch {
    return 1;
  }
}

/** Weekday names in display order, starting from `firstDay`. */
export function weekdayNames(firstDay = firstDayOfWeek()) {
  const short = formatter({ weekday: 'short' });
  const long = formatter({ weekday: 'long' });
  // 4 Jan 1970 was a Sunday.
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(1970, 0, 4 + ((firstDay + index) % 7));
    return { short: short.format(date), long: long.format(date) };
  });
}

export function formatBytesShort(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: size < 10 ? 1 : 0 }).format(size)} ${units[unit]}`;
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${new Intl.NumberFormat().format(count)} ${count === 1 ? singular : plural}`;
}
