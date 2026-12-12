/**
 * Data Studio aggregation queries: grouping, filtering and aggregation with
 * one set of semantics and two interchangeable backends —
 *   JsQueryBackend      pure JavaScript, always available
 *   DuckDB (duckdb.js)  DuckDB-Wasm SQL, for larger datasets; native DuckDB later
 * Parity between them is tested in scripts/analysis/studio.test.mjs.
 *
 * AggregateSpec:
 *   {
 *     filter?,                                  population filter (data/filter.js)
 *     groupBy: [field | {field, interval?, binWidth?}],
 *     measures: [{agg: 'count'|'share'|'distinct'|'sum'|'mean'|'median'|'min'|'max', field?, as?}],
 *     includeMissing?: true, sort?: [{by, dir}], limit?
 *   }
 * Multi-valued group fields count a participant once per value they hold.
 * Temporal group fields are bucketed by interval (day|week|month|quarter|year).
 */
import { ValidationError } from '../core/errors.js';
import { compileFilter, truncateDay } from '../data/filter.js';
import { parseDateSpan } from '../data/values.js';
import { bucketLabel, bucketStart, clampInterval } from '../temporal/temporal.js';

export const AGGREGATES = ['count', 'share', 'distinct', 'sum', 'mean', 'median', 'min', 'max'];
const NUMERIC_AGGS = new Set(['sum', 'mean', 'median', 'min', 'max']);
export const MISSING_LABEL = 'Missing';

/** Validates and normalises an aggregate spec against a dataset. */
export function normaliseAggregate(dataset, spec) {
  const fieldOf = (key) => {
    const field = dataset.fields.find((f) => f.key === key);
    if (!field) throw new ValidationError(`Unknown field “${key}”.`, { field: key });
    return field;
  };
  const groupBy = (spec.groupBy || []).map((entry) => {
    const g = typeof entry === 'string' ? { field: entry } : { ...entry };
    const field = fieldOf(g.field);
    if (field.type === 'text' || field.type === 'interval') throw new ValidationError(`“${field.label}” cannot be grouped on directly.`);
    // Values recorded only to the month or year are never grouped more finely.
    if (field.type === 'temporal') g.interval = clampInterval(g.interval || 'month', field.datePrecision);
    if (g.binWidth !== undefined && !(g.binWidth > 0)) throw new ValidationError('binWidth must be positive.');
    return { ...g, type: field.type, label: field.label };
  });
  const measures = (spec.measures && spec.measures.length ? spec.measures : [{ agg: 'count' }]).map((m, i) => {
    if (!AGGREGATES.includes(m.agg)) throw new ValidationError(`Unknown aggregate “${m.agg}”.`);
    if (NUMERIC_AGGS.has(m.agg) || m.agg === 'distinct') {
      if (!m.field) throw new ValidationError(`“${m.agg}” needs a field.`);
      const field = fieldOf(m.field);
      if (NUMERIC_AGGS.has(m.agg) && field.type !== 'numeric' && field.type !== 'temporal') {
        throw new ValidationError(`“${m.agg}” needs a numeric field; “${field.label}” is ${field.type}.`);
      }
    }
    return { ...m, as: m.as || (m.field ? `${m.agg}_${m.field}` : `${m.agg}${i ? `_${i}` : ''}`) };
  });
  const names = [...groupBy.map((g) => g.field), ...measures.map((m) => m.as)];
  for (const s of spec.sort || []) {
    if (!names.includes(s.by)) throw new ValidationError(`Cannot sort by “${s.by}”.`);
  }
  return {
    filter: spec.filter || null,
    groupBy,
    measures,
    includeMissing: spec.includeMissing !== false,
    sort: spec.sort || groupBy.map((g) => ({ by: g.field, dir: 'asc' })),
    limit: spec.limit ?? null,
  };
}

function groupKeys(g, value) {
  if (value === null || value === undefined) return [null];
  if (g.type === 'multi') return value.length ? value : [null];
  if (g.type === 'temporal') return [bucketStart(value, g.interval)];
  if (g.type === 'numeric' && g.binWidth) return [Math.floor(value / g.binWidth) * g.binWidth];
  return [value];
}

const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) / 2;
  const lo = Math.floor(pos);
  return s[lo] + (s[Math.ceil(pos)] - s[lo]) * (pos - lo);
};

/** Pure-JavaScript backend. */
export class JsQueryBackend {
  constructor() {
    this.name = 'js';
    this.version = '1.0.0';
  }

