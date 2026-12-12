/**
 * The workspace reducer: applies one shared operation to the workspace's
 * database view. It runs inside Autobase's `apply` on every device, in the
 * same order everywhere, so it must be deterministic: it reads only the
 * view and the operation (never the clock, randomness or local state).
 *
 * Collaboration principle: non-conflicting changes merge automatically;
 * conflicting changes wait for a person to decide.
 *
 * Every field of a record ("path", see model.js) is a multi-value register.
 * An operation says, for each path it sets, which earlier writes its author
 * had seen (`base`). A write replaces the writes it saw; writes it had not
 * seen stay beside it. One remaining value (or several equal ones) is the
 * merged value; different remaining values are a conflict, kept until
 * someone chooses, which is itself an ordinary write that has seen them all.
 * Deletions work the same way at record level: a deletion that had seen
 * every change to the record applies; one that missed someone's edit waits
 * for a decision between deleting and keeping the edited record.
 *
 * Permissions are checked here too (lib/collab/permissions.js). A change its
 * author was not allowed to make is not thrown away: it is *held*, with the
 * author's other held changes, as one permission conflict, until someone
 * entitled to decide grants the author the permission, allows those changes
 * once, or denies them (`perm.decide`). Later changes by the same author
 * that had seen a held change build on what it had seen, so they never clash
 * with it. Changes that could never be allowed (approving or signing in
 * someone else's name, malformed or unshared records) are ignored.
 *
 * Store interface: { get(key), put(key, value), del(key), list(prefix) }.
 */
import { sameValue, OP_ID_PATTERN } from './canonical.js';
import {
  can, CAPABILITIES as C, canManageMember, isIndexerRole, DEFAULT_JOIN_ROLE, DEFAULT_CONFLICTS,
  memberProfile, normalizeRole, isConflictSetting, mayDecide, decisionCapability,
} from './permissions.js';
import { COLLECTIONS, isCollection, isValidPath, pathStrategy, legalChange, recordLabel } from './model.js';
import { base64ToBytes, bytesToBase64 } from './canonical.js';
import { producedRanges, deletedRanges, hadSeen, collision, mergeUpdates } from './doc-merge.js';

export const KEYS = Object.freeze({
  workspace: 'ws/config',
  credentials: 'ws/credentials',
  member: (id) => `members/${id}`,
  writer: (key) => `writers/${key}`,
  campaign: (id) => `campaigns/${id}`,
  record: (collection, id) => `rec/${collection}/${id}`,
  conflict: (id) => `conflicts/${id}`,
  doc: (id) => `docs/${id}`,
  docState: (id) => `docstate/${id}`,
  docUpdate: (id, seq) => `docupd/${id}/${String(seq).padStart(12, '0')}`,
  docOp: (id, seq) => `docops/${id}/${String(seq).padStart(12, '0')}`,
  file: (id) => `files/${id}`,
  approval: (at, id) => `approvals/${at}/${id}`,
  activity: (at, id) => `activity/${at}/${id}`,
  op: (id) => `ops/${id}`,
  epochKey: (epoch, member) => `epochs/${epoch}/${member}`,
  held: (member, seq) => `held/${member}/${String(seq).padStart(12, '0')}`,
  heldIndex: (opId) => `heldidx/${opId}`,
  heldRecord: (member, collection, id) => `heldrec/${member}/${collection}/${id}`,
  heldSeq: 'ws/heldseq',
  request: (id) => `requests/${id}`,
  joinRequest: (member) => `joinreq/${member}`,
});

const MEMBER_ID = /^[0-9a-f]{64}$/;
const RECORD_ID = /^[\w.:@\-]{1,200}$/;
const DOC_WINDOW = 200;
const DOC_COMPACT_EVERY = 100;
const MAX_CANDIDATES = 8;
const MAX_HELD_LISTED = 60;
const MAX_DECIDED = 2000;
const MAX_JOIN_REQUESTS = 50;
const MAX_PASSWORDS = 5;

const sortedUnique = (values) => [...new Set(values)].sort();

/**
 * Applies one operation. `context`: { writer: hex key of the Autobase
 * writer that appended it, isBootstrap: whether that is the workspace's
 * first writer, host: { addWriter(key, { indexer }), removeWriter(key) } }.
 * Returns { status: 'applied'|'ignored', reason?, touched: Set<string> }.
 */
export async function applyOperation(store, op, context = {}) {
  const touched = new Set();
  const view = trackingStore(store, touched);
  const outcome = (status, reason = null) => ({ status, reason, touched });

  if (!op || typeof op !== 'object' || !OP_ID_PATTERN.test(op.id || '')) return outcome('ignored', 'malformed');
  if (!MEMBER_ID.test(op.by || '')) return outcome('ignored', 'no author');
  if (await view.get(KEYS.op(op.id))) return outcome('ignored', 'duplicate');
  const at = typeof op.ts === 'string' ? op.ts.slice(0, 32) : '';

  const workspace = await view.get(KEYS.workspace);
  if (op.t === 'ws.genesis') {
    if (workspace || !context.isBootstrap) return outcome('ignored', 'genesis');
    await genesis(view, op, context, at);
    await view.put(KEYS.op(op.id), 1);
    return outcome('applied');
  }
  if (!workspace) return outcome('ignored', 'no workspace');
  if (workspace.dissolvedAt) return outcome('ignored', 'workspace dissolved');

  const member = await view.get(KEYS.member(op.by));
  if (!member || member.revoked) return outcome('ignored', 'not a member');
  if (context.writer && !member.writers.includes(context.writer)) return outcome('ignored', 'writer not linked to author');

  const handler = HANDLERS[op.t];
  if (!handler) return outcome('ignored', 'unknown operation');
  const reason = await handler(view, op, { ...context, workspace, member, at });
  if (reason && typeof reason === 'object' && reason.held) {
    await hold(view, op, at, reason);
    await view.put(KEYS.op(op.id), 'h');
    return { ...outcome('held', 'needs permission'), needs: reason.held };
  }
  if (reason) return outcome('ignored', reason);
  await view.put(KEYS.op(op.id), 1);
  await pruneActivity(view, workspace, at, op.id);
  return outcome('applied');
}

/** Whether the author may do something: their own permissions, or a one-time authorisation of this change. */
function allowed(context, capability) {
  return can(context.member, capability) || Boolean(context.authorised?.has(capability));
}

const uniqueList = (values) => [...new Set(values.filter((value) => value !== undefined && value !== null))];

function trackingStore(store, touched) {
  return {
    get: (key) => store.get(key),
    list: (prefix, options) => store.list(prefix, options),
    put: async (key, value) => { touched.add(key); await store.put(key, value); },
    del: async (key) => { touched.add(key); await store.del(key); },
  };
}

async function activity(view, op, at, entry) {
  await view.put(KEYS.activity(at || '0', op.id), { by: op.by, at, ...entry });
}

/* Workspace and membership ------------------------------------------------- */

async function genesis(view, op, context, at) {
  const name = cleanText(op.name, 120) || 'Workspace';
  await view.put(KEYS.workspace, {
    name,
    createdAt: at,
    createdBy: op.by,
    defaultRole: joinRole(op.defaultRole),
    admitBy: op.admitBy === 'managers' ? 'managers' : 'members',
    retentionDays: clampRetention(op.retentionDays),
    epoch: op.epoch?.id || null,
    needsRekey: false,
    ...joinSettings(op, op.credentials ? sanitizeCredentials(op.credentials, op, at) : null, {}),
  });
  if (op.credentials) await view.put(KEYS.credentials, sanitizeCredentials(op.credentials, op, at));
  await view.put(KEYS.member(op.by), {
    id: op.by,
    role: 'owner',
    attorney: false,
    conflicts: DEFAULT_CONFLICTS,
    name: cleanText(op.displayName, 80) || 'Owner',
    boxKey: cleanKey(op.boxKey),
    writers: [context.writer].filter(Boolean),
    joinedAt: at,
    addedBy: op.by,
    revoked: false,
  });
  if (context.writer) await view.put(KEYS.writer(context.writer), op.by);
  await storeEpochKeys(view, op.epoch);
  await activity(view, op, at, { kind: 'workspace.created', text: name });
}

