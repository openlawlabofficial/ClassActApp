// Track changes on a Review render.
//
// The review render is a snapshot of the draft's pages (app.js
// captureEditorPagesHtml), so a reviewer's edits are kept as marks on that
// snapshot rather than as edits to it: inserted words are wrapped in
// <ins class="track-change">, deleted words stay where they were inside
// <del class="track-change">. Each mark carries a change id, its author,
// when it was made and its status (pending, or accepted). Rejecting a
// change removes its mark and, for an insertion, its words.
//
// Read without the insertions, the render's text is always the snapshot's
// own text, so comment positions (text offsets) never move. Every
// paragraph in the render carries its draft node's id (data-id), so when
// the submission goes back to Draft the accepted changes are replayed onto
// the same paragraphs of the draft (planTrackedEdits / applyTrackedEdits).

export const CHANGE_SELECTOR = 'ins.track-change, del.track-change';
// Rendered pieces of a paragraph that are not its text: citations and
// footnote marks are single nodes in the draft, pictures and rules are
// furniture, and an applied redaction is a black bar with nothing behind
// it. Edits never reach into them. (Text only marked for redaction is still
// the draft's text, and can be edited until it is taken out at export.)
export const ATOM_SELECTOR = 'cite[data-legal-citation], sup[data-legal-footnote], [data-structural-element], [data-redaction="applied"], figure, br, img, .document-image__controls';
// Page furniture the review draws around the text.
const FURNITURE_SELECTOR = '.review-document__header, .review-document__footer, .review-document__gutter, .document-footnotes, .document-line-gutter';
const TEXTBLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, td, th, [data-id]';

let sequence = 0;
const newChangeId = () => `chg-${Date.now().toString(36)}-${(sequence += 1).toString(36)}`;

function isInserted(node) {
  const element = node.nodeType === 1 ? node : node.parentElement;
  return Boolean(element?.closest('ins.track-change'));
}

function isAtom(node, root) {
  const element = node.nodeType === 1 ? node : node.parentElement;
  const atom = element?.closest(`${ATOM_SELECTOR}, ${FURNITURE_SELECTOR}`);
  return Boolean(atom && root.contains(atom));
}

function textNodes(root, filter = () => true) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (filter(walker.currentNode)) nodes.push(walker.currentNode);
  return nodes;
}

// ---- comment offsets (the snapshot's own text) -------------------------

/** Offset of (node, offset) in root's text, not counting inserted words. */
export function originalTextOffset(root, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  let total = 0;
  for (const text of textNodes(root)) {
    if (range.comparePoint(text, 0) > 0) break; // starts after the point
    const inserted = isInserted(text);
    if (range.comparePoint(text, text.length) <= 0) {
      if (!inserted) total += text.length;
      continue;
    }
    if (!inserted && text === node) total += offset; // the point is in this node
    break;
  }
  return total;
}

/** A range over [start, end) of root's original text. */
export function rangeFromOriginalOffsets(root, start, end) {
  let seen = 0;
  let startPoint = null;
  let endPoint = null;
  for (const text of textNodes(root, (node) => !isInserted(node))) {
    const length = text.length;
    if (!startPoint && seen + length >= start) startPoint = [text, start - seen];
    if (!endPoint && seen + length >= end) {
      endPoint = [text, end - seen];
      break;
    }
    seen += length;
  }
  if (!startPoint || !endPoint) return null;
  const range = document.createRange();
  range.setStart(...startPoint);
  range.setEnd(...endPoint);
  return range;
}

// ---- reading changes ----------------------------------------------------

/** Changes in document order, one entry per change id. */
export function listChanges(root) {
  const changes = new Map();
  for (const element of root.querySelectorAll(CHANGE_SELECTOR)) {
    const id = element.dataset.changeId;
    if (!id) continue;
    const entry = changes.get(id) || {
      id,
      type: element.tagName === 'INS' ? 'insert' : 'delete',
      text: '',
      author: element.dataset.author || '',
      createdAt: element.dataset.created || '',
      status: element.dataset.status || 'pending',
    };
    entry.text += element.textContent;
    changes.set(id, entry);
  }
  return Array.from(changes.values()).filter((change) => change.text);
}

