// Runs synthetic filings through the PDF importer exactly as the
// app does (pdf.js text content -> lib/pdf-text-layout.js ->
// lib/pdf-layout-structure.js) and checks two things:
//
//   1. The specific faults found in the service motion import stay fixed, and
//      the conventions the synthetic filings exercise are recognised.
//   2. Each filing's converted outline matches its golden file, so any
//      change to the importer shows up as a reviewable diff.
//
// After an intended change, regenerate the goldens and review the diff:
//   node scripts/pdf-import-corpus.test.mjs --update
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutPagesToTiptapDocument } from '../lib/pdf-layout-structure.js';
import { fieldValues } from '../lib/document-fields.js';
import { nestDocumentSections, sectionOutline } from '../lib/document-sections.js';
import { loadPdfPageLayouts, outlineDocument, textOf } from './lib/pdf-fixtures.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const goldenDir = path.join(root, 'scripts/fixtures/golden');
const update = process.argv.includes('--update');

const FIXTURES = {
  'service-motion': 'scripts/fixtures/filings/service-motion.pdf',
  'corporate-disclosure': 'scripts/fixtures/filings/corporate-disclosure.pdf',
  'letterhead-motion': 'scripts/fixtures/filings/letterhead-motion.pdf',
  'stamped-opposition': 'scripts/fixtures/filings/stamped-opposition.pdf',
  'stipulation-order': 'scripts/fixtures/filings/stipulation-order.pdf',
  'memorandum-sections': 'scripts/fixtures/filings/memorandum-sections.pdf',
};

const docs = {};
for (const [name, file] of Object.entries(FIXTURES)) {
  // Section detection runs on every import (app.js importDocumentAsTemplate).
  docs[name] = nestDocumentSections(layoutPagesToTiptapDocument(await loadPdfPageLayouts(path.join(root, file))));
  assert.ok(docs[name], `${name} converts`);
}

const all = (node, predicate, found = []) => {
  if (predicate(node)) found.push(node);
  (node?.content || []).forEach((child) => all(child, predicate, found));
  return found;
};
const ofType = (doc, type) => all(doc, (node) => node?.type === type);
const types = (doc) => doc.content.map((node) => node.type);
const values = (node, name) => fieldValues(node).filter(([field]) => field === name).map(([, value]) => value);