function sanitizeCredentials(credentials, op, at) {
  return {
    topic: cleanKey(credentials.topic),
    // Version 2 (extra passwords, organisations, hidden workspaces) also
    // gives the topic a hidden workspace waits on.
    kdf: credentials.kdf === 'v2' ? 'v2' : null,
    hiddenTopic: credentials.kdf === 'v2' ? cleanKey(credentials.hiddenTopic) : null,
    prs: typeof credentials.prs === 'string' ? credentials.prs.slice(0, 128) : null,
    changedBy: op.by,
    changedAt: at,
  };
}

/**
 * How people join (the Security settings), from a genesis or ws.config
 * operation over the current settings:
 *   admission      'approval': newcomers wait, holding no keys, until an owner
 *                  or administrator admits them ("Provisional"); 'open': they
 *                  join straight away with the default role. Workspaces from
 *                  before this setting existed are 'open', as they were.
 *   joinsOpen      false: members stop answering join attempts at all.
 *   hidden         members wait only on the topic derived from every secret.
 *   organisation   the name of the organisation whose key joining requires,
 *                  or null; changes only with new credentials (the key is
 *                  part of the join secret, not stored here).
 *   passwords      how many passwords joining takes (also only with new credentials).
 */
function joinSettings(op, credentials, current) {
  const next = {};
  if (op.t === 'ws.genesis' || op.admission !== undefined) next.admission = op.admission === 'approval' ? 'approval' : 'open';
  if (op.t === 'ws.genesis' || op.joinsOpen !== undefined) next.joinsOpen = op.joinsOpen !== false;
  const topicKnown = Boolean((credentials || current.credentials)?.hiddenTopic);
  if (op.t === 'ws.genesis' || op.hidden !== undefined) next.hidden = Boolean(op.hidden) && topicKnown;
  if (credentials) {
    next.organisation = credentials.kdf === 'v2' ? cleanText(op.organisation, 120) || null : null;
    next.passwords = credentials.kdf === 'v2' ? Math.min(MAX_PASSWORDS, Math.max(1, Math.floor(Number(op.passwords) || 1))) : 1;
    // A workspace stays hidden only while its credentials give a hidden topic.
    if (!credentials.hiddenTopic) next.hidden = false;
  }
  return next;
}

async function storeEpochKeys(view, epoch) {
  if (!epoch || typeof epoch.id !== 'string' || !epoch.keys || typeof epoch.keys !== 'object') return [];
  const stored = [];
  for (const [memberId, sealed] of Object.entries(epoch.keys)) {
    if (!MEMBER_ID.test(memberId) || typeof sealed !== 'string') continue;
    await view.put(KEYS.epochKey(epoch.id, memberId), sealed.slice(0, 512));
    stored.push(memberId);
  }
  return stored;
}

async function activeMembers(view) {
  return (await view.list('members/')).map((entry) => entry.value).filter((member) => member && !member.revoked);
}

async function ownerCount(view) {
  return (await activeMembers(view)).filter((member) => normalizeRole(member.role) === 'owner').length;
}

/** The role new members join with: never owner; the old "attorney" role joins as editor. */
function joinRole(role) {
  const normalized = normalizeRole(role);
  return normalized && normalized !== 'owner' ? normalized : DEFAULT_JOIN_ROLE;
}

export function voluntarilyLeft(member) {
  return Boolean(member?.revoked && member.revokedBy === member.id && member.revokedReason !== 'dissolved');
}

async function memberAdd(view, op, { workspace, member, at, host }) {
  if (!MEMBER_ID.test(op.member || '') || !cleanKey(op.writer)) return 'invalid member';
  const previous = await view.get(KEYS.member(op.member));
  const returning = voluntarilyLeft(previous);
  if (previous?.revoked && !returning) return 'member was removed';
  const existing = returning ? null : previous;
  // A new member joins with the workspace's default role unless someone
  // who manages members chose another. Linking an active member's device keeps its role.
  const defaultRole = joinRole(workspace.defaultRole);
  const role = existing ? memberProfile(existing).role : (normalizeRole(op.role) || defaultRole);
  const mayAdmit = can(member, C.ADMIT) && (workspace.admitBy !== 'managers' || can(member, C.MANAGE_MEMBERS));
  const managing = can(member, C.MANAGE_MEMBERS) && canManageMember(member, role);
  const writer = cleanKey(op.writer);
  // Admission on approval: someone new is added only by an owner or
  // administrator admitting their request, with the device it named.
  const request = !existing && workspace.admission === 'approval' ? await view.get(KEYS.joinRequest(op.member)) : null;
  if (!existing && workspace.admission === 'approval') {
    if (!request || request.status !== 'open') return 'no join request';
    if (!managing) return 'not allowed to add members';
    if (request.writer !== writer || (request.boxKey && request.boxKey !== cleanKey(op.boxKey))) return 'not the requesting device';
  }
  const admittingByPassword = mayAdmit && (existing || (workspace.admission !== 'approval' && role === defaultRole));
  if (!admittingByPassword && !managing) return 'not allowed to add members';
  const owner = await view.get(KEYS.writer(writer));
  if (owner && (owner !== op.member || !existing?.writers.includes(writer))) return 'writer already used';
  const record = existing
    ? { ...existing, writers: sortedUnique([...existing.writers, writer]), boxKey: cleanKey(op.boxKey) || existing.boxKey }
    : {
        id: op.member,
        role,
        attorney: managing ? Boolean(op.attorney) || op.role === 'attorney' : false,
        conflicts: managing && isConflictSetting(op.conflicts) ? op.conflicts : DEFAULT_CONFLICTS,
        name: cleanText(op.displayName, 80) || 'Member',
        boxKey: cleanKey(op.boxKey),
        writers: [writer],
        joinedAt: at,
        addedBy: op.by,
        revoked: false,
      };
  if (returning) {
    for (const entry of await view.list(`held/${op.member}/`)) {
      await releaseHeld(view, { ...entry.value, key: entry.key }, { tombstone: true });
    }
    await syncPermissionConflict(view, op.member, at);
    for (const entry of await view.list('requests/')) {
      if (entry.value?.by === op.member && entry.value.status === 'open') {
        await view.put(entry.key, { ...entry.value, status: 'replaced', decidedAt: at });
      }
    }
  }
  await view.put(KEYS.member(op.member), record);
  await view.put(KEYS.writer(writer), op.member);
  if (op.epochs && typeof op.epochs === 'object') {
    for (const [epochId, sealed] of Object.entries(op.epochs)) {
      if (typeof sealed === 'string') await view.put(KEYS.epochKey(epochId, op.member), sealed.slice(0, 512));
    }
  }
  await host?.addWriter?.(writer, { indexer: isIndexerRole(record.role) });
  if (request) await view.put(KEYS.joinRequest(op.member), { ...request, status: 'admitted', decidedBy: op.by, decidedAt: at, role: record.role });
  await activity(view, op, at, existing
    ? { kind: 'member.device', member: op.member, text: record.name }
    : { kind: request ? 'member.admitted' : 'member.joined', member: op.member, text: record.name, role: request ? record.role : undefined });
  return null;
}

/**
 * Someone gave the right name and password(s) to a workspace that admits on
 * approval: the member whose device answered records their request (who
 * they are, the device that would write for them, the key their keys are
 * sealed to). They hold nothing of the workspace until an owner or
 * administrator admits them (`member.add`) or declines (`join.decline`).
 */
