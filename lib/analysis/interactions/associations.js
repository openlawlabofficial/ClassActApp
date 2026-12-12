/**
 * Pairwise association screening across every eligible pair of variables,
 * choosing the appropriate test for each pair of types:
 *   numeric × numeric     Spearman ρ (Pearson r reported alongside)
 *   discrete × discrete   χ² test with Cramér's V (Fisher exact for sparse 2×2)
 *   numeric × discrete    Mann–Whitney (2 groups) or Kruskal–Wallis (>2), effect sizes
 * And interaction screening: pairs of factors that inform an outcome only
 * jointly (interaction information).
 */
import { chiSquareIndependence, fisherExact, kruskalWallis, mannWhitney, pearson, spearman } from '../stats/tests.js';
import { interactionInformation, mutualInformation } from '../stats/information.js';
import { discretise, sameFamily } from './variables.js';

function contingency(a, b) {
  const table = a.levels.map(() => new Array(b.levels.length).fill(0));
  for (let i = 0; i < a.codes.length; i += 1) {
    const x = a.codes[i];
    const y = b.codes[i];
    if (x >= 0 && y >= 0) table[x][y] += 1;
  }
  return table;
}

function groupsOf(numeric, discrete) {
  const groups = discrete.levels.map(() => []);
  for (let i = 0; i < numeric.values.length; i += 1) {
    const v = numeric.values[i];
    const g = discrete.codes[i];
    if (!Number.isNaN(v) && g >= 0) groups[g].push(v);
  }
  return groups;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length / 2;
  return s.length % 2 ? s[Math.floor(m)] : (s[m - 1] + s[m]) / 2;
};

/** Tests one pair of variables. Returns null when no valid test applies. */
export function testPair(a, b, { minGroupSize = 5 } = {}) {
  if (a.kind === 'numeric' && b.kind === 'numeric') {
    const s = spearman(Array.from(a.values, nanToNull), Array.from(b.values, nanToNull));
    if (s.r === null || s.n < 8) return null;
    const p = pearson(Array.from(a.values, nanToNull), Array.from(b.values, nanToNull));
    return { kind: 'correlation', test: 'spearman', statistic: s.r, p: s.p, effect: s.r, effectKind: 'r', n: s.n, ci: s.ci, pearson: p.r };
  }
  if (a.kind === 'discrete' && b.kind === 'discrete') {
    const table = contingency(a, b);
    const chi = chiSquareIndependence(table);
    if (chi.p === null || chi.n < 8) return null;
    let p = chi.p;
    let test = 'chi-square';
    let oddsRatio = null;
    if (table.length === 2 && table[0].length === 2) {
      const f = fisherExact(table[0][0], table[0][1], table[1][0], table[1][1]);
      oddsRatio = f.oddsRatio;
      if (!chi.valid) {
        p = f.p;
        test = 'fisher-exact';
      }
    }
    const mi = mutualInformation(a.codes, b.codes);
    return {
      kind: 'contingency', test, statistic: chi.chi2, df: chi.df, p, effect: chi.cramersV, effectKind: 'cramersV', n: chi.n,
      table, rowLevels: a.levels, colLevels: b.levels, valid: chi.valid || test === 'fisher-exact', oddsRatio, mutualInformation: mi.normalised,
    };
  }
  const [num, disc] = a.kind === 'numeric' ? [a, b] : [b, a];
  const groups = groupsOf(num, disc);
  const sized = groups.map((g, i) => ({ g, i })).filter(({ g }) => g.length >= minGroupSize);
  if (sized.length < 2) return null;
  const summaries = sized.map(({ g, i }) => ({ level: disc.levels[i], n: g.length, median: median(g), mean: g.reduce((s, v) => s + v, 0) / g.length }));
  if (sized.length === 2) {
    const mw = mannWhitney(sized[0].g, sized[1].g);
    return { kind: 'group-difference', test: 'mann-whitney', statistic: mw.u, p: mw.p, effect: mw.effect, effectKind: 'delta', n: mw.n1 + mw.n2, groups: summaries, numeric: num.key, grouping: disc.key };
  }
  const kw = kruskalWallis(sized.map(({ g }) => g));
  return { kind: 'group-difference', test: 'kruskal-wallis', statistic: kw.h, df: kw.df, p: kw.p, effect: kw.epsilonSquared, effectKind: 'epsilonSquared', n: kw.n, groups: summaries, numeric: num.key, grouping: disc.key };
}

const nanToNull = (v) => (Number.isNaN(v) ? null : v);

