import { countLabel, countStatement, outcomeComparison, statement } from '../discovery/language.js';
/**
 * Higher-order relationships for Class Cohesion: combinations of three or
 * more characteristics whose joint distribution cannot be explained by any
 * of their lower-order (single, pairwise, …) relationships — including
 * relationships with no individual or pairwise signal at all.
 *
 * Every candidate set is tested with the log-linear test of its
 * highest-order interaction given all lower-order margins
 * (stats/loglinear.js). Candidates come from two complementary searches:
 *
 *   field level  every set of 3 (and, budget permitting, 4) low-cardinality
 *                characteristics — numeric ones in tertiles — tested on their
 *                full contingency table; independent of support thresholds
 *   item level   every frequent combination of 3+ characteristic values from
 *                the cohesion FP-Growth run, tested on its 2^k presence table
 *                built from the itemset supports (no extra data pass); reaches
 *                the pattern length the budget allows
 *
 * With outcome targets (directives.targets or options.targets) the search
 * also covers sets of up to three characteristics plus the outcome: an
 * outcome that depends on a combination of factors appears as an
 * interaction between those factors and the outcome.
 *
 * Results are controlled for the false discovery rate across every test,
 * checked for replication in both halves of the data, classified as
 * emergent when no lower-order relationship among the members is
 * significant, and turned into explainable subgroups (the over-represented
 * combinations) compared with the distance-based clusters.
 */
import { benjaminiHochberg, holm } from '../stats/multiple.js';
import { splitHalf } from '../stats/resampling.js';
import {
  cellLevels, compactTable, countTable, highestInteractionTest, indicatorTableFromSubsetCounts, marginalTable, monteCarloHighestInteraction,
} from '../stats/loglinear.js';
import { discretise, sameFamily } from '../interactions/variables.js';
import { assessEvidence } from '../discovery/finding.js';
import { fingerprint } from '../core/hash.js';
import { barSpec } from '../viz/spec.js';

