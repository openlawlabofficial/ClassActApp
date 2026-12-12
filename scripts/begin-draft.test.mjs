import assert from 'node:assert/strict';
import { hasMeaningfulDraftContent } from '../lib/draft-content.js';

const emptyDocument = { document: { type: 'doc', content: [{ type: 'paragraph' }] } };
assert.equal(hasMeaningfulDraftContent(emptyDocument), false, 'an empty schema paragraph has not begun drafting');
assert.equal(hasMeaningfulDraftContent({ ...emptyDocument, draftAst: { root: { children: [{}] } } }), false, 'compatibility AST presence does not mark a draft started');
assert.equal(hasMeaningfulDraftContent({ document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Argument' }] }] } }), true);
assert.equal(hasMeaningfulDraftContent({ document: { type: 'doc', content: [{ type: 'table' }] } }), true, 'structural document nodes count as content');
assert.equal(hasMeaningfulDraftContent({ draftContent: '<p><br></p>', draftText: '' }), false, 'legacy empty HTML stays empty');

console.log('Begin Draft content detection tests passed.');
