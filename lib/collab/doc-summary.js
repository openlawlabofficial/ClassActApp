/**
 * What a change to a document did, block by block, worked out by comparing
 * the document before and after (ProseMirror JSON, blocks identified by
 * their `id` attribute). Sent with each collaborative document update so
 * that every device can tell whether two concurrent changes collided
 * (lib/collab/doc-merge.js), and offered back as each person's version when
 * they did.
 *
 *   edited   blocks whose own content or attributes changed, or that are new
 *   removed  blocks deleted, or moved (their original is deleted in Yjs)
 *   touched  edited and removed blocks and all their ancestors
 *   snapshots  the block as its author left it (for edited and moved blocks)
 *   places   where moved or new blocks now sit: [parentId, index]
 */
import { canonicalJson, hashString } from './canonical.js';

const SNAPSHOT_LIMIT = 48 * 1024;

const idOf = (node) => (node && node.attrs && typeof node.attrs.id === 'string' && node.attrs.id ? node.attrs.id : null);

/** A node's own content: itself without the blocks nested in it (those count separately). */
function ownContent(node) {
  const { attrs = {}, content, ...rest } = node || {};
  const { id, ...ownAttrs } = attrs;
  const children = (content || []).map((child) => idOf(child) ? { ref: idOf(child) } : ownContent(child));
  return hashString(canonicalJson({ ...rest, attrs: ownAttrs, content: children }));
}

export function indexDocument(json) {
  const index = new Map();
  const walk = (node, parentId, ancestors) => {
    const children = node?.content || [];
    let position = 0;
    let previous = null;
    for (const child of children) {
      const id = idOf(child);
      if (id) {
        if (!index.has(id)) {
          index.set(id, { node: child, parent: parentId, index: position, previous, ancestors, own: ownContent(child) });
        }
        position += 1;
        previous = id;
        walk(child, id, [...ancestors, id]);
      } else {
        walk(child, parentId, ancestors);
      }
    }
  };
  walk(json, null, []);
  return index;
}

/** Ids not in the longest run that kept its order (they were moved). */
function movedWithin(before, after) {
  const positions = new Map(before.map((id, index) => [id, index]));
  const sequence = after.filter((id) => positions.has(id)).map((id) => ({ id, at: positions.get(id) }));
  // Longest increasing subsequence by original position.
  const tails = [];
  const previous = new Array(sequence.length).fill(-1);
  const tailIndex = [];
  sequence.forEach((item, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sequence[tails[middle]].at < item.at) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1];
    tails[low] = index;
    tailIndex[low] = index;
  });
  const keep = new Set();
  let cursor = tails.length ? tails[tails.length - 1] : -1;
  while (cursor >= 0) {
    keep.add(sequence[cursor].id);
    cursor = previous[cursor];
  }
  return sequence.filter((item) => !keep.has(item.id)).map((item) => item.id);
}

/** Per character of a block's own text: { markType: value hash } (inline formatting). */
function characterMarks(node) {
  const characters = [];
  const visit = (child) => {
    if (typeof child?.text === 'string') {
      const marks = {};
      for (const mark of child.marks || []) marks[mark.type] = hashString(canonicalJson(mark.attrs || {}));
      for (let index = 0; index < child.text.length; index += 1) characters.push(marks);
      return;
    }
    if (idOf(child)) return;
    if (child?.content) child.content.forEach(visit);
    else characters.push({ [`node:${child?.type}`]: hashString(canonicalJson(child?.attrs || {})) });
  };
  (node?.content || []).forEach(visit);
  return characters;
}

const ownText = (node) => characterMarks(node).length + ':' + (node?.content || []).filter((child) => !idOf(child)).map(blockText).join('');

/**
 * Formatting changed without changing the text: ranges [from, to, markType,
 * newValueHash] ('-' where the mark was removed), in the block's own text.
 */
function markChanges(before, after) {
  if (ownText(before) !== ownText(after)) return null;
  const old = characterMarks(before);
  const next = characterMarks(after);
  const ranges = [];
  const types = new Set([...old, ...next].flatMap((marks) => Object.keys(marks)));
  for (const type of types) {
    let start = -1;
    let value = null;
    for (let index = 0; index <= next.length; index += 1) {
      const changed = index < next.length && (old[index]?.[type] || '-') !== (next[index]?.[type] || '-');
      const current = changed ? next[index]?.[type] || '-' : null;
      if (start >= 0 && current !== value) {
        ranges.push([start, index, type, value]);
        start = -1;
      }
      if (changed && start < 0) {
        start = index;
        value = current;
      }
    }
  }
  return ranges.length ? ranges : null;
}

