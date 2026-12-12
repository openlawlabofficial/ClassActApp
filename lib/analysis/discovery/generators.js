/**
 * Candidate generators for automatic discovery. Each generator examines the
 * eligible characteristics with one family of methods and returns candidate
 * findings. Every candidate carries a `recheck(rowIndices)` that recomputes
 * its test on any set of participants, used for split-half replication and
 * for validating sample-based discoveries on the full data.
 */
import { combination, countLabel, countStatement, factPhrase, joined, matchingRecords, outcomeComparison, quoted, statement, valueLabel } from './language.js';
import { summariesGenerator } from './summaries.js';
import * as ss from 'simple-statistics';
import { BitSet } from '../core/bitset.js';
import { fpGrowth, maximalItemsets } from '../patterns/fpgrowth.js';
import { associationRules } from '../patterns/rules.js';
import { discoverSubgroups } from '../subgroups/search.js';
import { screenAssociations, screenInteractions, testPair } from '../interactions/associations.js';
import { buildVariables, discretise } from '../interactions/variables.js';
import { interactionInformation } from '../stats/information.js';
import { fisherExact, mannWhitney } from '../stats/tests.js';
import { summarize, histogram, frequencies, robustZ, wilsonInterval } from '../stats/descriptive.js';
import { logChoose } from '../stats/distributions.js';
import { timeSeries, mannKendall, pelt, unusualPeriods, eventWindows, intervalOverlap } from '../temporal/temporal.js';
import { hdbscan } from '../clustering/hdbscan.js';
import { profileClusters } from '../clustering/profile.js';
import { silhouette, clusterJaccard } from '../clustering/validation.js';
import { localOutlierFactor, patternOutlierFactor, rankNormalise } from '../outliers/outliers.js';
import { describeItem, itemMatches, itemToFilter } from '../data/itemize.js';
import { epochDayToIso, formatEpochDay } from '../data/values.js';
import { createFinding, CAUSATION_CAVEAT } from './finding.js';
import { valueFormatOf } from '../viz/format.js';
import {
  barSpec, boxOf, boxSpec, histogramSpec, lineSpec, patternBarsSpec, scatterSpec, stackedBarSpec, tableSpec,
} from '../viz/spec.js';

const pct = (v) => `${Math.round(v * 100)}%`;
const fmt = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : Number.isInteger(v) ? String(v) : v.toFixed(1));
const lowerFirst = (text) => /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
const fmtVar = (variable, v) => (variable.temporal ? formatEpochDay(Math.round(v), variable.source?.datePrecision) : fmt(v));
const levelText = (variable, level) => {
  if (variable.indicator) return level === true || level === 'true' ? 'yes' : 'no';
  if (level === true || level === 'true') return 'Yes';
  if (level === false || level === 'false') return 'No';
  return String(level);
};

/** Upper-tail binomial p-value P(X ≥ k), X ~ Bin(n, p). */
export function binomialUpper(k, n, p) {
  if (k <= 0) return 1;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let total = 0;
  for (let i = k; i <= n; i += 1) total += Math.exp(logChoose(n, i) + i * Math.log(p) + (n - i) * Math.log1p(-p));
  return Math.min(1, total);
}

/** Splits rows by a 2×2 split for item sets: counts of A, C, AC among rows. */
function countRows(dataset, rows, antecedent, consequent) {
  let a = 0;
  let c = 0;
  let ac = 0;
  for (const r of rows) {
    const hasA = antecedent.every((item) => itemMatches(item, dataset.columns[item.field][r]));
    const hasC = consequent.every((item) => itemMatches(item, dataset.columns[item.field][r]));
    if (hasA) a += 1;
    if (hasC) c += 1;
    if (hasA && hasC) ac += 1;
  }
  return { n: rows.length, a, c, ac };
}

function itemsFilter(items, fieldByKey) {
  const parts = items.map((item) => itemToFilter(item, fieldByKey.get(item.field)));
  return parts.length === 1 ? parts[0] : { all: parts };
}

