// Collaborative documents with the editor's real schema: devices change
// the editor JSON, changes travel as Yjs updates through the reducer, and
// concurrent changes merge or become conflicts as the rules say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperation, readDocumentState, KEYS } from '../../lib/collab/reducer.js';
import { createMemoryStore } from '../../lib/collab/memory-store.js';
import { bytesToBase64, randomId } from '../../lib/collab/canonical.js';
import { applyBlockVersion, blockText } from '../../lib/collab/doc-summary.js';
import { documentSchema } from '../../lib/document-schema.js';
import { DocumentSession, createGenesis, normalizeDocumentJson } from '../../lib/collab-client/doc-session.js';

const schema = documentSchema();
const PEOPLE = { ann: 'a'.repeat(64), ben: 'b'.repeat(64), cy: 'c'.repeat(64) };
const WRITERS = { ann: '1'.repeat(64), ben: '2'.repeat(64), cy: '3'.repeat(64) };
let clock = Date.parse('2026-11-10T09:00:00Z');
const ts = () => new Date((clock += 1000)).toISOString();

async function apply(store, name, op) {
  return applyOperation(store, { id: randomId(), by: PEOPLE[name], ts: ts(), ...op }, { writer: WRITERS[name], isBootstrap: name === 'ann' });
}

const p = (id, text, attrs = {}) => ({ type: 'paragraph', attrs: { id, ...attrs }, content: text ? [{ type: 'text', text }] : [] });
const section = (id, children) => ({ type: 'classActSection', attrs: { id }, content: children });

async function setup(initial) {
  const store = createMemoryStore();
  await apply(store, 'ann', { t: 'ws.genesis', name: 'W', displayName: 'Ann' });
  await apply(store, 'ann', { t: 'member.add', member: PEOPLE.ben, writer: WRITERS.ben });
  await apply(store, 'ann', { t: 'member.add', member: PEOPLE.cy, writer: WRITERS.cy });
  await apply(store, 'ann', { t: 'campaign.include', campaign: 'c1', title: 'C' });
  const { session, update } = createGenesis(schema, 'doc1', 'c1', { type: 'doc', content: initial });
  const result = await apply(store, 'ann', { t: 'doc.update', doc: 'doc1', cid: 'c1', genesis: true, u: bytesToBase64(update), sv: {}, sum: {} });
  assert.equal(result.status, 'applied');
  const devices = { ann: session };
  for (const name of ['ben', 'cy']) devices[name] = await join(store);
  return { store, devices };
}

async function join(store) {
  const { update } = await readDocumentState(store, 'doc1');
  return new DocumentSession({ docId: 'doc1', campaignId: 'c1', schema, state: update });
}

/** A device edits its document JSON and sends the change. */
async function edit(store, devices, name, change, extra = {}) {
  const session = devices[name];
  const next = change(structuredClone(session.json()));
  session.applyLocalJson(next);
  const taken = session.takeChange();
  if (!taken) return null;
  return apply(store, name, { t: 'doc.update', doc: 'doc1', cid: 'c1', u: bytesToBase64(taken.u), sv: taken.sv, sum: taken.sum, ...extra });
}

/** Brings every device up to the shared state. */
async function sync(store, devices) {
  const { update } = await readDocumentState(store, 'doc1');
  for (const session of Object.values(devices)) session.applyRemote(update);
}

const conflicts = async (store) => (await store.list('conflicts/')).map((entry) => entry.value);
const texts = (json) => {
  const out = [];
  const walk = (node) => {
    if (node.type === 'paragraph') out.push(blockText(node));
    (node.content || []).forEach((child) => { if (child.content || child.type === 'paragraph') walk(child); });
  };
  walk(json);
  return out;
};
const ids = (json) => {
  const out = [];
  const walk = (node) => {
    if (node.attrs?.id) out.push(node.attrs.id);
    (node.content || []).forEach(walk);
  };
  walk(json);
  return out;
};

const findBlock = (json, id) => {
  if (json.attrs?.id === id) return json;
  for (const child of json.content || []) {
    const found = findBlock(child, id);
    if (found) return found;
  }
  return null;
};

const replaceText = (json, id, from, to) => {
  const block = findBlock(json, id);
  block.content = [{ type: 'text', text: blockText(block).replace(from, to) }];
  return json;
};

test('documents keep their structure through sharing', async () => {
  const initial = [
    section('s1', [p('p1', 'First'), p('p2', 'Second', { textAlign: 'justify' })]),
    { type: 'courtHeading', attrs: { id: 'h1' }, content: [p('h1p', 'IN THE UNITED STATES DISTRICT COURT')] },
  ];
  const { devices } = await setup(initial);
  const expected = normalizeDocumentJson(schema, { type: 'doc', content: initial });
  assert.deepEqual(devices.ben.json(), expected);
  assert.equal(findBlock(devices.ben.json(), 'p2').attrs.textAlign, 'justify');
  assert.equal(findBlock(devices.ben.json(), 'h1').type, 'courtHeading');
});

