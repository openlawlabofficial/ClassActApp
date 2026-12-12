// Footnote numbers follow document order: after every change the marks are
// renumbered 1, 2, 3… so moving, adding or deleting a footnote never leaves
// a gap or a duplicate. The notes themselves print at the foot of the page
// their mark is on (lib/editor-pagination.js).

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export const footnoteNumberingKey = new PluginKey('classActFootnoteNumbering');

// A transaction setting each footnote's number to its position, or null
// when they are already in order.
export function renumberFootnotes(state) {
  let number = 0;
  let tr = null;
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'legalFootnote') return true;
    number += 1;
    if (Number(node.attrs.number) !== number) {
      tr = tr || state.tr;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, number });
    }
    return false;
  });
  return tr;
}

export function footnoteList(doc) {
  const notes = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'legalFootnote') notes.push({ pos, id: node.attrs.id, number: node.attrs.number, note: node.attrs.note || '' });
  });
  return notes;
}

export const FootnoteNumbering = Extension.create({
  name: 'footnoteNumbering',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: footnoteNumberingKey,
      appendTransaction: (transactions, _old, state) => {
        if (!transactions.some((tr) => tr.docChanged)) return null;
        return renumberFootnotes(state);
      },
      view: (view) => {
        // A document saved before numbering existed.
        const tr = renumberFootnotes(view.state);
        if (tr) queueMicrotask(() => { if (!view.isDestroyed) view.dispatch(tr.setMeta('addToHistory', false)); });
        return {};
      },
    })];
  },
});
