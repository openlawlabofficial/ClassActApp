// Pure pieces behind the paginated editor and the structure view: page
// breaks from measured block heights, page furniture, field groups, and
// the source-layout attributes surviving the legacy block-tree round trip.
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import {
  CSS_PIXELS_PER_INCH,
  pageFurniture,
  pageGeometry,
  paginateBlocks,
} from '../lib/document-pagination.js';
import { collectFieldParts, distributeGroupValue, fieldValues } from '../lib/document-fields.js';
import * as schemaNodes from '../lib/tiptap-document.js';
import { layoutPagesToTiptapDocument } from '../lib/pdf-layout-structure.js';
import { nestDocumentSections } from '../lib/document-sections.js';
import { loadPdfPageLayouts } from './lib/pdf-fixtures.mjs';

// --- Page geometry -----------------------------------------------------------
{
  const letter = pageGeometry();
  assert.equal(letter.contentHeightPx, 9 * CSS_PIXELS_PER_INCH);
  assert.equal(letter.widthIn, 8.5);
  const legal = pageGeometry({ size: 'legal' });
  assert.equal(legal.contentHeightPx, 12 * CSS_PIXELS_PER_INCH);
  const landscape = pageGeometry({ size: 'letter', orientation: 'landscape' });
  assert.equal(landscape.widthIn, 11);
  assert.equal(landscape.contentHeightPx, 6.5 * CSS_PIXELS_PER_INCH);
  assert.equal(pageGeometry({ size: 'tabloid' }).size, 'letter');
}

// --- paginateBlocks ----------------------------------------------------------
{
  // Three 400px blocks with 20px collapsed margins on an 864px page: the
  // third does not fit (400 + 20 + 400 + 20 + 400 > 864) and opens page 2.
  const block = { height: 400, marginTop: 20, marginBottom: 20 };
  const result = paginateBlocks([block, block, block], 864);
  assert.deepEqual(result.pageOfBlock, [1, 1, 2]);
  assert.equal(result.pageCount, 2);
  // Page 1 ends after block 2 and its 20px bottom margin: 864 - 820 - 20.
  assert.deepEqual(result.breaks, [{ index: 2, pageNumber: 2, fill: 24, notesHeight: 0 }]);
  // The block opening page 2 drops its top margin; 864 - 400 - 20 remains.
  assert.equal(result.lastFill, 444);
}
{
  // Sibling margins collapse to the larger one, as in CSS.
  const result = paginateBlocks([
    { height: 420, marginTop: 0, marginBottom: 10 },
    { height: 420, marginTop: 30, marginBottom: 0 },
  ], 870);
  assert.deepEqual(result.pageOfBlock, [1, 1]);
  assert.equal(result.lastFill, 0);
}
{
  // A block taller than a page runs on: it covers whole pages and the next
  // block continues on the page where it ends.
  const result = paginateBlocks([
    { height: 100 },
    { height: 2000 },
    { height: 100 },
  ], 864);
  assert.deepEqual(result.pageOfBlock, [1, 2, 4]);
  assert.equal(result.pageCount, 4);
  assert.deepEqual(result.breaks.map((entry) => entry.index), [1]);
  assert.equal(Math.round(result.lastFill), 864 - (2000 - 864 * 2) - 100);
}
{
  // A heading that would end a page alone moves to the next page with the
  // paragraph it introduces.
  const result = paginateBlocks([
    { height: 700 },
    { height: 30, marginTop: 10, marginBottom: 10, keepWithNext: true },
    { height: 300, marginTop: 10 },
  ], 864);
  assert.deepEqual(result.pageOfBlock, [1, 2, 2]);
  assert.deepEqual(result.breaks, [{ index: 1, pageNumber: 2, fill: 164, notesHeight: 0 }]);
  assert.equal(result.lastFill, 864 - 30 - 10 - 300);
  // A heading that opens its page stays put even if the next block is long.
  assert.deepEqual(paginateBlocks([{ height: 30, keepWithNext: true }, { height: 900 }], 864).pageOfBlock, [1, 2]);
}
assert.deepEqual(paginateBlocks([], 864), { pageOfBlock: [], breaks: [], pageCount: 1, lastFill: 864, lastNotesHeight: 0 });

// --- Page furniture ------------------------------------------------------------
{
  const settings = { pageNumbering: { enabled: true, position: 'bottom-center' }, header: '', footer: 'MOTION - CASE NO. 1' };
  assert.deepEqual(pageFurniture(settings, 2, 3), {
    headerLeft: '', headerRight: '', footerLeft: 'MOTION - CASE NO. 1', footerCenter: 'Page 2 of 3', footerRight: '',
  });
  assert.equal(pageFurniture({ ...settings, pageNumbering: { enabled: true, position: 'top-right' } }, 1, 1).headerRight, 'Page 1 of 1');
  assert.equal(pageFurniture({ ...settings, pageNumbering: { enabled: false } }, 1, 1).footerCenter, '');
}