test('simultaneous edits to different paragraphs, and to different parts of one paragraph, merge', async () => {
  const { store, devices } = await setup([p('p1', 'The reply is due in seven days.'), p('p2', 'Serve all parties.')]);
  await edit(store, devices, 'ann', (json) => replaceText(json, 'p1', 'The reply', 'The written reply'));
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p2', 'all parties', 'all parties by hand'));
  await edit(store, devices, 'cy', (json) => replaceText(json, 'p1', 'seven days.', 'seven days. No extensions.'));
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  for (const session of Object.values(devices)) {
    assert.deepEqual(texts(session.json()), ['The written reply is due in seven days. No extensions.', 'Serve all parties by hand.']);
  }
});

test('rewriting the same words at the same time asks which version to keep, and the choice is shared', async () => {
  const { store, devices } = await setup([p('p1', 'The reply is due in seven days.'), p('p2', 'Other.')]);
  await edit(store, devices, 'ann', (json) => replaceText(json, 'p1', 'seven', 'ten'));
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p1', 'seven', 'fourteen'));
  // An unrelated change still goes through.
  await edit(store, devices, 'cy', (json) => replaceText(json, 'p2', 'Other.', 'Other matters.'));
  const open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.equal(open[0].block, 'p1');
  assert.deepEqual(open[0].candidates.map((candidate) => blockText(candidate.snapshot)).sort(), ['The reply is due in fourteen days.', 'The reply is due in ten days.']);

  await sync(store, devices);
  const chosen = open[0].candidates.find((candidate) => blockText(candidate.snapshot).includes('fourteen'));
  await edit(store, devices, 'cy', (json) => applyBlockVersion(json, 'p1', chosen), { resolves: open[0].id });
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  for (const session of Object.values(devices)) {
    assert.deepEqual(texts(session.json()), ['The reply is due in fourteen days.', 'Other matters.']);
  }
});

test('changing the same attribute: different values conflict, the same value merges', async () => {
  {
    const { store, devices } = await setup([p('p1', 'Text')]);
    await edit(store, devices, 'ann', (json) => { findBlock(json, 'p1').attrs.textAlign = 'center'; return json; });
    await edit(store, devices, 'ben', (json) => { findBlock(json, 'p1').attrs.textAlign = 'right'; return json; });
    const open = await conflicts(store);
    assert.equal(open.length, 1);
    assert.deepEqual(open[0].candidates.map((candidate) => candidate.snapshot.attrs.textAlign).sort(), ['center', 'right']);
  }
  {
    const { store, devices } = await setup([p('p1', 'Text')]);
    await edit(store, devices, 'ann', (json) => { findBlock(json, 'p1').attrs.textAlign = 'center'; return json; });
    await edit(store, devices, 'ben', (json) => { findBlock(json, 'p1').attrs.textAlign = 'center'; return json; });
    assert.deepEqual(await conflicts(store), []);
  }
});

test('formatting different words merges; formatting the same words differently conflicts', async () => {
  const bold = (json, id, word, type, attrs) => {
    const block = findBlock(json, id);
    const text = blockText(block);
    const at = text.indexOf(word);
    const mark = attrs ? { type, attrs } : { type };
    block.content = [
      at > 0 ? { type: 'text', text: text.slice(0, at) } : null,
      { type: 'text', text: word, marks: [mark] },
      at + word.length < text.length ? { type: 'text', text: text.slice(at + word.length) } : null,
    ].filter(Boolean);
    return json;
  };
  {
    const { store, devices } = await setup([p('p1', 'Plaintiffs seek damages and costs.')]);
    await edit(store, devices, 'ann', (json) => bold(json, 'p1', 'damages', 'bold'));
    await edit(store, devices, 'ben', (json) => bold(json, 'p1', 'costs', 'italic'));
    assert.deepEqual(await conflicts(store), []);
    await sync(store, devices);
    const content = findBlock(devices.cy.json(), 'p1').content;
    assert.ok(content.some((node) => node.text === 'damages' && node.marks?.[0].type === 'bold'));
    assert.ok(content.some((node) => node.text === 'costs' && node.marks?.[0].type === 'italic'));
  }
  {
    const { store, devices } = await setup([p('p1', 'Plaintiffs seek damages and costs.')]);
    await edit(store, devices, 'ann', (json) => bold(json, 'p1', 'damages', 'textStyle', { fontSize: '14pt' }));
    await edit(store, devices, 'ben', (json) => bold(json, 'p1', 'damages', 'textStyle', { fontSize: '10pt' }));
    const open = await conflicts(store);
    assert.equal(open.length, 1);
    assert.equal(open[0].reason, 'format');
  }
});

