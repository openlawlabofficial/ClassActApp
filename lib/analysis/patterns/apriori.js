/**
 * Apriori frequent-itemset mining (Agrawal & Srikant 1994) over vertical bit
 * sets. Kept as a reference implementation and cross-check for FP-Growth;
 * results are identical. Validated against mlxtend.frequent_patterns.apriori.
 */
import { BitSet } from '../core/bitset.js';

/**
 * @param {ArrayLike<number>[]} transactions
 * @param {object} options - same as fpGrowth
 */
export function apriori(transactions, options) {
  const { minCount, maxLength = Infinity, maxItemsets = Infinity, conflicts = null, ctx = null } = options;
  const n = transactions.length;
  const vertical = new Map();
  transactions.forEach((t, r) => {
    for (const item of t) {
      if (!vertical.has(item)) vertical.set(item, new BitSet(n));
      vertical.get(item).add(r);
    }
  });
  const out = [];
  let level = [];
  for (const [item, bits] of [...vertical.entries()].sort((a, b) => a[0] - b[0])) {
    const count = bits.count();
    if (count >= minCount) level.push({ items: [item], bits, count });
  }
  out.push(...level.map(({ items, count }) => ({ items, count })));
  let truncated = false;
  let reason;
  let k = 1;
  while (level.length && k < maxLength && !truncated) {
    const prev = new Set(level.map((set) => set.items.join(',')));
    const next = [];
    for (let i = 0; i < level.length && !truncated; i += 1) {
      for (let j = i + 1; j < level.length; j += 1) {
        const a = level[i].items;
        const b = level[j].items;
        // Join sets sharing the first k-1 items.
        let samePrefix = true;
        for (let p = 0; p < k - 1; p += 1) if (a[p] !== b[p]) { samePrefix = false; break; }
        if (!samePrefix) break;
        const last = b[k - 1];
        if (conflicts && a.some((x) => conflicts(x, last))) continue;
        const candidate = [...a, last];
        // Prune: every k-subset must be frequent.
        let ok = true;
        for (let drop = 0; drop < candidate.length - 2 && ok; drop += 1) {
          const subset = candidate.filter((_, idx) => idx !== drop);
          if (!prev.has(subset.join(','))) ok = false;
        }
        if (!ok) continue;
        const bits = level[i].bits.and(level[j].bits);
        const count = bits.count();
        if (count >= minCount) {
          next.push({ items: candidate, bits, count });
          if (out.length + next.length >= maxItemsets) {
            truncated = true;
            reason = `Stopped after ${maxItemsets} combinations (itemset budget).`;
            break;
          }
        }
      }
      if (ctx) {
        ctx.check();
        if (ctx.overBudget()) {
          truncated = true;
          reason = 'Stopped when the time budget ran out.';
        }
      }
    }
    out.push(...next.map(({ items, count }) => ({ items, count })));
    level = next;
    k += 1;
  }
  return { itemsets: out, truncated, reason };
}
