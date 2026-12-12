/**
 * One shared document on this device: its Yjs document, kept in step with
 * the document record's editor JSON.
 *
 * Changes reach the Yjs document two ways. While the document is open in
 * the editor, the editor is bound to it (TipTap's Collaboration extension)
 * and every keystroke becomes a Yjs change directly, with live cursors.
 * Anything else that rewrites the document (Structure view, Review,
 * redaction, templates) changes its JSON; that JSON is merged into the Yjs
 * document as a structural diff, so only what changed is shared.
 *
 * Local changes are gathered into windows. Each window becomes one shared
 * update, sent with the state the author had seen before it and a summary
 * of the blocks it touched, so concurrent changes can be checked for
 * collisions.
 */
import * as Y from 'yjs';
import { createDocument } from '@tiptap/core';
import { prosemirrorToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { canonicalJson, hashString } from '../collab/canonical.js';
import { summarizeChange } from '../collab/doc-summary.js';
import { stateVectorObject } from '../collab/doc-merge.js';

export const FIELD = 'default';
export const REMOTE_ORIGIN = 'classact-remote';
const LOCAL_ORIGIN = 'classact-local-json';
const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

/** The editor's JSON for a document, normalised through the schema (defaults filled in). */
export function normalizeDocumentJson(schema, json) {
  const source = json && json.type === 'doc' ? json : EMPTY_DOC;
  let node;
  try {
    node = schema.nodeFromJSON(source);
    node.check();
  } catch {
    node = createDocument(source, schema, {}, { errorOnInvalidContent: false });
  }
  return { schemaVersion: 2, ...node.toJSON() };
}

export const jsonHash = (json) => hashString(canonicalJson(json));

export class DocumentSession {
  constructor({ docId, campaignId, schema, state = null }) {
    this.docId = docId;
    this.campaignId = campaignId;
    this.schema = schema;
    this.ydoc = new Y.Doc();
    this.fragment = this.ydoc.getXmlFragment(FIELD);
    if (state?.length) Y.applyUpdate(this.ydoc, state, REMOTE_ORIGIN);
    this.pending = [];
    this.windowVector = null;
    this.windowJson = null;
    this.bound = false;
    this.lastJson = this.#deriveJson();
    this.lastHash = jsonHash(this.lastJson);
    this.listeners = new Set();
    this.ydoc.on('beforeTransaction', (transaction) => {
      if (transaction.origin === REMOTE_ORIGIN || this.windowVector) return;
      this.windowVector = Y.encodeStateVector(this.ydoc);
      this.windowJson = this.lastJson;
    });
    this.ydoc.on('update', (update, origin) => {
      if (origin === REMOTE_ORIGIN) return;
      this.pending.push(update);
      this.dirty = true;
      for (const listener of this.listeners) listener();
    });
  }

  /** Called whenever a local change is waiting to be sent. */
  onLocalChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get isEmpty() {
    return this.fragment.length === 0;
  }

  #deriveJson() {
    if (this.fragment.length === 0) return normalizeDocumentJson(this.schema, EMPTY_DOC);
    return normalizeDocumentJson(this.schema, yXmlFragmentToProsemirrorJSON(this.fragment));
  }

  /** The document as the editor's JSON, as it now stands in the Yjs document. */
  json() {
    if (this.bound && this.dirty) {
      this.lastJson = this.#deriveJson();
      this.lastHash = jsonHash(this.lastJson);
      this.dirty = false;
    }
    return this.lastJson;
  }

  /**
   * Takes the record's JSON as changed on this device. Returns true if it
   * differed from the shared content (and was merged into it).
   */
  applyLocalJson(json) {
    const normalized = normalizeDocumentJson(this.schema, json);
    const hash = jsonHash(normalized);
    if (hash === jsonHash(this.json())) return false;
    const node = this.schema.nodeFromJSON(normalized);
    this.ydoc.transact(() => prosemirrorToYXmlFragment(node, this.fragment), LOCAL_ORIGIN);
    this.lastJson = this.#deriveJson();
    this.lastHash = jsonHash(this.lastJson);
    this.dirty = false;
    return true;
  }

  /** Applies another device's update. Returns true if the content changed. */
  applyRemote(update) {
    if (!update?.length) return false;
    // A change made after this was received has seen it.
    if (!this.pending.length) {
      this.windowVector = null;
      this.windowJson = null;
    }
    const before = Y.encodeStateVector(this.ydoc);
    Y.applyUpdate(this.ydoc, update, REMOTE_ORIGIN);
    const after = Y.encodeStateVector(this.ydoc);
    if (equalBytes(before, after) && !this.#deletesSomething(update)) return false;
    this.lastJson = this.#deriveJson();
    this.lastHash = jsonHash(this.lastJson);
    this.dirty = false;
    return true;
  }

  #deletesSomething(update) {
    try {
      return Y.decodeUpdate(update).ds.clients.size > 0;
    } catch {
      return true;
    }
  }

  hasPendingChange() {
    return this.pending.length > 0;
  }

  /**
   * The local change gathered since the last call, as a shared update:
   * { u: Uint8Array, sv: state vector object, sum: block summary }, or null.
   */
  takeChange() {
    if (!this.pending.length) return null;
    // A marker of this device's own, so even a change that only deletes
    // carries a position in this device's history (others can then tell
    // whether they had seen it). Only this device ever writes its key.
    const counter = this.ydoc.getMap('classact');
    this.ydoc.transact(() => counter.set(String(this.ydoc.clientID), (counter.get(String(this.ydoc.clientID)) || 0) + 1), LOCAL_ORIGIN);
    const update = this.pending.length === 1 ? this.pending[0] : Y.mergeUpdates(this.pending);
    const after = this.json();
    const summary = summarizeChange(this.windowJson || after, after);
    const change = { u: update, sv: stateVectorObject(this.windowVector || Y.encodeStateVector(new Y.Doc())), sum: summary };
    this.pending = [];
    this.windowVector = null;
    this.windowJson = null;
    return change;
  }

  /** Puts back a change that could not be sent, so it goes with the next one. */
  restoreChange(change) {
    if (!change?.u) return;
    this.pending.unshift(change.u);
  }

  encodeState() {
    return Y.encodeStateAsUpdate(this.ydoc);
  }

  stateVector() {
    return Y.encodeStateVector(this.ydoc);
  }

  destroy() {
    this.listeners.clear();
    this.ydoc.destroy();
  }
}

/** A new shared document from a record's JSON (the first device to share it). */
export function createGenesis(schema, docId, campaignId, json) {
  const session = new DocumentSession({ docId, campaignId, schema });
  const node = schema.nodeFromJSON(normalizeDocumentJson(schema, json));
  session.ydoc.transact(() => prosemirrorToYXmlFragment(node, session.fragment), LOCAL_ORIGIN);
  session.pending = [];
  session.windowVector = null;
  session.windowJson = null;
  session.lastJson = normalizeDocumentJson(schema, yXmlFragmentToProsemirrorJSON(session.fragment));
  session.lastHash = jsonHash(session.lastJson);
  return { session, update: session.encodeState() };
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}
