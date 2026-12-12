// Blank lines are spacing, not blocks.
//
// Pressing Enter on an empty line, or pasting or importing text with blank
// lines, used to leave empty paragraphs in the draft. Each one was a block
// of its own (a card in Structure view), and Move to Review refused them as
// "Block N is empty or invalid". Here a blank paragraph that sits directly
// above a paragraph or heading is folded into that block as
// `blankLinesBefore`: the same gap on the page (one line each, `Nlh` of
// padding), with no empty block behind it.
//
// - While writing, a blank paragraph is folded once the caret has left it,
//   so the line being typed on is never pulled out from under the caret.
//   Backspace at the start of a block removes one blank line above it, and
//   Delete at the end of a block removes one below it, as deleting an empty
//   line does in a word processor.
// - An empty paragraph with nothing below it to fold into (the space left
//   under a new section's heading, the line under a caption) stays while
//   drafting: it is where the next words go. Move to Review deletes the ones
//   still empty (`tidyBlankParagraphs` with `force`).
// - Imported and template documents are folded when a draft is made from
//   them (`foldBlankParagraphsJson`).
//
// Only ordinary flowing containers are touched. Blank lines inside a
// caption, signature block or other filing part are part of its drawn
// layout and stay as they are.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { isHistoryTransaction } from '@tiptap/pm/history';

export const blankLinesKey = new PluginKey('classActBlankLines');
export const MAX_BLANK_LINES = 40;

// Containers whose children are ordinary flowing text.
const FLOW_PARENTS = new Set(['doc', 'classActSection', 'legalStructure', 'blockquote', 'listItem', 'tableCell', 'tableHeader']);
// Blocks that can carry blank lines above them.
const SPACING_TARGETS = new Set(['paragraph', 'heading']);

const typeName = (node) => (typeof node?.type === 'string' ? node.type : node?.type?.name);

export function blankLinesOf(node) {
  const lines = Number(node?.attrs?.blankLinesBefore);
  return Number.isInteger(lines) && lines > 0 ? Math.min(lines, MAX_BLANK_LINES) : 0;
}

function isProtected(node) {
  const data = node?.attrs?.classActData;
  return Boolean(node?.attrs?.lineRole || data?.locked || data?.nonDeletable || data?.lockPosition);
}

// No content, or only spaces (a blank line pasted from a word processor is
// often a single non-breaking space). A line break, field or picture is
// content.
function isEmptyNode(node) {
  const children = typeof node?.type === 'string'
    ? (node.content || []).map((child) => ({ type: child.type, text: child.text }))
    : Array.from({ length: node.childCount }, (_value, index) => ({ type: node.child(index).type.name, text: node.child(index).text }));
  return children.every((child) => child.type === 'text' && !String(child.text || '').trim());
}

// An empty plain paragraph: no words, no line break, no field or picture.
export function isBlankParagraph(node) {
  return typeName(node) === 'paragraph' && isEmptyNode(node) && !isProtected(node);
}

function isSpacingTarget(node) {
  return SPACING_TARGETS.has(typeName(node)) && !isProtected(node);
}

// The plan for one container's children. `children` are nodes (ProseMirror
// or JSON); `held` says which can't be folded (the caret is in them).
// Returns folds ({ from, to, target, lines }: delete children from..to-1 and
// add `lines` blank lines to child `target`) and, with `force`, deletions of
// blank runs that have nothing to fold into ({ from, to }).
export function planContainer(children, { held = () => false, force = false, keepLast = false } = {}) {
  const folds = [];
  const deletions = [];
  let index = 0;
  while (index < children.length) {
    if (!isBlankParagraph(children[index]) || held(index)) {
      index += 1;
      continue;
    }
    const from = index;
    let lines = 0;
    while (index < children.length && isBlankParagraph(children[index]) && !held(index)) {
      lines += 1 + blankLinesOf(children[index]);
      index += 1;
    }
    const to = index;
    if (to < children.length && isSpacingTarget(children[to])) {
      folds.push({ from, to, target: to, lines });
    } else if (force) {
      // Keep one paragraph in a container that would otherwise be empty, and
      // the document's last paragraph after anything but a paragraph: the
      // editor puts one back there so there is somewhere to type after a
      // final signature or certificate.
      const wholeContainer = from === 0 && to === children.length;
      const trailing = keepLast && to === children.length && typeName(children[from - 1]) !== 'paragraph';
      const end = trailing || wholeContainer ? to - 1 : to;
      if (end > from) deletions.push({ from, to: end });
    }
  }
  return { folds, deletions };
}

// Folds blank paragraphs in a ProseMirror JSON document (an import or a
// template being copied into a draft). Returns a new document; the input is
// not changed.
export function foldBlankParagraphsJson(documentJson) {
  const visit = (node, isRoot) => {
    if (!node || typeof node !== 'object' || !Array.isArray(node.content)) return node;
    let content = node.content.map((child) => visit(child, false));
    if (FLOW_PARENTS.has(isRoot ? 'doc' : node.type)) {
      const { folds } = planContainer(content);
      if (folds.length) {
        const removed = new Set();
        const next = content.slice();
        folds.forEach(({ from, to, target, lines }) => {
          for (let index = from; index < to; index += 1) removed.add(index);
          const child = next[target];
          next[target] = { ...child, attrs: { ...(child.attrs || {}), blankLinesBefore: Math.min(MAX_BLANK_LINES, blankLinesOf(child) + lines) } };
        });
        content = next.filter((_child, index) => !removed.has(index));
      }
    }
    return { ...node, content };
  };
  return visit(documentJson, true);
}

