/**
 * Restricted actions in a shared campaign, on the application side.
 *
 * The workspace (lib/collab/reducer.js) enforces permissions on every
 * device; this module makes the app agree with it *before* anything
 * changes, so a refused action never saves, navigates or reports success:
 *
 *   - online, an action the member is not allowed to take is blocked and
 *     a dialog says why, what permission it needs, who has it, and offers
 *     to request it from those who manage members
 *   - offline (by choice or not), the member may go ahead: the change is
 *     kept on this device and held for review when they reconnect, which
 *     a notice says
 *   - a change the workspace held anyway (for example a viewer's edit) is
 *     explained once, with the same way to request permission
 *
 * The dialogs use the workspace's ink surface (styles/workspace.css).
 */
import { html, nothing } from 'lit-html';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { formatDateTime } from '../lib/ui/format.js';
import { icon } from '../lib/ui/icons.js';
import {
  CAPABILITIES as C, can, describeNeed, roleLabel, profileLabel, satisfies, canManageMember, memberProfile, CONFLICT_SETTINGS,
} from '../lib/collab/permissions.js';

const ATTORNEY_NEEDS = new Set([C.ATTORNEY_APPROVE, C.ATTORNEY_SIGN]);
const RECORDING_NEEDS = new Set([C.RECORD_APPROVAL, C.RECORD_FILING]);

function article(label) {
  return /^[aeiou]/i.test(label) ? `an ${label}` : `a ${label}`;
}

