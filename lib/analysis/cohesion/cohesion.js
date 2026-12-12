/**
 * Class Cohesion: what unites, divides and distinguishes prospective class
 * members, discovered from all eligible characteristics rather than from
 * predefined cohesion factors.
 *
 * Produces a multidimensional cohesion profile:
 *   coverage            share of participants represented by common multi-factor patterns
 *   patternStrength     how far shared combinations exceed chance, and how robust they are
 *   clusterStructure    how clearly participants form identifiable groups (silhouette)
 *   fragmentation       how strongly the population divides into weakly connected groups
 *                       (modularity of the groups on the nearest-neighbour graph)
 *   crossGroupCommonality  characteristics shared across otherwise different groups
 *   outlierPrevalence   share of participants poorly explained by the main structure
 *   stability           whether groups and patterns persist under resampling and
 *                       alternative settings and factor selections
 *   completeness        how much information is missing
 *   higherOrderStructure  share of participants in combinations of three or more
 *                       characteristics that lower-order relationships do not explain
 *                       (descriptive; not part of the composite)
 * and an optional composite indicator whose construction is fully disclosed.
 *
 * Higher-order relationships (cohesion/higher-order.js) are tested with
 * log-linear models, so combinations with no individual or pairwise signal
 * are found and combinations that merely restate pairwise structure are not
 * reported as multifactorial.
 */
import { BitSet } from '../core/bitset.js';
import { fpGrowth, maximalItemsets } from '../patterns/fpgrowth.js';
import { hdbscan } from '../clustering/hdbscan.js';
import { linkage, cutTree, suggestCuts } from '../clustering/hierarchical.js';
import { kprototypes } from '../clustering/partitional.js';
import { profileClusters } from '../clustering/profile.js';
import { silhouette, adjustedRandIndex, clusterJaccard } from '../clustering/validation.js';
import { isolationForest, localOutlierFactor, patternOutlierFactor, rankNormalise } from '../outliers/outliers.js';
import { buildGowerFeatures, gowerDistance } from '../distance/gower.js';
import { DistanceMatrix } from '../distance/matrix.js';
import { mutualInformation } from '../stats/information.js';
import { wilsonInterval } from '../stats/descriptive.js';
import { splitHalf } from '../stats/resampling.js';
import { discretise } from '../interactions/variables.js';
import { describeItem, itemToFilter } from '../data/itemize.js';
import { prepare, rowIdsOf } from '../operations/prepare.js';
import { binomialUpper } from '../discovery/generators.js';
import { LEGAL_CAVEAT } from '../discovery/finding.js';
import { patternBarsSpec, barSpec, heatmapSpec } from '../viz/spec.js';
import { describeCaseEvidence } from './case-evidence.js';
import { bridgeParticipant } from './bridging.js';
import { discoverHigherOrder, patternBeyondLowerOrder } from './higher-order.js';

export const DEFAULT_COMPOSITE_WEIGHTS = {
  coverage: 0.25,
  patternStrength: 0.15,
  cohesionOfStructure: 0.2,
  crossGroupCommonality: 0.15,
  typicality: 0.1,
  stability: 0.1,
  completeness: 0.05,
};

const COMPOSITE_DESCRIPTIONS = {
  coverage: 'Participants sharing a common pattern',
  patternStrength: 'Pattern strength',
  cohesionOfStructure: '1 − fragmentation',
  crossGroupCommonality: 'Characteristic shared across groups',
  typicality: '1 − outlier prevalence',
  stability: 'Stability',
  completeness: 'Data completeness',
};

/**
 * Runs the cohesion analysis and returns { report, state } where `state`
 * holds the intermediate structures bridging analysis reuses.
 */
