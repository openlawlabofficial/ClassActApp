/**
 * The finding model shared by Explore, Class Cohesion and Data Studio, and
 * the rules that decide how strongly each finding is supported.
 *
 * Evidence tiers:
 *   limited     too few participants or too much missing information to judge
 *   lead        exploratory: interesting but not statistically supported after
 *               multiple-comparison control (or descriptive only)
 *   supported   significant after Benjamini–Hochberg FDR control across every
 *               hypothesis tested in the run, with a non-negligible effect
 *   robust      supported, and replicated in both halves of a random split of
 *               the participants, with a stable effect under resampling
 *
 * None of these tiers means a relationship is causal, and statistical
 * cohesion is not a legal test for class certification.
 */
import { fingerprint } from '../core/hash.js';
import { effectMagnitude } from '../stats/tests.js';

export const CAUSATION_CAVEAT = 'Shows that these characteristics occur together; it does not show that one causes the other.';
export const LEGAL_CAVEAT = 'Statistical similarity is not a legal standard. Whether participants share a common question of law or fact is a separate legal judgement.';

export const FINDING_KINDS = [
  'share', 'breakdown', 'average', 'distribution', 'correlation', 'association', 'group-difference', 'rule', 'pattern', 'subgroup',
  'interaction', 'trend', 'change-point', 'unusual-period', 'event', 'shared-period', 'cluster', 'clusters',
  'anomaly', 'similarity',
];

/**
 * Builds a finding. `subject` identifies what the finding is about (fields,
 * items, target); together with `kind` it gives the stable finding id used
 * to avoid repetition across refreshes.
 */
export function createFinding(input) {
  const id = fingerprint({ kind: input.kind, subject: input.subject });
  return {
    id,
    kind: input.kind,
    title: input.title,
    summary: input.summary,
    fields: [...new Set(input.fields || [])],
    subject: input.subject,
    coverage: input.coverage || null,
    measures: input.measures || {},
    test: input.test || null,
    evidence: null,
    scores: null,
    visualization: input.visualization || null,
    spec: input.spec || null,
    population: input.population || null,
    rowIds: input.rowIds || null,
    caveats: input.caveats || [],
    method: input.method || null,
    complexity: input.complexity ?? (input.fields ? new Set(input.fields).size : 1),
    // Not serialised: recomputes the test on a subset of population positions.
    recheck: input.recheck || null,
    minGroup: input.minGroup ?? null,
  };
}

/** Effect normalised to [0, 1] for ranking. */
export function normalisedEffect(effectKind, effect) {
  const v = Math.abs(effect ?? 0);
  switch (effectKind) {
    case 'r':
    case 'cramersV':
    case 'delta':
    case 'share':
      return Math.min(1, v);
    case 'epsilonSquared':
    case 'etaSquared':
      return Math.min(1, Math.sqrt(v));
    case 'lift':
      return Math.min(1, Math.abs(Math.log2(Math.max(1e-9, v))) / 2);
    case 'oddsRatio':
      return Math.min(1, Math.abs(Math.log(Math.max(1e-9, v))) / 2.5);
    case 'synergy':
      return Math.min(1, v * 2);
    case 'wracc':
      return Math.min(1, v * 6);
    case 'relative':
      return Math.min(1, v);
    default:
      return Math.min(1, v);
  }
}

/**
 * Assigns the evidence tier with the reasons for it.
 * @param {object} finding
 * @param {object} info
 * @param {number|null} info.q - FDR-adjusted p-value
 * @param {{halves:{p:number,effect:number}[], replicated:boolean}|null} info.replication
 * @param {number|null} info.stability - 0..1
 * @param {number} info.completeness - completeness of the involved fields
 * @param {number} [info.alpha=0.05]
 */
