// The connectivity icon's four states and their wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeIndicator, WAITING_GRACE_MS } from '../../lib/collab-client/status.js';

const workspace = { name: 'Smith v. Acme', me: 'me', writable: true };
const now = 1_000_000;

test('grey without a workspace, whether or not collaboration is available', () => {
  assert.equal(describeIndicator({ runtime: 'ready', workspace: null }).tone, 'idle');
  const unavailable = describeIndicator({ runtime: 'unavailable', workspace: null });
  assert.equal(unavailable.tone, 'idle');
  assert.match(unavailable.detail, /desktop app/);
});

test('green only while connected to another member', () => {
  const connected = describeIndicator({ runtime: 'ready', workspace, status: { connectedMembers: ['me', 'x'] } });
  assert.equal(connected.tone, 'ok');
  assert.match(connected.label, /Connected to 1 other member/);
  assert.equal(describeIndicator({ runtime: 'ready', workspace, status: { connectedMembers: ['me'] } }).tone, 'idle', 'this device alone is not a connection');
});

test('grey in a workspace when nobody is reachable and nothing is waiting', () => {
  const alone = describeIndicator({ runtime: 'ready', workspace, status: { connectedMembers: [] } });
  assert.equal(alone.tone, 'idle');
  assert.match(alone.detail, /no other member is/);
  const offline = describeIndicator({ runtime: 'ready', workspace, status: { networkOnline: false, connectedMembers: ['me', 'x'] }, online: false });
  assert.equal(offline.tone, 'idle', 'being offline is not a failure, nor a connection');
  assert.match(offline.label, /offline/i);
  assert.equal(describeIndicator({ runtime: 'ready', workspace, status: {}, online: false }).tone, 'idle');
});

test('amber when changes wait for members (after a grace period) or need a decision', () => {
  const fresh = describeIndicator({ runtime: 'ready', workspace, status: { connectedMembers: ['me', 'x'] }, waiting: 3, waitingSince: now - 1000, now });
  assert.equal(fresh.tone, 'ok', 'a change on its way to a connected member is not yet waiting');
  const waiting = describeIndicator({ runtime: 'ready', workspace, status: {}, waiting: 3, waitingSince: now - WAITING_GRACE_MS - 1, now });
  assert.equal(waiting.tone, 'warn');
  assert.match(waiting.label, /3 changes waiting/);
  const conflicts = describeIndicator({ runtime: 'ready', workspace, status: {}, conflicts: 1 });
  assert.equal(conflicts.tone, 'warn');
  assert.match(conflicts.detail, /needs someone to choose/);
});

test('red for technical failures', () => {
  assert.equal(describeIndicator({ runtime: 'lost', workspace }).tone, 'error');
  assert.equal(describeIndicator({ runtime: 'ready', workspace, status: { state: 'error', error: 'disk full' } }).tone, 'error');
});

/* Permissions, decisions and the banner ------------------------------------------- */

import { syncSummary, describeAttention } from '../../lib/collab-client/status.js';

const ws = { name: 'Smith v. Acme', me: 'me', writable: true };

test('changes held for permission are named as such, never as changes waiting', () => {
  const indicator = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online', connectedMembers: ['bea'] }, waiting: 22, waitingSince: 0, now: 60000, blocked: 22, blockedNeeds: ['recordFiling'] });
  assert.equal(indicator.tone, 'warn');
  assert.match(indicator.label, /22 changes need permission/);
  assert.match(indicator.detail, /record filing with the court/);
  assert.doesNotMatch(indicator.label, /waiting/);
  const summary = syncSummary({ runtime: 'ready', workspace: ws, status: { state: 'online' }, waiting: 0, blocked: 22, blockedNeeds: ['recordFiling'] });
  assert.deepEqual(summary.lines.map((line) => line.kind), ['blocked']);
  assert.equal(summary.state, 'blocked');
});

