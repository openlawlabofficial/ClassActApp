/**
 * One collaborative workspace on this device.
 *
 *  Corestore   this workspace's own storage directory, so workspaces never
 *              share cores (and cannot replicate each other's data).
 *  Autobase    every member device appends signed, encrypted operations to
 *              its own log; Autobase orders them causally and runs the
 *              reducer (lib/collab/reducer.js) over them.
 *  Hyperbee    the reducer's view: workspace settings, members, shared
 *              campaigns, records, conflicts, documents, activity.
 *  Hyperdrive  each member's files (evidence, pictures, filed copies).
 *  Hyperswarm  finds other members by a topic derived from the workspace
 *              key, and newcomers by a topic derived from its name.
 *
 * Replication starts on a connection only after the other side proves it
 * holds the identity of a current member. Everything is encrypted with the
 * workspace's storage key at rest and in transit, and operations
 * additionally with the current epoch key, which changes when someone
 * leaves or is removed.
 */
import EventEmitter from 'node:events';
import Corestore from 'corestore';
import Autobase from 'autobase';
import Hyperbee from 'hyperbee';
import Hyperswarm from 'hyperswarm';
import Hyperdrive from 'hyperdrive';
import { applyOperation, readRecordState, recordRevision, readDocumentState, withHeldChanges, voluntarilyLeft, KEYS } from '../lib/collab/reducer.js';
import { can, CAPABILITIES, memberProfile } from '../lib/collab/permissions.js';
import { randomId } from '../lib/collab/canonical.js';
import { diffUpdate } from '../lib/collab/doc-merge.js';
import * as crypto from './crypto.js';
import { openChannel, onRemoteChannel, sessionOf, MEMBER_PROTOCOL, JOIN_PROTOCOL } from './protocol.js';

const GENESIS_EPOCH = 'genesis';
const JOIN_LOCK_FAILURES = 5;
const JOIN_LOCK_MS = 10 * 60 * 1000;
const JOIN_GLOBAL_LIMIT = 30;
const JOIN_GLOBAL_WINDOW_MS = 10 * 60 * 1000;

export class WorkspaceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function defaultSwarmFactory(keyPair) {
  return new Hyperswarm({ keyPair });
}

/** Adapts a Hyperbee (inside or outside apply) to the reducer's store interface. */
function beeStore(bee) {
  return {
    async get(key) {
      const node = await bee.get(key);
      return node ? node.value : null;
    },
    put: (key, value) => bee.put(key, value),
    del: (key) => bee.del(key),
    async list(prefix, { lt = null } = {}) {
      const entries = [];
      for await (const entry of bee.createReadStream({ gte: prefix, lt: lt || `${prefix}\xff` })) entries.push({ key: entry.key, value: entry.value });
      return entries;
    },
  };
}

