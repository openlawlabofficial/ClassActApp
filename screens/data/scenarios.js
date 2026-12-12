import { resolvePopulation, compileFilter } from '../../lib/analysis/data/filter.js';
import { countLabel, joined } from '../../lib/analysis/discovery/language.js';
import { conditionFilters, describeFilter } from './components.js';

export const wholeClass = () => ({ name: 'Whole class', kind: 'class', sources: [], criteria: [], exclusions: {} });
export const principalModel = () => ({ name: 'Standard model', kind: 'principal', directives: {}, options: {}, budget: 'quick' });

export function getPopulation(definition) {
  const filters = definition.criteria.map((rule) => rule.filter ?? conditionFilters([rule])[0]);
  // Pattern-derived criteria are stored separately from sampled memberships.
  // IDs from multiple selected groups are a union within the selected base.
  return {
    ...(definition.sources.length ? { rowIds: [...new Set(definition.sources.flatMap((source) => source.rowIds))] } : {}),
    ...(filters.length ? { filter: filters.length === 1 ? filters[0] : { all: filters } } : {}),
    excludeRowIds: Object.keys(definition.exclusions),
  };
}

export function describeDefinition(dataset, definition) {
  const population = getPopulation(definition);
  const rules = definition.criteria.map((rule) => {
    const filter = rule.filter ?? conditionFilters([rule])[0];
    return { match: compileFilter(dataset, filter), name: rule.label || describeFilter(filter, dataset.fields) };
  });
  const base = population.rowIds ? new Set(population.rowIds) : null;
  const included = resolvePopulation(dataset, population).map((i) => dataset.rowIds[i]);
  const excluded = [];
  dataset.rowIds.forEach((id, i) => {
    const reasons = [];
    if (base && !base.has(id)) reasons.push('Outside the selected group membership');
    for (const rule of rules) if (!rule.match(i)) reasons.push(rule.name);
    if (Object.hasOwn(definition.exclusions, id)) reasons.push(definition.exclusions[id] || 'Temporarily excluded by user');
    if (reasons.length) excluded.push({ id, reasons });
  });
  return { included, excluded };
}

export function scopeDescription(definition, fields) {
  return [
    ...(definition.sources.length ? [`Groups: ${joined(definition.sources.map((g) => g.name), 'or')}`] : []),
    ...definition.criteria.map((c) => {
      if (c.label) return c.label;
      if (!c.field) return 'Unfinished criterion';
      const filter = c.filter ?? { field: c.field, op: c.op, value: c.value };
      return describeFilter(c.exclude ? { not: filter } : filter, fields);
    }),
    ...(Object.keys(definition.exclusions).length ? [`${countLabel(Object.keys(definition.exclusions).length, 'temporary record exclusion')}`] : []),
  ];
}
