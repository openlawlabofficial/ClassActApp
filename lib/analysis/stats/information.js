/**
 * Information-theoretic association measures on discrete codes: entropy,
 * mutual information (with a G-test p-value), conditional mutual information
 * and interaction information, which reveals relationships that only appear
 * when several factors are considered together.
 */
import { chiSquareSf } from './distributions.js';

/**
 * Encodes values as integer codes; null/undefined become -1 (excluded).
 * @returns {{codes: Int32Array, levels: unknown[]}}
 */
export function encode(values) {
  const map = new Map();
  const levels = [];
  const codes = new Int32Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value === null || value === undefined) {
      codes[i] = -1;
      continue;
    }
    const key = typeof value === 'object' ? JSON.stringify(value) : value;
    let code = map.get(key);
    if (code === undefined) {
      code = levels.length;
      map.set(key, code);
      levels.push(value);
    }
    codes[i] = code;
  }
  return { codes, levels };
}

function jointCounts(codeArrays, rows) {
  const counts = new Map();
  let n = 0;
  for (const r of rows) {
    let key = '';
    let skip = false;
    for (const codes of codeArrays) {
      const c = codes[r];
      if (c < 0) {
        skip = true;
        break;
      }
      key += `${c},`;
    }
    if (skip) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
    n += 1;
  }
  return { counts, n };
}

function entropyOf(counts, n) {
  let h = 0;
  for (const c of counts.values()) {
    const p = c / n;
    h -= p * Math.log(p);
  }
  return h;
}

const allRows = (codes) => Array.from({ length: codes.length }, (_, i) => i);

/** Rows where every code array is present. */
function completeRows(codeArrays) {
  const n = codeArrays[0].length;
  const out = [];
  for (let i = 0; i < n; i += 1) if (codeArrays.every((codes) => codes[i] >= 0)) out.push(i);
  return out;
}

/** Entropy (nats) of the joint distribution of the given code arrays. */
export function jointEntropy(codeArrays, rows = completeRows(codeArrays)) {
  const { counts, n } = jointCounts(codeArrays, rows);
  return n ? entropyOf(counts, n) : 0;
}

const levelsIn = (codes, rows) => new Set(rows.map((r) => codes[r])).size;

/**
 * Mutual information I(X;Y) in nats over rows where both are present, with
 * the G-test (G = 2·N·I ~ χ² with (|X|-1)(|Y|-1) df) and normalised variants.
 */
export function mutualInformation(x, y) {
  const rows = completeRows([x, y]);
  const n = rows.length;
  if (n === 0) return { mi: 0, n: 0, p: null, normalised: 0 };
  const hx = jointEntropy([x], rows);
  const hy = jointEntropy([y], rows);
  const hxy = jointEntropy([x, y], rows);
  const mi = Math.max(0, hx + hy - hxy);
  const kx = levelsIn(x, rows);
  const ky = levelsIn(y, rows);
  const df = (kx - 1) * (ky - 1);
  const g = 2 * n * mi;
  return {
    mi,
    n,
    g,
    df,
    p: df > 0 ? chiSquareSf(g, df) : null,
    // Symmetric uncertainty: 2I / (H(X)+H(Y)) in [0,1].
    normalised: hx + hy > 0 ? (2 * mi) / (hx + hy) : 0,
    uncertaintyOfY: hy > 0 ? mi / hy : 0,
  };
}

/** I(X;Y|Z) in nats over rows where all three are present. */
export function conditionalMutualInformation(x, y, z) {
  const rows = completeRows([x, y, z]);
  if (!rows.length) return { cmi: 0, n: 0 };
  const hxz = jointEntropy([x, z], rows);
  const hyz = jointEntropy([y, z], rows);
  const hz = jointEntropy([z], rows);
  const hxyz = jointEntropy([x, y, z], rows);
  return { cmi: Math.max(0, hxz + hyz - hz - hxyz), n: rows.length };
}

/**
 * Interaction information for a pair of factors A, B and a target T:
 *   synergy = I(A,B;T) − I(A;T) − I(B;T)
 * Positive values mean A and B together say more about T than separately —
 * the signature of an interaction that single-factor analysis misses.
 * All terms are computed on the same complete rows.
 */
export function interactionInformation(a, b, t) {
  const rows = completeRows([a, b, t]);
  const n = rows.length;
  if (n === 0) return { synergy: 0, n: 0 };
  const ht = jointEntropy([t], rows);
  const mi = (codes) => jointEntropy(codes, rows) + ht - jointEntropy([...codes, t], rows);
  const iat = mi([a]);
  const ibt = mi([b]);
  const iabt = mi([a, b]);
  const ka = levelsIn(a, rows);
  const kb = levelsIn(b, rows);
  const kt = levelsIn(t, rows);
  // G-test of whether the pair adds information beyond A and B separately:
  // compares the joint model to the additive one; df approximates the
  // interaction parameters.
  const g = 2 * n * Math.max(0, iabt - Math.max(iat, ibt));
  const df = Math.max(1, (ka - 1) * (kb - 1) * (kt - 1));
  return {
    synergy: iabt - iat - ibt,
    jointMI: iabt,
    miA: iat,
    miB: ibt,
    targetEntropy: ht,
    n,
    g,
    df,
    p: chiSquareSf(g, df),
  };
}

export { allRows };
