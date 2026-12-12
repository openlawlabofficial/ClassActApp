/**
 * Mixed-type dissimilarity (Gower 1971) with explanations.
 *
 * Each feature contributes a dissimilarity in [0, 1]:
 *   numeric, temporal   |a − b| / range
 *   ordinal             |rank(a) − rank(b)| / (levels − 1)
 *   categorical, binary 0 if equal, 1 otherwise
 *   asymmetric binary   (derived "mentions" flags) — two absences are not a match
 *   multi-valued        Jaccard distance between the sets
 *   interval            1 − overlap / union of the two date ranges
 * A feature is skipped for a pair when either value is missing, so missing
 * information is never counted as a difference. The distance is the
 * weighted mean over the features compared.
 */

const DERIVED_INTERVAL = /^interval\./;

/**
 * Builds Gower features from fields. Fields derived from a date range
 * (start, end, duration, ongoing) are replaced by one interval feature on the
 * original range so the period is not counted several times.
 * @param {object} dataset
 * @param {object[]} fields
 * @param {object} [options]
 * @param {number[]} [options.rows]
 * @param {Map<string, number>|Record<string, number>} [options.weights]
 */
export function buildGowerFeatures(dataset, fields, options = {}) {
  const rows = options.rows || Array.from({ length: dataset.rowCount }, (_, i) => i);
  const weightOf = (key, field) => {
    const w = options.weights instanceof Map ? options.weights.get(key) : options.weights?.[key];
    const base = w ?? 1;
    return field.reliability === 'low' ? base * 0.5 : base;
  };
  const features = [];
  const usedIntervals = new Set();
  for (const field of fields) {
    if (DERIVED_INTERVAL.test(field.derivation || '')) {
      const source = dataset.fields.find((f) => f.key === field.derivedFrom);
      if (source && !usedIntervals.has(source.key)) {
        usedIntervals.add(source.key);
        const values = rows.map((r) => dataset.columns[source.key][r]);
        features.push({ key: source.key, label: source.label, type: 'interval', weight: weightOf(source.key, field), starts: Float64Array.from(values, (v) => (v ? v[0] : NaN)), ends: Float64Array.from(values, (v) => (v ? v[1] : NaN)) });
      }
      continue;
    }
    const column = rows.map((r) => dataset.columns[field.key][r]);
    const weight = weightOf(field.key, field);
    if (weight <= 0) continue;
    switch (field.type) {
      case 'numeric':
      case 'temporal': {
        const values = Float64Array.from(column, (v) => (typeof v === 'number' ? v : NaN));
        let min = Infinity;
        let max = -Infinity;
        for (const v of values) {
          if (Number.isNaN(v)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
        }
        const range = max - min;
        if (!(range > 0)) continue;
        features.push({ key: field.key, label: field.label, type: 'numeric', weight, values, range, unit: field.unit });
        break;
      }
      case 'ordinal': {
        const order = field.order || [];
        const values = Float64Array.from(column, (v) => {
          const idx = order.indexOf(v);
          return v === null || idx < 0 ? NaN : idx;
        });
        if (order.length < 2) continue;
        features.push({ key: field.key, label: field.label, type: 'numeric', weight, values, range: order.length - 1, levels: order });
        break;
      }
      case 'categorical':
      case 'binary': {
        const levels = [];
        const map = new Map();
        const codes = Int32Array.from(column, (v) => {
          if (v === null || v === undefined) return -1;
          if (!map.has(v)) {
            map.set(v, levels.length);
            levels.push(v);
          }
          return map.get(v);
        });
        if (levels.length < 2) continue;
        const asymmetric = Boolean(field.positiveOnly);
        features.push({ key: field.key, label: field.label, type: 'categorical', weight, codes, levels, asymmetric, absentCode: asymmetric ? map.get(false) ?? -2 : -2 });
        break;
      }
      case 'multi': {
        const sets = column.map((v) => (Array.isArray(v) && v.length ? new Set(v) : null));
        if (sets.every((s) => s === null)) continue;
        features.push({ key: field.key, label: field.label, type: 'multi', weight, sets });
        break;
      }
      default:
        break;
    }
  }
  return { features, rows, n: rows.length };
}

function featureDistance(feature, i, j) {
  switch (feature.type) {
    case 'numeric': {
      const a = feature.values[i];
      const b = feature.values[j];
      if (Number.isNaN(a) || Number.isNaN(b)) return null;
      return Math.min(1, Math.abs(a - b) / feature.range);
    }
    case 'categorical': {
      const a = feature.codes[i];
      const b = feature.codes[j];
      if (a < 0 || b < 0) return null;
      if (feature.asymmetric && a === feature.absentCode && b === feature.absentCode) return null;
      return a === b ? 0 : 1;
    }
    case 'multi': {
      const a = feature.sets[i];
      const b = feature.sets[j];
      if (!a || !b) return null;
      let inter = 0;
      for (const v of a) if (b.has(v)) inter += 1;
      const union = a.size + b.size - inter;
      return union ? 1 - inter / union : 0;
    }
    case 'interval': {
      const s1 = feature.starts[i];
      const e1 = feature.ends[i];
      const s2 = feature.starts[j];
      const e2 = feature.ends[j];
      if (Number.isNaN(s1) || Number.isNaN(s2)) return null;
      const overlap = Math.max(0, Math.min(e1, e2) - Math.max(s1, s2) + 1);
      const union = Math.max(e1, e2) - Math.min(s1, s2) + 1;
      return union > 0 ? 1 - overlap / union : 0;
    }
    default:
      return null;
  }
}

/**
 * Gower distance between rows i and j (positions within the feature rows).
 * @returns {{distance:number, compared:number, weight:number}}
 */
export function gowerDistance(gower, i, j) {
  let num = 0;
  let den = 0;
  let compared = 0;
  for (const feature of gower.features) {
    const d = featureDistance(feature, i, j);
    if (d === null) continue;
    num += feature.weight * d;
    den += feature.weight;
    compared += 1;
  }
  return { distance: den > 0 ? num / den : NaN, compared, weight: den };
}

/**
 * Explains a distance: which characteristics are shared, which differ and
 * which could not be compared because information is missing.
 */
export function explainDistance(gower, i, j, describe = defaultDescribe) {
  const parts = [];
  let den = 0;
  for (const feature of gower.features) {
    const d = featureDistance(feature, i, j);
    const entry = { key: feature.key, label: feature.label, weight: feature.weight, a: describe(feature, i), b: describe(feature, j) };
    if (d === null) {
      parts.push({ ...entry, status: 'not compared', distance: null });
    } else {
      den += feature.weight;
      parts.push({ ...entry, status: d === 0 ? 'same' : d >= 0.5 ? 'different' : 'similar', distance: d });
    }
  }
  for (const part of parts) part.contribution = part.distance === null || den === 0 ? 0 : (part.weight * part.distance) / den;
  const distance = parts.reduce((s, p) => s + p.contribution, 0);
  parts.sort((a, b) => b.contribution - a.contribution || a.label.localeCompare(b.label));
  return {
    distance: den > 0 ? distance : null,
    shared: parts.filter((p) => p.status === 'same').map(({ key, label, a }) => ({ key, label, value: a })),
    differing: parts.filter((p) => p.status === 'different' || p.status === 'similar'),
    notCompared: parts.filter((p) => p.status === 'not compared').map(({ key, label, a, b }) => ({ key, label, a, b })),
    parts,
  };
}

function defaultDescribe(feature, i) {
  switch (feature.type) {
    case 'numeric':
      return Number.isNaN(feature.values[i]) ? null : feature.levels ? feature.levels[feature.values[i]] : feature.values[i];
    case 'categorical':
      return feature.codes[i] < 0 ? null : feature.levels[feature.codes[i]];
    case 'multi':
      return feature.sets[i] ? [...feature.sets[i]] : null;
    case 'interval':
      return Number.isNaN(feature.starts[i]) ? null : [feature.starts[i], feature.ends[i]];
    default:
      return null;
  }
}
