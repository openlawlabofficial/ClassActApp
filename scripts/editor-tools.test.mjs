// Document view tools without a browser: the insert catalog, trigger
// rules, insertion placement, navigation, footnote numbering, find,
// citation detection in the document, citation search with a mocked
// CourtListener, and pagination with manual page breaks and footnotes.
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import * as nodes from '../lib/tiptap-document.js';
import { NODE_CATALOG, NODE_GROUPS, catalogEntry, searchCatalog } from '../lib/node-catalog.js';
import { triggerAllowed, normalizeTriggerSettings, TRIGGERS } from '../lib/editor-triggers.js';
import { blockInsertionRange, sectionDepthAt } from '../lib/editor-insert.js';
import { adjacentHeadingItem, collectNavigationItems, filterNavigationItems, selectionForItem } from '../lib/editor-navigation.js';
import { renumberFootnotes } from '../lib/editor-footnotes.js';
import { findMatches } from '../lib/editor-find.js';
import { findTextCitations } from '../lib/editor-citations.js';
import { textblockText } from '../lib/editor-text.js';
import { createCitationSearch, formatCaseCitation, rememberCitation } from '../lib/citation-search.js';
import { footnoteReserve, paginateBlocks, FOOTNOTE_SEPARATOR_PX } from '../lib/document-pagination.js';
import { notesBySegment } from '../lib/editor-pagination.js';
import { changeCase, countDocument } from '../lib/document-ribbon.js';

const schema = getSchema([
  StarterKit.configure({ link: false, underline: false }), TableKit, TextStyleKit,
  nodes.ClassActAttributes, nodes.ClassActSection, nodes.ClassActDataContainer, nodes.ClassActBlock, nodes.LegalStructure,
  nodes.LegalCitation, nodes.LegalFootnote, nodes.SplitLine, nodes.SplitLineSegment, nodes.DocumentField,
  nodes.StructuralElement, nodes.CourtHeading, nodes.CaptionBlock, nodes.AttorneyBlock, nodes.RepresentationLine,
  nodes.ClosingBlock, nodes.SignatureBlock, nodes.ApprovalBlock, nodes.TitleBlock, nodes.CertificateBlock,
  nodes.OrderBlock, nodes.DocumentImage,
]);

const p = (...content) => ({ type: 'paragraph', content: content.map((item) => (typeof item === 'string' ? { type: 'text', text: item } : item)) });
const docOf = (...content) => schema.nodeFromJSON({ type: 'doc', content });

// --- Catalog --------------------------------------------------------------
{
  const ids = new Set();
  NODE_CATALOG.forEach((entry) => {
    assert.ok(!ids.has(entry.id), `duplicate catalog id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(NODE_GROUPS.includes(entry.group), `${entry.id} has a known group`);
    assert.ok(entry.build || entry.action, `${entry.id} builds or acts`);
    if (!entry.build) return;
    const built = entry.build({ participantCount: 4, sectionDepth: 1 });
    const list = Array.isArray(built) ? built : [built];
    if (entry.inline) {
      const paragraph = schema.nodeFromJSON(p(...list));
      paragraph.check();
    } else {
      const doc = docOf(...list);
      doc.check();
    }
  });
  // Every node type a user can see has a way in.
  ['caption', 'signature', 'certificate-service', 'proposed-order', 'footnote', 'citation', 'image', 'table', 'page-break', 'section'].forEach((id) => {
    assert.ok(catalogEntry(id), `catalog has ${id}`);
  });
  assert.equal(searchCatalog('sig')[0].id, 'signature');
  assert.equal(searchCatalog('certificate service')[0].id, 'certificate-service');
  assert.equal(searchCatalog('photo')[0].id, 'image');
  assert.equal(searchCatalog('zzzz').length, 0);
  // A section nests one deeper than the sections around it.
  const nested = catalogEntry('section-argument').build({ sectionDepth: 1 });
  assert.equal(nested.attrs.depth, 2);
  assert.equal(nested.content[0].attrs.level, 3);
  assert.equal(nested.attrs.sectionKind, 'argument');
}

// --- Trigger rules ------------------------------------------------------------
{
  assert.equal(triggerAllowed('/', ''), true);
  assert.equal(triggerAllowed('/', 'See '), true);
  assert.equal(triggerAllowed('/', 'and'), false, '"and/or" types normally');
  assert.equal(triggerAllowed('/', 'https:'), false);
  assert.equal(triggerAllowed('`', 'Smith'), true);
  assert.equal(triggerAllowed('\\', 'x'), true);
  assert.equal(triggerAllowed('a', ''), false);
  assert.deepEqual(normalizeTriggerSettings({ citation: false, bogus: true }), { insert: true, citation: false, navigate: true });
  assert.deepEqual(Object.values(TRIGGERS).map((trigger) => trigger.id), ['insert', 'citation', 'navigate']);
}

// --- Insertion placement --------------------------------------------------------
{
  const caption = catalogEntry('caption').build();
  const captionNode = schema.nodeFromJSON(caption);
  // On an empty line: the line is replaced.
  let doc = docOf(p('Intro'), { type: 'paragraph' }, p('After'));
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.child(0).nodeSize + 1) });
  let range = blockInsertionRange(state, [captionNode]);
  assert.deepEqual(range, { from: doc.child(0).nodeSize, to: doc.child(0).nodeSize + 2 });
  // In the middle of a paragraph: after it, never splitting it.
  doc = docOf(p('Some text here'));
  state = EditorState.create({ doc, selection: TextSelection.create(doc, 5) });
  range = blockInsertionRange(state, [captionNode]);
  assert.deepEqual(range, { from: doc.content.size, to: doc.content.size });
  // Inside a section: a new section goes in it, one level deeper.
  const section = catalogEntry('section-argument').build({ sectionDepth: 0 });
  doc = docOf(section);
  const inside = 2 + section.content[0].content[0].text.length;
  state = EditorState.create({ doc, selection: TextSelection.create(doc, inside) });
  assert.equal(sectionDepthAt(state), 1);
  const child = schema.nodeFromJSON(catalogEntry('section').build({ sectionDepth: sectionDepthAt(state) }));
  range = blockInsertionRange(state, [child]);
  assert.ok(range.from > 1 && range.from < doc.content.size, 'nested inside the open section');
  const tr = state.tr.replaceWith(range.from, range.to, child);
  tr.doc.check();
  assert.equal(tr.doc.child(0).childCount, 3);
}

