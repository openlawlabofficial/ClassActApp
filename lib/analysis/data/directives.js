/**
 * User directives: how a person steers an investigation by selecting,
 * excluding, requiring or prioritising characteristics.
 *
 *   include     only these fields take part (plus any required ones)
 *   exclude     these fields never take part
 *   require     findings must involve these fields (or exact values)
 *   prioritise  ranking boost per field ({key: weight} or [key])
 *   targets     outcome fields of interest (subgroup targets, rule consequents)
 *   roles       which field roles take part (default ['attribute', 'process'])
 */
import { ValidationError } from '../core/errors.js';

/**
 * @param {object} dataset
 * @param {object} [directives]
 * @param {{roles?: string[]}} [defaults]
 */
export function resolveDirectives(dataset, directives = {}, defaults = {}) {
  const byKey = new Map(dataset.fields.map((field) => [field.key, field]));
  const unknown = [];
  const known = (key) => {
    if (byKey.has(key)) return true;
    unknown.push(key);
    return false;
  };
  const roles = new Set(directives.roles || defaults.roles || ['attribute', 'process']);
  const include = new Set((directives.include || []).filter(known));
  const exclude = new Set((directives.exclude || []).filter(known));

  const required = [];
  for (const entry of directives.require || []) {
    const req = typeof entry === 'string' ? { field: entry } : entry;
    if (!req || !known(req.field)) continue;
    required.push({ field: req.field, value: req.value ?? null });
  }

  const priority = new Map();
  if (Array.isArray(directives.prioritise)) {
    for (const key of directives.prioritise) if (known(key)) priority.set(key, 2);
  } else if (directives.prioritise && typeof directives.prioritise === 'object') {
    for (const [key, weight] of Object.entries(directives.prioritise)) {
      if (known(key)) priority.set(key, Math.max(0, Number(weight) || 0));
    }
  }

  const targets = (directives.targets || []).filter(known);
  if (unknown.length && directives.strict) {
    throw new ValidationError(`Unknown field(s): ${unknown.join(', ')}`, { fields: unknown });
  }

  const excluded = [];
  const fields = [];
  const requiredKeys = new Set(required.map((r) => r.field));
  for (const field of dataset.fields) {
    const explicitlyWanted = include.has(field.key) || requiredKeys.has(field.key) || targets.includes(field.key) || priority.has(field.key);
    if (exclude.has(field.key)) {
      excluded.push({ key: field.key, reason: 'Excluded by the user' });
      continue;
    }
    if (include.size && !explicitlyWanted) {
      excluded.push({ key: field.key, reason: 'Not among the selected fields' });
      continue;
    }
    if (!field.eligible && !explicitlyWanted) {
      excluded.push({ key: field.key, reason: field.eligibilityReason || 'Not eligible' });
      continue;
    }
    if (field.type === 'text' || field.type === 'interval' || field.type === 'empty' || (field.role === 'identifier' && field.type === 'identifier')) {
      excluded.push({ key: field.key, reason: field.eligibilityReason || 'Not analysable directly' });
      continue;
    }
    if (!roles.has(field.role) && !explicitlyWanted) {
      excluded.push({ key: field.key, reason: `Role “${field.role}” is not part of this analysis` });
      continue;
    }
    fields.push(field);
  }
  const warnings = [];
  if (unknown.length) warnings.push(`Ignored unknown field(s): ${[...new Set(unknown)].join(', ')}.`);
  for (const field of fields) {
    if (field.role === 'pii') warnings.push(`“${field.label}” is personal information; it was included because it was selected explicitly.`);
  }
  return { fields, required, priority, targets, excluded, warnings, directives: normaliseDirectives(directives) };
}

/** Canonical directives for storage and fingerprints. */
export function normaliseDirectives(directives = {}) {
  const out = {};
  if (directives.include?.length) out.include = [...new Set(directives.include)].sort();
  if (directives.exclude?.length) out.exclude = [...new Set(directives.exclude)].sort();
  if (directives.require?.length) {
    out.require = directives.require.map((entry) => (typeof entry === 'string' ? { field: entry, value: null } : { field: entry.field, value: entry.value ?? null }));
  }
  if (Array.isArray(directives.prioritise) && directives.prioritise.length) out.prioritise = [...directives.prioritise].sort();
  else if (directives.prioritise && Object.keys(directives.prioritise).length) out.prioritise = { ...directives.prioritise };
  if (directives.targets?.length) out.targets = [...directives.targets];
  if (directives.roles?.length) out.roles = [...directives.roles].sort();
  return out;
}

/**
 * Whether a set of items (or field/value pairs) satisfies every requirement.
 * @param {{field:string, value?:unknown}[]} conditions
 * @param {{field:string, value:unknown}[]} required
 */
export function satisfiesRequirements(conditions, required) {
  return required.every((req) => conditions.some((cond) => cond.field === req.field
    && (req.value === null || req.value === undefined || String(cond.value) === String(req.value))));
}

/** Ranking boost for a finding that involves the given fields. */
export function priorityBoost(fieldKeys, priority) {
  let boost = 1;
  for (const key of fieldKeys) {
    const weight = priority.get(key);
    if (weight !== undefined) boost = Math.max(boost, weight);
  }
  return boost;
}