async function joinRequest(view, op, { workspace, member, at }) {
  if (!can(member, C.ADMIT) || (workspace.admitBy === 'managers' && !can(member, C.MANAGE_MEMBERS))) return 'not allowed';
  if (workspace.admission !== 'approval') return 'not on approval';
  const writer = cleanKey(op.writer);
  const boxKey = cleanKey(op.boxKey);
  if (!MEMBER_ID.test(op.member || '') || !writer || !boxKey) return 'invalid request';
  const existing = await view.get(KEYS.member(op.member));
  if (existing && !voluntarilyLeft(existing)) return existing.revoked ? 'member was removed' : 'already a member';
  const previous = await view.get(KEYS.joinRequest(op.member));
  if (previous?.status === 'declined') return 'declined';
  if (!previous || previous.status !== 'open') {
    const open = (await view.list('joinreq/')).filter((entry) => entry.value?.status === 'open').length;
    if (open >= MAX_JOIN_REQUESTS) return 'too many requests';
  }
  const owner = await view.get(KEYS.writer(writer));
  if (owner) return 'writer belongs to someone else';
  const name = cleanText(op.displayName, 80) || 'Member';
  await view.put(KEYS.joinRequest(op.member), {
    member: op.member,
    writer,
    boxKey,
    name,
    status: 'open',
    requestedAt: previous?.status === 'open' ? previous.requestedAt : at,
    askedAt: at,
    via: op.by,
  });
  if (previous?.status !== 'open') await activity(view, op, at, { kind: 'member.requested', member: op.member, text: name });
  return null;
}

/** An owner or administrator turns a join request down; that device's requests stay declined. */
async function joinDecline(view, op, { member, at }) {
  if (!can(member, C.MANAGE_MEMBERS)) return 'not allowed';
  const request = await view.get(KEYS.joinRequest(op.member));
  if (!request || request.status !== 'open') return 'nothing to decide';
  await view.put(KEYS.joinRequest(op.member), { ...request, status: 'declined', decidedBy: op.by, decidedAt: at });
  await activity(view, op, at, { kind: 'member.declined', member: op.member, text: request.name });
  return null;
}

/**
 * Changes a member's role, attorney status or conflict permissions. Each is
 * independent: changing attorney status or conflict permissions never
 * changes the role. Needs the authority to manage that member (and, for a
 * new role, to give it). Returns a reason it was refused, or null.
 */
async function changeMemberSettings(view, op, { member: actor, at, host }, target, settings) {
  if (!target || target.revoked) return 'no such member';
  const current = memberProfile(target);
  const next = { ...current };
  if (settings.role !== undefined && settings.role !== null) {
    const role = normalizeRole(settings.role);
    if (!role) return 'invalid role';
    next.role = role;
    // An older device giving the old "attorney" role means an attorney editor.
    if (settings.role === 'attorney') next.attorney = true;
  }
  if (settings.attorney !== undefined && settings.attorney !== null) next.attorney = Boolean(settings.attorney);
  if (settings.conflicts !== undefined && settings.conflicts !== null) {
    if (!isConflictSetting(settings.conflicts)) return 'invalid conflict setting';
    next.conflicts = settings.conflicts;
  }
  if (!canManageMember(actor, current)) return 'not allowed';
  if (next.role !== current.role && !canManageMember(actor, next.role)) return 'not allowed';
  if (current.role === 'owner' && next.role !== 'owner' && await ownerCount(view) <= 1) return 'last owner';
  await view.put(KEYS.member(target.id), { ...target, role: next.role, attorney: next.attorney, conflicts: next.conflicts });
  if (isIndexerRole(next.role) && !isIndexerRole(current.role)) {
    for (const writer of target.writers) {
      try {
        await host?.addWriter?.(writer, { indexer: true });
      } catch {
        // Stays a writer; only confirming the shared order is affected.
      }
    }
  }
  const shown = {
    role: next.role !== current.role ? next.role : undefined,
    attorney: next.attorney !== current.attorney ? next.attorney : undefined,
    conflicts: next.conflicts !== current.conflicts ? next.conflicts : undefined,
  };
  if (Object.values(shown).some((value) => value !== undefined)) {
    await activity(view, op, at, shown.role !== undefined && shown.attorney === undefined && shown.conflicts === undefined
      ? { kind: 'member.role', member: target.id, text: next.role }
      : { kind: 'member.settings', member: target.id, ...shown });
  }
  return null;
}

/** `member.role` (older devices) and `member.update`: { member, role?, attorney?, conflicts? }. */
async function memberUpdate(view, op, context) {
  const target = await view.get(KEYS.member(op.member));
  if (!target || target.revoked) return 'no such member';
  if (op.t === 'member.role' && !normalizeRole(op.role)) return 'invalid role';
  return changeMemberSettings(view, op, context, target, { role: op.role, attorney: op.attorney, conflicts: op.conflicts });
}

async function revoke(view, op, { workspace, at, host }, target, kind) {
  if (normalizeRole(target.role) === 'owner' && await ownerCount(view) <= 1) return 'last owner';
  await view.put(KEYS.member(target.id), { ...target, revoked: true, revokedAt: at, revokedBy: op.by });
  for (const writer of target.writers) {
    try {
      await host?.removeWriter?.(writer);
    } catch {
      // Autobase refuses to remove its last indexer; the membership record
      // still marks them removed, and their operations are ignored.
    }
  }
  await rekeyFromOp(view, op, workspace, true);
  await activity(view, op, at, { kind, member: target.id, text: target.name });
  return null;
}

async function memberRevoke(view, op, context) {
  const target = await view.get(KEYS.member(op.member));
  if (!target || target.revoked) return 'no such member';
  if (op.member === op.by) return 'use leave';
  if (!canManageMember(context.member, target)) return 'not allowed';
  return revoke(view, op, context, target, 'member.removed');
}

async function memberLeave(view, op, context) {
  const reason = await revoke(view, op, context, context.member, 'member.left');
  if (!reason) await view.del(KEYS.joinRequest(context.member.id));
  return reason;
}

async function dissolveWorkspace(view, op, { workspace, member, at }) {
  if (normalizeRole(member.role) !== 'owner') return 'not allowed';
  await view.put(KEYS.workspace, { ...workspace, dissolvedAt: at || '0', joinsOpen: false, needsRekey: false });
  for (const target of await activeMembers(view)) {
    // Keep the writers in Autobase so disconnected members can replicate
    // the final operation. The dissolved flag blocks any later writes.
    await view.put(KEYS.member(target.id), { ...target, revoked: true, revokedAt: at, revokedBy: op.by, revokedReason: 'dissolved' });
  }
  await activity(view, op, at, { kind: 'workspace.dissolved' });
  return null;
}

async function memberName(view, op, { member, at }) {
  const name = cleanText(op.displayName, 80);
  if (!name) return 'empty name';
  if (name === member.name) return null;
  await view.put(KEYS.member(member.id), { ...member, name });
  await activity(view, op, at, { kind: 'member.renamed', member: member.id, text: name, previous: member.name });
  return null;
}

/**
 * New encryption keys: `op.epoch = { id, keys: { memberId: sealed } }`. If
 * any current member was left out (for example two people removed members
 * at once), the workspace asks for another key change.
 */
async function rekeyFromOp(view, op, workspace, membershipChanged) {
  const latest = await view.get(KEYS.workspace);
  if (!op.epoch?.id) {
    if (membershipChanged) await view.put(KEYS.workspace, { ...latest, needsRekey: true });
    return;
  }
  const covered = new Set(await storeEpochKeys(view, op.epoch));
  const members = await activeMembers(view);
  const complete = members.every((entry) => covered.has(entry.id));
  // Keys sealed for members who have since been removed are discarded.
  for (const memberId of covered) {
    const entry = await view.get(KEYS.member(memberId));
    if (!entry || entry.revoked) await view.del(KEYS.epochKey(op.epoch.id, memberId));
  }
  await view.put(KEYS.workspace, { ...latest, epoch: op.epoch.id, needsRekey: !complete });
}

async function wsRekey(view, op, { workspace, member }) {
  if (!can(member, C.MANAGE_MEMBERS)) return 'not allowed';
  await rekeyFromOp(view, op, workspace, false);
  return null;
}

