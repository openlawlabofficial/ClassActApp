import assert from 'node:assert/strict';
import {
  legacyAstToTiptap,
  tiptapToLegacyAst,
  getTiptapDocument,
  shouldInvalidateTiptapDocument,
  reconcileDocumentToBlocks,
  lintLegalDocument,
  collectInheritedNodeStyles,
} from '../lib/tiptap-document.js';

assert.equal(shouldInvalidateTiptapDocument({ draftText: 'No AST change' }), false);
assert.equal(shouldInvalidateTiptapDocument({ draftAst: {}, document: { type: 'doc' } }), false);
assert.equal(shouldInvalidateTiptapDocument({ draftAst: {} }), true);

const legacy = {
  defaults: { textStyle: { fontFamily: 'Georgia' } },
  root: {
    id: 'draft-root', type: 'root', children: [
      {
        id: 'section-1', type: 'section', role: 'section', title: 'Facts',
        meta: { legal: true }, config: { mode: 'manual', values: { metadata: { indentLevel: 1 } } },
        lockPosition: true, children: [
          { id: 'block-1', type: 'text', role: 'paragraph', tag: 'p', text: 'Persistent text', meta: { source: 'filing-1' }, children: [] },
        ],
      },
      { id: 'page-1', type: 'page-break', role: 'content', text: 'Page break', children: [] },
    ],
  },
};

const document = legacyAstToTiptap(legacy);
assert.equal(document.schemaVersion, 2);
assert.equal(document.content[0].attrs.id, 'section-1');
assert.equal(document.content[0].content[0].attrs.id, 'block-1');
assert.deepEqual(document.content[0].content[0].attrs.classActData.meta, { source: 'filing-1' });

const roundTrip = tiptapToLegacyAst(document, legacy.defaults);
assert.equal(roundTrip.root.children[0].id, 'section-1');
assert.equal(roundTrip.root.children[0].title, 'Facts');
assert.equal(roundTrip.root.children[0].lockPosition, true);
assert.deepEqual(roundTrip.root.children[0].meta, { legal: true });
assert.equal(roundTrip.root.children[0].children[0].text, 'Persistent text');
assert.deepEqual(roundTrip.root.children[0].children[0].meta, { source: 'filing-1' });
assert.equal(roundTrip.root.children[1].type, 'page-break');

assert.equal(getTiptapDocument({ document }).content[0].attrs.id, 'section-1');

const richDocument = {
  schemaVersion: 2,
  type: 'doc',
  content: [{
    type: 'paragraph',
    attrs: { id: 'rich-1', classActType: 'text', classActData: { meta: { citation: true } } },
    content: [
      { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' and ' },
      { type: 'text', text: 'linked', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'styled', marks: [{ type: 'textStyle', attrs: { fontSize: '18px', lineHeight: '1.5' } }] },
    ],
  }],
};
const richRoundTrip = tiptapToLegacyAst(richDocument);
assert.equal(richRoundTrip.root.children[0].id, 'rich-1');
assert.deepEqual(richRoundTrip.root.children[0].meta, { citation: true });
assert.match(richRoundTrip.root.children[0].html, /<strong>Bold<\/strong>/);
assert.match(richRoundTrip.root.children[0].html, /href="https:\/\/example.com"/);
assert.match(richRoundTrip.root.children[0].html, /<br>/);
assert.match(richRoundTrip.root.children[0].text, /linked\nstyled/);
assert.match(richRoundTrip.root.children[0].html, /font-size:18px/);

const authoritative = getTiptapDocument({
  document: richDocument,
  draftAst: { root: { children: [{ id: 'stale', type: 'text', text: 'Stale' }] } },
});
assert.equal(authoritative.content[0].attrs.id, 'rich-1');

const reconciliation = reconcileDocumentToBlocks(richDocument, legacy, legacy.defaults);
assert.equal(reconciliation.ast.root.children[0].id, 'rich-1');
assert.deepEqual(reconciliation.discrepancies.added, ['rich-1']);
assert.deepEqual(reconciliation.discrepancies.removed.sort(), ['block-1', 'page-1', 'section-1']);

const tableDocument = {
  schemaVersion: 2,
  type: 'doc',
  content: [{
    type: 'table', attrs: { id: 'table-1' }, content: [{
      type: 'tableRow', attrs: { id: 'row-1' }, content: [{
        type: 'tableCell',
        attrs: { id: 'cell-1', colspan: 2, rowspan: 1, colwidth: [120, 180], backgroundColor: '#ffffff' },
        content: [{ type: 'paragraph', attrs: { id: 'cell-text-1' }, content: [{ type: 'text', text: 'Evidence' }] }],
      }],
    }],
  }],
};
const legacyTable = tiptapToLegacyAst(tableDocument);
assert.deepEqual(legacyTable.root.children[0].children[0].children[0].attrs, {
  colspan: 2,
  rowspan: 1,
  colwidth: '120,180',
  backgroundColor: '#ffffff',
});
const restoredTable = legacyAstToTiptap(legacyTable);
assert.equal(restoredTable.content[0].content[0].content[0].attrs.colspan, 2);
assert.deepEqual(restoredTable.content[0].content[0].content[0].attrs.colwidth, [120, 180]);