export async function analyzeCohesion(dataset, request, ctx) {
  const options = request.options || {};
  const prepared = prepare(dataset, request, ctx, { roles: ['attribute'] });
  const { n } = prepared;
  const caseEvidence = describeCaseEvidence(dataset, prepared.rows);
  if (n < 10 || !prepared.fields.length) {
    return { report: { insufficient: true, population: { count: n, total: dataset.rowCount }, caseEvidence, message: n < 10 ? 'At least 10 participants are needed for a cohesion analysis.' : 'The selected model has no eligible characteristics to analyse.' }, state: null };
  }
  const budget = ctx.budget;
  const weights = new Map([...prepared.resolved.priority.entries()]);
  const required = prepared.resolved.required;

  // 1. Shared characteristics and common combinations --------------------------
  const patternsPart = await ctx.stage('Finding shared characteristics', 0, 0.2, async (stage) => {
    const it = prepared.itemization({ numericBins: options.numericBins });
    const minSupport = options.minSupport ?? Math.max(budget.minSupport, 0.1);
    const minCount = Math.max(3, Math.ceil(minSupport * n));
    // Required characteristics: mine within the participants that have them.
    const requiredItems = required.flatMap((req) => it.items.filter((item) => item.field === req.field && (req.value === null || String(item.value) === String(req.value))));
    stage.uses('patterns.fpgrowth', 'patterns.fpmax');
    const mined = fpGrowth(it.transactions, {
      minCount,
      maxLength: budget.maxPatternLength,
      maxItemsets: budget.maxItemsets,
      conflicts: (a, b) => prepared.conflicts(it.items[a], it.items[b]),
      ctx: stage,
    });
    if (mined.truncated) stage.limit('truncated', `Pattern mining: ${mined.reason}`, { stage: 'patterns' });
    const singles = mined.itemsets.filter((s) => s.items.length === 1).map((s) => s.items[0]);
    let maximal = maximalItemsets(mined.itemsets, singles, { conflicts: (a, b) => prepared.conflicts(it.items[a], it.items[b]) })
      .filter((s) => s.items.length >= 2);
    if (required.length) {
      const reqFields = new Set(required.map((r) => r.field));
      maximal = maximal.filter((s) => [...reqFields].every((f) => s.items.some((i) => it.items[i].field === f && requiredItems.includes(it.items[i]))));
    }
    maximal.sort((a, b) => b.count * Math.sqrt(b.items.length) - a.count * Math.sqrt(a.items.length) || a.items.join().localeCompare(b.items.join()));
    const halves = splitHalf(Array.from({ length: n }, (_, i) => i), ctx.rng('cohesion-halves'));
    const countOf = new Map(mined.itemsets.map((s) => [s.items.join(','), s.count]));
    const halfBits = [BitSet.fromIndices(n, halves.discovery), BitSet.fromIndices(n, halves.validation)];
    // Collapse near-identical combinations (same participants, slightly
    // different wording) into one pattern with its alternative expressions.
    const distinct = [];
    for (const set of maximal) {
      if (distinct.length >= (options.maxPatterns ?? 25)) break;
      const rows = set.items.slice(1).reduce((bits, i) => bits.and(it.items[i].rows), it.items[set.items[0]].rows);
      const twin = distinct.find((d) => d.rows.jaccard(rows) >= 0.9);
      if (twin) {
        twin.alternatives.push(set.items.map((i) => it.items[i].label).join(' · '));
        continue;
      }
      distinct.push({ ...set, rows, alternatives: [] });
    }
    const top = distinct.map((set) => {
      const items = set.items.map((i) => it.items[i]);
      const { rows } = set;
      const support = set.count / n;
      const expected = items.reduce((p, item) => p * item.support, 1);
      const halfSupport = halfBits.map((bits) => rows.andCount(bits) / bits.count());
      const robust = halfSupport.every((s) => s >= minSupport) && Math.abs(halfSupport[0] - halfSupport[1]) <= 0.1;
      return {
        items: items.map(describeItem),
        label: items.map((i) => i.label).join(' · '),
        count: set.count,
        support,
        ci: wilsonInterval(set.count, n),
        expected,
        lift: expected > 0 ? support / expected : null,
        p: binomialUpper(set.count, n, expected),
        informationBits: expected > 0 ? -Math.log2(expected) : null,
        halfSupport,
        robust,
        rows,
        // Is the combination more than its lower-order relationships?
        lowerOrder: patternBeyondLowerOrder(set.items, countOf, n),
        alternatives: set.alternatives.slice(0, 5),
        filter: items.length === 1 ? itemToFilter(items[0]) : { all: items.map((i) => itemToFilter(i)) },
      };
    });
    const sharedItems = it.items
      .filter((item) => item.support >= (options.sharedThreshold ?? 0.5))
      .sort((a, b) => b.support - a.support || a.label.localeCompare(b.label))
      .map((item) => ({ ...describeItem(item), count: item.count, share: item.support, ci: wilsonInterval(item.count, n) }));
    // Greedy coverage curve: how many participants the top patterns reach.
    const coverageCurve = [];
    let covered = new BitSet(n);
    const remaining = [...top];
    while (remaining.length && coverageCurve.length < 10) {
      let best = 0;
      let bestGain = -1;
      remaining.forEach((p, k) => {
        const gain = p.rows.or(covered).count() - covered.count();
        if (gain > bestGain) {
          bestGain = gain;
          best = k;
        }
      });
      const [chosen] = remaining.splice(best, 1);
      covered = covered.or(chosen.rows);
      coverageCurve.push({ label: chosen.label, cumulativeShare: covered.count() / n, count: covered.count() });
    }
    const allCovered = maximal.slice(0, 200).reduce((bits, set) => bits.or(set.items.slice(1).reduce((b, i) => b.and(it.items[i].rows), it.items[set.items[0]].rows)), new BitSet(n));
    return { it, minSupport, mined, top, sharedItems, coverageCurve, allCovered };
  });

  // 2. Distances on the participants (sampled for large populations) ----------
  const distancePart = await ctx.stage('Comparing participants', 0.2, 0.4, async (stage) => {
    const { rows: sampleRows, sampled } = prepared.pairwiseRows();
    const matrix = prepared.distanceMatrix(sampleRows, weights.size ? weights : undefined);
    await stage.yieldNow(0);
    return { sampleRows, sampled, matrix };
  });
  const { sampleRows, matrix } = distancePart;
  const m = sampleRows.length;
  const positionOf = new Map(prepared.rows.map((r, pos) => [r, pos]));
  const samplePositions = sampleRows.map((r) => positionOf.get(r));

  // 3. Clusters ---------------------------------------------------------------
  const clusterPart = await ctx.stage('Finding groups', 0.4, 0.6, async (stage) => {
    const minClusterSize = options.minClusterSize ?? Math.max(5, Math.round((options.minClusterShare ?? 0.03) * m));
    const minSamples = options.minSamples ?? Math.max(3, Math.round(minClusterSize / 2));
    stage.uses('clustering.hdbscan', 'clustering.hierarchical');
    const main = hdbscan(matrix, { minClusterSize, minSamples, clusterSelectionMethod: options.clusterSelectionMethod || 'eom' });
    await stage.yieldNow(0);
    const sil = silhouette(matrix, main.labels);
    const sampleIt = prepared.itemization({ rows: sampleRows });
    const numeric = prepared.variables({ rows: sampleRows }).vars.filter((v) => v.kind === 'numeric' && !v.temporal);
    const profiles = profileClusters(sampleIt, main.labels, { numeric });
    const Z = linkage(matrix, options.linkage || 'average');
    const cuts = suggestCuts(Z, { maxClusters: 8 }).slice(0, 3).sort((a, b) => a.k - b.k);
    const levels = cuts.map((cut) => {
      const labels = cutTree(Z, { k: cut.k });
      const sizes = new Map();
      for (const l of labels) sizes.set(l, (sizes.get(l) || 0) + 1);
      return { k: cut.k, height: cut.height, sizes: [...sizes.values()].sort((a, b) => b - a), agreementWithDensity: adjustedRandIndex(labels, main.labels) };
    });
    // K-Prototypes with the same number of groups as an algorithmic cross-check.
    let kproto = null;
    if (main.clusters.length >= 2) {
      stage.uses('clustering.kmodes');
      const gower = prepared.gower(sampleRows);
      const numericCols = gower.features.filter((f) => f.type === 'numeric').map((f) => Float64Array.from(f.values, (v) => (Number.isNaN(v) ? NaN : v / f.range)));
      const categoricalCols = gower.features.filter((f) => f.type === 'categorical').map((f) => f.codes);
      if (numericCols.length + categoricalCols.length) {
        const res = kprototypes({ numeric: numericCols, categorical: categoricalCols }, { k: main.clusters.length, rng: ctx.rng('kprototypes'), nInit: 3, gamma: numericCols.length ? undefined : 1 });
        const clustered = [];
        main.labels.forEach((l, i) => { if (l >= 0) clustered.push(i); });
        kproto = { k: main.clusters.length, agreement: adjustedRandIndex(clustered.map((i) => res.labels[i]), clustered.map((i) => main.labels[i])), cost: res.cost };
      }
    }
    return { main, sil, profiles, minClusterSize, minSamples, Z, levels, kproto, sampleIt };
  });
  const { main } = clusterPart;
  const clusterIds = clusterPart.main.clusters.map((c) => c.label);

  // 3b. Higher-order relationships ----------------------------------------------
  const higherOrderPart = await ctx.stage('Testing higher-order relationships', 0.6, 0.68, async (stage) => {
    await stage.yieldNow(0);
    if (options.higherOrder === false) return null;
    const targets = [...new Set([...prepared.resolved.targets, ...(options.targets || [])])];
    return discoverHigherOrder({
      dataset,
      prepared,
      it: patternsPart.it,
      itemsets: patternsPart.mined.itemsets,
      sampleRows,
      clusterLabels: main.labels,
      targets,
      ctx: stage,
      options,
    });
  });

  // 4. Outliers ---------------------------------------------------------------
  const outlierPart = await ctx.stage('Looking for participants who do not fit', 0.68, 0.76, async (stage) => {
    stage.uses('outliers.glosh', 'outliers.lof', 'outliers.isolationForest', 'outliers.patterns');
    const k = Math.max(5, Math.min(20, Math.round(m / 20)));
    const lof = localOutlierFactor(matrix, k);
    const vectors = numericVectors(prepared, sampleRows);
    const iso = vectors.dims ? isolationForest(vectors.points, { rng: ctx.rng('isolation-forest'), trees: budget.mode === 'deep' ? 300 : 150 }) : null;
    const fpof = patternOutlierFactor(patternsPart.mined.itemsets.filter((s) => s.items.length <= 3), samplePositions.map((p) => patternsPart.it.transactions[p]), n);
    const methods = {
      glosh: { scores: main.outlierScores, flag: (i) => main.labels[i] < 0 && main.outlierScores[i] >= 0.5 },
      lof: { scores: lof.scores, flag: (i) => lof.scores[i] >= 1.5 },
      isolationForest: iso ? { scores: iso.scores, flag: (i) => iso.scores[i] >= 0.6 } : null,
      patterns: { scores: fpof.scores, flag: (i, ranks) => ranks.patterns[i] >= 0.95 && fpof.scores[i] >= 0.5 },
    };
    const ranks = Object.fromEntries(Object.entries(methods).filter(([, v]) => v).map(([key, v]) => [key, rankNormalise(v.scores)]));
    const perParticipant = [];
    for (let i = 0; i < m; i += 1) {
      const flaggedBy = Object.entries(methods).filter(([, v]) => v && v.flag(i, ranks)).map(([key]) => key);
      const combined = Object.values(ranks).reduce((s, r) => s + r[i], 0) / Object.keys(ranks).length;
      perParticipant.push({ position: i, flaggedBy, combined, outlier: flaggedBy.length >= 2 });
    }
    return { methods, ranks, perParticipant, lofK: k, iso, lof, fpof };
  });
  const outlierPositions = outlierPart.perParticipant.filter((p) => p.outlier).sort((a, b) => b.combined - a.combined).map((p) => p.position);

  // 5. Stability under resampling and alternative assumptions ------------------
  const stabilityPart = await ctx.stage('Testing stability', 0.76, 0.9, async (stage) => {
    const runs = budget.stabilityRuns;
    const variants = [];
    const r = ctx.rng('cohesion-stability');
    const lowReliability = prepared.fields.filter((f) => f.reliability === 'low').map((f) => f.key);
    for (let s = 0; s < runs; s += 1) {
      if (stage.overBudget()) {
        ctx.limit('truncated', `Stability testing stopped after ${s} of ${runs} runs when the time budget ran out.`, { stage: 'stability' });
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      await stage.yieldNow();
      stage.progress(s / runs, 'Testing stability');
      const kind = ['subsample', 'smaller-groups', 'larger-groups', 'without-text-derived'][s % 4];
      let picks = Array.from({ length: m }, (_, i) => i);
      let sub = matrix;
      let mcs = clusterPart.minClusterSize;
      if (kind === 'without-text-derived') {
        if (!lowReliability.length) continue;
        const fields = prepared.fields.filter((f) => f.reliability !== 'low');
        const gower = buildGowerFeatures(dataset, fields, { rows: sampleRows });
        sub = new DistanceMatrix(m);
        for (let i = 0; i < m; i += 1) for (let j = i + 1; j < m; j += 1) {
          const d = gowerDistance(gower, i, j).distance;
          sub.set(i, j, Number.isNaN(d) ? 1 : d);
        }
      } else if (kind === 'subsample' || s >= 4) {
        picks = r.sampleIndices(m, Math.floor(m * 0.8));
        sub = subMatrix(matrix, picks);
        mcs = Math.max(5, Math.round(mcs * 0.8));
      }
      if (kind === 'smaller-groups') mcs = Math.max(4, Math.round(mcs * 0.6));
      if (kind === 'larger-groups') mcs = Math.max(5, Math.round(mcs * 1.6));
      const rerun = hdbscan(sub, { minClusterSize: mcs, minSamples: clusterPart.minSamples, clusterSelectionMethod: options.clusterSelectionMethod || 'eom' });
      const jaccard = clusterJaccard(main.labels, rerun.labels, picks);
      const outlierFlags = picks.filter((_, k) => rerun.labels[k] < 0 && rerun.outlierScores[k] >= 0.5);
      variants.push({ kind, minClusterSize: mcs, rows: picks.length, clusters: rerun.clusters.length, jaccard, ari: adjustedRandIndex(picks.map((i) => main.labels[i]), rerun.labels), labels: rerun.labels, picks, noiseFlags: outlierFlags });
    }
    const perCluster = {};
    for (const id of clusterIds) {
      const values = variants.map((v) => v.jaccard[id]).filter((v) => v !== undefined);
      perCluster[id] = values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
    }
    const sizes = Object.fromEntries(main.clusters.map((c) => [c.label, c.size]));
    const totalSize = Object.values(sizes).reduce((s, v) => s + v, 0);
    const clusterStability = clusterIds.length
      ? clusterIds.reduce((s, id) => s + (perCluster[id] ?? 0) * sizes[id], 0) / Math.max(1, totalSize)
      : null;
    const patternStability = patternsPart.top.length ? patternsPart.top.filter((p) => p.robust).length / patternsPart.top.length : null;
    return { variants, perCluster, clusterStability, patternStability };
  });

  // 6. Profile and metrics ------------------------------------------------------
  const report = await ctx.stage('Summarising cohesion', 0.9, 1, async () => {
    const quality = prepared.quality;
    const coverage = patternsPart.allCovered.count() / n;
    const strengthParts = patternsPart.top.slice(0, 10).map((p) => Math.min(1, Math.log2(Math.max(1, p.lift ?? 1)) / 3) * (p.robust ? 1 : 0.5));
    const patternStrength = strengthParts.length ? strengthParts.reduce((s, v) => s + v, 0) / strengthParts.length : 0;
    const clusteredShare = Array.from(main.labels).filter((l) => l >= 0).length / m;
    const graph = knnGraph(matrix, Math.min(10, Math.max(3, Math.round(m / 50))));
    const modularity = clusterIds.length >= 2 ? partitionModularity(graph, main.labels) : 0;
    const fragmentation = Math.max(0, Math.min(1, modularity * clusteredShare));
    const components = connectedComponents(graph);

    // Characteristics shared across otherwise different groups.
    const groupRows = clusterIds.map((id) => samplePositionsWhere(main.labels, id));
    const crossGroup = [];
    if (groupRows.length >= 2) {
      for (const item of clusterPart.sampleIt.items) {
        const shares = groupRows.map((rows) => rows.filter((i) => item.rows.has(i)).length / rows.length);
        const min = Math.min(...shares);
        if (min >= 0.5) crossGroup.push({ ...describeItem(item), minShare: min, shares });
      }
      crossGroup.sort((a, b) => b.minShare - a.minShare || a.label.localeCompare(b.label));
    }
    const crossGroupCommonality = groupRows.length >= 2 ? (crossGroup[0]?.minShare ?? 0) : coverage;

    // What drives the division into groups.
    const fragmentationFactors = [];
    if (clusterIds.length >= 2) {
      const { vars } = prepared.variables({ rows: sampleRows });
      const clustered = Int32Array.from(main.labels, (l) => (l >= 0 ? l : -1));
      for (const v of vars) {
        const discrete = v.kind === 'numeric' ? discretise(v, 3) : v;
        if (!discrete) continue;
        const mi = mutualInformation(discrete.codes, clustered);
        fragmentationFactors.push({ variable: v.key, field: v.field, label: v.label, strength: mi.normalised, p: mi.p });
      }
      fragmentationFactors.sort((a, b) => b.strength - a.strength || a.variable.localeCompare(b.variable));
    }

    // Overlapping groups defined by different patterns.
    const overlaps = [];
    const tops = patternsPart.top.slice(0, 12);
    for (let a = 0; a < tops.length; a += 1) {
      for (let b = a + 1; b < tops.length; b += 1) {
        const j = tops[a].rows.jaccard(tops[b].rows);
        if (j > 0.1 && j < 0.8) overlaps.push({ a: tops[a].label, b: tops[b].label, jaccard: j, both: tops[a].rows.andCount(tops[b].rows) });
      }
    }
    overlaps.sort((x, y) => y.both - x.both);

    // Smaller but highly cohesive subgroups.
    let meanDistance = 0;
    for (const d of matrix.data) meanDistance += d;
    meanDistance /= Math.max(1, matrix.data.length);
    const groupDistances = clusterPart.profiles.filter((p) => p.label >= 0).map((p) => {
      const members = samplePositionsWhere(main.labels, p.label);
      let s = 0;
      let c = 0;
      for (let a = 0; a < members.length; a += 1) for (let b = a + 1; b < members.length; b += 1) { s += matrix.get(members[a], members[b]); c += 1; }
      return { label: p.label, name: p.name, size: p.size, share: p.share, internalDistance: c ? s / c : 0, relativeTightness: meanDistance ? 1 - (c ? s / c : 0) / meanDistance : 0, stability: stabilityPart.perCluster[p.label] };
    });
    const cohesiveSubgroups = groupDistances.filter((g) => g.share <= 0.2 && g.relativeTightness >= 0.4).sort((a, b) => b.relativeTightness - a.relativeTightness);
    const patternSubgroups = patternsPart.top.filter((p) => p.support <= 0.15 && (p.lift ?? 0) >= 3 && p.items.length >= 3);

    const outlierPrevalence = outlierPositions.length / m;
    const stability = stabilityPart.clusterStability !== null && stabilityPart.patternStability !== null
      ? (stabilityPart.clusterStability + stabilityPart.patternStability) / 2
      : stabilityPart.clusterStability ?? stabilityPart.patternStability ?? 0;

    const metrics = {
      coverage: { value: coverage, label: 'Participants sharing a common pattern', description: `Share of participants who share at least one of the ${patternsPart.top.length} common multi-factor combinations (each held by at least ${Math.round(patternsPart.minSupport * 100)}%).` },
      patternStrength: { value: patternStrength, label: 'Pattern strength', description: 'How much more often the main combinations occur than if their characteristics were unrelated, discounted when they do not hold in both halves of the data.' },
      clusterStructure: { value: main.clusters.length >= 2 ? Math.max(0, clusterPart.sil.mean ?? 0) : 0, silhouette: clusterPart.sil.mean, clusters: main.clusters.length, clusteredShare, label: 'Groups found automatically', description: 'How clearly participants form separate groups (mean silhouette of density-based clusters; 0 when no separate groups are found).' },
      fragmentation: { value: fragmentation, modularity, components: components.count, label: 'Fragmentation', description: 'How strongly the groups separate the population: modularity of the groups on the nearest-neighbour similarity graph, scaled by the share of participants in groups.' },
      crossGroupCommonality: { value: crossGroupCommonality, label: 'Characteristic shared across groups', description: groupRows.length >= 2 ? 'For the characteristic most consistently shared across groups, this is the percentage in the group where it is least common.' : 'With fewer than two groups to compare, this shows the share of participants matching a common pattern.' },
      outlierPrevalence: { value: outlierPrevalence, count: outlierPositions.length, label: 'Participants flagged for review', description: 'Share of participants flagged as unusual by at least two independent methods (density, local outlier factor, isolation forest, pattern coverage).' },
      stability: { value: stability, clusters: stabilityPart.clusterStability, patterns: stabilityPart.patternStability, runs: stabilityPart.variants.length, label: 'Stability', description: 'Average agreement of groups across resamples and alternative settings (cluster-wise Jaccard), and the share of main patterns that hold in both halves of the data.' },
      completeness: { value: quality.overallCompleteness, label: 'Data completeness', description: 'Average share of characteristics recorded per field under analysis.' },
      higherOrderStructure: higherOrderPart ? {
        value: higherOrderPart.memberShare,
        relationships: higherOrderPart.relationships.filter((r) => r.evidence.tier === 'supported' || r.evidence.tier === 'robust').length,
        emergent: higherOrderPart.relationships.filter((r) => r.emergent && (r.evidence.tier === 'supported' || r.evidence.tier === 'robust')).length,
        label: 'Higher-order structure',
        description: 'Share of participants holding a combination of three or more characteristics that occurs more often than all lower-order relationships among them predict (supported or robust relationships only). Descriptive: not part of the composite.',
      } : null,
    };

    const compositeWeights = { ...DEFAULT_COMPOSITE_WEIGHTS, ...(options.compositeWeights || {}) };
    const components2 = {
      coverage: metrics.coverage.value,
      patternStrength: metrics.patternStrength.value,
      cohesionOfStructure: 1 - metrics.fragmentation.value,
      crossGroupCommonality: metrics.crossGroupCommonality.value,
      typicality: 1 - metrics.outlierPrevalence.value,
      stability: metrics.stability.value,
      completeness: metrics.completeness.value,
    };
    const totalWeight = Object.values(compositeWeights).reduce((s, w) => s + w, 0);
    const parts = Object.entries(compositeWeights).map(([key, weight]) => ({
      key,
      label: COMPOSITE_DESCRIPTIONS[key] || key,
      value: components2[key] ?? 0,
      weight: weight / totalWeight,
      contribution: ((components2[key] ?? 0) * weight) / totalWeight,
    }));
    const composite = {
      value: parts.reduce((s, p) => s + p.contribution, 0),
      parts,
      formula: parts.map((p) => `${p.weight.toFixed(2)} × ${p.label}`).join(' + '),
      caveat: 'A navigational summary of the profile above, built from the disclosed weights. It is not a legally validated measure and should not be read as one.',
    };

    const outliers = outlierPositions.slice(0, options.maxOutliers ?? 25).map((pos) => {
      const entry = outlierPart.perParticipant[pos];
      return {
        rowId: dataset.rowIds[sampleRows[pos]],
        flaggedBy: entry.flaggedBy,
        combinedScore: entry.combined,
        scores: Object.fromEntries(Object.entries(outlierPart.methods).filter(([, v]) => v).map(([key, v]) => [key, v.scores[pos]])),
      };
    });

    const top = patternsPart.top.map(({ rows, ...rest }) => ({ ...rest, rowCount: rows.count() }));
    const distanceByGroup = new Map(groupDistances.map((group) => [group.label, group.internalDistance]));
    const clusters = clusterPart.profiles.map((p) => ({
      ...p,
      internalDistance: distanceByGroup.get(p.label) ?? null,
      rowIds: rowIdsOf(dataset, samplePositionsWhere(main.labels, p.label).map((i) => sampleRows[i])),
      stability: p.label >= 0 ? stabilityPart.perCluster[p.label] : null,
    }));

    return {
      population: { count: n, total: dataset.rowCount, analysedForDistances: m, sampled: distancePart.sampled },
      caseEvidence,
      fields: { used: prepared.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, reliability: f.reliability })), excluded: prepared.resolved.excluded },
      directives: prepared.resolved.directives,
      sharedCharacteristics: patternsPart.sharedItems.slice(0, 25),
      patterns: top,
      coverageCurve: patternsPart.coverageCurve,
      clusters,
      hierarchy: { method: options.linkage || 'average', levels: clusterPart.levels, note: 'Nested groupings at the levels where the dendrogram shows the largest gaps.' },
      algorithmAgreement: clusterPart.kproto,
      higherOrder: higherOrderPart ? { relationships: higherOrderPart.relationships, summary: higherOrderPart.summary } : null,
      crossGroupCharacteristics: crossGroup.slice(0, 20),
      fragmentationFactors: fragmentationFactors.slice(0, 10),
      overlappingPatterns: overlaps.slice(0, 15),
      cohesiveSubgroups,
      patternSubgroups: patternSubgroups.map(({ rows, ...rest }) => rest),
      outliers,
      metrics,
      composite,
      stability: { perCluster: stabilityPart.perCluster, variants: stabilityPart.variants.map(({ labels, picks, noiseFlags, ...rest }) => rest) },
      dataQuality: {
        overallCompleteness: quality.overallCompleteness,
        sparseFields: quality.sparseFields.slice(0, 10),
        lowCompletenessRowCount: quality.lowCompletenessRowCount,
      },
      visualizations: {
        patterns: patternBarsSpec({ title: 'Most widely shared combinations', patterns: top.slice(0, 10).map((p) => ({ label: p.label, items: p.items.map((i) => i.id), share: p.support, count: p.count })) }),
        coverage: barSpec({ title: 'Participants reached by the top combinations', categories: patternsPart.coverageCurve.map((c, i) => `Top ${i + 1}`), values: patternsPart.coverageCurve.map((c) => c.cumulativeShare), valueLabel: 'Cumulative share' }),
        groups: barSpec({ title: 'Group sizes', categories: clusters.map((c) => (c.label < 0 ? 'Not in a group' : `Group ${c.label + 1}`)), values: clusters.map((c) => c.size) }),
        crossGroup: crossGroup.length && clusterIds.length >= 2 ? heatmapSpec({
          title: 'Characteristics shared across groups',
          xCategories: clusterIds.map((id) => `Group ${id + 1}`),
          yCategories: crossGroup.slice(0, 10).map((c) => c.label),
          values: crossGroup.slice(0, 10).map((c) => c.shares),
          valueLabel: 'Share of group',
          min: 0,
          max: 1,
        }) : null,
        higherOrder: higherOrderPart?.relationships[0]?.visualization ?? null,
        composite: barSpec({ title: 'Cohesion profile', categories: parts.map((p) => p.label), values: parts.map((p) => p.value), valueLabel: 'Score (0–1)', horizontal: true }),
      },
      caveats: [
        LEGAL_CAVEAT,
        'Participants with many differences may still share a legally significant common policy, practice or injury; participants who are statistically similar may not.',
        ...(distancePart.sampled ? [`Groups and outliers were computed on a random sample of ${m} of ${n} participants.`] : []),
      ],
    };
  });

  const state = {
    dataset,
    prepared,
    patterns: patternsPart,
    sampleRows,
    samplePositions,
    matrix,
    clusterPart,
    outlierPart,
    stabilityPart,
    outlierPositions,
    weights,
    higherOrder: higherOrderPart?.state ?? [],
  };
  return { report, state };
}

