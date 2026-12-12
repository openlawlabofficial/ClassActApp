import * as realizerModule from 'jsrealb';

// Vite's dev prebundle exposes the UMD exports directly.
const jsRealB = realizerModule.default ?? realizerModule;

const { C, CP, N, NO, NP, Q, S, V, VP } = jsRealB;
jsRealB.loadEn();
jsRealB.addToLexicon({
  characteristic: { N: { cnt: 'yes', tab: 'n1' } },
  outlier: { N: { cnt: 'yes', tab: 'n1' } },
});

// Use schema labels as literal text. Only the app's own vocabulary is inflected.
const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const shares = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const realize = (phrase) => phrase.realize().trim();
export const quoted = (text) => `“${text}”`;

const counted = (n, noun) => {
  const words = noun.split(' ');
  const head = words.pop();
  return NP(NO(n), ...words.map(word => Q(word)), N(head));
};

export const countLabel = (n, noun) => realize(counted(n, noun));
export const valueLabel = (value) => value === true || value === 'true' ? 'Yes'
  : value === false || value === 'false' ? 'No' : String(value);

export function joined(labels, conjunction = 'and') {
  if (labels.length <= 1) return labels[0] ?? '';
  return realize(CP(C(conjunction), ...labels.map(label => Q(label))));
}

const predicate = (verb, complement, tense = 'p') => VP(V(verb).t(tense), Q(complement));

function renderSentence(subject, verb, complement, { tense, prefix, title = false } = {}) {
  // Append punctuation explicitly so a parenthetical or quoted value remains intact.
  const sentence = S(...(prefix ? [Q(prefix).a(',')] : []), subject, predicate(verb, complement, tense));
  const text = realize(sentence.cap(false));
  return title ? text : `${text}.`;
}

export function statement(subject, verb, complement, options) {
  return renderSentence(Q(subject), verb, complement, options);
}

export function countStatement(n, noun, verb, complement, options) {
  return renderSentence(counted(n, noun), verb, complement, options);
}

export function missingEntries(n, noun, entry = 'entry') {
  return n > 0 ? ` ${countStatement(n, noun, 'have', `no ${entry}`)}` : '';
}

function conditionPredicate(item) {
  const field = item.fieldLabel && quoted(item.fieldLabel);
  if (item.kind === 'missing' && field) return ['have', `no entry for ${field}`];
  if ((item.kind === 'eq' || item.kind === 'has') && field && item.label !== item.fieldLabel) {
    return ['list', `${quoted(typeof item.value === 'boolean' ? valueLabel(item.value) : item.value)} for ${field}`];
  }
  return ['match', quoted(item.label)];
}

export function combination(items) {
  return joined(items.map(item => conditionPredicate(item)[1]));
}

export function matchingRecords(n, items, share) {
  const amount = share === undefined ? '' : ` (${shares.format(share)})`;
  const scope = items.length === 1 ? 'this condition' : 'all of these conditions';
  const sentence = countStatement(n, 'record', 'meet', `${scope}${amount}`);
  const clauses = items.map(item => {
    const [verb, complement] = conditionPredicate(item);
    return realize(predicate(verb, complement).n(n === 1 ? 's' : 'p'));
  });
  return `${sentence} ${n === 1 ? 'The record' : 'These records'} ${joined(clauses)}.`;
}

/**
 * The broad subject of a characteristic: conduct (policies, practices, who
 * was responsible), harm, relief, time, location, records (evidence) or
 * people (everything else, such as occupation or national origin).
 */
export function fieldTheme(field) {
  if (field.derivation?.startsWith('address.')) return 'location';
  if (field.type === 'temporal' || field.derivation?.startsWith('interval.')) return 'time';
  const text = `${field.key} ${field.label}`;
  if (/evidence/i.test(text)) return 'records';
  if (/relief|remed|sought/i.test(text)) return 'relief';
  if (/polic|practice|conduct|who_did|responsib|why_it|violation|manager|supervisor/i.test(text)) return 'conduct';
  if (/harm|injur|damag|loss|wage|unpaid|owed|overtime|hours|amount/i.test(text)) return 'harm';
  if (/\bcity|state|location|site|facility|county|region|postal|zip|branch|store|warehouse/i.test(text)) return 'location';
  return 'people';
}

/**
 * Completes “85% of participants …” for one value of a characteristic, e.g.
 * “are located in Reno”, “report “Automatic meal deductions””, “seek “Back
 * pay””. Temporal values are years.
 */
