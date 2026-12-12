/**
 * Probability distributions (thin wrappers over jStat) returning survival
 * functions with guards for degenerate inputs.
 */
import jStat from 'jstat';

const clampP = (p) => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : NaN);

export const normalCdf = (z) => jStat.normal.cdf(z, 0, 1);
export const normalSf = (z) => clampP(1 - jStat.normal.cdf(z, 0, 1));
export const normalInv = (p) => jStat.normal.inv(p, 0, 1);

/** Two-sided p-value for a standard normal statistic. */
export const normalTwoSided = (z) => clampP(2 * normalSf(Math.abs(z)));

/**
 * Upper regularised incomplete gamma Q(a, x), computed directly in the tail
 * (Numerical Recipes gser/gcf) so very small p-values do not underflow to 0
 * as 1 − cdf would.
 */
export function gammaQ(a, x) {
  if (x <= 0) return 1;
  const lnPre = -x + a * Math.log(x) - jStat.gammaln(a);
  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 1000; n += 1) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-16) break;
    }
    return clampP(1 - sum * Math.exp(lnPre));
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return clampP(Math.exp(lnPre) * h);
}

export function chiSquareSf(x, df) {
  if (!(df > 0) || !Number.isFinite(x)) return NaN;
  if (x <= 0) return 1;
  return gammaQ(df / 2, x / 2);
}

export function tTwoSided(t, df) {
  if (!(df > 0) || !Number.isFinite(t)) return NaN;
  return clampP(2 * (1 - jStat.studentt.cdf(Math.abs(t), df)));
}

export const tInv = (p, df) => jStat.studentt.inv(p, df);

export function fSf(f, df1, df2) {
  if (!(df1 > 0) || !(df2 > 0) || !Number.isFinite(f)) return NaN;
  if (f <= 0) return 1;
  return clampP(1 - jStat.centralF.cdf(f, df1, df2));
}

/** log of the binomial coefficient. */
export function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return jStat.gammaln(n + 1) - jStat.gammaln(k + 1) - jStat.gammaln(n - k + 1);
}

export const gammaln = (x) => jStat.gammaln(x);