  async load(dataset) {
    this.dataset = dataset;
  }

  aggregate(dataset, rawSpec, baseRows) {
    const spec = normaliseAggregate(dataset, rawSpec);
    const predicate = compileFilter(dataset, spec.filter);
    const rows = (baseRows || Array.from({ length: dataset.rowCount }, (_, i) => i)).filter(predicate);
    const groups = new Map();
    const combos = (r) => {
      let out = [[]];
      for (const g of spec.groupBy) {
        const keys = groupKeys(g, dataset.columns[g.field][r]);
        const next = [];
        for (const prefix of out) for (const k of keys) next.push([...prefix, k]);
        out = next;
      }
      return out;
    };
    for (const r of rows) {
      for (const key of combos(r)) {
        if (!spec.includeMissing && key.some((k) => k === null)) continue;
        const id = JSON.stringify(key);
        if (!groups.has(id)) groups.set(id, { key, rows: [] });
        groups.get(id).rows.push(r);
      }
    }
    const total = rows.length;
    const out = [];
    for (const { key, rows: members } of groups.values()) {
      const row = [...key];
      for (const m of spec.measures) {
        if (m.agg === 'count') row.push(members.length);
        else if (m.agg === 'share') row.push(total ? members.length / total : 0);
        else if (m.agg === 'distinct') {
          const set = new Set();
          for (const r of members) {
            const v = dataset.columns[m.field][r];
            if (v === null || v === undefined) continue;
            if (Array.isArray(v)) v.forEach((x) => set.add(x));
            else set.add(v);
          }
          row.push(set.size);
        } else {
          const values = members.map((r) => dataset.columns[m.field][r]).filter((v) => typeof v === 'number');
          if (!values.length) row.push(null);
          else if (m.agg === 'sum') row.push(values.reduce((s, v) => s + v, 0));
          else if (m.agg === 'mean') row.push(values.reduce((s, v) => s + v, 0) / values.length);
          else if (m.agg === 'median') row.push(median(values));
          else if (m.agg === 'min') row.push(Math.min(...values));
          else row.push(Math.max(...values));
        }
      }
      out.push(row);
    }
    return finishAggregate(spec, out, total);
  }
}

/** Sorting, limiting and labelling shared by every backend. */
export function finishAggregate(spec, rows, total) {
  const columns = [...spec.groupBy.map((g) => g.field), ...spec.measures.map((m) => m.as)];
  const index = new Map(columns.map((c, i) => [c, i]));
  const cmp = (a, b) => {
    if (a === b) return 0;
    if (a === null || a === undefined) return 1;
    if (b === null || b === undefined) return -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    if (typeof a === 'boolean' && typeof b === 'boolean') return a ? 1 : -1;
    return String(a) < String(b) ? -1 : 1;
  };
  rows.sort((x, y) => {
    for (const s of spec.sort) {
      const i = index.get(s.by);
      const c = cmp(x[i], y[i]);
      if (c !== 0) return s.dir === 'desc' ? -c : c;
    }
    for (let i = 0; i < spec.groupBy.length; i += 1) {
      const c = cmp(x[i], y[i]);
      if (c !== 0) return c;
    }
    return 0;
  });
  const limited = spec.limit ? rows.slice(0, spec.limit) : rows;
  const labels = limited.map((row) => spec.groupBy.map((g, i) => groupLabel(g, row[i])));
  return {
    columns,
    columnLabels: [...spec.groupBy.map((g) => g.label), ...spec.measures.map((m) => m.label || m.as)],
    rows: limited,
    labels,
    total,
    truncated: Boolean(spec.limit && rows.length > spec.limit),
    groupCount: rows.length,
  };
}

export function groupLabel(g, value) {
  if (value === null || value === undefined) return MISSING_LABEL;
  if (g.type === 'temporal') return bucketLabel(value, g.interval);
  if (g.type === 'binary') return value ? 'Yes' : 'No';
  if (g.type === 'numeric' && g.binWidth) return `${value}–${value + g.binWidth}`;
  return String(value);
}

// ---------------------------------------------------------------------------
// SQL compilation (DuckDB dialect).
// ---------------------------------------------------------------------------
const sqlString = (value) => `'${String(value).replace(/'/g, "''")}'`;