/** Bridging for one participant, using a completed cohesion state. */
export function cohesionBridge(state, rowId, ctx) {
  return bridgeParticipant(state, rowId, ctx);
}

function samplePositionsWhere(labels, id) {
  const out = [];
  for (let i = 0; i < labels.length; i += 1) if (labels[i] === id) out.push(i);
  return out;
}

function subMatrix(matrix, picks) {
  const sub = new DistanceMatrix(picks.length);
  for (let a = 0; a < picks.length; a += 1) for (let b = a + 1; b < picks.length; b += 1) sub.set(a, b, matrix.get(picks[a], picks[b]));
  return sub;
}

/** Numeric vectors for isolation forest: standardised numerics + one-hot categories. */
function numericVectors(prepared, rows) {
  const { vars } = prepared.variables({ rows });
  const columns = [];
  for (const v of vars) {
    if (v.kind === 'numeric') {
      const present = Array.from(v.values).filter((x) => !Number.isNaN(x));
      const mean = present.reduce((s, x) => s + x, 0) / Math.max(1, present.length);
      const sd = Math.sqrt(present.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, present.length - 1)) || 1;
      columns.push(Float64Array.from(v.values, (x) => (Number.isNaN(x) ? NaN : (x - mean) / sd)));
    } else {
      for (let level = 0; level < v.levels.length && level < 6; level += 1) {
        columns.push(Float64Array.from(v.codes, (c) => (c < 0 ? NaN : c === level ? 1 : 0)));
      }
    }
  }
  const points = rows.map((_, i) => Float64Array.from(columns, (col) => col[i]));
  return { points, dims: columns.length };
}

