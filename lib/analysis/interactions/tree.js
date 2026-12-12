/**
 * A small, deterministic CART-style decision tree over characteristics
 * (items), used to surface interaction paths: combinations of conditions
 * under which an outcome is markedly more or less common than either
 * condition alone suggests. Binary targets use Gini impurity; numeric targets
 * use variance reduction.
 */
import { BitSet } from '../core/bitset.js';

function stats(bits, target) {
  if (target.type === 'binary') {
    const n = bits.count();
    const pos = bits.andCount(target.positives);
    return { n, value: n ? pos / n : 0, impurity: n ? 2 * pos * (1 - pos / n) : 0, pos };
  }
  let n = 0;
  let sum = 0;
  let sum2 = 0;
  for (const r of bits.toArray()) {
    const v = target.values[r];
    if (Number.isNaN(v)) continue;
    n += 1;
    sum += v;
    sum2 += v * v;
  }
  const mean = n ? sum / n : 0;
  return { n, value: mean, impurity: n ? sum2 - n * mean * mean : 0 };
}

/**
 * @param {{items:object[], rowCount:number}} itemization
 * @param {{type:'binary', positives:BitSet}|{type:'numeric', values:Float64Array}} target
 * @param {object} [options]
 * @param {number} [options.maxDepth=3]
 * @param {number} [options.minLeaf=10]
 * @param {number} [options.minGain=0.005] - minimum impurity decrease relative to the root impurity
 * @param {number[]} [options.candidateItems]
 */
export function fitTree(itemization, target, options = {}) {
  const { maxDepth = 3, minLeaf = 10, minGain = 0.005 } = options;
  const { items } = itemization;
  const candidates = options.candidateItems || items.map((item) => item.index);
  const all = BitSet.full(itemization.rowCount);
  const rootStats = stats(all, target);
  const leaves = [];

  const grow = (bits, depth, path) => {
    const s = stats(bits, target);
    const node = { n: s.n, value: s.value, path };
    if (depth >= maxDepth || s.n < 2 * minLeaf || s.impurity <= 0) {
      leaves.push(node);
      return node;
    }
    let best = null;
    for (const index of candidates) {
      if (path.some((step) => step.item === index)) continue;
      const left = bits.and(items[index].rows);
      const nl = left.count();
      if (nl < minLeaf || s.n - nl < minLeaf) continue;
      const right = bits.andNot(items[index].rows);
      const gain = s.impurity - stats(left, target).impurity - stats(right, target).impurity;
      if (!best || gain > best.gain + 1e-12) best = { index, gain, left, right };
    }
    if (!best || best.gain < minGain * rootStats.impurity) {
      leaves.push(node);
      return node;
    }
    node.split = { item: best.index, label: items[best.index].label, gain: best.gain };
    node.yes = grow(best.left, depth + 1, [...path, { item: best.index, present: true, label: items[best.index].label }]);
    node.no = grow(best.right, depth + 1, [...path, { item: best.index, present: false, label: items[best.index].label }]);
    return node;
  };

  const root = grow(all, 0, []);
  return { root, leaves, baseline: rootStats.value, targetType: target.type };
}

/**
 * Leaves reached through at least two conditions whose outcome differs from
 * the baseline by more than either single condition's branch does — an
 * interaction path.
 */
export function interactionPaths(tree, { minDifference = 0.15 } = {}) {
  const out = [];
  const baseline = tree.baseline;
  const scale = tree.targetType === 'binary' ? 1 : Math.max(1e-9, Math.abs(baseline));
  for (const leaf of tree.leaves) {
    const conditions = leaf.path.filter((step) => step.present);
    if (conditions.length < 2) continue;
    const diff = (leaf.value - baseline) / scale;
    if (Math.abs(diff) < minDifference) continue;
    out.push({ conditions: leaf.path, n: leaf.n, value: leaf.value, baseline, relativeDifference: diff });
  }
  return out.sort((a, b) => Math.abs(b.relativeDifference) - Math.abs(a.relativeDifference));
}
