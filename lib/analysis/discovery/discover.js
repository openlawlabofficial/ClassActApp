/**
 * Explore: automatic discovery. Runs every candidate generator over the
 * eligible characteristics within the computational budget, controls the
 * false discovery rate across everything tested, checks the strongest
 * candidates for replication, scores each finding on several independent
 * dimensions and returns a diverse feed.
 *
 * Each refresh is a numbered round. The round varies parameters (support
 * thresholds, numeric binning, outcome targets, clustering settings) on a
 * fixed schedule and has its own seed (`<request seed>/feed/<round>`), from
 * which the feed is drawn: findings are sampled in proportion to their
 * scores into fixed shares of key figures, breakdowns, timelines,
 * distributions, connections and groups (FEED_MIX), so every round has a
 * similar mix while the particular findings change. The same seed, round and
 * history always give the same feed.
 *
 * Findings shown in recent rounds are less likely to be drawn again, but are
 * not excluded: simple statistics in particular come back after a round or
 * two. Only dismissed findings are never shown again.
 */
import { benjaminiHochberg } from '../stats/multiple.js';
import { createRng } from '../core/random.js';
import { splitHalf } from '../stats/resampling.js';
import { priorityBoost } from '../data/directives.js';
import { prepare } from '../operations/prepare.js';
import { GENERATORS } from './generators.js';
import { assessEvidence, findingSimilarity, normalisedEffect, serialiseFinding } from './finding.js';

/** Parameter schedule for successive refresh rounds. */
export function roundVariant(round, budget) {
  const supports = [1, 0.75, 1.5, 0.6, 1.25];
  const bins = [3, 4, 5, 3, 4];
  const clusterShares = [0.03, 0.05, 0.02, 0.08, 0.04];
  const selections = ['eom', 'eom', 'leaf', 'eom', 'leaf'];
  const intervals = [null, null, 'week', 'quarter', null];
  const k = round % supports.length;
  return {
    minSupport: Math.min(0.5, Math.max(0.02, budget.minSupport * supports[k])),
    numericBins: bins[k],
    minClusterShare: clusterShares[k],
    selection: selections[k],
    interval: intervals[k],
  };
}

const TIER_FACTOR = { robust: 1.15, supported: 1, lead: 0.75, limited: 0.5 };

/** Plain descriptive findings about one characteristic: shares, breakdowns, medians, distributions. */
export const SIMPLE_KINDS = new Set(['share', 'breakdown', 'average', 'distribution']);
/** Share of the feed reserved for simple findings; connections, groupings and trends fill the rest. */
export const SIMPLE_SHARE = 0.6;

/**
 * How each part of the feed divides among the ways findings are shown, so a
 * refresh keeps a mix of key figures, pie charts, line charts and
 * connections instead of drifting toward whichever kind has most candidates.
 * Places a group cannot fill go to the other groups.
 */
export const FEED_MIX = {
  simple: { figure: 0.4, breakdown: 0.3, timeline: 0.2, spread: 0.1 },
  other: { connection: 0.7, timeline: 0.15, groups: 0.15 },
};

/** Where a finding sits in FEED_MIX: what it looks like in the feed. */
export function displayGroup(finding) {
  const aspect = finding.subject?.aspect;
  switch (finding.kind) {
    case 'share':
    case 'average':
      return 'figure';
    case 'distribution':
      return aspect === 'dominant' || aspect === 'missing' ? 'figure' : 'spread';
    case 'breakdown':
      return aspect === 'over-time' || aspect === 'over-time-by' ? 'timeline' : 'breakdown';
    case 'trend':
    case 'change-point':
    case 'unusual-period':
    case 'event':
    case 'shared-period':
      return 'timeline';
    case 'cluster':
    case 'clusters':
    case 'similarity':
    case 'anomaly':
      return 'groups';
    default:
      return 'connection';
  }
}

/**
 * Memory of earlier rounds. A finding shown `age` rounds ago counts
 * REPEAT_DECAY^(age − 1) against itself and findings like it; after
 * MEMORY_ROUNDS rounds it no longer counts. Simple statistics are held back
 * less than connections, so the key figures return sooner.
 */
