// True redaction (lib/editor-redaction.js) without a browser: marked words
// are replaced in the draft by Apply redactions, every output is made from
// a copy with the words taken out (links and citation addresses too), the
// mark survives the block (Structure view) projection, and a passage chosen
// on the Review pages is found again in the draft and marked or unmarked
// there. The rendered pages, and Redaction mode in Review, are checked in
// scripts/redaction-browser-check.mjs.
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { EditorState } from '@tiptap/pm/state';
import * as nodes from '../lib/tiptap-document.js';
import {
  REDACTION_CHARACTER, Redaction, RedactionBox, applyRedactionsTransaction, hasRedactions, planPageRedaction, redactDocumentJson,
  redactionRanges, setRedactionTransaction, textblockPlaces,
} from '../lib/editor-redaction.js';

const schema = getSchema([
  StarterKit.configure({ underline: false }), TableKit, TextStyleKit, Redaction, RedactionBox,
  nodes.ClassActAttributes, nodes.ClassActSection, nodes.ClassActDataContainer, nodes.ClassActBlock, nodes.LegalStructure,
  nodes.LegalCitation, nodes.LegalFootnote, nodes.SplitLine, nodes.SplitLineSegment, nodes.DocumentField,
  nodes.StructuralElement, nodes.CourtHeading, nodes.CaptionBlock, nodes.AttorneyBlock, nodes.RepresentationLine,
  nodes.ClosingBlock, nodes.SignatureBlock, nodes.ApprovalBlock, nodes.TitleBlock, nodes.CertificateBlock,
  nodes.OrderBlock, nodes.DocumentImage,
]);

const marked = { type: 'redaction', attrs: { state: 'marked' } };
const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const documentJson = {
  type: 'doc',
  content: [
    { type: 'paragraph', attrs: { id: 'p1', classActData: { title: 'Plaintiff Maria Garcia lives at 12 Elm St (see file).' } }, content: [
      text('Plaintiff '),
      text('Maria Garcia', [marked]),
      text(' lives at '),
      text('12 Elm St', [marked, { type: 'bold' }]),
      text(' '),
      text('(see file)', [marked, { type: 'link', attrs: { href: 'https://example.com/garcia-file' } }]),
      text('.'),
    ] },
    { type: 'heading', attrs: { id: 'h1', level: 2, classActData: { config: { values: { metadata: { navTitle: 'Claims of maria garcia' } } } } }, content: [text('Claims')] },
    { type: 'paragraph', attrs: { id: 'p2' }, content: [
      { type: 'legalCitation', attrs: { text: 'Doe v. Roe, 1 U.S. 1', citationType: 'case', url: 'https://courtlistener.com/doe-v-roe' }, marks: [marked] },
      text(' and '),
      { type: 'documentField', attrs: { fieldName: 'ssn', fieldType: 'text' }, marks: [marked], content: [text('123-45-6789')] },
    ] },
  ],
};
const plain = (json) => JSON.stringify(json);

// --- Outputs: a redacted copy of the document ---------------------------
{
  const before = plain(documentJson);
  const { document, count } = redactDocumentJson(documentJson);
  assert.equal(plain(documentJson), before, 'the draft is not changed');
  const out = plain(document);
  ['Maria', 'Garcia', 'Elm', 'garcia-file', 'Doe v. Roe', 'doe-v-roe', '123-45-6789'].forEach((secret) => {
    assert.ok(!out.includes(secret), `"${secret}" is taken out`);
  });
  ['Plaintiff ', ' lives at ', ' and ', 'Claims'].forEach((kept) => assert.ok(out.includes(kept), `"${kept}" is kept`));
  assert.equal(count, 5, 'one per run of marked text');
  // A bold word inside a redaction is still one redaction.
  assert.equal(redactDocumentJson({ type: 'doc', content: [{ type: 'paragraph', content: [text('Maria ', [marked]), text('Garcia', [marked, { type: 'bold' }])] }] }).count, 1);
  assert.deepEqual(document.content[0].content[3], { type: 'redactionBox', attrs: { mode: 'layout', widths: null } });
  assert.equal(document.content[0].attrs.classActData.title, '');
  assert.equal(document.content[1].attrs.classActData.config.values.metadata.navTitle, 'Claims of [Redacted]');
  schema.nodeFromJSON(document).check();
  assert.ok(hasRedactions(documentJson));
  assert.ok(!hasRedactions({ type: 'doc', content: [{ type: 'paragraph', content: [text('Nothing hidden')] }] }));
  const enhanced = redactDocumentJson(documentJson, { mode: 'enhanced', widthsByBlock: new Map([['p1', [[232, 21]]]]) }).document;
  assert.deepEqual(enhanced.content[0].content[1], { type: 'redactionBox', attrs: { mode: 'enhanced', widths: null } });
  assert.equal(nodes.tiptapToLegacyAst(enhanced).root.children[0].text.split(REDACTION_CHARACTER).length, 4);
  console.log('  ✓ outputs are made from a copy with the words, links and citation addresses taken out');
}

