// Tracked changes made on a Review render, replayed onto the draft without
// a browser: the edits the render's markup describes (collectTrackedBlocks
// reads them in the browser) become document steps on the same paragraphs.
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { EditorState } from '@tiptap/pm/state';
import * as nodes from '../lib/tiptap-document.js';
import { applyTrackedEdits, planTrackedEdits } from '../lib/review-tracking.js';

const schema = getSchema([
  StarterKit.configure({ link: false, underline: false }), TableKit, TextStyleKit,
  nodes.ClassActAttributes, nodes.ClassActSection, nodes.ClassActDataContainer, nodes.ClassActBlock, nodes.LegalStructure,
  nodes.LegalCitation, nodes.LegalFootnote, nodes.SplitLine, nodes.SplitLineSegment, nodes.DocumentField,
  nodes.StructuralElement, nodes.CourtHeading, nodes.CaptionBlock, nodes.AttorneyBlock, nodes.RepresentationLine,
  nodes.ClosingBlock, nodes.SignatureBlock, nodes.ApprovalBlock, nodes.TitleBlock, nodes.CertificateBlock,
  nodes.OrderBlock, nodes.DocumentImage,
]);

const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const p = (id, ...content) => ({ type: 'paragraph', attrs: { id }, content: content.map((item) => (typeof item === 'string' ? text(item) : item)) });
const docOf = (...content) => schema.nodeFromJSON({ type: 'doc', content });
const replay = (doc, blocks) => {
  const state = EditorState.create({ doc });
  const { tr, placed, missed } = applyTrackedEdits(state.tr, blocks);
  return { doc: tr.doc, placed, missed };
};
const paragraphText = (doc, id) => {
  let found = null;
  doc.descendants((node) => {
    if (node.attrs?.id === id) found = node.textContent;
    return found === null;
  });
  return found;
};

