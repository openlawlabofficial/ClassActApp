// Blank lines as spacing (lib/editor-blank-lines.js): empty paragraphs fold
// into the block below them as `blankLinesBefore`, the line being typed on
// is left alone, Move to Review deletes the ones with nothing to fold into,
// filing parts keep their own blank lines, and the spacing survives the
// block (Structure view) projection.
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import * as nodes from '../lib/tiptap-document.js';
import { blankParagraphsTransaction, foldBlankParagraphsJson, planContainer } from '../lib/editor-blank-lines.js';
import { buildMotionSkeleton, buildSection } from '../lib/node-catalog.js';

const schema = getSchema([
  StarterKit.configure({ link: false, underline: false }), TableKit, TextStyleKit,
  nodes.ClassActAttributes, nodes.ClassActSection, nodes.ClassActDataContainer, nodes.ClassActBlock, nodes.LegalStructure,
  nodes.LegalCitation, nodes.LegalFootnote, nodes.SplitLine, nodes.SplitLineSegment, nodes.DocumentField,
  nodes.StructuralElement, nodes.CourtHeading, nodes.CaptionBlock, nodes.AttorneyBlock, nodes.RepresentationLine,
  nodes.ClosingBlock, nodes.SignatureBlock, nodes.ApprovalBlock, nodes.TitleBlock, nodes.CertificateBlock,
  nodes.OrderBlock, nodes.DocumentImage,
]);

const p = (text, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), ...(text ? { content: [{ type: 'text', text }] } : {}) });
const blank = (attrs) => p('', attrs);
const h = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
const doc = (...content) => ({ type: 'doc', content });
const shape = (json) => (json.content || []).map((node) => {
  const text = (node.content || []).map((child) => child.text || '').join('');
  const lines = node.attrs?.blankLinesBefore;
  return `${node.type}:${text}${lines ? `+${lines}` : ''}`;
});
const stateFor = (json, caretInIndex = null) => {
  const docNode = schema.nodeFromJSON(json);
  let selection;
  if (caretInIndex !== null) {
    let pos = 0;
    for (let index = 0; index < caretInIndex; index += 1) pos += docNode.child(index).nodeSize;
    selection = TextSelection.create(docNode, pos + 1);
  }
  return EditorState.create({ schema, doc: docNode, selection });
};

// --- Planning ------------------------------------------------------------
{
  const children = [p('A'), blank(), blank(), p('B'), blank()];
  const { folds, deletions } = planContainer(children);
  assert.deepEqual(folds, [{ from: 1, to: 3, target: 3, lines: 2 }]);
  assert.deepEqual(deletions, [], 'a trailing blank line is left while drafting');
  assert.deepEqual(planContainer(children, { force: true }).deletions, [{ from: 4, to: 5 }], 'Review deletes it');
  assert.deepEqual(planContainer([blank(), blank()], { force: true }).deletions, [{ from: 0, to: 1 }], 'a container keeps one paragraph');
  // A blank line that already carried blank lines adds them on.
  assert.equal(planContainer([blank({ blankLinesBefore: 2 }), p('B')]).folds[0].lines, 3);
  // The line being typed on is not folded, but is a target.
  assert.deepEqual(planContainer([blank(), blank()], { held: (index) => index === 1 }).folds, [{ from: 0, to: 1, target: 1, lines: 1 }]);
  // Lines with a role (a signature line) and locked blocks are not blank lines.
  assert.deepEqual(planContainer([blank({ lineRole: 'signature-line' }), p('B')]).folds, []);
  assert.deepEqual(planContainer([blank({ classActData: { locked: true } }), p('B')]).folds, []);
  // A blank line pasted from a word processor is a non-breaking space.
  assert.equal(planContainer([p('\u00a0'), p(' '), p('B')]).folds[0].lines, 2);
  assert.deepEqual(planContainer([{ type: 'paragraph', content: [{ type: 'hardBreak' }] }, p('B')]).folds, [], 'a line break is content');
  console.log('  ✓ plans folds, deletions and what is left alone');
}

