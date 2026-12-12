// Section detection: headings become sections that contain the content
// they govern, nested by their numbering.
import assert from 'node:assert/strict';
import { nestDocumentSections, sectionKindFor, sectionOutline, isTypedHeading } from '../lib/document-sections.js';
import { numberingDepth } from '../lib/legal-numbering.js';

const heading = (text, attrs = {}) => ({ type: 'heading', attrs: { level: 2, ...attrs }, content: [{ type: 'text', text }] });
const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content) => ({ type: 'doc', content });
const shape = (nodes) => nodes.map((node) => {
  if (node.type === 'classActSection') return { section: node.attrs.title, kind: node.attrs.sectionKind, content: shape(node.content) };
  if (node.type === 'heading') return `# ${node.content[0].text}`;
  if (node.type === 'paragraph') return node.content?.[0]?.text || '';
  return node.type;
});

// Numbered headings nest by depth; a part heading outranks Roman numerals;
// front matter and the opening paragraph stay outside any section.
{
  const result = nestDocumentSections(doc(
    { type: 'captionBlock', content: [paragraph('caption')] },
    paragraph('Opening paragraph.'),
    heading('MEMORANDUM OF POINTS AND AUTHORITIES', { textAlign: 'center' }),
    heading('I. INTRODUCTION'),
    paragraph('Intro text.'),
    heading('II. ARGUMENT'),
    heading('A. The Contract Is Clear'),
    heading('1. Plain Meaning'),
    paragraph('Point one.'),
    heading('2. Course of Dealing'),
    paragraph('Point two.'),
    heading('B. Damages Follow'),
    paragraph('Damages text.'),
    heading('III. CONCLUSION'),
    paragraph('Grant the motion.'),
    { type: 'closingBlock', content: [paragraph('Respectfully submitted,')] },
    { type: 'signatureBlock', content: [paragraph('/s/ Counsel')] },
  ));
  assert.deepEqual(shape(result.content), [
    'captionBlock',
    'Opening paragraph.',
    { section: 'MEMORANDUM OF POINTS AND AUTHORITIES', kind: 'memorandum', content: [
      '# MEMORANDUM OF POINTS AND AUTHORITIES',
      { section: 'I. INTRODUCTION', kind: 'preliminary-statement', content: ['# I. INTRODUCTION', 'Intro text.'] },
      { section: 'II. ARGUMENT', kind: 'argument', content: [
        '# II. ARGUMENT',
        { section: 'A. The Contract Is Clear', kind: null, content: [
          '# A. The Contract Is Clear',
          { section: '1. Plain Meaning', kind: null, content: ['# 1. Plain Meaning', 'Point one.'] },
          { section: '2. Course of Dealing', kind: null, content: ['# 2. Course of Dealing', 'Point two.'] },
        ] },
        { section: 'B. Damages Follow', kind: null, content: ['# B. Damages Follow', 'Damages text.'] },
      ] },
      { section: 'III. CONCLUSION', kind: 'conclusion', content: ['# III. CONCLUSION', 'Grant the motion.'] },
    ] },
    // A closing and signature end every open section.
    'closingBlock',
    'signatureBlock',
  ]);
  assert.equal(result.content[2].attrs.titleSource, 'heading');
  assert.equal(result.content[2].attrs.depth, 1);
  assert.equal(result.content[2].content[2].attrs.depth, 2);

  // Running detection again rebuilds the same structure.
  assert.deepEqual(shape(nestDocumentSections(result).content), shape(result.content));
  assert.equal(sectionOutline(result)[0].children[1].children.length, 2);
}

// Unnumbered title-case headings: siblings of each other, one level below
// what is open.
{
  const result = nestDocumentSections(doc(
    heading('ARGUMENT'),
    heading('Standard of Review'),
    paragraph('Review text.'),
    heading('Likelihood of Success'),
    paragraph('Success text.'),
    heading('CONCLUSION'),
  ));
  assert.deepEqual(shape(result.content), [
    { section: 'ARGUMENT', kind: 'argument', content: [
      '# ARGUMENT',
      { section: 'Standard of Review', kind: 'legal-standard', content: ['# Standard of Review', 'Review text.'] },
      { section: 'Likelihood of Success', kind: null, content: ['# Likelihood of Success', 'Success text.'] },
    ] },
    { section: 'CONCLUSION', kind: 'conclusion', content: ['# CONCLUSION'] },
  ]);
}