test('deleting a paragraph someone else was editing asks; keeping restores their version', async () => {
  const { store, devices } = await setup([p('p1', 'Keep me.'), p('p2', 'Disputed paragraph.'), p('p3', 'End.')]);
  await edit(store, devices, 'ann', (json) => { json.content = json.content.filter((node) => node.attrs.id !== 'p2'); return json; });
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p2', 'Disputed paragraph.', 'Disputed paragraph, now with the key admission.'));
  const open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.equal(open[0].reason, 'delete');
  const keep = open[0].candidates.find((candidate) => candidate.snapshot);
  const remove = open[0].candidates.find((candidate) => candidate.removed);
  assert.ok(keep && remove);

  await sync(store, devices);
  await edit(store, devices, 'cy', (json) => applyBlockVersion(json, 'p2', keep), { resolves: open[0].id });
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  for (const session of Object.values(devices)) {
    assert.deepEqual(texts(session.json()), ['Keep me.', 'Disputed paragraph, now with the key admission.', 'End.']);
  }
});

test('deleting a paragraph nobody else touched just applies', async () => {
  const { store, devices } = await setup([p('p1', 'One.'), p('p2', 'Two.'), p('p3', 'Three.')]);
  await edit(store, devices, 'ann', (json) => { json.content = json.content.filter((node) => node.attrs.id !== 'p2'); return json; });
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p3', 'Three.', 'Three, edited.'));
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  assert.deepEqual(texts(devices.cy.json()), ['One.', 'Three, edited.']);
});

test('moving the same paragraph to different places asks; the choice leaves one copy', async () => {
  const { store, devices } = await setup([p('p1', 'One.'), p('p2', 'Two.'), p('p3', 'Three.'), section('s1', [p('p4', 'Inside.')])]);
  await edit(store, devices, 'ann', (json) => {
    const moved = json.content.splice(0, 1)[0];
    json.content.splice(2, 0, moved);
    return json;
  });
  await edit(store, devices, 'ben', (json) => {
    const moved = json.content.splice(0, 1)[0];
    findBlock(json, 's1').content.push(moved);
    return json;
  });
  const open = await conflicts(store);
  assert.equal(open.length, 1, 'one decision about p1');
  assert.equal(open[0].block, 'p1');
  await sync(store, devices);
  const intoSection = open[0].candidates.find((candidate) => candidate.place?.[0] === 's1');
  await edit(store, devices, 'cy', (json) => applyBlockVersion(json, 'p1', intoSection), { resolves: open[0].id });
  await sync(store, devices);
  for (const session of Object.values(devices)) {
    const all = ids(session.json());
    assert.equal(all.filter((id) => id === 'p1').length, 1, 'no duplicate left behind');
    assert.deepEqual(texts(findBlock(session.json(), 's1')), ['Inside.', 'One.']);
  }
  assert.deepEqual(await conflicts(store), []);
});

test('nesting a paragraph while someone edits it asks rather than losing the edit', async () => {
  const { store, devices } = await setup([p('p1', 'Intro.'), p('p2', 'Quoted passage.')]);
  await edit(store, devices, 'ann', (json) => {
    const index = json.content.findIndex((node) => node.attrs.id === 'p2');
    json.content[index] = { type: 'blockquote', attrs: { id: 'q1' }, content: [json.content[index]] };
    return json;
  });
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p2', 'Quoted passage.', 'Quoted passage, corrected.'));
  const open = await conflicts(store);
  assert.equal(open.length, 1);
  assert.equal(open[0].block, 'p2');
});

test('concurrent insertions at the same place keep both', async () => {
  const { store, devices } = await setup([p('p1', 'Start.'), p('p9', 'End.')]);
  await edit(store, devices, 'ann', (json) => { json.content.splice(1, 0, p('pa', 'From Ann.')); return json; });
  await edit(store, devices, 'ben', (json) => { json.content.splice(1, 0, p('pb', 'From Ben.')); return json; });
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  const result = texts(devices.cy.json());
  assert.equal(result.length, 4);
  assert.ok(result.includes('From Ann.') && result.includes('From Ben.'));
  assert.deepEqual(texts(devices.ann.json()), result, 'every device sees the same order');
});

test('a device that was offline for many changes merges without false conflicts', async () => {
  const { store, devices } = await setup([p('p1', 'Alpha.'), p('p2', 'Beta.')]);
  for (let index = 0; index < 120; index += 1) {
    await edit(store, devices, 'ann', (json) => replaceText(json, 'p1', /Alpha.*$/, `Alpha ${index}.`));
  }
  await edit(store, devices, 'ben', (json) => replaceText(json, 'p2', 'Beta.', 'Beta, offline edit.'));
  assert.deepEqual(await conflicts(store), []);
  await sync(store, devices);
  assert.deepEqual(texts(devices.ben.json()), ['Alpha 119.', 'Beta, offline edit.']);
  const doc = await store.get(KEYS.doc('doc1'));
  assert.ok(doc.base > 0, 'updates were compacted');
});