async function wsConfig(view, op, { workspace, member, at }) {
  if (!can(member, C.MANAGE_WORKSPACE)) return 'not allowed';
  const next = { ...workspace };
  const changes = [];
  if (op.name !== undefined) {
    const name = cleanText(op.name, 120);
    if (name && name !== workspace.name) { next.name = name; changes.push('name'); }
  }
  if (op.defaultRole !== undefined && normalizeRole(op.defaultRole) && normalizeRole(op.defaultRole) !== 'owner') { next.defaultRole = joinRole(op.defaultRole); changes.push('defaultRole'); }
  if (op.admitBy !== undefined) { next.admitBy = op.admitBy === 'managers' ? 'managers' : 'members'; changes.push('admitBy'); }
  if (op.retentionDays !== undefined) { next.retentionDays = clampRetention(op.retentionDays); changes.push('retention'); }
  const credentials = op.credentials ? sanitizeCredentials(op.credentials, op, at) : null;
  if ((op.organisation !== undefined || op.passwords !== undefined) && !credentials) return 'needs new credentials';
  if (op.hidden && !(credentials || await view.get(KEYS.credentials))?.hiddenTopic) return 'needs new credentials';
  const security = joinSettings(op, credentials, { credentials: await view.get(KEYS.credentials) });
  for (const [key, value] of Object.entries(security)) {
    if (workspace[key] !== value) changes.push(key);
    next[key] = value;
  }
  await view.put(KEYS.workspace, next);
  if (credentials) {
    await view.put(KEYS.credentials, credentials);
    changes.push('credentials');
  }
  if (changes.length) await activity(view, op, at, { kind: 'workspace.changed', text: changes.join(','), name: next.name });
  return null;
}

/* Campaigns ---------------------------------------------------------------- */

async function campaignInclude(view, op, { member, at }) {
  if (!can(member, C.MANAGE_CAMPAIGNS)) return 'not allowed';
  if (!RECORD_ID.test(op.campaign || '')) return 'invalid campaign';
  const existing = await view.get(KEYS.campaign(op.campaign));
  await view.put(KEYS.campaign(op.campaign), {
    id: op.campaign,
    included: true,
    title: cleanText(op.title, 160) || existing?.title || '',
    by: op.by,
    at,
    firstIncludedAt: existing?.firstIncludedAt || at,
  });
  await activity(view, op, at, { kind: 'campaign.included', cid: op.campaign, text: cleanText(op.title, 160) });
  return null;
}

async function campaignExclude(view, op, { member, at }) {
  if (!can(member, C.MANAGE_CAMPAIGNS)) return 'not allowed';
  const existing = await view.get(KEYS.campaign(op.campaign));
  if (!existing?.included) return 'not included';
  await view.put(KEYS.campaign(op.campaign), { ...existing, included: false, by: op.by, at });
  await activity(view, op, at, { kind: 'campaign.excluded', cid: op.campaign, text: existing.title });
  return null;
}

async function campaignIncluded(view, campaignId) {
  if (!campaignId) return false;
  return Boolean((await view.get(KEYS.campaign(campaignId)))?.included);
}

/* Records ------------------------------------------------------------------ */

function emptyRecord(op, at) {
  return { c: op.coll, i: op.rid, cid: op.cid, h: [], p: {}, o: {}, del: null, pend: null, cb: op.by, ca: at };
}

function headValue(head) {
  return head.length > 1 ? head[1] : undefined;
}

/** The values a path holds now, one per head (several while in conflict). */
function heldValues(state, path) {
  return (state?.p?.[path] || []).map(headValue);
}

/**
 * The writes a list of seen operations stands for. A change the author made
 * earlier that is being held for permission is not in the shared record, so
 * a later change of theirs that had seen it stands on what *that* change had
 * seen (and makes it obsolete for that path). `supersede` collects the held
 * changes and paths made obsolete this way.
 */
async function expandBase(view, author, ids, path, supersede) {
  if (!Array.isArray(ids)) return [];
  const out = [];
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const index = await view.get(KEYS.heldIndex(id));
    if (!index || index.member !== author) {
      out.push(id);
      continue;
    }
    const inner = path === null ? index.rbase : index.bases?.[path];
    if (!Array.isArray(inner)) {
      out.push(id);
      continue;
    }
    out.push(...inner);
    if (index.key && path !== null) supersede.push([index.key, path]);
  }
  return sortedUnique(out);
}

async function markSuperseded(view, supersede) {
  const byKey = new Map();
  for (const [key, path] of supersede) {
    if (!byKey.has(key)) byKey.set(key, new Set());
    byKey.get(key).add(path);
  }
  for (const [key, paths] of byKey) {
    const entry = await view.get(key);
    if (!entry) continue;
    await view.put(key, { ...entry, superseded: sortedUnique([...(entry.superseded || []), ...paths]) });
  }
}

/** Whether a path is in conflict: two or more different values that need a decision. */
function inConflict(state, path) {
  if (!state || state.del || pathStrategy(state.c, path) === 'latest') return false;
  return distinctHeads(state.p[path] || []).length > 1;
}

/**
 * Whether a write only chooses between versions already there: every path
 * it sets is in conflict, it takes one of the existing values (or removal
 * where one version removed it), and it replaces all of them.
 */
function isSelection(state, set) {
  for (const [path, entry] of Object.entries(set)) {
    if (!inConflict(state, path)) return false;
    const heads = state.p[path];
    const base = new Set(Array.isArray(entry?.base) ? entry.base : []);
    if (!heads.every((head) => base.has(head[0]))) return false;
    const value = entry?.v;
    if (!heads.some((head) => sameValue(headValue(head), value) || (headValue(head) === undefined && value === undefined))) return false;
  }
  return true;
}

/**
 * Checks a change against the author's permissions. Returns null when it
 * may be applied, a string reason when it must be ignored, or { held }
 * listing what the author lacks when it should be held for authorisation.
 * A change that decides a conflict (`closes`) is a decision, governed by
 * the author's conflict permissions: never held, only allowed or refused.
 */
function checkChange(context, needs, { closes = false, selection = false } = {}) {
  const missing = uniqueList(needs).filter((need) => !allowed(context, need));
  if (closes) {
    const profile = memberProfile(context.member);
    if (profile.conflicts === 'none' && !context.authorised) return 'not allowed to decide conflicts';
    if (!missing.length) return null;
    if (profile.conflicts === 'full' && selection) return null;
    // Choosing an approval or signature an attorney already gave needs the
    // authority to record approvals, not to be that attorney.
    if (selection && missing.every((need) => allowed(context, decisionCapability(need)))) return null;
    return 'not allowed to decide this conflict';
  }
  return missing.length ? { held: missing } : null;
}

/** Distinct values among a path's heads (removed counts as a value). */
function distinctHeads(heads) {
  const groups = [];
  for (const head of heads) {
    const value = headValue(head);
    const group = groups.find((entry) => sameValue(entry.value, value) || (entry.value === undefined && value === undefined));
    if (group) group.heads.push(head);
    else groups.push({ value, heads: [head] });
  }
  return groups;
}

function pruneAuthors(state) {
  const used = new Set(state.h.map((head) => head[0]));
  for (const heads of Object.values(state.p)) for (const head of heads) used.add(head[0]);
  if (state.del) used.add(state.del[0]);
  if (state.pend) used.add(state.pend[0]);
  for (const opId of Object.keys(state.o)) if (!used.has(opId)) delete state.o[opId];
}

function conflictId(kind, collection, recordId, path = '') {
  return `${kind}:${collection}:${recordId}${path ? `:${path}` : ''}`;
}

async function syncFieldConflict(view, state, path, at) {
  const id = conflictId('field', state.c, state.i, path);
  const heads = state.p[path] || [];
  const groups = distinctHeads(heads);
  const strategy = pathStrategy(state.c, path);
  const existing = await view.get(KEYS.conflict(id));
  if (groups.length <= 1 || strategy === 'latest' || state.del) {
    if (existing) {
      await view.del(KEYS.conflict(id));
      return 'resolved';
    }
    return null;
  }
  await view.put(KEYS.conflict(id), {
    id,
    kind: 'field',
    coll: state.c,
    rid: state.i,
    cid: state.cid,
    path,
    since: existing?.since || at,
    candidates: groups.slice(0, MAX_CANDIDATES).map((group) => {
      const head = group.heads[group.heads.length - 1];
      const [by, when] = state.o[head[0]] || [];
      return { ops: group.heads.map((entry) => entry[0]), value: group.value, removed: group.value === undefined, by, at: when };
    }),
  });
  return existing ? null : 'opened';
}

