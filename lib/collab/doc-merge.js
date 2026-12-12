/**
 * Helpers for telling which collaborative document changes were made
 * without knowledge of each other, and whether they collide.
 *
 * Yjs merges any two document updates. That is right for edits to
 * different parts of a document, but two people rewriting the same words,
 * changing the same attribute, or one deleting a passage the other was
 * editing, would merge into something neither wrote. Each update therefore
 * travels with the author's state vector from before the change (what they
 * had seen) and a summary of the blocks it touched. Two updates are
 * concurrent when neither author had seen the other's; concurrent updates
 * collide when they deleted the same original content (rewrote the same
 * words, set the same attribute, moved the same block) or when one removed
 * a block the other edited.
 */
import * as Y from 'yjs';

/** The clock ranges an update adds, per client: { client: [from, to) }. */
export function producedRanges(update) {
  const meta = Y.parseUpdateMeta(update);
  const ranges = {};
  for (const [client, to] of meta.to) {
    const from = meta.from.get(client) ?? 0;
    if (to > from) ranges[client] = [from, to];
  }
  return ranges;
}

/** The items an update deletes: { client: [[clock, length], …] }. */
export function deletedRanges(update) {
  const { ds } = Y.decodeUpdate(update);
  const result = {};
  for (const [client, items] of ds.clients) {
    if (items.length) result[client] = items.map((item) => [item.clock, item.len]);
  }
  return result;
}

export function stateVectorObject(encoded) {
  const map = encoded instanceof Map ? encoded : Y.decodeStateVector(encoded);
  return Object.fromEntries([...map].map(([client, clock]) => [String(client), clock]));
}

/** Whether an author whose state vector was `before` had seen everything in `produced`. */
export function hadSeen(before = {}, produced = {}) {
  for (const [client, [, to]] of Object.entries(produced)) {
    if ((before[client] ?? 0) < to) return false;
  }
  return true;
}

/** Whether two delete sets remove any of the same items. */
export function deletesOverlap(a = {}, b = {}) {
  for (const [client, rangesA] of Object.entries(a)) {
    const rangesB = b[client];
    if (!rangesB) continue;
    for (const [startA, lengthA] of rangesA) {
      for (const [startB, lengthB] of rangesB) {
        if (startA < startB + lengthB && startB < startA + lengthA) return true;
      }
    }
  }
  return false;
}

/** Ids that appear in both lists. */
export function sharedIds(a = [], b = []) {
  if (!a.length || !b.length) return [];
  const set = new Set(a);
  return b.filter((id) => set.has(id));
}

/**
 * Compares a new document change with an earlier, concurrent one and
 * describes any collision: { kind: 'content'|'delete', blocks: [ids] } or null.
 * Each summary: { del: deleted ranges, removed: [block ids], edited: [block ids], touched: [ids incl. ancestors] }.
 */
export function collision(earlier, later) {
  const removedVsEdited = [...new Set([
    ...sharedIds(earlier.removed, later.touched),
    ...sharedIds(later.removed, earlier.touched),
  ])].filter((id) => !sameVersion(earlier, later, id));
  if (removedVsEdited.length) {
    const bothMoved = removedVsEdited.every((id) => earlier.snapshots?.[id] && later.snapshots?.[id]);
    return { kind: bothMoved ? 'move' : 'delete', blocks: removedVsEdited };
  }
  if (deletesOverlap(earlier.del, later.del)) {
    const shared = sharedIds(earlier.edited, later.edited);
    // Both made the block the same: nothing to decide.
    const blocks = shared.filter((id) => !sameVersion(earlier, later, id));
    if (shared.length && !blocks.length) return null;
    return { kind: 'content', blocks: blocks.length ? blocks : ['document'] };
  }
  const attributed = sharedIds(Object.keys(earlier.attrs || {}), Object.keys(later.attrs || {}))
    .filter((id) => Object.entries(earlier.attrs[id]).some(([key, value]) => key in later.attrs[id] && later.attrs[id][key] !== value));
  if (attributed.length) return { kind: 'attribute', blocks: attributed };
  const formatted = sharedIds(Object.keys(earlier.marks || {}), Object.keys(later.marks || {}))
    .filter((id) => marksClash(earlier.marks[id], later.marks[id]));
  if (formatted.length) return { kind: 'format', blocks: formatted };
  return null;
}

function sameVersion(a, b, id) {
  const one = a.snapshots?.[id];
  const two = b.snapshots?.[id];
  return one !== undefined && two !== undefined && JSON.stringify(one) === JSON.stringify(two)
    && a.removed?.includes(id) === b.removed?.includes(id)
    && JSON.stringify(a.places?.[id] ?? null) === JSON.stringify(b.places?.[id] ?? null);
}

/** Overlapping formatting of the same kind set to different values. */
function marksClash(a = [], b = []) {
  for (const [fromA, toA, typeA, valueA] of a) {
    for (const [fromB, toB, typeB, valueB] of b) {
      if (typeA === typeB && valueA !== valueB && fromA < toB && fromB < toA) return true;
    }
  }
  return false;
}

/** Merges updates into one (deterministic). */
export function mergeUpdates(updates) {
  const present = updates.filter((update) => update && update.length);
  if (!present.length) return new Uint8Array(0);
  if (present.length === 1) return present[0];
  return Y.mergeUpdates(present);
}

/** The part of `state` a holder of `stateVector` is missing. */
export function diffUpdate(state, stateVector) {
  if (!state?.length) return new Uint8Array(0);
  return stateVector?.length ? Y.diffUpdate(state, stateVector) : state;
}

export function stateVectorOfUpdate(update) {
  return update?.length ? Y.encodeStateVectorFromUpdate(update) : Y.encodeStateVector(new Y.Doc());
}