/** Column names in the SQL table for each dataset field. */
export function sqlColumns(dataset) {
  const map = new Map();
  dataset.fields.forEach((field, i) => {
    if (field.type === 'interval') {
      map.set(field.key, { start: `f${i}_s`, end: `f${i}_e`, field });
    } else {
      map.set(field.key, { name: `f${i}`, field });
    }
  });
  return map;
}

export function sqlType(field) {
  switch (field.type) {
    case 'numeric': return 'DOUBLE';
    case 'temporal': return 'INTEGER';
    case 'binary': return 'BOOLEAN';
    case 'multi': return 'VARCHAR[]';
    default: return 'VARCHAR';
  }
}

export function sqlLiteral(field, value) {
  if (value === null || value === undefined) return 'NULL';
  switch (field.type) {
    case 'numeric':
    case 'temporal':
      return Number.isFinite(value) ? String(value) : 'NULL';
    case 'binary':
      return value ? 'TRUE' : 'FALSE';
    case 'multi':
      return `[${value.map(sqlString).join(', ')}]::VARCHAR[]`;
    default:
      return sqlString(value);
  }
}

function toDay(value, end = false) {
  if (typeof value === 'number') return value;
  const span = parseDateSpan(String(value));
  if (!span) throw new ValidationError(`“${value}” is not a date.`);
  return end ? span.end : span.start;
}

/** Compiles a population filter to a SQL boolean expression (same semantics as data/filter.js). */
export function filterToSql(dataset, filter, columns = sqlColumns(dataset)) {
  if (!filter) return 'TRUE';
  if (Array.isArray(filter.all)) return filter.all.length ? `(${filter.all.map((f) => filterToSql(dataset, f, columns)).join(' AND ')})` : 'TRUE';
  if (Array.isArray(filter.any)) return filter.any.length ? `(${filter.any.map((f) => filterToSql(dataset, f, columns)).join(' OR ')})` : 'FALSE';
  if (filter.not) return `(NOT ${filterToSql(dataset, filter.not, columns)})`;
  const col = columns.get(filter.field);
  if (!col) throw new ValidationError(`Filter refers to unknown field “${filter.field}”.`);
  const { field } = col;
  const isTemporal = field.type === 'temporal' || field.type === 'interval';
  // Dates recorded only to the month or year are compared at that precision.
  const coarse = isTemporal && field.datePrecision && field.datePrecision !== 'day' ? field.datePrecision : null;
  const raw = field.type === 'interval' ? col.start : col.name;
  const name = coarse ? `CAST(date_diff('day', DATE '1970-01-01', date_trunc('${coarse}', DATE '1970-01-01' + ${raw})) AS INTEGER)` : raw;
  const day = (v, end = false) => String(coarse ? truncateDay(toDay(v), coarse) : toDay(v, end));
  const lit = (v) => {
    if (isTemporal) return day(v);
    if (field.type === 'numeric') return String(Number(v));
    if (field.type === 'binary') return v === true || v === 'true' || v === 'Yes' || v === 'yes' ? 'TRUE' : 'FALSE';
    return sqlString(v);
  };
  const eq = (v) => {
    if (field.type === 'multi') return `list_contains(${name}, ${sqlString(v)})`;
    if (['categorical', 'ordinal', 'text', 'identifier'].includes(field.type)) return `(lower(${name}) = lower(${sqlString(v)}))`;
    return `(${name} = ${lit(v)})`;
  };
  switch (filter.op) {
    case 'missing': return `(${raw} IS NULL)`;
    case 'present': return `(${raw} IS NOT NULL)`;
    case 'eq': return `(${raw} IS NOT NULL AND ${eq(filter.value)})`;
    case 'neq': return `(${raw} IS NOT NULL AND NOT ${eq(filter.value)})`;
    case 'in': return `(${raw} IS NOT NULL AND (${filter.value.map(eq).join(' OR ') || 'FALSE'}))`;
    case 'nin': return `(${raw} IS NOT NULL AND NOT (${filter.value.map(eq).join(' OR ') || 'FALSE'}))`;
    case 'gt': return `(${name} > ${isTemporal ? day(filter.value, true) : lit(filter.value)})`;
    case 'gte': return `(${name} >= ${lit(filter.value)})`;
    case 'lt': return `(${name} < ${lit(filter.value)})`;
    case 'lte': return `(${name} <= ${isTemporal ? day(filter.value, true) : lit(filter.value)})`;
    case 'between': return `(${name} >= ${lit(filter.value[0])} AND ${name} <= ${isTemporal ? day(filter.value[1], true) : lit(filter.value[1])})`;
    case 'contains':
      if (field.type === 'multi') return `(${name} IS NOT NULL AND list_contains(list_transform(${name}, x -> lower(x)), lower(${sqlString(filter.value)})))`;
      return `(${name} IS NOT NULL AND contains(lower(CAST(${name} AS VARCHAR)), lower(${sqlString(filter.value)})))`;
    case 'overlaps': {
      const lo = toDay(filter.value[0]);
      const hi = toDay(filter.value[1], true);
      if (field.type === 'interval') return `(${col.start} IS NOT NULL AND ${col.start} <= ${hi} AND ${col.end} >= ${lo})`;
      if (coarse) return `(${name} IS NOT NULL AND ${name} >= ${truncateDay(lo, coarse)} AND ${name} <= ${truncateDay(hi, coarse)})`;
      return `(${name} IS NOT NULL AND ${name} <= ${hi} AND ${name} >= ${lo})`;
    }
    default:
      throw new ValidationError(`Unknown filter operator “${filter.op}”.`);
  }
}