// --- Field groups ----------------------------------------------------------------
{
  assert.deepEqual(distributeGroupValue(3, 'A\nB\nC'), ['A', 'B', 'C']);
  // Extra lines stay with the last member; missing lines empty a member.
  assert.deepEqual(distributeGroupValue(2, 'A\nB\nC'), ['A', 'B\nC']);
  assert.deepEqual(distributeGroupValue(3, 'A'), ['A', '', '']);
  assert.deepEqual(distributeGroupValue(1, 'A\nB'), ['A\nB']);

  const field = (id, name, text, group = null) => ({
    type: 'documentField',
    attrs: { id, fieldName: name, fieldLabel: name, fieldType: 'text', fieldOptions: null, group },
    content: [{ type: 'text', text }],
  });
  const caption = {
    type: 'captionBlock',
    content: [
      { type: 'splitLine', content: [{ type: 'splitLineSegment', content: [field('a', 'partyName', 'JOHN DOE, on behalf of', 'g1')] }, { type: 'structuralElement', attrs: { structuralRole: 'caption-brace' } }] },
      { type: 'splitLine', content: [{ type: 'splitLineSegment', content: [field('b', 'partyName', 'minor A.B.', 'g1'), { type: 'text', text: ',' }] }] },
      { type: 'splitLine', content: [{ type: 'splitLineSegment', content: [field('c', 'partyRole', 'Plaintiff')] }] },
      { type: 'structuralElement', attrs: { structuralRole: 'caption-rule' } },
    ],
  };
  const parts = collectFieldParts(caption, { structuralLabels: { 'caption-rule': 'Caption boundary rule' } });
  assert.deepEqual(parts.map((part) => part.kind), ['field', 'text', 'field', 'structural']);
  assert.deepEqual(parts[0].ids, ['a', 'b']);
  assert.equal(parts[0].value, 'JOHN DOE, on behalf of\nminor A.B.');
  assert.equal(parts[0].fieldType, 'multiline');
  assert.equal(parts[3].label, 'Caption boundary rule');
  assert.deepEqual(fieldValues(caption), [['partyName', 'JOHN DOE, on behalf of\nminor A.B.'], ['partyRole', 'Plaintiff']]);
}

// --- Imported documents are valid for the editor schema --------------------------
const {
  ClassActAttributes, ClassActSection, ClassActDataContainer, ClassActBlock, LegalStructure, LegalCitation, LegalFootnote,
  SplitLine, SplitLineSegment, DocumentField, StructuralElement, CourtHeading, CaptionBlock, AttorneyBlock,
  RepresentationLine, ClosingBlock, SignatureBlock, ApprovalBlock, TitleBlock, CertificateBlock, OrderBlock,
} = schemaNodes;
const schema = getSchema([
  StarterKit.configure({ link: false, underline: false }), TableKit, TextStyleKit, ClassActAttributes, ClassActSection,
  ClassActDataContainer, ClassActBlock, LegalStructure, LegalCitation, LegalFootnote, SplitLine, SplitLineSegment,
  DocumentField, StructuralElement, CourtHeading, CaptionBlock, AttorneyBlock, RepresentationLine, ClosingBlock,
  SignatureBlock, ApprovalBlock, TitleBlock, CertificateBlock, OrderBlock,
]);
const fixtures = [
  'scripts/fixtures/filings/service-motion.pdf',
  'scripts/fixtures/filings/corporate-disclosure.pdf',
  'scripts/fixtures/filings/letterhead-motion.pdf',
  'scripts/fixtures/filings/stamped-opposition.pdf',
  'scripts/fixtures/filings/stipulation-order.pdf',
  'scripts/fixtures/filings/memorandum-sections.pdf',
];
for (const file of fixtures) {
  const { sourceLayout, ...doc } = nestDocumentSections(layoutPagesToTiptapDocument(await loadPdfPageLayouts(file)));
  assert.ok(sourceLayout);
  // The app falls back to plain text when the schema rejects an import, so
  // every fixture must be valid as built.
  schema.nodeFromJSON(doc).check();

  // Source layout attributes survive the legacy block tree the draft is
  // rebuilt from on every edit.
  const roundTrip = schemaNodes.legacyAstToTiptap(schemaNodes.tiptapToLegacyAst({ schemaVersion: 2, ...doc }));
  const collect = (node, found = []) => {
    if (node?.attrs) {
      const { indent, firstLineIndent, spaceBefore, lineSpacing, sourcePage, lineRole, width, titleSource, sectionKind, depth } = node.attrs;
      found.push(JSON.stringify([node.type, indent ?? null, firstLineIndent ?? null, spaceBefore ?? null, lineSpacing ?? null, sourcePage ?? null, lineRole ?? null, width ?? null, titleSource ?? null, sectionKind ?? null, depth ?? null]));
    }
    (node?.content || []).forEach((child) => collect(child, found));
    return found;
  };
  const before = collect(doc).filter((entry) => !entry.startsWith('["documentField"') && !entry.startsWith('["tableCell"'));
  const after = collect(roundTrip).filter((entry) => !entry.startsWith('["documentField"') && !entry.startsWith('["tableCell"'));
  assert.deepEqual(after, before, `${file}: layout attributes survive the round trip`);
  schema.nodeFromJSON(roundTrip).check();
}

// Field groups survive the round trip as data attributes on the field span.
{
  const html = schemaNodes.tiptapToLegacyAst({ schemaVersion: 2, type: 'doc', content: [{
    type: 'paragraph',
    attrs: { id: 'p1' },
    content: [{ type: 'documentField', attrs: { id: 'f1', fieldName: 'partyName', fieldLabel: 'Party name', fieldType: 'text', group: 'party-1' }, content: [{ type: 'text', text: 'JOHN DOE' }] }],
  }] }).root.children[0].html;
  assert.match(html, /data-field-group="party-1"/);
}

console.log('Editor layout tests passed.');
