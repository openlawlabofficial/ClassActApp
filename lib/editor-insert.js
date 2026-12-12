// Places inserted nodes where the document allows them. The "/" menu and
// the Insert tab both insert through here, so a caption typed into the
// middle of a paragraph does not split it: block content replaces the empty
// line the caret is on, or goes after the block (or the enclosing section,
// certificate…) that can take it.

import { isFlowContainerNode } from './editor-pagination.js';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection, Selection } from '@tiptap/pm/state';

function toNodes(schema, content) {
  return (Array.isArray(content) ? content : [content]).filter(Boolean).map((json) => schema.nodeFromJSON(json));
}

// Returns { from, to } where `content` fits, or null.
export function blockInsertionRange(state, nodes) {
  const fragment = Fragment.fromArray(nodes);
  const { $from } = state.selection;
  // A break inside an atomic layout (e.g. a table cell or caption) would
  // never be visited by pagination. Place it after the entire layout.
  if (nodes[0]?.attrs.classActType === 'page-break') {
    for (let depth = 1; depth < $from.depth; depth += 1) {
      if (!isFlowContainerNode($from.node(depth))) {
        const after = $from.after(depth);
        return { from: after, to: after };
      }
    }
  }
  // An empty line: replace it.
  if ($from.parent.isTextblock && $from.parent.content.size === 0 && $from.depth > 0) {
    const depth = $from.depth;
    const parent = $from.node(depth - 1);
    const index = $from.index(depth - 1);
    if (parent.canReplace(index, index + 1, fragment)) return { from: $from.before(depth), to: $from.after(depth) };
  }
  // Otherwise after the innermost block whose parent accepts the content.
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const parent = $from.node(depth - 1);
    const index = $from.index(depth - 1) + 1;
    if (parent.canReplace(index, index, fragment)) {
      const after = $from.after(depth);
      return { from: after, to: after };
    }
  }
  const end = state.doc.content.size;
  if (state.doc.canReplace(state.doc.childCount, state.doc.childCount, fragment)) return { from: end, to: end };
  return null;
}

// Inserts block JSON (one node or an array) and puts the caret in the
// first text position of what was inserted. Returns false when nothing fits.
export function insertBlockContent(editor, content) {
  const { state, view } = editor;
  const nodes = toNodes(state.schema, content);
  if (!nodes.length) return false;
  const range = blockInsertionRange(state, nodes);
  if (!range) return false;
  const isBreak = nodes[0].attrs.classActType === 'page-break';
  if (isBreak && range.to === state.doc.content.size) nodes.push(state.schema.nodes.paragraph.create());
  const tr = state.tr.replaceWith(range.from, range.to, nodes);
  const inside = Math.min(range.from + 1, tr.doc.content.size);
  tr.setSelection(Selection.near(tr.doc.resolve(inside), 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

// Inserts inline JSON (a citation, a footnote mark) at the selection,
// replacing any selected text.
export function insertInlineContent(editor, content, range = null) {
  const { state, view } = editor;
  const nodes = toNodes(state.schema, content);
  const selected = range || state.selection;
  const from = selected.from;
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(selected.to);
  // Across blocks, insert at the start rather than merge them.
  const to = $to.parent === $from.parent ? selected.to : from;
  if (!$from.parent.inlineContent) return false;
  if (!$from.parent.canReplace($from.index(), state.doc.resolve(to).index(), Fragment.fromArray(nodes))) return false;
  const tr = state.tr.replaceWith(from, to, nodes);
  const after = from + nodes.reduce((size, node) => size + node.nodeSize, 0);
  tr.setSelection(TextSelection.create(tr.doc, Math.min(after, tr.doc.content.size)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

// How many sections enclose the caret, so a new section nests one deeper.
export function sectionDepthAt(state) {
  const { $from } = state.selection;
  let depth = 0;
  for (let level = $from.depth; level > 0; level -= 1) {
    if (['classActSection', 'legalStructure'].includes($from.node(level).type.name)) depth += 1;
  }
  return depth;
}
