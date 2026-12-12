/**
 * Itemisation: turns each participant into a set of discrete characteristics
 * ("items") so pattern mining, subgroup discovery and coverage analysis can
 * work across every field type.
 *
 *   categorical / ordinal   field = value        (top values per field)
 *   binary                  field = Yes / No     (only Yes for derived keyword flags)
 *   multi                   field includes value
 *   numeric                 field in [lo, hi)    (quantile bins; small integer domains by value)
 *   temporal                field in year / quarter / month
 *
 * Items carry plain-language labels and the rows they cover (bit sets).
 */
import { BitSet } from '../core/bitset.js';
import { epochDayToDate, toEpochDay } from './values.js';

const fmtNumber = (value) => {
  if (!Number.isFinite(value)) return String(value);
  const abs = Math.abs(value);
  if (abs >= 1000) return Math.round(value).toLocaleString('en-US');
  if (Number.isInteger(value)) return String(value);
  return abs >= 10 ? value.toFixed(1).replace(/\.0$/, '') : value.toFixed(2).replace(/0$/, '').replace(/\.0$/, '');
};

/** Quantile bin edges with duplicate edges removed. */
export function quantileEdges(sortedValues, bins) {
  const n = sortedValues.length;
  const edges = [sortedValues[0]];
  for (let b = 1; b < bins; b += 1) {
    const edge = sortedValues[Math.min(n - 1, Math.floor((b * n) / bins))];
    if (edge > edges[edges.length - 1]) edges.push(edge);
  }
  const max = sortedValues[n - 1];
  if (max > edges[edges.length - 1] || edges.length === 1) edges.push(max);
  return edges;
}

function numericItems(field, column, options) {
  const values = column.filter((value) => value !== null && value !== undefined);
  if (values.length === 0) return [];
  const sorted = Float64Array.from(values).sort();
  const distinct = new Set(values);
  const unit = field.unit === 'days' ? ' days' : '';
  if (distinct.size <= 5 && [...distinct].every(Number.isInteger)) {
    return [...distinct].sort((a, b) => a - b).map((value) => ({
      kind: 'eq', value, label: `${field.label} = ${fmtNumber(value)}${unit}`, test: (v) => v === value,
    }));
  }
  const bins = options.numericBins || (values.length >= 60 ? 4 : 3);
  const edges = quantileEdges(sorted, bins);
  const items = [];
  for (let b = 0; b < edges.length - 1; b += 1) {
    const lo = edges[b];
    const hi = edges[b + 1];
    const last = b === edges.length - 2;
    items.push({
      kind: 'range',
      lo,
      hi,
      inclusiveHi: last,
      value: `${lo}..${hi}`,
      label: last
        ? `${field.label} ${fmtNumber(lo)}–${fmtNumber(hi)}${unit}`
        : `${field.label} ${fmtNumber(lo)} to under ${fmtNumber(hi)}${unit}`,
      test: last ? (v) => v >= lo && v <= hi : (v) => v >= lo && v < hi,
    });
  }
  return items;
}

