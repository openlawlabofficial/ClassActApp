import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisCaption, combination, countLabel, describeFilter, distributionCaption, matchingRecords, outcomeComparison } from '../../lib/analysis/discovery/language.js';

test('unknown field combinations preserve labels, missingness and polarity', () => {
  const items = [
    { fieldLabel: 'ADA claim reported', kind: 'eq', value: false, label: 'ADA claim reported: No' },
    { fieldLabel: 'Shift', kind: 'missing' },
    { label: 'Service period in 2025', kind: 'range' },
  ];
  const expected = '“No” for “ADA claim reported”, no entry for “Shift” and “Service period in 2025”';
  assert.equal(combination(items), expected);
  assert.equal(combination(structuredClone(items)), expected);
});

test('distributions distinguish a tie, one missing entry and an empty population', () => {
  const field = { label: 'Reported practice' };
  assert.match(distributionCaption(field, { frequencies: [{ value: 'A', count: 2 }, { value: 'B', count: 2 }], missing: 1 }), /2 values tie.*2 records each. 1 record has no entry/);
  assert.equal(distributionCaption(field, { missing: 1 }), 'No value is recorded for Reported practice in 1 record.');
  assert.equal(distributionCaption(field, { missing: 0 }), '');
});

test('outcome comparisons name the level and both denominators', () => {
  assert.equal(outcomeComparison('Reported injury', false, { rate: 1 / 3, configuration: 'group A' }, { rate: 0, configuration: 'group B' }),
    'For Reported injury, “No” was recorded in 33.3% of records matching group A, compared with 0% of records matching group B.');
});

test('correlations omit undefined coefficients and use the pair-specific count', () => {
  const dataset = { fields: [{ key: 'a', label: 'Age' }, { key: 'b', label: 'Hours' }] };
  const caption = analysisCaption({ type: 'correlation', pairs: [{ r: null }, { a: 'a', b: 'b', r: -0.8, n: 12 }] }, null, dataset);
  assert.match(caption, /Age and Hours.*-0.8 across 12 paired records/);
});

test('matching captions agree with the count and preserve imported words verbatim', () => {
  const items = [
    { fieldLabel: 'ADA claim reported', kind: 'eq', value: false, label: 'ADA claim reported: No' },
    { fieldLabel: 'Shift', kind: 'missing' },
  ];
  assert.equal(matchingRecords(1, items, 0.125),
    '1 record meets all of these conditions (12.5%). The record lists “No” for “ADA claim reported” and has no entry for “Shift”.');
  assert.match(matchingRecords(2, items), /^2 records meet .* These records list .* and have /);
  assert.equal(countLabel(2, 'city'), '2 cities');
  assert.match(distributionCaption({ label: 'Field' }, { frequencies: [{ value: 'eBay <Q>', count: 1 }] }), /^“eBay <Q>” is /);
});

test('filter descriptions preserve Boolean grouping and distinguish missing from No', () => {
  const fields = [{ key: 'claim', label: 'ADA claim reported', type: 'binary' }, { key: 'shift', label: 'Shift' }];
  const filter = { all: [
    { any: [{ field: 'claim', op: 'eq', value: 'false' }, { field: 'claim', op: 'missing' }] },
    { not: { field: 'shift', op: 'eq', value: 'Night' } },
  ] };
  assert.equal(describeFilter(filter, fields),
    '((“ADA claim reported” is equal to “No” or “ADA claim reported” is missing) and not (“Shift” is equal to “Night”))');
});

test('outcome captions show group-specific denominators when supplied', () => {
  assert.match(outcomeComparison('Injury', true,
    { rate: 0.5, n: 16, configuration: 'group A' }, { rate: 0.1, n: 10, configuration: 'group B' }),
    /50% of records matching group A \(16 records in that group\), compared with 10% of records matching group B \(10 records in that group\)/);
});