export class Workspace extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} options.directory   storage directory of this workspace
   * @param {object} options.identity    this person's identity (native/crypto.js)
   * @param {object} options.record      saved workspace: { id, encryptionKey, epochs: { id: hex } }
   * @param {(keyPair) => Hyperswarm} [options.swarmFactory]
   */
  constructor({ directory, identity, record, swarmFactory = defaultSwarmFactory, log = () => {} }) {
    super();
    this.directory = directory;
    this.identity = identity;
    this.me = crypto.toHex(identity.publicKey);
    this.record = record;
    this.swarmFactory = swarmFactory;
    this.log = log;
    this.epochKeys = new Map(Object.entries(record.epochs || {}).map(([id, key]) => [id, crypto.fromHex(key)]));
    this.encryptionKey = crypto.fromHex(record.encryptionKey);
    this.touched = new Set();
    this.peers = new Map();
    this.joinAttempts = new Map();
    this.joinFailures = [];
    this.drives = new Map();
    this.closing = false;
    this.error = null;
    this.rendezvous = null;
    this.status = { state: 'opening' };
    this.applyIssues = 0;
    this.results = new Map();
    // A runtime pause keeps recording changes without exchanging them.
    this.offline = Boolean(record.offline);
    this.relayDeparture = record.retirement === 'left';
  }

  get key() {
    return this.base?.key || null;
  }

  async open({ create = null } = {}) {
    this.store = new Corestore(this.directory);
    await this.store.ready();
    this.base = new Autobase(this.store, create ? null : crypto.fromHex(this.record.id), {
      valueEncoding: 'json',
      encryptionKey: this.encryptionKey,
      ackInterval: 1000,
      open: (store) => new Hyperbee(store.get('view'), { keyEncoding: 'utf-8', valueEncoding: 'json', extension: false }),
      apply: (nodes, view, host) => this.#apply(nodes, view, host),
    });
    this.base.on('update', () => this.#onUpdate());
    this.base.on('error', (error) => this.#fail(error));
    this.base.on('warning', (error) => this.log('autobase warning', error?.message));
    await this.base.ready();
    this.record.id = crypto.toHex(this.base.key);
    this.view = beeStore(this.base.view);

    this.myDrive = new Hyperdrive(this.store.namespace('classact-files'), { encryptionKey: this.#driveKey() });
    await this.myDrive.ready();

    if (create) await this.#genesis(create);

    const keyPair = await this.store.createKeyPair('classact-swarm');
    this.swarm = this.swarmFactory(keyPair);
    this.swarm.on('connection', (connection, info) => this.#onConnection(connection, info));
    this.memberTopic = crypto.memberTopic(this.base.key);
    this.memberDiscovery = this.swarm.join(this.memberTopic, { server: true, client: true });
    await this.#refreshRendezvous();
    if (this.offline) await this.swarm.suspend().catch((error) => this.log('could not go offline', error));
    this.status.state = 'online';
    this.#emitStatus();
    this.#flushTimer = setInterval(() => {
      this.#nudge();
      this.#emitStatus();
    }, 2000);
    this.#flushTimer.unref?.();
    return this;
  }

  #flushTimer = null;

  async close() {
    this.closing = true;
    clearInterval(this.#flushTimer);
    for (const peer of this.peers.values()) peer.connection.destroy();
    try { await this.swarm?.destroy(); } catch { /* closing anyway */ }
    for (const drive of this.drives.values()) await drive.close().catch(() => {});
    await this.myDrive?.close().catch(() => {});
    await this.base?.close().catch(() => {});
    await this.store?.close().catch(() => {});
  }

  #driveKey() {
    return crypto.hash(['classact/drive-encryption/v1', this.encryptionKey]);
  }

  #genesisKey() {
    return crypto.hash(['classact/genesis-epoch/v1', this.encryptionKey]);
  }

  #fail(error) {
    this.error = error?.message || String(error);
    this.log('workspace error', error);
    this.#emitStatus();
  }

  /* Applying operations ------------------------------------------------------ */

  async #epochKey(epochId, store) {
    if (epochId === GENESIS_EPOCH) return this.#genesisKey();
    if (this.epochKeys.has(epochId)) return this.epochKeys.get(epochId);
    const sealed = await store.get(KEYS.epochKey(epochId, this.me));
    if (!sealed) return null;
    const key = crypto.openSealed(crypto.fromB64(sealed), this.identity.boxPublicKey, this.identity.boxSecretKey);
    if (key) {
      this.epochKeys.set(epochId, key);
      this.emit('epoch', epochId, crypto.toHex(key));
    }
    return key;
  }

  async #apply(nodes, view, host) {
    const store = beeStore(view);
    for (const node of nodes) {
      const envelope = node.value;
      const writer = crypto.toHex(node.from.key);
      try {
        const key = await this.#epochKey(envelope?.e, store);
        const op = key ? crypto.openOperation(envelope, key) : null;
        if (!op) {
          this.log('operation unreadable on this device', envelope?.e);
          continue;
        }
        if (!crypto.verifyOperation(op)) {
          this.log('operation with a bad signature ignored', op.id);
          continue;
        }
        // Keys sealed for me in a membership or key change are learned here.
        const result = await applyOperation(store, op, {
          writer,
          isBootstrap: Buffer.compare(node.from.key, this.base.key) === 0,
          host: {
            addWriter: (hexKey, { indexer }) => host.addWriter(crypto.fromHex(hexKey), { indexer }),
            removeWriter: (hexKey) => host.removeWriter(crypto.fromHex(hexKey)),
          },
        });
        for (const touched of result.touched) this.touched.add(touched);
        this.results.set(op.id, { status: result.status, reason: result.reason, needs: result.needs });
        if (this.results.size > 5000) this.results.delete(this.results.keys().next().value);
        if (result.status !== 'applied' && result.reason !== 'duplicate') this.log('operation not applied', op.t, result.reason);
      } catch (error) {
        this.applyIssues += 1;
        this.log('could not apply an operation', error);
      }
    }
  }

  async #onUpdate() {
    if (this.closing) return;
    const keys = [...this.touched];
    this.touched.clear();
    try {
      await this.#afterChange(keys);
      if (!this.closing && keys.includes(KEYS.workspace) && (await this.view.get(KEYS.workspace))?.dissolvedAt) {
        this.emit('dissolved');
      }
    } catch (error) {
      this.log('update handling failed', error);
    }
    if (keys.length) this.emit('changed', keys);
    this.#emitStatus();
  }

  async #afterChange(keys) {
    if (keys.some((key) => key.startsWith('members/') || key === KEYS.credentials || key === KEYS.workspace)) {
      await this.#enforceMembership();
      await this.#refreshRendezvous();
      await this.#rekeyIfNeeded();
    }
    if (keys.some((key) => key.startsWith('conflicts/'))) this.conflictCount = (await this.view.list('conflicts/')).length;
  }

  /* Writing operations -------------------------------------------------------- */

  async #currentEpoch() {
    const config = await this.view.get(KEYS.workspace);
    if (config?.epoch && await this.#epochKey(config.epoch, this.view)) return config.epoch;
    // Left out of the newest key (rare): write with the newest key held.
    const held = [...this.epochKeys.keys()].filter((id) => id !== GENESIS_EPOCH);
    return held.at(-1) || GENESIS_EPOCH;
  }

  /**
   * Signs, encrypts and appends operations, and resolves once they are in
   * this device's view. Each op needs `id` and `t`; `by` and `ts` are set here.
   */
  async submit(ops, { epoch = null } = {}) {
    if (!this.base.writable) throw new WorkspaceError('not-writable', 'This device is not yet able to write to the workspace.');
    const epochId = epoch || await this.#currentEpoch();
    const key = await this.#epochKey(epochId, this.view);
    if (!key) throw new WorkspaceError('no-key', 'This device does not hold the workspace key.');
    const now = new Date().toISOString();
    const withIds = ops.map((op) => ({ ...op, id: op.id || randomId(), ts: now }));
    const sealed = withIds.map((op) => {
      const signed = crypto.signOperation(op, this.identity);
      // A terminal membership notice must be readable by offline members
      // even if they missed newer epoch keys. The reducer checks ownership.
      if (op.t === 'ws.dissolve') return crypto.sealOperation(signed, GENESIS_EPOCH, this.#genesisKey());
      return crypto.sealOperation(signed, epochId, key);
    });
    if (!sealed.length) return [];
    await this.base.append(sealed.length === 1 ? sealed[0] : sealed);
    await this.base.update();
    return withIds.map((op) => op.id);
  }

  /** How each operation fared when this device applied it: { id, status, reason }. */
  resultsFor(ids) {
    return ids.map((id) => ({ id, ...(this.results.get(id) || { status: 'pending', reason: null }) }));
  }

  async #genesis({ name, displayName, credentials, defaultRole, admitBy, admission, joinsOpen, hidden, organisation, passwords }) {
    const epochId = randomId();
    const epochKey = crypto.randomBytes(32);
    this.epochKeys.set(epochId, epochKey);
    this.emit('epoch', epochId, crypto.toHex(epochKey));
    await this.submit([{
      id: randomId(),
      t: 'ws.genesis',
      name,
      displayName,
      defaultRole,
      admitBy,
      admission,
      joinsOpen,
      hidden,
      organisation,
      passwords,
      boxKey: crypto.toHex(this.identity.boxPublicKey),
      credentials,
      epoch: { id: epochId, keys: { [this.me]: crypto.toB64(crypto.sealFor(epochKey, this.identity.boxPublicKey)) } },
    }], { epoch: GENESIS_EPOCH });
  }

  /** A fresh epoch key sealed for every current member except `excluding`. */
  async newEpoch({ excluding = [] } = {}) {
    const id = randomId();
    const key = crypto.randomBytes(32);
    const keys = {};
    for (const entry of await this.view.list('members/')) {
      const member = entry.value;
      if (!member || member.revoked || excluding.includes(member.id) || !member.boxKey) continue;
      keys[member.id] = crypto.toB64(crypto.sealFor(key, member.boxKey));
    }
    return { id, key, keys };
  }

  #rekeyTimer = null;

  async #rekeyIfNeeded() {
    const config = await this.view.get(KEYS.workspace);
    if (!config?.needsRekey || this.#rekeyTimer) return;
    const me = await this.view.get(KEYS.member(this.me));
    if (!me || me.revoked || !can(me, CAPABILITIES.MANAGE_MEMBERS) || !this.base.writable) return;
    // A short, staggered wait so several managers online rarely rekey at once.
    this.#rekeyTimer = setTimeout(async () => {
      this.#rekeyTimer = null;
      try {
        const latest = await this.view.get(KEYS.workspace);
        if (!latest?.needsRekey) return;
        const epoch = await this.newEpoch();
        await this.submit([{ id: randomId(), t: 'ws.rekey', epoch: { id: epoch.id, keys: epoch.keys } }]);
      } catch (error) {
        this.log('rekey failed', error);
      }
    }, 500 + Math.floor(Math.random() * 1500));
  }

  /* Reading ------------------------------------------------------------------- */

  async info() {
    const config = (await this.view.get(KEYS.workspace)) || {};
    const members = (await this.view.list('members/')).map((entry) => entry.value);
    const campaigns = (await this.view.list('campaigns/')).map((entry) => entry.value);
    const credentials = await this.view.get(KEYS.credentials);
    const me = members.find((member) => member.id === this.me) || null;
    const mine = me && !me.revoked ? memberProfile(me) : null;
    return {
      id: this.record.id,
      name: config.name || this.record.name || 'Workspace',
      createdAt: config.createdAt || null,
      defaultRole: memberProfile({ role: config.defaultRole }).role || 'editor',
      admitBy: config.admitBy,
      // Security: how people join (lib/collab/reducer.js joinSettings).
      admission: config.admission === 'approval' ? 'approval' : 'open',
      joinsOpen: config.joinsOpen !== false,
      hidden: Boolean(config.hidden),
      organisation: config.organisation || null,
      passwords: config.passwords || 1,
      credentialsVersion: credentials?.kdf === 'v2' ? 2 : 1,
      joinRequests: (await this.joinRequests()).filter((request) => request.status === 'open'),
      retentionDays: config.retentionDays || 0,
      needsRekey: Boolean(config.needsRekey),
      passwordChangedAt: credentials?.changedAt || null,
      me: this.me,
      role: mine?.role || null,
      attorney: Boolean(mine?.attorney),
      conflicts: mine?.conflicts || 'none',
      removed: Boolean(me?.revoked),
      dissolved: Boolean(config.dissolvedAt),
      writable: this.base.writable,
      offline: this.offline,
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        ...memberProfile(member),
        joinedAt: member.joinedAt,
        revoked: member.revoked,
        revokedAt: member.revokedAt || null,
        online: member.id === this.me || [...this.peers.values()].some((peer) => peer.identity === member.id && peer.accepted),
      })),
      campaigns,
    };
  }

  /**
   * Revisions of every shared record and document, for catching up after a
   * restart. A record with changes of mine held for permission carries them
   * in its revision, as `records` shows them (withHeldChanges).
   */
  async manifest() {
    const records = [];
    const mineHeld = new Set((await this.view.list(`heldrec/${this.me}/`)).map((entry) => entry.key.slice(`heldrec/${this.me}/`.length)));
    for (const entry of await this.view.list('rec/')) {
      const state = entry.value;
      let rev = recordRevision(state);
      if (mineHeld.has(`${state.c}/${state.i}`)) rev = (await withHeldChanges(this.view, readRecordState(state, { preferAuthor: this.me }), this.me)).rev;
      records.push([state.c, state.i, state.cid, rev]);
    }
    const docs = [];
    for (const entry of await this.view.list('docs/')) {
      docs.push([entry.key.slice(5), entry.value.cid, entry.value.rev || '']);
    }
    const campaigns = (await this.view.list('campaigns/')).map((entry) => entry.value);
    return { records, docs, campaigns };
  }

  async records(keys) {
    const result = [];
    for (const key of keys) {
      const state = await this.view.get(key);
      // My own changes waiting for permission are shown to me, as my own
      // value is while a conflict waits: they are not lost, only not shared yet.
      if (state) result.push(await withHeldChanges(this.view, readRecordState(state, { preferAuthor: this.me }), this.me));
    }
    return result;
  }

  async document(docId, stateVectorB64 = null) {
    const state = await readDocumentState(this.view, docId);
    if (!state) return null;
    const { doc, update: full } = state;
    const update = stateVectorB64 ? diffUpdate(full, crypto.fromB64(stateVectorB64)) : full;
    return { id: docId, cid: doc.cid, rev: doc.rev, genesis: doc.genesis, update: crypto.toB64(update) };
  }

  async conflicts() {
    return (await this.view.list('conflicts/')).map((entry) => entry.value);
  }

  async activity({ limit = 50 } = {}) {
    const entries = [];
    for await (const entry of this.base.view.createReadStream({ gte: 'activity/', lt: 'activity/\xff', reverse: true, limit })) entries.push(entry.value);
    return entries;
  }

  async approvals() {
    return (await this.view.list('approvals/')).map((entry) => entry.value);
  }

  /** Permission requests, newest first (at most `limit`). */
  async requests({ limit = 100 } = {}) {
    const all = (await this.view.list('requests/')).map((entry) => entry.value).filter(Boolean);
    return all.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
  }

  /* Going offline and online ------------------------------------------------ */

  /**
   * Stops (or resumes) exchanging changes without closing the workspace:
   * membership, shared campaigns and this device's log stay as they are,
   * and changes keep being recorded; going online reconciles them as after
   * any lost connection.
   */
  async setOffline(offline) {
    const next = Boolean(offline);
    if (next === this.offline) return;
    this.offline = next;
    this.record.offline = next;
    try {
      if (next) {
        for (const peer of this.peers.values()) peer.connection.destroy();
        await this.swarm?.suspend();
      } else {
        await this.swarm?.resume();
        await this.memberDiscovery?.refresh?.().catch?.(() => {});
      }
    } catch (error) {
      this.log(next ? 'could not go offline' : 'could not go online', error);
    }
    this.#emitStatus();
  }

  async file(id) {
    return this.view.get(KEYS.file(id));
  }

  /* Files --------------------------------------------------------------------- */

  async putFile(fileId, bytes) {
    const path = `/files/${fileId}`;
    await this.myDrive.put(path, bytes);
    return {
      drive: crypto.toHex(this.myDrive.key),
      path,
      size: bytes.length,
      hash: crypto.toHex(crypto.hash([bytes])),
    };
  }

  async getFile({ drive, path, hash }, { timeout = 20000 } = {}) {
    let source = this.myDrive;
    if (drive !== crypto.toHex(this.myDrive.key)) {
      if (!this.drives.has(drive)) {
        const remote = new Hyperdrive(this.store, crypto.fromHex(drive), { encryptionKey: this.#driveKey() });
        await remote.ready();
        this.drives.set(drive, remote);
      }
      source = this.drives.get(drive);
    }
    // A member's drive is read at its latest version known to any peer.
    const deadline = Date.now() + timeout;
    let entry = await source.entry(path).catch(() => null);
    while (!entry && Date.now() < deadline) {
      await source.update({ wait: true }).catch(() => {});
      entry = await source.entry(path, { wait: true, timeout: Math.max(1, deadline - Date.now()) }).catch(() => null);
      if (!entry) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!entry) return null;
    const bytes = await source.get(path, { wait: true, timeout: Math.max(1000, deadline - Date.now()) });
    if (!bytes) return null;
    if (hash && crypto.toHex(crypto.hash([bytes])) !== hash) throw new WorkspaceError('file-damaged', 'A received file did not match its record.');
    return bytes;
  }

  /* Status --------------------------------------------------------------------- */

  /** Operations this device wrote that no connected member has received yet. */
  pendingOut() {
    const local = this.base?.local;
    if (!local) return 0;
    let best = 0;
    for (const peer of local.peers || []) best = Math.max(best, peer.remoteContiguousLength ?? peer.remoteLength ?? 0);
    return Math.max(0, local.length - best);
  }

  statusSnapshot() {
    const accepted = [...this.peers.values()].filter((peer) => peer.accepted);
    const dht = this.swarm?.dht;
    return {
      id: this.record.id,
      state: this.error ? 'error' : this.status.state,
      error: this.error,
      offline: this.offline,
      networkOnline: this.offline ? false : dht ? dht.online !== false : false,
      connectedMembers: [...new Set(accepted.map((peer) => peer.identity))],
      connections: this.peers.size,
      pendingOut: this.pendingOut(),
      localLength: this.base?.local?.length || 0,
      writable: Boolean(this.base?.writable),
      conflicts: this.conflictCount || 0,
      lastSyncAt: this.lastSyncAt || null,
      issues: this.applyIssues,
    };
  }

  #emitStatus() {
    if (this.closing) return;
    const status = this.statusSnapshot();
    const fingerprint = JSON.stringify(status);
    if (fingerprint === this.lastStatus) return;
    this.lastStatus = fingerprint;
    this.emit('status', status);
  }

  /* Connections ---------------------------------------------------------------- */

  #onConnection(connection, info) {
    if (this.offline) {
      connection.destroy();
      return;
    }
    const session = sessionOf(connection);
    const peer = { connection, identity: null, accepted: false, acceptedUs: false, replicating: false, channel: null };
    this.peers.set(session.remoteId, peer);
    connection.on('error', () => {});
    connection.on('close', () => {
      if (this.peers.get(session.remoteId) === peer) this.peers.delete(session.remoteId);
      this.#emitStatus();
    });

    peer.channel = openChannel(connection, MEMBER_PROTOCOL, this.base.discoveryKey, {
      onopen: () => peer.channel.send({
        t: 'hello',
        id: this.me,
        proof: crypto.toHex(crypto.memberProof(this.identity, session.sessionId, this.base.key)),
      }),
      onmessage: (message) => this.#onMemberMessage(peer, session, message),
      onclose: () => {},
    });
    onRemoteChannel(connection, JOIN_PROTOCOL, null, () => this.#acceptJoin(connection, session));
  }

  async #onMemberMessage(peer, session, message) {
    if (message?.t === 'hello') {
      if (!crypto.checkMemberProof(message.id, message.proof, session.sessionId, this.base.key)) {
        peer.connection.destroy();
        return;
      }
      peer.identity = message.id;
      const verdict = await this.#mayReplicateWith(message.id);
      if (!verdict) {
        peer.channel.send({ t: 'refused' });
        return;
      }
      peer.accepted = true;
      peer.channel.send({ t: 'accepted' });
      this.#startReplication(peer);
      this.#emitStatus();
      return;
    }
    if (message?.t === 'accepted') {
      peer.acceptedUs = true;
      this.lastSyncAt = new Date().toISOString();
      this.#announceLog(peer);
      this.#emitStatus();
      return;
    }
    if (message?.t === 'refused' && this.relayDeparture && peer.accepted) {
      this.#confirmDeparture();
      return;
    }
    if (message?.t === 'log') {
      await this.#onLogAnnounced(peer, message);
      return;
    }
    if (message?.t === 'presence') {
      if (peer.accepted && peer.identity) this.emit('presence', { from: peer.identity, payload: message.payload });
    }
  }

  async #mayReplicateWith(identity) {
    const me = await this.view.get(KEYS.member(this.me));
    if (!me) {
      // Still joining: our view has no members yet, so accept peers who
      // prove a member identity. What they send is signed by the workspace's
      // writers, so it cannot be forged.
      return true;
    }
    const member = await this.view.get(KEYS.member(identity));
    if (me.revokedReason === 'dissolved') return member?.revokedReason === 'dissolved';
    if (me.revoked && !(this.relayDeparture && voluntarilyLeft(me))) return false;
    return Boolean(member && !member.revoked);
  }

  #startReplication(peer) {
    if (peer.replicating) return;
    peer.replicating = true;
    // Through Autobase, not just the Corestore: its wakeup protocol tells
    // the other side about writers it has not loaded yet, so changes a
    // member made offline before restarting are still fetched once they
    // reconnect. Files (Hyperdrives in the same store) replicate as before.
    this.base.replicate(peer.connection);
  }

  async #enforceMembership() {
    for (const peer of this.peers.values()) {
      if (!peer.accepted || !peer.identity) continue;
      if (!await this.#mayReplicateWith(peer.identity)) {
        peer.channel?.send({ t: 'refused' });
        peer.connection.end();
      }
    }
  }

  /**
   * Tells a member how long this device's own log is. A member whose
   * runtime restarted has not loaded the logs of writers it had nothing new
   * from, so changes made here while offline (before a restart, say) would
   * otherwise wait until something else woke them up there.
   */
  #announceLog(peer) {
    const local = this.base?.local;
    if (!local?.length || !peer.acceptedUs) return;
    peer.channel?.send({ t: 'log', key: crypto.toHex(local.key), length: local.length });
  }

  async #onLogAnnounced(peer, message) {
    if (!peer.accepted || !peer.identity || !/^[0-9a-f]{64}$/.test(message.key || '') || !Number.isSafeInteger(message.length) || message.length < 1) return;
    // Only a member's own writer, as the workspace records it.
    if (await this.view.get(KEYS.writer(message.key)) !== peer.identity) return;
    try {
      this.base.hintWakeup([{ key: crypto.fromHex(message.key), length: message.length }]);
    } catch (error) {
      this.log('could not wake a member’s log', error);
    }
  }

  #confirmDeparture() {
    if (this.departureDelivered) return;
    this.departureDelivered = true;
    this.emit('departureDelivered');
  }

  /** While changes from this device are not yet with anyone, keep telling connected members. */
  #nudge() {
    if (this.closing || this.offline) return;
    if (this.record.retirement === 'left' && this.base.local?.peers?.length && !this.pendingOut()) {
      this.#confirmDeparture();
    }
    if (!this.pendingOut()) return;
    for (const peer of this.peers.values()) if (peer.accepted) this.#announceLog(peer);
  }

  /** Sends a short-lived message (presence, cursors) to connected members. */
  broadcast(payload) {
    for (const peer of this.peers.values()) if (peer.accepted) peer.channel?.send({ t: 'presence', payload });
  }

  /* Letting people join --------------------------------------------------------- */

  /**
   * Where this member waits for people joining: the topic derived from the
   * name, or for a hidden workspace the one derived from every secret;
   * nowhere when joining is closed or this member may not let people in.
   */
  async #refreshRendezvous() {
    if (!this.swarm || this.closing) return;
    const credentials = await this.view.get(KEYS.credentials);
    const config = await this.view.get(KEYS.workspace);
    const me = await this.view.get(KEYS.member(this.me));
    const mayAdmit = me && !me.revoked && can(me, CAPABILITIES.ADMIT)
      && (config?.admitBy !== 'managers' || can(me, CAPABILITIES.MANAGE_MEMBERS));
    const open = config?.joinsOpen !== false;
    const wanted = config?.hidden ? credentials?.hiddenTopic : credentials?.topic;
    const topic = mayAdmit && open && wanted ? wanted : null;
    if (topic === this.rendezvous?.topic) return;
    if (this.rendezvous) {
      await this.swarm.leave(crypto.fromHex(this.rendezvous.topic)).catch(() => {});
      this.rendezvous = null;
    }
    if (topic) {
      this.swarm.join(crypto.fromHex(topic), { server: true, client: false });
      this.rendezvous = { topic };
    }
  }

  #joinAllowed(remoteId) {
    const now = Date.now();
    this.joinFailures = this.joinFailures.filter((at) => now - at < JOIN_GLOBAL_WINDOW_MS);
    if (this.joinFailures.length >= JOIN_GLOBAL_LIMIT) return false;
    const attempt = this.joinAttempts.get(remoteId);
    return !(attempt && attempt.lockedUntil > now);
  }

  #joinFailed(remoteId) {
    const now = Date.now();
    this.joinFailures.push(now);
    const attempt = this.joinAttempts.get(remoteId) || { failures: 0, lockedUntil: 0 };
    attempt.failures += 1;
    if (attempt.failures >= JOIN_LOCK_FAILURES) attempt.lockedUntil = now + JOIN_LOCK_MS;
    this.joinAttempts.set(remoteId, attempt);
  }

  #acceptJoin(connection, session) {
    let handshake = null;
    let finished = false;
    // A hidden workspace never says why a join failed: it hangs up, as if
    // nobody were there.
    const hangUp = () => {
      finished = true;
      connection.destroy();
    };
    const channel = openChannel(connection, JOIN_PROTOCOL, null, {
      onmessage: async (message) => {
        try {
          if (finished) return;
          if (message?.t === 'hello') {
            // Which secret the handshake uses: the original one (v1), or
            // version 2, with or without an organisation's key.
            const credentials = await this.view.get(KEYS.credentials);
            const config = await this.view.get(KEYS.workspace);
            if (!credentials?.prs || !this.rendezvous || config?.joinsOpen === false) return hangUp();
            return channel.send({ t: 'params', kdf: credentials.kdf === 'v2' ? 'v2' : 'v1', org: Boolean(config?.organisation) });
          }
          if (message?.t === 'start') {
            const credentials = await this.view.get(KEYS.credentials);
            if (!credentials?.prs || !this.rendezvous) return channel.send({ t: 'error', code: 'unavailable' });
            if (!this.#joinAllowed(session.remoteId)) return channel.send({ t: 'error', code: 'busy' });
            handshake = new crypto.JoinHandshake({
              secret: crypto.fromB64(credentials.prs),
              sessionId: session.sessionId,
              localKey: session.localKey,
              remoteKey: session.remoteKey,
              role: 'member',
            });
            if (!handshake.receive(Buffer.from(message.share || '', 'hex'))) return channel.send({ t: 'error', code: 'invalid' });
            channel.send({ t: 'reply', share: crypto.toHex(handshake.share), confirm: crypto.toHex(handshake.confirmation()) });
            return;
          }
          if (message?.t === 'abort') {
            finished = true;
            this.#joinFailed(session.remoteId);
            return;
          }
          if (message?.t === 'request' && handshake) {
            finished = true;
            if (!handshake.checkConfirmation(Buffer.from(message.confirm || '', 'hex'))) {
              this.#joinFailed(session.remoteId);
              await new Promise((resolve) => setTimeout(resolve, 750));
              if ((await this.view.get(KEYS.workspace))?.hidden) return hangUp();
              return channel.send({ t: 'error', code: 'denied' });
            }
            const request = handshake.open(Buffer.from(message.box || '', 'base64'));
            if (!request || !/^[0-9a-f]{64}$/.test(request.identity || '') || !/^[0-9a-f]{64}$/.test(request.writer || '')
              || !crypto.checkJoinProof(request.identity, request.proof, session.sessionId, crypto.fromHex(request.writer))) {
              return channel.send({ t: 'error', code: 'invalid' });
            }
            const previous = await this.view.get(KEYS.member(request.identity));
            if (previous?.revoked && !voluntarilyLeft(previous)) return channel.send({ t: 'error', code: 'removed' });
            const existing = previous?.revoked ? null : previous;
            const config = await this.view.get(KEYS.workspace);
            const me = await this.view.get(KEYS.member(this.me));
            if (!config || config.joinsOpen === false || me?.revoked || config.dissolvedAt) return hangUp();
            if (!existing && config?.admission === 'approval') {
              // Provisional: record the request; the newcomer gets no keys
              // until an owner or administrator admits them, and asks again.
              const pending = await this.view.get(KEYS.joinRequest(request.identity));
              if (pending?.status === 'declined') return channel.send({ t: 'error', code: 'declined' });
              if (pending?.status !== 'open' || pending.writer !== request.writer) {
                await this.submit([{
                  id: randomId(),
                  t: 'join.request',
                  member: request.identity,
                  writer: request.writer,
                  boxKey: request.boxKey,
                  displayName: String(request.displayName || '').slice(0, 80),
                }]);
              }
              return channel.send({ t: 'pending' });
            }
            const welcome = await this.#admit(request, existing);
            channel.send({ t: 'welcome', box: handshake.seal(welcome).toString('base64') });
          }
        } catch (error) {
          this.log('join handling failed', error);
          channel.send({ t: 'error', code: error.code === 'not-writable' ? 'unavailable' : 'failed' });
        }
      },
    });
  }

  /** The epoch keys in the clear (for a welcome) and sealed for `boxKey` (kept in the view). */
  #epochsFor(boxKey) {
    const epochs = {};
    const sealed = {};
    for (const [id, key] of this.epochKeys) {
      if (id === GENESIS_EPOCH) continue;
      epochs[id] = crypto.toHex(key);
      if (/^[0-9a-f]{64}$/.test(boxKey || '')) sealed[id] = crypto.toB64(crypto.sealFor(key, boxKey));
    }
    return { epochs, sealed };
  }

  async #admit(request, existing = null) {
    const epoch = await this.#currentEpoch();
    const { epochs, sealed } = this.#epochsFor(request.boxKey);
    const config = await this.view.get(KEYS.workspace);
    let id = null;
    // Someone already admitted with this device (after approval, or
    // returning) only needs the keys again.
    if (!existing?.writers?.includes(request.writer)) {
      // Keys sealed in the view too, so the member can recover them later.
      [id] = await this.submit([{
        id: randomId(),
        t: 'member.add',
        member: request.identity,
        writer: request.writer,
        boxKey: request.boxKey,
        displayName: String(request.displayName || '').slice(0, 80),
        epochs: sealed,
      }], { epoch });
    }
    const added = await this.view.get(KEYS.member(request.identity));
    if (!added || added.revoked || !added.writers.includes(request.writer)) {
      throw new WorkspaceError('not-admitted', 'This member could not admit the newcomer.');
    }
    return {
      workspace: this.record.id,
      encryptionKey: crypto.toHex(this.encryptionKey),
      name: config?.name || '',
      epochs,
      admittedBy: this.me,
      op: id,
    };
  }

  /* Join requests (admission on approval) ------------------------------------------ */

  async joinRequests() {
    return (await this.view.list('joinreq/')).map((entry) => entry.value).filter(Boolean)
      .map(({ member, name, status, requestedAt, askedAt, via, decidedBy, decidedAt, role }) => ({
        member, name, status, requestedAt, askedAt, via, decidedBy: decidedBy || null, decidedAt: decidedAt || null, role: role || null,
        fingerprint: crypto.identityFingerprint(member),
      }));
  }

  /** An owner or administrator admits a request with a role: the requesting device's writer joins, its keys sealed for it. */
  async admitRequest(memberId, { role, attorney = false } = {}) {
    const request = await this.view.get(KEYS.joinRequest(memberId));
    if (!request || request.status !== 'open') throw new WorkspaceError('no-request', 'This request was already answered.');
    const epoch = await this.#currentEpoch();
    const { sealed } = this.#epochsFor(request.boxKey);
    const [id] = await this.submit([{
      id: randomId(),
      t: 'member.add',
      member: memberId,
      writer: request.writer,
      boxKey: request.boxKey,
      displayName: request.name,
      role,
      attorney: Boolean(attorney),
      epochs: sealed,
    }], { epoch });
    return this.resultsFor([id])[0];
  }

  async declineRequest(memberId) {
    const [id] = await this.submit([{ id: randomId(), t: 'join.decline', member: memberId }]);
    return this.resultsFor([id])[0];
  }
}
