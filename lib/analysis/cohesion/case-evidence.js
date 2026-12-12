/**
 * Descriptive case evidence for the Rule 23 workspace. Every measure is
 * scoped to the request population and stays independent of model factors.
 * Treatment of the facts under Rule 23 is left to the user.
 */
import { formatValue } from '../data/dataset.js';
import { frequencies, summarize } from '../stats/descriptive.js';

const DIMENSIONS = [
  { key: 'policies', label: 'Reported policies or practices', fields: ['selected_policies_or_practices', 'additional_policy_or_practice'] },
  { key: 'harm', label: 'Reported harm and its timing', fields: ['relationship_to_harm', 'date_or_timeframe_of_harm.start', 'date_or_timeframe_of_harm.end', 'what_the_harm_was', 'claimed_damages'] },
  { key: 'relief', label: 'Relief sought', fields: ['relief_sought'] },
  { key: 'records', label: 'Supporting records', fields: ['what_happened', 'evidence_count', 'evidence_types'] },
];

export function describeCaseEvidence(dataset, rows) {
  const byKey = new Map(dataset.fields.map((field) => [field.key, field]));
  const dimensions = DIMENSIONS.map(({ key, label, fields }) => ({
    key, label,
    fields: fields.flatMap((fieldKey) => {
      const field = byKey.get(fieldKey);
      if (!field) return [];
      const values = rows.map((i) => dataset.columns[fieldKey][i]);
      const present = values.filter((v) => v !== null && v !== undefined);
      const nominal = ['binary', 'ordinal', 'categorical', 'multi'].includes(field.type)
        && !['what_happened', 'what_the_harm_was', 'additional_policy_or_practice'].includes(fieldKey);
      const timeRange = field.type === 'temporal' && present.length
        ? present.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)], [Infinity, -Infinity]) : null;
      return [{
        key: fieldKey, label: field.label, type: field.type, n: present.length, missing: values.length - present.length,
        ...(nominal ? { levels: frequencies(values).entries.slice(0, 8) } : {}),
        ...(timeRange ? { dates: timeRange.map((day) => formatValue(field, day)) } : {}),
        ...(field.type === 'numeric' && present.length ? { stats: summarize(present) } : {}),
        ...(fieldKey === 'evidence_count' ? { withRecords: present.filter((n) => n > 0).length } : {}),
      }];
    }),
  }));
  return { count: rows.length, dimensions };
}
