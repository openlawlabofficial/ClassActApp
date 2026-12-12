/**
 * Population filters: a small JSON expression language shared by every
 * environment and backend (it also compiles to SQL in studio/sql.js).
 *
 *   { all: [cond, ...] } | { any: [cond, ...] } | { not: cond }
 *   { field, op, value }
 *
 * ops: eq neq in nin gt gte lt lte between contains missing present
 *      overlaps (interval/temporal overlaps [from, to])
 * Dates are ISO strings in filters and epoch days in the dataset.
 *
 * Dates recorded less precisely than a day (a field whose `datePrecision`
 * is 'month' or 'year') are compared at that precision: both the recorded
 * value and the filter date are taken to the start of their month or year,
 * so "on or after 15 February 2024" includes a value recorded as
 * "February 2024" instead of guessing which day it was.
 */
import { ValidationError } from '../core/errors.js';
import { epochDayToDate, parseDateSpan, toEpochDay } from './values.js';

/** Start of the month or year containing `day` (unchanged for day precision). */
export function truncateDay(day, precision) {
  if (day === null || day === undefined || !precision || precision === 'day') return day;
  const d = epochDayToDate(day);
  return precision === 'year' ? toEpochDay(d.getUTCFullYear(), 0, 1) : toEpochDay(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export const FILTER_OPS = ['eq', 'neq', 'in', 'nin', 'gt', 'gte', 'lt', 'lte', 'between', 'contains', 'missing', 'present', 'overlaps'];

function toDay(value) {
  if (typeof value === 'number') return value;
  const span = parseDateSpan(String(value));
  if (!span) throw new ValidationError(`“${value}” is not a date.`);
  return span.start;
}

function toDayEnd(value) {
  if (typeof value === 'number') return value;
  const span = parseDateSpan(String(value));
  if (!span) throw new ValidationError(`“${value}” is not a date.`);
  return span.end;
}

/**
 * Compiles a filter into a row predicate.
 * @returns {(rowIndex: number) => boolean}
 */
export function compileFilter(dataset, filter) {
  if (!filter) return () => true;
  if (Array.isArray(filter.all)) {
    const parts = filter.all.map((f) => compileFilter(dataset, f));
    return (i) => parts.every((p) => p(i));
  }
  if (Array.isArray(filter.any)) {
    const parts = filter.any.map((f) => compileFilter(dataset, f));
    return (i) => parts.some((p) => p(i));
  }
  if (filter.not) {
    const inner = compileFilter(dataset, filter.not);
    return (i) => !inner(i);
  }
  const field = dataset.fields.find((item) => item.key === filter.field);
  if (!field) throw new ValidationError(`Filter refers to unknown field “${filter.field}”.`, { field: filter.field });
  if (!FILTER_OPS.includes(filter.op)) throw new ValidationError(`Unknown filter operator “${filter.op}”.`);
  const column = dataset.columns[field.key];
  const { op } = filter;
  if (op === 'missing') return (i) => column[i] === null || column[i] === undefined;
  if (op === 'present') return (i) => column[i] !== null && column[i] !== undefined;

  const isTemporal = field.type === 'temporal' || field.type === 'interval';
  const coarse = isTemporal && field.datePrecision && field.datePrecision !== 'day' ? field.datePrecision : null;
  const conv = (value) => {
    if (isTemporal) return coarse ? truncateDay(toDay(value), coarse) : toDay(value);
    if (field.type === 'numeric') return Number(value);
    if (field.type === 'binary') return value === true || value === 'true' || value === 'Yes' || value === 'yes';
    return String(value);
  };
  const scalar = (i) => {
    const value = column[i];
    if (field.type === 'interval') return value ? truncateDay(value[0], coarse) : null;
    return coarse ? truncateDay(value, coarse) : value;
  };
  const eqValue = (value, target) => {
    if (value === null || value === undefined) return false;
    if (coarse && field.type === 'temporal') return truncateDay(value, coarse) === target;
    if (field.type === 'multi') return value.includes(target);
    if (typeof value === 'string' && typeof target === 'string') return value.toLowerCase() === target.toLowerCase();
    return value === target;
  };

  switch (op) {
    case 'eq': {
      const target = conv(filter.value);
      return (i) => eqValue(column[i], target);
    }
    case 'neq': {
      const target = conv(filter.value);
      return (i) => column[i] !== null && !eqValue(column[i], target);
    }
    case 'in':
    case 'nin': {
      if (!Array.isArray(filter.value)) throw new ValidationError(`“${op}” needs a list of values.`);
      const targets = filter.value.map(conv);
      const match = (i) => targets.some((t) => eqValue(column[i], t));
      return op === 'in' ? match : (i) => column[i] !== null && !match(i);
    }
    case 'gt': case 'gte': case 'lt': case 'lte': {
      const target = isTemporal && !coarse && (op === 'gt' || op === 'lte') ? toDayEnd(filter.value) : conv(filter.value);
      const cmp = { gt: (a) => a > target, gte: (a) => a >= target, lt: (a) => a < target, lte: (a) => a <= target }[op];
      return (i) => {
        const value = scalar(i);
        return value !== null && value !== undefined && cmp(value);
      };
    }
    case 'between': {
      if (!Array.isArray(filter.value) || filter.value.length !== 2) throw new ValidationError('“between” needs [from, to].');
      const lo = conv(filter.value[0]);
      const hi = isTemporal && !coarse ? toDayEnd(filter.value[1]) : conv(filter.value[1]);
      return (i) => {
        const value = scalar(i);
        return value !== null && value !== undefined && value >= lo && value <= hi;
      };
    }
    case 'contains': {
      const needle = String(filter.value).toLowerCase();
      return (i) => {
        const value = column[i];
        if (value === null || value === undefined) return false;
        if (Array.isArray(value)) return value.some((item) => String(item).toLowerCase() === needle);
        return String(value).toLowerCase().includes(needle);
      };
    }
    case 'overlaps': {
      if (!Array.isArray(filter.value) || filter.value.length !== 2) throw new ValidationError('“overlaps” needs [from, to].');
      const lo = toDay(filter.value[0]);
      const hi = toDayEnd(filter.value[1]);
      if (coarse && field.type === 'temporal') {
        const [from, to] = [truncateDay(lo, coarse), truncateDay(hi, coarse)];
        return (i) => {
          const value = truncateDay(column[i], coarse);
          return value !== null && value !== undefined && value >= from && value <= to;
        };
      }
      return (i) => {
        const value = column[i];
        if (value === null || value === undefined) return false;
        const [s, e] = Array.isArray(value) ? value : [value, value];
        return s <= hi && e >= lo;
      };
    }
    default:
      throw new ValidationError(`Unsupported operator “${op}”.`);
  }
}

/** Row indices that satisfy the filter. */
export function filterRows(dataset, filter) {
  const predicate = compileFilter(dataset, filter);
  const out = [];
  for (let i = 0; i < dataset.rowCount; i += 1) if (predicate(i)) out.push(i);
  return out;
}

/** Row indices for a population spec: { filter, rowIds, exclude }. */
export function resolvePopulation(dataset, population) {
  if (!population) return Array.from({ length: dataset.rowCount }, (_, i) => i);
  let rows = filterRows(dataset, population.filter);
  if (Array.isArray(population.rowIds)) {
    const wanted = new Set(population.rowIds.map(String));
    rows = rows.filter((i) => wanted.has(dataset.rowIds[i]));
  }
  if (Array.isArray(population.excludeRowIds) && population.excludeRowIds.length) {
    const unwanted = new Set(population.excludeRowIds.map(String));
    rows = rows.filter((i) => !unwanted.has(dataset.rowIds[i]));
  }
  return rows;
}