function listText(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * Permissions the member could ask for that would allow what `missing`
 * needs, smallest first: attorney status for approving and signing as
 * themselves, the editor role for editing, the administrator role for
 * recording on others' behalf.
 */
export function requestOptions(profile, missing) {
  const options = [];
  const edits = can(profile, C.EDIT);
  const add = (id, label, hint, need) => {
    const next = { ...profile, ...need };
    if (satisfies(next, missing) && !options.some((option) => option.id === id)) options.push({ id, label, hint, need });
  };
  if (missing.includes(C.EDIT) && !missing.some((need) => ATTORNEY_NEEDS.has(need) || RECORDING_NEEDS.has(need))) {
    add('editor', 'Editor role', 'Make changes to shared campaigns, documents and submissions.', { role: 'editor' });
  }
  if (missing.some((need) => ATTORNEY_NEEDS.has(need) || RECORDING_NEEDS.has(need)) && !profile.attorney) {
    add('attorney', 'Attorney status', 'For attorneys: give your own approval, sign and record filing. Your role stays the same.', edits ? { attorney: true } : { attorney: true, role: 'editor' });
  }
  if (!missing.some((need) => ATTORNEY_NEEDS.has(need))) {
    add('admin', 'Administrator role', 'Record attorney approval and filing on others’ behalf, and manage members and campaigns.', { role: 'admin' });
  }
  if (missing.includes(C.RESOLVE)) add('conflicts', 'Full conflict permissions', CONFLICT_SETTINGS.full.description, { conflicts: 'full' });
  return options;
}

function managersOf(workspace) {
  return (workspace?.members || []).filter((member) => !member.revoked && can(member, C.MANAGE_MEMBERS) && member.id !== workspace.me);
}

/** Who can grant `missing` to this member, by name. */
function grantersText(workspace) {
  const managers = managersOf(workspace).map((member) => member.name || 'a member');
  return managers.length ? `Owners and administrators can grant it: ${listText(managers)}.` : 'Owners and administrators can grant it.';
}

function requestStatus(request) {
  if (!request) return nothing;
  const asked = request.need?.attorney ? 'attorney status' : request.need?.role ? `the ${roleLabel(request.need.role)} role` : request.need?.conflicts ? `${CONFLICT_SETTINGS[request.need.conflicts]?.label || ''} conflict permissions` : 'a permission';
  const text = {
    open: `You asked for ${asked} ${formatDateTime(request.at)}. Waiting for an owner or administrator.`,
    granted: `Your request for ${asked} was granted.`,
    denied: `Your request for ${asked} was declined${request.answer ? `: “${request.answer}”` : '.'}`,
    withdrawn: `You withdrew your request for ${asked}.`,
  }[request.status];
  return text ? html`<p class="ws-note" data-testid="request-status">${text}</p>` : nothing;
}

/** The request form inside a dialog: choose what to ask for, add a note, send. */
function requestForm(ui, state, dialog, { missing, action, campaignId, collection, id }) {
  const collab = ui.collab;
  const profile = collab.profile();
  const options = requestOptions(profile, missing);
  if (!options.length) return html`<p class="ws-hint">Ask an owner to change your permissions.</p>`;
  if (!state.choice || !options.some((option) => option.id === state.choice)) state.choice = options[0].id;
  const send = async () => {
    const option = options.find((entry) => entry.id === state.choice);
    state.busy = true;
    state.error = '';
    dialog.update();
    try {
      await collab.requestPermission({ need: option.need, needs: missing, action, campaignId, collection, id, note: state.note });
      state.sent = true;
      ui.notify?.success({ title: 'Request sent', description: `Owners and administrators in “${collab.state.workspace?.name || 'the workspace'}” will see it. Nothing was changed meanwhile.` });
    } catch (error) {
      state.error = error.message || 'The request could not be sent.';
    }
    state.busy = false;
    dialog.update();
  };
  if (state.sent) return html`<p class="ws-note" role="status">Request sent. You will see the answer in the workspace panel.</p>`;
  return html`
    <fieldset class="ws-choices ws-request">
      <legend class="field__label">Request</legend>
      ${options.map((option) => html`
        <label class="checkbox-field">
          <input type="radio" name="request-need" .checked=${state.choice === option.id} @change=${() => { state.choice = option.id; dialog.update(); }} />
          <span class="checkbox-field__text"><span>${option.label}</span><span class="field__hint">${option.hint}</span></span>
        </label>`)}
      <label class="field" for="request-note"><span>Note <span class="field__optional">(optional)</span></span>
        <textarea id="request-note" rows="2" maxlength="500" .value=${state.note || ''} @input=${(event) => { state.note = event.currentTarget.value; }}
          placeholder="For example: I am admitted in this court"></textarea>
      </label>
      ${state.error ? html`<p class="callout callout--error" role="alert">${state.error}</p>` : nothing}
      <div><button class="button button--small" type="button" ?disabled=${state.busy} @click=${send} data-testid="send-request">${state.busy ? 'Sending…' : 'Request permission'}</button></div>
    </fieldset>
  `;
}

/**
 * Explains a blocked action: what it needs, the member's role, who can
 * grant it, and lets them ask. Nothing has changed when this opens.
 */
export function openRestrictedDialog(ui, { missing = [], action = 'do that', campaignId = null, collection = null, id = null, impersonation = false }) {
  const collab = ui.collab;
  const state = { choice: null, note: '', sent: false, busy: false, error: '' };
  let unsubscribe = () => {};
  const dialog = openDialog({
    size: 'sm',
    className: 'ws-surface ws-restricted',
    content: (ref) => {
      const workspace = collab.state.workspace;
      const profile = collab.profile();
      const needs = missing.map((need) => describeNeed(need));
      return html`
        ${dialogHeader(ref, { title: impersonation ? 'Only the attorney can do this' : 'Permission needed', description: impersonation
          ? 'Approvals and signatures can only be given by the attorney themselves. Record the approval instead, naming the attorney.'
          : `To ${action} in “${workspace?.name || 'this workspace'}”, you need a permission you do not have.` })}
        <div class="dialog__body" data-testid="restricted-dialog">
          <p class="ws-restricted__unchanged">${icon('info', 14)}Nothing was changed.</p>
          ${impersonation ? nothing : html`
            <dl class="ws-needs">
              ${needs.map((need) => html`<div><dt>${need.short}</dt><dd>${need.who}.</dd></div>`)}
              <div><dt>You</dt><dd>${article(profileLabel(profile))}${profile.conflicts !== 'default' ? html` · ${CONFLICT_SETTINGS[profile.conflicts].label} conflict permissions` : nothing}</dd></div>
            </dl>
            <p class="ws-hint">${grantersText(workspace)}</p>
            ${requestStatus(collab.myRequest())}
            ${collab.myRequest()?.status === 'open' ? nothing : requestForm(ui, state, ref, { missing, action, campaignId, collection, id })}
          `}
        </div>
        <div class="dialog__footer"><button class="button button--secondary" type="button" autofocus @click=${() => ref.close()}>Close</button></div>
      `;
    },
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());
  return dialog;
}

/** A change the workspace held anyway (a viewer's edit, permissions changed meanwhile): said once. */
function openHeldDialog(ui, { count, needs }) {
  const collab = ui.collab;
  const state = { choice: null, note: '', sent: false, busy: false, error: '' };
  const actions = [...new Set(needs.map((need) => describeNeed(need).action))];
  let unsubscribe = () => {};
  const dialog = openDialog({
    size: 'sm',
    className: 'ws-surface ws-restricted',
    content: (ref) => html`
      ${dialogHeader(ref, { title: count === 1 ? 'Your change needs permission' : 'Your changes need permission', description: `Your permissions in “${collab.state.workspace?.name || 'this workspace'}” do not let you ${listText(actions) || 'make that change'}.` })}
      <div class="dialog__body" data-testid="held-dialog">
        <p>${count === 1 ? 'The change was' : 'The changes were'} kept on this device and held for review instead of being shared. ${count === 1 ? 'It is' : 'They are'} not lost: an owner, an administrator or another member allowed to decide can allow ${count === 1 ? 'it' : 'them'}, and you can withdraw ${count === 1 ? 'it' : 'them'} in the workspace panel.</p>
        ${requestStatus(collab.myRequest())}
        ${collab.myRequest()?.status === 'open' ? nothing : requestForm(ui, state, ref, { missing: needs, action: listText(actions) })}
      </div>
      <div class="dialog__footer">
        <button class="button button--secondary" type="button" @click=${() => { ref.close(); ui.actions.openWorkspaceDecisions?.(); }}>Review in Workspaces</button>
        <button class="button" type="button" autofocus @click=${() => ref.close()}>OK</button>
      </div>
    `,
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());
}

/**
 * The app's permission checks (ui.permissions).
 */
export function createPermissions(ui) {
  const shownHeld = new Set();
  let expectHeldUntil = 0;

  const notShared = (campaignId) => !ui.collab || !ui.collab.sharedIn(campaignId);

  let lastNotice = { action: null, at: 0 };
  /** Offline: the action goes ahead, and is held for review later. Said once per action. */
  function heldNotice(missing, action) {
    expectHeldUntil = Date.now() + 15000;
    if (lastNotice.action === action && Date.now() - lastNotice.at < 10000) return;
    lastNotice = { action, at: Date.now() };
    const needs = [...new Set(missing.map((need) => describeNeed(need).short.toLowerCase()))];
    ui.notify?.warning({
      title: 'Kept for review',
      description: `You are offline, and your permissions do not let you ${action} (${listText(needs)} needed). The change is kept on this device; when you reconnect it waits until an authorised member allows it.`,
    });
  }

  return {
    /**
     * Before changing a shared record: true to go ahead. Online, a change
     * the member may not make is blocked with an explanation (false).
     * Offline it goes ahead and is held for review later.
     */
    allowChange({ campaignId, collection, before = null, after = null, action = null }) {
      if (notShared(campaignId)) return true;
      const verdict = ui.collab.check({ campaignId, collection, before, after });
      if (verdict.allowed) return true;
      const what = action || verdict.actions[0] || 'make this change';
      if (verdict.impersonation || !verdict.offline) {
        openRestrictedDialog(ui, { missing: verdict.missing, action: what, campaignId, collection, id: after?.id || before?.id, impersonation: verdict.impersonation });
        return false;
      }
      heldNotice(verdict.missing, what);
      return true;
    },
    /**
     * Before starting an action that needs `anyOf` (any one capability is
     * enough, as recording approval or approving personally), checked
     * before its dialog opens.
     */
    allowAction({ campaignId, anyOf = [], action, collection = null, id = null }) {
      if (notShared(campaignId)) return true;
      const profile = ui.collab.profile();
      if (!anyOf.length || anyOf.some((need) => can(profile, need))) return true;
      // Explain the permission most members would ask for.
      const missing = [anyOf.find((need) => RECORDING_NEEDS.has(need)) || anyOf[0]];
      if (!can(profile, C.EDIT)) missing.unshift(C.EDIT);
      if (!(ui.collab.isOffline() || ui.collab.state.runtime !== 'ready')) {
        openRestrictedDialog(ui, { missing, action, campaignId, collection, id });
        return false;
      }
      heldNotice(missing, action);
      return true;
    },
    /** What this member may do here: { shared, profile, can(capability) }. */
    context(campaignId) {
      const shared = !notShared(campaignId);
      const profile = shared ? ui.collab.profile() : null;
      return {
        shared,
        profile,
        can: (capability) => !shared || can(profile, capability),
        me: shared ? ui.collab.state.workspace?.me : null,
        name: shared ? (ui.collab.state.workspace?.members || []).find((member) => member.id === ui.collab.state.workspace?.me)?.name || ui.collab.state.info?.displayName || '' : '',
      };
    },
    /** Called by the engine when the workspace held changes of this member. */
    noteHeld({ count, needs, offline }) {
      if (offline || Date.now() < expectHeldUntil) return;
      const key = [...needs].sort().join(',');
      if (shownHeld.has(key)) return;
      shownHeld.add(key);
      openHeldDialog(ui, { count, needs });
    },
    openRestrictedDialog: (options) => openRestrictedDialog(ui, options),
  };
}

/** For the members dialog and request answers: whether `actor` may manage `member`. */
export function mayManage(actor, member) {
  return canManageMember(memberProfile(actor), memberProfile(member));
}