/** The tracked markup to keep, without comment highlights. */
export function serializeTracked(root) {
  const copy = root.cloneNode(true);
  copy.querySelectorAll('mark.review-highlight').forEach((mark) => mark.replaceWith(...mark.childNodes));
  copy.querySelectorAll('[contenteditable]').forEach((element) => element.removeAttribute('contenteditable'));
  copy.querySelectorAll('.is-current-change').forEach((element) => element.classList.remove('is-current-change'));
  copy.normalize();
  return copy.innerHTML;
}

// ---- accepting and rejecting ---------------------------------------------

function unwrap(element) {
  const parent = element.parentNode;
  element.replaceWith(...element.childNodes);
  parent?.normalize();
}

/** Accept: the change stands and is applied to the draft at redraft. */
export function acceptChange(root, id) {
  root.querySelectorAll(`[data-change-id="${CSS.escape(id)}"]`).forEach((element) => { element.dataset.status = 'accepted'; });
}

/** Reject: the text goes back to what the snapshot said. */
export function rejectChange(root, id) {
  root.querySelectorAll(`[data-change-id="${CSS.escape(id)}"]`).forEach((element) => {
    if (element.tagName === 'INS') {
      const parent = element.parentNode;
      element.remove();
      parent?.normalize();
    } else {
      unwrap(element);
    }
  });
}

// ---- applying to the draft ------------------------------------------------

/**
 * Reads the tracked edits of each paragraph out of the render.
 * include(element) decides which changes to replay (accepted ones, and
 * pending ones when asked). isTextblockId(id) says whether a data-id names
 * a paragraph-like node in the draft.
 *
 * Returns [{ id, original, ops: [{ type: 'insert' | 'delete', offset, length, text, changeId }] }].
 */
export function collectTrackedBlocks(root, { include = () => true, isTextblockId = () => true } = {}) {
  const blocks = new Map();
  for (const change of root.querySelectorAll(CHANGE_SELECTOR)) {
    let block = change.parentElement?.closest('[data-id]');
    while (block && root.contains(block) && !isTextblockId(block.dataset.id)) block = block.parentElement?.closest('[data-id]');
    if (block && root.contains(block)) blocks.set(block, null);
  }
  const result = [];
  for (const block of blocks.keys()) {
    let original = '';
    const ops = [];
    let last = null;
    for (const text of textNodes(block)) {
      if (isAtom(text, block)) continue;
      const mark = text.parentElement.closest(CHANGE_SELECTOR);
      const inBlock = mark && block.contains(mark);
      if (inBlock && mark.tagName === 'INS') {
        if (!include(mark)) continue;
        if (last?.type === 'insert' && last.mark === mark && last.offset === original.length) last.text += text.data;
        else {
          last = { type: 'insert', offset: original.length, text: text.data, changeId: mark.dataset.changeId, mark };
          ops.push(last);
        }
        continue;
      }
      if (inBlock && mark.tagName === 'DEL' && include(mark)) {
        if (last?.type === 'delete' && last.offset + last.length === original.length) {
          last.length += text.length;
          last.text += text.data;
        } else {
          last = { type: 'delete', offset: original.length, length: text.length, text: text.data, changeId: mark.dataset.changeId, mark };
          ops.push(last);
        }
      } else {
        last = null;
      }
      original += text.data;
    }
    if (ops.length) {
      result.push({ id: block.dataset.id, original, ops: ops.map(({ mark, ...op }) => ({ length: 0, ...op })) });
    }
  }
  return result;
}

// The document positions of a textblock's characters, in order. Citations,
// footnote marks and line breaks have no characters here, as in the render.
function textblockChars(node, pos) {
  const positions = [];
  let text = '';
  node.descendants((child, offset) => {
    if (child.isText) {
      for (let index = 0; index < child.text.length; index += 1) positions.push(pos + 1 + offset + index);
      text += child.text;
    }
    return true;
  });
  return { text, positions };
}