// Paragraph positions the selection's ends are in; those are never folded.
function heldParagraphs(selection) {
  const held = new Set();
  [selection.$anchor, selection.$head].forEach(($pos) => {
    if ($pos.depth > 0 && $pos.parent.isTextblock) held.add($pos.before());
  });
  return held;
}

// A transaction folding (and, with `force`, deleting) blank paragraphs, or
// null when there are none. `keepSelection` leaves the paragraphs the caret
// is in alone.
export function blankParagraphsTransaction(state, { force = false, keepSelection = true } = {}) {
  const held = keepSelection ? heldParagraphs(state.selection) : new Set();
  const operations = [];
  const planAt = (container, contentStart, isDoc) => {
    if (!FLOW_PARENTS.has(container.type.name)) return;
    const children = [];
    const positions = [];
    container.forEach((child, offset) => {
      children.push(child);
      positions.push(contentStart + offset);
    });
    const { folds, deletions } = planContainer(children, { held: (index) => held.has(positions[index]), force, keepLast: isDoc });
    folds.forEach(({ from, to, target, lines }) => {
      operations.push({ from: positions[from], to: positions[to - 1] + children[to - 1].nodeSize, target: positions[target], lines });
    });
    deletions.forEach(({ from, to }) => {
      if (!container.canReplace(from, to)) return;
      operations.push({ from: positions[from], to: positions[to - 1] + children[to - 1].nodeSize, target: null, lines: 0 });
    });
  };
  planAt(state.doc, 0, true);
  state.doc.descendants((node, pos) => {
    if (node.isTextblock || node.isAtom) return false;
    planAt(node, pos + 1, false);
    return true;
  });
  if (!operations.length) return null;
  const tr = state.tr;
  // From the end backwards, so each step leaves the positions before it
  // where they were. A target lies after its run, so it is updated first.
  operations.sort((a, b) => b.from - a.from).forEach(({ from, to, target, lines }) => {
    if (target !== null) {
      const node = tr.doc.nodeAt(target);
      if (node) tr.setNodeAttribute(target, 'blankLinesBefore', Math.min(MAX_BLANK_LINES, blankLinesOf(node) + lines));
    }
    tr.delete(from, to);
  });
  return tr.setMeta(blankLinesKey, { removed: operations.length });
}

// Move to Review: every blank paragraph the draft still has is folded or,
// when it has nothing to fold into, deleted. Returns how many runs changed.
export function tidyBlankParagraphs(editor, { force = true } = {}) {
  if (!editor || editor.isDestroyed) return 0;
  const tr = blankParagraphsTransaction(editor.state, { force, keepSelection: false });
  if (!tr) return 0;
  editor.view.dispatch(tr);
  return tr.getMeta(blankLinesKey).removed;
}

function setBlankLines(tr, pos, lines) {
  return tr.setNodeAttribute(pos, 'blankLinesBefore', lines > 0 ? Math.min(MAX_BLANK_LINES, lines) : null);
}

export const BlankLines = Extension.create({
  name: 'blankLines',

  addKeyboardShortcuts() {
    return {
      // Splitting a block in the middle copies its attributes to the second
      // half, so the blank lines above the block would appear again above the
      // words after the caret. They stay above the first half only.
      Enter: ({ editor }) => {
        const { $from, $to } = editor.state.selection;
        const block = $from.parent;
        const lines = blankLinesOf(block);
        if (!lines || !$from.sameParent($to) || !isSpacingTarget(block)) return false;
        if ($to.parentOffset === block.content.size) return false;
        if ($from.depth > 1 && $from.node(-1).type.name === 'listItem') return false;
        const first = $from.before();
        return editor.chain().splitBlock().command(({ tr }) => {
          setBlankLines(tr, tr.mapping.map(first, -1), lines);
          const second = tr.selection.$from;
          if (second.depth > 0 && second.parent.isTextblock) setBlankLines(tr, second.before(), 0);
          return true;
        }).run();
      },
      // At the start of a block with blank lines above it, Backspace removes
      // one of them.
      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        const { $from, empty } = selection;
        if (!empty || !(selection instanceof TextSelection) || $from.parentOffset !== 0) return false;
        const lines = blankLinesOf($from.parent);
        if (!lines) return false;
        return editor.commands.command(({ tr }) => {
          setBlankLines(tr, $from.before(), lines - 1);
          return true;
        });
      },
      // At the end of a block, Delete removes one blank line above the next.
      Delete: ({ editor }) => {
        const { selection } = editor.state;
        const { $from, empty } = selection;
        if (!empty || !(selection instanceof TextSelection) || !$from.parent.isTextblock) return false;
        if ($from.parentOffset !== $from.parent.content.size || $from.depth === 0) return false;
        const after = $from.after();
        const next = editor.state.doc.nodeAt(after);
        const lines = blankLinesOf(next);
        if (!lines) return false;
        return editor.commands.command(({ tr }) => {
          setBlankLines(tr, after, lines - 1);
          return true;
        });
      },
    };
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      key: blankLinesKey,
      appendTransaction: (transactions, _oldState, state) => {
        // Only after the person's own edits: not on undo and redo (which
        // would fold straight back what was undone), not while composing
        // with an input method, and not when a document is loaded.
        // Other plugins' appended transactions (new ids, footnote numbers)
        // are not edits, and the ids are set without history.
        // Changes received from collaborators were already tidied by their author.
        const edits = transactions.filter((tr) => tr.docChanged && !tr.getMeta('appendedTransaction') && !tr.getMeta('y-sync$'));
        if (!edits.length) return null;
        if (edits.some((tr) => isHistoryTransaction(tr)
          || tr.getMeta('composition')
          || tr.getMeta('preventUpdate')
          || tr.getMeta('addToHistory') === false
          || tr.getMeta(blankLinesKey))) return null;
        return blankParagraphsTransaction(state);
      },
    })];
  },
});