const ALPHA = 0.05;
const pct = (v) => `${Math.round(v * 100)}%`;
const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);
const joinLabels = (labels) => (labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`);

function levelText(variable, level) {
  if (variable.indicator) return level === true || level === 'true' ? 'yes' : 'no';
  if (level === true || level === 'true') return 'Yes';
  if (level === false || level === 'false') return 'No';
  return String(level);
}

/** Axes for testing: discrete variables with few levels (numeric in tertiles). */
function buildAxes(prepared, maxLevels, priorityOf) {
  const { vars } = prepared.variables({ maxLevels });
  const axes = [];
  for (const v of vars) {
    const d = v.kind === 'numeric' ? discretise(v, 3) : v;
    if (!d || d.levels.length < 2 || d.levels.length > maxLevels + 1) continue;
    axes.push({
      key: v.key,
      field: v.field,
      label: v.label,
      family: v.family,
      familyExclusive: v.familyExclusive,
      source: v.source,
      codes: d.codes,
      levels: d.levels,
      levelLabels: d.levels.map((l) => (v.kind === 'numeric' ? `${l}` : levelText(v, l))),
      priority: priorityOf(v.field),
    });
  }
  axes.sort((a, b) => b.priority - a.priority || a.levels.length - b.levels.length || a.key.localeCompare(b.key));
  return axes;
}

/** Combinations of `size` indices from `pool`, lazily, in lexicographic order. */
function* combinations(pool, size, start = 0, prefix = []) {
  if (prefix.length === size) {
    yield prefix;
    return;
  }
  for (let i = start; i <= pool.length - (size - prefix.length); i += 1) {
    yield* combinations(pool, size, i + 1, [...prefix, pool[i]]);
  }
}

function familyClash(members) {
  for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) if (sameFamily(members[i], members[j])) return true;
  return false;
}

const SCREENING = { maxIterations: 60, tolerance: 1e-7 };

/**
 * Field-level test of a set of axes on the given positions. Screening uses a
 * slightly looser convergence tolerance; reported relationships are refitted
 * at full precision.
 */
function testAxes(members, positions, fitOptions) {
  const dims = members.map((a) => a.levels.length);
  const raw = countTable(members.map((a) => a.codes), dims, positions);
  const compact = compactTable(raw, dims);
  if (compact.dims.some((d) => d < 2)) return null;
  return { ...highestInteractionTest(compact.table, compact.dims, fitOptions), table: compact.table, dims: compact.dims, levelMaps: compact.levelMaps };
}

/**
 * @param {object} input
 * @param {object} input.dataset
 * @param {object} input.prepared - from operations/prepare
 * @param {{items: object[], rowCount: number}} input.it - population itemisation used by FP-Growth
 * @param {{items:number[], count:number}[]} input.itemsets - FP-Growth itemsets over `it`
 * @param {number[]} input.sampleRows - dataset rows used for clustering
 * @param {Int32Array} input.clusterLabels - cluster labels over sampleRows
 * @param {string[]} input.targets - outcome field keys
 * @param {import('../core/context.js').ExecutionContext} input.ctx
 * @param {object} [input.options]
 */
export function discoverHigherOrder(input) {
  const { dataset, prepared, it, itemsets, sampleRows, clusterLabels, ctx } = input;
  const options = input.options || {};
  const budget = ctx.budget;
  const n = prepared.n;
  const maxLevels = options.higherOrderMaxLevels ?? budget.higherOrderMaxLevels ?? 4;
  const maxOrder = options.higherOrderMaxOrder ?? budget.higherOrderMaxOrder ?? 3;
  const targetOrder = options.higherOrderTargetOrder ?? budget.higherOrderTargetOrder ?? 4;
  const maxTests = options.higherOrderMaxTests ?? budget.higherOrderMaxTests ?? 8000;
  const maxRows = budget.higherOrderRows ?? 4000;
  const priority = prepared.resolved.priority;
  const required = new Set(prepared.resolved.required.map((r) => r.field));
  const priorityOf = (field) => (required.has(field) ? 10 : 0) + (priority.get(field) ?? 1);
  ctx.uses('cohesion.higherOrder', 'stats.loglinear');

  const axes = buildAxes(prepared, maxLevels, priorityOf);
  const axisByKey = new Map(axes.map((a) => [a.key, a]));
  const targetAxes = (input.targets || []).map((key) => axes.find((a) => a.field === key)).filter(Boolean);

  // Rows used for field-level tests (a seeded sample for very large populations).
  let positions = Array.from({ length: n }, (_, i) => i);
  if (n > maxRows) {
    positions = ctx.rng('higher-order-sample').sampleIndices(n, maxRows);
    ctx.limit('sampled', `Higher-order field-level tests used a random sample of ${maxRows} of ${n} participants.`, { rows: maxRows, of: n });
  }

  const tests = [];
  let untestable = 0;
  let budgetHit = false;
  const coverage = {};
  const runSet = (members, origin) => {
    if (tests.length >= maxTests) {
      budgetHit = true;
      return false;
    }
    if (familyClash(members)) return true;
    const cells = members.reduce((p, a) => p * a.levels.length, 1);
    if (positions.length / cells < 5) {
      untestable += 1;
      return true;
    }
    const res = testAxes(members, positions, SCREENING);
    if (!res) return true;
    tests.push({ source: 'field', origin, keys: members.map((a) => a.key), order: members.length, p: res.p, g2: res.g2, df: res.df, n: res.n, w: res.w, excessShare: res.excessShare, sparse: res.sparse });
    if ((tests.length & 63) === 0) {
      ctx.check();
      if (ctx.overBudget()) {
        budgetHit = true;
        return false;
      }
    }
    return true;
  };

  // Outcome-linked sets first: target plus 2..(targetOrder−1) factors.
  for (const target of targetAxes) {
    const others = axes.filter((a) => a !== target && !sameFamily(a, target));
    for (let size = 2; size <= targetOrder - 1 && !budgetHit; size += 1) {
      let total = 0;
      for (const combo of combinations(others, size)) {
        total += 1;
        if (!runSet([target, ...combo], 'outcome')) break;
      }
      coverage[`outcome:${target.key}:${size + 1}`] = total;
    }
  }
  // Unsupervised sets of order 3..maxOrder.
  for (let order = 3; order <= maxOrder && !budgetHit; order += 1) {
    for (const combo of combinations(axes, order)) {
      if (targetAxes.some((t) => combo.includes(t))) continue;
      if (!runSet(combo, 'co-occurrence')) break;
    }
  }

  // Item level: frequent combinations of 3+ values, from the FP-Growth supports.
  const countOf = new Map(itemsets.map((s) => [s.items.join(','), s.count]));
  let itemTests = 0;
  for (const set of itemsets) {
    if (set.items.length < 3) continue;
    if (tests.length >= maxTests * 2 || ctx.overBudget()) {
      budgetHit = true;
      break;
    }
    const items = set.items.map((i) => it.items[i]);
    if (familyClash(items.map((item) => itemMeta(item, prepared)))) continue;
    const k = items.length;
    const table = indicatorTableFromSubsetCounts(k, (mask) => {
      if (mask === 0) return it.rowCount;
      const subset = [];
      for (let j = 0; j < k; j += 1) if (mask & (1 << j)) subset.push(set.items[j]);
      return countOf.get(subset.join(',')) ?? 0;
    });
    const res = highestInteractionTest(table, new Array(k).fill(2), SCREENING);
    itemTests += 1;
    tests.push({ source: 'items', origin: targetAxes.some((t) => items.some((item) => item.field === t.field)) ? 'outcome' : 'co-occurrence', keys: items.map((item) => item.id), itemIndices: set.items, order: k, p: res.p, g2: res.g2, df: res.df, n: res.n, w: res.w, excessShare: res.excessShare, sparse: res.sparse });
  }
  if (budgetHit) ctx.limit('truncated', `Higher-order screening stopped after ${tests.length} tests (budget); sets of rarer or lower-priority characteristics may not have been examined.`, { stage: 'higher-order' });

  // One p-value per set of characteristics, so false-discovery control
  // applies to the relationships reported rather than to the many value
  // combinations through which one relationship may be tested. Within a set,
  // tests are combined conservatively (Bonferroni across them).
  // Fields restating one another (city, state and postal area of one
  // address) count as one characteristic, so such variants share a set.
  const bySet = new Map();
  for (const t of tests) {
    const keys = t.source === 'field'
      ? t.keys.map((k) => familyKey(axisByKey.get(k)))
      : t.itemIndices.map((i) => itemFamilyKey(it.items[i], prepared));
    const setKey = [...keys].sort().join('|');
    if (!bySet.has(setKey)) bySet.set(setKey, { field: [], items: [] });
    bySet.get(setKey)[t.source === 'field' ? 'field' : 'items'].push(t);
  }
  const sets = [...bySet.values()].map((group) => {
    const minP = (list) => list.reduce((best, t) => (t.p < best.p ? t : best), list[0]);
    const families = [group.field, group.items].filter((list) => list.length);
    const pFamilies = families.map((list) => Math.min(1, minP(list).p * list.length));
    const p = Math.min(1, Math.min(...pFamilies) * families.length);
    // Field-level evidence describes the whole characteristics; preferred when present.
    const representative = group.field.length ? minP(group.field) : minP(group.items);
    return { ...representative, p, rawP: representative.p, testsInSet: group.field.length + group.items.length };
  });
  const q = benjaminiHochberg(sets.map((t) => t.p));
  sets.forEach((t, i) => { t.q = q[i]; });
  const significant = sets.filter((t) => t.q < ALPHA);
  const candidates = significant.sort((a, b) => a.q - b.q || b.w - a.w);
  const maxRelationships = options.maxHigherOrderRelationships ?? 12;
  const halves = splitHalf(positions, ctx.rng('higher-order-halves'));
  const fieldCompleteness = new Map(prepared.quality.perField.map((f) => [f.field, f.completeness]));

  const relationships = [];
  for (const t of candidates.slice(0, maxRelationships * 2)) {
    // Combinations found through specific values are described over whole
    // characteristics when each one is a testable field-level axis.
    let members;
    if (t.source === 'field') members = t.keys.map((k) => axisByKey.get(k));
    else {
      const fieldAxes = t.itemIndices.map((i) => axisByKey.get(axisKeyOfItem(it.items[i])));
      const distinct = new Set(fieldAxes);
      const fieldLevel = fieldAxes.every(Boolean) && distinct.size === fieldAxes.length ? testAxes(fieldAxes, positions) : null;
      // Only when the relationship also holds over the whole characteristics;
      // otherwise coarser categories would hide it, so keep the specific values.
      members = fieldLevel && fieldLevel.p < ALPHA ? fieldAxes : t.itemIndices.map((i) => itemAxis(it.items[i], prepared));
    }
    const rel = describeRelationship({ t, members, positions, halves, n, dataset, prepared, sampleRows, clusterLabels, targetAxes, fieldCompleteness, tests: sets.length, rng: ctx.rng(`higher-order-mc-${t.keys.join('|')}`) });
    if (!rel) continue;
    // The same participants described through different characteristics
    // (e.g. relief sought and relationship to harm) are one relationship.
    const memberSet = new Set(rel.memberPositions);
    const twin = relationships.find((other) => {
      if (other.order !== rel.order || !rel.memberPositions.length) return false;
      let inter = 0;
      for (const p of other.memberPositions) if (memberSet.has(p)) inter += 1;
      return inter / (other.memberPositions.length + memberSet.size - inter) >= 0.9;
    });
    if (twin) {
      twin.alsoExpressedAs.push(rel.label);
      continue;
    }
    relationships.push(rel);
    if (relationships.length >= maxRelationships) break;
  }
  // Strongest evidence first; emergent relationships and recorded (rather than
  // text-derived) characteristics ahead within a tier.
  relationships.sort((a, b) => tierRank(b.evidence.tier) - tierRank(a.evidence.tier)
    || Number(b.emergent) - Number(a.emergent)
    || Number(a.reliability === 'low') - Number(b.reliability === 'low')
    || a.test.q - b.test.q);

  const memberUnion = new Set();
  for (const rel of relationships) if (rel.evidence.tier === 'supported' || rel.evidence.tier === 'robust') rel.memberPositions.forEach((p) => memberUnion.add(p));

  return {
    relationships: relationships.map(({ memberPositions, cellOf, configLabel, cellStats, overCells, underCells, ...rest }) => rest),
    state: relationships.map((rel) => ({
      id: rel.id, label: rel.label, order: rel.order, emergent: rel.emergent, tier: rel.evidence.tier,
      cellOf: rel.cellOf, configLabel: rel.configLabel, cellStats: rel.cellStats, overCells: rel.overCells, underCells: rel.underCells,
    })),
    summary: {
      tests: tests.length,
      fieldLevelTests: tests.length - itemTests,
      itemLevelTests: itemTests,
      untestableSets: untestable,
      setsTested: sets.length,
      significantSets: significant.length,
      truncated: budgetHit,
      rowsTested: positions.length,
      axes: axes.length,
      maxOrder,
      targetOrder: targetAxes.length ? targetOrder : null,
      targets: targetAxes.map((a) => a.field),
      outcomeCoverage: coverage,
    },
    memberShare: n ? memberUnion.size / n : 0,
  };
}

function familyKey(axis) {
  return axis.familyExclusive ? `family:${axis.family}` : axis.key;
}

function itemFamilyKey(item, prepared) {
  const field = prepared.fieldByKey.get(item.field);
  return field?.familyExclusive ? `family:${field.family}` : axisKeyOfItem(item);
}

const tierRank = (tier) => ({ robust: 3, supported: 2, lead: 1, limited: 0 }[tier] ?? 0);

function axisKeyOfItem(item) {
  return item.fieldType === 'multi' ? `${item.field}∋${item.value}` : item.field;
}

/** Family information for an itemised characteristic (no per-row data). */
function itemMeta(item, prepared) {
  const field = prepared.fieldByKey.get(item.field);
  return {
    key: item.id,
    field: item.field,
    family: field?.family || item.field,
    familyExclusive: Boolean(field?.familyExclusive),
    source: field || {},
  };
}

/** A presence/absence axis for one itemised characteristic. */
function itemAxis(item, prepared) {
  const codes = new Int32Array(item.rows.size);
  for (const r of item.rows.toArray()) codes[r] = 1;
  return {
    ...itemMeta(item, prepared),
    label: item.label,
    codes,
    levels: [false, true],
    levelLabels: [`not ${lowerFirst(item.label)}`, item.label],
    item: true,
  };
}

function describeRelationship({ t, members, positions, halves, n, dataset, prepared, sampleRows, clusterLabels, targetAxes, fieldCompleteness, tests, rng }) {
  const k = members.length;
  const res = testAxes(members, positions);
  if (!res) return null;
  const { table, dims, levelMaps, fitted } = res;
  // Map original codes to compact levels for membership lookups.
  const reverse = levelMaps.map((m, j) => {
    const r = new Int32Array(members[j].levels.length).fill(-1);
    m.forEach((old, i) => { r[old] = i; });
    return r;
  });
  const cellOf = (position) => {
    let idx = 0;
    for (let j = 0; j < k; j += 1) {
      const c = members[j].codes[position];
      if (c < 0) return -1;
      const level = reverse[j][c];
      if (level < 0) return -1;
      idx = idx * dims[j] + level;
    }
    return idx;
  };
  const configLabel = (idx) => cellLevels(idx, dims).map((l, j) => {
    const axis = members[j];
    const text = axis.levelLabels[levelMaps[j][l]];
    return axis.item ? text : `${axis.label}: ${text}`;
  }).join(' · ');
  const configurations = [];
  for (let idx = 0; idx < table.length; idx += 1) {
    const e = fitted[idx];
    if (e <= 1e-12) continue;
    const o = table[idx];
    configurations.push({ cell: idx, label: configLabel(idx), observed: o, expected: e, ratio: o / e, residual: (o - e) / Math.sqrt(e) });
  }
  const over = configurations.filter((c) => c.residual >= 2 && c.observed > c.expected).sort((a, b) => b.residual - a.residual);
  const under = configurations.filter((c) => c.residual <= -2).sort((a, b) => a.residual - b.residual);
  const overCells = new Set(over.map((c) => c.cell));
  const underCells = new Set(under.map((c) => c.cell));

  // Lower-order evidence among the members: every pair, and for k ≥ 4 every (k−1)-subset.
  const lowerOrder = [];
  for (let size = 2; size < k; size += 1) {
    for (const combo of combinations([...Array(k).keys()], size)) {
      const sub = marginalTable(table, dims, combo);
      const compact = compactTable(sub.table, sub.dims);
      if (compact.dims.some((d) => d < 2)) continue;
      const r = highestInteractionTest(compact.table, compact.dims);
      lowerOrder.push({ members: combo.map((j) => members[j].label), order: size, p: r.p, w: r.w });
    }
  }
  // Is any lower-order relationship among the members significant?
  // Holm-adjusted across the lower-order tests of this set.
  const adjusted = holm(lowerOrder.map((l) => l.p));
  lowerOrder.forEach((l, i) => { l.pAdjusted = adjusted[i]; });
  lowerOrder.sort((a, b) => a.p - b.p);
  const emergent = lowerOrder.every((l) => l.pAdjusted >= ALPHA);

  // Replication in both halves.
  const halfTests = [halves.discovery, halves.validation].map((part) => {
    const r = testAxes(members, part);
    return r ? { p: r.p, w: r.w, n: r.n } : null;
  });
  const replication = { method: 'split-half', halves: halfTests, replicated: halfTests.every((h) => h && h.p < ALPHA) };

  // Members: participants holding an over-represented combination.
  const memberPositions = [];
  for (let p = 0; p < n; p += 1) if (overCells.has(cellOf(p))) memberPositions.push(p);
  const rowIdsAll = memberPositions.map((p) => dataset.rowIds[prepared.rows[p]]);

  // Does distance-based clustering already capture these participants?
  let clusterAlignment = null;
  if (clusterLabels && sampleRows?.length) {
    const positionOfRow = new Map(prepared.rows.map((r, p) => [r, p]));
    const inRel = sampleRows.map((r) => overCells.has(cellOf(positionOfRow.get(r))));
    const relCount = inRel.filter(Boolean).length;
    let best = { label: null, jaccard: 0 };
    for (const label of new Set(Array.from(clusterLabels).filter((l) => l >= 0))) {
      let inter = 0;
      let size = 0;
      clusterLabels.forEach((l, i) => {
        if (l !== label) return;
        size += 1;
        if (inRel[i]) inter += 1;
      });
      const j = inter / (relCount + size - inter || 1);
      if (j > best.jaccard) best = { label, jaccard: j };
    }
    clusterAlignment = { bestCluster: best.label, jaccard: best.jaccard, crossCutting: best.jaccard < 0.5 };
  }

  // Outcome-linked: how the outcome rate varies across combinations of the other members.
  const targetIndex = members.findIndex((m) => targetAxes.includes(m) || targetAxes.some((t) => t.field === m.field && m.item));
  let outcome = null;
  if (targetIndex >= 0) {
    const factorIdx = [...Array(k).keys()].filter((j) => j !== targetIndex);
    const target = members[targetIndex];
    const groups = new Map();
    for (let idx = 0; idx < table.length; idx += 1) {
      if (!table[idx]) continue;
      const levels = cellLevels(idx, dims);
      const key = factorIdx.map((j) => levels[j]).join(',');
      if (!groups.has(key)) groups.set(key, { label: factorIdx.map((j) => (members[j].item ? members[j].levelLabels[levelMaps[j][levels[j]]] : `${members[j].label}: ${members[j].levelLabels[levelMaps[j][levels[j]]]}`)).join(' · '), n: 0, counts: new Array(dims[targetIndex]).fill(0) });
      const g = groups.get(key);
      g.n += table[idx];
      g.counts[levels[targetIndex]] += table[idx];
    }
    const list = [...groups.values()].filter((g) => g.n >= 5);
    // The outcome level whose rate varies most across combinations.
    let focus = 0;
    let spread = -1;
    for (let l = 0; l < dims[targetIndex]; l += 1) {
      const rates = list.map((g) => g.counts[l] / g.n);
      const s = Math.max(...rates) - Math.min(...rates);
      if (s > spread) {
        spread = s;
        focus = l;
      }
    }
    const overall = list.reduce((s, g) => s + g.counts[focus], 0) / Math.max(1, list.reduce((s, g) => s + g.n, 0));
    outcome = {
      target: target.field,
      label: target.label,
      level: target.levelLabels[levelMaps[targetIndex][focus]],
      overallRate: overall,
      rates: list.map((g) => ({ configuration: g.label, n: g.n, rate: g.counts[focus] / g.n })).sort((a, b) => b.rate - a.rate),
    };
  }

  const fields = [...new Set(members.map((m) => m.field))];
  const completeness = Math.min(...fields.map((f) => fieldCompleteness.get(f) ?? 1));
  const finding = {
    test: { p: t.p, effect: res.w, effectKind: 'w', n: res.n, valid: !res.sparse },
    coverage: { count: memberPositions.length, share: memberPositions.length / n },
    minGroup: memberPositions.length,
  };
  const evidence = assessEvidence(finding, { q: t.q, replication, stability: null, completeness, tests });
  let monteCarlo = null;
  if (res.sparse && (evidence.tier === 'supported' || evidence.tier === 'robust')) {
    // Small expected counts make the χ² approximation doubtful: check it by simulation.
    monteCarlo = monteCarloHighestInteraction(fitted, dims, res.g2, rng, 999);
    if (monteCarlo.p >= 0.01) {
      evidence.tier = 'lead';
      evidence.reasons.push(`Many combinations have few participants and a Monte-Carlo check of the test was not conclusive (p = ${monteCarlo.p.toFixed(3)}); treated as an exploratory lead.`);
    } else {
      evidence.reasons.push(`Many combinations have few participants; a Monte-Carlo check (${monteCarlo.simulations} tables simulated from the lower-order model) confirms the result is not an artefact of small counts (p ≤ ${monteCarlo.p.toFixed(3)}).`);
    }
  }
  if (!over.length) {
    evidence.tier = evidence.tier === 'limited' ? 'limited' : 'lead';
    evidence.reasons.push('No single combination stands out clearly, although the overall pattern differs from what lower-order relationships predict.');
  }
  if (emergent) evidence.reasons.push(`No ${k === 3 ? 'pairwise' : 'lower-order'} relationship among these characteristics is significant (Holm-adjusted across the ${lowerOrder.length} lower-order tests): the structure only appears when they are considered together.`);

  const labels = members.map((m) => m.label);
  const strongestLower = lowerOrder[0];
  const top = over[0];
  let summary;
  if (outcome?.rates.length >= 2) {
    const hi = outcome.rates[0];
    const lo = outcome.rates[outcome.rates.length - 1];
    summary = outcomeComparison(outcome.label, outcome.level, hi, lo)
      + ` Across all records in this comparison, the share was ${pct(outcome.overallRate)}.`;
  } else if (outcome) {
    summary = 'Too few combinations have enough records for a comparison of outcome rates.';
  } else {
    summary = top
      ? countStatement(Math.round(top.observed), 'record', 'match', top.label)
        + ' ' + statement('A model based on smaller combinations', 'predict',
          `${top.expected.toFixed(1)} among the ${countLabel(n, 'complete record')}`, { tense: 'ps' })
      : `Counts across ${joinLabels(labels)} differ from those predicted using smaller combinations of these characteristics.`;
  }
  const shown = [...over.slice(0, 6), ...under.slice(0, 2)];
  return {
    id: fingerprint({ higherOrder: [...members.map((m) => m.key)].sort() }),
    kind: targetIndex >= 0 ? 'outcome-linked' : 'co-occurrence',
    order: k,
    label: outcome ? `${outcome.label} by combinations of ${joinLabels(labels.filter((_, j) => j !== targetIndex))}` : `Unexpected combinations of ${joinLabels(labels)}`,
    variables: members.map((m) => m.key),
    fields,
    labels,
    source: t.source,
    test: { method: 'log-linear highest-order interaction (IPF)', source: t.source, g2: res.g2, df: res.df, p: t.p, rawP: t.rawP, testsInSet: t.testsInSet, q: t.q, n: res.n, w: res.w, excessShare: res.excessShare, sparse: res.sparse, approximate: res.approximate, monteCarloP: monteCarlo?.p ?? null, screenedOn: positions.length },
    alsoExpressedAs: [],
    reliability: members.some((m) => m.source?.reliability === 'low') ? 'low' : 'normal',
    emergent,
    lowerOrder: { tests: lowerOrder.slice(0, 12), strongest: strongestLower || null },
    configurations: { over: over.slice(0, 12), under: under.slice(0, 8) },
    members: { count: memberPositions.length, share: memberPositions.length / n, rowIds: rowIdsAll.length <= 2000 ? rowIdsAll : null },
    outcome,
    replication,
    clusterAlignment,
    evidence,
    summary,
    caveats: ['Shows that these characteristics occur together in this way; it does not show that one causes another.'],
    visualization: barSpec({
      title: `${labels.join(' × ')}: observed vs expected from lower-order relationships`,
      categories: shown.map((c) => c.label),
      values: shown.map((c) => c.ratio),
      valueLabel: 'Observed ÷ expected',
      horizontal: true,
    }),
    memberPositions,
    cellOf,
    configLabel,
    cellStats: new Map(configurations.map((c) => [c.cell, c])),
    overCells,
    underCells,
  };
}

/**
 * Whether a frequent combination is more than its lower-order relationships:
 * the highest-order test on its presence table built from subset supports.
 * @param {number[]} itemIndices - sorted
 * @param {Map<string, number>} countOf - itemset key → count
 * @param {number} n
 */
export function patternBeyondLowerOrder(itemIndices, countOf, n) {
  const k = itemIndices.length;
  if (k < 2 || k > 12) return null;
  const table = indicatorTableFromSubsetCounts(k, (mask) => {
    if (mask === 0) return n;
    const subset = [];
    for (let j = 0; j < k; j += 1) if (mask & (1 << j)) subset.push(itemIndices[j]);
    return countOf.get(subset.join(',')) ?? 0;
  });
  const res = highestInteractionTest(table, new Array(k).fill(2));
  // The all-present cell is the last one in row-major order.
  const last = table.length - 1;
  return { order: k, p: res.p, g2: res.g2, observed: table[last], expected: res.fitted[last], explainedByLowerOrder: res.p >= ALPHA };
}