async function syncDeleteConflict(view, state, at) {
  const id = conflictId('delete', state.c, state.i);
  const existing = await view.get(KEYS.conflict(id));
  if (!state.pend) {
    if (existing) {
      await view.del(KEYS.conflict(id));
      return 'resolved';
    }
    return null;
  }
  const edits = state.h.filter((head) => head[1] === 'p').map((head) => head[0]);
  const editors = edits.map((opId) => state.o[opId]).filter(Boolean);
  await view.put(KEYS.conflict(id), {
    id,
    kind: 'delete',
    coll: state.c,
    rid: state.i,
    cid: state.cid,
    since: existing?.since || at,
    candidates: [
      { choice: 'delete', ops: [state.pend[0]], by: state.pend[1], at: state.pend[2] },
      { choice: 'keep', ops: edits, by: editors.at(-1)?.[0], at: editors.at(-1)?.[1] },
    ],
  });
  return existing ? null : 'opened';
}

async function recordPut(view, op, context) {
  const { at } = context;
  if (!isCollection(op.coll) || !RECORD_ID.test(op.rid || '')) return 'invalid record';
  if (op.coll === 'campaigns' && op.rid !== op.cid) return 'campaign mismatch';
  if (!await campaignIncluded(view, op.cid)) return 'campaign not shared';
  const raw = op.set && typeof op.set === 'object' ? op.set : {};
  if (Object.keys(raw).some((path) => !isValidPath(path))) return 'invalid path';

  const key = KEYS.record(op.coll, op.rid);
  const previous = await view.get(key);
  // See through the author's own held changes (expandBase).
  const supersede = [];
  const rbaseList = await expandBase(view, op.by, op.rbase, null, supersede);
  const set = {};
  for (const [path, entry] of Object.entries(raw)) {
    // A held change being applied now skips paths a later change of its
    // author's already replaced.
    if (context.skipPaths?.has(path)) continue;
    set[path] = { ...(entry || {}), base: await expandBase(view, op.by, entry?.base, path, supersede) };
  }
  if (context.reapply && !Object.keys(set).length && Object.keys(raw).length) return 'superseded';

  // What the change needs. Read before the record changes below.
  const needs = [C.EDIT];
  const legalPaths = [];
  const actions = [];
  for (const path of Object.keys(set)) {
    const change = legalChange(op.coll, path, set[path].v, heldValues(previous, path), op.by);
    if (!change) continue;
    if (change.impersonation) return 'cannot approve or sign for someone else';
    needs.push(...change.needs);
    legalPaths.push(path);
    if (!actions.includes(change.action)) actions.push(change.action);
  }
  const rbase = new Set(rbaseList);
  const closesField = Object.keys(set).some((path) => {
    if (!inConflict(previous, path)) return false;
    const base = new Set(set[path].base);
    const remaining = (previous.p[path] || []).filter((head) => !base.has(head[0]));
    return distinctHeads([...remaining, set[path].v === undefined ? ['new'] : ['new', set[path].v]]).length <= 1;
  });
  const closesDelete = Boolean(previous?.pend && rbase.has(previous.pend[0]));
  const verdict = checkChange(context, needs, {
    closes: closesField || closesDelete,
    selection: isSelection(previous, set),
  });
  if (verdict && typeof verdict === 'object') {
    return { ...verdict, actions, rbase: rbaseList, bases: Object.fromEntries(Object.entries(set).map(([path, entry]) => [path, entry.base])) };
  }
  if (verdict) return verdict;

  const state = previous || emptyRecord(op, at);
  if (state.cid !== op.cid) {
    if (await campaignIncluded(view, state.cid)) state.cid = op.cid;
    else return 'record belongs to another campaign';
  }
  let deleteNote = null;

  if (state.del) {
    if (rbase.has(state.del[0])) {
      // Re-created by someone who saw the deletion.
      state.del = null;
    } else {
      // Edited by someone who had not seen the deletion: keep the edited
      // record and ask whether the deletion should still apply.
      state.pend = state.del;
      state.del = null;
      deleteNote = 'reopened';
    }
  }
  if (state.pend && rbase.has(state.pend[0])) state.pend = null;

  state.o[op.id] = [op.by, at];
  state.h = state.h.filter((head) => !rbase.has(head[0])).concat([[op.id, 'p']]);
  const conflictChanges = [];
  for (const [path, entry] of Object.entries(set)) {
    const base = new Set(entry.base);
    const next = (state.p[path] || []).filter((head) => !base.has(head[0]));
    next.push(entry.v === undefined ? [op.id] : [op.id, entry.v]);
    state.p[path] = next;
    if (pathStrategy(op.coll, path) === 'latest') {
      // Keep only the latest value; it never needs a decision.
      const latest = next.reduce((best, head) => (best === null || String(headValue(head) ?? '') > String(headValue(best) ?? '') ? head : best), null);
      state.p[path] = [latest];
    }
  }
  // Paths dropped above may still have open conflicts.
  for (const path of Object.keys(set)) {
    const change = await syncFieldConflict(view, state, path, at);
    if (change) conflictChanges.push(change);
  }
  await syncDeleteConflict(view, state, at);
  state.ua = at;
  state.ub = op.by;
  pruneAuthors(state);
  await view.put(key, state);
  await markSuperseded(view, supersede);

  for (const path of legalPaths) {
    const value = set[path]?.v;
    await view.put(KEYS.approval(at || '0', `${op.id}-${path}`), {
      op: op.id, by: op.by, at, coll: op.coll, rid: op.rid, cid: op.cid, path,
      fingerprint: value && typeof value === 'object' ? value.fingerprint || null : null,
      kind: value && typeof value === 'object' ? value.kind || 'recorded' : null,
      cleared: value === undefined || value === null,
      authorised: context.authorised ? context.decidedBy || null : undefined,
    });
  }
  await activity(view, op, at, {
    kind: op.resolves ? 'conflict.resolved' : previous ? 'record.changed' : 'record.created',
    coll: op.coll, rid: op.rid, cid: op.cid, text: recordLabel(op.coll, flatValues(state)), n: Object.keys(set).length,
    conflicts: conflictChanges.filter((change) => change === 'opened').length + (deleteNote ? 1 : 0),
    legal: legalPaths.length ? legalPaths : undefined,
    authorisedBy: context.decidedBy || undefined,
  });
  return null;
}

function flatValues(state) {
  const values = {};
  for (const [path, heads] of Object.entries(state.p)) {
    const last = heads[heads.length - 1];
    if (last && last.length > 1) values[path] = last[1];
  }
  return values;
}

async function recordDelete(view, op, context) {
  const { at } = context;
  if (!isCollection(op.coll) || !RECORD_ID.test(op.rid || '')) return 'invalid record';
  const key = KEYS.record(op.coll, op.rid);
  const state = await view.get(key);
  if (!state || state.del) return null;
  if (!await campaignIncluded(view, state.cid)) return 'campaign not shared';
  const supersede = [];
  const rbase = new Set(await expandBase(view, op.by, op.rbase, null, supersede));
  const unseenEdits = state.h.filter((head) => !rbase.has(head[0]) && head[1] === 'p');

  // Deleting a shared campaign needs the authority to manage campaigns;
  // deleting a record that holds an approval or a record of filing needs
  // the authority to clear it. An unapproved submission can be deleted by
  // anyone who may edit.
  const needs = [C.EDIT];
  const actions = [];
  if (op.coll === 'campaigns') {
    needs.push(C.MANAGE_CAMPAIGNS);
    actions.push('delete a shared campaign');
  }
  for (const path of Object.keys(state.p)) {
    const change = legalChange(op.coll, path, undefined, heldValues(state, path), op.by);
    if (!change) continue;
    needs.push(...change.needs);
    if (!actions.includes('delete an approved or filed submission')) actions.push('delete an approved or filed submission');
  }
  // Choosing deletion in a delete conflict is a decision between versions.
  const closes = Boolean(state.pend) && !unseenEdits.length;
  const verdict = checkChange(context, needs, { closes, selection: closes });
  if (verdict && typeof verdict === 'object') return { ...verdict, actions, rbase: [...rbase] };
  if (verdict) return verdict;

  state.o[op.id] = [op.by, at];
  state.h = state.h.filter((head) => !rbase.has(head[0])).concat([[op.id, 'd']]);
  if (unseenEdits.length) {
    state.pend = [op.id, op.by, at];
  } else {
    state.del = [op.id, op.by, at];
    state.pend = null;
  }
  for (const path of Object.keys(state.p)) await syncFieldConflict(view, state, path, at);
  await syncDeleteConflict(view, state, at);
  pruneAuthors(state);
  await view.put(key, state);
  await activity(view, op, at, {
    kind: op.resolves ? 'conflict.resolved' : unseenEdits.length ? 'record.delete-conflict' : 'record.deleted',
    coll: op.coll, rid: op.rid, cid: state.cid, text: recordLabel(op.coll, flatValues(state)),
    authorisedBy: context.decidedBy || undefined,
  });
  return null;
}

