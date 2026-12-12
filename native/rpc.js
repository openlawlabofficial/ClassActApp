/**
 * The requests the app may make of the collaboration runtime, and the
 * events it receives. Shared by every transport (desktop IPC, the local
 * WebSocket endpoint). Binary data travels as base64.
 */
import { WorkspaceError } from './workspace.js';

const LIMITS = { keys: 5000, ops: 2000 };

function active(host) {
  return host.activeOrThrow();
}

export const METHODS = {
  'runtime.info': (host) => host.info(),
  'identity.setDisplayName': (host, { name }) => host.setDisplayName(name),

  'workspace.create': (host, { name, password, extraPasswords, requireOrganisation, admission, hidden, defaultRole, admitBy }) => host.createWorkspace({
    name, password, extraPasswords: Array.isArray(extraPasswords) ? extraPasswords : [], requireOrganisation: Boolean(requireOrganisation), admission, hidden: Boolean(hidden), defaultRole, admitBy,
  }),
  'workspace.join': (host, { name, password, passwords }) => host.joinWorkspace({ name, password, passwords: Array.isArray(passwords) ? passwords : undefined }),
  'workspace.cancelPending': (host, { id }) => host.cancelPending(String(id || '')),
  'workspace.admit': (host, { member, role, attorney }) => host.admitRequest(member, { role, attorney }),
  'workspace.decline': (host, { member }) => host.declineRequest(member),
  'workspace.open': (host, { id, connect }) => host.openWorkspace(String(id || ''), { connect: Boolean(connect) }),
  'workspace.close': (host) => host.closeWorkspace().then(() => host.info()),
  'workspace.forget': (host, { id }) => host.forgetWorkspace(String(id || '')),
  'workspace.leave': (host, { forget, deleteLocalCopies }) => host.leaveWorkspace({
    forget: Boolean(forget), deleteLocalCopies: Boolean(deleteLocalCopies),
  }),
  'workspace.dissolve': (host) => host.dissolveWorkspace(),
  'workspace.configure': (host, params) => host.configureWorkspace(params || {}),
  'workspace.setRole': (host, { member, role }) => host.setMemberRole(member, role),
  'workspace.setMemberSettings': (host, { member, role, attorney, conflicts }) => host.setMemberSettings(member, { role, attorney, conflicts }),
  'workspace.goOffline': (host) => host.setOffline(true),
  'workspace.goOnline': (host) => host.setOffline(false),
  'workspace.removeMember': (host, { member }) => host.removeMember(member),

  'workspace.info': (host) => active(host).info(),
  'workspace.status': (host) => (host.active ? host.active.statusSnapshot() : null),
  'workspace.manifest': (host) => active(host).manifest(),
  'workspace.records': (host, { keys }) => {
    if (!Array.isArray(keys) || keys.length > LIMITS.keys) throw new WorkspaceError('invalid', 'Too many records requested.');
    return active(host).records(keys.filter((key) => typeof key === 'string' && key.startsWith('rec/')));
  },
  'workspace.document': (host, { id, sv }) => active(host).document(String(id || ''), sv || null),
  'workspace.conflicts': (host) => active(host).conflicts(),
  'workspace.activity': (host, { limit } = {}) => active(host).activity({ limit: Math.min(200, Number(limit) || 50) }),
  'workspace.approvals': (host) => active(host).approvals(),
  'workspace.requests': (host) => active(host).requests(),
  'workspace.submit': (host, { ops }) => {
    if (!Array.isArray(ops) || ops.length > LIMITS.ops) throw new WorkspaceError('invalid', 'Too many changes at once.');
    return host.submit(ops);
  },
  'workspace.file': (host, { id }) => active(host).file(String(id || '')),
  'workspace.putFile': async (host, { id, data }) => active(host).putFile(String(id || ''), Buffer.from(String(data || ''), 'base64')),
  'workspace.getFile': async (host, { ref }) => {
    const bytes = await active(host).getFile(ref || {});
    return bytes ? { data: Buffer.from(bytes).toString('base64') } : null;
  },
  'organisation.list': (host) => host.listOrganisations(),
  'organisation.add': (host, { name, key }) => host.addOrganisation({ name, key }),
  'organisation.reveal': (host, { id }) => host.revealOrganisation(String(id || '')),
  'organisation.remove': (host, { id }) => host.removeOrganisation(String(id || '')),
  'organisation.select': (host, { id }) => host.selectOrganisation(id ? String(id) : null),
  'presence.broadcast': (host, { payload }) => {
    if (host.active) host.active.broadcast(payload);
    return true;
  },
};

export const EVENTS = ['info', 'status', 'changed', 'presence', 'join'];

export async function dispatch(host, method, params) {
  const handler = Object.prototype.hasOwnProperty.call(METHODS, method) ? METHODS[method] : null;
  if (!handler) throw new WorkspaceError('unknown-method', `Unknown request ${method}.`);
  return handler(host, params || {});
}

export function serializeError(error) {
  return { code: error?.code || 'failed', message: error?.message || 'Something went wrong.' };
}

/** Forwards the host's events to `send(name, data)`; returns an unsubscribe function. */
export function forwardEvents(host, send) {
  const listeners = EVENTS.map((name) => {
    const listener = (data) => send(name, data);
    host.on(name, listener);
    return [name, listener];
  });
  return () => listeners.forEach(([name, listener]) => host.off(name, listener));
}