// --- Apply redactions in the draft ---------------------------------------
{
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(documentJson) });
  assert.deepEqual(redactionRanges(state.doc).map((range) => range.applied), [false, false, false, false, false]);
  const tr = applyRedactionsTransaction(state);
  tr.doc.check();
  const out = plain(tr.doc.toJSON());
  ['Maria', 'Elm', 'garcia-file', 'Doe v. Roe', 'doe-v-roe', '123-45-6789'].forEach((secret) => {
    assert.ok(!out.includes(secret), `"${secret}" is gone from the draft`);
  });
  assert.equal(nodes.tiptapToLegacyAst(tr.doc.toJSON()).root.children[0].text, 'Plaintiff █ lives at █ █.');
  assert.equal(tr.doc.child(0).attrs.classActData.title, '', "the block's stored title, taken from its words, goes");
  assert.equal(tr.doc.child(1).attrs.classActData.config.values.metadata.navTitle, 'Claims of [Redacted]', 'the phrase goes from other titles too');
  assert.equal(tr.doc.child(1).attrs.id, 'h1');
  assert.ok(redactionRanges(tr.doc).every((range) => range.applied), 'every redaction is applied');
  assert.equal(applyRedactionsTransaction(state.apply(tr)), null, 'nothing left to apply');
  console.log('  ✓ Apply redactions deletes the marked words from the draft');
}

// --- Through the block (Structure view) projection ----------------------
{
  const ast = nodes.tiptapToLegacyAst({ schemaVersion: 2, ...documentJson });
  const [first, , second] = ast.root.children;
  assert.match(first.html, /<span data-redaction="marked">Maria Garcia<\/span>/);
  assert.match(first.html, /<span data-redaction="marked"><strong>12 Elm St<\/strong><\/span>|<strong><span data-redaction="marked">12 Elm St<\/span><\/strong>/);
  assert.match(second.html, /<span data-redaction="marked"><cite data-legal-citation/);
  assert.match(second.html, /<span data-redaction="marked"><span data-document-field="ssn"/);
  console.log('  ✓ the mark is kept in the block projection (parsed back in the browser check)');
}