export function assessEvidence(finding, info) {
  const alpha = info.alpha ?? 0.05;
  const reasons = [];
  const test = finding.test || {};
  const n = test.n ?? finding.coverage?.count ?? 0;
  const magnitude = test.effectKind && test.effect !== undefined && test.effect !== null ? magnitudeOf(test.effectKind, test.effect) : null;
  let tier = 'lead';
  let limited = false;
  if (n < 10 || (finding.minGroup !== null && finding.minGroup < 5)) {
    limited = true;
    reasons.push(`Based on ${n < 10 ? `only ${n} participants` : `a group of only ${finding.minGroup}`}; too few to judge reliably.`);
  }
  if (info.completeness < 0.5) {
    limited = true;
    reasons.push(`Information is missing for ${Math.round((1 - info.completeness) * 100)}% of the values involved.`);
  } else if (info.completeness < 0.8) {
    reasons.push(`${Math.round((1 - info.completeness) * 100)}% of the values involved are missing, which lowers confidence.`);
  }
  if (test.valid === false) reasons.push('Some expected counts are small; the test is approximate.');
  if (limited) {
    tier = 'limited';
  } else if (info.q === null || info.q === undefined) {
    reasons.push('Descriptive finding without a significance test.');
  } else if (info.q >= alpha) {
    reasons.push(`Not significant after correcting for the ${info.tests ?? 'many'} comparisons made (q = ${formatP(info.q)}).`);
  } else if (magnitude === 'negligible') {
    reasons.push('Statistically detectable but the effect is negligible in size.');
  } else {
    tier = 'supported';
    reasons.push(`Significant after false-discovery-rate correction (q = ${formatP(info.q)})${magnitude ? `, ${magnitude} effect` : ''}.`);
    if (info.replication?.replicated && (info.stability === null || info.stability === undefined || info.stability >= 0.8)) {
      tier = 'robust';
      reasons.push('Replicated independently in both halves of a random split of the participants.');
    } else if (info.replication) {
      reasons.push('Did not replicate in both halves of a random split; treat as provisional.');
    }
  }
  return {
    tier,
    p: test.p ?? null,
    q: info.q ?? null,
    effect: test.effect ?? null,
    effectKind: test.effectKind ?? null,
    magnitude,
    replication: info.replication || null,
    stability: info.stability ?? null,
    completeness: info.completeness,
    reasons,
  };
}

/** Conventional effect-size label; falls back to the normalised scale for composite measures. */
export function magnitudeOf(effectKind, effect) {
  if (['r', 'd', 'cramersV', 'delta', 'epsilonSquared', 'etaSquared', 'lift', 'w'].includes(effectKind)) return effectMagnitude(effectKind, effect);
  const v = normalisedEffect(effectKind, effect);
  return v >= 0.5 ? 'large' : v >= 0.3 ? 'medium' : v >= 0.1 ? 'small' : 'negligible';
}

export function formatP(p) {
  if (p === null || p === undefined) return 'n/a';
  if (p < 0.0001) return '< 0.0001';
  return p < 0.01 ? p.toFixed(4) : p.toFixed(3);
}

/**
 * Similarity of two findings: kind and the characteristics involved, using
 * field families (e.g. state and city derived from one address count as the
 * same characteristic) and the overlap coefficient, so a finding that adds
 * one field to an existing one still counts as largely repetitive.
 */
export function findingSimilarity(a, b) {
  const fa = new Set(a.families || a.fields || []);
  const fb = new Set(b.families || b.fields || []);
  let inter = 0;
  for (const f of fa) if (fb.has(f)) inter += 1;
  const smaller = Math.min(fa.size, fb.size);
  const fieldSim = smaller ? inter / smaller : a.kind === b.kind && !fa.size && !fb.size ? 0.5 : 0;
  const kindSim = a.kind === b.kind ? 1 : 0.5;
  return fieldSim * kindSim;
}

/** Serialisable copy (drops functions). */
export function serialiseFinding(finding) {
  const { recheck, ...rest } = finding;
  return rest;
}
