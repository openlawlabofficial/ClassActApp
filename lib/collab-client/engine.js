/**
 * Collaboration beneath ClassAct, on the page side.
 *
 * ClassAct keeps working exactly as before on its own data (IndexedDB and
 * localStorage). This engine watches that data for campaigns shared in the
 * active workspace: what changes on this device is turned into shared
 * operations and handed to the collaboration runtime; what other members
 * change is written back into the same local data, so every screen,
 * import, export and analysis keeps reading what it always read.
 *
 * Documents are shared as Yjs documents (doc-session.js). Files (evidence,
 * pictures, filed copies) go through the runtime's file store.
 */
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { COLLECTIONS, COLLECTION_NAMES, flattenRecord, unflattenRecord, parsePath, FILE_REF_FIELD, recordLabel, describePath, changeNeeds, legalKind } from '../collab/model.js';
import { base64ToBytes, bytesToBase64, canonicalJson, hashString, hashValue, randomId } from '../collab/canonical.js';
import { applyBlockVersion } from '../collab/doc-summary.js';
import { can, CAPABILITIES, memberProfile, mayDecide, canManageMember, decisionCapability } from '../collab/permissions.js';
import { DocumentSession, createGenesis, jsonHash, normalizeDocumentJson } from './doc-session.js';
import { openMetaStore, recordKey, docKey } from './meta-store.js';
import { describeIndicator, describeAttention, syncSummary } from './status.js';

const HOMES_KEY = 'classact.collab.campaignHomes';
const OFFLINE_KEY = 'classact.collab.offlinePeriods';
const CAPTURE_DELAY_MS = 350;
const DOC_FLUSH_DELAY_MS = 400;
const SUBMIT_BATCH = 400;
const MEMBER_COLOURS = ['--copper-500', '--teal-600', '--violet-500', '--sky-500', '--green-500', '--orange-500', '--pink-600', '--blue-500'];

function readHomes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HOMES_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeHomes(homes) {
  try {
    localStorage.setItem(HOMES_KEY, JSON.stringify(homes));
  } catch {
    // Only affects the warning about sharing a campaign in two workspaces.
  }
}

async function toBytes(value) {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof Blob !== 'undefined' && value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  return null;
}

export function memberColour(memberId) {
  const token = MEMBER_COLOURS[parseInt(String(memberId || '0').slice(0, 6), 16) % MEMBER_COLOURS.length] || MEMBER_COLOURS[0];
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#b47745';
  } catch {
    return '#b47745';
  }
}

/**
 * @param {object} options
 * @param {object} options.bridge  lib/collab-client/bridge.js
 * @param {object} options.data    the app's data adapter (see app.js, collaborationData)
 * @param {() => import('prosemirror-model').Schema} options.schema
 * @param {() => Promise<object>} [options.openMeta] opens this device's collaboration metadata (tests pass an in-memory one)
 */
