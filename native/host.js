/**
 * The collaboration runtime on this device. It keeps the person's
 * identity, their saved workspaces and the one workspace that is active,
 * and answers the app's requests (see native/rpc.js). It runs in the
 * desktop app's main process, or as a local process beside the app during
 * development; never on a server.
 */
import EventEmitter from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomId } from '../lib/collab/canonical.js';
import { DEFAULT_JOIN_ROLE, isRole, can, CAPABILITIES } from '../lib/collab/permissions.js';
import * as crypto from './crypto.js';
import { createKeystore } from './keystore.js';
import { Workspace, WorkspaceError, defaultSwarmFactory } from './workspace.js';
import { joinWorkspace, deriveJoinSecrets } from './join.js';

export const RUNTIME_VERSION = 2;

const MEMBER_REFUSALS = {
  'last owner': 'A workspace needs at least one owner. Make someone else an owner first.',
  'not allowed': 'Your role cannot make that change to this member.',
  'no such member': 'That member is no longer in the workspace.',
  'invalid role': 'That role does not exist.',
  'invalid conflict setting': 'That conflict permission does not exist.',
  'no join request': 'This request was already answered.',
  'nothing to decide': 'This request was already answered.',
  'not allowed to add members': 'Only owners and administrators can let people in.',
  'not the requesting device': 'This request changed. Look at it again.',
};

// How often a device waiting for approval asks again, and for how long.
const PENDING_RETRY_MS = 30 * 1000;
const PENDING_GIVE_UP_MS = 30 * 24 * 60 * 60 * 1000;

/** Tests ask more often (CLASSACT_JOIN_RETRY_MS, at least a second). */
function pendingRetryFromEnv() {
  const value = Number(process.env.CLASSACT_JOIN_RETRY_MS);
  return Number.isFinite(value) && value >= 1000 ? value : PENDING_RETRY_MS;
}

export class CollabHost extends EventEmitter {
  constructor({ dataDir, protector = null, swarmFactory = defaultSwarmFactory, resume = false, pendingRetryMs = pendingRetryFromEnv(), log = () => {} }) {
    super();
    // Reopen the workspace that was active when the runtime last stopped,
    // so it keeps syncing in the background without the app window.
    this.resume = resume;
    this.dataDir = dataDir;
    this.protector = protector;
    this.swarmFactory = swarmFactory;
    this.log = log;
    this.active = null;
    this.saved = [];
    this.relays = new Map();
    this.settings = { displayName: '' };
    this.busy = null;
    // Organisations (name and key) this person belongs to; one may be selected.
    this.organisations = [];
    // Workspaces this device asked to join that admit on approval: what it
    // needs to ask again (derived secrets, never passwords), sealed at rest.
    this.pending = [];
    this.pendingTimer = null;
    this.pendingRetryMs = pendingRetryMs;
    this.retrying = new Set();
  }

  async ready() {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    this.keystore = await createKeystore(path.join(this.dataDir, 'keys'), { protector: this.protector });
    let identity = await this.keystore.read('identity');
    if (!identity) {
      identity = crypto.identityToJson(crypto.generateIdentity());
      await this.keystore.write('identity', identity);
    }
    this.identity = crypto.identityFromJson(identity);
    this.saved = (await this.keystore.read('workspaces')) || [];
    this.settings = { displayName: '', ...((await this.keystore.read('settings')) || {}) };
    this.organisations = (await this.keystore.read('organisations')) || [];
    this.pending = (await this.keystore.read('pendingJoins')) || [];
    if (this.pending.length) this.#schedulePending(1000);
    for (const record of this.saved.filter((entry) => entry.relay)) {
      await this.#openRelay(record).catch((error) => this.log('could not reopen workspace relay', error));
    }
    if (this.resume && this.settings.activeWorkspace && this.saved.some((entry) => entry.id === this.settings.activeWorkspace && !entry.retirement)) {
      this.openWorkspace(this.settings.activeWorkspace).catch((error) => this.log('could not reopen the workspace', error));
    }
    return this;
  }