/* Documents ---------------------------------------------------------------- */

function cleanSummary(summary) {
  const ids = (list) => (Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id.length <= 80).slice(0, 2000) : []);
  return {
    removed: ids(summary?.removed),
    edited: ids(summary?.edited),
    touched: ids(summary?.touched),
    snapshots: summary?.snapshots && typeof summary.snapshots === 'object' ? summary.snapshots : {},
    places: summary?.places && typeof summary.places === 'object' ? summary.places : {},
    marks: summary?.marks && typeof summary.marks === 'object' ? summary.marks : {},
    attrs: summary?.attrs && typeof summary.attrs === 'object' ? summary.attrs : {},
  };
}

async function docUpdate(view, op, context) {
  const { member, at } = context;
  if (!RECORD_ID.test(op.doc || '') || !await campaignIncluded(view, op.cid)) return 'document not shared';
  // Choosing a version of a passage is an edit as well as a decision: a
  // document update cannot be checked to be only a choice between versions.
  const resolving = op.resolves && String(op.resolves).startsWith(`doc:${op.doc}:`) && await view.get(KEYS.conflict(String(op.resolves)));
  if (resolving && !(mayDecide(member, []) && can(member, C.EDIT))) return 'not allowed to decide conflicts';
  if (!allowed(context, C.EDIT)) return { held: [C.EDIT], actions: ['edit a document'] };
  const docKey = KEYS.doc(op.doc);
  const doc = (await view.get(docKey)) || { cid: op.cid, genesis: null, n: 0, base: 0 };
  if (op.genesis && doc.genesis) {
    // Someone else's copy of this document is already the shared one.
    await activity(view, op, at, { kind: 'document.copy-kept', rid: op.doc, cid: op.cid });
    return null;
  }
  let update;
  try {
    update = op.u ? base64ToBytes(op.u) : new Uint8Array(0);
  } catch {
    return 'malformed update';
  }
  const before = op.sv && typeof op.sv === 'object' ? op.sv : {};
  const summary = cleanSummary(op.sum);
  let produced = {};
  let deleted = {};
  if (update.length) {
    try {
      produced = producedRanges(update);
      deleted = deletedRanges(update);
    } catch {
      return 'malformed update';
    }
  }
  const mine = { op: op.id, by: op.by, at, produced, del: deleted, ...summary };

  const opened = [];
  if (op.resolves) {
    const id = String(op.resolves);
    if (id.startsWith(`doc:${op.doc}:`) && await view.get(KEYS.conflict(id))) await view.del(KEYS.conflict(id));
  } else {
    // Compare with recent changes its author had not seen.
    for (const { value: earlier } of await view.list(`docops/${op.doc}/`)) {
      if (hadSeen(before, earlier.produced)) continue;
      const hit = collision(earlier, mine);
      if (!hit) continue;
      for (const block of hit.blocks.slice(0, 20)) {
        const id = `doc:${op.doc}:${block}`;
        const existing = await view.get(KEYS.conflict(id));
        const candidates = existing?.candidates ? [...existing.candidates] : [];
        for (const side of [earlier, mine]) {
          if (candidates.some((candidate) => candidate.ops.includes(side.op))) continue;
          candidates.push({
            ops: [side.op],
            by: side.by,
            at: side.at,
            removed: side.removed.includes(block) && !side.snapshots?.[block],
            snapshot: side.snapshots?.[block] ?? null,
            place: side.places?.[block] ?? null,
          });
        }
        await view.put(KEYS.conflict(id), {
          id, kind: 'doc', reason: hit.kind, coll: 'documents', rid: op.doc, cid: op.cid, block,
          since: existing?.since || at, candidates: candidates.slice(-MAX_CANDIDATES),
        });
        if (!existing) opened.push(id);
      }
    }
  }

  const seq = doc.n + 1;
  if (update.length) await view.put(KEYS.docUpdate(op.doc, seq), bytesToBase64(update));
  await view.put(KEYS.docOp(op.doc, seq), {
    op: op.id, by: op.by, at, produced, del: deleted,
    removed: summary.removed, edited: summary.edited, touched: summary.touched,
    snapshots: summary.snapshots, places: summary.places, marks: summary.marks, attrs: summary.attrs,
  });
  doc.n = seq;
  if (seq - doc.base >= DOC_COMPACT_EVERY) {
    // Fold the separate updates into the stored state now and then.
    const stateKey = KEYS.docState(op.doc);
    const current = await view.get(stateKey);
    const pending = await view.list(`docupd/${op.doc}/`);
    const merged = mergeUpdates([current ? base64ToBytes(current) : null, ...pending.map((entry) => base64ToBytes(entry.value))]);
    await view.put(stateKey, bytesToBase64(merged));
    for (const entry of pending) await view.del(entry.key);
    doc.base = seq;
  }
  for (const entry of await view.list(`docops/${op.doc}/`, { lt: KEYS.docOp(op.doc, Math.max(0, seq - DOC_WINDOW)) })) await view.del(entry.key);
  if (op.genesis) doc.genesis = { op: op.id, by: op.by, at };
  doc.cid = op.cid;
  doc.ua = at;
  doc.ub = op.by;
  doc.rev = op.id;
  await view.put(docKey, doc);
  await activity(view, op, at, {
    kind: op.resolves ? 'conflict.resolved' : op.genesis ? 'document.shared' : 'document.edited',
    coll: 'documents', rid: op.doc, cid: op.cid, conflicts: opened.length,
    authorisedBy: context.decidedBy || undefined,
  });
  return null;
}

/** The whole shared content of a document, as one Yjs update. */
export async function readDocumentState(store, docId) {
  const doc = await store.get(KEYS.doc(docId));
  if (!doc) return null;
  const stored = await store.get(KEYS.docState(docId));
  const pending = await store.list(`docupd/${docId}/`);
  return {
    doc,
    update: mergeUpdates([stored ? base64ToBytes(stored) : null, ...pending.map((entry) => base64ToBytes(entry.value))]),
  };
}

/* Files -------------------------------------------------------------------- */

async function fileAdd(view, op, context) {
  const { at } = context;
  if (!RECORD_ID.test(op.file || '') || !await campaignIncluded(view, op.cid)) return 'file not shared';
  if (!allowed(context, C.EDIT)) return { held: [C.EDIT], actions: ['add a file'] };
  const existing = await view.get(KEYS.file(op.file));
  if (existing) return null;
  await view.put(KEYS.file(op.file), {
    id: op.file,
    cid: op.cid,
    drive: cleanKey(op.drive),
    path: typeof op.path === 'string' ? op.path.slice(0, 300) : '',
    size: Number(op.size) || 0,
    type: typeof op.type === 'string' ? op.type.slice(0, 120) : '',
    hash: typeof op.hash === 'string' ? op.hash.slice(0, 128) : '',
    by: op.by,
    at,
  });
  return null;
}

/* Conflicts ---------------------------------------------------------------- */

/** Accepting a document's merged text as it is closes the conflict without changing anything. */
async function conflictDismiss(view, op, { member, at }) {
  if (!mayDecide(member, [])) return 'not allowed to decide conflicts';
  const conflict = await view.get(KEYS.conflict(op.conflict));
  if (!conflict || conflict.kind !== 'doc') return 'not dismissible';
  await view.del(KEYS.conflict(op.conflict));
  await activity(view, op, at, { kind: 'conflict.resolved', coll: conflict.coll, rid: conflict.rid, cid: conflict.cid });
  return null;
}

/* Held changes ----------------------------------------------------------------- */

const HELD_LABELS = { 'rec.put': 'change', 'rec.del': 'deletion', 'doc.update': 'document edit', 'file.add': 'file' };

