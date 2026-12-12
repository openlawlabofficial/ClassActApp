/**
 * What the connectivity icon, the workspace panel and the banner under the
 * app bar say. Plain language only; no network terms.
 *
 * Icon tones:
 *   idle   grey   nothing is being exchanged with anyone, and nothing needs
 *                 attention: no workspace is active, or one is but this
 *                 device is offline (by choice or not) or no other member is
 *                 online
 *   ok     green  connected to at least one other member of the workspace
 *   warn   amber  changes need permission, something needs a decision,
 *                 changes are waiting for other members, or a request waits
 *   error  red    something is broken: the collaboration service on this
 *                 device stopped, a workspace could not be opened, or
 *                 changes could not be handed to it
 *
 * The parts of synchronisation are kept apart (syncSummary), so the panel
 * never reports "22 changes waiting" when the real reason is that they need
 * a permission or a decision.
 */
import { pluralize } from '../ui/format.js';
import { describeNeed } from '../collab/permissions.js';

export const WAITING_GRACE_MS = 8000;

function needsText(needs = []) {
  const actions = [...new Set(needs.map((need) => describeNeed(need).action))];
  if (!actions.length) return 'a permission you do not have';
  return actions.length === 1 ? actions[0] : `${actions.slice(0, -1).join(', ')} and ${actions.at(-1)}`;
}

export function describeIndicator({
  runtime, workspace, status, conflicts = 0, waiting = 0, waitingSince = null, online = true, now = Date.now(), joining = null,
  blocked = 0, blockedNeeds = [], dataConflicts = null, myConflicts = 0, authorisations = 0, requestsToAnswer = 0, joinRequests = 0,
  offlineChosen = false, submitIssue = null,
}) {
  if (joining) {
    return { tone: 'warn', label: 'Joining workspace', detail: 'Looking for members of the workspace…' };
  }
  if (!workspace) {
    if (runtime === 'unavailable') {
      return { tone: 'idle', label: 'Working on this device', detail: 'Not in a workspace. Sharing with a team needs the ClassAct desktop app.' };
    }
    return { tone: 'idle', label: 'Working on this device', detail: 'Not in a workspace. Everything stays on this device.' };
  }
  const name = workspace.name || 'the workspace';
  if (runtime === 'lost' || runtime === 'unavailable') {
    return { tone: 'error', label: 'Collaboration stopped', detail: `ClassAct lost contact with its collaboration service, so changes in ${name} are not being shared. Your work is still saved on this device.` };
  }
  if (status?.state === 'error') {
    return { tone: 'error', label: 'Sharing problem', detail: `Changes in ${name} could not be shared: ${status.error || 'an unexpected error'}. Your work is still saved on this device.` };
  }
  if (workspace.removed) {
    return { tone: 'error', label: 'Removed from workspace', detail: `You are no longer a member of ${name}. What you have on this device stays here.` };
  }
  if (submitIssue) {
    return { tone: 'error', label: 'Changes not handed over', detail: `${pluralize(submitIssue.count || waiting || 1, 'change')} could not be handed to the collaboration service (${submitIssue.message}). They are kept on this device and will be tried again; nothing was discarded.` };
  }
  const others = (status?.connectedMembers || []).filter((id) => id !== workspace.me).length;
  const waitingLong = waiting > 0 && waitingSince !== null && now - waitingSince > WAITING_GRACE_MS;
  if (blocked > 0) {
    return { tone: 'warn', label: `${pluralize(blocked, 'change')} need${blocked === 1 ? 's' : ''} permission`, detail: `${pluralize(blocked, 'change')} you made in ${name} need${blocked === 1 ? 's' : ''} permission to ${needsText(blockedNeeds)}. ${blocked === 1 ? 'It is' : 'They are'} kept, not lost, until an owner, an administrator or another authorised member decides. Open the workspace to see ${blocked === 1 ? 'it' : 'them'} or request permission.` };
  }
  const clashes = dataConflicts ?? conflicts;
  if (clashes > 0) {
    return { tone: 'warn', label: `${pluralize(clashes, 'decision')} needed`, detail: `${pluralize(clashes, 'change')} in ${name} clashed and ${clashes === 1 ? 'needs' : 'need'} someone to choose which version to keep${myConflicts ? `; ${myConflicts === clashes ? (clashes === 1 ? 'it involves' : 'they involve') : `${myConflicts} involve`} your changes` : ''}.` };
  }
  if (authorisations > 0 || requestsToAnswer > 0 || joinRequests > 0) {
    const parts = [];
    if (joinRequests) parts.push(`${joinRequests === 1 ? 'One person asks' : `${joinRequests} people ask`} to join`);
    if (authorisations) parts.push(`${authorisations === 1 ? 'One member’s' : `${authorisations} members’`} changes waiting for authorisation`);
    if (requestsToAnswer) parts.push(pluralize(requestsToAnswer, 'permission request'));
    const label = joinRequests ? `${joinRequests === 1 ? 'Someone asks' : `${joinRequests} people ask`} to join` : authorisations ? 'Authorisation needed' : `${pluralize(requestsToAnswer, 'request')} waiting`;
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
    return { tone: 'warn', label, detail: `${list} in ${name}. You can decide on them in the workspace panel.` };
  }
  if (offlineChosen) {
    return { tone: 'idle', label: 'Offline', detail: `You went offline in ${name}. ${waiting ? `${pluralize(waiting, 'change')} saved on this device will be shared` : 'Changes you make are saved on this device and shared'} when you go online.` };
  }
  if (waitingLong) {
    const where = !online || status?.networkOnline === false ? 'You are offline. ' : others ? '' : 'No other members are online. ';
    return { tone: 'warn', label: `${pluralize(waiting, 'change')} waiting`, detail: `${where}${pluralize(waiting, 'change')} saved on this device will be shared when ${others ? 'members receive them' : 'a member connects'}.` };
  }
  if (!workspace.writable) {
    return { tone: 'warn', label: 'Joining workspace', detail: `Waiting for a member of ${name} to confirm this device.` };
  }
  // Grey rather than green while nobody is reachable: being offline or
  // alone is not a failure, but nothing is being shared either.
  if (!online || status?.networkOnline === false) {
    return { tone: 'idle', label: 'Working offline', detail: `${name}: working offline. Your changes are saved here and will be shared when you reconnect.` };
  }
  if (others) {
    return { tone: 'ok', label: `Connected to ${pluralize(others, 'other member')}`, detail: `${name}: connected to ${pluralize(others, 'other member')} now. Members who are offline may still have changes you have not received.` };
  }
  return { tone: 'idle', label: 'No other members online', detail: `${name}: you are online, but no other member is. Your changes are saved and will be shared when someone connects.` };
}

