import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  pearson, spearman, mannWhitney, kruskalWallis, welchT, oneWayAnova, chiSquareIndependence, fisherExact, effectMagnitude,
} from '../../lib/analysis/stats/tests.js';
import { benjaminiHochberg, holm } from '../../lib/analysis/stats/multiple.js';
import { chiSquareSf, tTwoSided } from '../../lib/analysis/stats/distributions.js';
import { summarize, wilsonInterval, histogram, rank, frequencies } from '../../lib/analysis/stats/descriptive.js';
import { encode, mutualInformation, interactionInformation, conditionalMutualInformation } from '../../lib/analysis/stats/information.js';
import { bootstrapInterval, permutationPValue, splitHalf } from '../../lib/analysis/stats/resampling.js';
import { createRng } from '../../lib/analysis/core/random.js';

const ref = JSON.parse(readFileSync(new URL('./fixtures/reference-stats.json', import.meta.url), 'utf8'));
const { inputs } = ref;
const close = (actual, expected, tol = 1e-6, label = '') => {
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${label} expected ${expected}, got ${actual}`);
};

test('Pearson correlation matches scipy.stats.pearsonr', () => {
  const r = pearson(inputs.x, inputs.y);
  close(r.r, ref.pearson.r, 1e-9, 'r');
  close(r.p, ref.pearson.p, 1e-6, 'p');
  close(r.ci[0], ref.pearson.ci[0], 1e-6, 'ci low');
  close(r.ci[1], ref.pearson.ci[1], 1e-6, 'ci high');
});

test('Spearman correlation with ties matches scipy.stats.spearmanr', () => {
  const r = spearman(inputs.ties, inputs.ties2);
  close(r.r, ref.spearman.r, 1e-9, 'rho');
  close(r.p, ref.spearman.p, 1e-6, 'p');
});

test('Mann–Whitney U matches scipy (asymptotic, continuity, ties)', () => {
  const a = mannWhitney(inputs.g1, inputs.g2);
  close(a.u, ref.mannwhitney.u, 1e-9, 'U');
  close(a.p, ref.mannwhitney.p, 1e-6, 'p');
  const b = mannWhitney(inputs.ties, inputs.ties2);
  close(b.u, ref.mannwhitney_ties.u, 1e-9, 'U ties');
  close(b.p, ref.mannwhitney_ties.p, 1e-6, 'p ties');
  assert.ok(b.effect >= -1 && b.effect <= 1);
});

test('Kruskal–Wallis, Welch t and ANOVA match scipy', () => {
  const kw = kruskalWallis([inputs.g1, inputs.g2, inputs.g3]);
  close(kw.h, ref.kruskal.h, 1e-9, 'H');
  close(kw.p, ref.kruskal.p, 1e-6, 'p');
  const w = welchT(inputs.g1, inputs.g2);
  close(w.t, ref.welch.t, 1e-9, 't');
  close(w.df, ref.welch.df, 1e-9, 'df');
  close(w.p, ref.welch.p, 1e-6, 'p');
  const f = oneWayAnova([inputs.g1, inputs.g2, inputs.g3]);
  close(f.f, ref.anova.f, 1e-9, 'F');
  close(f.p, ref.anova.p, 1e-6, 'p');
});

test('Chi-square independence matches scipy.stats.chi2_contingency(correction=False)', () => {
  const c = chiSquareIndependence(inputs.table);
  close(c.chi2, ref.chi2.chi2, 1e-9, 'chi2');
  assert.equal(c.df, ref.chi2.df);
  close(c.p, ref.chi2.p, 1e-6, 'p');
  assert.ok(c.cramersV > 0 && c.cramersV < 1);
});

test('Fisher exact test matches scipy.stats.fisher_exact', () => {
  inputs.fisher_tables.forEach(([a, b, c, d], i) => {
    const f = fisherExact(a, b, c, d);
    close(f.p, ref.fisher[i].p, 1e-7, `p table ${i}`);
    if (ref.fisher[i].oddsRatio !== null && Number.isFinite(ref.fisher[i].oddsRatio)) close(f.oddsRatio, ref.fisher[i].oddsRatio, 1e-9);
  });
});

test('Benjamini–Hochberg matches statsmodels fdr_bh; Holm is monotone', () => {
  const q = benjaminiHochberg(inputs.pvals);
  q.forEach((value, i) => close(value, ref.bh[i], 1e-12, `q${i}`));
  const h = holm(inputs.pvals);
  h.forEach((value, i) => assert.ok(value >= inputs.pvals[i] - 1e-12));
  assert.deepEqual(benjaminiHochberg([null, 0.5]), [null, 0.5]);
});

test('Distribution tails match scipy', () => {
  for (const [x, df, p] of ref.chi2_sf) close(chiSquareSf(x, df), p, 1e-7, `chi2 sf ${x},${df}`);
  for (const [t, df, p] of ref.t_two_sided) close(tTwoSided(t, df), p, 1e-7, `t ${t},${df}`);
});

test('descriptive summaries, Wilson interval, histogram and ranks', () => {
  const s = summarize([1, 2, 3, 4, 100]);
  assert.equal(s.n, 5);
  assert.equal(s.median, 3);
  assert.equal(s.min, 1);
  assert.equal(s.max, 100);
  const [lo, hi] = wilsonInterval(8, 10);
  close(lo, 0.4901625, 1e-6);
  close(hi, 0.9433178, 1e-6);
  const h = histogram([1, 1, 2, 3, 5, 8, 13, 21]);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 8);
  assert.deepEqual(Array.from(rank([10, 20, 20, 30])), [1, 2.5, 2.5, 4]);
  const f = frequencies(['a', 'b', 'a', null, ['a', 'c']]);
  assert.deepEqual(f.entries[0], { value: 'a', count: 3 });
  assert.equal(f.missing, 1);
});

test('mutual information detects dependence; interaction information detects XOR', () => {
  const rng = createRng('mi');
  const n = 400;
  const a = [];
  const b = [];
  const t = [];
  for (let i = 0; i < n; i += 1) {
    const x = rng.next() < 0.5;
    const y = rng.next() < 0.5;
    a.push(x);
    b.push(y);
    t.push(x !== y);
  }
  const A = encode(a).codes;
  const B = encode(b).codes;
  const T = encode(t).codes;
  const miA = mutualInformation(A, T);
  assert.ok(miA.p > 0.01, 'A alone is not associated with the XOR target');
  const ii = interactionInformation(A, B, T);
  assert.ok(ii.synergy > 0.5, `synergy ${ii.synergy}`);
  assert.ok(ii.p < 1e-6);
  const cmi = conditionalMutualInformation(A, T, B);
  assert.ok(cmi.cmi > 0.5);
  const dep = mutualInformation(A, A);
  close(dep.normalised, 1, 1e-9);
});

test('resampling is seeded and reproducible', () => {
  const values = Array.from({ length: 50 }, (_, i) => i);
  const stat = (rows) => rows.reduce((s, r) => s + values[r], 0) / rows.length;
  const a = bootstrapInterval(50, stat, createRng('boot'), { runs: 100 });
  const b = bootstrapInterval(50, stat, createRng('boot'), { runs: 100 });
  assert.deepEqual(a, b);
  assert.ok(a.ci[0] < 24.5 && a.ci[1] > 24.5);
  const labels = values.map((v) => (v < 25 ? 1 : 0));
  const perm = permutationPValue(labels, (ls) => Math.abs(ls.slice(0, 25).reduce((s, v) => s + v, 0) - 12.5), createRng('perm'), { runs: 99 });
  assert.ok(perm.p < 0.05);
  const split = splitHalf(values, createRng('split'));
  assert.equal(split.discovery.length + split.validation.length, 50);
  assert.equal(effectMagnitude('r', 0.4), 'medium');
  assert.equal(effectMagnitude('lift', 0.4), 'large');
});