/**
 * Keeps a change its author was not allowed to make, for someone to decide
 * on, and groups it with that author's other held changes in one
 * permission conflict. `verdict`: { held: [capability], actions, rbase, bases }.
 */
async function hold(view, op, at, verdict) {
  const seq = ((await view.get(KEYS.heldSeq)) || 0) + 1;
  await view.put(KEYS.heldSeq, seq);
  const key = KEYS.held(op.by, seq);
  const coll = op.t === 'doc.update' ? 'documents' : op.coll || null;
  const rid = op.t === 'doc.update' ? op.doc : op.t === 'file.add' ? op.file : op.rid || null;
  let cid = op.cid || null;
  let text = '';
  if (coll && rid && isCollection(coll)) {
    const state = await view.get(KEYS.record(coll, rid));
    cid = cid || state?.cid || null;
    text = recordLabel(coll, { ...(state ? flatValues(state) : {}), ...flatSet(op.set) });
  }
  await view.put(key, {
    seq, op, at, by: op.by, t: op.t, coll, rid, cid, text,
    needs: uniqueList(verdict.held), actions: uniqueList(verdict.actions || []), superseded: [],
  });
  await view.put(KEYS.heldIndex(op.id), { key, member: op.by, rbase: verdict.rbase || null, bases: verdict.bases || null });
  if (coll && rid) await countHeldRecord(view, op.by, coll, rid, 1);
  await syncPermissionConflict(view, op.by, at);
  await activity(view, op, at, { kind: 'change.held', coll, rid, cid, text, needs: uniqueList(verdict.held) });
}

function flatSet(set) {
  const values = {};
  for (const [path, entry] of Object.entries(set && typeof set === 'object' ? set : {})) if (entry?.v !== undefined) values[path] = entry.v;
  return values;
}

/** How many held changes an author has for a record (so their device can show them; see readHeldOverlay). */
async function countHeldRecord(view, member, coll, rid, delta) {
  const key = KEYS.heldRecord(member, coll, rid);
  const count = ((await view.get(key)) || 0) + delta;
  if (count > 0) await view.put(key, count);
  else await view.del(key);
}

async function releaseHeld(view, entry, { tombstone }) {
  await view.del(entry.key);
  // A denied change keeps what it had seen, so later changes of its
  // author's that had seen it still stand on the right versions.
  const index = await view.get(KEYS.heldIndex(entry.op.id));
  if (tombstone && index) await view.put(KEYS.heldIndex(entry.op.id), { ...index, key: null });
  else await view.del(KEYS.heldIndex(entry.op.id));
  if (entry.coll && entry.rid) await countHeldRecord(view, entry.by, entry.coll, entry.rid, -1);
}

/** The permission conflict for one member's held changes: what they did, what it needs, where. */
async function syncPermissionConflict(view, memberId, at) {
  const id = `perm:${memberId}`;
  const existing = await view.get(KEYS.conflict(id));
  const entries = (await view.list(`held/${memberId}/`)).map((entry) => entry.value);
  if (!entries.length) {
    if (existing) await view.del(KEYS.conflict(id));
    return;
  }
  await view.put(KEYS.conflict(id), {
    id,
    kind: 'permission',
    member: memberId,
    since: existing?.since || at,
    count: entries.length,
    needs: uniqueList(entries.flatMap((entry) => entry.needs)),
    actions: uniqueList(entries.flatMap((entry) => entry.actions || [])).slice(0, 12),
    cids: uniqueList(entries.map((entry) => entry.cid)),
    items: entries.slice(0, MAX_HELD_LISTED).map((entry) => ({
      op: entry.op.id, t: entry.t, label: HELD_LABELS[entry.t] || 'change', coll: entry.coll, rid: entry.rid, cid: entry.cid,
      text: entry.text, at: entry.at, needs: entry.needs, actions: entry.actions,
    })),
    ops: entries.slice(0, MAX_DECIDED).map((entry) => entry.op.id),
  });
}

/**
 * Applies held changes now, in the order they were made: with a one-time
 * authorisation (`authorised`: the capabilities allowed for these changes
 * only), or after the author was granted permissions. A change that still
 * is not allowed stays held. Returns how many were applied.
 */
async function applyHeld(view, entries, context, { authorised = null } = {}) {
  let applied = 0;
  for (const entry of entries) {
    const author = await view.get(KEYS.member(entry.by));
    const handler = HANDLERS[entry.t];
    if (!author || !handler) continue;
    const result = await handler(view, entry.op, {
      ...context,
      member: author,
      at: entry.at,
      authorised,
      decidedBy: context.decider,
      reapply: true,
      skipPaths: new Set(entry.superseded || []),
    });
    if (result && typeof result === 'object' && result.held) {
      const { key, ...stored } = entry;
      await view.put(key, { ...stored, needs: uniqueList(result.held) });
      continue;
    }
    await releaseHeld(view, entry, { tombstone: Boolean(result) });
    if (!result) applied += 1;
  }
  return applied;
}

/**
 * Decides an author's held changes: `perm.decide` { conflict: 'perm:<member>',
 * decision: 'grant' | 'once' | 'deny', ops: [ids reviewed], grant?: settings }.
 * Only the listed changes are decided, so a decision never covers changes
 * that arrived after the decider looked.
 *
 *   grant  someone who manages members changes the author's role, attorney
 *          status or conflict permissions, then the changes are applied
 *          under the new permissions
 *   once   the listed changes are applied as they are; the author's
 *          permissions do not change
 *   deny   the listed changes are dropped; the author may also withdraw
 *          their own changes this way
 *
 * Allowing once or denying needs conflict permissions that cover what the
 * changes need (mayDecide); no one authorises their own changes.
 */
async function permDecide(view, op, context) {
  const { member: decider, at } = context;
  const conflict = await view.get(KEYS.conflict(String(op.conflict || '')));
  if (!conflict || conflict.kind !== 'permission') return 'no such conflict';
  const target = await view.get(KEYS.member(conflict.member));
  if (!target) return 'no such member';
  const ids = Array.isArray(op.ops) ? op.ops.filter((id) => typeof id === 'string').slice(0, MAX_DECIDED) : [];
  const entries = [];
  for (const id of ids) {
    const index = await view.get(KEYS.heldIndex(id));
    if (!index?.key || index.member !== target.id) continue;
    const entry = await view.get(index.key);
    if (entry) entries.push({ ...entry, key: index.key });
  }
  entries.sort((a, b) => a.seq - b.seq);
  if (!entries.length) return 'nothing to decide';
  const needs = uniqueList(entries.flatMap((entry) => entry.needs));
  const own = op.by === target.id;
  const decision = op.decision;
  let applied = 0;
  if (decision === 'deny') {
    if (!own && !mayDecide(decider, needs)) return 'not allowed to decide';
    for (const entry of entries) await releaseHeld(view, entry, { tombstone: true });
  } else if (decision === 'once') {
    if (own) return 'cannot authorise own changes';
    if (target.revoked) return 'author was removed';
    if (!mayDecide(decider, needs)) return 'not allowed to decide';
    applied = await applyHeld(view, entries, { ...context, decider: op.by }, { authorised: new Set(needs) });
  } else if (decision === 'grant') {
    if (own) return 'cannot authorise own changes';
    if (target.revoked) return 'author was removed';
    if (!can(decider, C.MANAGE_MEMBERS)) return 'not allowed';
    const grant = op.grant && typeof op.grant === 'object' ? op.grant : {};
    const reason = await changeMemberSettings(view, op, context, target, { role: grant.role, attorney: grant.attorney, conflicts: grant.conflicts });
    if (reason) return reason;
    applied = await applyHeld(view, entries, { ...context, decider: op.by });
  } else {
    return 'invalid decision';
  }
  await syncPermissionConflict(view, target.id, at);
  await activity(view, op, at, {
    kind: decision === 'deny' ? (own ? 'permission.withdrawn' : 'permission.denied') : decision === 'grant' ? 'permission.granted' : 'permission.allowed',
    member: target.id, n: entries.length, applied, needs,
  });
  return null;
}

/* Permission requests ---------------------------------------------------------------- */

