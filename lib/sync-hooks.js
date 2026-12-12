/**
 * A single hook the app calls after it writes shared kinds of data, so the
 * collaboration engine (lib/collab-client/engine.js) can notice changes to
 * shared campaigns. With no workspace active nothing listens and nothing
 * happens. Kept dependency-free so any module can call it.
 */
let listener = null;

export function setLocalWriteListener(fn) {
  listener = typeof fn === 'function' ? fn : null;
}

/** `collection`: a lib/collab/model.js collection or IndexedDB store name; `ids`: the records written, if known. */
export function notifyLocalWrite(collection, ids = null) {
  if (!listener) return;
  try {
    listener(collection, ids);
  } catch (error) {
    console.error('Collaboration could not note a change.', error);
  }
}