/**
 * Where this device's changes stand, one line per state, so each reason is
 * named separately: saved here and waiting, needing permission, waiting for
 * a decision, technical trouble, or all delivered.
 */
export function syncSummary({
  runtime, workspace, status, outbox = 0, waiting = 0, online = true, lastSyncedAt = null, submitIssue = null,
  blocked = 0, blockedNeeds = [], myConflicts = 0, offlineChosen = false,
}) {
  const lines = [];
  if (!workspace) return { lines, state: 'none' };
  const network = !online || status?.networkOnline === false;
  if (runtime === 'lost' || runtime === 'unavailable' || status?.state === 'error' || submitIssue) {
    lines.push({
      kind: 'problem',
      text: submitIssue
        ? `${pluralize(submitIssue.count || outbox || 1, 'change')} could not be handed over: ${submitIssue.message}`
        : runtime === 'lost' || runtime === 'unavailable' ? 'The collaboration service on this device is not responding.' : `Sharing problem: ${status?.error || 'an unexpected error'}.`,
      hint: 'Your work is saved on this device. Retry, or restart ClassAct if it persists.',
    });
  }
  if (blocked) {
    lines.push({
      kind: 'blocked',
      text: `${pluralize(blocked, 'change')} need${blocked === 1 ? 's' : ''} permission to ${needsText(blockedNeeds)}.`,
      hint: 'Kept for review. You can request the permission, or ask an owner or administrator.',
    });
  }
  if (myConflicts) {
    lines.push({ kind: 'conflict', text: `${pluralize(myConflicts, 'change')} of yours clashed with someone else’s.`, hint: 'Waiting for someone to choose which version to keep.' });
  }
  if (waiting) {
    lines.push({
      kind: 'pending',
      text: `${pluralize(waiting, 'change')} saved on this device, waiting to be shared.`,
      hint: offlineChosen ? 'You are offline. Go online to share them.' : network ? 'You are offline; they are shared when you reconnect.' : 'They are shared when another member is online.',
    });
  }
  if (!lines.length) {
    lines.push({ kind: 'synced', text: lastSyncedAt ? 'All your changes are shared.' : 'No changes waiting.', at: lastSyncedAt });
  }
  return { lines, state: lines[0].kind };
}

function within(at, periods) {
  const time = Date.parse(at || '');
  if (!Number.isFinite(time)) return false;
  return periods.some((period) => {
    const from = Date.parse(period.from || '');
    const to = period.to ? Date.parse(period.to) : Infinity;
    return Number.isFinite(from) && time >= from - 1000 && time <= to + 1000;
  });
}

/**
 * The red banner under the app bar: shown while conflicts that came from
 * this member's own changes are unresolved, worded by whether they can
 * resolve them themselves. `conflicts` are already only theirs.
 * Returns null or { kind: 'resolvable' | 'others' | 'mixed', text, count }.
 */
export function describeAttention({ conflicts = [], me = null, canResolve = () => false, offlinePeriods = [] }) {
  if (!conflicts.length) return null;
  const myTimes = conflicts.flatMap((conflict) => (conflict.kind === 'permission'
    ? (conflict.items || []).map((item) => item.at)
    : (conflict.candidates || []).filter((candidate) => candidate.by === me).map((candidate) => candidate.at)));
  const offline = myTimes.some((at) => within(at, offlinePeriods));
  const changes = offline ? 'offline changes' : 'changes';
  const resolvable = conflicts.filter((conflict) => canResolve(conflict));
  const others = conflicts.filter((conflict) => !canResolve(conflict));
  if (!others.length) {
    return { kind: 'resolvable', count: conflicts.length, text: `Your ${changes} have introduced conflicts. Review and resolve them in Workspaces.` };
  }
  if (!resolvable.length) {
    const authorisation = others.every((conflict) => conflict.kind === 'permission');
    return {
      kind: 'others',
      count: conflicts.length,
      text: authorisation
        ? `Some of your ${changes} require authorisation. Review their status in Workspaces.`
        : `Some of your ${changes} need another member’s decision. Review their status in Workspaces.`,
    };
  }
  return { kind: 'mixed', count: conflicts.length, text: `Some of your ${changes} require review. Open Workspaces to resolve or request approval.` };
}