function temporalItems(field, column) {
  const values = column.filter((value) => value !== null && value !== undefined);
  if (values.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const minDate = epochDayToDate(min);
  const maxDate = epochDayToDate(max);
  const years = maxDate.getUTCFullYear() - minDate.getUTCFullYear();
  const items = [];
  // A field recorded only by year is never split into months or quarters.
  if (years >= 2 || field.datePrecision === 'year') {
    for (let y = minDate.getUTCFullYear(); y <= maxDate.getUTCFullYear(); y += 1) {
      const lo = toEpochDay(y, 0, 1);
      const hi = toEpochDay(y + 1, 0, 1);
      items.push({ kind: 'range', lo, hi, value: String(y), label: `${field.label} in ${y}`, test: (v) => v >= lo && v < hi });
    }
    return items;
  }
  const months = (maxDate.getUTCFullYear() - minDate.getUTCFullYear()) * 12 + maxDate.getUTCMonth() - minDate.getUTCMonth();
  const step = months >= 6 ? 3 : 1;
  let y = minDate.getUTCFullYear();
  let m = step === 3 ? Math.floor(minDate.getUTCMonth() / 3) * 3 : minDate.getUTCMonth();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  while (toEpochDay(y, m, 1) <= max) {
    const lo = toEpochDay(y, m, 1);
    const hi = toEpochDay(y, m + step, 1);
    const value = step === 3 ? `${y}-Q${m / 3 + 1}` : `${y}-${String(m + 1).padStart(2, '0')}`;
    const label = step === 3 ? `${field.label} in Q${m / 3 + 1} ${y}` : `${field.label} in ${monthNames[m]} ${y}`;
    items.push({ kind: 'range', lo, hi, value, label, test: (v) => v >= lo && v < hi });
    m += step;
    if (m >= 12) {
      m -= 12;
      y += 1;
    }
  }
  return items;
}

function categoryItems(field, maxItems) {
  const categories = field.categories || [];
  const ranked = field.type === 'ordinal' ? categories : categories.slice(0, maxItems);
  return ranked.map(({ value }) => {
    if (field.type === 'multi') {
      return { kind: 'has', value, label: `${field.label} includes ${value}`, test: (v) => v.includes(value) };
    }
    if (field.type === 'binary') {
      return { kind: 'eq', value, label: field.positiveOnly ? field.label : `${field.label}: ${value ? 'Yes' : 'No'}`, test: (v) => v === value };
    }
    return { kind: 'eq', value, label: `${field.label}: ${value}`, test: (v) => v === value };
  }).filter((item) => !(field.positiveOnly && item.value === false));
}

/**
 * @param {object} dataset
 * @param {object[]} fields - fields to itemise
 * @param {object} [options]
 * @param {number[]} [options.rows] - restrict to these row indices (transactions are indexed 0..rows.length-1)
 * @param {number} [options.maxItemsPerField=12]
 * @param {number} [options.minCount=1] - drop items covering fewer rows
 * @param {boolean} [options.includeMissing=false] - add "field missing" items
 * @param {number} [options.numericBins]
 */
export function itemize(dataset, fields, options = {}) {
  const rows = options.rows || Array.from({ length: dataset.rowCount }, (_, i) => i);
  const n = rows.length;
  const maxItems = options.maxItemsPerField ?? 12;
  const minCount = options.minCount ?? 1;
  const items = [];
  const fieldItems = new Map();

  for (const field of fields) {
    const column = dataset.columns[field.key];
    const subColumn = rows.map((i) => column[i]);
    let specs;
    switch (field.type) {
      case 'numeric':
        specs = numericItems(field, subColumn, options);
        break;
      case 'temporal':
        specs = temporalItems(field, subColumn);
        break;
      case 'categorical':
      case 'ordinal':
      case 'binary':
      case 'multi':
        specs = categoryItems(field, maxItems);
        break;
      default:
        specs = [];
    }
    if (options.includeMissing && field.missing > 0) {
      specs.push({ kind: 'missing', value: null, label: `${field.label} not recorded`, test: null });
    }
    const indices = [];
    for (const spec of specs) {
      const bits = new BitSet(n);
      let count = 0;
      for (let r = 0; r < n; r += 1) {
        const value = subColumn[r];
        const hit = spec.kind === 'missing' ? value === null || value === undefined : value !== null && value !== undefined && spec.test(value);
        if (hit) {
          bits.add(r);
          count += 1;
        }
      }
      if (count < minCount || count === 0) continue;
      const item = {
        index: items.length,
        id: itemId(field.key, spec),
        field: field.key,
        fieldLabel: field.label,
        fieldType: field.type,
        family: field.family || field.key,
        exclusiveFamily: Boolean(field.familyExclusive),
        kind: spec.kind,
        value: spec.value,
        label: spec.label,
        count,
        support: n ? count / n : 0,
        rows: bits,
      };
      if (spec.kind === 'range') {
        item.lo = spec.lo;
        item.hi = spec.hi;
        if (spec.inclusiveHi) item.inclusiveHi = true;
      }
      indices.push(item.index);
      items.push(item);
    }
    fieldItems.set(field.key, indices);
  }

  // Horizontal representation: sorted item indices per row.
  const perRow = Array.from({ length: n }, () => []);
  for (const item of items) {
    for (const r of item.rows.toArray()) perRow[r].push(item.index);
  }
  const transactions = perRow.map((list) => Int32Array.from(list));
  return { items, transactions, fieldItems, rowCount: n, rows };
}

/**
 * Whether two items may not appear in the same pattern: values of one
 * single-valued field, or fields derived from one source that restate each
 * other (e.g. city and state from one address).
 */
export function itemsConflict(a, b) {
  if (a.field === b.field) return a.fieldType !== 'multi';
  return a.family === b.family && (a.exclusiveFamily || b.exclusiveFamily);
}

/** Stable identifier for an item, independent of item ordering. */
export function itemId(fieldKey, spec) {
  switch (spec.kind) {
    case 'has':
      return `${fieldKey}∋${spec.value}`;
    case 'range':
      return `${fieldKey}∈[${spec.lo},${spec.hi}${spec.inclusiveHi ? ']' : ')'}`;
    case 'missing':
      return `${fieldKey}=∅`;
    default:
      return `${fieldKey}=${spec.value}`;
  }
}

/** Plain-object item description (without row sets) for results. */
export function describeItem(item) {
  const out = { id: item.id, field: item.field, fieldLabel: item.fieldLabel, kind: item.kind, value: item.value, label: item.label };
  if (item.kind === 'range') {
    out.lo = item.lo;
    out.hi = item.hi;
    if (item.inclusiveHi) out.inclusiveHi = true;
  }
  return out;
}

/** Converts an item to a population filter condition. */
export function itemToFilter(item, field) {
  switch (item.kind) {
    case 'has':
      return { field: item.field, op: 'contains', value: item.value };
    case 'range':
      return item.inclusiveHi
        ? { all: [{ field: item.field, op: 'gte', value: item.lo }, { field: item.field, op: 'lte', value: item.hi }] }
        : { all: [{ field: item.field, op: 'gte', value: item.lo }, { field: item.field, op: 'lt', value: item.hi }] };
    case 'missing':
      return { field: item.field, op: 'missing' };
    default:
      return { field: item.field, op: 'eq', value: field?.type === 'binary' ? Boolean(item.value) : item.value };
  }
}

/** Rows covered by every item in a set. */
export function coverRows(itemization, itemIndices) {
  if (!itemIndices.length) return BitSet.full(itemization.rowCount);
  let bits = itemization.items[itemIndices[0]].rows;
  for (let k = 1; k < itemIndices.length; k += 1) bits = bits.and(itemization.items[itemIndices[k]].rows);
  return bits;
}

/** Whether a canonical value satisfies an item (for rows outside an itemisation). */
export function itemMatches(item, value) {
  if (item.kind === 'missing') return value === null || value === undefined;
  if (value === null || value === undefined) return false;
  switch (item.kind) {
    case 'has':
      return Array.isArray(value) && value.includes(item.value);
    case 'range':
      return item.inclusiveHi ? value >= item.lo && value <= item.hi : value >= item.lo && value < item.hi;
    default:
      return value === item.value;
  }
}

/** Row indices (from `rows`) matching every item. */
export function rowsMatching(dataset, items, rows) {
  return rows.filter((r) => items.every((item) => itemMatches(item, dataset.columns[item.field][r])));
}