// --- Service motion with two certificates ------
{
  const doc = docs['service-motion'];
  assert.deepEqual(types(doc), [
    'courtHeading', 'captionBlock', 'titleBlock', 'paragraph',
    'closingBlock', 'signatureBlock', 'certificateBlock', 'certificateBlock',
  ]);
  // "Respectfully submitted, / MORGAN Q. EXAMPLE / United States Attorney"
  // used to be deleted by the clerk's-stamp filter.
  assert.equal(textOf(doc.content[4]), 'Respectfully submitted,');
  const [signature] = ofType(doc, 'signatureBlock');
  assert.deepEqual(values(signature, 'principal'), ['MORGAN Q. EXAMPLE\nUnited States Attorney']);
  assert.deepEqual(values(signature, 'electronicSignature'), ['/s/ Jordan R. Sample']);
  assert.equal(signature.attrs.signerName, 'JORDAN R. SAMPLE');
  assert.equal(signature.attrs.signerTitle, 'Assistant U.S. Attorney');
  assert.deepEqual(values(signature, 'signerAddress'), ['Example Federal Courthouse\n100 Example Way, Suite 100\nExample, MA 00000']);
  assert.deepEqual(values(signature, 'signerPhone'), ['(617) 555-0102']);
  assert.deepEqual(values(signature, 'signingDate'), ['February 24, 2026']);
  // The signature block no longer swallows either certificate.
  assert.doesNotMatch(textOf(signature), /CERTIFICAT/);
  const certificates = ofType(doc, 'certificateBlock');
  assert.deepEqual(certificates.map((node) => node.attrs.title), ['CERTIFICATION UNDER L.R. 7.1', 'CERTIFICATE OF SERVICE']);
  certificates.forEach((certificate) => {
    const [own] = ofType(certificate, 'signatureBlock');
    assert.equal(own.attrs.signerName, 'JORDAN R. SAMPLE');
  });
  // The body is one left-aligned paragraph with its first-line indent, and
  // the "Cross-" / "Motion" line break joins without a space.
  const body = doc.content[3];
  assert.equal(body.attrs.textAlign, undefined);
  assert.equal(body.attrs.firstLineIndent, 36);
  assert.match(textOf(body), /^The United States of America moves.*Cross-Motion to Dismiss.*Federal Defendant\.$/);
  // Caption: the first row is inside the caption, one field per party, and
  // only the separating comma is stripped ("minor X.Y." keeps its period).
  const caption = doc.content[1];
  assert.deepEqual(values(caption, 'partyName'), [
    'AVERY SAMPLE, on behalf of\nminor X.Y.',
    'UNITED STATES DEPARTMENT OF\nEDUCATION AND EXAMPLE STATE\nBOARD OF EDUCATION',
  ]);
  assert.deepEqual(values(caption, 'partyRole'), ['Plaintiff', 'Defendants']);
  assert.deepEqual(values(caption, 'caseNumber'), ['26-00042-TST']);
  // The three title lines are one title field.
  assert.deepEqual(values(doc.content[2], 'documentTitle'), [
    'UNITED STATES’S CROSS-MOTION TO DISMISS, OR,\nIN THE ALTERNATIVE, TO REQUIRE THE PLAINTIFF\nTO EFFECT PROPER SERVICE ON THE FEDERAL DEFENDANT',
  ]);
  // The footer page number is page furniture, recorded but not kept.
  assert.ok(!all(doc, (node) => node?.type === 'paragraph' && textOf(node) === '2').length);
  assert.deepEqual(doc.sourceLayout.pageNumbers, [{ page: 2, text: '2' }]);
  // Measured spacing: the body is double-spaced, the caption single-spaced.
  assert.equal(doc.sourceLayout.lineSpacing, 2.15);
  assert.equal(caption.attrs.lineSpacing, 1.05);
  // Every block records its source page.
  assert.deepEqual(doc.content.map((node) => node.attrs.sourcePage), [1, 1, 1, 1, 2, 2, 2, 2]);
  // The signature column is an indent, not right alignment.
  assert.ok(all(doc, (node) => node?.attrs?.textAlign === 'right').length === 0);
  assert.equal(signature.content[0].attrs.indent, 252);
}

// --- Demo v. Sample Records, S.D. Fla. ------------------------------
{
  const doc = docs['corporate-disclosure'];
  const text = textOf(doc);
  // The "Entered on FLSD Docket" header and the page-2 running case number
  // are furniture; words split across pdf.js items are rejoined.
  assert.doesNotMatch(text, /Entered on FLSD Docket/);
  assert.equal((text.match(/Case No\. 9:26-cv-00071-TST/g) || []).length, 1);
  assert.match(text, /Pursuant to Federal Rule of Civil Procedure 7\.1, Defendant, Sample Records, LLC,/);
  assert.match(text, /R\. Casey Example/);
  assert.doesNotMatch(text, /Exampl e|Federa l/);
  // Body lines are not centred (the old margin came from the ECF header).
  assert.ok(!all(doc, (node) => node?.type === 'paragraph' && node.attrs?.textAlign === 'center' && textOf(node).length > 60).length);
  assert.deepEqual(types(doc), ['courtHeading', 'captionBlock', 'titleBlock', 'paragraph', 'signatureBlock', 'certificateBlock']);
  const signature = doc.content[4];
  assert.deepEqual(values(signature, 'representedParty'), ['Defendant']);
  assert.deepEqual(values(signature, 'signerFirm'), ['Avery Q. Demo, P.A.']);
  assert.deepEqual(values(signature, 'electronicSignature'), ['s/ R. Casey Example']);
  assert.equal(signature.attrs.signerName, 'R. Casey Example');
}

