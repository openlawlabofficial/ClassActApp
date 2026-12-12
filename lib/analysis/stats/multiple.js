/**
 * Multiple-comparison control. Automatic exploration tests many hypotheses,
 * so raw p-values are adjusted before any finding is called "supported".
 */

/**
 * Benjamini–Hochberg adjusted p-values (q-values), as statsmodels
 * multipletests(method='fdr_bh'). Null entries stay null.
 * @param {(number|null)[]} pvalues
 * @returns {(number|null)[]}
 */
export function benjaminiHochberg(pvalues) {
  const indexed = [];
  pvalues.forEach((p, i) => {
    if (typeof p === 'number' && Number.isFinite(p)) indexed.push([p, i]);
  });
  const m = indexed.length;
  const out = pvalues.map(() => null);
  if (!m) return out;
  indexed.sort((a, b) => a[0] - b[0]);
  let running = 1;
  for (let k = m - 1; k >= 0; k -= 1) {
    const [p, i] = indexed[k];
    running = Math.min(running, (p * m) / (k + 1));
    out[i] = Math.min(1, running);
  }
  return out;
}

/** Holm–Bonferroni adjusted p-values (family-wise error control). */
export function holm(pvalues) {
  const indexed = [];
  pvalues.forEach((p, i) => {
    if (typeof p === 'number' && Number.isFinite(p)) indexed.push([p, i]);
  });
  const m = indexed.length;
  const out = pvalues.map(() => null);
  indexed.sort((a, b) => a[0] - b[0]);
  let running = 0;
  indexed.forEach(([p, i], k) => {
    running = Math.max(running, Math.min(1, (m - k) * p));
    out[i] = running;
  });
  return out;
}