export function factPhrase(field, value) {
  const shown = valueLabel(value);
  const fieldName = quoted(field.label);
  const base = quoted(field.label.replace(/: (start|end|ongoing)$/, ''));
  const key = field.key.split('.').at(-1);
  let verb = 'list';
  let complement = `${quoted(shown)} for ${fieldName}`;
  if (field.derivation === 'address.postal_prefix') {
    verb = 'be';
    complement = `located in postal area ${shown}`;
  } else if (field.derivation?.startsWith('address.') || /^(?:city|state|county|region|location)$/.test(key)) {
    verb = 'be';
    complement = `located in ${shown}`;
  } else if (field.derivation === 'interval.start' || field.derivation === 'interval.end') {
    verb = 'have';
    complement = `${base} ${field.derivation === 'interval.start' ? 'starting' : 'ending'} in ${shown}`;
  } else if (field.derivation === 'interval.ongoing') {
    verb = 'have';
    complement = `${base} recorded as ${shown === 'Yes' ? 'ongoing' : 'ended'}`;
  } else if (field.derivation === 'text.keyword') {
    verb = 'mention';
    complement = `${quoted(field.term)} in ${quoted(field.label.replace(/ mentions “.*”$/, ''))}`;
  } else if (field.type === 'temporal') {
    verb = 'have';
    complement = `a date in ${shown} for ${fieldName}`;
  } else if (field.type !== 'binary' && /^(?:selected_policies_or_practices|additional_policy_or_practice)$/.test(key)) {
    verb = 'report';
    complement = quoted(shown);
  } else if (field.type !== 'binary' && key === 'relief_sought') {
    verb = 'seek';
    complement = quoted(shown);
  }
  return realize(predicate(verb, complement).n('p'));
}

export function distributionCaption(field, result) {
  const name = field?.label || 'this field';
  const missing = missingEntries(result.missing, 'record');
  if (result.stats?.n) return statement(`The median for ${name}`, 'be', `${numbers.format(result.stats.median)}${field?.unit ? ' ' + field.unit : ''} across ${countLabel(result.stats.n, 'recorded value')}`) + missing;
  if (result.frequencies?.length) {
    const entries = result.frequencies;
    const best = entries.reduce((a, b) => a.count >= b.count ? a : b);
    const ties = entries.filter(e => e.count === best.count);
    return ties.length > 1
      ? countStatement(ties.length, 'value', 'tie', `for the most frequent entry for ${name}, with ${countLabel(best.count, 'record')} each`) + missing
      : statement(quoted(valueLabel(best.value)), 'be', `the most frequent entry for ${name}, appearing in ${countLabel(best.count, 'record')}`) + missing;
  }
  return result.missing > 0 ? `No value is recorded for ${name} in ${countLabel(result.missing, 'record')}.` : '';
}

export function outcomeComparison(label, level, high, low) {
  const group = (entry) => `${shares.format(entry.rate)} of records matching ${entry.configuration}${Number.isFinite(entry.n) ? ` (${countLabel(entry.n, 'record')} in that group)` : ''}`;
  return statement(quoted(valueLabel(level)), 'be', `recorded in ${group(high)}, compared with ${group(low)}`,
    { prefix: `For ${label}`, tense: 'ps' });
}

const filterComparisons = {
  eq: 'equal to', neq: 'different from', gt: 'greater than', gte: 'at least', lt: 'less than', lte: 'at most',
};

export function describeFilter(filter, fields) {
  const parts = filter.all ?? filter.any;
  if (parts) {
    if (!parts.length) return filter.all ? 'All records' : 'No records';
    const description = joined(parts.map(item => describeFilter(item, fields)), filter.all ? 'and' : 'or');
    return parts.length === 1 ? description : `(${description})`;
  }
  if (filter.not) return `not (${describeFilter(filter.not, fields)})`;

  const field = fields.find(item => item.key === filter.field);
  const name = quoted(field?.label ?? filter.field);
  const show = (value) => field?.type === 'binary'
    ? quoted(value === true || value === 'true' || value === 'Yes' || value === 'yes' ? 'Yes' : 'No')
    : quoted(value);
  const { op, value } = filter;
  const options = { title: true };
  if (op === 'missing' || op === 'present') return statement(name, 'be', op === 'missing' ? 'missing' : 'recorded', options);
  if (op === 'contains') return statement(name, 'contain', show(value), options);
  if (op === 'eq' && field?.type === 'multi') return statement(name, 'include', show(value), options);
  if (op === 'neq' && field?.type === 'multi') return `${name} is recorded without ${show(value)}`;
  if (op === 'in' || op === 'nin') {
    const values = joined(value.map(show), 'or');
    if (field?.type === 'multi') return op === 'in'
      ? statement(name, 'include', `at least one of (${values})`, options) : `${name} is recorded without any of (${values})`;
    return statement(name, 'be', op === 'in' ? `one of (${values})` : `recorded and is none of (${values})`, options);
  }
  if (op === 'between') return statement(name, 'be', `between ${show(value[0])} and ${show(value[1])}, inclusive`, options);
  if (op === 'overlaps') return statement(name, 'overlap', `the period from ${show(value[0])} to ${show(value[1])}`, options);
  return statement(name, 'be', `${filterComparisons[op] ?? op} ${show(value)}`, options);
}