function findTextblocks(doc) {
  const byId = new Map();
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.attrs?.id) byId.set(node.attrs.id, { node, pos });
    return true;
  });
  return byId;
}

// Where the block's text has moved on since the snapshot, a change is found
// again by the words around it.
function relocate(block, current, op) {
  const before = block.original.slice(Math.max(0, op.offset - 24), op.offset);
  const removed = op.type === 'delete' ? block.original.slice(op.offset, op.offset + op.length) : '';
  const after = block.original.slice(op.offset + (op.type === 'delete' ? op.length : 0)).slice(0, 24);
  const needle = before + removed + after;
  if (!needle.trim()) return -1;
  const first = current.indexOf(needle);
  if (first === -1 || current.indexOf(needle, first + 1) !== -1) return -1;
  return first + before.length;
}

/**
 * Works out the document steps that replay tracked edits on a draft.
 * Returns { steps: [{ from, to, text }] (last first), placed, missed } with
 * change ids placed or not found.
 */
export function planTrackedEdits(doc, blocks) {
  const textblocks = findTextblocks(doc);
  const steps = [];
  const placed = new Set();
  const missed = new Set();
  for (const block of blocks) {
    const target = textblocks.get(block.id);
    if (!target) {
      block.ops.forEach((op) => missed.add(op.changeId));
      continue;
    }
    const { text, positions } = textblockChars(target.node, target.pos);
    const exact = text === block.original;
    const endOfBlock = positions.length ? positions[positions.length - 1] + 1 : target.pos + 1;
    const at = (offset) => (offset < positions.length ? positions[offset] : endOfBlock);
    for (const op of block.ops) {
      const offset = exact ? op.offset : relocate(block, text, op);
      if (offset < 0 || offset > text.length || (op.type === 'delete' && offset + op.length > text.length)) {
        missed.add(op.changeId);
        continue;
      }
      if (op.type === 'insert') {
        steps.push({ from: at(offset), to: at(offset), text: op.text, seq: steps.length });
      } else {
        // One step per run of adjacent characters, so a deletion never
        // crosses into or out of a field.
        let start = offset;
        for (let index = offset + 1; index <= offset + op.length; index += 1) {
          const contiguous = index < offset + op.length && positions[index] === positions[index - 1] + 1;
          if (contiguous) continue;
          steps.push({ from: positions[start], to: positions[index - 1] + 1, text: '', seq: steps.length });
          start = index;
        }
      }
      placed.add(op.changeId);
    }
  }
  // Last first, so earlier positions stay valid. At one position the
  // deletion goes first (the inserted words then take its place), and
  // insertions keep the order they had in the review.
  steps.sort((a, b) => b.from - a.from || (a.text ? 1 : 0) - (b.text ? 1 : 0) || b.seq - a.seq);
  for (const id of placed) if (missed.has(id)) placed.delete(id);
  return { steps: steps.map(({ seq, ...step }) => step), placed: [...placed], missed: [...missed] };
}

/** Replays tracked edits on a ProseMirror transaction. */
export function applyTrackedEdits(tr, blocks) {
  const plan = planTrackedEdits(tr.doc, blocks);
  for (const step of plan.steps) {
    if (step.text) tr.insertText(step.text, step.from, step.to);
    else tr.delete(step.from, step.to);
  }
  return { tr, placed: plan.placed, missed: plan.missed };
}

// ---- editing with tracked changes ----------------------------------------

function blockOf(node, root) {
  const element = node.nodeType === 1 ? node : node.parentElement;
  const block = element?.closest(TEXTBLOCK_SELECTOR);
  return block && root.contains(block) ? block : null;
}

function nodePath(root, node) {
  const path = [];
  while (node && node !== root) {
    path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
    node = node.parentNode;
  }
  return node === root ? path : null;
}

function nodeAt(root, path) {
  let node = root;
  for (const index of path || []) {
    node = node?.childNodes[index];
  }
  return node || null;
}

/**
 * Makes `root` editable with every edit tracked.
 *
 * options.author: name recorded on each change.
 * options.onChange(): after each edit, accept or reject.
 * options.onStatus(message): explains an edit that cannot be made.
 */
