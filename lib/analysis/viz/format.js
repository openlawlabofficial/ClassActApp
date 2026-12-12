/**
 * Value formats for chart axes, tooltips and tables.
 *
 * Dates are epoch days inside the engine, which is convenient for
 * arithmetic but meaningless to read. Specs record how the values on an
 * axis should read (`encoding.xFormat`, `yFormat`, `valueFormat`), and every
 * renderer — the ECharts adapter and the table view — formats through
 * `formatWith`, so internal encodings never reach the interface.
 *
 *   { kind: 'date', precision: 'day' | 'month' | 'year' }
 *   { kind: 'currency', currency?, symbol? }
 *   { kind: 'percent' }
 *   { kind: 'number', unit? }
 */
import { formatEpochDay } from '../data/values.js';
import { formatMeasure } from '../data/dataset.js';

/** The format a field's values should be shown in, or null for plain numbers. */
export function valueFormatOf(field) {
  if (!field) return null;
  if (field.type === 'temporal' || field.type === 'interval') return { kind: 'date', precision: field.datePrecision || 'day' };
  if (field.format === 'currency') return { kind: 'currency', currency: field.currency || null, symbol: field.symbol || null };
  if (field.format === 'percent') return { kind: 'percent' };
  if (field.unit) return { kind: 'number', unit: field.unit };
  return null;
}

/** The format of a calculated measure: dates stay dates for min/max/median/mean; sums keep amounts. */
export function measureFormatOf(field, agg) {
  if (!field || ['count', 'share', 'distinct'].includes(agg)) return null;
  const format = valueFormatOf(field);
  if (format?.kind === 'date' && agg === 'sum') return null;
  return format;
}

export const isDateFormat = (format) => format?.kind === 'date';

/** Text for one value in a format (numbers unchanged when there is no format). */
export function formatWith(format, value, { unit = false } = {}) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
  switch (format?.kind) {
    case 'date':
      return formatEpochDay(Math.round(value), format.precision);
    case 'currency':
      return formatMeasure({ format: 'currency', currency: format.currency, symbol: format.symbol }, roundTo(value, 2));
    case 'percent':
      return `${trim(value)}%`;
    case 'number':
      return unit && format.unit ? `${trim(value)} ${format.unit}` : trim(value);
    default:
      return trim(value);
  }
}

const roundTo = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
function trim(value) {
  const rounded = roundTo(value, Math.abs(value) >= 100 ? 1 : 3);
  return Math.abs(rounded) >= 1000 ? formatMeasure(null, Math.round(rounded)) : String(rounded);
}
