/**
 * Association rules A ⇒ C from frequent itemsets, with the measures used by
 * mlxtend.frequent_patterns.association_rules: support, confidence, lift,
 * leverage, conviction, Zhang's metric, Jaccard, certainty and Kulczynski.
 * A Fisher exact test on the 2×2 table gives each rule a p-value so the
 * discovery engine can control the false discovery rate.
 *
 * Rules describe co-occurrence, never causation.
 */
import { fisherExact } from '../stats/tests.js';

const keyOf = (items) => items.join(',');

function* subsets(items, maxSize) {
  const n = items.length;
  for (let mask = 1; mask < (1 << n) - 1; mask += 1) {
    const sub = [];
    for (let i = 0; i < n; i += 1) if (mask & (1 << i)) sub.push(items[i]);
    if (sub.length <= maxSize) yield sub;
  }
}

/**
 * @param {{items:number[], count:number}[]} itemsets - complete frequent itemsets (all subsets present)
 * @param {number} n - number of transactions
 * @param {object} [options]
 * @param {number} [options.minConfidence=0]
 * @param {number} [options.minLift=0]
 * @param {number} [options.maxConsequent=1] - largest consequent size
 * @param {(itemIndex:number) => boolean} [options.consequentFilter]
 * @param {boolean} [options.pValues=true]
 * @param {number} [options.maxRules=Infinity]
 */
export function associationRules(itemsets, n, options = {}) {
  const {
    minConfidence = 0, minLift = 0, maxConsequent = 1, consequentFilter = null, pValues = true, maxRules = Infinity,
  } = options;
  const supportOf = new Map(itemsets.map((set) => [keyOf(set.items), set.count]));
  const rules = [];
  let truncated = false;
  for (const set of itemsets) {
    if (set.items.length < 2) continue;
    for (const consequent of subsets(set.items, maxConsequent)) {
      if (consequentFilter && !consequent.every(consequentFilter)) continue;
      const cSet = new Set(consequent);
      const antecedent = set.items.filter((item) => !cSet.has(item));
      const countA = supportOf.get(keyOf(antecedent));
      const countC = supportOf.get(keyOf(consequent));
      if (countA === undefined || countC === undefined) continue;
      const rule = ruleMeasures(antecedent, consequent, set.count, countA, countC, n);
      if (rule.confidence < minConfidence || rule.lift < minLift) continue;
      if (pValues) {
        const a = set.count;
        const b = countA - set.count;
        const c = countC - set.count;
        const d = n - countA - countC + set.count;
        rule.p = fisherExact(a, b, c, d).p;
      }
      rules.push(rule);
      if (rules.length >= maxRules) {
        truncated = true;
        break;
      }
    }
    if (truncated) break;
  }
  return { rules, truncated };
}

/** Rule measures from absolute counts. */
export function ruleMeasures(antecedent, consequent, countAC, countA, countC, n) {
  const sAC = countAC / n;
  const sA = countA / n;
  const sC = countC / n;
  const confidence = countA ? countAC / countA : 0;
  const lift = sC ? confidence / sC : 0;
  const leverage = sAC - sA * sC;
  const conviction = confidence >= 1 ? Infinity : (1 - sC) / (1 - confidence);
  const zDenom = Math.max(sAC * (1 - sA), sA * (sC - sAC));
  const zhang = zDenom === 0 ? 0 : leverage / zDenom;
  const jaccard = sAC / (sA + sC - sAC);
  const certainty = sC >= 1 ? 0 : confidence > sC ? (confidence - sC) / (1 - sC) : sC ? (confidence - sC) / sC : 0;
  const kulczynski = 0.5 * (countA ? countAC / countA : 0) + 0.5 * (countC ? countAC / countC : 0);
  return {
    antecedent,
    consequent,
    count: countAC,
    antecedentCount: countA,
    consequentCount: countC,
    support: sAC,
    antecedentSupport: sA,
    consequentSupport: sC,
    confidence,
    lift,
    leverage,
    conviction,
    zhang,
    jaccard,
    certainty,
    kulczynski,
  };
}