function cleanNeed(need) {
  if (!need || typeof need !== 'object') return null;
  const clean = {};
  if (need.role !== undefined && normalizeRole(need.role)) clean.role = normalizeRole(need.role);
  if (need.attorney !== undefined) clean.attorney = Boolean(need.attorney);
  if (need.conflicts !== undefined && isConflictSetting(need.conflicts)) clean.conflicts = need.conflicts;
  return Object.keys(clean).length ? clean : null;
}

/**
 * Asks those who manage members for a permission: `perm.request` { need:
 * { role?, attorney?, conflicts? }, action, needs, cid?, coll?, rid?, note? }.
 * A newer request from the same member replaces an open one.
 */
async function permRequest(view, op, { member, at }) {
  const need = cleanNeed(op.need);
  if (!need) return 'invalid request';
  const profile = memberProfile(member);
  for (const field of Object.keys(need)) if (need[field] === profile[field]) delete need[field];
  if (!Object.keys(need).length) return 'already allowed';
  for (const entry of await view.list('requests/')) {
    if (entry.value?.by === op.by && entry.value.status === 'open') await view.put(entry.key, { ...entry.value, status: 'replaced', decidedAt: at });
  }
  const request = {
    id: op.id,
    by: op.by,
    at,
    need,
    needs: Array.isArray(op.needs) ? op.needs.filter((value) => typeof value === 'string').slice(0, 8) : [],
    action: cleanText(op.action, 160),
    note: cleanText(op.note, 500),
    cid: RECORD_ID.test(op.cid || '') ? op.cid : null,
    coll: isCollection(op.coll) ? op.coll : null,
    rid: RECORD_ID.test(op.rid || '') ? op.rid : null,
    status: 'open',
  };
  await view.put(KEYS.request(op.id), request);
  await activity(view, op, at, { kind: 'permission.requested', member: op.by, text: request.action });
  return null;
}

/** `perm.answer` { request, decision: 'grant' | 'deny' | 'withdraw', grant?, note? }. */
async function permAnswer(view, op, context) {
  const { at } = context;
  const request = await view.get(KEYS.request(String(op.request || '')));
  if (!request || request.status !== 'open') return 'no open request';
  let status;
  if (op.decision === 'withdraw') {
    if (op.by !== request.by) return 'not allowed';
    status = 'withdrawn';
  } else {
    if (op.by === request.by) return 'cannot answer own request';
    const target = await view.get(KEYS.member(request.by));
    if (!target || target.revoked) return 'no such member';
    if (!canManageMember(context.member, target)) return 'not allowed';
    if (op.decision === 'grant') {
      const settings = cleanNeed(op.grant) || request.need;
      const reason = await changeMemberSettings(view, op, context, target, settings);
      if (reason) return reason;
      status = 'granted';
    } else if (op.decision === 'deny') {
      status = 'denied';
    } else {
      return 'invalid decision';
    }
  }
  await view.put(KEYS.request(request.id), { ...request, status, decidedBy: op.by, decidedAt: at, answer: cleanText(op.note, 500) });
  await activity(view, op, at, { kind: `permission.request-${status}`, member: request.by, text: request.action });
  return null;
}

/* Retention ---------------------------------------------------------------- */

async function pruneActivity(view, workspace, at, opId) {
  // Checked on a small share of operations so the scan stays cheap.
  if (!workspace.retentionDays || !at || parseInt(opId.slice(0, 2), 16) % 32 !== 0) return;
  const cutoff = new Date(Date.parse(at) - workspace.retentionDays * 86400000).toISOString();
  if (cutoff.startsWith('Invalid')) return;
  for (const entry of await view.list('activity/', { lt: `activity/${cutoff}` })) await view.del(entry.key);
}

/* Validation helpers -------------------------------------------------------- */

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function cleanKey(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : null;
}

function clampRetention(value) {
  const days = Math.round(Number(value));
  if (!Number.isFinite(days) || days <= 0) return 0;
  return Math.min(days, 3650);
}

const HANDLERS = {
  'member.add': memberAdd,
  'join.request': joinRequest,
  'join.decline': joinDecline,
  'member.role': memberUpdate,
  'member.update': memberUpdate,
  'member.revoke': memberRevoke,
  'member.leave': memberLeave,
  'member.name': memberName,
  'ws.config': wsConfig,
  'ws.dissolve': dissolveWorkspace,
  'ws.rekey': wsRekey,
  'campaign.include': campaignInclude,
  'campaign.exclude': campaignExclude,
  'rec.put': recordPut,
  'rec.del': recordDelete,
  'doc.update': docUpdate,
  'file.add': fileAdd,
  'conflict.dismiss': conflictDismiss,
  'perm.request': permRequest,
  'perm.answer': permAnswer,
  'perm.decide': permDecide,
};

export const OPERATION_TYPES = Object.freeze(['ws.genesis', ...Object.keys(HANDLERS)]);

/* Reading the view ---------------------------------------------------------- */

/**
 * The record as the device should hold it: one value per path. Where
 * values conflict, the device's own value is shown if it has one,
 * otherwise the most recent. `heads` lists, per path, the writes that value
 * stands for, which is the `base` the device sends with its next change.
 */
export function readRecordState(state, { preferAuthor = null } = {}) {
  if (!state) return null;
  const values = {};
  const heads = {};
  const conflicted = [];
  for (const [path, entries] of Object.entries(state.p)) {
    const groups = distinctHeads(entries);
    let chosen = groups[0];
    if (groups.length > 1) {
      conflicted.push(path);
      const authored = (group) => group.heads.some((head) => state.o[head[0]]?.[0] === preferAuthor);
      const latest = (group) => Math.max(...group.heads.map((head) => Date.parse(state.o[head[0]]?.[1] || 0) || 0));
      chosen = groups.find(authored) || [...groups].sort((a, b) => latest(b) - latest(a))[0];
    }
    if (chosen.value !== undefined) values[path] = chosen.value;
    heads[path] = (pathStrategy(state.c, path) === 'latest' ? entries : chosen.heads).map((head) => head[0]);
  }
  return {
    collection: state.c,
    id: state.i,
    campaignId: state.cid,
    deleted: Boolean(state.del),
    pendingDelete: Boolean(state.pend),
    values,
    heads,
    recordHeads: state.h.map((head) => head[0]),
    rev: recordRevision(state),
    createdBy: state.cb,
    createdAt: state.ca,
    updatedBy: state.ub || state.cb,
    updatedAt: state.ua || state.ca,
    conflicted,
  };
}

/**
 * A record as `member`'s own device should show it: with their changes
 * that are held for permission laid over the shared values, in the order
 * they were made, so nothing they did disappears while it waits. The heads
 * point at the held changes, so their next change builds on them (the
 * reducer looks through them, see expandBase). `rev` includes them, so a
 * decision on them is noticed.
 */
export async function withHeldChanges(store, read, member) {
  if (!read || !member || !(await store.get(KEYS.heldRecord(member, read.collection, read.id)))) return read;
  const entries = (await store.list(`held/${member}/`)).map((entry) => entry.value)
    .filter((entry) => entry && entry.coll === read.collection && entry.rid === read.id && (entry.t === 'rec.put' || entry.t === 'rec.del'));
  if (!entries.length) return read;
  const values = { ...read.values };
  const heads = { ...read.heads };
  let recordHeads = read.recordHeads;
  let deleted = read.deleted;
  for (const entry of entries) {
    recordHeads = [entry.op.id];
    if (entry.t === 'rec.del') {
      deleted = true;
      continue;
    }
    deleted = false;
    const skip = new Set(entry.superseded || []);
    for (const [path, change] of Object.entries(entry.op.set || {})) {
      if (skip.has(path)) continue;
      if (change?.v === undefined) delete values[path];
      else values[path] = change.v;
      heads[path] = [entry.op.id];
    }
  }
  const held = entries.map((entry) => entry.op.id);
  return { ...read, values, heads, recordHeads, deleted, held, rev: `${read.rev}|h:${held.join(',')}` };
}

export function recordRevision(state) {
  return state ? `${state.del ? 'd' : state.pend ? 'p' : 'l'}:${state.h.map((head) => head[0]).sort().join(',')}` : '';
}