// --- Navigation ------------------------------------------------------------------
{
  const section = catalogEntry('section-argument').build({ sectionDepth: 0 });
  section.content[1] = p('As held in ', { type: 'legalCitation', attrs: { text: 'Roe v. Wade, 410 U.S. 113 (1973)', citationType: 'case', verified: true } }, '.', { type: 'legalFootnote', attrs: { number: 1, note: 'See also Doe.' } });
  const doc = docOf(catalogEntry('caption').build(), section, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Loose heading' }] }, { type: 'classActBlock', attrs: { classActType: 'page-break', label: 'Page break' } }, p('End'));
  const items = collectNavigationItems(doc, { pageAt: (pos) => (pos > 200 ? 2 : 1) });
  const groups = new Set(items.map((item) => item.group));
  ['Sections', 'Filing parts', 'Headings', 'Citations', 'Footnotes', 'Fields', 'Pages'].forEach((group) => assert.ok(groups.has(group), `navigation lists ${group}`));
  const sectionItem = items.find((item) => item.group === 'Sections');
  assert.equal(sectionItem.label, 'ARGUMENT');
  // The heading that titles the section is not listed twice.
  assert.equal(items.filter((item) => item.label === 'ARGUMENT').length, 1);
  assert.equal(filterNavigationItems(items, 'roe').length, 1);
  assert.equal(filterNavigationItems(items, 'footnote 1')[0].group, 'Footnotes');
  const citation = items.find((item) => item.group === 'Citations');
  assert.ok(selectionForItem(doc, citation) instanceof NodeSelection);
  assert.ok(selectionForItem(doc, sectionItem) instanceof TextSelection);
  assert.equal(adjacentHeadingItem(items, 0, 1).label, 'ARGUMENT');
  assert.equal(adjacentHeadingItem(items, doc.content.size, -1).label, 'Loose heading');
}

// --- Footnotes renumber in document order ------------------------------------------
{
  const note = (number, text) => ({ type: 'legalFootnote', attrs: { number, note: text } });
  const doc = docOf(p('A', note(3, 'first')), p('B', note(1, 'second'), note(1, 'third')));
  const state = EditorState.create({ doc });
  const tr = renumberFootnotes(state);
  const numbers = [];
  tr.doc.descendants((node) => { if (node.type.name === 'legalFootnote') numbers.push([node.attrs.number, node.attrs.note]); });
  assert.deepEqual(numbers, [[1, 'first'], [2, 'second'], [3, 'third']]);
  assert.equal(renumberFootnotes(EditorState.create({ doc: tr.doc })), null);
}

// --- Text positions, find, detected citations ------------------------------------------
{
  const doc = docOf(p('See ', { type: 'legalCitation', attrs: { text: '1 U.S. 1' } }, ' and Bell Atl. Corp. v. Twombly, 550 U.S. 544, 570 (2007).'), p('Twombly again; twombly.'));
  const reader = textblockText(doc.child(0), 0);
  assert.equal(reader.text.indexOf('￼'), 4);
  const matches = findMatches(doc, 'twombly');
  assert.equal(matches.length, 3);
  assert.equal(doc.textBetween(matches[0].from, matches[0].to), 'Twombly');
  assert.equal(findMatches(doc, 'twombly', { caseSensitive: true }).length, 1);
  assert.equal(findMatches(doc, 'Twom', { wholeWord: true }).length, 0);
  const found = findTextCitations(doc);
  assert.equal(found.length, 1, 'the citation node is not detected again');
  assert.match(doc.textBetween(found[0].from, found[0].to), /^Bell Atl\. Corp\. v\. Twombly, 550 U\.S\. 544/);
  assert.equal(found[0].citationType, 'case');
  assert.equal(findTextCitations(doc, { isIgnored: (normalized) => normalized === found[0].normalized }).length, 0);
}

// --- Pagination: manual breaks and footnotes ---------------------------------------------
{
  // A page break ends its page even with room left.
  const result = paginateBlocks([{ height: 100 }, { height: 18, breakAfter: true }, { height: 100 }], 864);
  assert.deepEqual(result.pageOfBlock, [1, 1, 2]);
  assert.equal(result.breaks[0].index, 2);
  // Footnotes take room at the foot of their page.
  const notes = paginateBlocks([{ height: 400 }, { height: 400, notesHeight: 60 }], 864);
  assert.deepEqual(notes.pageOfBlock, [1, 2], 'the second block no longer fits with its note');
  const fits = paginateBlocks([{ height: 400 }, { height: 300, notesHeight: 60 }], 864);
  assert.deepEqual(fits.pageOfBlock, [1, 1]);
  assert.equal(fits.lastNotesHeight, 60 + FOOTNOTE_SEPARATOR_PX);
  assert.equal(fits.lastFill, 864 - 700 - footnoteReserve(60));
  assert.deepEqual(notesBySegment([{ footnotes: [{ number: 1 }] }, { footnotes: [] }, { footnotes: [{ number: 2 }] }], [{ index: 2 }]), [[{ number: 1 }], [{ number: 2 }]]);
}

// --- Citation search with a mocked CourtListener -----------------------------------------
{
  assert.equal(formatCaseCitation({ caseName: 'Roe v. Wade', citation: '410 U.S. 113', court: 'SCOTUS', year: 1973 }), 'Roe v. Wade, 410 U.S. 113 (1973)');
  assert.equal(formatCaseCitation({ caseName: 'Doe v. X', citation: '5 F.4th 9', court: 'ca9', year: 2021 }), 'Doe v. X, 5 F.4th 9 (ca9 2021)');

  const storage = new Map();
  const memory = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  rememberCitation({ text: 'Ashcroft v. Iqbal, 556 U.S. 662 (2009)', citationType: 'case', verified: true }, memory);

  const calls = [];
  const responses = {
    opinions: { ok: true, status: 200, json: async () => ({ opinions: [{ caseName: 'Bell Atlantic Corp. v. Twombly', citations: ['550 U.S. 544'], court: 'SCOTUS', year: 2007, url: 'https://www.courtlistener.com/opinion/1/', clusterId: 1 }] }) },
    lookup: { ok: true, status: 200, json: async () => ({ citations: [{ citation: '410 U.S. 113', normalized: '410 U.S. 113', status: 200, clusters: [{ caseName: 'Roe v. Wade', url: 'https://www.courtlistener.com/opinion/2/', year: 1973 }] }] }) },
    limited: { ok: false, status: 429, json: async () => ({ error: 'Too many requests' }) },
  };
  let mode = 'normal';
  const fetchImpl = async (url, options = {}) => {
    calls.push([url, options.method || 'GET']);
    if (mode === 'limited') return responses.limited;
    return url.includes('citation-lookup') ? responses.lookup : responses.opinions;
  };
  // Timers run as soon as they are set, so remote results arrive in order.
  const timers = { setTimeout: (fn) => { Promise.resolve().then(fn); return 1; }, clearTimeout: () => {} };
  const search = createCitationSearch({ fetchImpl, storage: memory, timers, getHeaders: () => ({ 'x-test': '1' }) });
  const run = (query, documentCitations = []) => new Promise((resolve) => {
    const updates = [];
    search.search(query, {
      documentCitations,
      onUpdate: (update) => {
        updates.push(update);
        if (update.status !== 'searching') resolve(updates);
      },
    });
  });

  let updates = await run('iq');
  assert.equal(updates.at(-1).items[0].group, 'Recent', 'short queries stay local');
  assert.equal(calls.length, 0);

  updates = await run('twombly');
  assert.equal(updates[0].status, 'searching');
  const final = updates.at(-1);
  assert.equal(final.items[0].label, 'Bell Atlantic Corp. v. Twombly, 550 U.S. 544 (2007)');
  assert.equal(final.items[0].citation.verified, true);
  assert.deepEqual(calls.at(-1), ['/api/recap/opinions?q=twombly', 'GET']);

  // A typed reporter cite is resolved with the citation lookup.
  updates = await run('410 U.S. 113');
  assert.equal(updates[0].items[0].group, 'Typed citation');
  assert.equal(updates.at(-1).items[0].label, 'Roe v. Wade, 410 U.S. 113 (1973)');
  assert.deepEqual(calls.at(-1), ['/api/recap/citation-lookup', 'POST']);

  // Cached: the same query does not call again.
  const before = calls.length;
  await run('twombly');
  assert.equal(calls.length, before);

  // Rate limited: local suggestions stay, with a note.
  mode = 'limited';
  updates = await run('iqbal v');
  assert.equal(updates.at(-1).status, 'error');
  assert.match(updates.at(-1).message, /limit/);
  assert.equal(updates.at(-1).items[0].group, 'Recent');

  mode = 'normal';
  const verified = await search.verify('410 U.S. 113');
  assert.equal(verified.verified, true);
  assert.equal(verified.url, 'https://www.courtlistener.com/opinion/2/');
  memory.setItem('saveVerifiedCitations', 'true');
  const offline = createCitationSearch({ storage: memory, fetchImpl: () => { throw new Error('Unexpected fetch'); } });
  assert.equal((await offline.verify('410 U.S. 113, 120')).url, verified.url);
  assert.equal(JSON.parse(memory.getItem('savedCaseCitations'))[0].citation, '410 U.S. 113');
  assert.equal((await offline.verify('564 U.S. 338')).caseName, 'Wal-Mart Stores, Inc. v. Dukes');

  let attempts = 0;
  const throttled = createCitationSearch({
    storage: memory, timers,
    fetchImpl: async () => {
      attempts += 1;
      return { ok: true, json: async () => ({ citations: [{ status: 429, clusters: [] }] }) };
    },
  });
  await assert.rejects(throttled.verify('100 U.S. 1'), error => error.status === 429);
  await assert.rejects(throttled.verify('100 U.S. 1'), error => error.status === 429);
  assert.equal(attempts, 1);

}

// --- Ribbon: change case and word count ------------------------------------
{
  const doc = docOf(p({ type: 'text', text: 'the court ', marks: [{ type: 'bold' }] }, 'FINDS that. it agrees.'));
  const caseOf = (mode) => {
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, 1, doc.content.size - 1) });
    assert.ok(changeCase(state, (tr) => { state = state.apply(tr); }, mode));
    return state.doc;
  };
  assert.equal(caseOf('upper').textContent, 'THE COURT FINDS THAT. IT AGREES.');
  assert.equal(caseOf('title').textContent, 'The Court Finds That. It Agrees.');
  assert.equal(caseOf('sentence').textContent, 'The court finds that. It agrees.');
  assert.equal(caseOf('lower').textContent, 'the court finds that. it agrees.');
  // Formatting stays on the words it was on.
  const upper = caseOf('upper');
  assert.equal(upper.firstChild.firstChild.text, 'THE COURT ');
  assert.ok(upper.firstChild.firstChild.marks.some((mark) => mark.type.name === 'bold'));
  // Nothing selected, nothing changed.
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 3) });
  assert.equal(changeCase(state, () => assert.fail('no change expected'), 'upper'), false);

  const counts = countDocument(docOf(p('One two three.'), { type: 'paragraph' }, p('Four-five, six’s.')));
  assert.equal(counts.words, 5); // "Four-five" is one word, as Word counts it
  assert.equal(counts.paragraphs, 2);
  assert.equal(counts.charactersNoSpaces, 'Onetwothree.Four-five,six’s.'.length);
}

console.log('Editor tools tests passed.');
