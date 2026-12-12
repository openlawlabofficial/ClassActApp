import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDataset } from '../../lib/analysis/data/dataset.js';
import { buildCaseDataset } from '../../lib/analysis/data/case-dataset.js';
import { certificationIndicators, strengthOf } from '../../lib/analysis/cohesion/certification.js';
import { generateSyntheticCase } from './fixtures/synthetic-case.mjs';

/** 46 participants in Reno who share a policy and status, plus four who differ on rare values. */
function renoCase({ extra = [] } = {}) {
  const records = [];
  for (let i = 0; i < 46; i += 1) {
    records.push({
      id: `p${i}`, full_address: `${100 + i} Main St, Reno, NV 89501`, immigration_status: i % 10 === 0 ? 'Citizen' : 'Undocumented',
      selected_policies_or_practices: 'Unlawful detention', relief_sought: i % 2 ? 'Damages; Policy change' : 'Damages',
      relationship_to_harm: 'Directly affected', claimed_damages: 1000 + (i % 9) * 100,
    });
  }
  const odd = [
    ['Elko', 'Visa holder', 'Denied phone calls', 'Apology', 'Witness', 90000],
    ['Ely', 'Visa holder', 'Denied phone calls', 'Apology', 'Witness', 85000],
    ['Tonopah', 'Refugee', 'Excessive bail', 'Apology', 'Family member', 1200],
    ['Pioche', 'Refugee', 'Excessive bail', 'Apology', 'Family member', 1300],
  ];
  odd.forEach(([city, status, policy, relief, relationship, damages], i) => records.push({
    id: `odd${i}`, full_address: `${i + 1} Side Rd, ${city}, NV 893${10 + i}`, immigration_status: status,
    selected_policies_or_practices: policy, relief_sought: relief, relationship_to_harm: relationship, claimed_damages: damages,
  }));
  records.push(...extra);
  return buildDataset(records, { fieldOverrides: { selected_policies_or_practices: { label: 'Reported policy or practice' }, relief_sought: { label: 'Relief sought' } } });
}

const allRows = (dataset) => dataset.rowIds.map((_, i) => i);
const byKey = (report) => Object.fromEntries(report.criteria.map((c) => [c.key, c]));

test('commonality reports the common facts as plain statements with a strength label', () => {
  const dataset = renoCase();
  const report = certificationIndicators(dataset, allRows(dataset));
  const { commonality } = byKey(report);
  const texts = commonality.stats.map((s) => s.text);
  assert.ok(texts.includes('of participants are located in Reno'), texts.join(' | '));
  assert.ok(texts.includes('of participants report “Unlawful detention”'));
  assert.ok(texts.some((t) => /list “Undocumented” for “Immigration status”/i.test(t)));
  const reno = commonality.stats.find((s) => s.text === 'of participants are located in Reno');
  assert.equal(reno.count, 46);
  assert.equal(reno.of, 50);
  assert.ok(commonality.estimate.value > 0.8 && commonality.estimate.value < 1);
  assert.equal(commonality.strength, 'strong');
  // City, state and postal area restate one address: only one of them is a common fact.
  assert.equal(commonality.stats.filter((s) => s.key.startsWith('fact:full_address.')).length, 1);
});

test('serious outliers are identified, and removing them raises the estimate', () => {
  const dataset = renoCase();
  const rows = allRows(dataset);
  const report = certificationIndicators(dataset, rows);
  const { commonality, typicality, numerosity } = byKey(report);
  const serious = commonality.outliers.filter((o) => o.serious).map((o) => o.rowId).sort();
  assert.deepEqual(serious, ['odd0', 'odd1', 'odd2', 'odd3']);
  assert.ok(commonality.outliers.every((o) => o.differences.length));
  assert.ok(commonality.withoutOutliers.value > commonality.estimate.value);
  assert.equal(commonality.withoutOutliers.removed, 4);
  assert.ok(typicality.outliers.some((o) => o.rowId === 'odd0' && o.differences.some((d) => /Claimed damages/.test(d.label) && d.rare)));
  assert.equal(numerosity.withoutOutliers.value, 46);

  // Pruning recomputes every criterion on the remaining participants.
  const pruned = new Set(serious.map((id) => dataset.rowIds.indexOf(id)));
  const after = byKey(certificationIndicators(dataset, rows.filter((r) => !pruned.has(r)), { outliers: false }));
  assert.ok(Math.abs(after.commonality.estimate.value - commonality.withoutOutliers.value) < 1e-12);
  assert.equal(after.numerosity.estimate.value, 46);
  assert.equal(after.commonality.outliers, undefined);
});