const TRUNC = { day: 'day', week: 'week', month: 'month', quarter: 'quarter', year: 'year' };

/** WHERE clause for a normalised spec plus an extra row restriction. */
export function whereSql(dataset, spec, baseFilterSql = 'TRUE') {
  return `(${filterToSql(dataset, spec.filter)}) AND (${baseFilterSql})`;
}

/** Compiles a normalised aggregate spec to SQL over table `cases`. */
export function aggregateToSql(dataset, spec, { table = 'cases', baseFilterSql = 'TRUE' } = {}) {
  const columns = sqlColumns(dataset);
  const where = `(${filterToSql(dataset, spec.filter, columns)}) AND (${baseFilterSql})`;
  const groupExprs = spec.groupBy.map((g, i) => {
    const col = columns.get(g.field).name;
    if (g.type === 'multi') return { inner: `UNNEST(CASE WHEN ${col} IS NULL OR len(${col}) = 0 THEN [NULL]::VARCHAR[] ELSE ${col} END) AS g${i}`, outer: `g${i}` };
    if (g.type === 'temporal') return { inner: `CASE WHEN ${col} IS NULL THEN NULL ELSE CAST(date_diff('day', DATE '1970-01-01', date_trunc('${TRUNC[g.interval]}', DATE '1970-01-01' + ${col})) AS INTEGER) END AS g${i}`, outer: `g${i}` };
    if (g.type === 'numeric' && g.binWidth) return { inner: `floor(${col} / ${g.binWidth}) * ${g.binWidth} AS g${i}`, outer: `g${i}` };
    return { inner: `${col} AS g${i}`, outer: `g${i}` };
  });
  const measureExprs = spec.measures.map((m, i) => {
    const col = m.field ? columns.get(m.field).name : null;
    const field = m.field ? columns.get(m.field).field : null;
    switch (m.agg) {
      case 'count': return `COUNT(*) AS m${i}`;
      case 'share': return `COUNT(*) * 1.0 / NULLIF((SELECT COUNT(*) FROM ${table} WHERE ${where}), 0) AS m${i}`;
      case 'distinct': return field.type === 'multi'
        ? `COALESCE(len(list_distinct(flatten(list(${col})))), 0) AS m${i}`
        : `COUNT(DISTINCT ${col}) AS m${i}`;
      case 'sum': return `SUM(${col}) AS m${i}`;
      case 'mean': return `AVG(${col}) AS m${i}`;
      case 'median': return `quantile_cont(${col}, 0.5) AS m${i}`;
      case 'min': return `MIN(${col}) AS m${i}`;
      case 'max': return `MAX(${col}) AS m${i}`;
      default: throw new ValidationError(`Unknown aggregate “${m.agg}”.`);
    }
  });
  const select = [...groupExprs.map((g) => g.outer), ...measureExprs].join(', ');
  const innerSelect = ['*', ...groupExprs.map((g) => g.inner)].join(', ');
  const missingFilter = spec.includeMissing ? '' : ` WHERE ${groupExprs.map((g) => `${g.outer} IS NOT NULL`).join(' AND ') || 'TRUE'}`;
  const inner = `SELECT ${innerSelect} FROM ${table} WHERE ${where}`;
  const groupClause = groupExprs.length ? ` GROUP BY ${groupExprs.map((g) => g.outer).join(', ')}` : '';
  return `SELECT ${select} FROM (${inner}) AS q${missingFilter}${groupClause}`;
}