// ---------------------------------------------------------------------------
// Distributions: dominant values, skewed or extreme numeric values, missingness.
// ---------------------------------------------------------------------------
export function distributionsGenerator(g) {
  const { dataset, rows, fields } = g;
  const out = [];
  for (const field of fields) {
    const column = rows.map((r) => dataset.columns[field.key][r]);
    const present = column.filter((v) => v !== null && v !== undefined);
    const completeness = rows.length ? present.length / rows.length : 0;
    if (completeness < 0.6 && rows.length >= 20) {
      out.push(createFinding({
        kind: 'distribution',
        subject: { field: field.key, aspect: 'missing' },
        title: `${field.label} is missing for ${pct(1 - completeness)} of participants`,
        summary: `Only ${present.length} of ${rows.length} records contain an entry for ${field.label}. Comparisons using this field may miss differences among participants with incomplete records.`,
        fields: [field.key],
        coverage: { count: rows.length - present.length, share: 1 - completeness },
        measures: { completeness },
        test: { n: rows.length, effect: 1 - completeness, effectKind: 'share' },
        visualization: barSpec({ title: `${field.label}: recorded vs missing`, categories: ['Recorded', 'Missing'], values: [present.length, rows.length - present.length] }),
        spec: { analysis: { type: 'distribution', field: field.key } },
        complexity: 1,
        usefulness: 0.4,
      }));
    }
    if (field.type === 'numeric' && present.length >= 10) {
      const s = summarize(present);
      const z = robustZ(present);
      const extremeIdx = [];
      z.forEach((v, i) => { if (Math.abs(v) > 3.5) extremeIdx.push(i); });
      const hist = histogram(present);
      if (extremeIdx.length && extremeIdx.length <= Math.max(3, present.length * 0.05)) {
        const extremeValues = extremeIdx.map((i) => present[i]).sort((a, b) => b - a);
        const presentRows = rows.filter((r) => dataset.columns[field.key][r] !== null && dataset.columns[field.key][r] !== undefined);
        out.push(createFinding({
          kind: 'distribution',
          subject: { field: field.key, aspect: 'extreme' },
          title: `${field.label} has ${countLabel(extremeIdx.length, "unusual value")}`,
          summary: `The middle half of recorded values lies between ${fmt(s.q1)} and ${fmt(s.q3)}. Values flagged for review include ${extremeValues.slice(0, 3).map(fmt).join(", ")}.`,
          fields: [field.key],
          coverage: { count: extremeIdx.length, share: extremeIdx.length / rows.length },
          measures: { ...s, extremeCount: extremeIdx.length },
          test: { n: present.length, effect: Math.max(...extremeIdx.map((i) => Math.abs(z[i]))) / 10, effectKind: 'relative' },
          rowIds: extremeIdx.map((i) => dataset.rowIds[presentRows[i]]),
          visualization: histogramSpec({ title: `Distribution of ${lowerFirst(field.label)}`, edges: hist.edges, counts: hist.counts, unit: field.unit, edgeFormat: field.format ? valueFormatOf(field) : undefined }),
          spec: { analysis: { type: 'distribution', field: field.key } },
          complexity: 1,
          usefulness: 0.6,
        }));
      } else if (Math.abs(s.skewness) > 1.5) {
        out.push(createFinding({
          kind: 'distribution',
          subject: { field: field.key, aspect: 'skew' },
          title: `${field.label} is concentrated at the ${s.skewness > 0 ? 'low' : 'high'} end with a long tail`,
          summary: `The median recorded value is ${fmt(s.median)}. The distribution extends farther toward ${s.skewness > 0 ? "higher" : "lower"} values, reaching ${fmt(s.skewness > 0 ? s.max : s.min)}.`,
          fields: [field.key],
          coverage: { count: present.length, share: present.length / rows.length },
          measures: s,
          test: { n: present.length, effect: Math.min(1, Math.abs(s.skewness) / 4), effectKind: 'relative' },
          visualization: histogramSpec({ title: `Distribution of ${lowerFirst(field.label)}`, edges: hist.edges, counts: hist.counts, unit: field.unit, edgeFormat: field.format ? valueFormatOf(field) : undefined }),
          spec: { analysis: { type: 'distribution', field: field.key } },
          complexity: 1,
          usefulness: 0.4,
        }));
      }
    }
    if (['categorical', 'multi', 'binary', 'ordinal'].includes(field.type) && present.length >= 10 && !field.positiveOnly) {
      const freq = frequencies(column);
      const top = freq.entries[0];
      if (!top) continue;
      const share = top.count / rows.length;
      if (share >= 0.7 && freq.entries.length >= 1) {
        const ci = wilsonInterval(top.count, rows.length);
        out.push(createFinding({
          kind: 'distribution',
          subject: { field: field.key, aspect: 'dominant', value: top.value },
          title: `${pct(share)} of participants ${factPhrase(field, top.value)}`,
          summary: `This value appears in ${top.count} of ${rows.length} participant records. The estimated share has a 95% confidence interval of ${pct(ci[0])} to ${pct(ci[1])}.`,
          fields: [field.key],
          coverage: { count: top.count, share },
          measures: { share, ci, values: freq.entries.slice(0, 8) },
          test: { n: rows.length, effect: share, effectKind: 'share' },
          visualization: barSpec({ title: field.label, categories: freq.entries.slice(0, 10).map((e) => e.value), values: freq.entries.slice(0, 10).map((e) => e.count), highlight: 0 }),
          spec: { analysis: { type: 'distribution', field: field.key } },
          complexity: 1,
          usefulness: 0.5,
        }));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pairwise associations: correlations, categorical associations, group differences.
// ---------------------------------------------------------------------------
function pairRecheck(g, keys) {
  return (rowIndices) => {
    const fields = [...new Set(keys.map((k) => k.split('∋')[0]))].map((k) => g.fieldByKey.get(k));
    const { vars } = buildVariables(g.dataset, fields, { rows: rowIndices });
    const a = vars.find((v) => v.key === keys[0]);
    const b = vars.find((v) => v.key === keys[1]);
    if (!a || !b) return null;
    const res = testPair(a, b);
    return res ? { p: res.p, effect: res.effect } : null;
  };
}

export function associationsGenerator(g) {
  const { vars } = g.prepared.variables();
  const offset = g.round * 7;
  const ordered = vars.length > 1 ? [...vars.slice(offset % vars.length), ...vars.slice(0, offset % vars.length)] : vars;
  const { associations, tested, truncated } = screenAssociations(ordered, { maxPairs: g.budget.maxPairTests, ctx: g.ctx });
  if (truncated) g.ctx.limit('truncated', `Pairwise screening stopped after ${tested} pairs; refresh to examine more.`, { stage: 'associations' });
  g.stats.tests += associations.length;
  const varByKey = new Map(vars.map((v) => [v.key, v]));
  const out = [];
  for (const assoc of associations) {
    const [ka, kb] = assoc.variables;
    const a = varByKey.get(ka);
    const b = varByKey.get(kb);
    if (!a || !b) continue;
    const common = {
      fields: assoc.fields,
      test: { p: assoc.p, effect: assoc.effect, effectKind: assoc.effectKind, n: assoc.n, valid: assoc.valid },
      recheck: pairRecheck(g, assoc.variables),
      caveats: [CAUSATION_CAVEAT],
      method: { algorithm: assoc.test },
      complexity: 2,
    };
    if (assoc.kind === 'correlation') {
      const points = [];
      for (let i = 0; i < a.values.length; i += 1) if (!Number.isNaN(a.values[i]) && !Number.isNaN(b.values[i])) points.push([a.values[i], b.values[i]]);
      const reg = points.length >= 3 ? ss.linearRegression(points) : null;
      const sample = points.length > 600 ? points.filter((_, i) => i % Math.ceil(points.length / 600) === 0) : points;
      out.push(createFinding({
        ...common,
        kind: 'correlation',
        subject: { variables: [...assoc.variables].sort() },
        title: statement(quoted(assoc.labels[0]), 'be', `associated with ${quoted(assoc.labels[1])}`, { title: true }),
        summary: `Among the ${assoc.n} records with both entries, ${a.temporal ? 'later dates' : 'higher values'} for ${a.label} tended to accompany ${b.temporal ? (assoc.effect > 0 ? 'later dates' : 'earlier dates') : (assoc.effect > 0 ? 'higher values' : 'lower values')} for ${b.label}.`,
        coverage: { count: assoc.n, share: assoc.n / g.n },
        measures: { rho: assoc.effect, pearson: assoc.pearson, ci: assoc.ci },
        visualization: scatterSpec({ title: `${assoc.labels[0]} and ${lowerFirst(assoc.labels[1])}`, points: sample, xLabel: assoc.labels[0], yLabel: assoc.labels[1], regression: reg && { slope: reg.m, intercept: reg.b }, xFormat: valueFormatOf(a.source), yFormat: valueFormatOf(b.source) }),
        spec: { analysis: { type: 'scatter', x: a.field, y: b.field } },
        usefulness: 0.6,
      }));
    } else if (assoc.kind === 'contingency') {
      const { table, rowLevels, colLevels } = assoc;
      const total = table.flat().reduce((s, v) => s + v, 0);
      const rowTotals = table.map((row) => row.reduce((s, v) => s + v, 0));
      const colTotals = colLevels.map((_, j) => table.reduce((s, row) => s + row[j], 0));
      let best = null;
      table.forEach((row, i) => row.forEach((v, j) => {
        const expected = (rowTotals[i] * colTotals[j]) / total;
        const resid = expected > 0 ? (v - expected) / Math.sqrt(expected) : 0;
        if (rowTotals[i] >= 5 && (!best || resid > best.resid)) best = { i, j, resid, share: v / rowTotals[i], overall: colTotals[j] / total };
      }));
      if (!best) continue;
      const level = (v, variable) => levelText(variable, v);
      out.push(createFinding({
        ...common,
        kind: 'association',
        subject: { variables: [...assoc.variables].sort() },
        title: `${assoc.labels[0]} is linked to ${lowerFirst(assoc.labels[1])}`,
        summary: `Among records listing “${level(rowLevels[best.i], a)}” for ${a.label}, ${pct(best.share)} list “${level(colLevels[best.j], b)}” for ${b.label}. Across records with both fields available, the share is ${pct(best.overall)}.`,
        coverage: { count: assoc.n, share: assoc.n / g.n },
        measures: { cramersV: assoc.effect, chi2: assoc.statistic, df: assoc.df, oddsRatio: assoc.oddsRatio, table, rowLevels, colLevels },
        visualization: stackedBarSpec({
          title: `${assoc.labels[1]} by ${lowerFirst(assoc.labels[0])}`,
          categories: rowLevels.map((l) => level(l, a)),
          series: colLevels.map((l, j) => ({ name: level(l, b), values: table.map((row, i) => (rowTotals[i] ? row[j] / rowTotals[i] : 0)) })),
        }),
        spec: { analysis: { type: 'crosstab', rows: a.field, columns: b.field, normalize: 'row' } },
        usefulness: 0.6,
      }));
    } else {
      const named = assoc.groups.filter((x) => x.level !== 'Other');
      const groups = [...(named.length >= 2 ? named : assoc.groups)].sort((x, y) => y.median - x.median);
      const numVar = varByKey.get(assoc.numeric);
      const discVar = varByKey.get(assoc.grouping);
      const boxes = discVar.levels.map((level, li) => {
        const vals = [];
        for (let i = 0; i < numVar.values.length; i += 1) if (discVar.codes[i] === li && !Number.isNaN(numVar.values[i])) vals.push(numVar.values[i]);
        return { name: levelText(discVar, level), box: vals.length ? boxOf(vals) : [0, 0, 0, 0, 0], n: vals.length };
      }).filter((b2) => b2.n >= 5);
      const levelName = (level) => `records listing “${levelText(discVar, level)}” for ${discVar.label}`;
      out.push(createFinding({
        ...common,
        kind: 'group-difference',
        subject: { variables: [...assoc.variables].sort() },
        title: `${numVar.label} differs by ${lowerFirst(discVar.label)}`,
        summary: `The median for ${numVar.label} was ${fmtVar(numVar, groups[0].median)} among ${levelName(groups[0].level)}, compared with ${fmtVar(numVar, groups.at(-1).median)} among ${levelName(groups.at(-1).level)}.`,
        coverage: { count: assoc.n, share: assoc.n / g.n },
        measures: { groups: assoc.groups, statistic: assoc.statistic },
        minGroup: Math.min(...assoc.groups.map((x) => x.n)),
        visualization: boxSpec({ title: `${numVar.label} by ${lowerFirst(discVar.label)}`, groups: boxes, valueLabel: numVar.label, valueFormat: valueFormatOf(numVar.source) }),
        spec: { analysis: { type: 'compare', field: numVar.field, groupBy: discVar.field } },
        usefulness: 0.7,
      }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Frequent patterns and association rules.
// ---------------------------------------------------------------------------
function minePatterns(g) {
  const it = g.prepared.itemization({ numericBins: g.variant.numericBins });
  const minCount = Math.max(3, Math.ceil(g.variant.minSupport * it.rowCount));
  const key = `${g.prepared.cacheKey}|fp|${minCount}|${g.budget.maxPatternLength}|${g.variant.numericBins}`;
  g.ctx.uses('patterns.fpgrowth');
  const mined = g.cache.get(key, () => {
    const res = fpGrowth(it.transactions, {
      minCount,
      maxLength: g.budget.maxPatternLength,
      maxItemsets: g.budget.maxItemsets,
      conflicts: (x, y) => g.prepared.conflicts(it.items[x], it.items[y]),
      ctx: g.ctx,
    });
    return { it, minCount, ...res };
  });
  // Reported on every use, including cache hits.
  if (mined.truncated) g.ctx.limit('truncated', `Pattern mining: ${mined.reason}`, { stage: 'patterns' });
  return mined;
}

export function rulesGenerator(g) {
  const { it, itemsets } = minePatterns(g);
  const targets = new Set(g.resolved.targets);
  g.ctx.uses('patterns.rules');
  const { rules } = associationRules(itemsets, it.rowCount, {
    minConfidence: 0.5,
    minLift: 1.2,
    maxConsequent: 1,
    consequentFilter: targets.size ? (index) => targets.has(it.items[index].field) : null,
    maxRules: 20000,
  });
  // Keep only rules whose antecedent is not improved on by a simpler one.
  rules.sort((x, y) => x.antecedent.length - y.antecedent.length || y.lift - x.lift);
  const kept = [];
  for (const rule of rules) {
    const redundant = kept.some((k) => k.consequent[0] === rule.consequent[0]
      && k.antecedent.every((a) => rule.antecedent.includes(a))
      && rule.confidence - k.confidence < 0.05);
    if (!redundant) kept.push(rule);
  }
  kept.sort((x, y) => y.leverage - x.leverage || y.lift - x.lift);
  const required = g.resolved.required;
  const out = [];
  for (const rule of kept.slice(0, 80)) {
    const ante = rule.antecedent.map((i) => it.items[i]);
    const cons = rule.consequent.map((i) => it.items[i]);
    const all = [...ante, ...cons];
    if (required.length && !required.every((req) => all.some((item) => item.field === req.field && (req.value === null || String(item.value) === String(req.value))))) continue;
    g.stats.tests += 1;
    const anteLabels = ante.map((i) => i.label);
    out.push(createFinding({
      kind: 'rule',
      subject: { antecedent: ante.map((i) => i.id).sort(), consequent: cons.map((i) => i.id) },
      title: statement(`Matching ${combination(cons)}`, 'be', 'more frequent in this group', { title: true }),
      summary: `${matchingRecords(rule.antecedentCount, ante)} Of those records, ${pct(rule.confidence)} also match ${combination(cons)}, compared with ${pct(rule.consequentSupport)} of all records analysed.`,
      fields: all.map((i) => i.field),
      coverage: { count: rule.count, share: rule.support },
      measures: {
        support: rule.support, confidence: rule.confidence, lift: rule.lift, leverage: rule.leverage,
        conviction: Number.isFinite(rule.conviction) ? rule.conviction : null, zhang: rule.zhang,
        antecedent: ante.map(describeItem), consequent: cons.map(describeItem),
      },
      test: { p: rule.p, effect: rule.lift, effectKind: 'lift', n: it.rowCount },
      minGroup: rule.antecedentCount,
      population: { filter: itemsFilter(ante, g.fieldByKey) },
      recheck: (rowIndices) => {
        const c = countRows(g.dataset, rowIndices, ante, cons);
        if (!c.a || !c.c) return null;
        const f = fisherExact(c.ac, c.a - c.ac, c.c - c.ac, c.n - c.a - c.c + c.ac);
        return { p: f.p, effect: (c.ac / c.a) / (c.c / c.n) };
      },
      visualization: barSpec({
        title: `${cons[0].label}`,
        categories: [`With ${joined(anteLabels)}`, 'All participants'],
        values: [rule.confidence, rule.consequentSupport],
        valueLabel: 'Share',
        highlight: 0,
      }),
      spec: { analysis: { type: 'patterns', minSupport: g.variant.minSupport, rule: { antecedent: ante.map((i) => i.id), consequent: cons.map((i) => i.id) } } },
      caveats: [CAUSATION_CAVEAT],
      method: { algorithm: 'fpgrowth+rules', minSupport: g.variant.minSupport },
      complexity: all.length,
      usefulness: 0.7,
    }));
  }
  return out;
}

export function patternsGenerator(g) {
  const { it, itemsets } = minePatterns(g);
  g.ctx.uses('patterns.fpmax');
  const singles = itemsets.filter((s) => s.items.length === 1).map((s) => s.items[0]);
  const maximal = maximalItemsets(itemsets, singles, { conflicts: (x, y) => g.prepared.conflicts(it.items[x], it.items[y]) })
    .filter((s) => s.items.length >= 2)
    .sort((x, y) => y.count * y.items.length - x.count * x.items.length || x.items.join().localeCompare(y.items.join()));
  const byKey = new Map(itemsets.map((s) => [s.items.join(','), s.count]));
  const required = g.resolved.required;
  const out = [];
  for (const set of maximal.slice(0, 40)) {
    const items = set.items.map((i) => it.items[i]);
    if (required.length && !required.every((req) => items.some((item) => item.field === req.field && (req.value === null || String(item.value) === String(req.value))))) continue;
    const expected = items.reduce((p, item) => p * item.support, 1);
    const support = set.count / it.rowCount;
    const p = binomialUpper(set.count, it.rowCount, expected);
    g.stats.tests += 1;
    // Narrowing view: how coverage shrinks as characteristics are added.
    const ordered = [...set.items].sort((x, y) => it.items[y].count - it.items[x].count);
    const steps = ordered.map((_, k) => {
      const prefix = ordered.slice(0, k + 1).sort((x, y) => x - y);
      const count = byKey.get(prefix.join(',')) ?? set.count;
      return { label: k === 0 ? it.items[ordered[0]].label : `+ ${it.items[ordered[k]].label}`, share: count / it.rowCount, count, items: prefix.map((i) => it.items[i].id) };
    });
    out.push(createFinding({
      kind: 'pattern',
      subject: { items: items.map((i) => i.id).sort() },
      title: `${pct(support)} of participants share a combination of ${items.length} characteristics`,
      summary: `${matchingRecords(set.count, items, support)} If the characteristics occurred independently, the expected share would be ${pct(expected)}.`,
      fields: items.map((i) => i.field),
      coverage: { count: set.count, share: support },
      measures: { support, expected, lift: expected > 0 ? support / expected : null, items: items.map(describeItem), ci: wilsonInterval(set.count, it.rowCount) },
      test: { p, effect: expected > 0 ? support / expected : 1, effectKind: 'lift', n: it.rowCount },
      population: { filter: itemsFilter(items, g.fieldByKey) },
      recheck: (rowIndices) => {
        let count = 0;
        const singleCounts = items.map(() => 0);
        for (const r of rowIndices) {
          let all = true;
          items.forEach((item, k) => {
            const hit = itemMatches(item, g.dataset.columns[item.field][r]);
            if (hit) singleCounts[k] += 1;
            else all = false;
          });
          if (all) count += 1;
        }
        const exp = singleCounts.reduce((acc, c) => acc * (c / rowIndices.length), 1);
        return { p: binomialUpper(count, rowIndices.length, exp), effect: exp > 0 ? count / rowIndices.length / exp : 1 };
      },
      visualization: patternBarsSpec({ title: 'Participants sharing the combination', patterns: steps }),
      spec: { analysis: { type: 'patterns', minSupport: g.variant.minSupport, pattern: items.map((i) => i.id) } },
      caveats: [],
      method: { algorithm: 'fpgrowth+fpmax', minSupport: g.variant.minSupport },
      complexity: items.length,
      usefulness: 0.8,
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Subgroup discovery against automatically chosen or user-chosen targets.
// ---------------------------------------------------------------------------
const OUTCOME_HINT = /damag|amount|loss|wage|pay|hours|harm|injur|relief|outcome|status|escalat|termin|demot|retali|consent|polic|practice|sought/i;

/** Ranks candidate outcome fields; less-explored fields first on refresh. */
export function candidateTargets(g, { discreteOnly = false } = {}) {
  const explicit = g.resolved.targets.map((k) => g.fieldByKey.get(k)).filter(Boolean);
  if (explicit.length) return explicit;
  const candidates = [];
  for (const field of g.fields) {
    if (field.role !== 'attribute' || field.source === 'derived' && field.derivation !== 'address.state') continue;
    let ok = false;
    if (field.type === 'binary') {
      const yes = field.categories?.find((c) => c.value === true)?.count ?? 0;
      const share = (field.categories || []).reduce((s, c) => s + c.count, 0) ? yes / (field.categories || []).reduce((s, c) => s + c.count, 0) : 0;
      ok = share >= 0.05 && share <= 0.95;
    } else if (field.type === 'categorical' || field.type === 'ordinal') {
      ok = field.distinct >= 2 && field.distinct <= 8;
    } else if (field.type === 'numeric' && !discreteOnly) {
      ok = field.distinct >= 5;
    }
    if (!ok) continue;
    const hint = OUTCOME_HINT.test(field.key) || OUTCOME_HINT.test(field.label) ? 1 : 0;
    const explored = g.explored.get(field.key) || 0;
    const priority = g.resolved.priority.get(field.key) || 1;
    candidates.push({ field, score: priority * (1 + hint) / (1 + explored) });
  }
  candidates.sort((a, b) => b.score - a.score || a.field.key.localeCompare(b.field.key));
  return candidates.map((c) => c.field);
}

function targetFor(g, field, it) {
  const n = it.rowCount;
  const column = g.rows.map((r) => g.dataset.columns[field.key][r]);
  if (field.type === 'numeric') {
    return { target: { type: 'numeric', values: Float64Array.from(column, (v) => (typeof v === 'number' ? v : NaN)) }, label: field.label, describe: null };
  }
  if (field.type === 'binary') {
    return { target: { type: 'binary', positives: BitSet.fromIndices(n, column.flatMap((v, i) => (v === true ? [i] : []))) }, label: field.label, value: true };
  }
  // Categorical: the least common sizeable level as a binary target (rotates by round).
  const levels = (field.categories || []).filter((c) => c.count / n >= 0.05 && c.count / n <= 0.7);
  if (!levels.length) return null;
  const level = levels[g.round % levels.length];
  return {
    target: { type: 'binary', positives: BitSet.fromIndices(n, column.flatMap((v, i) => (v === level.value ? [i] : []))) },
    label: `${field.label}: ${level.value}`,
    value: level.value,
  };
}

export function subgroupsGenerator(g) {
  const it = g.prepared.itemization({ numericBins: g.variant.numericBins });
  const targets = candidateTargets(g);
  const perRound = g.budget.mode === 'deep' ? 8 : 3;
  const start = g.resolved.targets.length ? 0 : (g.round * perRound) % Math.max(1, targets.length);
  const chosen = [...targets.slice(start), ...targets.slice(0, start)].slice(0, perRound);
  const out = [];
  g.ctx.uses('subgroups.beam');
  for (const field of chosen) {
    if (g.ctx.overBudget()) {
      g.ctx.limit('truncated', 'Subgroup discovery stopped when the time budget ran out.', { stage: 'subgroups' });
      break;
    }
    const spec = targetFor(g, field, it);
    if (!spec) continue;
    const candidateItems = it.items.filter((item) => item.family !== (field.family || field.key) && item.field !== field.key).map((item) => item.index);
    const res = discoverSubgroups(it, spec.target, {
      strategy: 'beam',
      depth: g.budget.subgroupDepth,
      beamWidth: g.budget.beamWidth,
      resultSize: 4,
      minCount: Math.max(5, Math.ceil(0.03 * it.rowCount)),
      direction: 'both',
      candidateItems,
      conflicts: g.prepared.conflicts,
      ctx: g.ctx,
    });
    const targetValues = spec.target.type === 'numeric' ? spec.target.values : null;
    for (const group of res.subgroups) {
      const items = group.items.map((i) => it.items[i]);
      const members = group.rows.toArray();
      const memberSet = new Set(members);
      let p;
      let effect;
      let effectKind;
      let summary;
      let viz;
      let title;
      if (spec.target.type === 'binary') {
        const tp = group.rows.andCount(spec.target.positives);
        const pos = spec.target.positives.count();
        const f = fisherExact(tp, group.count - tp, pos - tp, it.rowCount - group.count - (pos - tp));
        p = f.p;
        effect = f.oddsRatio;
        effectKind = 'oddsRatio';
        const rate = tp / group.count;
        const restRate = (pos - tp) / (it.rowCount - group.count);
        const comparison = rate === restRate ? 'equally common inside and outside this group'
          : `${rate > restRate ? 'more' : 'less'} common in this group`;
        title = statement(quoted(spec.label), 'be', comparison, { title: true });
        summary = `${matchingRecords(group.count, items)} Within this group, ${pct(rate)} match ${quoted(spec.label)}, compared with ${pct(restRate)} of participants outside it.`;
        viz = barSpec({ title: spec.label, categories: ['This group', 'Everyone else', 'All participants'], values: [rate, restRate, res.baseline], valueLabel: 'Share', highlight: 0 });
      } else {
        const inside = [];
        const outside = [];
        targetValues.forEach((v, i) => {
          if (Number.isNaN(v)) return;
          (memberSet.has(i) ? inside : outside).push(v);
        });
        if (inside.length < 5 || outside.length < 5) continue;
        const mw = mannWhitney(inside, outside);
        p = mw.p;
        effect = mw.effect;
        effectKind = 'delta';
        const medIn = ss.median(inside);
        const medOut = ss.median(outside);
        title = statement(`The median for ${quoted(spec.label)}`, 'be', medIn === medOut
          ? 'the same inside and outside this group' : `${medIn > medOut ? 'higher' : 'lower'} in this group`, { title: true });
        summary = `${matchingRecords(group.count, items)} Among the ${countLabel(inside.length, 'record')} in this group with a recorded value, the median was ${fmt(medIn)}. It was ${fmt(medOut)} across the ${countLabel(outside.length, 'record')} with a value outside the group.`;
        viz = boxSpec({ title: spec.label, groups: [{ name: 'This group', box: boxOf(inside), n: inside.length }, { name: 'Everyone else', box: boxOf(outside), n: outside.length }], valueLabel: spec.label, valueFormat: valueFormatOf(field) });
      }
      g.stats.tests += 1;
      const targetKey = field.key;
      out.push(createFinding({
        kind: 'subgroup',
        subject: { target: targetKey, targetValue: spec.value ?? null, items: items.map((i) => i.id).sort() },
        title,
        summary,
        fields: [targetKey, ...items.map((i) => i.field)],
        coverage: { count: group.count, share: group.count / it.rowCount },
        measures: { quality: group.quality, targetStatistic: group.stat, baseline: res.baseline, items: items.map(describeItem), target: { field: targetKey, value: spec.value ?? null } },
        test: { p, effect, effectKind, n: it.rowCount },
        minGroup: group.count,
        population: { filter: itemsFilter(items, g.fieldByKey) },
        rowIds: members.length <= 2000 ? members.map((pos) => g.dataset.rowIds[g.rows[pos]]) : null,
        recheck: (rowIndices) => {
          const inRows = [];
          const outRows = [];
          for (const r of rowIndices) (items.every((item) => itemMatches(item, g.dataset.columns[item.field][r])) ? inRows : outRows).push(r);
          if (inRows.length < 3 || outRows.length < 3) return null;
          const col = g.dataset.columns[targetKey];
          if (spec.target.type === 'binary') {
            const hit = (r) => col[r] === spec.value;
            const a = inRows.filter(hit).length;
            const c = outRows.filter(hit).length;
            const f = fisherExact(a, inRows.length - a, c, outRows.length - c);
            return { p: f.p, effect: f.oddsRatio };
          }
          const ins = inRows.map((r) => col[r]).filter((v) => typeof v === 'number');
          const outs = outRows.map((r) => col[r]).filter((v) => typeof v === 'number');
          if (ins.length < 3 || outs.length < 3) return null;
          const mw = mannWhitney(ins, outs);
          return { p: mw.p, effect: mw.effect };
        },
        visualization: viz,
        spec: { analysis: { type: 'subgroups', target: { field: targetKey, value: spec.value ?? null }, items: items.map((i) => i.id) } },
        caveats: [CAUSATION_CAVEAT],
        method: { algorithm: 'beam-search', quality: spec.target.type === 'binary' ? 'wracc' : 'mean-shift', depth: g.budget.subgroupDepth, beamWidth: g.budget.beamWidth },
        complexity: items.length + 1,
        usefulness: 0.85,
      }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Interactions: factor pairs that matter only together.
// ---------------------------------------------------------------------------
export function interactionsGenerator(g) {
  const { vars } = g.prepared.variables();
  const targets = candidateTargets(g, { discreteOnly: true });
  const perRound = g.budget.mode === 'deep' ? 4 : 2;
  const start = (g.round * perRound) % Math.max(1, targets.length);
  const chosen = [...targets.slice(start), ...targets.slice(0, start)].slice(0, perRound);
  // Each time a target comes round again, the next block of factor pairs is screened.
  const cycle = Math.floor((g.round * perRound) / Math.max(1, targets.length));
  g.ctx.uses('interactions.mi');
  const out = [];
  for (const field of chosen) {
    const target = vars.find((v) => v.key === field.key && v.kind === 'discrete');
    if (!target || target.levels.length > 4) continue;
    const { interactions, truncated, totalPairs } = screenInteractions(vars, target, { maxPairs: g.budget.maxPairTests, offset: cycle * g.budget.maxPairTests, ctx: g.ctx });
    if (truncated) g.ctx.limit('note', `Interactions with ${lowerFirst(target.label)}: screened ${g.budget.maxPairTests} of ${totalPairs} factor pairs; refreshing continues with the rest.`);
    g.stats.tests += interactions.length;
    for (const inter of interactions.slice(0, 3)) {
      if (inter.jointGain < 0.5 || inter.explained < 0.05) continue;
      const positiveLevel = target.levels.findIndex((l) => l === true || l === 'true') >= 0 ? target.levels.findIndex((l) => l === true || l === 'true') : 0;
      const cells = inter.cells.map((cell) => ({ ...cell, rate: cell.counts[positiveLevel] / cell.n }));
      const hi = cells.reduce((x, y) => (y.rate > x.rate ? y : x));
      const lo = cells.reduce((x, y) => (y.rate < x.rate ? y : x));
      const cellText = (value) => (value === true || value === 'true' ? 'yes' : value === false || value === 'false' ? 'no' : String(value));
      out.push(createFinding({
        kind: 'interaction',
        subject: { target: target.key, variables: [...inter.variables].sort() },
        title: `${target.label} varies across combinations of ${joined(inter.labels)}`,
        summary: outcomeComparison(target.label, target.levels[positiveLevel], ...[hi, lo].map(cell => ({ rate: cell.rate, n: cell.n, configuration: joined(inter.labels.map((label, i) => `${quoted(cellText(i ? cell.b : cell.a))} for ${quoted(label)}`)) }))),
        fields: [target.field, ...inter.fields],
        coverage: { count: inter.n, share: inter.n / g.n },
        measures: { synergy: inter.synergy, jointMI: inter.jointMI, miA: inter.miA, miB: inter.miB, explained: inter.explained, cells },
        test: { p: inter.p, effect: inter.synergy / Math.max(1e-9, inter.targetEntropy), effectKind: 'synergy', n: inter.n },
        minGroup: Math.min(...inter.cells.map((c) => c.n)),
        recheck: (rowIndices) => {
          const fields = [...new Set([target.field, ...inter.fields])].map((k) => g.fieldByKey.get(k));
          const { vars: sub } = buildVariables(g.dataset, fields, { rows: rowIndices });
          const pick = (key) => {
            const v = sub.find((x) => x.key === key || (x.kind === 'numeric' && `${x.key}` === key));
            return v && v.kind === 'numeric' ? discretise(v, 3) : v;
          };
          const ta = sub.find((x) => x.key === target.key);
          const va = pick(inter.variables[0]);
          const vb = pick(inter.variables[1]);
          if (!ta || !va || !vb) return null;
          const ii = interactionInformation(va.codes, vb.codes, ta.codes);
          return { p: ii.p, effect: ii.synergy };
        },
        visualization: stackedBarSpec({
          title: `${target.label} by combination`,
          categories: cells.map((c) => `${cellText(c.a)} · ${cellText(c.b)}`),
          series: target.levels.map((level, li) => ({ name: String(level === true ? 'Yes' : level === false ? 'No' : level), values: cells.map((c) => c.counts[li] / c.n) })),
        }),
        spec: { analysis: { type: 'interactions', target: target.field, factors: inter.fields } },
        caveats: [CAUSATION_CAVEAT],
        method: { algorithm: 'interaction-information' },
        complexity: 3,
        usefulness: 0.9,
      }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Temporal: trends, change points, unusual periods, events, shared periods.
// ---------------------------------------------------------------------------
export function temporalGenerator(g) {
  const out = [];
  const { dataset, rows } = g;
  const events = dataset.meta?.events || [];
  g.ctx.uses('temporal.pelt', 'temporal.trend');
  for (const field of g.fields.filter((f) => f.type === 'temporal')) {
    const days = dataset.columns[field.key];
    const eventsApply = field.role === 'process' || field.derivation === 'interval.start' || !field.derivation;
    const series = timeSeries(days, { rows, interval: g.variant.interval || undefined, precision: field.datePrecision });
    const counts = series.buckets.map((b) => b.count);
    if (counts.length < 6 || counts.reduce((s, v) => s + v, 0) < 15) continue;
    const labels = series.buckets.map((b) => b.label);
    const baseSpec = { analysis: { type: 'timeseries', dateField: field.key, interval: series.interval, changePoints: true } };

    const trend = mannKendall(counts);
    if (trend.p !== null && trend.p < 0.2) {
      g.stats.tests += 1;
      out.push(createFinding({
        kind: 'trend',
        subject: { field: field.key, interval: series.interval, aspect: 'trend' },
        title: `${field.label} counts show ${trend.trend === "no trend" ? "no clear direction" : trend.z > 0 ? "an upward trend" : "a downward trend"}`,
        summary: `Across ${counts.length} periods, the estimated change in the count per ${series.interval} was ${fmt(trend.slope)} per period.`,
        fields: [field.key],
        coverage: { count: counts.reduce((s, v) => s + v, 0), share: 1 },
        measures: trend,
        test: { p: trend.p, effect: trend.tau, effectKind: 'r', n: counts.length },
        recheck: (rowIndices) => {
          const s = timeSeries(days, { rows: rowIndices, interval: series.interval });
          const t = mannKendall(s.buckets.map((b) => b.count));
          return t.p === null ? null : { p: t.p, effect: t.tau };
        },
        visualization: lineSpec({ title: `${field.label} per ${series.interval}`, x: labels, series: [{ name: 'Participants', values: counts }] }),
        spec: baseSpec,
        method: { algorithm: 'mann-kendall' },
        complexity: 1,
        usefulness: 0.5,
      }));
    }

    const cp = pelt(counts, { minSize: 2 });
    if (cp.breakpoints.length >= 2) {
      // Largest shift between adjacent segments.
      let best = null;
      for (let k = 1; k < cp.segments.length; k += 1) {
        const prev = cp.segments[k - 1];
        const next = cp.segments[k];
        const delta = next.mean - prev.mean;
        if (!best || Math.abs(delta) > Math.abs(best.delta)) best = { k, prev, next, delta };
      }
      const before = counts.slice(best.prev.start, best.prev.end).reduce((s, v) => s + v, 0);
      const after = counts.slice(best.next.start, best.next.end).reduce((s, v) => s + v, 0);
      const lenB = best.prev.end - best.prev.start;
      const lenA = best.next.end - best.next.start;
      // Conditional binomial test of equal rates per bucket.
      const total = before + after;
      const pAfter = lenA / (lenA + lenB);
      const p = Math.min(1, 2 * Math.min(binomialUpper(after, total, pAfter), 1 - binomialUpper(after + 1, total, pAfter)));
      const at = series.buckets[best.next.start];
      g.stats.tests += 1;
      out.push(createFinding({
        kind: 'change-point',
        subject: { field: field.key, interval: series.interval, aspect: 'change', at: at.start },
        title: `Counts for ${field.label} ${best.delta > 0 ? 'rise' : 'fall'} from ${at.label}`,
        summary: `The count per ${series.interval} averaged ${best.prev.mean.toFixed(1)} before ${at.label} and ${best.next.mean.toFixed(1)} afterwards. ${events.length ? nearestEventText(events, at.start) : ''}`.trim(),
        fields: [field.key],
        coverage: { count: total, share: total / g.n },
        measures: { breakpoints: cp.breakpoints.map((b) => series.buckets[Math.min(b, series.buckets.length - 1)].label), segments: cp.segments, penalty: cp.penalty, at: epochDayToIso(at.start) },
        test: { p, effect: Math.abs(best.delta) / Math.max(best.prev.mean, best.next.mean, 1), effectKind: 'relative', n: total },
        recheck: (rowIndices) => {
          const s = timeSeries(days, { rows: rowIndices, interval: series.interval });
          const b = s.buckets.filter((x) => x.start < at.start).reduce((acc, x) => acc + x.count, 0);
          const a = s.buckets.filter((x) => x.start >= at.start).reduce((acc, x) => acc + x.count, 0);
          const nb = s.buckets.filter((x) => x.start < at.start).length;
          const na = s.buckets.filter((x) => x.start >= at.start).length;
          if (!nb || !na || !(a + b)) return null;
          const share = na / (na + nb);
          return { p: Math.min(1, 2 * Math.min(binomialUpper(a, a + b, share), 1 - binomialUpper(a + 1, a + b, share))), effect: a / na - b / nb };
        },
        visualization: lineSpec({
          title: `${field.label} per ${series.interval}`,
          x: labels,
          series: [{ name: 'Participants', values: counts }],
          markers: [{ x: at.label, label: 'Change' }, ...events.filter((e) => e.day >= series.buckets[0].start && e.day <= series.buckets[series.buckets.length - 1].end).map((e) => ({ x: series.buckets.find((b2) => e.day >= b2.start && e.day <= b2.end)?.label, label: e.label }))],
          segments: cp.segments.map((sg) => ({ from: labels[sg.start], to: labels[sg.end - 1], label: `mean ${sg.mean.toFixed(1)}` })),
        }),
        spec: baseSpec,
        method: { algorithm: 'optimal-partitioning-l2', penalty: cp.penalty },
        complexity: 1,
        usefulness: 0.7,
      }));
    }

    const unusual = unusualPeriods(series.buckets, { threshold: 0.01 }).slice(0, 2);
    for (const period of unusual) {
      g.stats.tests += 1;
      out.push(createFinding({
        kind: 'unusual-period',
        subject: { field: field.key, interval: series.interval, period: period.start },
        title: `An unusually ${period.direction} count for ${field.label} in ${period.label}`,
        summary: countStatement(period.count, 'record', 'fall', `in ${period.label}, compared with a typical count of ${period.expected.toFixed(1)} per ${series.interval}`),
        fields: [field.key],
        coverage: { count: period.count, share: period.count / g.n },
        measures: period,
        test: { p: period.p, effect: Math.abs(period.count - period.expected) / Math.max(period.count, period.expected), effectKind: 'relative', n: counts.reduce((s, v) => s + v, 0) },
        visualization: lineSpec({ title: `${field.label} per ${series.interval}`, x: labels, series: [{ name: 'Participants', values: counts }], markers: [{ x: period.label, label: 'Unusual' }] }),
        spec: baseSpec,
        method: { algorithm: 'poisson-tail' },
        complexity: 1,
        usefulness: 0.4,
      }));
    }

    if (events.length && eventsApply) {
      const compositionFields = g.fields
        .filter((f) => ['categorical', 'binary', 'multi'].includes(f.type) && f.distinct <= 12 && f.role === 'attribute')
        .map((f) => ({ key: f.key, label: f.label, values: dataset.columns[f.key] }));
      const windowDays = series.interval === 'week' ? 60 : 90;
      const results = eventWindows(days, events, { windowDays, compositionFields });
      for (const res of results) {
        if (res.before + res.after < 10) continue;
        const shifts = res.composition.filter((c) => c.valid && c.p < 0.01).sort((a, b) => a.p - b.p);
        const p = Math.min(1, Math.min(res.p ?? 1, ...shifts.map((s) => s.p * Math.max(1, res.composition.length))) * 2);
        g.stats.tests += 1;
        const shiftText = shifts.length ? ` The make-up also changes: ${shifts.slice(0, 2).map((s) => `${lowerFirst(s.label)} “${s.largestShift.value}” goes from ${pct(s.largestShift.before)} to ${pct(s.largestShift.after)}`).join('; ')}.` : '';
        out.push(createFinding({
          kind: 'event',
          subject: { field: field.key, event: res.event.id, windowDays },
          title: `${field.label} around “${res.event.label}”: ${res.after} after vs ${res.before} before`,
          summary: countStatement(res.after, 'record', 'fall', `in the ${windowDays} days after ${quoted(res.event.label)} (${epochDayToIso(res.event.day)}), compared with ${res.before} in the ${windowDays} days before`) + shiftText,
          fields: [field.key, ...shifts.slice(0, 2).map((s) => s.field)],
          coverage: { count: res.before + res.after, share: (res.before + res.after) / g.n },
          measures: { before: res.before, after: res.after, rateRatio: res.rateRatio, composition: res.composition, event: res.event },
          test: { p, effect: res.rateRatio ?? 1, effectKind: 'lift', n: res.before + res.after },
          visualization: lineSpec({ title: `${field.label} per ${series.interval}`, x: labels, series: [{ name: 'Participants', values: counts }], markers: [{ x: series.buckets.find((b2) => res.event.day >= b2.start && res.event.day <= b2.end)?.label ?? labels[0], label: res.event.label }] }),
          spec: { analysis: { type: 'timeseries', dateField: field.key, interval: series.interval, events: [res.event.id] } },
          caveats: ['Timing alone does not show that the event caused the change.'],
          method: { algorithm: 'event-window', windowDays },
          complexity: 1 + Math.min(2, shifts.length),
          usefulness: 0.75,
        }));
      }
    }
  }

  for (const field of g.dataset.fields.filter((f) => f.type === 'interval' && g.fields.some((x) => x.derivedFrom === f.key))) {
    const values = rows.map((r) => dataset.columns[field.key][r]);
    const overlap = intervalOverlap(values, { precision: field.datePrecision });
    if (!overlap.peak || overlap.participants < 10) continue;
    const period = overlap.majorityPeriod;
    out.push(createFinding({
      kind: 'shared-period',
      subject: { field: field.key, aspect: 'overlap' },
      title: period ? `${field.label} overlaps for at least half of records in each ${overlap.interval} from ${period.startLabel} to ${period.endLabel}` : `${field.label} peaks in ${overlap.peak.label}`,
      summary: period
        ? `Of the ${overlap.participants} participants with recorded periods, the largest share overlapped in ${overlap.peak.label} (${pct(overlap.peak.share)}).`
        : `Among participants with recorded periods, the most common ${overlap.interval} is ${overlap.peak.label}, covered by ${pct(overlap.peak.share)} of participants.`,
      fields: [field.key],
      coverage: { count: overlap.peak.count, share: overlap.peak.share * (overlap.participants / g.n) },
      measures: { peak: overlap.peak, majorityPeriod: period, interval: overlap.interval },
      test: { n: overlap.participants, effect: overlap.peak.share, effectKind: 'share' },
      visualization: lineSpec({ title: `Participants whose ${lowerFirst(field.label)} covers each ${overlap.interval}`, x: overlap.buckets.map((b) => b.label), series: [{ name: 'Participants', values: overlap.buckets.map((b) => b.count) }] }),
      spec: { analysis: { type: 'timeseries', dateField: field.key, interval: overlap.interval, overlap: true } },
      method: { algorithm: 'interval-overlap' },
      complexity: 1,
      usefulness: 0.6,
    }));
  }
  return out;
}

function nearestEventText(events, day) {
  const nearest = events.reduce((best, e) => (Math.abs(e.day - day) < Math.abs((best?.day ?? Infinity) - day) ? e : best), null);
  if (!nearest || Math.abs(nearest.day - day) > 62) return '';
  return `This is close to “${nearest.label}” (${epochDayToIso(nearest.day)}).`;
}

// ---------------------------------------------------------------------------
// Clusters, cross-group similarities and anomalies (distance-based).
// ---------------------------------------------------------------------------
function clusterState(g) {
  const key = `${g.prepared.cacheKey}|explore-clusters|${g.variant.minClusterShare}|${g.variant.selection}|${g.ctx.seed}`;
  g.ctx.uses('clustering.hdbscan', 'distance.gower');
  g.prepared.pairwiseRows();
  return g.cache.get(key, () => {
    const { rows: sampleRows } = g.prepared.pairwiseRows();
    const matrix = g.prepared.distanceMatrix(sampleRows, g.weights);
    const minClusterSize = Math.max(5, Math.round(g.variant.minClusterShare * sampleRows.length));
    const res = hdbscan(matrix, { minClusterSize, minSamples: Math.max(3, Math.round(minClusterSize / 2)), clusterSelectionMethod: g.variant.selection });
    return { sampleRows, matrix, res, minClusterSize };
  });
}

export function clustersGenerator(g) {
  if (g.n < 30) return [];
  const { sampleRows, matrix, res, minClusterSize } = clusterState(g);
  const k = res.clusters.length;
  if (k < 2) return [];
  const it = g.prepared.itemization({ rows: sampleRows });
  const numeric = g.prepared.variables({ rows: sampleRows }).vars.filter((v) => v.kind === 'numeric' && !v.temporal);
  const profiles = profileClusters(it, res.labels, { numeric });
  const sil = silhouette(matrix, res.labels);
  // Stability: Jaccard of each cluster under two subsamples.
  const stability = {};
  const r = g.ctx.rng('explore-cluster-stability');
  const runs = Math.min(3, g.budget.stabilityRuns);
  for (let s = 0; s < runs; s += 1) {
    const picks = r.sampleIndices(sampleRows.length, Math.floor(sampleRows.length * 0.8));
    const sub = new (matrix.constructor)(picks.length);
    for (let a = 0; a < picks.length; a += 1) for (let b = a + 1; b < picks.length; b += 1) sub.set(a, b, matrix.get(picks[a], picks[b]));
    const rerun = hdbscan(sub, { minClusterSize: Math.max(5, Math.round(minClusterSize * 0.8)), minSamples: Math.max(3, Math.round(minClusterSize / 2)), clusterSelectionMethod: g.variant.selection });
    const jac = clusterJaccard(res.labels, rerun.labels, picks);
    for (const [label, value] of Object.entries(jac)) stability[label] = (stability[label] || 0) + value / runs;
  }
  const out = [];
  const noise = Array.from(res.labels).filter((l) => l < 0).length;
  const named = profiles.filter((p) => p.label >= 0);
  out.push(createFinding({
    kind: 'clusters',
    subject: { aspect: 'structure', selection: g.variant.selection, share: g.variant.minClusterShare },
    title: `The analysis identified ${countLabel(k, "group")} of similar participants`,
    summary: `Comparing ${countLabel(g.fields.length, "characteristic")} placed ${sampleRows.length - noise} of ${sampleRows.length} participants in a group.${noise ? " The remaining records were unassigned." : ""}`,
    fields: [...new Set(named.flatMap((p) => p.distinguishing.slice(0, 2).map((c) => c.field)))],
    coverage: { count: sampleRows.length - noise, share: (sampleRows.length - noise) / sampleRows.length },
    measures: { clusters: profiles.map((p) => ({ label: p.label, size: p.size, name: p.name })), silhouette: sil.mean, noise, minClusterSize, stability },
    test: { n: sampleRows.length, effect: sil.mean ?? 0, effectKind: 'r' },
    visualization: barSpec({ title: 'Group sizes', categories: profiles.map((p) => (p.label < 0 ? 'Not in a group' : `Group ${p.label + 1}`)), values: profiles.map((p) => p.size) }),
    spec: { analysis: { type: 'clusters', algorithm: 'hdbscan', params: { minClusterSize, clusterSelectionMethod: g.variant.selection } } },
    caveats: ['Groups depend on which characteristics are included and how they are weighted; check them under alternative settings in Class Cohesion.'],
    method: { algorithm: 'hdbscan', minClusterSize, selection: g.variant.selection },
    complexity: Math.min(5, g.fields.length),
    usefulness: 0.8,
  }));
  out[0].stability = Object.values(stability).length ? Object.values(stability).reduce((s2, v) => s2 + v, 0) / Object.values(stability).length : null;
  for (const profile of named) {
    const top = profile.distinguishing.filter((c) => c.difference > 0).slice(0, 4);
    if (!top.length) continue;
    const members = [];
    res.labels.forEach((l, i) => { if (l === profile.label) members.push(sampleRows[i]); });
    const finding = createFinding({
      kind: 'cluster',
      subject: { aspect: 'cluster', defining: top.map((c) => c.item).sort() },
      title: `${top[0].label} is more common in a group of ${profile.size} participants`,
      summary: `Within this group, ${pct(top[0].shareIn)} match the characteristic “${top[0].label}”, compared with ${pct(top[0].shareOut)} outside the group.`,
      fields: top.map((c) => c.field),
      coverage: { count: profile.size, share: profile.share },
      measures: { profile, stability: stability[profile.label] ?? null },
      test: { p: top[0].p, effect: top[0].difference, effectKind: 'share', n: sampleRows.length },
      minGroup: profile.size,
      rowIds: members.map((r2) => g.dataset.rowIds[r2]),
      visualization: barSpec({ title: 'What sets the group apart', categories: top.map((c) => c.label), values: top.map((c) => c.shareIn), valueLabel: 'Share in group', horizontal: true }),
      spec: { analysis: { type: 'clusters', algorithm: 'hdbscan', params: { minClusterSize, clusterSelectionMethod: g.variant.selection } } },
      method: { algorithm: 'hdbscan' },
      complexity: top.length,
      usefulness: 0.8,
    });
    finding.stability = stability[profile.label] ?? null;
    g.stats.tests += 1;
    out.push(finding);
  }
  return out;
}

export function similarityGenerator(g) {
  if (g.n < 30) return [];
  const { sampleRows, matrix, res } = clusterState(g);
  if (res.clusters.length < 2) return [];
  const gower = g.prepared.gower(sampleRows, g.weights);
  // Within-cluster closeness threshold.
  const within = [];
  for (let i = 0; i < matrix.n; i += 1) for (let j = i + 1; j < matrix.n; j += 1) if (res.labels[i] >= 0 && res.labels[i] === res.labels[j]) within.push(matrix.get(i, j));
  within.sort((a, b) => a - b);
  const threshold = within[Math.floor(within.length * 0.1)] ?? 0;
  const out = [];
  for (let a = 0; a < res.clusters.length; a += 1) {
    for (let b = a + 1; b < res.clusters.length; b += 1) {
      const pairs = [];
      for (let i = 0; i < matrix.n; i += 1) {
        if (res.labels[i] !== a) continue;
        for (let j = 0; j < matrix.n; j += 1) if (res.labels[j] === b && matrix.get(i, j) <= threshold) pairs.push([i, j]);
      }
      if (pairs.length < 3) continue;
      const shared = new Map();
      for (const [i, j] of pairs) {
        for (const part of explainSharedFeatures(gower, i, j)) shared.set(part, (shared.get(part) || 0) + 1);
      }
      const common = [...shared.entries()].filter(([, c]) => c / pairs.length >= 0.8).map(([label]) => label).slice(0, 4);
      if (!common.length) continue;
      const people = new Set(pairs.flatMap(([i, j]) => [sampleRows[i], sampleRows[j]]));
      out.push(createFinding({
        kind: 'similarity',
        subject: { clusters: [a, b], common: [...common].sort() },
        title: `${people.size} participants in different groups closely resemble each other`,
        summary: `Across groups ${a + 1} and ${b + 1}, ${countLabel(pairs.length, 'pair')} met the similarity threshold. Each of the following characteristics matched in at least 80% of those pairs: ${joined(common)}.`,
        fields: [],
        coverage: { count: people.size, share: people.size / sampleRows.length },
        measures: { pairs: pairs.length, threshold, common },
        test: { n: sampleRows.length, effect: people.size / sampleRows.length, effectKind: 'share' },
        rowIds: [...people].map((r) => g.dataset.rowIds[r]),
        visualization: tableSpec({ title: 'Closest cross-group pairs', columns: ['Participant', 'Participant', 'Distance'], rows: pairs.slice(0, 15).map(([i, j]) => [g.dataset.rowIds[sampleRows[i]], g.dataset.rowIds[sampleRows[j]], matrix.get(i, j)]) }),
        spec: { analysis: { type: 'clusters', algorithm: 'hdbscan' } },
        method: { algorithm: 'gower-nearest-pairs' },
        complexity: common.length,
        usefulness: 0.65,
      }));
    }
  }
  return out;
}

function explainSharedFeatures(gower, i, j) {
  const out = [];
  for (const feature of gower.features) {
    if (feature.type === 'categorical') {
      const a = feature.codes[i];
      if (a >= 0 && a === feature.codes[j] && !(feature.asymmetric && a === feature.absentCode)) out.push(`${feature.label}: ${feature.levels[a] === true ? 'Yes' : feature.levels[a] === false ? 'No' : feature.levels[a]}`);
    } else if (feature.type === 'multi' && feature.sets[i] && feature.sets[j]) {
      for (const v of feature.sets[i]) if (feature.sets[j].has(v)) out.push(`${feature.label} includes ${v}`);
    }
  }
  return out;
}

export function anomaliesGenerator(g) {
  if (g.n < 30) return [];
  const { sampleRows, matrix } = clusterState(g);
  const k = Math.max(5, Math.min(20, Math.round(sampleRows.length / 20)));
  g.ctx.uses('outliers.lof', 'outliers.patterns');
  const lof = localOutlierFactor(matrix, k);
  const { itemsets } = minePatterns(g);
  const itPop = g.prepared.itemization({ numericBins: g.variant.numericBins });
  const positionOf = new Map(g.rows.map((r, pos) => [r, pos]));
  const transactions = sampleRows.map((r) => itPop.transactions[positionOf.get(r)]);
  const fpof = patternOutlierFactor(itemsets.filter((s) => s.items.length <= 3), transactions, itPop.rowCount);
  const a = rankNormalise(lof.scores);
  const b = rankNormalise(fpof.scores);
  const flagged = [];
  for (let i = 0; i < sampleRows.length; i += 1) if (a[i] >= 0.95 && b[i] >= 0.9) flagged.push(i);
  if (!flagged.length) return [];
  const it = itPop;
  const rows = flagged.map((i) => {
    const t = new Set(it.transactions[positionOf.get(sampleRows[i])]);
    const rare = [...t].map((x) => it.items[x]).filter((item) => item.support < 0.1).sort((x, y) => x.support - y.support).slice(0, 3);
    return [g.dataset.rowIds[sampleRows[i]], Number(lof.scores[i].toFixed(2)), rare.map((item) => `${item.label} (${pct(item.support)})`).join('; ') || 'Unusual combination of common characteristics'];
  });
  return [createFinding({
    kind: 'anomaly',
    subject: { aspect: 'consensus-outliers', k },
    title: `${flagged.length} participant${flagged.length === 1 ? ' does' : 's do'} not fit the main patterns`,
    summary: `Two checks flagged ${flagged.length} of ${sampleRows.length} participants. Their records differ from nearby records and contain fewer common combinations. Review the underlying records for legally relevant similarities.`,
    fields: [],
    coverage: { count: flagged.length, share: flagged.length / sampleRows.length },
    measures: { k, flagged: flagged.length },
    test: { n: sampleRows.length, effect: flagged.length / sampleRows.length, effectKind: 'share' },
    rowIds: flagged.map((i) => g.dataset.rowIds[sampleRows[i]]),
    visualization: tableSpec({ title: 'Participants who do not fit the main patterns', columns: ['Participant', 'Outlier factor', 'Rare characteristics (share of class)'], rows }),
    spec: { analysis: { type: 'outliers', methods: ['lof', 'patterns'] } },
    caveats: ['Unusual is not the same as unsuitable: an outlier may still share the legally relevant policy or injury.'],
    method: { algorithm: 'lof+fpof consensus' },
    complexity: 3,
    usefulness: 0.75,
  })];
}

export const GENERATORS = [
  { key: 'summaries', run: summariesGenerator, weight: 0.03 },
  { key: 'distributions', run: distributionsGenerator, weight: 0.05 },
  { key: 'associations', run: associationsGenerator, weight: 0.15 },
  { key: 'patterns', run: patternsGenerator, weight: 0.1 },
  { key: 'rules', run: rulesGenerator, weight: 0.1 },
  { key: 'subgroups', run: subgroupsGenerator, weight: 0.2 },
  { key: 'interactions', run: interactionsGenerator, weight: 0.1 },
  { key: 'temporal', run: temporalGenerator, weight: 0.1 },
  { key: 'clusters', run: clustersGenerator, weight: 0.1 },
  { key: 'similarity', run: similarityGenerator, weight: 0.05 },
  { key: 'anomalies', run: anomaliesGenerator, weight: 0.05 },
];