export function analysisCaption(result, field, dataset, analysis) {
  if (!result) return '';
  const name = key => dataset?.fields?.find(f => f.key === key)?.label;
  switch (result.type) {
    case 'distribution':
      if (result.counts?.length) {
        const first = result.counts[0][0], last = result.counts.at(-1)[0];
        const dates = field?.type === 'interval' ? 'start dates' : 'dates';
        return first === last ? `All recorded ${dates} fall in ${first}.` : `Recorded ${dates} span ${first} to ${last}.`;
      }
      return distributionCaption(field, result);
    case 'summary': {
      const missing = result.fields?.filter(f => f.missing > 0);
      if (missing?.length) return countStatement(missing.length, 'field', 'have', 'missing entries', { tense: 'ps', prefix: `Of the ${countLabel(result.fields.length, 'field')} reviewed` });
      break;
    }
    case 'aggregate': {
      const table = result.table;
      if (analysis?.groupBy?.length === 1 && analysis.measures?.[0]?.agg === 'count' && table?.rows?.length) {
        const largest = table.rows.reduce((best, row) => row[1] > best[1] ? row : best);
        const tied = table.rows.filter(row => row[1] === largest[1]);
        const label = table.labels[table.rows.indexOf(largest)]?.[0];
        if (tied.length > 1) return countStatement(tied.length, 'group', 'share', `the highest displayed count, with ${countLabel(largest[1], 'record')} each`);
        return statement(quoted(label), 'have', `the most records (${numbers.format(largest[1])})`, { prefix: 'Among the groups shown' });
      }
      break;
    }
    case 'compare':
      if (result.groups?.length) {
        const names = joined(result.groups.slice(0, 3).map(group => quoted(group.name)));
        const groups = result.groups.length > 3 ? `${countLabel(result.groups.length, 'group')}, including ${names}` : names;
        return statement('This comparison', 'cover', groups);
      }
      break;
    case 'crosstab': {
      const normalisation = {
        row: 'within each row', column: 'within each column', all: 'across the whole table',
      }[result.normalize];
      const row = name(analysis?.rows), column = name(analysis?.columns);
      if (row && column) {
        const measure = normalisation ? `the share ${normalisation}` : 'the record count';
        return statement('Each cell', 'show', `${measure} for a combination of ${quoted(row)} and ${quoted(column)}`);
      }
      break;
    }
    case 'timeseries':
      if (result.x?.length && result.trend) {
        const direction = { increasing: 'an upward trend', decreasing: 'a downward trend', 'no trend': 'no clear trend' }[result.trend.trend];
        if (direction) return `From ${result.x[0]} to ${result.x.at(-1)}, the values show ${direction} across ${countLabel(result.x.length, result.interval)}.`;
      }
      break;
    case 'scatter':
      if (Number.isFinite(result.spearman?.r)) {
        const [x, y] = [name(analysis?.x), name(analysis?.y)];
        if (x && y) return `Across ${countLabel(result.n, 'paired record')}, the rank correlation between ${x} and ${y} is ${numbers.format(result.spearman.r)}.`;
      }
      break;
    case 'interactions':
      if (result.interactions?.length) return `The comparison of ${joined(result.interactions[0].labels.map(quoted))} covers ${countLabel(result.interactions[0].n, 'record')}. The chart ranks factor pairs by the additional information they provide together about ${name(result.target) || 'the selected outcome'}.`;
      break;
    case 'projection':
      if (result.points) return statement('The map', 'place', `${countLabel(result.points.length, 'record')} based on their similarities in the selected fields`);
      break;
    case 'clusters':
      if (result.profiles && result.assignments) return `The analysis found ${countLabel(result.profiles.filter(p => p.label >= 0).length, 'group')} among ${countLabel(result.assignments.length, 'record')} compared. Records in each group have similar values on the selected characteristics.`;
      break;
    case 'patterns': {
      const pattern = result.itemsets?.find(p => p.items.length > 1);
      if (pattern) return matchingRecords(pattern.count, pattern.items, pattern.support);
      break;
    }
    case 'correlation': {
      const pair = result.pairs?.filter(p => Number.isFinite(p.r)).reduce((best, p) => !best || Math.abs(p.r) > Math.abs(best.r) ? p : best, null);
      if (pair && name(pair.a) && name(pair.b)) return `For ${name(pair.a)} and ${name(pair.b)}, the measured correlation is ${numbers.format(pair.r)} across ${countLabel(pair.n, 'paired record')}. ${pair.r === 0 ? 'This comparison shows no measured correlation.' : pair.r > 0 ? 'Higher values of one tend to accompany higher values of the other.' : 'Higher values of one tend to accompany lower values of the other.'}`;
      break;
    }
    case 'outliers':
      if (result.consensus && result.participants) return countStatement(result.consensus.length, 'record', 'be',
        'flagged for individual review by at least two checks', {
          tense: 'ps', prefix: `Of the ${countLabel(result.participants.length, 'record')} compared`,
        });
      break;
    case 'subgroups': {
      const group = result.subgroups?.[0];
      if (group) return matchingRecords(group.count, group.items, group.share);
      break;
    }
  }
  const count = result.population?.count;
  if (!Number.isFinite(count)) return '';
  const total = result.population.total ?? count;
  const scope = count === total ? countLabel(count, 'record') : `${numbers.format(count)} of ${countLabel(total, 'record')}`;
  return statement('This analysis', 'include', scope);
}