/** Symmetric k-nearest-neighbour graph (adjacency sets). */
function knnGraph(matrix, k) {
  const adj = Array.from({ length: matrix.n }, () => new Set());
  for (let i = 0; i < matrix.n; i += 1) {
    for (const { index } of matrix.neighbours(i, k)) {
      adj[i].add(index);
      adj[index].add(i);
    }
  }
  return adj;
}

/** Newman modularity of a labelling on an unweighted graph (noise as singletons). */
function partitionModularity(adj, labels) {
  const m2 = adj.reduce((s, set) => s + set.size, 0);
  if (!m2) return 0;
  const community = Array.from(labels, (l, i) => (l >= 0 ? `c${l}` : `n${i}`));
  const degreeSum = new Map();
  let inside = 0;
  adj.forEach((set, i) => {
    degreeSum.set(community[i], (degreeSum.get(community[i]) || 0) + set.size);
    for (const j of set) if (community[j] === community[i]) inside += 1;
  });
  let expected = 0;
  for (const d of degreeSum.values()) expected += (d / m2) ** 2;
  return inside / m2 - expected;
}

function connectedComponents(adj) {
  const seen = new Uint8Array(adj.length);
  const sizes = [];
  for (let s = 0; s < adj.length; s += 1) {
    if (seen[s]) continue;
    let size = 0;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      size += 1;
      for (const j of adj[i]) if (!seen[j]) { seen[j] = 1; stack.push(j); }
    }
    sizes.push(size);
  }
  return { count: sizes.length, sizes: sizes.sort((a, b) => b - a) };
}