const listDocument = {
  schemaVersion: 2,
  type: 'doc',
  content: [{
    type: 'orderedList', attrs: { id: 'list-1' }, content: [{
      type: 'listItem', attrs: { id: 'item-1' }, content: [
        { type: 'paragraph', attrs: { id: 'item-text-1' }, content: [{ type: 'text', text: 'First item' }] },
      ],
    }, {
      type: 'listItem', attrs: { id: 'item-2' }, content: [
        { type: 'paragraph', attrs: { id: 'item-text-2' }, content: [{ type: 'text', text: 'Second item' }] },
      ],
    }],
  }],
};
const legacyList = tiptapToLegacyAst(listDocument);
const restoredList = legacyAstToTiptap(legacyList);
assert.equal(restoredList.content[0].type, 'orderedList');
assert.equal(restoredList.content[0].attrs.id, 'list-1');
assert.equal(restoredList.content[0].content.length, 2);
assert.equal(restoredList.content[0].content[0].type, 'listItem');
assert.equal(restoredList.content[0].content[0].attrs.id, 'item-1');
assert.equal(restoredList.content[0].content[0].content[0].content[0].text, 'First item');
assert.equal(restoredList.content[0].content[1].content[0].content[0].text, 'Second item');

const motionDocument = {
  schemaVersion: 2,
  type: 'doc',
  content: [{
    type: 'legalStructure', attrs: { id: 'motion-1', kind: 'motion', title: 'Motion to Compel' }, content: [
      { type: 'legalStructure', attrs: { id: 'caption-1', kind: 'case-caption', title: 'Case caption' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Smith v. Example Corp.' }] }] },
      { type: 'legalStructure', attrs: { id: 'title-1', kind: 'motion-title', title: 'Motion title' }, content: [{ type: 'paragraph' }] },
      { type: 'legalStructure', attrs: { id: 'argument-1', kind: 'argument', title: 'Argument' }, content: [{ type: 'paragraph', content: [{ type: 'legalCitation', attrs: { text: '410 U.S. 113', citationType: 'case', verified: false } }] }] },
      { type: 'legalStructure', attrs: { id: 'relief-1', kind: 'prayer-for-relief', title: 'Prayer for relief' }, content: [{ type: 'paragraph' }] },
      { type: 'legalStructure', attrs: { id: 'signature-1', kind: 'signature-block', title: 'Signature block' }, content: [{ type: 'paragraph' }] },
    ],
  }],
};
const motionIssues = lintLegalDocument(motionDocument);
assert.deepEqual(motionIssues.map((issue) => issue.code), ['unverified-citation']);
assert.ok(motionIssues[0].position > 0, 'lint issue carries a ProseMirror document position');
const motionAst = tiptapToLegacyAst(motionDocument);
assert.equal(motionAst.root.children[0].attrs.kind, 'motion');
assert.equal(motionAst.root.children[0].children[0].type, 'legal-structure');
const citationParagraph = motionAst.root.children[0].children[2].children[0];
assert.equal(citationParagraph.text, '410 U.S. 113');
// The citation keeps its node through the Structure view's block tree.
assert.equal(citationParagraph.html, '<cite data-legal-citation="case" data-verified="false">410 U.S. 113</cite>');
assert.equal(legacyAstToTiptap(motionAst).content[0].type, 'legalStructure');
// (The html is parsed back into nodes with DOMParser in the browser; see
// scripts/editor-tools-browser-check.mjs.)

const incompleteMotion = structuredClone(motionDocument);
incompleteMotion.content[0].content = incompleteMotion.content[0].content.slice(0, 3);
assert.deepEqual(
  lintLegalDocument(incompleteMotion).filter((issue) => issue.code === 'missing-motion-section').map((issue) => issue.message),
  ['Motion is missing Prayer for relief.', 'Motion is missing Signature block.'],
);

const multipleMotions = structuredClone(motionDocument);
const secondMotion = structuredClone(motionDocument.content[0]);
secondMotion.attrs.id = 'motion-2';
secondMotion.content = secondMotion.content.filter((section) => section.attrs.kind !== 'signature-block');
multipleMotions.content.push(
  { type: 'legalStructure', attrs: { id: 'standalone-signature', kind: 'signature-block' }, content: [{ type: 'paragraph' }] },
  secondMotion,
);
const multipleMotionIssues = lintLegalDocument(multipleMotions).filter((issue) => issue.code === 'missing-motion-section');
assert.deepEqual(multipleMotionIssues.map((issue) => issue.message), ['Motion is missing Signature block.']);
assert.ok(multipleMotionIssues[0].position > 0, 'missing sections point to the incomplete motion');

const hierarchicalDocument = {
  type: 'doc',
  content: [{
    type: 'legalStructure',
    attrs: { classActData: { config: { mode: 'manual', values: { textStyle: { fontFamily: 'Georgia', fontSize: '18px' } } } } },
    content: [{
      type: 'paragraph', attrs: { classActData: { config: { mode: 'auto' } } }, content: [{ type: 'text', text: 'Inherited' }],
    }, {
      type: 'legalStructure',
      attrs: { classActData: { config: { mode: 'manual', values: { textStyle: { fontSize: '14px' } } } } },
      content: [{ type: 'paragraph', attrs: { classActData: { config: { mode: 'auto' } } }, content: [{ type: 'text', text: 'Nested' }] }],
    }],
  }],
};
const inheritedStyles = collectInheritedNodeStyles(hierarchicalDocument, { textStyle: { fontFamily: 'Inter', lineHeight: '1.5' } });
assert.deepEqual(inheritedStyles[1].textStyle, { fontFamily: 'Georgia', lineHeight: '1.5', fontSize: '18px' });
assert.equal(inheritedStyles[1].mode, 'auto');
assert.deepEqual(inheritedStyles[2].textStyle, { fontFamily: 'Georgia', lineHeight: '1.5', fontSize: '14px' });
assert.deepEqual(inheritedStyles[3].textStyle, { fontFamily: 'Georgia', lineHeight: '1.5', fontSize: '14px' });
assert.ok(inheritedStyles[3].position > inheritedStyles[1].position, 'nested nodes retain ProseMirror hierarchy positions');

// Alignment recovered from a source PDF's real geometry (see
// lib/pdf-layout-structure.js) must survive the legacy AST round-trip, not
// just the initial import: the draft AST is rebuilt on every edit, so an
// attribute this round-trip drops is one the user watches disappear the
// moment they touch the document.
{
  const roundTrip = (node) => legacyAstToTiptap(tiptapToLegacyAst({ schemaVersion: 2, type: 'doc', content: [node] })).content[0];

  const centered = roundTrip({ type: 'paragraph', attrs: { id: 'b1', textAlign: 'center' }, content: [{ type: 'text', text: 'UNITED STATES DISTRICT COURT' }] });
  assert.equal(centered.attrs.textAlign, 'center');

  const right = roundTrip({ type: 'heading', attrs: { id: 'b2', level: 2, textAlign: 'right' }, content: [{ type: 'text', text: 'Respectfully submitted,' }] });
  assert.equal(right.attrs.textAlign, 'right');

  // An unaligned block stays unaligned rather than acquiring a default.
  const plain = roundTrip({ type: 'paragraph', attrs: { id: 'b3' }, content: [{ type: 'text', text: 'Body text.' }] });
  assert.equal(plain.attrs.textAlign, null);

  // Only real alignment keywords survive -- the value reaches the DOM as an
  // attribute, so arbitrary stored strings must not pass through.
  const junk = roundTrip({ type: 'paragraph', attrs: { id: 'b4', textAlign: 'javascript:alert(1)' }, content: [{ type: 'text', text: 'x' }] });
  assert.equal(junk.attrs.textAlign, null);
}

console.log('Tiptap document migration tests passed.');

// Native furniture must use the installed schema's size, including following nodes.
const { getSchema } = await import('@tiptap/core');
const { default: StarterKit } = await import('@tiptap/starter-kit');
const native = await import('../lib/tiptap-document.js');
const schema = getSchema([StarterKit, native.StructuralElement, native.DocumentField]);
const mountedDocument = schema.nodeFromJSON({ type: 'doc', content: [
  { type: 'structuralElement', attrs: { structuralRole: 'caption-rule' } },
  { type: 'paragraph', content: [{ type: 'documentField', content: [
    { type: 'text', text: 'First line' }, { type: 'hardBreak' }, { type: 'text', text: 'Second line' },
  ] }] },
] });
mountedDocument.check();
for (const style of collectInheritedNodeStyles(mountedDocument)) {
  const node = mountedDocument.nodeAt(style.position);
  assert.equal(node.type.name, style.type);
  assert.equal(node.nodeSize, style.nodeSize);
  assert.ok(style.position + style.nodeSize <= mountedDocument.content.size);
}
