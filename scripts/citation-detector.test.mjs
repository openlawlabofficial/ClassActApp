import assert from 'node:assert/strict';
import { detectCitations } from '../lib/citation-detector.js';

function getSingleMatch(text) {
  const matches = detectCitations(text);
  assert.equal(matches.length, 1, `Expected one match for: ${text}`);
  return matches[0];
}

const reporterWithPin = getSingleMatch('See 559 F.3d 123, 130–31 for details.');
assert.equal(reporterWithPin.normalized, '559 F.3d 123, 130-31');
assert.equal(reporterWithPin.components.volume, '559');
assert.equal(reporterWithPin.components.reporter, 'F.3d');
assert.equal(reporterWithPin.components.page, '123');
assert.equal(reporterWithPin.components.pinStart, '130');
assert.equal(reporterWithPin.components.pinEnd, '31');

const reporterSupp = getSingleMatch('As noted in 12 F. Supp. 3d 45, the court held ...');
assert.equal(reporterSupp.normalized, '12 F. Supp. 3d 45');
assert.equal(reporterSupp.components.reporter, 'F. Supp. 3d');

const wlMatch = getSingleMatch('See 2020 WL 1234567, at *3 (N.D. Cal.).');
assert.equal(wlMatch.kind, 'wl');
assert.equal(wlMatch.normalized, '2020 WL 1234567, at *3');
assert.equal(wlMatch.components.year, '2020');
assert.equal(wlMatch.components.number, '1234567');
assert.equal(wlMatch.components.pinpoint, '*3');

const overlapMatches = detectCitations('See 410 U.S. 113, 120 for the standard.');
assert.equal(overlapMatches.length, 1);
assert.equal(overlapMatches[0].normalized, '410 U.S. 113, 120');

const falsePositive = detectCitations('The value is 410 US 113 in the spreadsheet.');
assert.equal(falsePositive.length, 0);

console.log('Citation detector tests passed.');

// --- Wider coverage --------------------------------------------------------
import { citationTypeFor, reporterFromCitationText, setLearnedReporters } from '../lib/citation-detector.js';

const sample = 'See Roe v. Wade, 410 U.S. 113, 120 (1973); 42 U.S.C. § 1983; Fed. R. Civ. P. 12(b)(6); Id. at 121; 2020 WL 1234567, at *3; Smith v. Jones, 123 Cal. App. 4th 456 (2004); 28 C.F.R. § 35.130(b)(7); Cal. Bus. & Prof. Code § 17200; L.R. 7.1; Doe, supra, at 4; Roe, 410 U.S. at 153.';
const found = detectCitations(sample);
assert.deepEqual(found.map((match) => [match.kind, match.normalized]), [
  ['reporter', 'Roe v. Wade, 410 U.S. 113, 120 (1973)'],
  ['statute', '42 U.S.C. § 1983'],
  ['rule', 'Fed. R. Civ. P. 12(b)(6)'],
  ['short', 'Id. at 121'],
  ['wl', '2020 WL 1234567, at *3'],
  ['reporter', 'Smith v. Jones, 123 Cal. App. 4th 456 (2004)'],
  ['regulation', '28 C.F.R. § 35.130(b)(7)'],
  ['statute', 'Cal. Bus. & Prof. Code § 17200'],
  ['rule', 'L.R. 7.1'],
  ['short', 'Doe, supra, at 4'],
  ['short', '410 U.S. at 153'],
]);
const roe = found[0];
assert.equal(sample.slice(roe.start, roe.end), 'Roe v. Wade, 410 U.S. 113, 120 (1973)');
assert.deepEqual([roe.components.caseName, roe.components.court, roe.components.year], ['Roe v. Wade', null, '1973']);
assert.deepEqual(found.map(citationTypeFor), ['case', 'statute', 'rule', 'short', 'case', 'case', 'regulation', 'statute', 'rule', 'short', 'short']);

// Federal appellate and district parentheticals; regional reporters; F.4th.
{
  const [ninth] = detectCitations('Compare Doe v. City of Elmwood, 559 F.4th 12, 15–16 (9th Cir. 2023).');
  assert.equal(ninth.normalized, 'Doe v. City of Elmwood, 559 F.4th 12, 15-16 (9th Cir. 2023)');
  assert.equal(ninth.components.court, '9th Cir.');
  // A parallel cite stays inside one citation; the name stops at the first cite.
  const regionalText = 'Accord State v. Kelly, 97 N.J. 178, 478 A.2d 364 (1984).';
  const [regional] = detectCitations(regionalText);
  assert.equal(regionalText.slice(regional.start, regional.end), 'State v. Kelly, 97 N.J. 178, 478 A.2d 364 (1984)');
  assert.equal(regional.components.caseName, 'State v. Kelly');
  assert.equal(regional.components.reporter, 'A.2d');
  const [supp] = detectCitations('In re Apple Inc. Sec. Litig., 886 F. Supp. 2d 1180 (N.D. Cal. 2012).');
  assert.equal(supp.components.caseName, 'In re Apple Inc. Sec. Litig.');
  assert.equal(supp.components.court, 'N.D. Cal.');
}

// Prose containing "v." without a cite, or a cite without a name, stays plain.
assert.equal(detectCitations('The parties (plaintiff v. defendant) agree.').length, 0);
assert.equal(detectCitations('the rate went from 5 U.S. dollars to 6').length, 0);

// Learned reporters (the "improve detector" setting) extend detection.
assert.equal(detectCitations('12 Haw. App. 345').length, 0);
assert.equal(reporterFromCitationText('12 Haw. App. 345'), 'Haw. App.');
setLearnedReporters(['Haw. App.']);
assert.equal(detectCitations('See 12 Haw. App. 345, 350.')[0].normalized, '12 Haw. App. 345, 350');
setLearnedReporters([]);

console.log('Extended citation detector tests passed.');