const MEMORY_ROUNDS = 6;
const REPEAT_DECAY = 0.6;
const REPEAT_PENALTY = { simple: 0.7, other: 0.85 };
/** Age assumed for history entries recorded before rounds were stored. */
const LEGACY_AGE = 4;
/** Scores are raised to this power before sampling: higher favours the strongest findings more. */
const SHARPNESS = 3;
/** Each finding of a kind already drawn in a group multiplies that kind’s chance by this. */
const KIND_REPEAT = 0.35;

/**
 * @param {object} dataset
 * @param {object} request
 * @param {object} [request.population]
 * @param {object} [request.directives]
 * @param {object} [request.history] - { round, seen: [], saved: [], dismissed: [] } of {id, kind, fields}
 * @param {string[]} [request.generators] - restrict to these generator keys
 * @param {number} [request.maxFindings]
 * @param {number} [request.simpleShare] - share of the feed for simple findings (default SIMPLE_SHARE)
 * @param {import('../core/context.js').ExecutionContext} ctx
 */
export async function discover(dataset, request, ctx) {
  const history = request.history || {};
  const round = Number.isInteger(history.round) ? history.round : 0;
  const budget = ctx.budget;
  const prepared = prepare(dataset, request, ctx, { roles: ['attribute', 'process'] });
  const dismissedIds = new Set((history.dismissed || []).map((f) => f.id));
  const explored = new Map();
  for (const f of [...(history.seen || []), ...(history.saved || [])]) for (const key of f.fields || []) explored.set(key, (explored.get(key) || 0) + 1);
  const weights = new Map([...prepared.resolved.priority.entries()].filter(([, w]) => w > 0));

  // Preliminary exploration on a sample for very large populations.
  let genRows = prepared.rows;
  let holdout = null;
  if (prepared.n > budget.explorationSampleRows) {
    const picks = ctx.rng('exploration-sample').sampleIndices(prepared.n, budget.explorationSampleRows);
    const pickSet = new Set(picks);
    genRows = picks.map((p) => prepared.rows[p]);
    holdout = prepared.rows.filter((_, p) => !pickSet.has(p));
    ctx.limit('sampled', `Exploration used a random sample of ${genRows.length} of ${prepared.n} participants; findings were then checked on the remaining ${holdout.length}.`, { rows: genRows.length, of: prepared.n });
  }
  const gPrepared = genRows === prepared.rows ? prepared : prepare(dataset, { ...request, population: { rowIds: genRows.map((r) => dataset.rowIds[r]) } }, ctx, { roles: ['attribute', 'process'] });

  const g = {
    ctx,
    budget,
    dataset,
    prepared: gPrepared,
    rows: gPrepared.rows,
    n: gPrepared.n,
    // The whole scoped population. Searches for relationships may use the
    // exploration sample, but descriptive counts, shares and totals must
    // describe every participant in scope (summaries.js).
    scopeRows: prepared.rows,
    fields: gPrepared.fields,
    fieldByKey: gPrepared.fieldByKey,
    resolved: gPrepared.resolved,
    cache: ctx.cache,
    round,
    variant: roundVariant(round, budget),
    explored,
    weights: weights.size ? weights : undefined,
    stats: { tests: 0 },
  };

  const generators = GENERATORS.filter((gen) => !request.generators || request.generators.includes(gen.key));
  const candidates = [];
  const ran = [];
  let position = 0;
  const totalWeight = generators.reduce((s, gen) => s + gen.weight, 0);
  for (const gen of generators) {
    const from = position / totalWeight;
    position += gen.weight;
    if (ctx.overBudget()) {
      ctx.limit('truncated', `Skipped ${gen.key} because the time budget ran out; refresh or use deep mode to include it.`, { stage: gen.key });
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const found = await ctx.stage(`Exploring: ${gen.key}`, from * 0.8, (position / totalWeight) * 0.8, async (stage) => {
      await stage.yieldNow(0);
      try {
        return gen.run({ ...g, ctx: stage });
      } catch (error) {
        if (error?.code === 'cancelled') throw error;
        ctx.warn(`The ${gen.key} search failed and was skipped: ${error.message}`);
        return [];
      }
    });
    ran.push({ key: gen.key, candidates: found.length });
    for (const finding of found) finding.generator = gen.key;
    candidates.push(...found);
  }

  // Field families make near-duplicates (same source field) recognisable.
  const familyOf = (key) => {
    const field = g.fieldByKey.get(key.split('∋')[0]);
    return field ? field.family || field.key : key;
  };
  for (const finding of candidates) finding.families = [...new Set(finding.fields.map(familyOf))];
  const withFamilies = (list) => (list || []).map((f) => ({ ...f, families: f.families || [...new Set((f.fields || []).map(familyOf))] }));

  // Multiple-comparison control across everything tested in this run.
  const withP = candidates.filter((f) => typeof f.test?.p === 'number');
  const extraTests = Math.max(0, g.stats.tests - withP.length);
  const q = benjaminiHochberg([...withP.map((f) => f.test.p), ...new Array(extraTests).fill(1)]);
  withP.forEach((f, i) => { f.q = q[i]; });
  const totalTests = withP.length + extraTests;

  // Replication: both halves of a random split (or the held-out remainder).
  await ctx.stage('Checking robustness', 0.8, 0.95, async (stage) => {
    const halves = splitHalf(prepared.rows, ctx.rng('replication'));
    const ordered = candidates
      .filter((f) => f.recheck && typeof f.q === 'number' && f.q < 0.05)
      .sort((a, b) => a.q - b.q)
      .slice(0, budget.maxFindings * 3);
    for (let k = 0; k < ordered.length; k += 1) {
      const finding = ordered[k];
      if (stage.overBudget()) {
        ctx.limit('truncated', 'Robustness checks stopped when the time budget ran out; some supported findings were not checked for replication.', { stage: 'replication' });
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      await stage.yieldNow();
      stage.progress(k / ordered.length, 'Checking robustness');
      const direction = Math.sign(directionOf(finding.test));
      const checks = (holdout && holdout.length >= 30 ? [holdout] : [halves.discovery, halves.validation]).map((part) => {
        try {
          return finding.recheck(part);
        } catch {
          return null;
        }
      });
      const replicated = checks.every((c) => c && typeof c.p === 'number' && c.p < 0.05 && Math.sign(directionOf({ effect: c.effect, effectKind: finding.test.effectKind })) === direction);
      finding.replication = {
        method: holdout && holdout.length >= 30 ? 'held-out participants' : 'split-half',
        halves: checks.map((c) => (c ? { p: c.p, effect: c.effect } : null)),
        replicated,
      };
    }
  });

  // Evidence, scores, novelty, ranking.
  const priority = prepared.resolved.priority;
  const maxPriority = Math.max(1, ...priority.values());
  const fieldCompleteness = new Map(prepared.quality.perField.map((f) => [f.field, f.completeness]));
  const memory = withFamilies(recentMemory(history, round));
  const shownIn = new Map(memory.map((ref) => [ref.id, ref.age]));
  const dismissed = withFamilies(history.dismissed);
  const scored = [];
  let excluded = 0;
  for (const finding of candidates) {
    if (dismissedIds.has(finding.id) && !request.includeSeen) {
      excluded += 1;
      continue;
    }
    const completeness = finding.fields.length ? Math.min(...finding.fields.map((k) => fieldCompleteness.get(k) ?? 1)) : prepared.quality.overallCompleteness;
    finding.evidence = assessEvidence(finding, {
      q: finding.q ?? null,
      replication: finding.replication || null,
      stability: finding.stability ?? null,
      completeness,
      tests: totalTests,
    });
    const reliability = finding.fields.some((k) => g.fieldByKey.get(k)?.reliability === 'low') ? 0.85 : 1;
    const novelty = noveltyOf(finding, memory, dismissed);
    const relevance = priorityBoost(finding.fields, priority) / maxPriority;
    const requiredHit = prepared.resolved.required.length
      ? prepared.resolved.required.every((req) => finding.fields.includes(req.field))
      : true;
    const scores = {
      coverage: Math.min(1, finding.coverage?.share ?? 0),
      distinctiveness: typeof finding.q === 'number' ? Math.min(1, -Math.log10(Math.max(finding.q, 1e-12)) / 8) : 0.15,
      effect: normalisedEffect(finding.test?.effectKind, finding.test?.effect),
      stability: finding.replication ? (finding.replication.replicated ? 1 : 0.3) : finding.stability ?? 0.4,
      complexity: Math.min(1, (finding.complexity - 1) / 3),
      usefulness: finding.usefulness ?? 0.5,
      dataQuality: (0.5 + 0.5 * completeness) * reliability,
      novelty,
      relevance: requiredHit ? 0.5 + 0.5 * relevance : 0.25,
    };
    const base = 0.2 * scores.coverage + 0.2 * scores.distinctiveness + 0.2 * scores.effect + 0.12 * scores.stability + 0.13 * scores.complexity + 0.15 * scores.usefulness;
    scores.total = base * scores.dataQuality * (0.15 + 0.85 * scores.novelty) * (0.5 + scores.relevance) * TIER_FACTOR[finding.evidence.tier];
    finding.scores = scores;
    scored.push(finding);
  }

  const maxFindings = request.maxFindings ?? budget.maxFindings;
  const feedSeed = `${ctx.seed}/feed/${round}`;
  const focus = new Set([...priority].filter(([, weight]) => weight > 1).map(([key]) => familyOf(key)));
  const selected = selectFeed(scored, maxFindings, request.simpleShare ?? SIMPLE_SHARE, ctx.rng(`feed/${round}`), { focus });
  const unseen = scored.filter((f) => !shownIn.has(f.id));
  const repeated = selected.filter((f) => shownIn.has(f.id)).length;
  ctx.progress(1, 'Done');
  return {
    findings: selected.map(serialiseFinding),
    feed: {
      round,
      nextRound: round + 1,
      seed: feedSeed,
      variant: g.variant,
      generated: candidates.length,
      excludedAsDismissed: excluded,
      repeated,
      remaining: Math.max(0, scored.length - selected.length),
      unseen: Math.max(0, unseen.length - (selected.length - repeated)),
      exhausted: unseen.length - (selected.length - repeated) < 3,
      generators: ran,
      testsPerformed: totalTests,
    },
    population: { count: prepared.n, total: dataset.rowCount },
    fields: { used: prepared.fields.map((f) => f.key), excluded: prepared.resolved.excluded },
    dataQuality: summariseQuality(prepared.quality),
  };
}

function directionOf(test) {
  if (!test || test.effect === null || test.effect === undefined) return 1;
  if (test.effectKind === 'lift' || test.effectKind === 'oddsRatio') return test.effect >= 1 ? 1 : -1;
  return test.effect >= 0 ? 1 : -1;
}

/**
 * Findings from earlier rounds that still count against repetition, newest
 * first, each with its age in rounds and the weight it carries.
 */
function recentMemory(history, round) {
  const byId = new Map();
  for (const ref of [...(history.saved || []), ...(history.seen || [])]) {
    const shown = Number.isInteger(ref.round) ? ref.round : round - LEGACY_AGE;
    const age = Math.max(1, round - shown);
    if (age > MEMORY_ROUNDS) continue;
    const previous = byId.get(ref.id);
    if (!previous || age < previous.age) byId.set(ref.id, { ...ref, age, weight: REPEAT_DECAY ** (age - 1) });
  }
  return [...byId.values()].sort((a, b) => a.age - b.age).slice(0, 400);
}

/**
 * 1 for a finding unlike anything shown recently, lower for one shown again
 * (by REPEAT_PENALTY) and, much less, for one like something shown (the
 * similarity is squared, so a different kind of finding about the same
 * characteristic is hardly held back), and lower still for one like a
 * dismissed finding.
 */
function noveltyOf(finding, memory, dismissed) {
  let echo = 0;
  for (const other of memory) echo = Math.max(echo, findingSimilarity(finding, other) ** 2 * other.weight);
  let maxDismissed = 0;
  for (const other of dismissed) maxDismissed = Math.max(maxDismissed, findingSimilarity(finding, other));
  const penalty = SIMPLE_KINDS.has(finding.kind) ? REPEAT_PENALTY.simple : REPEAT_PENALTY.other;
  return Math.max(0, Math.min(1 - penalty * echo, 1 - maxDismissed));
}

const byScore = (a, b) => b.scores.total - a.scores.total || a.id.localeCompare(b.id);

/**
 * Divides `slots` places among groups in proportion to their weights
 * (Sainte-Laguë), never giving a group more places than it has findings.
 */
export function apportion(slots, weights, available) {
  const quota = Object.fromEntries(Object.keys(weights).map((key) => [key, 0]));
  for (let n = 0; n < slots; n += 1) {
    let best = null;
    let bestValue = 0;
    for (const [key, weight] of Object.entries(weights)) {
      if (quota[key] >= (available[key] || 0)) continue;
      const value = weight / (2 * quota[key] + 1);
      if (value > bestValue) {
        bestValue = value;
        best = key;
      }
    }
    if (!best) break;
    quota[best] += 1;
  }
  return quota;
}

/** Similarity of two findings, leaving out the characteristics the person asked to focus on. */
function themeSimilarity(a, b, focus) {
  if (!focus?.size) return findingSimilarity(a, b);
  const strip = (f) => ({ kind: f.kind, families: (f.families || f.fields || []).filter((key) => !focus.has(key)) });
  const sa = strip(a);
  const sb = strip(b);
  // Two findings about only the focused characteristics are alike only if they are the same finding.
  if (!sa.families.length || !sb.families.length) return a.id === b.id ? 1 : 0;
  return findingSimilarity(sa, sb);
}

function pickWeighted(weights, rng) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return -1;
  let target = rng.next() * total;
  const index = weights.findIndex((w) => {
    target -= w;
    return w > 0 && target < 0;
  });
  return index >= 0 ? index : weights.findLastIndex((w) => w > 0);
}

/**
 * Draws `count` findings from `pool` in two steps: first a kind, weighted by
 * its strongest finding (so a kind with hundreds of candidates, like
 * pairwise associations, is not drawn more often for that reason alone), then
 * a finding of that kind, in proportion to score^SHARPNESS. Both are lowered
 * for findings like those already chosen and for kinds already drawn. A first
 * pass draws each kind once before any kind twice, and skips findings that
 * repeat a chosen one’s theme and kinds over their share; a second pass fills
 * any places still open from whatever remains.
 *
 * @param {object[]} pool
 * @param {number} count
 * @param {import('../core/random.js').Rng} rng
 * @param {object[]} [chosen] - findings already in the feed
 * @param {{kindShare?: number, focus?: Set<string>}} [options] - focus: prioritised field families, not counted as crowding
 */
export function drawFindings(pool, count, rng, chosen = [], { kindShare = 0.5, focus } = {}) {
  const picked = [];
  const remaining = [...pool].sort(byScore);
  const kindCap = Math.max(1, Math.ceil(count * kindShare));
  const perKind = new Map();
  for (const strict of [true, false]) {
    while (picked.length < count && remaining.length) {
      const weights = remaining.map((f) => {
        const sameKind = perKind.get(f.kind) || 0;
        let maxSim = 0;
        let crowding = 1;
        for (const other of [...chosen, ...picked]) {
          const sim = themeSimilarity(f, other, focus);
          maxSim = Math.max(maxSim, sim);
          crowding *= 1 - 0.6 * sim;
        }
        if (strict && (sameKind >= kindCap || maxSim >= 0.999)) return 0;
        const tier = f.evidence?.tier === 'limited' ? 0.25 : 1;
        const weight = Math.max(0, f.scores.total) ** SHARPNESS * crowding * tier;
        return strict ? weight : Math.max(weight, 1e-12);
      });
      const kinds = [...new Set(remaining.map((f) => f.kind))];
      const kindWeights = kinds.map((kind) => {
        let best = 0;
        remaining.forEach((f, i) => { if (f.kind === kind) best = Math.max(best, weights[i]); });
        return best * KIND_REPEAT ** (perKind.get(kind) || 0);
      });
      // Every kind gets one place before any kind gets a second.
      const fresh = kindWeights.map((w, i) => (perKind.has(kinds[i]) ? 0 : w));
      const k = pickWeighted(strict && fresh.some((w) => w > 0) ? fresh : kindWeights, rng);
      if (k < 0) break;
      const index = pickWeighted(weights.map((w, i) => (remaining[i].kind === kinds[k] ? w : 0)), rng);
      const [finding] = remaining.splice(index, 1);
      picked.push(finding);
      perKind.set(finding.kind, (perKind.get(finding.kind) || 0) + 1);
    }
  }
  return picked;
}

/**
 * Orders a part of the feed strongest first, but never puts two cards of the
 * same display group next to each other while another group has cards left.
 */
function alternate(findings) {
  const remaining = [...findings].sort(byScore);
  const out = [];
  while (remaining.length) {
    const previous = out.length ? displayGroup(out.at(-1)) : null;
    const index = Math.max(0, remaining.findIndex((f) => displayGroup(f) !== previous));
    out.push(...remaining.splice(index, 1));
  }
  return out;
}

/**
 * The feed: mostly simple findings (one characteristic at a time), with
 * connections, groupings and trends making up the rest. Each part is divided
 * among display groups by FEED_MIX and filled by seeded weighted draws, so
 * a refresh shows a different selection with the same balance. When one part
 * runs short the other fills its places. The parts are interleaved so the
 * feed opens with simple statistics and keeps a steady mix (for a 60/40
 * split: simple, simple, connection, …).
 *
 * @param {object[]} findings - scored findings
 * @param {number} maxFindings
 * @param {number} [simpleShare]
 * @param {import('../core/random.js').Rng} [rng] - the round’s random stream (default: a fixed seed)
 * @param {{focus?: Set<string>}} [options] - focus: prioritised field families
 */
export function selectFeed(findings, maxFindings, simpleShare = SIMPLE_SHARE, rng = createRng('feed'), { focus } = {}) {
  const simple = findings.filter((f) => SIMPLE_KINDS.has(f.kind));
  const other = findings.filter((f) => !SIMPLE_KINDS.has(f.kind));
  // Everything fits (e.g. recomputing one finding): no choice to make.
  if (findings.length <= maxFindings) return interleave(alternate(simple), alternate(other));
  const share = Math.min(1, Math.max(0, simpleShare));
  const otherSlots = Math.min(other.length, maxFindings - Math.min(simple.length, Math.round(maxFindings * share)));
  const simpleSlots = Math.min(simple.length, maxFindings - otherSlots);
  // Repetition is judged within each part: a pie of one characteristic does not crowd out a connection involving it.
  const part = (pool, slots, mix) => {
    const chosen = [];
    const byGroup = new Map(Object.keys(mix).map((key) => [key, []]));
    for (const f of pool) {
      const key = displayGroup(f);
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(f);
    }
    const weights = { ...Object.fromEntries([...byGroup.keys()].map((key) => [key, 0.05])), ...mix };
    const quota = apportion(slots, weights, Object.fromEntries([...byGroup].map(([key, list]) => [key, list.length])));
    const drawn = [];
    for (const [key, list] of byGroup) {
      const found = drawFindings(list, quota[key], rng, chosen, { focus });
      chosen.push(...found);
      drawn.push(...found);
    }
    return alternate(drawn);
  };
  return interleave(part(simple, simpleSlots, FEED_MIX.simple), part(other, otherSlots, FEED_MIX.other));
}

/** Spreads `b` evenly through `a`, starting with `a`. */
function interleave(a, b) {
  const total = a.length + b.length;
  const ratio = total ? b.length / total : 0;
  const feed = [];
  let i = 0;
  let j = 0;
  for (let position = 0; position < total; position += 1) {
    const takeOther = j < b.length && (i >= a.length || Math.floor((position + 1) * ratio) > j);
    feed.push(takeOther ? b[j++] : a[i++]);
  }
  return feed;
}

function summariseQuality(quality) {
  return {
    rowCount: quality.rowCount,
    fieldCount: quality.fieldCount,
    overallCompleteness: quality.overallCompleteness,
    sparseFields: quality.sparseFields.slice(0, 10),
    lowCompletenessRowCount: quality.lowCompletenessRowCount,
    lowReliabilityShare: quality.lowReliabilityShare,
  };
}
