/**
 * Subgroup discovery: searches for combinations of characteristics whose
 * participants are statistically distinctive on a target — a binary outcome
 * (e.g. reported injury) or a numeric one (e.g. claimed damages).
 *
 * Strategies (as in pysubgroup):
 *   beam        keeps the `beamWidth` best descriptions per level and refines them
 *   exhaustive  depth-first over all combinations up to `depth`, pruned with
 *               optimistic estimates (exact top-k; validated against
 *               pysubgroup.SimpleDFS in scripts/analysis/subgroups.test.mjs)
 *
 * Quality functions:
 *   wracc   (n_sg/N)^a · (p_sg − p_0)            binary target (a = 1: WRAcc)
 *   mean    (n_sg/N)^a · (mean_sg − mean_0)      numeric target
 * With `direction: 'both'` the absolute value is used so unusually low
 * groups are found as well as unusually high ones.
 */
import { BitSet } from '../core/bitset.js';

/**
 * @typedef {{type:'binary', positives: BitSet} | {type:'numeric', values: Float64Array}} SubgroupTarget
 */

function makeEvaluator(target, n, a) {
  if (target.type === 'binary') {
    const totalPos = target.positives.count();
    const p0 = totalPos / n;
    return {
      p0,
      evaluate(bits, count) {
        const tp = bits.andCount(target.positives);
        const share = count / n;
        const p = count ? tp / count : 0;
        return { quality: share ** a * (p - p0), stat: p, tp };
      },
      // Best achievable by any refinement: keep only the positives.
      optimistic(bits, count, info, direction) {
        const tp = info.tp;
        const up = tp ? (tp / n) ** a * (1 - p0) : 0;
        if (direction === 'positive') return up;
        const negatives = count - tp;
        const down = negatives ? (negatives / n) ** a * p0 : 0;
        return Math.max(up, down);
      },
    };
  }
  const { values } = target;
  let sum = 0;
  let m = 0;
  for (let i = 0; i < n; i += 1) {
    if (!Number.isNaN(values[i])) {
      sum += values[i];
      m += 1;
    }
  }
  const mean0 = m ? sum / m : 0;
  return {
    mean0,
    evaluate(bits, count) {
      let s = 0;
      let k = 0;
      let posDev = 0;
      let negDev = 0;
      for (const r of bits.toArray()) {
        const v = values[r];
        if (Number.isNaN(v)) continue;
        s += v;
        k += 1;
        if (v > mean0) posDev += v - mean0;
        else negDev += mean0 - v;
      }
      const mean = k ? s / k : mean0;
      return { quality: (k / n) ** a * (mean - mean0), stat: mean, k, posDev, negDev };
    },
    optimistic(bits, count, info, direction) {
      // For a = 1 the best refinement keeps exactly the rows above the mean.
      const up = info.posDev / n;
      if (direction === 'positive') return up;
      return Math.max(up, info.negDev / n);
    },
  };
}

/**
 * @param {{items: object[], rowCount: number}} itemization
 * @param {SubgroupTarget} target
 * @param {object} [options]
 * @param {'beam'|'exhaustive'} [options.strategy='beam']
 * @param {number} [options.depth=3]
 * @param {number} [options.beamWidth=20]
 * @param {number} [options.resultSize=10]
 * @param {number} [options.minCount=5] - smallest subgroup reported
 * @param {number} [options.a=1] - generality exponent
 * @param {'positive'|'negative'|'both'} [options.direction='both']
 * @param {number[]} [options.candidateItems] - item indices to use (default all)
 * @param {(a:object, b:object) => boolean} [options.conflicts]
 * @param {number[]} [options.baseItems] - items every subgroup must contain
 * @param {import('../core/context.js').ExecutionContext} [options.ctx]
 */
