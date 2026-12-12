/**
 * FP-Growth frequent-itemset mining (Han, Pei & Yin 2000) and FP-Max style
 * maximal itemsets, for browser execution. Validated against
 * mlxtend.frequent_patterns.fpgrowth / fpmax (scripts/analysis/patterns.test.mjs).
 *
 * Transactions are arrays of item indices. The FP-tree compresses shared
 * prefixes so recurring combinations are counted without enumerating every
 * possible combination. Searches are bounded by minimum support, maximum
 * pattern length, an optional item-conflict constraint and an itemset budget;
 * anything cut short is reported in `truncated`.
 */

class FPNode {
  constructor(item, parent) {
    this.item = item;
    this.count = 0;
    this.parent = parent;
    this.children = new Map();
    this.next = null;
  }
}

class FPTree {
  constructor() {
    this.root = new FPNode(-1, null);
    this.heads = new Map();
    this.tails = new Map();
    this.counts = new Map();
  }

  /** Inserts an ordered path with a count. */
  insert(path, count) {
    let node = this.root;
    for (const item of path) {
      let child = node.children.get(item);
      if (!child) {
        child = new FPNode(item, node);
        node.children.set(item, child);
        if (this.tails.has(item)) this.tails.get(item).next = child;
        else this.heads.set(item, child);
        this.tails.set(item, child);
      }
      child.count += count;
      this.counts.set(item, (this.counts.get(item) || 0) + count);
      node = child;
    }
  }
}

/**
 * @param {ArrayLike<number>[]} transactions
 * @param {object} options
 * @param {number} options.minCount - minimum absolute support
 * @param {number} [options.maxLength=Infinity]
 * @param {number} [options.maxItemsets=Infinity]
 * @param {(a:number, b:number) => boolean} [options.conflicts] - items that may not co-occur in a pattern
 * @param {import('../core/context.js').ExecutionContext} [options.ctx]
 * @returns {{itemsets: {items:number[], count:number}[], truncated: boolean, reason?: string}}
 */
export function fpGrowth(transactions, options) {
  const { minCount, maxLength = Infinity, maxItemsets = Infinity, conflicts = null, ctx = null } = options;
  const support = new Map();
  for (const t of transactions) for (const item of t) support.set(item, (support.get(item) || 0) + 1);
  const frequent = [...support.entries()].filter(([, c]) => c >= minCount);
  // Global order: descending support, then ascending item index (deterministic).
  frequent.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const rankOf = new Map(frequent.map(([item], r) => [item, r]));

  const tree = new FPTree();
  for (const t of transactions) {
    const path = [];
    for (const item of t) if (rankOf.has(item)) path.push(item);
    if (!path.length) continue;
    path.sort((a, b) => rankOf.get(a) - rankOf.get(b));
    tree.insert(path, 1);
  }

  const itemsets = [];
  const state = { truncated: false, reason: undefined, steps: 0 };
  mine(tree, [], { minCount, maxLength, maxItemsets, conflicts, ctx, rankOf }, itemsets, state);
  for (const set of itemsets) set.items.sort((a, b) => a - b);
  return { itemsets, truncated: state.truncated, reason: state.reason };
}

function mine(tree, suffix, opts, out, state) {
  const { minCount, maxLength, maxItemsets, conflicts, ctx, rankOf } = opts;
  // Least frequent items first (bottom of the header table).
  const items = [...tree.counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => rankOf.get(b[0]) - rankOf.get(a[0]));
  for (const [item, count] of items) {
    if (state.truncated) return;
    if (conflicts && suffix.some((s) => conflicts(s, item))) continue;
    const pattern = [...suffix, item];
    out.push({ items: pattern, count });
    if (out.length >= maxItemsets) {
      state.truncated = true;
      state.reason = `Stopped after ${maxItemsets} combinations (itemset budget).`;
      return;
    }
    state.steps += 1;
    if (ctx && (state.steps & 255) === 0) {
      ctx.check();
      if (ctx.overBudget()) {
        state.truncated = true;
        state.reason = 'Stopped when the time budget ran out.';
        return;
      }
    }
    if (pattern.length >= maxLength) continue;

    // Conditional pattern base for `item`.
    const conditional = new FPTree();
    const baseCounts = new Map();
    const paths = [];
    for (let node = tree.heads.get(item); node; node = node.next) {
      const path = [];
      for (let p = node.parent; p && p.item !== -1; p = p.parent) path.push(p.item);
      if (!path.length) continue;
      path.reverse();
      paths.push([path, node.count]);
      for (const it of path) baseCounts.set(it, (baseCounts.get(it) || 0) + node.count);
    }
    if (!paths.length) continue;
    for (const [path, c] of paths) {
      const kept = path.filter((it) => baseCounts.get(it) >= minCount && !(conflicts && pattern.some((s) => conflicts(s, it))));
      if (kept.length) conditional.insert(kept, c);
    }
    if (conditional.counts.size) mine(conditional, pattern, opts, out, state);
  }
}

const keyOf = (items) => items.join(',');

/**
 * Maximal frequent itemsets: frequent itemsets with no frequent superset
 * (within `maxLength` and the conflict constraint), from a complete
 * FP-Growth result. Equivalent output to mlxtend fpmax when not truncated.
 * @param {{items:number[], count:number}[]} itemsets
 * @param {number[]} frequentItems - all frequent single items
 */
export function maximalItemsets(itemsets, frequentItems, { conflicts = null } = {}) {
  const present = new Set(itemsets.map((set) => keyOf(set.items)));
  const out = [];
  for (const set of itemsets) {
    const members = new Set(set.items);
    let maximal = true;
    for (const item of frequentItems) {
      if (members.has(item)) continue;
      if (conflicts && set.items.some((s) => conflicts(s, item))) continue;
      const extended = [...set.items, item].sort((a, b) => a - b);
      if (present.has(keyOf(extended))) {
        maximal = false;
        break;
      }
    }
    if (maximal) out.push(set);
  }
  return out;
}

/**
 * FP-Max: maximal frequent itemsets directly.
 * @returns {{itemsets: {items:number[], count:number}[], truncated: boolean, reason?: string, lengthBounded: boolean}}
 */
export function fpMax(transactions, options) {
  const all = fpGrowth(transactions, options);
  const singles = all.itemsets.filter((set) => set.items.length === 1).map((set) => set.items[0]);
  const maximal = maximalItemsets(all.itemsets, singles, options);
  return {
    itemsets: maximal,
    truncated: all.truncated,
    reason: all.reason,
    lengthBounded: Number.isFinite(options.maxLength) && maximal.some((set) => set.items.length === options.maxLength),
  };
}

/** Closed itemsets: no superset with the same support. */
export function closedItemsets(itemsets) {
  const byKey = new Map(itemsets.map((set) => [keyOf(set.items), set]));
  const singles = [...new Set(itemsets.flatMap((set) => set.items))];
  return itemsets.filter((set) => {
    const members = new Set(set.items);
    for (const item of singles) {
      if (members.has(item)) continue;
      const sup = byKey.get(keyOf([...set.items, item].sort((a, b) => a - b)));
      if (sup && sup.count === set.count) return false;
    }
    return true;
  });
}