// --- Imports and templates (JSON) ---------------------------------------
{
  const folded = foldBlankParagraphsJson(doc(p('A'), blank(), blank(), p('B'), blank(), h('Heading'), p('C'), blank()));
  assert.deepEqual(shape(folded), ['paragraph:A', 'paragraph:B+2', 'heading:Heading+1', 'paragraph:C', 'paragraph:']);
  schema.nodeFromJSON(folded).check();

  // Inside sections and table cells, never inside a filing part's layout.
  const section = buildSection('ARGUMENT');
  section.content.push(blank(), p('Body'));
  const caption = { type: 'captionBlock', content: [p('Plaintiff'), blank(), p('v.')] };
  const source = doc(section, caption);
  const out = foldBlankParagraphsJson(source);
  assert.deepEqual(shape(out.content[0]), ['heading:ARGUMENT', 'paragraph:Body+2'], 'the slot and the blank line above Body fold into it');
  assert.deepEqual(shape(out.content[1]), ['paragraph:Plaintiff', 'paragraph:', 'paragraph:v.'], 'a caption keeps its blank line');
  assert.equal(source.content[0].content.length, 4, 'the input is not changed');
  schema.nodeFromJSON(out).check();

  // The motion skeleton's slots stay: nothing below them to fold into.
  const skeleton = doc(...buildMotionSkeleton());
  assert.equal(JSON.stringify(foldBlankParagraphsJson(skeleton)), JSON.stringify(skeleton));
  console.log('  ✓ folds imported and template blank lines into the block below');
}

// --- While writing -------------------------------------------------------
{
  // Enter, Enter after "A": the first empty line is left behind, the caret is
  // on the second. The first folds into the second; the second stays.
  const state = stateFor(doc(p('A'), blank(), blank(), p('B')), 2);
  const tr = blankParagraphsTransaction(state);
  assert.ok(tr, 'folds');
  assert.deepEqual(shape(tr.doc.toJSON()), ['paragraph:A', 'paragraph:+1', 'paragraph:B']);
  tr.doc.check();
  // Typing there keeps the gap above the new words.
  assert.equal(tr.selection.$from.parent.attrs.blankLinesBefore, 1, 'the caret stays on the line it was on');

  // Once the caret leaves, the rest folds into B.
  const later = stateFor(tr.doc.toJSON(), 0);
  const tr2 = blankParagraphsTransaction(later);
  assert.deepEqual(shape(tr2.doc.toJSON()), ['paragraph:A', 'paragraph:B+2']);
  assert.equal(blankParagraphsTransaction(stateFor(tr2.doc.toJSON(), 0)), null, 'nothing more to do');
  console.log('  ✓ folds blank lines the caret has left, never the one it is on');
}

// --- Move to Review ------------------------------------------------------
{
  const section = buildSection('INTRODUCTION');
  const state = stateFor(doc(p('A'), blank(), section, blank(), p('B'), blank()), 0);
  const tr = blankParagraphsTransaction(state, { force: true, keepSelection: false });
  const json = tr.doc.toJSON();
  tr.doc.check();
  assert.deepEqual(shape(json), ['paragraph:A', 'classActSection:', 'paragraph:B+1'], 'every blank line is folded or gone');
  assert.deepEqual(shape(json.content[1]), ['heading:INTRODUCTION'], "an unused section's slot is deleted");

  // After a final signature the editor needs its last paragraph.
  const signed = stateFor(doc(p('A'), { type: 'signatureBlock', content: [p('/s/ Name')] }, blank()), 0);
  const kept = blankParagraphsTransaction(signed, { force: true, keepSelection: false });
  assert.equal(kept, null, 'the paragraph after a signature stays');
  console.log('  ✓ Move to Review leaves no empty paragraphs behind');
}

// --- Through the block (Structure view) projection ----------------------
{
  const json = { schemaVersion: 2, ...doc(p('A'), p('B', { blankLinesBefore: 3 })) };
  const ast = nodes.tiptapToLegacyAst(json);
  assert.equal(ast.root.children[1].attrs.blankLinesBefore, 3);
  const back = nodes.legacyAstToTiptap(ast);
  assert.equal(back.content[1].attrs.blankLinesBefore, 3);
  assert.equal(back.content[0].attrs.blankLinesBefore, null);
  console.log('  ✓ blank lines survive Structure view');
}

console.log('blank-lines tests passed');