// Certificates and orders keep their heading first and are sectioned after
// it; a user-inserted section (no heading title) is left as it is.
{
  const userSection = { type: 'classActSection', attrs: { title: 'Notes' }, content: [paragraph('Kept.')] };
  const result = nestDocumentSections(doc(
    userSection,
    { type: 'certificateBlock', attrs: { title: 'CERTIFICATE OF SERVICE' }, content: [heading('CERTIFICATE OF SERVICE', { textAlign: 'center' }), paragraph('Served.')] },
  ));
  assert.deepEqual(result.content[0], userSection);
  assert.deepEqual(shape(result.content[1].content), ['# CERTIFICATE OF SERVICE', 'Served.']);
}

// No headings: the document comes back unchanged in shape.
assert.deepEqual(shape(nestDocumentSections(doc(paragraph('Only text.'))).content), ['Only text.']);
assert.equal(nestDocumentSections(null), null);

// Kinds come from the heading's words, numbering removed.
assert.equal(sectionKindFor('II. STATEMENT OF FACTS'), 'statement-of-facts');
assert.equal(sectionKindFor('Factual Background'), 'statement-of-facts');
assert.equal(sectionKindFor('IV. Legal Standard'), 'legal-standard');
assert.equal(sectionKindFor('PRAYER FOR RELIEF'), 'prayer-for-relief');
assert.equal(sectionKindFor('FIRST CLAIM FOR RELIEF'), 'claim');
assert.equal(sectionKindFor('A. The Contract Is Clear'), null);

// A paragraph typed as a heading opens a section and stays a paragraph;
// numbered sentences do not.
{
  const bold = (text) => ({ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'bold' }] }] });
  assert.ok(isTypedHeading(paragraph("B. Defendant's Defenses Fail")));
  assert.ok(isTypedHeading(paragraph('ARGUMENT')));
  assert.ok(isTypedHeading(bold('1. The agreement is clear.')));
  assert.ok(!isTypedHeading(paragraph('1. Plaintiff is a corporation organised under the laws of Oregon.')));
  assert.ok(!isTypedHeading(paragraph('(a) the term of the agreement;')));
  assert.ok(!isTypedHeading(paragraph('THE COURT SHOULD GRANT THE MOTION BECAUSE IT IS RIGHT.')));
  assert.ok(!isTypedHeading(paragraph('Defendant stored the harvest.')));
  assert.ok(!isTypedHeading(paragraph('1. Plaintiff filed its Amended Complaint on December 1, 2026.')));
  assert.ok(!isTypedHeading({ type: 'paragraph', content: [{ type: 'documentField', attrs: { name: 'caseNumber' } }] }));
  const result = nestDocumentSections(doc(
    heading('I. ARGUMENT'),
    heading('A. The Contract Is Clear'),
    paragraph('Text of A.'),
    paragraph("B. Defendant's Defenses Fail"),
    paragraph('Text of B.'),
    paragraph('1. Plaintiff is a corporation organised under the laws of Oregon.'),
  ));
  assert.deepEqual(shape(result.content), [
    { section: 'I. ARGUMENT', kind: 'argument', content: [
      '# I. ARGUMENT',
      { section: 'A. The Contract Is Clear', kind: null, content: ['# A. The Contract Is Clear', 'Text of A.'] },
      { section: "B. Defendant's Defenses Fail", kind: null, content: ["B. Defendant's Defenses Fail", 'Text of B.', '1. Plaintiff is a corporation organised under the laws of Oregon.'] },
    ] },
  ]);
  // Detecting again changes nothing.
  assert.deepEqual(shape(nestDocumentSections(result).content), shape(result.content));
}

// Lower-case Roman numerals rank below lower-case letters.
{
  assert.equal(numberingDepth('a. Lettered'), 4);
  assert.equal(numberingDepth('c. Third letter'), 4);
  assert.equal(numberingDepth('i. First'), 5);
  assert.equal(numberingDepth('ii. Second'), 5);
  assert.equal(numberingDepth('(iv) Fourth'), 5);
  assert.equal(numberingDepth('iiii. Not a numeral'), null);
  const result = nestDocumentSections(doc(
    heading('1. Breach'),
    heading('a. Notice'),
    heading('i. Written Notice'),
    paragraph('Text i.'),
    heading('ii. Oral Notice'),
    paragraph('Text ii.'),
    heading('b. Cure'),
  ));
  const outline = sectionOutline(result);
  assert.deepEqual(outline.map((entry) => [entry.title, entry.children.map((child) => [child.title, child.children.map((grandchild) => grandchild.title)])]), [
    ['1. Breach', [['a. Notice', ['i. Written Notice', 'ii. Oral Notice']], ['b. Cure', []]]],
  ]);
}

console.log('Document section tests passed.');
