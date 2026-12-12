/**
 * Bridging analysis for one participant: why they look unusual, and what —
 * if anything — connects them to the rest of the class. Differences are
 * always reported alongside connections; a favourable connection never
 * hides an unfavourable difference.
 */
import { buildGowerFeatures, explainDistance, gowerDistance } from '../distance/gower.js';
import { itemMatches } from '../data/itemize.js';
import { hdbscan } from '../clustering/hdbscan.js';
import { ValidationError } from '../core/errors.js';
import { formatValue } from '../data/dataset.js';
import { countLabel, countStatement, joined, statement } from '../discovery/language.js';

const pct = (v) => `${Math.round(v * 100)}%`;

/**
 * @param {object} state - from analyzeCohesion
 * @param {string} rowId
 */
export function bridgeParticipant(state, rowId, ctx) {
  const { dataset, prepared, patterns, sampleRows, matrix, clusterPart, outlierPart } = state;
  const row = dataset.rowIds.indexOf(String(rowId));
  if (row < 0) throw new ValidationError(`No participant with id “${rowId}”.`);
  const position = prepared.rows.indexOf(row);
  if (position < 0) throw new ValidationError(`Participant “${rowId}” is outside the population analysed.`);
  const samplePos = sampleRows.indexOf(row);
  const { it } = patterns;
  const n = prepared.n;
  const own = new Set(it.transactions[position]);

  // What makes the participant unusual.
  const rare = [...own].map((i) => it.items[i]).filter((item) => item.support < 0.15)
    .sort((a, b) => a.support - b.support)
    .map((item) => ({ label: item.label, field: item.field, share: item.support }));
  const lacking = [];
  for (const item of it.items) {
    if (item.support < 0.6 || own.has(item.index)) continue;
    const value = dataset.columns[item.field][row];
    const missing = value === null || value === undefined;
    lacking.push({ label: item.label, field: item.field, share: item.support, theirValue: missing ? null : formatValue(prepared.fieldByKey.get(item.field), value), missing });
  }
  const extremes = [];
  for (const field of prepared.fields.filter((f) => f.type === 'numeric')) {
    const v = dataset.columns[field.key][row];
    if (typeof v !== 'number') continue;
    const values = prepared.rows.map((r) => dataset.columns[field.key][r]).filter((x) => typeof x === 'number').sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    const mad = values.map((x) => Math.abs(x - median)).sort((a, b) => a - b)[Math.floor(values.length / 2)] * 1.4826;
    const z = mad > 0 ? (v - median) / mad : 0;
    if (Math.abs(z) >= 2.5) extremes.push({ label: field.label, field: field.key, value: v, median, robustZ: z });
  }

  // Patterns: which include them, which they narrowly miss.
  const included = [];
  const nearMisses = [];
  for (const p of patterns.top) {
    const matches = p.items.map((item) => itemMatches(item, dataset.columns[item.field][row]));
    const hit = matches.filter(Boolean).length;
    if (hit === matches.length) included.push({ label: p.label, share: p.support });
    else if (hit === matches.length - 1 && matches.length >= 2) {
      const missedItem = p.items[matches.indexOf(false)];
      const value = dataset.columns[missedItem.field][row];
      nearMisses.push({
        label: p.label,
        share: p.support,
        differsOn: missedItem.label,
        theirValue: value === null || value === undefined ? null : formatValue(prepared.fieldByKey.get(missedItem.field), value),
        becauseMissing: value === null || value === undefined,
      });
    }
  }

  // Nearest participants with explanations.
  let gower;
  let selfIndex;
  let candidates;
  if (samplePos >= 0) {
    gower = prepared.gower(sampleRows, state.weights.size ? state.weights : undefined);
    selfIndex = samplePos;
    candidates = sampleRows.map((_, i) => i).filter((i) => i !== samplePos);
  } else {
    const rows = [...sampleRows, row];
    gower = buildGowerFeatures(dataset, prepared.fields, { rows, weights: state.weights.size ? state.weights : undefined });
    selfIndex = rows.length - 1;
    candidates = sampleRows.map((_, i) => i);
  }
  const distances = candidates.map((i) => ({ i, d: samplePos >= 0 ? matrix.get(samplePos, i) : gowerDistance(gower, selfIndex, i).distance }))
    .filter((x) => Number.isFinite(x.d))
    .sort((a, b) => a.d - b.d || a.i - b.i);
  const nearest = distances.slice(0, 5).map(({ i, d }) => {
    const exp = explainDistance(gower, selfIndex, i);
    return {
      rowId: dataset.rowIds[sampleRows[i]],
      distance: d,
      group: clusterPart.main.labels[i],
      shared: exp.shared.slice(0, 8).map((s) => `${s.label}: ${Array.isArray(s.value) ? s.value.join('; ') : s.value}`),
      differing: exp.differing.slice(0, 5).map((p) => ({ label: p.label, theirs: p.a, other: p.b })),
    };
  });

  // Typical within-group distance, for judging closeness.
  const within = [];
  const labels = clusterPart.main.labels;
  for (let a = 0; a < Math.min(labels.length, 400); a += 1) {
    for (let b = a + 1; b < Math.min(labels.length, 400); b += 1) if (labels[a] >= 0 && labels[a] === labels[b]) within.push(matrix.get(a, b));
  }
  within.sort((a, b) => a - b);
  const typicalWithin = within.length ? within[Math.floor(within.length / 2)] : null;

  // A smaller subgroup: close neighbours who are close to each other too.
  let smallerSubgroup = null;
  if (typicalWithin !== null) {
    const close = distances.filter((x) => x.d <= typicalWithin).slice(0, 12).map((x) => x.i);
    if (close.length >= 2) {
      let pairs = 0;
      let tight = 0;
      for (let a = 0; a < close.length; a += 1) for (let b = a + 1; b < close.length; b += 1) {
        pairs += 1;
        if (matrix.get(close[a], close[b]) <= typicalWithin) tight += 1;
      }
      if (pairs && tight / pairs >= 0.6) {
        const sharedCounts = new Map();
        for (const i of close) {
          for (const s of explainDistance(gower, selfIndex, i).shared) {
            const key = `${s.label}: ${Array.isArray(s.value) ? s.value.join('; ') : s.value}`;
            sharedCounts.set(key, (sharedCounts.get(key) || 0) + 1);
          }
        }
        smallerSubgroup = {
          size: close.length + 1,
          members: close.map((i) => dataset.rowIds[sampleRows[i]]),
          shared: [...sharedCounts.entries()].filter(([, c]) => c >= close.length * 0.8).map(([k]) => k).slice(0, 8),
        };
      }
    }
  }

  // Connections to the wider class through combinations they share.
  const connections = [];
  for (const set of patterns.mined.itemsets) {
    if (set.items.length < 2 || !set.items.every((i) => own.has(i))) continue;
    connections.push({ items: set.items.map((i) => it.items[i].label), share: set.count / n, count: set.count });
  }
  connections.sort((a, b) => b.share * b.items.length - a.share * a.items.length || b.share - a.share);
  const alternativeConnections = connections.filter((c, k) => connections.findIndex((o) => o.items.join() === c.items.join()) === k).slice(0, 5);

  // Higher-order relationships: combinations the participant shares with
  // others beyond what lower-order relationships predict, and combinations
  // that are rarer than expected.
  const higherOrder = { connections: [], differences: [], notRecorded: [] };
  for (const rel of state.higherOrder || []) {
    if (rel.tier !== 'supported' && rel.tier !== 'robust') continue;
    const cell = rel.cellOf(position);
    if (cell < 0) {
      higherOrder.notRecorded.push(rel.label);
      continue;
    }
    const stats = rel.cellStats.get(cell);
    const entry = {
      relationship: rel.label,
      order: rel.order,
      emergent: rel.emergent,
      combination: rel.configLabel(cell),
      sharedWith: stats ? Math.round(stats.observed) - 1 : null,
      expected: stats ? stats.expected : null,
    };
    if (rel.overCells.has(cell)) higherOrder.connections.push(entry);
    else if (rel.underCells.has(cell)) higherOrder.differences.push(entry);
  }

  // Missing information.
  const missingFields = prepared.fields.filter((f) => {
    const v = dataset.columns[f.key][row];
    return v === null || v === undefined;
  }).map((f) => f.label);
  const nearestDistance = distances[0]?.d ?? null;
  let imputedNearest = null;
  if (missingFields.length && samplePos >= 0) {
    // Count missing comparisons as differences (a pessimistic assumption) to see how much missingness shields the participant.
    const pessimistic = candidates.map((i) => pessimisticDistance(gower, selfIndex, i)).sort((a, b) => a - b);
    imputedNearest = pessimistic[0] ?? null;
  }

  // Classification under alternative defensible assumptions.
  const assumptions = [];
  if (samplePos >= 0) {
    assumptions.push({ setting: `Density clustering, minimum group ${clusterPart.minClusterSize}`, group: labels[samplePos], outlier: outlierPart.perParticipant[samplePos].outlier });
    for (const variant of state.stabilityPart.variants) {
      const k = variant.picks.indexOf(samplePos);
      if (k < 0) continue;
      assumptions.push({ setting: describeVariant(variant), group: variant.labels[k], outlier: variant.labels[k] < 0 });
    }
    const leaf = hdbscan(matrix, { minClusterSize: clusterPart.minClusterSize, minSamples: clusterPart.minSamples, clusterSelectionMethod: 'leaf' });
    assumptions.push({ setting: 'Finer-grained groups (leaf selection)', group: leaf.labels[samplePos], outlier: leaf.labels[samplePos] < 0 });
  }
  const outlierRuns = assumptions.filter((a) => a.outlier).length;
  const status = samplePos >= 0 ? {
    group: labels[samplePos],
    outlier: outlierPart.perParticipant[samplePos].outlier,
    flaggedBy: outlierPart.perParticipant[samplePos].flaggedBy,
    robustness: assumptions.length ? (outlierRuns === assumptions.length ? 'unusual under every setting tried' : outlierRuns === 0 ? 'typical under every setting tried' : `unusual under ${outlierRuns} of ${assumptions.length} settings`) : null,
  } : { group: null, outlier: null, flaggedBy: [], robustness: 'not in the sample used for grouping' };

  const summary = [];
  if (rare.length) summary.push(statement('This record', 'have',
    `unusual characteristics, including ${joined(rare.slice(0, 3).map(r => `${r.label} (${pct(r.share)} of participants)`))}`));
  const differences = lacking.filter(l => !l.missing).slice(0, 3);
  if (differences.length) summary.push(statement('This record', 'differ',
    `from most participants on ${joined(differences.map(l => `${l.label} (${pct(l.share)} share it)`))}`));
  if (extremes.length) summary.push(`Extreme values: ${extremes.map((e) => `${e.label} ${e.value} (median ${e.median})`).join('; ')}.`);
  if (alternativeConnections.length) summary.push(`Connected to the class through: ${alternativeConnections.slice(0, 2).map((c) => `${c.items.join(' + ')} (${pct(c.share)} share this)`).join('; ')}.`);
  if (higherOrder.connections.length) summary.push(`Shares a combination of ${higherOrder.connections[0].order} characteristics with ${higherOrder.connections[0].sharedWith} others that is more common than the characteristics' lower-order relationships predict: ${higherOrder.connections[0].combination}.`);
  if (higherOrder.differences.length) summary.push(`Holds a combination rarer than expected: ${higherOrder.differences[0].combination} (${higherOrder.differences[0].sharedWith + 1} participants against ${higherOrder.differences[0].expected.toFixed(0)} expected).`);
  if (smallerSubgroup) summary.push(statement('This participant', 'belong', `to a small group of ${countLabel(smallerSubgroup.size, 'similar participant')}`));
  if (missingFields.length) {
    const labels = joined(missingFields.slice(0, 4));
    summary.push(countStatement(missingFields.length, 'characteristic', 'be',
      `missing from this record (${missingFields.length > 4 ? 'including ' : ''}${labels}), so some comparisons could not be made`));
  }
  if (status.robustness) summary.push(`Classification: ${status.robustness}.`);

  return {
    participant: String(rowId),
    status,
    differences: { rareCharacteristics: rare.slice(0, 10), lacksCommonCharacteristics: lacking.slice(0, 10), extremeValues: extremes },
    patterns: { included: included.slice(0, 10), nearMisses: nearMisses.slice(0, 10) },
    nearest,
    typicalWithinGroupDistance: typicalWithin,
    smallerSubgroup,
    alternativeConnections,
    higherOrder,
    missingInformation: {
      fields: missingFields,
      share: prepared.fields.length ? missingFields.length / prepared.fields.length : 0,
      nearestDistance,
      nearestDistanceIfMissingCountedAsDifferent: imputedNearest,
      note: missingFields.length
        ? 'Missing values are skipped rather than counted as differences. The pessimistic distance shows how far the participant could be if every missing value differed.'
        : 'No missing values among the characteristics analysed.',
    },
    assumptions,
    summary,
  };
}

function pessimisticDistance(gower, i, j) {
  const { distance, weight } = gowerDistance(gower, i, j);
  const totalWeight = gower.features.reduce((s, f) => s + f.weight, 0);
  if (!totalWeight) return 1;
  const known = Number.isNaN(distance) ? 0 : distance * weight;
  return (known + (totalWeight - weight)) / totalWeight;
}

function describeVariant(variant) {
  switch (variant.kind) {
    case 'subsample':
      return `80% subsample, minimum group ${variant.minClusterSize}`;
    case 'smaller-groups':
      return `Smaller minimum group (${variant.minClusterSize})`;
    case 'larger-groups':
      return `Larger minimum group (${variant.minClusterSize})`;
    case 'without-text-derived':
      return 'Excluding characteristics derived from free text';
    default:
      return variant.kind;
  }
}