// --- A passage chosen on the Review pages, marked in the draft -------------
{
  const OBJECT = '\uFFFC';
  const reviewDoc = schema.nodeFromJSON({ type: 'doc', content: [
    { type: 'paragraph', attrs: { id: 'r1' }, content: [
      text('Plaintiff Maria '),
      text('Garcia', [{ type: 'bold' }]),
      text(' cites '),
      { type: 'legalCitation', attrs: { text: 'Doe v. Roe, 1 U.S. 1', citationType: 'case' } },
      text(' and SSN '),
      { type: 'documentField', attrs: { fieldName: 'ssn', fieldType: 'text' }, content: [text('123-45-6789')] },
      text('.'),
    ] },
    { type: 'paragraph', attrs: { id: 'r2' }, content: [text('Already '), text('█████', [{ type: 'redaction', attrs: { state: 'applied' } }]), text(' gone.')] },
  ] });
  const block = (id) => {
    let found = null;
    reviewDoc.descendants((node, pos) => {
      if (node.attrs?.id === id) found = { node, pos };
      return !found;
    });
    return found;
  };
  // Read place by place: a citation is one place with no text; a field's
  // words are the paragraph's.
  const { text: placesText, positions } = textblockPlaces(block('r1').node, block('r1').pos);
  assert.equal(placesText, `Plaintiff Maria Garcia cites ${OBJECT} and SSN 123-45-6789.`);
  assert.equal(positions.length, placesText.length);
  const span = (id, phrase, base = placesText) => ({ id, text: base, from: base.indexOf(phrase), to: base.indexOf(phrase) + phrase.length });
  const textAt = (doc, { from, to }) => doc.textBetween(from, to, '', (node) => node.attrs?.text || '');
  console.log('  ✓ a paragraph is read as the Review pages show it, a citation one place');

  // Found by the paragraph's id and the passage's place.
  let plan = planPageRedaction(reviewDoc, [span('r1', 'Maria Garcia'), span('r1', `cites ${OBJECT}`)]);
  assert.deepEqual(plan.missed, []);
  assert.deepEqual(plan.ranges.map((range) => textAt(reviewDoc, range)), ['Maria Garcia', 'cites Doe v. Roe, 1 U.S. 1']);
  // Inside a field, only the words chosen.
  plan = planPageRedaction(reviewDoc, [span('r1', '45-6789')]);
  assert.equal(textAt(reviewDoc, plan.ranges[0]), '45-6789');
  console.log('  ✓ a passage chosen on the pages is found in the draft by paragraph and place');

  // A paragraph changed since the render: found again by the words around it,
  // or missed.
  const older = 'Plaintiff Maria Garcia cites ' + OBJECT + ' and SSN 123-45-6789';
  plan = planPageRedaction(reviewDoc, [{ id: 'r1', text: older, from: older.indexOf('Maria'), to: older.indexOf('Maria') + 5 }]);
  assert.equal(textAt(reviewDoc, plan.ranges[0]), 'Maria');
  plan = planPageRedaction(reviewDoc, [{ id: 'r1', text: 'Plaintiff Ana Lopez', from: 10, to: 13 }, { id: 'gone', text: 'x', from: 0, to: 1 }]);
  assert.deepEqual(plan.missed, ['r1', 'gone']);
  console.log('  ✓ a passage whose paragraph has changed past finding, or is gone, is missed');

  // Marked, unmarked; text already taken out is left alone.
  const state = EditorState.create({ schema, doc: reviewDoc });
  plan = planPageRedaction(reviewDoc, [span('r1', 'Maria Garcia'), span('r1', `cites ${OBJECT}`), span('r1', '123-45-6789')]);
  const marking = setRedactionTransaction(state, plan.ranges, true);
  marking.doc.check();
  const markedRanges = redactionRanges(marking.doc);
  assert.deepEqual(markedRanges.map((range) => [textAt(marking.doc, range), range.applied]), [
    ['Maria Garcia', false], ['cites Doe v. Roe, 1 U.S. 1', false], ['123-45-6789', false], ['█████', true],
  ]);
  const field = marking.doc.child(0).content.content.find((node) => node.type.name === 'documentField');
  assert.equal(field.marks.length, 0, 'the field itself is not marked, only its words');
  assert.ok(field.firstChild.marks.some((mark) => mark.type.name === 'redaction'));
  const bold = marking.doc.child(0).content.content.find((node) => node.text === 'Garcia');
  assert.deepEqual(bold.marks.map((mark) => mark.type.name).sort(), ['bold', 'redaction'], 'formatting stays');
  // Taken out like any other redaction.
  const taken = applyRedactionsTransaction(EditorState.create({ schema, doc: marking.doc }));
  assert.equal(nodes.tiptapToLegacyAst(taken.doc.toJSON()).root.children[0].text, 'Plaintiff █ █ and SSN █.' );
  // Unmarking part of a redaction leaves the rest.
  const marked = EditorState.create({ schema, doc: marking.doc });
  const unmarking = setRedactionTransaction(marked, planPageRedaction(marking.doc, [span('r1', 'Garcia')]).ranges, false);
  assert.deepEqual(redactionRanges(unmarking.doc).map((range) => textAt(unmarking.doc, range)).slice(0, 2), ['Maria ', 'cites Doe v. Roe, 1 U.S. 1']);
  // Text already taken out is neither marked again nor unmarked.
  const r2 = textblockPlaces(block('r2').node, block('r2').pos).text;
  assert.equal(r2, 'Already █████ gone.');
  const appliedPlan = planPageRedaction(reviewDoc, [{ id: 'r2', text: r2, from: 8, to: 13 }]);
  assert.equal(setRedactionTransaction(state, appliedPlan.ranges, true), null);
  assert.equal(setRedactionTransaction(state, appliedPlan.ranges, false), null);
  console.log('  ✓ the draft is marked and unmarked there; fields keep their own words, text taken out is left alone');
}

console.log('redaction tests passed');