export function discoverSubgroups(itemization, target, options = {}) {
  const {
    strategy = 'beam', depth = 3, beamWidth = 20, resultSize = 10, minCount = 5, a = 1,
    direction = 'both', conflicts = null, baseItems = [], ctx = null,
  } = options;
  const n = itemization.rowCount;
  const { items } = itemization;
  const evaluator = makeEvaluator(target, n, a);
  const candidates = (options.candidateItems || items.map((item) => item.index))
    .filter((index) => !baseItems.includes(index))
    .sort((x, y) => x - y);
  const score = (quality) => (direction === 'both' ? Math.abs(quality) : direction === 'negative' ? -quality : quality);
  const conflictsWith = (description, index) => description.some((d) => d === index || (conflicts && conflicts(items[d], items[index])));

  const results = [];
  const seen = new Set();
  let evaluated = 0;
  let truncated = false;
  const threshold = () => (results.length >= resultSize ? score(results[results.length - 1].quality) : -Infinity);
  const offer = (entry) => {
    if (entry.count < minCount || entry.count === n) return;
    if (results.length >= resultSize && score(entry.quality) <= threshold()) return;
    results.push(entry);
    results.sort((x, y) => score(y.quality) - score(x.quality) || x.key.localeCompare(y.key));
    if (results.length > resultSize) results.pop();
  };

  const baseBits = baseItems.length
    ? baseItems.slice(1).reduce((bits, index) => bits.and(items[index].rows), items[baseItems[0]].rows)
    : BitSet.full(n);
  const evaluate = (description, bits) => {
    evaluated += 1;
    const count = bits.count();
    const info = evaluator.evaluate(bits, count);
    const all = [...baseItems, ...description].sort((x, y) => x - y);
    return { items: all, key: all.join(','), count, quality: info.quality, stat: info.stat, info, bits };
  };

  const checkBudget = () => {
    if (!ctx) return false;
    if ((evaluated & 127) === 0) {
      ctx.check();
      if (ctx.overBudget()) {
        truncated = true;
        return true;
      }
    }
    return false;
  };

  if (strategy === 'exhaustive') {
    const dfs = (description, bits, start) => {
      for (let c = start; c < candidates.length && !truncated; c += 1) {
        const index = candidates[c];
        if (conflictsWith([...baseItems, ...description], index)) continue;
        const nextBits = bits.and(items[index].rows);
        const entry = evaluate([...description, index], nextBits);
        if (entry.count < minCount) continue;
        offer(entry);
        if (checkBudget()) return;
        if (description.length + 1 < depth) {
          const bound = evaluator.optimistic(nextBits, entry.count, entry.info, direction);
          // Optimistic estimates are only valid bounds for a = 1.
          if (a === 1 && results.length >= resultSize && bound <= threshold()) continue;
          dfs([...description, index], nextBits, c + 1);
        }
      }
    };
    dfs([], baseBits, 0);
  } else {
    let beam = [{ description: [], bits: baseBits }];
    for (let level = 0; level < depth && beam.length && !truncated; level += 1) {
      const next = [];
      for (const { description, bits } of beam) {
        for (const index of candidates) {
          if (conflictsWith([...baseItems, ...description], index)) continue;
          const desc = [...description, index].sort((x, y) => x - y);
          const key = desc.join(',');
          if (seen.has(key)) continue;
          seen.add(key);
          const entry = evaluate(desc, bits.and(items[index].rows));
          if (entry.count < minCount) continue;
          offer(entry);
          next.push({ description: desc, bits: entry.bits, score: score(entry.quality), key });
          if (checkBudget()) break;
        }
        if (truncated) break;
      }
      next.sort((x, y) => y.score - x.score || x.key.localeCompare(y.key));
      beam = next.slice(0, beamWidth);
    }
  }

  return {
    subgroups: results.map(({ items: its, count, quality, stat, bits }) => ({ items: its, count, quality, stat, rows: bits })),
    baseline: target.type === 'binary' ? evaluator.p0 : evaluator.mean0,
    evaluated,
    truncated,
    strategy,
  };
}