/** When this device was offline, per workspace: the banner calls changes made then "offline changes". */
function readOfflinePeriods() {
  try {
    const parsed = JSON.parse(localStorage.getItem(OFFLINE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeOfflinePeriods(periods) {
  try {
    localStorage.setItem(OFFLINE_KEY, JSON.stringify(periods));
  } catch {
    // Only affects the banner's wording.
  }
}

/** Why the workspace refused a decision or request, in plain words. */
const DECISION_REFUSALS = {
  'not allowed to decide': 'Your conflict permissions do not cover these changes.',
  'cannot authorise own changes': 'You cannot authorise your own changes.',
  'not allowed': 'Your role cannot change this member’s permissions.',
  'author was removed': 'Changes by someone who was removed can only be denied.',
  'nothing to decide': 'These changes were already decided.',
  'no such conflict': 'This was already decided.',
  'no open request': 'This request was already answered.',
  'already allowed': 'You already have that permission.',
  'last owner': 'A workspace needs at least one owner.',
  'cannot answer own request': 'You cannot answer your own request.',
};

export function createCollaboration({ bridge, data, schema, notify = null, openMeta = openMetaStore, onHeld = null }) {
  const listeners = new Set();
  const cleanedRetirements = new Set();
  const view = {
    runtime: bridge.state,
    info: null,
    workspace: null,
    status: null,
    conflicts: [],
    activity: [],
    requests: [],
    // A technical problem handing changes to the runtime; they stay in the outbox.
    submitIssue: null,
    joining: null,
    waiting: 0,
    waitingSince: null,
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    presence: new Map(),
    syncing: false,
    lastSyncedAt: null,
    lastError: null,
  };
  let meta = null;
  const recordMetas = new Map();
  const docMetas = new Map();
  const sessions = new Map();
  const dirty = new Map();
  let captureTimer = null;
  const docTimers = new Map();
  let manifestDocs = new Set();
  let chain = Promise.resolve();
  let activeId = null;
  let bound = null;
  const pendingFiles = new Set();
  const pullKeys = new Set();
  let pullTimer = null;

  const emit = () => {
    for (const listener of listeners) {
      try {
        listener(view);
      } catch (error) {
        console.error(error);
      }
    }
  };

  function queue(task) {
    const run = chain.then(task, task);
    chain = run.catch((error) => {
      console.error('Collaboration task failed.', error);
      view.lastError = error?.message || String(error);
      emit();
    });
    return run;
  }

  const sharedCampaigns = () => new Set((view.workspace?.campaigns || []).filter((campaign) => campaign.included).map((campaign) => campaign.id));
  /** This member's role, attorney status and conflict permissions. */
  const myProfile = () => (view.workspace?.role
    ? memberProfile({ role: view.workspace.role, attorney: view.workspace.attorney, conflicts: view.workspace.conflicts })
    : memberProfile(null));

  function campaignOf(collection, record) {
    return COLLECTIONS[collection].campaignOf(record, { campaignOfDocument: data.campaignOfDocument }) || null;
  }

  /* Runtime events ------------------------------------------------------------ */

  bridge.on('connection', (state) => {
    view.runtime = state;
    if (state !== 'ready') {
      // Keep showing the workspace (now in error) so the icon turns red.
      if (state === 'unavailable' && !activeId) view.workspace = null;
    }
    emit();
  });
  bridge.on('ready', (info) => {
    view.runtime = 'ready';
    view.info = info;
    emit();
    queue(async () => {
      await syncActive(view.info?.active);
      await cleanRetirements();
    });
  });
  bridge.on('info', (info) => {
    view.info = info;
    emit();
    if ((info?.active || null) !== activeId || info.retired?.some(({ id }) => !cleanedRetirements.has(id))) {
      queue(async () => {
        if ((view.info?.active || null) !== activeId) await syncActive(view.info?.active);
        await cleanRetirements();
      });
    }
  });
  bridge.on('status', (status) => {
    view.status = status;
    updateWaiting();
    noteOffline();
    emit();
  });
  bridge.on('join', (progress) => {
    // The answer to a request that waited for approval arrives later, by itself.
    if (['admitted', 'declined', 'expired'].includes(progress?.stage)) {
      if (progress.stage === 'admitted') {
        // The runtime opens it if no other workspace is in use (an 'info' event follows).
        notify?.success?.({ title: `You are in “${progress.name}”`, description: 'Its shared campaigns are arriving on this device.' });
      } else {
        notify?.warning?.({ title: `Not admitted to “${progress.name}”`, description: progress.stage === 'declined' ? 'An owner or administrator declined your request to join.' : 'Nobody answered your request to join within 30 days, so it was withdrawn.' });
      }
      return;
    }
    view.joining = ['joined', 'pending'].includes(progress?.stage) ? null : progress;
    emit();
  });
  bridge.on('changed', ({ workspace, keys }) => {
    if (workspace !== activeId) return;
    onRemoteKeys(keys || []);
  });
  bridge.on('presence', (event) => onPresence(event));
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { view.online = true; noteOffline(); emit(); });
    window.addEventListener('offline', () => { view.online = false; noteOffline(); emit(); });
  }

  /** Other members of the workspace this device is exchanging changes with now. */
  const connectedToOthers = () => (view.status?.connectedMembers || []).some((id) => id !== view.workspace?.me);
  /**
   * Offline, for deciding what happens to a change: offline by choice, or
   * with no network and no other member connected. A live connection to a
   * member outranks the network guess (navigator.onLine is false whenever
   * no interface but loopback is up, even while members are connected on
   * it), because a change made now reaches the workspace straight away and
   * is judged there; so a restricted action is refused before anything
   * changes rather than "kept for review".
   */
  const isOffline = () => Boolean(view.status?.offline || view.workspace?.offline)
    || ((!view.online || view.status?.networkOnline === false) && !connectedToOthers());

  /** Keeps when this device was offline (by choice or not), so the banner can say "offline changes". */
  function noteOffline(offline = isOffline()) {
    const ws = view.workspace?.id;
    if (!ws) return;
    const periods = readOfflinePeriods();
    const list = Array.isArray(periods[ws]) ? periods[ws] : [];
    const open = list.length && !list[list.length - 1].to;
    const now = new Date().toISOString();
    if (offline && !open) list.push({ from: now, to: null });
    else if (!offline && open) list[list.length - 1].to = now;
    else return;
    periods[ws] = list.slice(-10);
    writeOfflinePeriods(periods);
  }
  const ticker = setInterval(() => {
    // The amber "waiting" state appears only after a grace period.
    if (view.waiting) emit();
    for (const [id, entry] of view.presence) if (Date.now() - entry.at > 60000) view.presence.delete(id);
  }, 4000);
  // Outside a browser (tests), the timer alone does not keep the process alive.
  ticker.unref?.();

  function updateWaiting() {
    const waiting = (view.status?.pendingOut || 0) + (view.outbox || 0);
    if (waiting && !view.waiting) view.waitingSince = Date.now();
    if (!waiting) view.waitingSince = null;
    view.waiting = waiting;
    if (!waiting && view.workspace) view.lastSyncedAt = new Date().toISOString();
  }

  /* Opening and closing the active workspace ----------------------------------- */

  async function syncActive(id) {
    if (!id) {
      if (activeId) await deactivate({ flush: false });
      view.workspace = null;
      view.status = null;
      view.conflicts = [];
      view.activity = [];
      emit();
      return;
    }
    if (id === activeId && view.workspace) {
      await resync();
      return;
    }
    if (activeId) await deactivate();
    activeId = id;
    cleanedRetirements.delete(id);
    meta = meta || await openMeta();
    recordMetas.clear();
    docMetas.clear();
    for (const entry of await meta.byWorkspace('records', id)) recordMetas.set(entry.key, entry);
    for (const entry of await meta.byWorkspace('docs', id)) docMetas.set(entry.key, entry);
    await refreshWorkspace();
    if (!activeId) return;
    view.status = await bridge.request('workspace.status').catch(() => null);
    // Close the period after catch-up so operations made during a deliberate
    // disconnection are still identified as offline changes.
    emit();
    await flushOutbox();
    // Reconnecting members keep their known revisions. A fresh membership
    // starts from the workspace's data, without publishing retained copies.
    const rejoining = !recordMetas.size && !docMetas.size
      && view.info?.workspaces?.some((entry) => entry.id === id && entry.rejoined);
    if (!rejoining) markAllDirty();
    await catchUp();
    if (!rejoining) {
      markAllDirty();
      await capture();
    }
    noteOffline();
    data.rebindEditor?.();
  }

  /**
   * The same workspace again, typically after the connection to the runtime
   * dropped and came back. Document sessions, the editor binding and what
   * this device knows of each record are still right, so nothing is torn
   * down; but changes saved here meanwhile are still in the outbox, and
   * whatever members changed meanwhile was never announced to this page.
   */
  async function resync() {
    await refreshWorkspace();
    if (!activeId) return;
    view.status = await bridge.request('workspace.status').catch(() => view.status);
    updateWaiting();
    emit();
    await flushOutbox();
    // Captured before anything is fetched, as when opening the workspace,
    // so changes made while disconnected merge rather than being overwritten.
    markAllDirty();
    await catchUp();
    await capture();
    view.lastError = null;
    emit();
  }

  async function deactivate({ flush = true } = {}) {
    clearTimeout(captureTimer);
    clearTimeout(pullTimer);
    pullKeys.clear();
    for (const timer of docTimers.values()) clearTimeout(timer);
    docTimers.clear();
    if (flush) {
      await capture().catch(() => {});
      for (const id of sessions.keys()) await flushDocument(id).catch(() => {});
    }
    dirty.clear();
    manifestDocs.clear();
    unbind();
    for (const session of sessions.values()) session.destroy();
    sessions.clear();
    activeId = null;
    view.workspace = null;
    view.presence.clear();
    view.conflicts = [];
    view.activity = [];
    view.requests = [];
    view.status = null;
    view.outbox = 0;
    view.submitIssue = null;
    updateWaiting();
    data.rebindEditor?.();
  }

  async function endMembership(method, options) {
    await capture();
    for (const id of sessions.keys()) await flushDocument(id);
    await flushOutbox();
    try {
      view.info = await bridge.request(method, options);
    } catch (error) {
      if (error.code === 'last-owner') await refreshWorkspace();
      throw error;
    }
    await deactivate({ flush: false });
    await cleanRetirements();
  }

  async function clearWorkspaceMetadata(id) {
    meta = meta || await openMeta();
    await meta.clearWorkspace(id);
    const homes = readHomes();
    for (const [campaignId, home] of Object.entries(homes)) if (home === id) delete homes[campaignId];
    writeHomes(homes);
  }

  async function cleanRetirements() {
    for (const { id, deleteLocalCopies } of view.info?.retired || []) {
      if (id === activeId || cleanedRetirements.has(id)) continue;
      if (deleteLocalCopies) {
        meta = meta || await openMeta();
        const homes = readHomes();
        const campaignIds = new Set(Object.keys(homes).filter((campaignId) => homes[campaignId] === id));
        for (const { cid } of await meta.byWorkspace('records', id)) {
          if (cid && (!homes[cid] || homes[cid] === id)) campaignIds.add(cid);
        }
        await deleteLocalCampaigns(campaignIds);
      }
      await clearWorkspaceMetadata(id);
      cleanedRetirements.add(id);
    }
  }

  async function deleteLocalCampaigns(campaignIds) {
    if (!campaignIds.size) return;
    const removed = new Set();
    // Images look up their campaign through a document. Delete documents last.
    const collections = [...COLLECTION_NAMES.filter((name) => name !== 'documents'), 'documents'];
    await data.deleteCampaignExtras?.(campaignIds);
    for (const collection of collections) {
      const records = await data.list(collection);
      const ids = records.filter((record) => campaignIds.has(campaignOf(collection, record))).map((record) => record.id);
      if (!ids.length) continue;
      if (data.removeMany) await data.removeMany(collection, ids);
      else for (const id of ids) await data.remove(collection, id);
      removed.add(collection);
    }
    await data.afterRemote?.({ collections: removed, documentIds: new Set() });
  }

  async function refreshWorkspace() {
    if (!activeId) return;
    const before = sharedCampaigns();
    const workspace = await bridge.request('workspace.info');
    if (workspace.dissolved) {
      await deactivate({ flush: false });
      return;
    }
    view.workspace = workspace;
    const homes = readHomes();
    for (const campaign of view.workspace.campaigns) if (campaign.included) homes[campaign.id] = activeId;
    writeHomes(homes);
    const after = sharedCampaigns();
    view.conflicts = await bridge.request('workspace.conflicts').catch(() => view.conflicts);
    view.activity = await bridge.request('workspace.activity', { limit: 60 }).catch(() => view.activity);
    view.requests = await bridge.request('workspace.requests').catch(() => view.requests);
    emit();
    const added = [...after].filter((id) => !before.has(id));
    if (before.size && added.length) {
      // A campaign someone else added: fetch it.
      await catchUp();
    }
  }

  /** Brings this device up to the workspace's current state. */
  async function catchUp() {
    if (!activeId) return;
    view.syncing = true;
    emit();
    try {
      const manifest = await bridge.request('workspace.manifest');
      const shared = new Set(manifest.campaigns.filter((campaign) => campaign.included).map((campaign) => campaign.id));
      manifestDocs = new Set(manifest.docs.map(([docId]) => docId));
      const keys = [];
      for (const [collection, id, cid, rev] of manifest.records) {
        if (!shared.has(cid) || !COLLECTIONS[collection]) continue;
        const known = recordMetas.get(recordKey(activeId, collection, id));
        if (!known || known.rev !== rev) keys.push(`rec/${collection}/${id}`);
      }
      const docs = manifest.docs.filter(([docId, cid, rev]) => shared.has(cid) && docMetas.get(docKey(activeId, docId))?.rev !== rev).map(([docId]) => docId);
      await pull(keys, docs);
    } finally {
      view.syncing = false;
      emit();
    }
  }

  /* Remote changes ------------------------------------------------------------ */

  function onRemoteKeys(keys) {
    let refresh = false;
    const me = view.workspace?.me;
    for (const key of keys) {
      if (key.startsWith('rec/') || key.startsWith('docs/')) pullKeys.add(key);
      else if (me && key.startsWith(`heldrec/${me}/`)) pullKeys.add(`rec/${key.slice(`heldrec/${me}/`.length)}`);
      else if (['members/', 'campaigns/', 'conflicts/', 'ws/', 'activity/', 'requests/', 'held/', 'joinreq/'].some((prefix) => key.startsWith(prefix))) refresh = true;
    }
    if (refresh) pullKeys.add('@workspace');
    clearTimeout(pullTimer);
    pullTimer = setTimeout(() => queue(drainPulls), 60);
  }

  async function drainPulls() {
    if (!activeId || !pullKeys.size) return;
    const keys = [...pullKeys];
    pullKeys.clear();
    if (keys.includes('@workspace')) await refreshWorkspace();
    const shared = sharedCampaigns();
    const records = keys.filter((key) => key.startsWith('rec/'));
    const docs = keys.filter((key) => key.startsWith('docs/')).map((key) => key.slice(5));
    for (const docId of docs) manifestDocs.add(docId);
    if (records.length || docs.length) await pull(records, docs, shared);
  }

  async function pull(keys, docIds, shared = sharedCampaigns()) {
    if (!activeId || (!keys.length && !docIds.length)) return;
    // Local changes first, so they are merged rather than overwritten.
    await capture();
    const changed = { collections: new Set(), documentIds: new Set() };
    for (const docId of docIds) {
      if (await pullDocument(docId, shared)) changed.documentIds.add(docId);
    }
    const states = [];
    for (let index = 0; index < keys.length; index += 1000) {
      states.push(...await bridge.request('workspace.records', { keys: keys.slice(index, index + 1000) }));
    }
    // Campaigns first, so their records have somewhere to go.
    states.sort((a, b) => (a.collection === 'campaigns' ? 0 : 1) - (b.collection === 'campaigns' ? 0 : 1));
    for (const state of states) {
      if (!shared.has(state.campaignId) || !COLLECTIONS[state.collection]) continue;
      if (await applyRecord(state)) changed.collections.add(state.collection);
    }
    if (changed.collections.size || changed.documentIds.size) {
      await data.afterRemote(changed);
      view.lastSyncedAt = new Date().toISOString();
      emit();
    }
  }

  async function applyRecord(state) {
    const key = recordKey(activeId, state.collection, state.id);
    const known = recordMetas.get(key);
    if (known && known.rev === state.rev) return false;
    const collection = state.collection;
    const local = await data.get(collection, state.id);
    if (state.deleted) {
      if (local) await data.remove(collection, state.id);
    } else {
      let record = unflattenRecord(collection, state.values, local);
      record.id = state.id;
      const fileField = COLLECTIONS[collection].file;
      if (fileField && record[FILE_REF_FIELD] && (!local?.[fileField] || local?.[FILE_REF_FIELD]?.hash !== record[FILE_REF_FIELD].hash)) {
        if (local?.[FILE_REF_FIELD]?.hash !== record[FILE_REF_FIELD].hash) delete record[fileField];
        fetchFile(collection, state.id, record[FILE_REF_FIELD]);
      }
      if (collection === 'documents') {
        const session = sessions.get(state.id) || await loadSession(state.id, state.campaignId);
        const json = session ? session.json() : local?.document || null;
        record = data.documentDerived(record, json);
        if (session) rememberDocumentHash(state.id, record.document);
      }
      await data.write(collection, record);
      const homes = readHomes();
      if (collection === 'campaigns' && homes[state.id] !== activeId) {
        homes[state.id] = activeId;
        writeHomes(homes);
      }
    }
    const paths = {};
    const orders = {};
    for (const [path, heads] of Object.entries(state.heads)) {
      paths[path] = { h: heads, j: hashValue(state.values[path]) };
      if (parsePath(path).kind === 'keyed' && state.values[path]?.__o !== undefined) orders[path] = state.values[path].__o;
    }
    const next = { key, ws: activeId, coll: collection, id: state.id, cid: state.campaignId, rev: state.rev, recordHeads: state.recordHeads, paths, orders, deleted: state.deleted };
    recordMetas.set(key, next);
    await meta.put('records', next);
    return true;
  }

  function fetchFile(collection, id, ref) {
    const key = `${collection}/${id}/${ref.hash}`;
    if (pendingFiles.has(key)) return;
    pendingFiles.add(key);
    (async () => {
      for (let attempt = 0; attempt < 6 && activeId; attempt += 1) {
        try {
          const result = await bridge.request('workspace.getFile', { ref });
          if (result?.data) {
            const bytes = base64ToBytes(result.data);
            const record = await data.get(collection, id);
            if (!record) return;
            const fileField = COLLECTIONS[collection].file;
            const type = record.type || ref.type || 'application/octet-stream';
            await data.write(collection, { ...record, [fileField]: new Blob([bytes], { type }) });
            await data.afterRemote({ collections: new Set([collection]), documentIds: new Set() });
            return;
          }
        } catch (error) {
          if (error?.code === 'file-damaged') return;
        }
        await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)));
      }
    })().finally(() => pendingFiles.delete(key));
  }

  /* Documents ------------------------------------------------------------------ */

  async function loadSession(docId, campaignId) {
    if (sessions.has(docId)) return sessions.get(docId);
    const known = docMetas.get(docKey(activeId, docId));
    if (!known?.state) return null;
    return addSession(new DocumentSession({ docId, campaignId, schema: schema(), state: known.state }));
  }

  function addSession(session) {
    sessions.set(session.docId, session);
    session.onLocalChange(() => scheduleDocumentFlush(session.docId));
    return session;
  }

  function rememberDocumentHash(docId, json) {
    const key = docKey(activeId, docId);
    const known = docMetas.get(key);
    if (known) known.rawHash = hashString(canonicalJson(json || null));
  }

  async function saveDocumentMeta(session, extra = {}) {
    const key = docKey(activeId, session.docId);
    const next = { ...(docMetas.get(key) || { key, ws: activeId, docId: session.docId }), cid: session.campaignId, state: session.encodeState(), ...extra };
    docMetas.set(key, next);
    await meta.put('docs', next);
    return next;
  }

  /** Fetches a document's shared content. Returns true if the local copy changed. */
  async function pullDocument(docId, shared = sharedCampaigns()) {
    const key = docKey(activeId, docId);
    const known = docMetas.get(key);
    let session = sessions.get(docId) || await loadSession(docId, known?.cid);
    const result = await bridge.request('workspace.document', { id: docId, sv: session ? bytesToBase64(session.stateVector()) : null });
    if (!result || !shared.has(result.cid)) return false;
    const local = await data.get('documents', docId);
    if (known?.genesisOp && result.genesis && result.genesis.op !== known.genesisOp) {
      // Another device shared this document first: theirs is the shared
      // copy. If ours differs, it is kept beside it as a separate document.
      const ours = session?.json();
      session?.destroy();
      sessions.delete(docId);
      const full = await bridge.request('workspace.document', { id: docId, sv: null });
      session = addSession(new DocumentSession({ docId, campaignId: result.cid, schema: schema(), state: base64ToBytes(full.update) }));
      if (ours && local && jsonHash(ours) !== jsonHash(session.json())) await data.keepLocalCopy(local, ours);
      await saveDocumentMeta(session, { genesisOp: null, rev: result.rev });
    } else if (!session) {
      session = addSession(new DocumentSession({ docId, campaignId: result.cid, schema: schema(), state: base64ToBytes(result.update) }));
      if (local?.document && hasContent(local.document) && jsonHash(normalizeDocumentJson(schema(), local.document)) !== jsonHash(session.json())) {
        // This device had its own copy before the shared one arrived.
        await data.keepLocalCopy(local, normalizeDocumentJson(schema(), local.document));
      }
      await saveDocumentMeta(session, { rev: result.rev });
    } else {
      session.applyRemote(base64ToBytes(result.update));
      await saveDocumentMeta(session, { rev: result.rev });
    }
    if (!local) return false;
    if (bound?.docId === docId) {
      // The open editor shows the change itself.
      return false;
    }
    const json = session.json();
    if (jsonHash(normalizeDocumentJson(schema(), local.document)) === jsonHash(json)) return false;
    const updated = data.documentDerived(local, json);
    await data.write('documents', updated);
    rememberDocumentHash(docId, updated.document);
    await saveDocumentMeta(session);
    return true;
  }

  function hasContent(json) {
    const text = JSON.stringify(json || {});
    return /"text":"[^"]*\S/.test(text) || /"type":"(documentImage|table)"/.test(text);
  }

  async function captureDocument(record, ops) {
    const docId = record.id;
    const cid = record.campaign_id;
    const key = docKey(activeId, docId);
    const known = docMetas.get(key);
    const raw = hashString(canonicalJson(record.document || null));
    if (known && known.rawHash === raw && sessions.has(docId)) return;
    let session = sessions.get(docId) || await loadSession(docId, cid);
    if (!session) {
      if (manifestDocs.has(docId)) {
        await pullDocument(docId);
        return;
      }
      const json = record.document || data.documentJson?.(record) || null;
      let genesis;
      try {
        genesis = createGenesis(schema(), docId, cid, json);
      } catch (error) {
        console.warn('A document could not be prepared for sharing.', error);
        return;
      }
      session = addSession(genesis.session);
      const op = { id: randomId(), t: 'doc.update', doc: docId, cid, genesis: true, u: bytesToBase64(genesis.update), sv: {}, sum: {} };
      ops.push(op);
      await saveDocumentMeta(session, { genesisOp: op.id, rawHash: raw });
      manifestDocs.add(docId);
      return;
    }
    if (bound?.docId !== docId && record.document) {
      try {
        session.applyLocalJson(record.document);
      } catch (error) {
        console.warn('A document change could not be shared.', error);
      }
    }
    const entry = docMetas.get(key);
    if (entry) entry.rawHash = raw;
    const op = takeDocumentOp(session);
    if (op) ops.push(op);
    await saveDocumentMeta(session, { rawHash: raw });
  }

  function takeDocumentOp(session, extra = {}) {
    const change = session.takeChange();
    if (!change) return null;
    return { id: randomId(), t: 'doc.update', doc: session.docId, cid: session.campaignId, u: bytesToBase64(change.u), sv: change.sv, sum: change.sum, ...extra };
  }

  function scheduleDocumentFlush(docId) {
    clearTimeout(docTimers.get(docId));
    docTimers.set(docId, setTimeout(() => {
      docTimers.delete(docId);
      queue(() => flushDocument(docId));
    }, DOC_FLUSH_DELAY_MS));
  }

  async function flushDocument(docId, extra = {}) {
    const session = sessions.get(docId);
    if (!session || !activeId || !sharedCampaigns().has(session.campaignId)) return;
    const op = takeDocumentOp(session, extra);
    if (!op) return;
    await saveDocumentMeta(session);
    // Changes the workspace does not allow are held there for a decision, not dropped here.
    await send([op]);
  }

  /* Capturing local changes ---------------------------------------------------- */

  function markAllDirty() {
    for (const name of COLLECTION_NAMES) dirty.set(name, 'all');
  }

  /** Called by the app after it writes data (see lib/sync-hooks.js). */
  function localWrite(collection, ids = null) {
    if (!activeId || !COLLECTIONS[collection]) return;
    const current = dirty.get(collection);
    if (current === 'all' || !ids) dirty.set(collection, 'all');
    else dirty.set(collection, new Set([...(current || []), ...ids]));
    clearTimeout(captureTimer);
    captureTimer = setTimeout(() => queue(capture), CAPTURE_DELAY_MS);
  }

  async function capture() {
    if (!activeId || !dirty.size) return;
    const shared = sharedCampaigns();
    if (!shared.size || !view.workspace) {
      dirty.clear();
      return;
    }
    // Until this device may write (still being let in), changes wait here;
    // nothing is dropped. Changes the author's role does not allow are still
    // sent: the workspace holds them for an authorised member to decide on.
    if (!view.workspace.writable) return;
    const work = [...dirty];
    dirty.clear();
    const ops = [];
    for (const [collection, ids] of work) {
      const records = ids === 'all'
        ? await data.list(collection)
        : (await Promise.all([...ids].map((id) => data.get(collection, id)))).filter(Boolean);
      const present = new Set();
      for (const record of records) {
        if (!record?.id) continue;
        const cid = campaignOf(collection, record);
        if (!cid || !shared.has(cid)) continue;
        present.add(String(record.id));
        await captureRecord(collection, record, cid, ops);
        if (collection === 'documents') await captureDocument(record, ops);
      }
      // Deleted on this device.
      const candidates = ids === 'all'
        ? [...recordMetas.values()].filter((entry) => entry.coll === collection)
        : [...ids].map((id) => recordMetas.get(recordKey(activeId, collection, id))).filter(Boolean);
      for (const entry of candidates) {
        if (entry.deleted || present.has(String(entry.id)) || !shared.has(entry.cid)) continue;
        if (ids !== 'all' && await data.get(collection, entry.id)) continue;
        ops.push({ id: randomId(), t: 'rec.del', coll: collection, rid: entry.id, cid: entry.cid, rbase: entry.recordHeads });
        const next = { ...entry, deleted: true, recordHeads: [ops.at(-1).id] };
        recordMetas.set(entry.key, next);
        await meta.put('records', next);
      }
    }
    if (ops.length) await send(ops);
  }

  async function captureRecord(collection, record, cid, ops) {
    const key = recordKey(activeId, collection, record.id);
    const known = recordMetas.get(key);
    const definition = COLLECTIONS[collection];
    let current = record;
    if (definition.file && !current[FILE_REF_FIELD]) {
      const bytes = await toBytes(current[definition.file]);
      if (bytes) {
        try {
          const fileId = `${collection}-${record.id}`;
          const ref = await bridge.request('workspace.putFile', { id: fileId, data: bytesToBase64(bytes) });
          const reference = { id: fileId, ...ref, type: current.type || current[definition.file]?.type || '' };
          ops.push({ id: randomId(), t: 'file.add', file: fileId, cid, ...ref });
          current = { ...current, [FILE_REF_FIELD]: reference };
          await data.write(collection, current, { quiet: true });
        } catch (error) {
          console.warn('A file could not be shared yet.', error);
        }
      }
    }
    const { paths, orders } = flattenRecord(collection, current, { previousOrders: known?.orders || {}, fileRef: current[FILE_REF_FIELD] });
    const set = {};
    const all = new Set([...Object.keys(paths), ...Object.keys(known?.paths || {})]);
    for (const path of all) {
      const value = paths[path];
      const hash = hashValue(value);
      const previous = known?.paths?.[path];
      if (!previous) {
        if (value !== undefined) set[path] = { v: value, base: [] };
      } else if (previous.j !== hash) {
        set[path] = { v: value, base: previous.h };
      }
    }
    if (!Object.keys(set).length && known && !known.deleted) return;
    const op = { id: randomId(), t: 'rec.put', coll: collection, rid: String(record.id), cid, rbase: known?.recordHeads || [], set };
    ops.push(op);
    const nextPaths = { ...(known?.paths || {}) };
    for (const [path, entry] of Object.entries(set)) nextPaths[path] = { h: [op.id], j: hashValue(entry.v) };
    const next = { key, ws: activeId, coll: collection, id: String(record.id), cid, rev: known?.rev || null, recordHeads: [op.id], paths: nextPaths, orders, deleted: false };
    recordMetas.set(key, next);
    await meta.put('records', next);
  }

  /* Sending ---------------------------------------------------------------------- */

  async function send(ops) {
    if (!ops.length || !activeId) return;
    const ws = activeId;
    const entries = ops.map((op) => ({ ws, op }));
    await meta.putMany('outbox', entries);
    await flushOutbox();
  }

  async function flushOutbox() {
    if (!activeId || !meta) return;
    const waiting = (await meta.byWorkspace('outbox', activeId)).sort((a, b) => a.seq - b.seq);
    view.outbox = waiting.length;
    updateWaiting();
    for (let index = 0; index < waiting.length; index += SUBMIT_BATCH) {
      const batch = waiting.slice(index, index + SUBMIT_BATCH);
      let results;
      try {
        results = await bridge.request('workspace.submit', { ops: batch.map((entry) => entry.op) });
        view.submitIssue = null;
      } catch (error) {
        if (error.code !== 'invalid') {
          // Kept in the outbox and sent again later: on reconnecting, on the
          // next change, or from Retry. Nothing is cleared to quiet a warning.
          if (!['runtime-unavailable', 'runtime-lost', 'no-workspace'].includes(error.code)) {
            view.submitIssue = { code: error.code || 'failed', message: error.message || 'Changes could not be handed to the collaboration service.', at: new Date().toISOString(), count: waiting.length - index };
          }
          break;
        }
        // Refused as malformed by the runtime itself (never by permissions):
        // sending it again cannot succeed.
        console.warn('Changes could not be shared.', error);
      }
      await meta.deleteMany('outbox', batch.map((entry) => entry.seq));
      view.outbox = Math.max(0, (view.outbox || 0) - batch.length);
      if (results) await handleResults(results, batch.map((entry) => entry.op));
    }
    updateWaiting();
    emit();
  }

  /**
   * How the workspace took the changes. Held ones (not allowed for this
   * member) stay as they are on this device and wait for a decision; the
   * interface explains. Refused ones (never allowed, such as approving in
   * someone else's name) put the shared version back.
   */
  async function handleResults(results, ops) {
    const held = results.filter((result) => result.status === 'held');
    if (held.length) {
      const needs = [...new Set(held.flatMap((result) => result.needs || []))];
      onHeld?.({ count: held.length, needs, offline: isOffline() });
    }
    const refused = results.filter((result) => result.status === 'ignored' && result.reason && result.reason !== 'duplicate');
    if (!refused.length) return;
    const byId = new Map(ops.map((op) => [op.id, op]));
    const keys = new Set();
    let reason = '';
    for (const result of refused) {
      const op = byId.get(result.id);
      if (!op) continue;
      if (op.t === 'rec.put' || op.t === 'rec.del') {
        keys.add(`rec/${op.coll}/${op.rid}`);
        const key = recordKey(activeId, op.coll, op.rid);
        const known = recordMetas.get(key);
        if (known) recordMetas.set(key, { ...known, rev: null });
      }
      reason = result.reason;
    }
    if (/someone else/.test(reason)) {
      notify?.warning?.({ title: 'Change not shared', description: 'Approvals and signatures can only be given by the attorney themselves, so the shared version was put back.' });
    } else if (/not allowed|decide/.test(reason)) {
      notify?.warning?.({ title: 'Change not shared', description: 'Your permissions in this workspace do not allow that decision, so the shared version was put back.' });
    }
    if (keys.size) setTimeout(() => queue(() => pull([...keys], [])), 0);
  }

  /* Editor binding and presence --------------------------------------------------- */

  /**
   * For the document editor: the shared Yjs document and presence for a
   * document in a shared campaign, or null to edit it as before.
   */
  function bindingFor(record) {
    if (!activeId || !record?.id || !sharedCampaigns().has(record.campaign_id)) return null;
    const session = sessions.get(record.id);
    if (!session) {
      queue(async () => {
        const loaded = await loadSession(record.id, record.campaign_id);
        if (!loaded) await pullDocument(record.id).catch(() => {});
        if (sessions.has(record.id)) data.rebindEditor?.(record.id);
      });
      return null;
    }
    // Anything changed here outside the editor goes in first.
    if (record.document && bound?.docId !== record.id) {
      try {
        session.applyLocalJson(record.document);
        scheduleDocumentFlush(record.id);
      } catch (error) {
        console.warn(error);
      }
    }
    if (bound?.docId !== record.id) {
      unbind();
      const awareness = new Awareness(session.ydoc);
      const me = (view.workspace.members || []).find((member) => member.id === view.workspace.me);
      const user = { name: me?.name || view.info?.displayName || 'Me', color: memberColour(view.workspace.me), id: view.workspace.me };
      awareness.setLocalStateField('user', user);
      const onUpdate = ({ added, updated, removed }, origin) => {
        if (origin === 'remote') return;
        const changed = [...added, ...updated, ...removed];
        bridge.request('presence.broadcast', { payload: { kind: 'awareness', doc: record.id, u: bytesToBase64(encodeAwarenessUpdate(awareness, changed)) } }).catch(() => {});
      };
      awareness.on('update', onUpdate);
      bound = { docId: record.id, session, awareness, user, off: () => awareness.off('update', onUpdate) };
      session.bound = true;
      announce({ doc: record.id, campaign: record.campaign_id });
    }
    return { ydoc: session.ydoc, awareness: bound.awareness, user: bound.user, docId: record.id };
  }

  function unbind() {
    if (!bound) return;
    bound.off();
    removeAwarenessStates(bound.awareness, [bound.session.ydoc.clientID], 'local');
    bound.session.bound = false;
    bound.awareness.destroy();
    bound = null;
  }

  function editorClosed(docId) {
    if (bound && (!docId || bound.docId === docId)) {
      const id = bound.docId;
      unbind();
      queue(() => flushDocument(id));
    }
  }

  function announce(where) {
    if (!activeId) return;
    bridge.request('presence.broadcast', { payload: { kind: 'here', ...where } }).catch(() => {});
  }

  function onPresence({ from, payload } = {}) {
    if (!payload || !from) return;
    if (payload.kind === 'awareness' && bound && payload.doc === bound.docId) {
      try {
        applyAwarenessUpdate(bound.awareness, base64ToBytes(payload.u), 'remote');
      } catch {
        // A malformed presence message is ignored.
      }
    }
    if (payload.kind === 'here' || payload.kind === 'awareness') {
      const previous = view.presence.get(from) || {};
      view.presence.set(from, { ...previous, ...(payload.kind === 'here' ? { campaign: payload.campaign || null, doc: payload.doc || null } : { doc: payload.doc }), at: Date.now() });
      emit();
    }
  }

  /** Counts behind the icon and the panel: this member's held changes, conflicts and requests to answer. */
  function attentionCounts() {
    const me = view.workspace?.me;
    const mine = view.conflicts.find((conflict) => conflict.kind === 'permission' && conflict.member === me);
    const profile = myProfile();
    const members = view.workspace?.members || [];
    return {
      blocked: mine?.count || 0,
      blockedNeeds: mine?.needs || [],
      dataConflicts: view.conflicts.filter((conflict) => conflict.kind !== 'permission').length,
      myConflicts: view.conflicts.filter((conflict) => conflict.kind !== 'permission' && involvesMe(conflict)).length,
      authorisations: view.conflicts.filter((conflict) => conflict.kind === 'permission' && conflict.member !== me && resolution(conflict).once).length,
      requestsToAnswer: (view.requests || []).filter((request) => request.status === 'open' && request.by !== me
        && canManageMember(profile, members.find((member) => member.id === request.by) || null)).length,
      // People waiting to be let in (admission on approval): for those who admit.
      joinRequests: can(profile, CAPABILITIES.MANAGE_MEMBERS) ? (view.workspace?.joinRequests || []).length : 0,
      offlineChosen: Boolean(view.status?.offline || view.workspace?.offline),
    };
  }

  /* Workspace actions (for the interface) --------------------------------------- */

  async function act(task) {
    view.lastError = null;
    try {
      return await task();
    } finally {
      emit();
    }
  }

  /** Whether a conflict came from this member's own changes. */
  function involvesMe(conflict) {
    const me = view.workspace?.me;
    if (!me) return false;
    if (conflict.kind === 'permission') return conflict.member === me;
    return (conflict.candidates || []).some((candidate) => candidate.by === me);
  }

  /** What deciding a data conflict needs: editing, and for approvals and filings, the authority to record them. */
  function conflictNeeds(conflict) {
    const needs = [CAPABILITIES.EDIT];
    const kind = conflict.kind === 'field' ? legalKind(conflict.coll, conflict.path) : null;
    if (kind === 'approval' || kind === 'signature') needs.push(CAPABILITIES.RECORD_APPROVAL);
    if (kind === 'filing' || kind === 'status') needs.push(CAPABILITIES.RECORD_FILING);
    if (conflict.kind === 'delete' && conflict.coll === 'campaigns') needs.push(CAPABILITIES.MANAGE_CAMPAIGNS);
    return needs;
  }

  /**
   * What this member may do about a conflict, the same way the workspace
   * checks it. Data conflicts: { allowed, merged (keep a document as it
   * is), reason }. Permission conflicts: { own, grant, once, deny, reason }.
   */
  function resolution(conflict) {
    const profile = myProfile();
    const workspace = view.workspace;
    if (!profile.role) return { allowed: false, reason: 'You are not a member of this workspace any more.' };
    if (conflict.kind === 'permission') {
      const own = conflict.member === workspace?.me;
      const author = workspace?.members?.find((member) => member.id === conflict.member);
      const needs = conflict.needs || [];
      const decides = mayDecide(profile, needs);
      const grant = !own && Boolean(author) && !author.revoked && can(profile, CAPABILITIES.MANAGE_MEMBERS) && canManageMember(profile, author);
      const once = !own && Boolean(author) && !author?.revoked && decides;
      let reason = '';
      if (own) reason = 'These are your changes. An owner, an administrator or a member whose conflict permissions cover them decides; you can withdraw them.';
      else if (!once && !grant) reason = profile.conflicts === 'none'
        ? 'Your conflict permissions are set to None, so you cannot decide on these changes.'
        : 'Your permissions do not cover these changes. An owner or administrator, or a member with Full conflict permissions, can decide.';
      return { own, grant, once, deny: own || decides, reason };
    }
    if (profile.conflicts === 'none') {
      return { allowed: false, merged: false, reason: 'Your conflict permissions are set to None, so you cannot decide conflicts. An owner or administrator can change that.' };
    }
    if (conflict.kind === 'doc') {
      const edits = can(profile, CAPABILITIES.EDIT);
      return { allowed: edits, merged: true, reason: edits ? '' : 'Choosing a version of a passage edits the document, which your role does not allow. You can keep it as it stands.' };
    }
    const needs = conflictNeeds(conflict);
    if (profile.conflicts === 'full' || needs.every((need) => can(profile, decisionCapability(need)))) return { allowed: true, merged: false, reason: '' };
    return { allowed: false, merged: false, reason: 'This conflict is about a change your permissions do not allow. An owner or administrator, or a member with Full conflict permissions, can decide it.' };
  }

  /**
   * Whether this member may change a record from `before` to `after`, as the
   * workspace will judge it. Unshared campaigns are never restricted.
   * Returns { allowed, shared, missing, needs, actions, impersonation, offline }.
   */
  function check({ campaignId, collection, before = null, after = null }) {
    if (!activeId || !view.workspace || !campaignId || !sharedCampaigns().has(campaignId)) {
      return { allowed: true, shared: false, missing: [], needs: [], actions: [], impersonation: false, offline: false };
    }
    const result = changeNeeds(collection, before, after, view.workspace.me);
    const profile = myProfile();
    const missing = result.needs.filter((need) => !can(profile, need));
    return { ...result, allowed: !missing.length && !result.impersonation, shared: true, missing, profile, offline: isOffline() || view.runtime !== 'ready' };
  }

  /**
   * Sends a decision or request and says whether the workspace accepted it.
   * Offline it waits in the outbox like any other change.
   */
  async function submitDecision(op, refusals = {}) {
    let result;
    try {
      [result] = await bridge.request('workspace.submit', { ops: [op] });
    } catch (error) {
      if (error.code === 'invalid') throw error;
      await send([op]);
      return { status: 'queued' };
    }
    if (result?.status === 'ignored' && result.reason !== 'duplicate') {
      throw Object.assign(new Error(refusals[result.reason] || DECISION_REFUSALS[result.reason] || 'The workspace did not accept that.'), { code: 'refused', reason: result.reason });
    }
    await refreshWorkspace();
    return result;
  }

  const api = {
    get state() { return view; },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    indicator() {
      return describeIndicator({
        runtime: view.runtime,
        workspace: view.workspace,
        status: view.status,
        conflicts: view.conflicts.length,
        waiting: view.waiting,
        waitingSince: view.waitingSince,
        online: view.online,
        joining: view.joining,
        ...attentionCounts(),
        submitIssue: view.submitIssue,
      });
    },
    /** The parts of synchronisation, for the panel (see status.js). */
    sync() {
      return syncSummary({
        runtime: view.runtime,
        workspace: view.workspace,
        status: view.status,
        outbox: view.outbox || 0,
        waiting: view.waiting,
        online: view.online,
        lastSyncedAt: view.lastSyncedAt,
        submitIssue: view.submitIssue,
        ...attentionCounts(),
      });
    },
    /** The red banner under the app bar, or null: conflicts from this member's own changes. */
    attention() {
      if (!view.workspace) return null;
      const periods = readOfflinePeriods()[view.workspace.id] || [];
      return describeAttention({
        conflicts: view.conflicts.filter(involvesMe),
        me: view.workspace.me,
        canResolve: (conflict) => conflict.kind !== 'permission' && resolution(conflict).allowed,
        offlinePeriods: periods,
      });
    },
    profile: myProfile,
    isOffline,
    involvesMe,
    resolution,
    check,
    /** The active workspace's name if this campaign is shared in it. */    sharedIn(campaignId) {
      return view.workspace && sharedCampaigns().has(campaignId) ? view.workspace.name : null;
    },
    /** The id of another saved workspace this campaign is shared in, if any. */
    homeOf(campaignId) {
      return readHomes()[campaignId] || null;
    },
    can(capability) {
      return can(myProfile(), capability);
    },
    localWrite,
    bindingFor,
    editorClosed,
    announce,
    setDisplayName: (name) => act(async () => {
      view.info = await bridge.request('identity.setDisplayName', { name });
      if (activeId) await refreshWorkspace();
    }),
    /** Security choices: extraPasswords, requireOrganisation, admission ('approval' | 'open'), hidden. */
    create: ({ name, password, extraPasswords = [], requireOrganisation = false, admission = 'approval', hidden = false, campaignIds = [], defaultRole }) => act(async () => {
      const result = await bridge.request('workspace.create', { name, password, extraPasswords, requireOrganisation, admission, hidden, defaultRole });
      await queue(() => syncActive(result.id));
      if (campaignIds.length) await api.includeCampaigns(campaignIds);
      return result;
    }),
    /** Resolves to { id, info } once in, or { pending, fingerprint } when the workspace admits on approval. */
    join: ({ name, password, passwords }) => act(async () => {
      view.joining = { stage: 'preparing' };
      emit();
      try {
        const result = await bridge.request('workspace.join', { name, password, passwords });
        if (result?.pending) {
          view.info = await bridge.request('runtime.info');
          return result;
        }
        await queue(() => syncActive(result.id));
        return result;
      } finally {
        view.joining = null;
      }
    }),
    /** Withdraws a request to join that is waiting for approval. */
    cancelPending: (id) => act(async () => {
      view.info = await bridge.request('workspace.cancelPending', { id });
    }),
    /** Admits someone waiting to join, with a role; or declines them. */
    admit: (member, { role, attorney = false } = {}) => act(async () => {
      await bridge.request('workspace.admit', { member, role, attorney });
      await refreshWorkspace();
    }),
    decline: (member) => act(async () => {
      await bridge.request('workspace.decline', { member });
      await refreshWorkspace();
    }),
    /**
     * Organisations on this device (`state.organisations`: names and
     * fingerprints, never keys); a key only when someone asks to show it.
     */
    organisations: {
      refresh: async () => {
        view.organisations = await bridge.request('organisation.list');
        emit();
        return view.organisations;
      },
      add: ({ name, key }) => act(async () => {
        const result = await bridge.request('organisation.add', { name, key });
        view.organisations = result.organisations;
        view.info = await bridge.request('runtime.info');
        return result;
      }),
      reveal: (id) => bridge.request('organisation.reveal', { id }),
      remove: (id) => act(async () => {
        view.organisations = await bridge.request('organisation.remove', { id });
        view.info = await bridge.request('runtime.info');
      }),
      select: (id) => act(async () => {
        view.organisations = await bridge.request('organisation.select', { id });
        view.info = await bridge.request('runtime.info');
      }),
    },
    open: (id) => act(async () => {
      const result = await bridge.request('workspace.open', { id, connect: true });
      await queue(() => syncActive(result.id));
    }),
    disconnect: () => act(() => queue(async () => {
      noteOffline(true);
      await deactivate();
      view.info = await bridge.request('workspace.close');
    })),
    forget: (id) => act(() => queue(async () => {
      if (id === activeId) await deactivate();
      view.info = await bridge.request('workspace.forget', { id });
      await clearWorkspaceMetadata(id);
    })),
    leave: (options) => act(() => queue(() => endMembership('workspace.leave', options))),
    dissolve: () => act(() => queue(() => endMembership('workspace.dissolve'))),
    configure: (settings) => act(async () => {
      await bridge.request('workspace.configure', settings);
      await refreshWorkspace();
    }),
    setRole: (member, newRole) => act(async () => {
      await bridge.request('workspace.setMemberSettings', { member, role: newRole });
      await refreshWorkspace();
    }),
    /** Role, attorney status and conflict permissions; each changes only itself. */
    setMemberSettings: (member, settings) => act(async () => {
      await bridge.request('workspace.setMemberSettings', { member, ...settings });
      await refreshWorkspace();
    }),
    /** Stops exchanging changes but stays in the workspace, recording changes as before. */
    goOffline: () => act(async () => {
      view.status = await bridge.request('workspace.goOffline');
      if (view.workspace) view.workspace = { ...view.workspace, offline: true };
      noteOffline();
    }),
    goOnline: () => act(async () => {
      view.status = await bridge.request('workspace.goOnline');
      if (view.workspace) view.workspace = { ...view.workspace, offline: false };
      noteOffline();
      queue(async () => {
        await flushOutbox();
        await catchUp();
      });
    }),
    /**
     * Decides a member's held changes (a permission conflict): 'grant' with
     * new settings, 'once', or 'deny' (the author withdrawing them too). Only
     * the changes listed in the conflict as reviewed are decided.
     */
    decide: (conflict, decision, grant = null) => act(() => queue(() => submitDecision({
      id: randomId(), t: 'perm.decide', conflict: conflict.id, decision, ops: conflict.ops || [], ...(grant ? { grant } : {}),
    }))),
    /** Asks those who manage members for a permission. */
    requestPermission: ({ need, needs = [], action = '', campaignId = null, collection = null, id = null, note = '' }) => act(() => queue(() => submitDecision({
      id: randomId(), t: 'perm.request', need, needs, action, cid: campaignId, coll: collection, rid: id ? String(id) : null, note,
    }))),
    /** 'grant' (optionally with adjusted settings), 'deny' or, for one's own request, 'withdraw'. */
    answerRequest: (request, decision, { grant = null, note = '' } = {}) => act(() => queue(() => submitDecision({
      id: randomId(), t: 'perm.answer', request: request.id, decision, ...(grant ? { grant } : {}), note,
    }))),
    /** Open requests this member can answer. */
    requestsForMe() {
      const profile = myProfile();
      const members = view.workspace?.members || [];
      return (view.requests || []).filter((request) => request.status === 'open' && request.by !== view.workspace?.me
        && canManageMember(profile, members.find((member) => member.id === request.by) || null));
    },
    /** This member's own latest request, if any. */
    myRequest() {
      return (view.requests || []).find((request) => request.by === view.workspace?.me && request.status !== 'replaced') || null;
    },
    removeMember: (member) => act(async () => {
      await bridge.request('workspace.removeMember', { member });
      await refreshWorkspace();
    }),
    includeCampaigns: (campaignIds) => act(() => queue(async () => {
      const campaigns = await Promise.all(campaignIds.map((id) => data.get('campaigns', id)));
      const ops = campaigns.filter(Boolean).map((campaign) => ({ id: randomId(), t: 'campaign.include', campaign: campaign.id, title: campaign.title || '' }));
      if (!ops.length) return;
      await send(ops);
      await refreshWorkspace();
      await catchUp();
      markAllDirty();
      await capture();
    })),
    excludeCampaign: (campaignId) => act(() => queue(async () => {
      await capture();
      await send([{ id: randomId(), t: 'campaign.exclude', campaign: campaignId }]);
      const homes = readHomes();
      delete homes[campaignId];
      writeHomes(homes);
      await refreshWorkspace();
      data.rebindEditor?.();
    })),
    /** Resolves a conflict with the chosen candidate (or 'delete' / 'keep' / 'merged'). */
    resolve: (conflict, choice) => act(() => queue(async () => {
      if (conflict.kind === 'doc') {
        if (choice === 'merged') {
          await send([{ id: randomId(), t: 'conflict.dismiss', conflict: conflict.id }]);
        } else {
          const session = sessions.get(conflict.rid) || await loadSession(conflict.rid, conflict.cid);
          if (!session) throw new Error('This document is not on this device yet.');
          await flushDocument(conflict.rid);
          session.applyLocalJson(applyBlockVersion(session.json(), conflict.block, choice));
          await flushDocument(conflict.rid, { resolves: conflict.id });
          if (bound?.docId !== conflict.rid) {
            const local = await data.get('documents', conflict.rid);
            if (local) await data.write('documents', data.documentDerived(local, session.json()));
          }
        }
      } else {
        const key = `rec/${conflict.coll}/${conflict.rid}`;
        await capture();
        const [state] = await bridge.request('workspace.records', { keys: [key] });
        if (!state) throw new Error('This record is no longer in the workspace.');
        if (conflict.kind === 'delete') {
          if (choice === 'delete') {
            await send([{ id: randomId(), t: 'rec.del', coll: conflict.coll, rid: conflict.rid, cid: conflict.cid, rbase: state.recordHeads, resolves: conflict.id }]);
          } else {
            await send([{ id: randomId(), t: 'rec.put', coll: conflict.coll, rid: conflict.rid, cid: conflict.cid, rbase: state.recordHeads, resolves: conflict.id, set: {} }]);
          }
        } else {
          const base = conflict.candidates.flatMap((candidate) => candidate.ops);
          await send([{
            id: randomId(), t: 'rec.put', coll: conflict.coll, rid: conflict.rid, cid: conflict.cid, rbase: state.recordHeads, resolves: conflict.id,
            set: { [conflict.path]: { v: choice.removed ? undefined : choice.value, base } },
          }]);
        }
        const known = recordMetas.get(recordKey(activeId, conflict.coll, conflict.rid));
        if (known) recordMetas.set(known.key, { ...known, rev: null });
        await pull([key], []);
      }
      view.conflicts = await bridge.request('workspace.conflicts').catch(() => view.conflicts);
    })),
    /** Plain-language description of a conflict's record, for the decision dialog. */
    describeConflict(conflict) {
      if (conflict.kind === 'permission') return { kind: 'permission', field: null };
      const definition = COLLECTIONS[conflict.coll];
      return {
        kind: definition?.label || 'record',
        field: conflict.kind === 'field' ? describePath(conflict.coll, conflict.path, {}) : null,
      };
    },
    recordLabel,
    retry: () => {
      bridge.reconnect?.();
      view.submitIssue = null;
      if (activeId) queue(async () => { await flushOutbox(); await catchUp(); });
    },
  };
  return api;
}