  async #rememberActive(id) {
    if (this.settings.activeWorkspace === id) return;
    this.settings.activeWorkspace = id;
    await this.keystore.write('settings', this.settings).catch(() => {});
  }

  get memberId() {
    return crypto.toHex(this.identity.publicKey);
  }

  async #persistSaved() {
    await this.keystore.write('workspaces', this.saved);
  }

  #directoryFor(id) {
    return path.join(this.dataDir, 'workspaces', id);
  }

  info() {
    return {
      version: RUNTIME_VERSION,
      memberId: this.memberId,
      displayName: this.settings.displayName,
      active: this.active?.record.id || null,
      workspaces: this.saved.filter((entry) => !entry.forgotten).map(({ id, name, joinedAt, lastOpenedAt, createdHere, offline, retirement, rejoined }) => ({
        id, name, joinedAt, lastOpenedAt, createdHere: Boolean(createdHere), offline: Boolean(offline), left: retirement === 'left', rejoined: Boolean(rejoined),
      })),
      retired: this.saved.filter((entry) => entry.retirement).map(({ id, retirement, deleteLocalCopies }) => ({ id, retirement, deleteLocalCopies })),
      // Requests to join that wait for an owner or administrator; the code is
      // what they see beside the request, to check it is really this person.
      pending: this.pending.map(({ id, name, requestedAt, lastAskedAt, lastResult }) => ({ id, name, requestedAt, lastAskedAt: lastAskedAt || null, lastResult: lastResult || null })),
      fingerprint: crypto.identityFingerprint(this.memberId),
      organisation: this.#organisationSummary(this.#selectedOrganisation()),
    };
  }

  async setDisplayName(name) {
    const displayName = String(name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
    this.settings.displayName = displayName;
    await this.keystore.write('settings', this.settings);
    if (this.active?.base.writable && displayName) {
      const me = (await this.active.info()).members.find((member) => member.id === this.memberId);
      if (me && me.name !== displayName && !me.revoked) await this.active.submit([{ id: randomId(), t: 'member.name', displayName }]);
    }
    this.emit('info', this.info());
    return this.info();
  }

  /* Workspaces ------------------------------------------------------------------ */

  async #remember(record) {
    const existing = this.saved.findIndex((entry) => entry.id === record.id);
    const next = { ...(existing >= 0 ? this.saved[existing] : {}), ...record, lastOpenedAt: new Date().toISOString() };
    if (existing >= 0) this.saved[existing] = next;
    else this.saved.push(next);
    await this.#persistSaved();
    return next;
  }

  #attach(workspace) {
    this.active = workspace;
    workspace.on('changed', (keys) => this.emit('changed', { workspace: workspace.record.id, keys }));
    workspace.on('status', (status) => this.emit('status', status));
    workspace.on('presence', (presence) => this.emit('presence', presence));
    workspace.on('dissolved', () => {
      this.#exclusive(async () => {
        if (this.active === workspace) await this.#retire(workspace, 'dissolved', { forget: true });
      }).catch((error) => this.log('could not retire dissolved workspace', error));
    });
    workspace.on('epoch', async (id, key) => {
      const record = this.saved.find((entry) => entry.id === workspace.record.id);
      if (record && record.epochs?.[id] !== key) {
        record.epochs = { ...(record.epochs || {}), [id]: key };
        await this.#persistSaved().catch(() => {});
      }
    });
  }

  async #exclusive(task) {
    while (this.busy) await this.busy.catch(() => {});
    this.busy = task();
    try {
      return await this.busy;
    } finally {
      this.busy = null;
    }
  }

  /**
   * Creates a workspace. Security (all changeable later in Security):
   *   extraPasswords        up to four more passwords, all needed to join, in any order
   *   requireOrganisation   joining needs the selected organisation's name and key
   *   admission             'approval' (default): newcomers wait until an owner or
   *                         administrator admits them; 'open': they join straight away
   *   hidden                give no sign the workspace exists without every secret
   */
  async createWorkspace({
    name, password, extraPasswords = [], requireOrganisation = false,
    admission = 'approval', hidden = false, defaultRole = DEFAULT_JOIN_ROLE, admitBy = 'members',
  }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new WorkspaceError('invalid', 'Enter a name for the workspace.');
    if (String(password || '').length < 8) throw new WorkspaceError('weak-password', 'Use a password of at least 8 characters.');
    const passwords = checkedPasswords(password, extraPasswords);
    const organisation = requireOrganisation ? this.#selectedOrganisation() : null;
    if (requireOrganisation && !organisation) throw new WorkspaceError('no-organisation', 'Select your organisation in Settings › Workspaces first.');
    return this.#exclusive(async () => {
      await this.#closeActive();
      const [topic, secrets] = await Promise.all([crypto.rendezvousTopic(cleanName), crypto.joinSecrets(cleanName, passwords, organisation)]);
      const prs = secrets.prs;
      const temporary = path.join(this.dataDir, 'workspaces', `new-${randomId()}`);
      await fs.mkdir(path.dirname(temporary), { recursive: true });
      const record = { id: null, name: cleanName, encryptionKey: crypto.toHex(crypto.randomBytes(32)), epochs: {}, createdHere: true, joinedAt: new Date().toISOString() };
      const workspace = new Workspace({ directory: temporary, identity: this.identity, record, swarmFactory: this.swarmFactory, log: this.log });
      workspace.on('epoch', (id, key) => { record.epochs[id] = key; });
      try {
        await workspace.open({
          create: {
            name: cleanName,
            displayName: this.settings.displayName || 'Owner',
            defaultRole: isRole(defaultRole) && defaultRole !== 'owner' ? defaultRole : DEFAULT_JOIN_ROLE,
            admitBy,
            admission: admission === 'open' ? 'open' : 'approval',
            joinsOpen: true,
            hidden: Boolean(hidden),
            organisation: organisation?.name || null,
            passwords: passwords.length,
            credentials: { kdf: 'v2', topic: crypto.toHex(topic), hiddenTopic: crypto.toHex(secrets.hiddenTopic), prs: crypto.toB64(prs) },
          },
        });
      } catch (error) {
        await workspace.close();
        await fs.rm(temporary, { recursive: true, force: true });
        throw error;
      } finally {
        crypto.wipe(prs);
      }
      // Storage is filed under the workspace's permanent id.
      await workspace.close();
      const directory = this.#directoryFor(record.id);
      await fs.rename(temporary, directory);
      const saved = await this.#remember({ ...record, directory });
      await this.#openRecord(saved);
      return { id: saved.id, info: await this.active.info() };
    });
  }

  /**
   * Joins with the name, the password(s) and, if one is selected, this
   * person's organisation. A workspace that admits on approval answers
   * "pending": the request is kept (with what is needed to ask again, not
   * the passwords) and asked again in the background until an owner or
   * administrator admits or declines it. Returns { id, info } once in, or
   * { pending: { id, name } }.
   */
  async joinWorkspace({ name, password, passwords }) {
    const cleanName = String(name || '').trim();
    const entered = crypto.passwordSet(passwords || [password]);
    if (!cleanName || !entered.length) throw new WorkspaceError('invalid', 'Enter the workspace’s name and password.');
    if (entered.length > crypto.MAX_PASSWORDS) throw new WorkspaceError('invalid', `A workspace has at most ${crypto.MAX_PASSWORDS} passwords.`);
    const secrets = await deriveJoinSecrets({ name: cleanName, passwords: entered, organisation: this.#selectedOrganisation() });
    return this.#exclusive(async () => {
      if (this.saved.some((entry) => entry.retirement === 'left' && entry.relay && crypto.normalizeWorkspaceName(entry.name) === crypto.normalizeWorkspaceName(cleanName))) {
        throw new WorkspaceError('departure-pending', 'Your departure is waiting to reach another member. Try again once someone from this workspace is online.');
      }
      const temporary = path.join(this.dataDir, 'workspaces', `join-${randomId()}`);
      await fs.mkdir(path.dirname(temporary), { recursive: true });
      let result;
      try {
        result = await joinWorkspace({
          directory: temporary,
          identity: this.identity,
          name: cleanName,
          secrets,
          displayName: this.settings.displayName || 'Member',
          swarmFactory: this.swarmFactory,
          onProgress: (progress) => this.emit('join', progress),
          log: this.log,
        });
      } catch (error) {
        await fs.rm(temporary, { recursive: true, force: true });
        throw error;
      }
      if (result.status === 'pending') {
        // Keep the device store: its writer key is the one the request named.
        const entry = { id: randomId(), name: cleanName, directory: temporary, secrets, requestedAt: new Date().toISOString(), lastAskedAt: new Date().toISOString(), lastResult: 'pending' };
        this.pending = [...this.pending.filter((existing) => existing.name.toLowerCase() !== cleanName.toLowerCase()), entry];
        await this.#persistPending();
        this.#schedulePending();
        this.emit('info', this.info());
        return { pending: { id: entry.id, name: cleanName }, fingerprint: crypto.identityFingerprint(this.memberId) };
      }
      await this.#closeActive();
      const saved = await this.#adopt(result.record, temporary);
      await this.#openRecord(saved);
      await this.#waitUntilWritable(20000);
      return { id: saved.id, info: await this.active.info() };
    });
  }

  /** Files a joined workspace's store under its id and saves it on this device. */
  async #adopt(record, temporary) {
    const previous = this.saved.find((entry) => entry.id === record.id);
    const existing = previous && !previous.retirement && previous.directory;
    const directory = existing || (previous?.retirement
      ? path.join(this.dataDir, 'workspaces', `${record.id}-${randomId()}`)
      : this.#directoryFor(record.id));
    if (existing && await fs.stat(existing).then(() => true, () => false)) {
      await fs.rm(temporary, { recursive: true, force: true });
    } else {
      await fs.rename(temporary, directory);
    }
    const archives = [...(previous?.archives || [])];
    if (previous?.retirement === 'left' && !previous.deleteLocalCopies && previous.directory) {
      archives.push(previous.directory);
    }
    return this.#remember({
      ...record, directory, archives, joinedAt: new Date().toISOString(), offline: false,
      retirement: null, forgotten: false, deleteLocalCopies: false, relay: false,
      createdHere: Boolean(existing && previous.createdHere),
      rejoined: previous?.retirement === 'left' || Boolean(previous?.rejoined),
    });
  }

  /* Waiting for approval -------------------------------------------------------------------- */

  async #persistPending() {
    await this.keystore.write('pendingJoins', this.pending);
  }

  #schedulePending(delay = this.pendingRetryMs) {
    clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    if (!this.pending.length || this.stopped) return;
    this.pendingTimer = setTimeout(() => this.#askAgain().catch((error) => this.log('asking again failed', error)), delay);
    this.pendingTimer.unref?.();
  }

  /** Asks again for each waiting request: admitted, still waiting, or answered no. */
  async #askAgain() {
    for (const entry of [...this.pending]) {
      if (this.retrying.has(entry.id) || this.stopped) continue;
      if (Date.now() - Date.parse(entry.requestedAt) > PENDING_GIVE_UP_MS) {
        await this.cancelPending(entry.id, { reason: 'expired' });
        continue;
      }
      this.retrying.add(entry.id);
      try {
        const result = await joinWorkspace({
          directory: entry.directory,
          identity: this.identity,
          name: entry.name,
          secrets: entry.secrets,
          displayName: this.settings.displayName || 'Member',
          swarmFactory: this.swarmFactory,
          timeout: 15000,
          settle: 1500,
          log: this.log,
        });
        if (result.status === 'joined') {
          await this.#exclusive(async () => {
            this.pending = this.pending.filter((other) => other.id !== entry.id);
            await this.#persistPending();
            const saved = await this.#adopt(result.record, entry.directory);
            // Open it straight away unless another workspace is in use.
            if (!this.active) {
              await this.#openRecord(saved);
              await this.#waitUntilWritable(20000);
            }
            this.emit('join', { stage: 'admitted', id: saved.id, name: saved.name });
          });
        } else {
          entry.lastAskedAt = new Date().toISOString();
          entry.lastResult = 'pending';
          await this.#persistPending();
        }
      } catch (error) {
        if (['declined', 'removed'].includes(error.code)) {
          await this.cancelPending(entry.id, { reason: error.code });
        } else {
          // Nobody reachable now (or a password changed meanwhile): keep asking.
          entry.lastAskedAt = new Date().toISOString();
          entry.lastResult = error.code || 'failed';
          await this.#persistPending().catch(() => {});
        }
      } finally {
        this.retrying.delete(entry.id);
      }
      this.emit('info', this.info());
    }
    this.#schedulePending();
  }

  /** Withdraws a waiting request on this device (or after it was declined): its store is deleted. */
  async cancelPending(id, { reason = 'cancelled' } = {}) {
    const entry = this.pending.find((other) => other.id === id);
    if (!entry) return this.info();
    this.pending = this.pending.filter((other) => other.id !== id);
    await this.#persistPending();
    await fs.rm(entry.directory, { recursive: true, force: true }).catch(() => {});
    if (reason !== 'cancelled') this.emit('join', { stage: reason, id, name: entry.name });
    this.emit('info', this.info());
    return this.info();
  }

  async #waitUntilWritable(timeout) {
    const workspace = this.active;
    const started = Date.now();
    while (workspace && !workspace.base.writable && Date.now() - started < timeout) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await workspace.base.update().catch(() => {});
    }
  }

  async #openRecord(record) {
    const workspace = new Workspace({
      directory: record.directory || this.#directoryFor(record.id),
      identity: this.identity,
      record,
      swarmFactory: this.swarmFactory,
      log: this.log,
    });
    this.#attach(workspace);
    try {
      await workspace.open();
      if ((await workspace.info()).dissolved) {
        await this.#retire(workspace, 'dissolved', { forget: true });
        throw new WorkspaceError('dissolved', 'This workspace has been dissolved. Your local copies were kept.');
      }
    } catch (error) {
      if (this.active === workspace) await this.#closeActive();
      throw error;
    }
    await this.#rememberActive(record.id);
    this.emit('info', this.info());
    // Bring a renamed display name to the workspace.
    queueMicrotask(() => this.setDisplayName(this.settings.displayName).catch(() => {}));
    return workspace;
  }

  async openWorkspace(id, { connect = false } = {}) {
    return this.#exclusive(async () => {
      const record = this.saved.find((entry) => entry.id === id && !entry.forgotten);
      if (!record) throw new WorkspaceError('unknown', 'That workspace is not saved on this device.');
      if (record.retirement) throw new WorkspaceError('left', 'Join this workspace again to reconnect.');
      if (this.active?.record.id === id) {
        if (connect && this.active.offline) await this.setOffline(false);
        return { id, info: await this.active.info() };
      }
      await this.#closeActive();
      const saved = await this.#remember(connect ? { id, offline: false } : { id });
      await this.#openRecord(saved);
      return { id, info: await this.active.info() };
    });
  }

  async #closeActive() {
    const workspace = this.active;
    this.active = null;
    if (workspace) {
      workspace.removeAllListeners();
      await workspace.close();
      this.emit('status', null);
      this.emit('info', this.info());
    }
  }

  async closeWorkspace({ forget = true } = {}) {
    return this.#exclusive(async () => {
      await this.#closeActive();
      if (forget) await this.#rememberActive(null);
    });
  }

  /** Stops the runtime (the app is quitting); the active workspace reopens next time. */
  async shutdown() {
    this.stopped = true;
    clearTimeout(this.pendingTimer);
    await this.closeWorkspace({ forget: false });
    await Promise.all([...this.relays.values()].map((workspace) => workspace.close()));
    this.relays.clear();
  }

  /** Forgets a saved workspace on this device, deleting its local copy of shared data held by the runtime. */
  async forgetWorkspace(id) {
    return this.#exclusive(async () => {
      if (this.active?.record.id === id) await this.#closeActive();
      if (this.settings.activeWorkspace === id) await this.#rememberActive(null);
      const record = this.saved.find((entry) => entry.id === id);
      if (record?.retirement) record.forgotten = true;
      else {
        if (record) await fs.rm(record.directory || this.#directoryFor(id), { recursive: true, force: true });
        this.saved = this.saved.filter((entry) => entry.id !== id);
      }
      await this.#persistSaved();
      this.emit('info', this.info());
      return this.info();
    });
  }

  async leaveWorkspace({ forget = false, deleteLocalCopies = false } = {}) {
    return this.#exclusive(async () => {
      const workspace = this.#requireActive();
      const info = await workspace.info();
      if (info.role === 'owner' && !info.members.some((member) => member.id !== info.me && !member.revoked && member.role === 'owner')) {
        throw new WorkspaceError('last-owner', MEMBER_REFUSALS['last owner']);
      }
      workspace.relayDeparture = true;
      try {
        await this.#submitMembershipChange(workspace, 'member.leave');
      } catch (error) {
        workspace.relayDeparture = false;
        throw error;
      }
      return this.#retire(workspace, 'left', { forget, deleteLocalCopies });
    });
  }

  async dissolveWorkspace() {
    return this.#exclusive(async () => {
      const workspace = this.#requireActive();
      const info = await workspace.info();
      if (info.role !== 'owner') throw new WorkspaceError('not-allowed', 'Only owners can dissolve a workspace.');
      await this.#submitMembershipChange(workspace, 'ws.dissolve');
      return this.#retire(workspace, 'dissolved', { forget: true });
    });
  }

  async #submitMembershipChange(workspace, type) {
    const ids = await workspace.submit([{ id: randomId(), t: type }]);
    const [result] = workspace.resultsFor(ids);
    if (result.status !== 'applied') {
      const code = result.reason === 'last owner' ? 'last-owner' : 'not-allowed';
      throw new WorkspaceError(code, MEMBER_REFUSALS[result.reason] || 'The workspace did not accept the membership change.');
    }
  }

  async #retire(workspace, retirement, { forget, deleteLocalCopies = false }) {
    const record = workspace.record;
    const relay = retirement === 'dissolved' || !workspace.departureDelivered;
    Object.assign(record, { retirement, forgotten: forget, deleteLocalCopies, relay });
    await this.#persistSaved();
    await this.#rememberActive(null);
    this.active = null;
    workspace.removeAllListeners();
    if (relay) {
      this.#keepRelay(workspace);
      if (workspace.offline) {
        await workspace.setOffline(false);
        await this.#persistSaved();
      }
    } else {
      await workspace.close();
      if (deleteLocalCopies) {
        await this.#deleteWorkspaceCopies(record, workspace.directory);
        await this.#persistSaved();
      }
    }
    this.emit('status', null);
    this.emit('info', this.info());
    return this.info();
  }

  async #openRelay(record) {
    const workspace = new Workspace({
      directory: record.directory || this.#directoryFor(record.id),
      identity: this.identity, record, swarmFactory: this.swarmFactory, log: this.log,
    });
    try {
      await workspace.open();
      this.#keepRelay(workspace);
    } catch (error) {
      await workspace.close();
      throw error;
    }
  }

  #keepRelay(workspace) {
    const record = workspace.record;
    this.relays.set(record.id, workspace);
    workspace.on('epoch', (id, key) => {
      record.epochs = { ...record.epochs, [id]: key };
      this.#persistSaved().catch(() => {});
    });
    if (record.retirement !== 'left') return;
    const finish = () => {
      this.#exclusive(async () => {
        this.relays.delete(record.id);
        await workspace.close();
        if (record.deleteLocalCopies) await this.#deleteWorkspaceCopies(record, workspace.directory);
        record.relay = false;
        await this.#persistSaved();
      }).catch((error) => this.log('could not finish leaving workspace', error));
    };
    if (workspace.departureDelivered) finish();
    else workspace.once('departureDelivered', finish);
  }

  async #deleteWorkspaceCopies(record, directory) {
    for (const copy of [directory, ...(record.archives || [])]) {
      await fs.rm(copy, { recursive: true, force: true });
    }
    delete record.archives;
    delete record.encryptionKey;
    delete record.epochs;
  }

  #requireActive() {
    if (!this.active) throw new WorkspaceError('no-workspace', 'No workspace is active.');
    return this.active;
  }

  /* Workspace settings ------------------------------------------------------------- */

  /**
   * Workspace settings. Anything the join secret depends on (the name, the
   * passwords, requiring an organisation, or hiding a workspace whose
   * credentials predate hidden topics) needs the current password(s), which
   * are checked here, and the new credentials are derived on this device.
   */
  async configureWorkspace({
    name, password, passwords, currentPassword, currentPasswords, requireOrganisation,
    defaultRole, admitBy, retentionDays, admission, joinsOpen, hidden,
  }) {
    const workspace = this.#requireActive();
    const info = await workspace.info();
    if (!can(info, CAPABILITIES.MANAGE_WORKSPACE)) throw new WorkspaceError('not-allowed', 'Only owners and administrators can change workspace settings.');
    const op = { id: randomId(), t: 'ws.config' };
    const nextName = name !== undefined ? String(name).trim() : info.name;
    if (!nextName) throw new WorkspaceError('invalid', 'Enter a name for the workspace.');
    const renaming = nextName !== info.name;
    if (renaming) op.name = nextName;
    const newPasswords = passwords?.length || password ? checkedPasswords(passwords?.[0] ?? password, passwords?.slice(1) || []) : null;
    const organisationChange = requireOrganisation !== undefined && Boolean(requireOrganisation) !== Boolean(info.organisation);
    const hiding = Boolean(hidden) && !info.hidden && info.credentialsVersion < 2;
    if (renaming || newPasswords || organisationChange || hiding) {
      const current = crypto.passwordSet(currentPasswords || [currentPassword]);
      if (!current.length) throw new WorkspaceError('password-needed', 'Enter the workspace’s current password to change how people join.');
      const credentials = await workspace.view.get('ws/credentials');
      const currentOrganisation = info.organisation ? this.#selectedOrganisation() : null;
      if (info.organisation && !sameOrganisationName(currentOrganisation?.name, info.organisation)) {
        throw new WorkspaceError('no-organisation', `Select the organisation “${info.organisation}” in Settings › Workspaces to change these settings.`);
      }
      const check = credentials?.kdf === 'v2'
        ? (await crypto.joinSecrets(info.name, current, currentOrganisation)).prs
        : current.length === 1 ? await crypto.passwordSecret(info.name, current[0]) : null;
      const matches = Boolean(check && credentials?.prs && crypto.toB64(check) === credentials.prs);
      if (check) crypto.wipe(check);
      if (!matches) throw new WorkspaceError('wrong-password', 'The current password is not correct.');
      const nextPasswords = newPasswords || current;
      const nextOrganisation = requireOrganisation === undefined ? currentOrganisation : requireOrganisation ? this.#selectedOrganisation() : null;
      if (requireOrganisation && !nextOrganisation) throw new WorkspaceError('no-organisation', 'Select your organisation in Settings › Workspaces first.');
      const [topic, secrets] = await Promise.all([crypto.rendezvousTopic(nextName), crypto.joinSecrets(nextName, nextPasswords, nextOrganisation)]);
      op.credentials = { kdf: 'v2', topic: crypto.toHex(topic), hiddenTopic: crypto.toHex(secrets.hiddenTopic), prs: crypto.toB64(secrets.prs) };
      op.organisation = nextOrganisation?.name || '';
      op.passwords = nextPasswords.length;
      crypto.wipe(secrets.prs);
    }
    if (defaultRole !== undefined) op.defaultRole = defaultRole;
    if (admitBy !== undefined) op.admitBy = admitBy;
    if (retentionDays !== undefined) op.retentionDays = retentionDays;
    if (admission !== undefined) op.admission = admission === 'open' ? 'open' : 'approval';
    if (joinsOpen !== undefined) op.joinsOpen = Boolean(joinsOpen);
    if (hidden !== undefined) op.hidden = Boolean(hidden);
    const [id] = await workspace.submit([op]);
    const [result] = workspace.resultsFor([id]);
    if (result.status === 'ignored') throw new WorkspaceError('not-allowed', 'These settings were not accepted.');
    const record = this.saved.find((entry) => entry.id === workspace.record.id);
    if (record && renaming) {
      record.name = nextName;
      await this.#persistSaved();
    }
    this.emit('info', this.info());
    return workspace.info();
  }

  /* Join requests ------------------------------------------------------------------------ */

  async admitRequest(memberId, { role, attorney } = {}) {
    const workspace = this.#requireActive();
    const result = await workspace.admitRequest(String(memberId || ''), { role: isRole(role) ? role : DEFAULT_JOIN_ROLE, attorney });
    if (result.status === 'ignored') throw new WorkspaceError('not-allowed', MEMBER_REFUSALS[result.reason] || 'This person could not be admitted.');
    return workspace.info();
  }

  async declineRequest(memberId) {
    const workspace = this.#requireActive();
    const result = await workspace.declineRequest(String(memberId || ''));
    if (result.status === 'ignored') throw new WorkspaceError('not-allowed', MEMBER_REFUSALS[result.reason] || 'This request could not be declined.');
    return workspace.info();
  }

  /* Organisations ---------------------------------------------------------------------------- */

  #selectedOrganisation() {
    const entry = this.organisations.find((organisation) => organisation.id === this.settings.organisation);
    return entry ? { name: entry.name, key: crypto.fromHex(entry.key) } : null;
  }

  #organisationSummary(organisation) {
    if (!organisation) return null;
    const entry = this.organisations.find((other) => other.id === this.settings.organisation);
    return { id: entry.id, name: organisation.name, fingerprint: crypto.organisationFingerprint(organisation.name, organisation.key) };
  }

  /** Saved organisations: names and fingerprints, never keys. */
  listOrganisations() {
    return this.organisations.map((entry) => ({
      id: entry.id,
      name: entry.name,
      fingerprint: crypto.organisationFingerprint(entry.name, crypto.fromHex(entry.key)),
      selected: entry.id === this.settings.organisation,
      addedAt: entry.addedAt,
    }));
  }

  /** Adds an organisation with the key given, or a new random key to give colleagues. Selects it. */
  async addOrganisation({ name, key }) {
    const cleanName = String(name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
    if (!cleanName) throw new WorkspaceError('invalid', 'Enter the organisation’s name.');
    const parsed = key ? crypto.parseOrganisationKey(key) : crypto.randomBytes(32);
    if (!parsed) throw new WorkspaceError('invalid', 'That key is not valid: it is 64 letters and digits (0–9, a–f), as your organisation gave it.');
    const id = randomId();
    this.organisations = [...this.organisations.filter((entry) => !(sameOrganisationName(entry.name, cleanName) && entry.key === crypto.toHex(parsed))), {
      id, name: cleanName, key: crypto.toHex(parsed), addedAt: new Date().toISOString(),
    }];
    await this.keystore.write('organisations', this.organisations);
    await this.selectOrganisation(id);
    return { id, organisations: this.listOrganisations() };
  }

  /** The key itself, to give to colleagues (only when the person asks to see it). */
  revealOrganisation(id) {
    const entry = this.organisations.find((organisation) => organisation.id === id);
    if (!entry) throw new WorkspaceError('unknown', 'That organisation is not saved on this device.');
    return { name: entry.name, key: crypto.formatOrganisationKey(crypto.fromHex(entry.key)) };
  }

  async removeOrganisation(id) {
    this.organisations = this.organisations.filter((entry) => entry.id !== id);
    await this.keystore.write('organisations', this.organisations);
    if (this.settings.organisation === id) await this.selectOrganisation(null);
    return this.listOrganisations();
  }

  async selectOrganisation(id) {
    this.settings.organisation = id && this.organisations.some((entry) => entry.id === id) ? id : null;
    await this.keystore.write('settings', this.settings);
    this.emit('info', this.info());
    return this.listOrganisations();
  }

  async setMemberRole(memberId, role) {
    return this.setMemberSettings(memberId, { role });
  }

  /** Role, attorney status and conflict permissions, each independent of the others. */
  async setMemberSettings(memberId, { role, attorney, conflicts } = {}) {
    const workspace = this.#requireActive();
    const op = { id: randomId(), t: 'member.update', member: memberId };
    if (role !== undefined) op.role = role;
    if (attorney !== undefined) op.attorney = Boolean(attorney);
    if (conflicts !== undefined) op.conflicts = conflicts;
    const [id] = await workspace.submit([op]);
    const [result] = workspace.resultsFor([id]);
    if (result.status === 'ignored') throw new WorkspaceError('not-allowed', MEMBER_REFUSALS[result.reason] || 'That change to the member was not accepted.');
    return workspace.info();
  }

  /**
   * "Go offline" / "Go online" for the active workspace. The choice is kept,
   * so a restart while offline stays offline until the person goes online.
   */
  async setOffline(offline) {
    const workspace = this.#requireActive();
    await workspace.setOffline(offline);
    const record = this.saved.find((entry) => entry.id === workspace.record.id);
    if (record) {
      record.offline = Boolean(offline);
      await this.#persistSaved();
    }
    this.emit('info', this.info());
    return workspace.statusSnapshot();
  }

  async removeMember(memberId) {
    const workspace = this.#requireActive();
    const epoch = await workspace.newEpoch({ excluding: [memberId] });
    await workspace.submit([{ id: randomId(), t: 'member.revoke', member: memberId, epoch: { id: epoch.id, keys: epoch.keys } }]);
    return workspace.info();
  }

  /* Data ------------------------------------------------------------------------------ */

  async submit(ops) {
    const workspace = this.#requireActive();
    const allowed = new Set(['rec.put', 'rec.del', 'doc.update', 'file.add', 'campaign.include', 'campaign.exclude', 'conflict.dismiss', 'perm.request', 'perm.answer', 'perm.decide']);
    for (const op of ops) {
      if (!allowed.has(op?.t)) throw new WorkspaceError('invalid', `Operation ${op?.t} cannot be sent this way.`);
    }
    const ids = await workspace.submit(ops);
    return workspace.resultsFor(ids);
  }

  activeOrThrow() {
    return this.#requireActive();
  }
}

/** The main password and up to four more, as the set joining needs. */
function checkedPasswords(password, extra = []) {
  const extras = (Array.isArray(extra) ? extra : []).map((entry) => String(entry ?? '')).filter((entry) => entry.length);
  if (String(password || '').length < 8) throw new WorkspaceError('weak-password', 'Use a password of at least 8 characters.');
  if (extras.some((entry) => entry.length < 4)) throw new WorkspaceError('weak-password', 'Each additional password needs at least 4 characters.');
  const set = crypto.passwordSet([password, ...extras]);
  if (set.length !== 1 + extras.length) throw new WorkspaceError('invalid', 'The passwords must all be different.');
  if (set.length > crypto.MAX_PASSWORDS) throw new WorkspaceError('invalid', `A workspace has at most ${crypto.MAX_PASSWORDS} passwords.`);
  return set;
}

function sameOrganisationName(a, b) {
  return Boolean(a && b) && crypto.normalizeWorkspaceName(a) === crypto.normalizeWorkspaceName(b);
}
