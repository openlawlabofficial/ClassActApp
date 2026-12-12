import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fpGrowth, fpMax, closedItemsets } from '../../lib/analysis/patterns/fpgrowth.js';
import { apriori } from '../../lib/analysis/patterns/apriori.js';
import { associationRules } from '../../lib/analysis/patterns/rules.js';
import { discoverSubgroups } from '../../lib/analysis/subgroups/search.js';
import { BitSet } from '../../lib/analysis/core/bitset.js';
import { buildDataset } from '../../lib/analysis/data/dataset.js';
import { itemize } from '../../lib/analysis/data/itemize.js';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/reference-${name}.json`, import.meta.url), 'utf8'));
const ref = load('patterns');
const minCount = Math.ceil(ref.min_support * ref.n - 1e-9);

const normalise = (itemsets, n) => itemsets
  .map((set) => ({ items: [...set.items].sort((a, b) => a - b), support: set.count / n }))
  .sort((a, b) => a.items.length - b.items.length || a.items.join(',').localeCompare(b.items.join(','), 'en', { numeric: true }));
const sameSets = (actual, expected) => {
  const key = (s) => s.items.join(',');
  const exp = new Map(expected.map((s) => [key(s), s.support]));
  assert.equal(actual.length, expected.length, `expected ${expected.length} itemsets, got ${actual.length}`);
  for (const set of actual) {
    assert.ok(exp.has(key(set)), `unexpected itemset ${key(set)}`);
    assert.ok(Math.abs(exp.get(key(set)) - set.support) < 1e-12, `support of ${key(set)}`);
  }
};

test('FP-Growth matches mlxtend.fpgrowth', () => {
  const result = fpGrowth(ref.transactions, { minCount });
  assert.equal(result.truncated, false);
  sameSets(normalise(result.itemsets, ref.n), ref.fpgrowth);
});

test('FP-Growth with max length matches mlxtend max_len', () => {
  const result = fpGrowth(ref.transactions, { minCount, maxLength: 2 });
  sameSets(normalise(result.itemsets, ref.n), ref.fpgrowth_maxlen2);
});

test('Apriori matches mlxtend.apriori and FP-Growth', () => {
  const result = apriori(ref.transactions, { minCount });
  sameSets(normalise(result.itemsets, ref.n), ref.apriori);
});

test('FP-Max matches mlxtend.fpmax', () => {
  const result = fpMax(ref.transactions, { minCount });
  sameSets(normalise(result.itemsets, ref.n), ref.fpmax);
});

test('closed itemsets are a superset of maximal ones', () => {
  const all = fpGrowth(ref.transactions, { minCount }).itemsets;
  const closed = closedItemsets(all);
  const maximal = fpMax(ref.transactions, { minCount }).itemsets;
  const closedKeys = new Set(closed.map((s) => s.items.join(',')));
  for (const set of maximal) assert.ok(closedKeys.has(set.items.join(',')));
});

test('association rules match mlxtend.association_rules (single consequents)', () => {
  const { itemsets } = fpGrowth(ref.transactions, { minCount });
  const { rules } = associationRules(itemsets, ref.n, { minConfidence: ref.rules_min_confidence, maxConsequent: 1 });
  const byKey = new Map(rules.map((r) => [`${r.antecedent.join(',')}=>${r.consequent.join(',')}`, r]));
  assert.equal(rules.length, ref.rules.length);
  for (const expected of ref.rules) {
    const actual = byKey.get(`${expected.antecedent.join(',')}=>${expected.consequent.join(',')}`);
    assert.ok(actual, `missing rule ${expected.antecedent} => ${expected.consequent}`);
    for (const metric of ['support', 'confidence', 'lift', 'leverage', 'zhang', 'jaccard', 'certainty', 'kulczynski']) {
      assert.ok(Math.abs(actual[metric] - expected[metric]) < 1e-9, `${metric}: ${actual[metric]} vs ${expected[metric]}`);
    }
    if (expected.conviction === null) assert.equal(actual.conviction, Infinity);
    else assert.ok(Math.abs(actual.conviction - expected.conviction) < 1e-9);
    assert.ok(actual.p >= 0 && actual.p <= 1);
  }
});

test('conflict constraints prune combinations and budgets truncate', () => {
  const conflicts = (a, b) => (a === 0 && b === 1) || (a === 1 && b === 0);
  const result = fpGrowth(ref.transactions, { minCount, conflicts });
  assert.ok(result.itemsets.every((s) => !(s.items.includes(0) && s.items.includes(1))));
  const ap = apriori(ref.transactions, { minCount, conflicts });
  assert.equal(ap.itemsets.length, result.itemsets.length);
  const limited = fpGrowth(ref.transactions, { minCount, maxItemsets: 5 });
  assert.equal(limited.truncated, true);
  assert.equal(limited.itemsets.length, 5);
});

test('FP-Growth is deterministic', () => {
  const a = fpGrowth(ref.transactions, { minCount });
  const b = fpGrowth(ref.transactions, { minCount });
  assert.deepEqual(a, b);
});

const sg = load('subgroups');
function subgroupSetup() {
  const records = sg.target.map((t, i) => ({ id: `r${i}`, a: sg.columns.a[i], b: sg.columns.b[i], c: sg.columns.c[i], d: sg.columns.d[i] }));
  const ds = buildDataset(records, { referenceDate: '2024-01-01' });
  const fields = ds.fields.filter((f) => ['a', 'b', 'c', 'd'].includes(f.key));
  const it = itemize(ds, fields, { maxItemsPerField: 10 });
  const describe = (items) => items.map((index) => [it.items[index].field, String(it.items[index].value)]).sort();
  return { it, describe };
}

test('exhaustive subgroup discovery matches pysubgroup (binary target, WRAcc)', () => {
  const { it, describe } = subgroupSetup();
  const positives = BitSet.fromIndices(sg.target.length, sg.target.flatMap((t, i) => (t ? [i] : [])));
  const res = discoverSubgroups(it, { type: 'binary', positives }, { strategy: 'exhaustive', depth: 2, resultSize: 10, minCount: 1, direction: 'positive' });
  assert.equal(res.subgroups.length, sg.binary_wracc_top10.length);
  res.subgroups.forEach((group, k) => {
    const expected = sg.binary_wracc_top10[k];
    assert.ok(Math.abs(group.quality - expected.quality) < 1e-12, `quality ${k}: ${group.quality} vs ${expected.quality}`);
    assert.deepEqual(describe(group.items), expected.selectors);
  });
});

test('exhaustive subgroup discovery matches pysubgroup (numeric target, mean shift)', () => {
  const { it, describe } = subgroupSetup();
  const values = Float64Array.from(sg.damages);
  const res = discoverSubgroups(it, { type: 'numeric', values }, { strategy: 'exhaustive', depth: 2, resultSize: 10, minCount: 1, direction: 'positive' });
  const n = sg.damages.length;
  res.subgroups.forEach((group, k) => {
    const expected = sg.numeric_mean_top10[k];
    // pysubgroup uses absolute size (n_sg^a); we use the share (n_sg/N)^a.
    assert.ok(Math.abs(group.quality * n - expected.quality) < 1e-6 * Math.abs(expected.quality), `quality ${k}`);
    assert.deepEqual(describe(group.items), expected.selectors);
  });
});

test('beam search finds the planted subgroups and honours base items', () => {
  const { it, describe } = subgroupSetup();
  const positives = BitSet.fromIndices(sg.target.length, sg.target.flatMap((t, i) => (t ? [i] : [])));
  const beam = discoverSubgroups(it, { type: 'binary', positives }, { strategy: 'beam', depth: 2, beamWidth: 8, resultSize: 5, direction: 'positive' });
  const exhaustive = discoverSubgroups(it, { type: 'binary', positives }, { strategy: 'exhaustive', depth: 2, resultSize: 5, direction: 'positive' });
  assert.ok(Math.abs(beam.subgroups[0].quality - exhaustive.subgroups[0].quality) < 1e-12);
  assert.ok(beam.evaluated <= it.items.length * 9 + it.items.length);
  const a2 = it.items.find((item) => item.field === 'a' && item.value === 'a2').index;
  const based = discoverSubgroups(it, { type: 'binary', positives }, { depth: 1, baseItems: [a2], direction: 'positive' });
  assert.ok(based.subgroups.every((group) => group.items.includes(a2)));
  assert.deepEqual(describe(based.subgroups[0].items), [['a', 'a2'], ['b', 'b2']]);
});