// --- A word replaced, a word added, a word removed -------------------------
{
  const doc = docOf(
    p('a', 'The defendant stored the harvest badly.'),
    p('b', 'Untouched paragraph.'),
  );
  const original = 'The defendant stored the harvest badly.';
  const result = replay(doc, [{
    id: 'a',
    original,
    ops: [
      // "defendant" -> "Defendant"
      { type: 'delete', offset: 4, length: 9, text: 'defendant', changeId: 'c1' },
      { type: 'insert', offset: 13, length: 0, text: 'Defendant', changeId: 'c2' },
      // "badly" removed with the space before it
      { type: 'delete', offset: 32, length: 6, text: ' badly', changeId: 'c3' },
      // "carelessly " added before "stored"
      { type: 'insert', offset: 14, length: 0, text: 'carelessly ', changeId: 'c4' },
    ],
  }]);
  assert.equal(paragraphText(result.doc, 'a'), 'The Defendant carelessly stored the harvest.');
  assert.equal(paragraphText(result.doc, 'b'), 'Untouched paragraph.');
  assert.deepEqual(result.placed.sort(), ['c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(result.missed, []);
}

// --- Words typed where a deleted word was: the new words take its place ----
{
  const doc = docOf(p('a', 'Pay ten dollars.'));
  const result = replay(doc, [{
    id: 'a',
    original: 'Pay ten dollars.',
    ops: [
      { type: 'insert', offset: 4, length: 0, text: 'twelve', changeId: 'i' },
      { type: 'delete', offset: 4, length: 3, text: 'ten', changeId: 'd' },
    ],
  }]);
  assert.equal(paragraphText(result.doc, 'a'), 'Pay twelve dollars.');
}

// --- Inserted words keep the formatting of the text they join --------------
{
  const doc = docOf(p('a', text('bold words', [{ type: 'bold' }]), ' plain'));
  const result = replay(doc, [{ id: 'a', original: 'bold words plain', ops: [{ type: 'insert', offset: 4, length: 0, text: ' new', changeId: 'x' }] }]);
  const first = result.doc.firstChild.firstChild;
  assert.equal(first.text, 'bold new words');
  assert.ok(first.marks.some((mark) => mark.type.name === 'bold'));
}

// --- Citations and footnote marks have no text in the render or the draft --
{
  const doc = docOf(p('a',
    'See ',
    { type: 'legalCitation', attrs: { text: '550 U.S. 544', citationType: 'case' } },
    ' for the standard',
    { type: 'legalFootnote', attrs: { number: 1, note: 'A note.' } },
    '.',
  ));
  const original = 'See  for the standard.';
  const result = replay(doc, [{ id: 'a', original, ops: [{ type: 'insert', offset: 13, length: 0, text: 'pleading ', changeId: 'x' }] }]);
  let citations = 0;
  let footnotes = 0;
  result.doc.descendants((node) => {
    if (node.type.name === 'legalCitation') citations += 1;
    if (node.type.name === 'legalFootnote') footnotes += 1;
  });
  assert.equal(citations, 1);
  assert.equal(footnotes, 1);
  assert.equal(result.doc.firstChild.textContent, 'See  for the pleading standard.');
}

// --- A deletion running out of a field is cut at the field's edge -----------
{
  const doc = docOf(p('a',
    'Case No. ',
    { type: 'documentField', attrs: { fieldName: 'caseNumber' }, content: [text('3:26-cv-777')] },
    ' filed',
  ));
  const original = 'Case No. 3:26-cv-777 filed';
  // Delete "777 filed" (the end of the field and the text after it).
  const plan = planTrackedEdits(doc, [{ id: 'a', original, ops: [{ type: 'delete', offset: 17, length: 9, text: '777 filed', changeId: 'x' }] }]);
  assert.equal(plan.steps.length, 2, 'one step inside the field, one after it');
  const result = replay(doc, [{ id: 'a', original, ops: [{ type: 'delete', offset: 17, length: 9, text: '777 filed', changeId: 'x' }] }]);
  assert.equal(result.doc.firstChild.textContent, 'Case No. 3:26-cv-');
  let field = null;
  result.doc.descendants((node) => { if (node.type.name === 'documentField') field = node; });
  assert.equal(field.textContent, '3:26-cv-');
}

// --- The draft moved on: the change is found by the words around it ---------
{
  const doc = docOf(p('a', 'An added opening. The parties signed a storage agreement.'));
  const result = replay(doc, [{
    id: 'a',
    original: 'The parties signed a storage agreement.',
    ops: [{ type: 'delete', offset: 21, length: 8, text: 'storage ', changeId: 'x' }],
  }]);
  assert.equal(paragraphText(result.doc, 'a'), 'An added opening. The parties signed a agreement.');
  assert.deepEqual(result.placed, ['x']);
}

// --- A paragraph no longer in the draft is reported, not guessed ------------
{
  const doc = docOf(p('a', 'Only paragraph.'));
  const result = replay(doc, [{ id: 'gone', original: 'Removed.', ops: [{ type: 'delete', offset: 0, length: 8, text: 'Removed.', changeId: 'x' }] }]);
  assert.deepEqual(result.missed, ['x']);
  assert.deepEqual(result.placed, []);
  assert.equal(result.doc.textContent, 'Only paragraph.');
}

// --- An ambiguous relocation is not applied ---------------------------------
{
  const doc = docOf(p('a', 'Again: word word word. And word word word.'));
  const result = replay(doc, [{ id: 'a', original: 'word word word.', ops: [{ type: 'delete', offset: 5, length: 5, text: 'word ', changeId: 'x' }] }]);
  assert.deepEqual(result.missed, ['x']);
}

// --- Inserting at the very end of a paragraph -------------------------------
{
  const doc = docOf(p('a', 'Ends here'));
  const result = replay(doc, [{ id: 'a', original: 'Ends here', ops: [{ type: 'insert', offset: 9, length: 0, text: ', and continues.', changeId: 'x' }] }]);
  assert.equal(paragraphText(result.doc, 'a'), 'Ends here, and continues.');
}

console.log('PASS: tracked review changes replay onto the draft paragraphs they were made on');