test('a large alternative group is a division of the class, not a set of outliers', () => {
  const records = [];
  for (let i = 0; i < 60; i += 1) {
    records.push({ id: `r${i}`, selected_policies_or_practices: i < 33 ? 'Meal deductions' : 'Pre-shift checks', relief_sought: 'Back pay', relationship_to_harm: 'Employee' });
  }
  const dataset = buildDataset(records, { fieldOverrides: { selected_policies_or_practices: { label: 'Reported policy or practice' } } });
  const report = byKey(certificationIndicators(dataset, allRows(dataset), { route: 'b2' }));
  const conduct = report['b2-conduct'];
  assert.equal(conduct.outliers.length, 27);
  assert.ok(conduct.outliers.every((o) => !o.serious), 'members of a 45% group are not serious outliers');
  assert.equal(conduct.withoutOutliers, undefined);
  assert.ok(conduct.stats.some((s) => s.tone === 'division' && /divides the class/.test(s.text) && /Rule 23\(c\)\(5\)/.test(s.text)));
  assert.equal(report.predominance, undefined, 'route criteria follow the chosen route');
  assert.ok(report['b2-relief']);
});

test('missing values are never counted against a participant', () => {
  const dataset = renoCase({ extra: [{ id: 'blank', full_address: null, immigration_status: null, selected_policies_or_practices: 'Unlawful detention' }] });
  const { commonality } = byKey(certificationIndicators(dataset, allRows(dataset)));
  assert.ok(!commonality.outliers.some((o) => o.rowId === 'blank'));
  const reno = commonality.stats.find((s) => s.text === 'of participants are located in Reno');
  assert.equal(reno.of, 50);
  assert.equal(reno.missing, 1);
});

test('numerosity and share strength thresholds', () => {
  assert.equal(strengthOf({ kind: 'count', value: 40 }), 'strong');
  assert.equal(strengthOf({ kind: 'count', value: 39 }), 'moderate');
  assert.equal(strengthOf({ kind: 'count', value: 20 }), 'weak');
  assert.equal(strengthOf({ kind: 'share', value: 0.75 }), 'strong');
  assert.equal(strengthOf({ kind: 'share', value: 0.6 }), 'moderate');
  assert.equal(strengthOf({ kind: 'share', value: 0.2 }), 'weak');
  assert.equal(strengthOf({ kind: 'share', value: null }), 'unmeasured');
});

test('every route reports its criteria on the synthetic case, with representatives compared', () => {
  const synthetic = generateSyntheticCase();
  const dataset = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
  const rows = allRows(dataset);
  const expected = { b1: ['b1-standards', 'b1-fund'], b2: ['b2-conduct', 'b2-relief'], b3: ['predominance', 'superiority'] };
  for (const [route, keys] of Object.entries(expected)) {
    const report = certificationIndicators(dataset, rows, { route, representatives: [dataset.rowIds[0]] });
    assert.deepEqual(report.criteria.map((c) => c.key), ['numerosity', 'commonality', 'typicality', 'adequacy', ...keys]);
    for (const c of report.criteria) {
      assert.ok(c.title && c.rule && c.basis && c.question && c.limits && c.stats.length, `${c.key} is described`);
      assert.ok(['strong', 'moderate', 'weak', 'unmeasured'].includes(c.strength));
    }
  }
  const b3 = byKey(certificationIndicators(dataset, rows, { representatives: [dataset.rowIds[0]] }));
  assert.equal(b3.numerosity.estimate.value, 360);
  assert.ok(b3.typicality.stats.some((s) => s.key === `rep:${dataset.rowIds[0]}`));
  // The planted policy groups divide the class rather than appearing as outliers.
  assert.ok(b3.predominance.stats.some((s) => s.tone === 'division' && s.field === 'selected_policies_or_practices'));
  const superiorityLabels = b3.superiority.stats.map((s) => s.label);
  for (const factor of ['(A)', '(B)', '(C)', '(D)']) assert.ok(superiorityLabels.some((l) => l?.startsWith(factor)), `superiority factor ${factor}`);
});

test('incompatible standards needs both conduct and relief before it is estimated', () => {
  const build = (fields) => buildDataset(Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, ...fields(i) })));
  const b1 = (dataset) => byKey(certificationIndicators(dataset, allRows(dataset), { route: 'b1' }))['b1-standards'];

  const conductOnly = b1(build((i) => ({ reported_policy: i ? 'Unpaid overtime' : 'Other', responsible_manager: 'Supervisor A' })));
  assert.equal(conductOnly.estimate.value, null, 'two conduct characteristics without relief are not measured');
  assert.equal(conductOnly.strength, 'unmeasured');
  assert.equal(conductOnly.outliers, undefined);
  assert.ok(conductOnly.stats.some((s) => s.tone === 'gap' && /No relief sought is recorded/.test(s.text)));

  const reliefOnly = b1(build((i) => ({ relief_sought: 'Policy change', remedy_requested: i % 2 ? 'Injunction' : 'Back pay' })));
  assert.equal(reliefOnly.estimate.value, null, 'relief without conduct is not measured');
  assert.ok(reliefOnly.stats.some((s) => s.tone === 'gap' && /No reported conduct is recorded/.test(s.text)));

  // With both recorded, only participants with both entries are counted.
  const bothRecorded = b1(build((i) => ({ reported_policy: 'Unpaid overtime', relief_sought: i < 10 ? null : i < 40 ? 'Policy change' : 'Back pay' })));
  assert.equal(bothRecorded.estimate.value, 30 / 40);
  assert.equal(bothRecorded.strength, 'strong');
  assert.ok(bothRecorded.outliers.every((o) => !o.rowId.match(/^s[0-9]$/)), 'participants without a relief entry are not listed');
});