test('the sync summary keeps saved, blocked, conflicting, failed and shared changes apart', () => {
  const all = syncSummary({
    runtime: 'ready', workspace: ws, status: { state: 'online', networkOnline: false }, online: true, waiting: 3, outbox: 1,
    blocked: 2, blockedNeeds: ['edit'], myConflicts: 1, submitIssue: { code: 'no-key', message: 'This device does not hold the workspace key.', count: 1 },
  });
  assert.deepEqual(all.lines.map((line) => line.kind), ['problem', 'blocked', 'conflict', 'pending']);
  assert.match(all.lines[3].hint, /offline/);
  const done = syncSummary({ runtime: 'ready', workspace: ws, status: { state: 'online' }, lastSyncedAt: '2026-11-26T10:00:00Z' });
  assert.deepEqual(done.lines.map((line) => line.kind), ['synced']);
  const chosen = syncSummary({ runtime: 'ready', workspace: ws, status: { state: 'online', offline: true }, waiting: 4, offlineChosen: true });
  assert.match(chosen.lines[0].hint, /Go online/);
});

test('going offline by choice is grey and says changes are kept', () => {
  const indicator = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online', offline: true, networkOnline: false }, waiting: 5, waitingSince: 0, now: 60000, offlineChosen: true });
  assert.equal(indicator.tone, 'idle');
  assert.equal(indicator.label, 'Offline');
  assert.match(indicator.detail, /5 changes saved on this device/);
});

test('a technical failure to hand changes over is red and says nothing was discarded', () => {
  const indicator = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online' }, waiting: 2, submitIssue: { code: 'no-key', message: 'no key', count: 2 } });
  assert.equal(indicator.tone, 'error');
  assert.match(indicator.detail, /nothing was discarded/);
});

test('requests and other members’ held changes ask for the decider’s attention', () => {
  const indicator = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online', connectedMembers: ['bea'] }, authorisations: 1, requestsToAnswer: 2 });
  assert.equal(indicator.tone, 'warn');
  assert.match(indicator.detail, /One member’s changes waiting for authorisation and 2 permission requests/);
});

test('the banner says whether the member can resolve their conflicts themselves', () => {
  const field = (id, at = '2026-11-26T09:30:00Z') => ({ id, kind: 'field', candidates: [{ by: 'me', at }, { by: 'bea', at }] });
  const permission = { id: 'perm:me', kind: 'permission', member: 'me', items: [{ at: '2026-11-26T09:40:00Z' }] };
  const periods = [{ from: '2026-11-26T09:00:00Z', to: '2026-11-26T10:00:00Z' }];
  assert.equal(describeAttention({ conflicts: [] }), null);
  const mine = describeAttention({ conflicts: [field('a'), field('b')], me: 'me', canResolve: () => true, offlinePeriods: periods });
  assert.equal(mine.kind, 'resolvable');
  assert.equal(mine.text, 'Your offline changes have introduced conflicts. Review and resolve them in Workspaces.');
  const others = describeAttention({ conflicts: [permission], me: 'me', canResolve: () => false, offlinePeriods: periods });
  assert.equal(others.text, 'Some of your offline changes require authorisation. Review their status in Workspaces.');
  const mixed = describeAttention({ conflicts: [field('a'), permission], me: 'me', canResolve: (conflict) => conflict.kind === 'field', offlinePeriods: periods });
  assert.equal(mixed.text, 'Some of your offline changes require review. Open Workspaces to resolve or request approval.');
  const online = describeAttention({ conflicts: [field('a', '2026-11-26T11:00:00Z')], me: 'me', canResolve: () => true, offlinePeriods: periods });
  assert.match(online.text, /^Your changes have introduced conflicts/, 'changes made while connected are not called offline');
});

test('people asking to join ask for the attention of those who let them in', () => {
  const ws = { name: 'Smith v. Acme', me: 'me', writable: true };
  const one = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online', connectedMembers: ['bea'] }, joinRequests: 1 });
  assert.equal(one.tone, 'warn');
  assert.equal(one.label, 'Someone asks to join');
  assert.match(one.detail, /^One person asks to join in Smith v\. Acme\./);
  const both = describeIndicator({ runtime: 'ready', workspace: ws, status: { state: 'online' }, joinRequests: 2, requestsToAnswer: 1 });
  assert.equal(both.label, '2 people ask to join');
  assert.match(both.detail, /^2 people ask to join and 1 permission request in/);
});
