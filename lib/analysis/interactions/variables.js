/**
 * Analysis variables: fields converted to the two forms statistical tests
 * need — numeric vectors and discrete codes. Multi-valued fields expand into
 * one indicator per common value; numeric fields can be discretised.
 */
import { encode } from '../stats/information.js';
import { quantileEdges } from '../data/itemize.js';

const OTHER = 'Other';

/**
 * @param {object} dataset
 * @param {object[]} fields
 * @param {object} [options]
 * @param {number[]} [options.rows] - row indices (variables are indexed by position in rows)
 * @param {number} [options.maxLevels=8]
 * @param {number} [options.maxMultiItems=8]
 */
export function buildVariables(dataset, fields, options = {}) {
  const rows = options.rows || Array.from({ length: dataset.rowCount }, (_, i) => i);
  const maxLevels = options.maxLevels ?? 8;
  const maxMulti = options.maxMultiItems ?? 8;
  const vars = [];
  for (const field of fields) {
    const column = rows.map((r) => dataset.columns[field.key][r]);
    const base = { field: field.key, family: field.family || field.key, familyExclusive: Boolean(field.familyExclusive), source: field };
    if (field.type === 'numeric' || field.type === 'temporal') {
      const values = Float64Array.from(column, (v) => (typeof v === 'number' ? v : NaN));
      if (field.constant) continue;
      vars.push({ ...base, key: field.key, label: field.label, kind: 'numeric', temporal: field.type === 'temporal', values });
    } else if (field.type === 'multi') {
      const top = (field.categories || []).slice(0, maxMulti);
      for (const { value } of top) {
        const flags = column.map((v) => (v === null || v === undefined ? null : v.includes(value)));
        const { codes, levels } = encode(flags);
        if (levels.length < 2) continue;
        vars.push({ ...base, key: `${field.key}∋${value}`, label: `${field.label} includes ${value}`, kind: 'discrete', codes, levels, indicator: { value } });
      }
    } else if (['categorical', 'ordinal', 'binary'].includes(field.type)) {
      if (field.constant) continue;
      const keep = new Set((field.categories || []).slice(0, maxLevels).map((c) => c.value));
      const collapsed = (field.categories || []).length > maxLevels;
      const values = column.map((v) => (v === null || v === undefined ? null : keep.has(v) ? v : OTHER));
      const { codes, levels } = encode(values);
      if (levels.length < 2) continue;
      vars.push({ ...base, key: field.key, label: field.label, kind: 'discrete', codes, levels, collapsed, ordinal: field.type === 'ordinal' ? field.order : null, binary: field.type === 'binary' });
    }
  }
  return { vars, rows };
}

/** Discretises a numeric variable into quantile bins (codes, -1 = missing). */
export function discretise(variable, bins = 3) {
  const present = Array.from(variable.values).filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  if (!present.length) return null;
  const edges = quantileEdges(Float64Array.from(present), bins);
  if (edges.length < 3) return null;
  const codes = Int32Array.from(variable.values, (v) => {
    if (Number.isNaN(v)) return -1;
    for (let b = 0; b < edges.length - 2; b += 1) if (v < edges[b + 1]) return b;
    return edges.length - 2;
  });
  const levels = [];
  for (let b = 0; b < edges.length - 1; b += 1) levels.push(b === 0 ? 'low' : b === edges.length - 2 ? 'high' : 'middle');
  return { ...variable, kind: 'discrete', codes, levels, edges, binned: true };
}

/** Whether two variables restate each other (same source family). */
export function sameFamily(a, b) {
  if (a.field === b.field) return true;
  return a.family === b.family && (a.familyExclusive || b.familyExclusive || a.source.derivation?.startsWith('interval.') || b.source.derivation?.startsWith('interval.'));
}