/**
 * Screens all eligible pairs.
 * @param {object[]} vars - from buildVariables
 * @param {object} [options]
 * @param {number} [options.maxPairs=Infinity]
 * @param {(a:object,b:object)=>boolean} [options.pairFilter]
 * @param {import('../core/context.js').ExecutionContext} [options.ctx]
 */
export function screenAssociations(vars, options = {}) {
  const { maxPairs = Infinity, pairFilter = null, ctx = null } = options;
  const results = [];
  let tested = 0;
  let truncated = false;
  outer: for (let i = 0; i < vars.length; i += 1) {
    for (let j = i + 1; j < vars.length; j += 1) {
      const a = vars[i];
      const b = vars[j];
      if (sameFamily(a, b)) continue;
      if (pairFilter && !pairFilter(a, b)) continue;
      if (tested >= maxPairs) {
        truncated = true;
        break outer;
      }
      tested += 1;
      if (ctx && (tested & 31) === 0) {
        ctx.check();
        if (ctx.overBudget()) {
          truncated = true;
          break outer;
        }
      }
      const result = testPair(a, b, options);
      if (result) results.push({ ...result, variables: [a.key, b.key], labels: [a.label, b.label], fields: [a.field, b.field] });
    }
  }
  return { associations: results, tested, truncated };
}

/**
 * Finds factor pairs that inform a discrete target jointly beyond their
 * separate contributions (positive interaction information).
 * @param {object[]} vars
 * @param {object} target - a discrete variable (numeric targets should be discretised first)
 */
export function screenInteractions(vars, target, options = {}) {
  const { maxPairs = 400, minCell = 5, ctx = null, offset = 0 } = options;
  // Low-cardinality factors first: their joint cells are best populated.
  const factors = vars
    .filter((v) => v.key !== target.key && !sameFamily(v, target))
    .map((v) => (v.kind === 'numeric' ? discretise(v, 3) : v))
    .filter(Boolean)
    .sort((x, y) => x.levels.length - y.levels.length || x.key.localeCompare(y.key));
  const pairs = [];
  for (let i = 0; i < factors.length; i += 1) {
    for (let j = i + 1; j < factors.length; j += 1) if (!sameFamily(factors[i], factors[j])) pairs.push([factors[i], factors[j]]);
  }
  // Successive calls with increasing `offset` walk through every pair in blocks.
  const count = Math.min(maxPairs, pairs.length);
  const start = pairs.length ? offset % pairs.length : 0;
  const block = Array.from({ length: count }, (_, k) => pairs[(start + k) % pairs.length]);
  const out = [];
  let tested = 0;
  const truncated = pairs.length > count;
  for (const [a, b] of block) {
    {
      tested += 1;
      if (ctx && (tested & 15) === 0) ctx.check();
      const ii = interactionInformation(a.codes, b.codes, target.codes);
      if (ii.synergy <= 0) continue;
      // Cell table: outcome distribution for each combination of A and B.
      const cells = new Map();
      for (let r = 0; r < target.codes.length; r += 1) {
        const x = a.codes[r];
        const y = b.codes[r];
        const t = target.codes[r];
        if (x < 0 || y < 0 || t < 0) continue;
        const key = `${x},${y}`;
        if (!cells.has(key)) cells.set(key, { a: a.levels[x], b: b.levels[y], n: 0, counts: new Array(target.levels.length).fill(0) });
        const cell = cells.get(key);
        cell.n += 1;
        cell.counts[t] += 1;
      }
      const table = [...cells.values()].filter((cell) => cell.n >= minCell);
      if (table.length < 3) continue;
      const singleMax = Math.max(ii.miA, ii.miB);
      out.push({
        variables: [a.key, b.key],
        labels: [a.label, b.label],
        fields: [a.field, b.field],
        target: target.key,
        targetLabel: target.label,
        targetLevels: target.levels,
        synergy: ii.synergy,
        jointMI: ii.jointMI,
        miA: ii.miA,
        miB: ii.miB,
        targetEntropy: ii.targetEntropy,
        // Share of what the pair explains that neither factor explains alone.
        jointGain: ii.jointMI > 0 ? (ii.jointMI - singleMax) / ii.jointMI : 0,
        explained: ii.targetEntropy > 0 ? ii.jointMI / ii.targetEntropy : 0,
        p: ii.p,
        n: ii.n,
        cells: table.sort((x, y) => (String(x.a) + String(x.b)).localeCompare(String(y.a) + String(y.b))),
      });
    }
  }
  out.sort((x, y) => y.synergy - x.synergy || x.variables.join().localeCompare(y.variables.join()));
  return { interactions: out, tested, truncated, totalPairs: pairs.length, nextOffset: start + count };
}