// --- N.D. Cal. style: letterhead, title in the caption, block quote ---------
{
  const doc = docs['letterhead-motion'];
  assert.deepEqual(types(doc).slice(0, 4), ['attorneyBlock', 'representationLine', 'courtHeading', 'captionBlock']);
  assert.deepEqual(fieldValues(doc.content[1]), [['representedParty', 'Plaintiff\nRIVERA HOLDINGS, INC.']]);
  const caption = doc.content[3];
  assert.deepEqual(values(caption, 'documentTitle'), ["PLAINTIFF'S NOTICE OF MOTION AND\nMOTION FOR PRELIMINARY\nINJUNCTION"]);
  assert.deepEqual(values(caption, 'hearingDate'), ['March 5, 2027']);
  assert.deepEqual(values(caption, 'hearingTime'), ['10:00 a.m.']);
  assert.deepEqual(values(caption, 'assignedJudge'), ['Hon. Alex B. Carter']);
  // "NORTHSTAR LOGISTICS LLC, a Delaware )" arrives as one text run.
  assert.deepEqual(values(caption, 'partyName'), [
    'RIVERA HOLDINGS, INC., a California\ncorporation',
    'NORTHSTAR LOGISTICS LLC, a Delaware\nlimited liability company',
  ]);
  assert.ok(ofType(doc, 'heading').some((node) => textOf(node) === 'I. INTRODUCTION'));
  const [quote] = ofType(doc, 'blockquote');
  assert.match(textOf(quote), /^A plaintiff seeking.*public interest\.$/);
  assert.equal(quote.attrs.indent, 36);
  assert.equal(doc.sourceLayout.footerText, "PL.'S MOT. FOR PRELIM. INJ. - CASE NO. 3:26-cv-01234-ABC");
  assert.equal(doc.sourceLayout.pageNumbers.length, 3);
  const [closing] = ofType(doc, 'closingBlock');
  assert.deepEqual(fieldValues(closing), [['signingDate', 'February 1, 2027']]);
  const [signature] = ofType(doc, 'signatureBlock');
  assert.deepEqual(fieldValues(signature), [
    ['signerFirm', 'EXAMPLE LAW GROUP LLP'],
    ['electronicSignature', '/s/ Jane Q. Advocate'],
    ['signerName', 'Jane Q. Advocate'],
    ['representedParty', 'Plaintiff\nRIVERA HOLDINGS, INC.'],
  ]);
  assert.equal(types(doc).at(-1), 'certificateBlock');
  assert.doesNotMatch(textOf(doc), /PL\.'S MOT\./);
}

// --- D. Colo. style: FILED stamp, caption without a brace -------------------
{
  const doc = docs['stamped-opposition'];
  assert.doesNotMatch(textOf(doc), /FILED|CLERK, U\.S\.|JAN 12 2027/);
  assert.deepEqual(types(doc), ['courtHeading', 'captionBlock', 'titleBlock', 'paragraph', 'paragraph', 'closingBlock', 'signatureBlock', 'certificateBlock']);
  const caption = doc.content[1];
  assert.deepEqual(values(caption, 'caseNumber'), ['1:26-cv-04567-DEF']);
  assert.deepEqual(values(caption, 'partyRole'), ['Plaintiff', 'Defendants']);
  assert.deepEqual(values(caption, 'partyName'), ['MARGARET T. OKAFOR', 'CITY OF ELMWOOD, and\nOFFICER DANIEL REYES, in his individual capacity']);
  const signature = doc.content[6];
  assert.deepEqual(fieldValues(signature).map(([name]) => name), [
    'electronicSignature', 'signerName', 'signerFirm', 'signerAddress', 'signerPhone', 'signerEmail', 'representedParty',
  ]);
}

// --- E.D. Va. style: two signers, a proposed order --------------------------
{
  const doc = docs['stipulation-order'];
  assert.deepEqual(types(doc), [
    'courtHeading', 'captionBlock', 'titleBlock', 'paragraph', 'paragraph', 'paragraph', 'paragraph',
    'signatureBlock', 'signatureBlock', 'orderBlock',
  ]);
  assert.deepEqual(values(doc.content[0], 'courtDivision'), ['EASTERN DISTRICT OF VIRGINIA', 'Alexandria Division']);
  // Numbered paragraphs are paragraphs, not headings.
  assert.match(textOf(doc.content[4]), /^1\. Plaintiff filed/);
  assert.deepEqual(doc.content.slice(7, 9).map((node) => values(node, 'representedParty')), [['Plaintiff'], ['Defendant']]);
  const order = doc.content[9];
  const [judge] = ofType(order, 'signatureBlock');
  assert.equal(judge.attrs.signerName, 'Hon. Lucia M. Ferrante');
  assert.equal(judge.attrs.signerTitle, 'United States District Judge');
}

// --- D. Or. style memorandum: sections nested by their numbering -------------
{
  const doc = docs['memorandum-sections'];
  assert.deepEqual(types(doc), ['courtHeading', 'captionBlock', 'classActSection', 'closingBlock', 'signatureBlock']);
  // The caption carries the title, so the centred heading below it opens
  // the body as a part heading.
  assert.deepEqual(values(doc.content[1], 'documentTitle'), ['MEMORANDUM IN SUPPORT OF\nMOTION FOR SUMMARY JUDGMENT']);
  const outline = (entries) => entries.map((entry) => [entry.title, entry.kind, outline(entry.children)]);
  assert.deepEqual(outline(sectionOutline(doc)), [
    ['MEMORANDUM OF POINTS AND AUTHORITIES', 'memorandum', [
      ['I. INTRODUCTION', 'preliminary-statement', []],
      ['II. STATEMENT OF FACTS', 'statement-of-facts', []],
      ['III. ARGUMENT', 'argument', [
        ['A. Plaintiff Is Entitled to Judgment on the Contract Claim', null, [
          ['1. The Agreement Is Unambiguous', null, []],
          ['2. Defendant Breached the Agreement', null, []],
        ]],
        ["B. Defendant's Affirmative Defenses Fail", null, []],
      ]],
      ['IV. CONCLUSION', 'conclusion', []],
    ]],
  ]);
  // Body paragraphs sit in their sections, and none became a block quote.
  assert.equal(ofType(doc, 'blockquote').length, 0);
  const argument = ofType(doc, 'classActSection').find((node) => node.attrs.sectionKind === 'argument');
  assert.match(textOf(argument), /Defendant's own logs record storage above 40 degrees/);
}
// Filings with headings of their own are sectioned; the others are not.
assert.deepEqual(sectionOutline(docs['letterhead-motion']).map((entry) => entry.kind), ['preliminary-statement', 'argument']);
assert.deepEqual(sectionOutline(docs['service-motion']), []);

// --- Golden outlines ---------------------------------------------------------
fs.mkdirSync(goldenDir, { recursive: true });
const mismatches = [];
for (const [name, doc] of Object.entries(docs)) {
  const outline = `${outlineDocument(doc).join('\n')}\n--- sourceLayout\n${JSON.stringify(doc.sourceLayout, null, 2)}\n`;
  const file = path.join(goldenDir, `${name}.txt`);
  if (update || !fs.existsSync(file)) {
    fs.writeFileSync(file, outline);
    continue;
  }
  if (fs.readFileSync(file, 'utf8') !== outline) mismatches.push(name);
}
assert.deepEqual(mismatches, [], `Converted outline changed for ${mismatches.join(', ')}. Review with --update and git diff.`);

console.log(`PDF import corpus tests passed (${Object.keys(docs).length} filings).`);