export function createReviewTracking(root, { author = 'You', onChange = () => {}, onStatus = () => {} } = {}) {
  let enabled = false;
  const undoStack = [];
  const redoStack = [];
  let composing = null;

  const changed = () => onChange(listChanges(root));

  function snapshot() {
    undoStack.push(root.innerHTML);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }

  function restore(from, to) {
    if (!from.length) return;
    to.push(root.innerHTML);
    root.innerHTML = from.pop();
    lockFurniture();
    changed();
  }

  function lockFurniture() {
    root.querySelectorAll(`${ATOM_SELECTOR}, ${FURNITURE_SELECTOR}`).forEach((element) => element.setAttribute('contenteditable', 'false'));
  }

  function mark(tag, status = 'pending') {
    const element = document.createElement(tag);
    element.className = 'track-change';
    element.dataset.changeId = newChangeId();
    element.dataset.author = author;
    element.dataset.created = new Date().toISOString();
    element.dataset.status = status;
    element.title = `${tag === 'ins' ? 'Inserted' : 'Deleted'} by ${author}`;
    return element;
  }

  const ownPending = (element) => element?.matches?.(CHANGE_SELECTOR) && element.dataset.author === author && element.dataset.status === 'pending';

  function placeCaret(node, offset) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Wraps the text in range as deleted (words inserted in review are simply
  // removed). Returns the deleted elements, first to last.
  function trackDelete(range) {
    const nodes = textNodes(range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode,
      (node) => range.intersectsNode(node) && !isAtom(node, root) && blockOf(node, root));
    const created = [];
    const id = newChangeId();
    for (const text of nodes) {
      const start = text === range.startContainer ? range.startOffset : 0;
      const end = text === range.endContainer ? range.endOffset : text.length;
      if (end <= start) continue;
      const insertion = text.parentElement.closest('ins.track-change');
      if (insertion) {
        text.deleteData(start, end - start);
        if (!insertion.textContent) insertion.remove();
        continue;
      }
      if (text.parentElement.closest('del.track-change')) continue;
      let piece = text;
      if (start > 0) piece = piece.splitText(start);
      if (end - start < piece.length) piece.splitText(end - start);
      const deletion = mark('del');
      deletion.dataset.changeId = id;
      piece.replaceWith(deletion);
      deletion.append(piece);
      // Neighbouring deletions by the same hand are one change.
      for (const neighbour of [deletion.previousSibling, deletion.nextSibling]) {
        if (ownPending(neighbour) && neighbour.tagName === 'DEL') {
          if (neighbour === deletion.previousSibling) neighbour.append(...deletion.childNodes);
          else neighbour.prepend(...deletion.childNodes);
          deletion.remove();
          neighbour.normalize();
          created.push(neighbour);
          break;
        }
      }
      if (deletion.isConnected) created.push(deletion);
    }
    return created;
  }

  // Where typing goes: never inside deleted words.
  function insertionPoint(range) {
    const container = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const deletion = container?.closest('del.track-change');
    if (deletion && root.contains(deletion)) {
      const after = document.createRange();
      after.setStartAfter(deletion);
      return after;
    }
    return range;
  }

  function trackInsert(range, text) {
    if (!text) return;
    let point = insertionPoint(range);
    if (!blockOf(point.startContainer, root) || isAtom(point.startContainer, root)) {
      onStatus('Click inside a paragraph to edit it.');
      return;
    }
    const { startContainer: node, startOffset: offset } = point;
    // Typing inside one of your own insertions continues it.
    const inside = (node.nodeType === 3 ? node.parentElement : node).closest('ins.track-change');
    if (inside && ownPending(inside)) {
      if (node.nodeType === 3) {
        node.insertData(offset, text);
        placeCaret(node, offset + text.length);
      } else {
        const added = document.createTextNode(text);
        point.insertNode(added);
        placeCaret(added, text.length);
      }
      return;
    }
    // Inside someone else's (or an accepted) insertion: split it so the new
    // words are a change of their own.
    if (inside && root.contains(inside)) {
      const tail = document.createRange();
      tail.setStart(node, offset);
      tail.setEndAfter(inside.lastChild || inside);
      const rest = inside.cloneNode(false);
      rest.append(tail.extractContents());
      inside.after(rest);
      if (!rest.textContent) rest.remove();
      point = document.createRange();
      point.setStartAfter(inside);
    }
    // Just after one of your own insertions: add to it.
    const { startContainer: at, startOffset: atOffset } = point;
    const previous = at.nodeType === 3
      ? (atOffset === 0 ? at.previousSibling : (atOffset === at.length && at === at.parentElement.lastChild ? at.parentElement : null))
      : at.childNodes[atOffset - 1];
    if (ownPending(previous) && previous.tagName === 'INS') {
      const last = previous.lastChild?.nodeType === 3 ? previous.lastChild : previous.appendChild(document.createTextNode(''));
      last.appendData(text);
      placeCaret(last, last.length);
      return;
    }
    const insertion = mark('ins');
    insertion.textContent = text;
    point.insertNode(insertion);
    placeCaret(insertion.firstChild, text.length);
  }

  function selectionRange() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
  }

  // Backspace over words already deleted moves past them, as in Word.
  function extendForDelete(direction, unit) {
    const selection = window.getSelection();
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const before = selection.getRangeAt(0).cloneRange();
      selection.modify('extend', direction, unit);
      const range = selection.getRangeAt(0);
      if (range.collapsed || (range.startContainer === before.startContainer && range.startOffset === before.startOffset
        && range.endContainer === before.endContainer && range.endOffset === before.endOffset)) return null;
      const live = textNodes(range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode,
        (node) => range.intersectsNode(node) && !node.parentElement.closest('del.track-change') && !isAtom(node, root)
          && (node !== range.startContainer || range.startOffset < node.length) && (node !== range.endContainer || range.endOffset > 0));
      if (live.length) return range.cloneRange();
      // Only deleted text so far: step past it and try again.
      if (direction === 'backward') selection.collapseToStart();
      else selection.collapseToEnd();
    }
    return null;
  }

  function handleBeforeInput(event) {
    if (!enabled) return;
    const { inputType } = event;
    if (inputType === 'insertCompositionText') return; // handled at compositionend
    event.preventDefault();
    const range = selectionRange();
    if (!range) return;
    if (inputType === 'historyUndo') return restore(undoStack, redoStack);
    if (inputType === 'historyRedo') return restore(redoStack, undoStack);
    if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      onStatus('Tracked changes cover words within paragraphs. Add new paragraphs in Draft.');
      return;
    }
    if (inputType.startsWith('format') || inputType === 'insertFromDrop' || inputType === 'deleteByDrag') return;

    const isInsert = inputType.startsWith('insert');
    const text = isInsert
      ? (event.data ?? event.dataTransfer?.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' ')
      : '';
    if (isInsert && !text) return;
    snapshot();
    if (!range.collapsed) {
      const deleted = trackDelete(range);
      const selection = window.getSelection();
      const backward = inputType.includes('Backward');
      if (isInsert && deleted.length) {
        // Typing over a selection: the new words follow the deleted ones.
        const after = document.createRange();
        after.setStartAfter(deleted[deleted.length - 1]);
        selection.removeAllRanges();
        selection.addRange(after);
      } else if (deleted.length) {
        const edge = document.createRange();
        if (backward) edge.setStartBefore(deleted[0]);
        else edge.setStartAfter(deleted[deleted.length - 1]);
        selection.removeAllRanges();
        selection.addRange(edge);
      } else if (backward) selection.collapseToStart();
      else selection.collapseToEnd();
    } else if (!isInsert) {
      const backward = inputType.includes('Backward');
      const unit = /Word/.test(inputType) ? 'word' : /Line|SoftLine|HardLine/.test(inputType) ? 'lineboundary' : 'character';
      const extended = extendForDelete(backward ? 'backward' : 'forward', unit);
      if (!extended) {
        undoStack.pop();
        return;
      }
      const deleted = trackDelete(extended);
      const edge = document.createRange();
      if (!deleted.length) {
        edge.setStart(extended[backward ? 'startContainer' : 'endContainer'], extended[backward ? 'startOffset' : 'endOffset']);
      } else if (backward) edge.setStartBefore(deleted[0]);
      else edge.setStartAfter(deleted[deleted.length - 1]);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(edge);
    }
    if (isInsert) trackInsert(selectionRange() || range, text);
    changed();
  }

  // Keyboards that compose (accents, Asian input, some phones) write first
  // and tell afterwards; the composed text is put back as a tracked insert.
  function handleCompositionStart() {
    if (!enabled) return;
    const range = selectionRange();
    composing = range ? { html: root.innerHTML, path: nodePath(root, range.startContainer), offset: range.startOffset } : null;
  }

  function handleCompositionEnd(event) {
    if (!enabled || !composing) return;
    const saved = composing;
    composing = null;
    root.innerHTML = saved.html;
    lockFurniture();
    const node = nodeAt(root, saved.path);
    if (!node || !event.data) return;
    undoStack.push(saved.html);
    const range = document.createRange();
    range.setStart(node, Math.min(saved.offset, node.nodeType === 3 ? node.length : node.childNodes.length));
    trackInsert(range, event.data);
    changed();
  }

  function handleKeydown(event) {
    if (!enabled || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      event.preventDefault();
      restore(undoStack, redoStack);
    } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
      event.preventDefault();
      restore(redoStack, undoStack);
    } else if (['b', 'i', 'u'].includes(key)) {
      event.preventDefault();
    }
  }

  const blockDrag = (event) => { if (enabled) event.preventDefault(); };

  // Pasted text arrives as plain words, tracked like typing.
  function handlePaste(event) {
    if (!enabled) return;
    event.preventDefault();
    const text = (event.clipboardData?.getData('text/plain') || '').replace(/\s*\n\s*/g, ' ');
    const range = selectionRange();
    if (!text || !range) return;
    snapshot();
    if (!range.collapsed) {
      const deleted = trackDelete(range);
      if (deleted.length) {
        const after = document.createRange();
        after.setStartAfter(deleted[deleted.length - 1]);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(after);
      }
    }
    trackInsert(selectionRange() || range, text);
    changed();
  }

  root.addEventListener('beforeinput', handleBeforeInput);
  root.addEventListener('compositionstart', handleCompositionStart);
  root.addEventListener('compositionend', handleCompositionEnd);
  root.addEventListener('keydown', handleKeydown);
  root.addEventListener('dragstart', blockDrag);
  root.addEventListener('drop', blockDrag);
  root.addEventListener('paste', handlePaste);

  return {
    get enabled() { return enabled; },
    setEnabled(next) {
      enabled = Boolean(next);
      if (enabled) {
        lockFurniture();
        root.setAttribute('contenteditable', 'true');
        root.setAttribute('spellcheck', 'true');
      } else {
        root.removeAttribute('contenteditable');
      }
      root.classList.toggle('is-tracking', enabled);
    },
    accept(id) { snapshot(); acceptChange(root, id); changed(); },
    reject(id) { snapshot(); rejectChange(root, id); changed(); },
    acceptAll() { snapshot(); listChanges(root).forEach((change) => acceptChange(root, change.id)); changed(); },
    rejectAll() {
      snapshot();
      listChanges(root).filter((change) => change.status === 'pending').forEach((change) => rejectChange(root, change.id));
      changed();
    },
    undo() { restore(undoStack, redoStack); },
    redo() { restore(redoStack, undoStack); },
    destroy() {
      root.removeEventListener('beforeinput', handleBeforeInput);
      root.removeEventListener('compositionstart', handleCompositionStart);
      root.removeEventListener('compositionend', handleCompositionEnd);
      root.removeEventListener('keydown', handleKeydown);
      root.removeEventListener('dragstart', blockDrag);
      root.removeEventListener('drop', blockDrag);
      root.removeEventListener('paste', handlePaste);
      root.removeAttribute('contenteditable');
      root.classList.remove('is-tracking');
    },
  };
}