export function summarizeChange(beforeJson, afterJson) {
  const before = indexDocument(beforeJson);
  const after = indexDocument(afterJson);
  const edited = new Set();
  const removed = new Set();
  const places = {};

  for (const [id, entry] of after) {
    const old = before.get(id);
    const place = [entry.parent, entry.index, entry.previous];
    if (!old) {
      edited.add(id);
      places[id] = place;
      continue;
    }
    if (old.own !== entry.own) {
      edited.add(id);
      places[id] = place;
    }
    if (old.parent !== entry.parent) {
      removed.add(id);
      places[id] = place;
    }
  }
  for (const id of before.keys()) if (!after.has(id)) removed.add(id);

  // Reordered among the same parent's children.
  const childrenOf = (index) => {
    const map = new Map();
    for (const [id, entry] of index) {
      if (!map.has(entry.parent)) map.set(entry.parent, []);
      map.get(entry.parent).push([entry.index, id]);
    }
    for (const list of map.values()) list.sort((a, b) => a[0] - b[0]);
    return map;
  };
  const beforeChildren = childrenOf(before);
  const afterChildren = childrenOf(after);
  for (const [parent, list] of afterChildren) {
    const old = beforeChildren.get(parent);
    if (!old) continue;
    const moved = movedWithin(old.map(([, id]) => id), list.map(([, id]) => id));
    for (const id of moved) {
      removed.add(id);
      const entry = after.get(id);
      places[id] = [parent, entry.index, entry.previous];
    }
  }

  const touched = new Set();
  const addWithAncestors = (id, index) => {
    touched.add(id);
    for (const ancestor of index.get(id)?.ancestors || []) touched.add(ancestor);
  };
  for (const id of edited) addWithAncestors(id, after);
  for (const id of removed) {
    addWithAncestors(id, before);
    if (after.has(id)) addWithAncestors(id, after);
  }

  const marks = {};
  const attrs = {};
  for (const id of edited) {
    const old = before.get(id);
    if (!old) continue;
    const ranges = markChanges(old.node, after.get(id).node);
    if (ranges) marks[id] = ranges.slice(0, 200);
    const changed = attributeChanges(old.node, after.get(id).node);
    if (changed) attrs[id] = changed;
  }

  const snapshots = {};
  let budget = SNAPSHOT_LIMIT * 4;
  for (const id of [...edited, ...removed]) {
    const entry = after.get(id);
    if (!entry) continue;
    const text = canonicalJson(entry.node);
    if (text.length > SNAPSHOT_LIMIT || text.length > budget) continue;
    budget -= text.length;
    snapshots[id] = entry.node;
  }
  return {
    edited: [...edited],
    removed: [...removed],
    touched: [...touched],
    snapshots,
    places,
    marks,
    attrs,
  };
}

/** Attributes set to a new value: { name: value hash } ('-' when cleared). */
function attributeChanges(before, after) {
  const changed = {};
  const keys = new Set([...Object.keys(before?.attrs || {}), ...Object.keys(after?.attrs || {})]);
  keys.delete('id');
  for (const key of keys) {
    const old = before?.attrs?.[key] ?? null;
    const next = after?.attrs?.[key] ?? null;
    if (canonicalJson(old) !== canonicalJson(next)) changed[key] = next === null ? '-' : hashString(canonicalJson(next));
  }
  if (before?.type !== after?.type) changed['@type'] = hashString(String(after?.type));
  return Object.keys(changed).length ? changed : null;
}

/* Applying a chosen version --------------------------------------------------- */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Removes every block with this id; returns how many were removed. */
function removeAll(node, id) {
  if (!node?.content) return 0;
  let count = 0;
  node.content = node.content.filter((child) => {
    if (idOf(child) === id) {
      count += 1;
      return false;
    }
    return true;
  });
  for (const child of node.content) count += removeAll(child, id);
  return count;
}

function findById(node, id) {
  if (!node) return null;
  if (idOf(node) === id) return node;
  for (const child of node.content || []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * The document with one block set to a person's version of it: replaced by
 * their snapshot (at the place they left it), or removed if they removed it.
 * Copies of the block left by concurrent moves are cleared away.
 */
export function applyBlockVersion(documentJson, blockId, candidate) {
  const json = clone(documentJson);
  if (!candidate || (!candidate.snapshot && !candidate.removed)) return json;
  if (candidate.removed && !candidate.snapshot) {
    removeAll(json, blockId);
    return json;
  }
  const snapshot = clone(candidate.snapshot);
  const [parentId, index, previousId] = Array.isArray(candidate.place) ? candidate.place : [undefined, undefined, undefined];
  // Where the block is now (first copy), unless the version says where it goes.
  let parent = null;
  let position = -1;
  const locate = (node) => {
    for (let i = 0; i < (node.content || []).length; i += 1) {
      const child = node.content[i];
      if (idOf(child) === blockId) {
        parent = node;
        position = i;
        return true;
      }
      if (locate(child)) return true;
    }
    return false;
  };
  if (parentId === undefined) locate(json);
  removeAll(json, blockId);
  if (parentId !== undefined) {
    parent = parentId === null ? json : findById(json, parentId) || json;
    const siblings = parent.content || [];
    const after = previousId ? siblings.findIndex((child) => idOf(child) === previousId) : -1;
    // After the block it followed, if that is still there; else by position.
    position = after >= 0 ? after + 1 : previousId === null ? 0 : Math.max(0, Math.min(Number(index) || 0, siblings.length));
  }
  if (!parent) {
    parent = json;
    position = (json.content || []).length;
  }
  parent.content = parent.content || [];
  parent.content.splice(Math.max(0, Math.min(position, parent.content.length)), 0, snapshot);
  return json;
}

/** Plain text of a block version, for showing the choices side by side. */
export function blockText(node) {
  if (!node) return '';
  if (typeof node.text === 'string') return node.text;
  const parts = (node.content || []).map(blockText);
  const blockish = (node.content || []).some((child) => child.content || idOf(child));
  return parts.join(blockish ? '\n' : '');
}
