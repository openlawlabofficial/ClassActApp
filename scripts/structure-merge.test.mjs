// Loading a Structure view edit into the live document (mergeStructureEdit
// in lib/tiptap-document.js): only what the edit changed is taken from it.
import assert from 'node:assert/strict';
import { mergeStructureEdit, sameDocument } from '../lib/tiptap-document.js';

const p = (id, text, attrs = {}) => ({ type: 'paragraph', attrs: { id, ...attrs }, content: text ? [{ type: 'text', text }] : undefined });
const section = (id, children, attrs = {}) => ({ type: 'classActSection', attrs: { id, ...attrs }, content: children });
const doc = (...content) => ({ type: 'doc', content });

// A move in Structure view; meanwhile someone else typed in another
// paragraph. Both survive.
{
  const base = doc(p('a', 'One'), p('b', 'Two'), p('c', 'Three'));
  const target = doc(p('b', 'Two'), p('a', 'One'), p('c', 'Three'));
  const live = doc(p('a', 'One'), p('b', 'Two'), p('c', 'Three, edited elsewhere'));
  assert.deepEqual(mergeStructureEdit({ base, target, live }).content.map((node) => [node.attrs.id, node.content[0].text]), [
    ['b', 'Two'], ['a', 'One'], ['c', 'Three, edited elsewhere'],
  ]);
}

// A node the projection does not convert exactly is kept as the live
// document has it when the edit did not touch it.
{
  const base = doc(p('a', 'One'), p('b', 'Two'));
  const target = doc(p('a', 'One, edited in Structure'), p('b', 'Two'));
  const live = doc(p('a', 'One'), p('b', 'Two', { blankLinesBefore: 1, sourcePage: 2 }));
  const merged = mergeStructureEdit({ base, target, live });
  assert.equal(merged.content[0].content[0].text, 'One, edited in Structure');
  assert.equal(merged.content[1].attrs.blankLinesBefore, 1);
  assert.equal(merged.content[1].attrs.sourcePage, 2);
}

// Inside a section: a paragraph moved out, while a paragraph was added to
// the section elsewhere; the section keeps its live attributes.
{
  const base = doc(section('s', [p('h', 'A. Heading'), p('x', 'X'), p('y', 'Y')]), p('z', 'Z'));
  const target = doc(section('s', [p('h', 'A. Heading'), p('y', 'Y')]), p('x', 'X'), p('z', 'Z'));
  const live = doc(section('s', [p('h', 'A. Heading'), p('x', 'X'), p('y', 'Y'), p('new', 'Added elsewhere')], { kind: 'argument' }), p('z', 'Z'));
  const merged = mergeStructureEdit({ base, target, live });
  assert.deepEqual(merged.content.map((node) => node.attrs.id), ['s', 'x', 'z']);
  assert.deepEqual(merged.content[0].content.map((node) => node.attrs.id), ['h', 'y', 'new']);
  assert.equal(merged.content[0].attrs.kind, 'argument');
}

// A deletion in Structure view stays deleted; a deletion elsewhere of a
// node the edit did not touch stays deleted too.
{
  const base = doc(p('a', 'A'), p('b', 'B'), p('c', 'C'));
  const target = doc(p('a', 'A'), p('c', 'C'));
  const live = doc(p('a', 'A'), p('b', 'B'));
  assert.deepEqual(mergeStructureEdit({ base, target, live }).content.map((node) => node.attrs.id), ['a']);
}

// Without a base the edit is loaded as it is.
{
  const target = doc(p('a', 'A'));
  assert.equal(mergeStructureEdit({ base: null, target, live: doc() }), target);
}

// Same content written with keys in a different order is the same document.
assert.ok(sameDocument({ type: 'doc', content: [{ attrs: { id: 'a', x: 1 }, type: 'paragraph' }] }, { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph', attrs: { x: 1, id: 'a' } }] }));
assert.ok(!sameDocument(doc(p('a', 'A')), doc(p('a', 'B'))));

console.log('Structure merge tests passed');
