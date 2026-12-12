/**
 * Workspaces: the connectivity button in the app bar, the pop-out panel it
 * opens and the dialogs for creating, joining and managing a workspace,
 * choosing shared campaigns and deciding conflicts.
 *
 * The panel and its dialogs are a dark "ink" surface in both light and dark
 * themes (styles/workspace.css re-declares the semantic tokens inside it).
 * Wording is plain English: no network or synchronisation jargon.
 */
import { html, nothing } from 'lit-html';
import { state } from '../lib/state.js';
import { icon } from '../lib/ui/icons.js';
import { openDialog, dialogHeader, confirmDialog, chooseDialog } from '../lib/ui/dialog.js';
import { formatDateTime, pluralize } from '../lib/ui/format.js';
import {
  ROLES, ROLE_IDS, roleLabel, profileLabel, assignableRoles, canManageMember, CAPABILITIES, CONFLICT_SETTINGS, CONFLICT_IDS,
  describeNeed, suggestedGrant, memberProfile,
} from '../lib/collab/permissions.js';
import { COLLECTIONS } from '../lib/collab/model.js';
import { blockText } from '../lib/collab/doc-summary.js';

const JOIN_ERRORS = {
  'wrong-password': 'That password is not right for this workspace (or, if it needs several, one of them is not; or your organisation key does not match).',
  unreachable: 'No workspace with that name and password could be reached. Check them, or try again when someone who already belongs is online: a workspace lives on its members’ devices, so one of them must be online to let you in.',
  declined: 'An owner or administrator declined your request to join this workspace.',
  'org-required': 'This workspace only admits members of a particular organisation. Add your organisation’s name and key in Settings › Organisation, then try again.',
  'no-organisation': 'Add and select your organisation in Settings › Organisation first.',
  'password-needed': 'Enter the workspace’s current password (all of them, if it has several) to change how people join.',
  removed: 'You were removed from this workspace, so its password no longer lets you in.',
  busy: 'Too many attempts were made just now. Wait a few minutes, then try again.',
  failed: 'A member was found but could not let you in. Try again in a moment.',
  'runtime-unavailable': 'Sharing with a team needs the ClassAct desktop app.',
  'runtime-lost': 'ClassAct lost contact with its collaboration service. Try again.',
};

const JOIN_STAGES = {
  preparing: 'Preparing…',
  searching: 'Looking for members of the workspace…',
  handshake: 'Checking the password with a member…',
  admitting: 'A member is letting you in…',
  pending: 'Your request reached a member.',
};

/** Up to four passwords beyond the main one; joining needs every one, in any order. */
const MAX_EXTRA_PASSWORDS = 4;

/** Extra password fields, numbered from 2, and a button to add another. */
function extraPasswordFields({ prefix, count, onAdd, autocomplete = 'off', disabled = false, label = 'Password' }) {
  return html`
    ${Array.from({ length: count }, (_, index) => html`
      <label class="field" for=${`${prefix}-${index + 2}`}>
        ${label} ${index + 2}
        <input id=${`${prefix}-${index + 2}`} name="extraPassword" type="password" autocomplete=${autocomplete} ?disabled=${disabled} />
      </label>`)}
    ${count < MAX_EXTRA_PASSWORDS ? html`<div><button class="link-button" type="button" ?disabled=${disabled} @click=${onAdd} data-testid=${`${prefix}-add`}>${icon('plus', 14)}Add another password</button></div>` : nothing}
  `;
}

const extraPasswordsOf = (form) => [...form.querySelectorAll('[name="extraPassword"]')].map((input) => input.value).filter(Boolean);

/** Requests to join this device made that wait for approval, with the code to give the person letting them in. */
function pendingSection(ui) {
  const collab = ui.collab;
  const pending = collab.state.info?.pending || [];
  if (!pending.length) return nothing;
  return html`
    <section class="ws-section" aria-labelledby="ws-pending-title" data-testid="pending-joins">
      <h3 class="ws-section__title" id="ws-pending-title">Waiting to be let in</h3>
      <ul class="ws-list">
        ${pending.map((entry) => html`
          <li class="ws-list__item">
            <div class="ws-list__main">
              <span class="ws-list__name">${entry.name}</span>
              <span class="ws-list__meta">Asked ${when(entry.requestedAt)}${entry.lastResult && entry.lastResult !== 'pending' ? ' · no member reachable just now' : ''}</span>
            </div>
            <div class="ws-list__actions">
              <button class="button button--ghost button--small" type="button" @click=${() => run(ui, () => collab.cancelPending(entry.id))}>Withdraw</button>
            </div>
          </li>`)}
      </ul>
      <p class="ws-hint">An owner or administrator needs to let you in; your code is <strong class="ws-code">${collab.state.info?.fingerprint || ''}</strong>, which they see beside your request. ClassAct keeps asking while it is open and tells you when you are in.</p>
    </section>
  `;
}

function errorText(error) {
  return JOIN_ERRORS[error?.code] || error?.message || 'Something went wrong.';
}

function memberName(workspace, id) {
  if (!id) return 'Someone';
  const member = workspace?.members?.find((entry) => entry.id === id);
  if (!member) return 'A former member';
  return member.id === workspace.me ? 'You' : member.name || 'A member';
}

function when(value) {
  if (!value) return '';
  try {
    return formatDateTime(value);
  } catch {
    return '';
  }
}

/* App bar button ---------------------------------------------------------------- */

export function connectivityButton(ui) {
  const collab = ui.collab;
  if (!collab) return nothing;
  const indicator = collab.indicator();
  return html`
    <button class="button button--ghost button--icon app-bar__connectivity" type="button" data-tone=${indicator.tone}
      aria-label=${`Workspace: ${indicator.label}`} title=${indicator.detail} data-testid="connectivity"
      @click=${() => openWorkspacePanel(ui)}>
      ${icon('network', 18)}
      <span class="app-bar__connectivity-dot" aria-hidden="true"></span>
    </button>
  `;
}

/** The small tag on a campaign shared in the active workspace. */
export function workspaceTag(ui, campaignId) {
  const name = ui.collab?.sharedIn(campaignId);
  if (!name) return nothing;
  return html`<span class="workspace-tag" title=${`Shared in the workspace “${name}”`}>${icon('network', 11)}<span class="workspace-tag__name">${name}</span></span>`;
}

/* The panel --------------------------------------------------------------------- */

let panel = null;

export function openWorkspacePanel(ui) {
  if (panel) return;
  const collab = ui.collab;
  // Looks for the collaboration service again, in case it has started since.
  if (collab.state.runtime !== 'ready') collab.retry();
  let unsubscribe = () => {};
  panel = openDialog({
    size: 'md',
    className: 'ws-surface ws-panel',
    content: (dialog) => panelContent(ui, dialog),
    onClose: () => {
      unsubscribe();
      panel = null;
    },
  });
  unsubscribe = collab.subscribe(() => panel?.update());
}

/** Without a workspace: what working on this device means. */
function statusBlock(collab) {
  const indicator = collab.indicator();
  return html`
    <div class="ws-status" data-tone=${indicator.tone} role="status" aria-live="polite">
      <span class="ws-status__dot" aria-hidden="true"></span>
      <div>
        <p class="ws-status__label">${indicator.label}</p>
        <p class="ws-status__detail">${indicator.detail}</p>
      </div>
    </div>
  `;
}

/**
 * In a workspace: a compact pill saying whether this device is online and
 * how many *other* members are connected to it right now ("Online · 2
 * others", "Online · only you", "Offline"), with the full explanation and
 * their names as its tooltip.
 */
export function peerText(view) {
  const workspace = view.workspace;
  const connected = (view.status?.connectedMembers || []).filter((id) => id !== workspace.me);
  if (view.status?.offline || workspace.offline) return 'Offline';
  if (!view.online || view.status?.networkOnline === false) return 'No network';
  return connected.length ? `Online · ${connected.length} ${connected.length === 1 ? 'other' : 'others'}` : 'Online · only you';
}

function statusPill(collab, view) {
  const indicator = collab.indicator();
  const workspace = view.workspace;
  const connected = (view.status?.connectedMembers || []).filter((id) => id !== workspace.me);
  const text = indicator.tone === 'error' ? indicator.label : peerText(view);
  const names = connected.map((id) => memberName(workspace, id));
  return html`
    <span class="ws-pill-wrap">
      <span class="ws-pill" data-tone=${indicator.tone} tabindex="0" aria-describedby="ws-status-tip" data-testid="workspace-status">
        <span class="ws-pill__dot" aria-hidden="true"></span>
        <span role="status">${text}</span>
      </span>
      <span class="ws-pill__tip" role="tooltip" id="ws-status-tip">
        <span class="ws-pill__tip-label">${indicator.label}</span>
        <span>${indicator.detail}</span>
        <span>${names.length
          ? `Connected to you now: ${names.join(', ')} (${names.length === 1 ? '1 other member' : `${names.length} other members`}).`
          : 'No other member is connected to this device right now.'}</span>
        ${!view.waiting && view.lastSyncedAt
          ? html`<span class="ws-pill__tip-meta">All changes from this device delivered · ${when(view.lastSyncedAt)}</span>` : nothing}
      </span>
    </span>
  `;
}

/** Where this device's changes stand, when anything is other than "all shared". */
function syncSection(ui) {
  const collab = ui.collab;
  const summary = collab.sync();
  const lines = summary.lines.filter((line) => line.kind !== 'synced');
  if (!lines.length) return nothing;
  return html`
    <ul class="ws-sync" data-testid="sync-summary">
      ${lines.map((line) => html`
        <li class="ws-sync__item" data-kind=${line.kind}>
          <span class="ws-sync__dot" aria-hidden="true"></span>
          <div class="ws-sync__main">
            <p class="ws-sync__text">${line.text}</p>
            <p class="ws-sync__hint">${line.hint}</p>
          </div>
          ${line.kind === 'problem' ? html`<button class="button button--secondary button--small" type="button" @click=${() => collab.retry()}>Retry</button>` : nothing}
        </li>`)}
    </ul>
  `;
}

/** The panel's header, with the status pill beside the close button, where focus starts (not on the pill, whose tooltip would cover the panel). */
function panelHeader(dialog, { title, description, status = nothing }) {
  return html`
    <header class="dialog__header ws-panel__header">
      <div class="ws-panel__heading">
        <h2 class="dialog__title" id=${dialog.titleId}>${title}</h2>
        ${description ? html`<p class="dialog__description" id=${dialog.descriptionId}>${description}</p>` : nothing}
      </div>
      <div class="ws-panel__header-end">
        ${status}
        <button class="icon-button" type="button" aria-label="Close" autofocus @click=${() => dialog.close('cancel')}>${icon('x', 18)}</button>
      </div>
    </header>
  `;
}

function panelContent(ui, dialog) {
  const collab = ui.collab;
  const view = collab.state;
  const workspace = view.workspace;
  const saved = view.info?.workspaces || [];
  const runtimeMissing = view.runtime === 'unavailable' || view.runtime === 'connecting';
  return html`
    ${panelHeader(dialog, {
      title: workspace ? workspace.name : 'Workspace',
      description: workspace ? `You are ${profileArticle(workspace)}.` : 'Share chosen campaigns with your team, or keep working on your own.',
      status: workspace ? statusPill(collab, view) : nothing,
    })}
    <div class="dialog__body ws-panel__body">
      ${workspace ? nothing : statusBlock(collab)}
      ${view.lastError ? html`<p class="callout callout--error" role="alert">${view.lastError}</p>` : nothing}
      ${runtimeMissing && !workspace ? html`
        <p class="ws-note">${view.runtime === 'connecting'
          ? 'Connecting to the collaboration service on this device…'
          : 'This copy of ClassAct is running in a browser without its collaboration service. Open the ClassAct desktop app (or start it with npm run dev:collab) to create or join a workspace. Everything else works as usual.'}</p>
      ` : nothing}
      ${workspace ? activeSections(ui, dialog) : nothing}
      ${!workspace && !runtimeMissing ? html`
        <div class="ws-actions ws-actions--stack">
          <button class="button" type="button" @click=${() => openCreateDialog(ui)}>${icon('plus', 16)}Create a workspace</button>
          <button class="button button--secondary" type="button" @click=${() => openJoinDialog(ui)}>${icon('users', 16)}Join a workspace</button>
        </div>
      ` : nothing}
      ${workspace ? nothing : pendingSection(ui)}
      ${workspace ? nothing : savedSection(ui, saved, workspace)}
    </div>
  `;
}

function roleArticle(role) {
  const label = roleLabel(role).toLowerCase();
  return /^[aeiou]/.test(label) ? `an ${label}` : `a ${label}`;
}

/** "an editor and an attorney", "an administrator" … */
function profileArticle(member) {
  const profile = memberProfile(member);
  return `${roleArticle(profile.role)}${profile.attorney ? ' and an attorney' : ''}`;
}

function savedSection(ui, saved, workspace) {
  const others = saved.filter((entry) => entry.id !== workspace?.id);
  if (!others.length) return nothing;
  return html`
    <section class="ws-section" aria-labelledby="ws-saved-title">
      <h3 class="ws-section__title" id="ws-saved-title">${workspace ? 'Other workspaces on this device' : 'Your workspaces'}</h3>
      <ul class="ws-list">
        ${others.map((entry) => html`
          <li class="ws-list__item">
            <div class="ws-list__main">
              <span class="ws-list__name">${entry.name}</span>
              <span class="ws-list__meta">${entry.left ? 'Left workspace' : `${entry.createdHere ? 'Created' : 'Joined'} ${when(entry.joinedAt)}`}</span>
            </div>
            <div class="ws-list__actions">
              ${entry.left
                ? html`<button class="button button--secondary button--small" type="button" @click=${() => openJoinDialog(ui, entry.name)}>Rejoin</button>`
                : html`<button class="button button--secondary button--small" type="button" @click=${() => run(ui, () => ui.collab.open(entry.id))}>${workspace ? 'Switch' : 'Connect'}</button>`}
              <button class="button button--ghost button--small" type="button" @click=${() => forget(ui, entry)}>Forget</button>
            </div>
          </li>
        `)}
      </ul>
    </section>
  `;
}

async function run(ui, task) {
  try {
    await task();
  } catch (error) {
    ui.notify?.error({ title: 'That didn’t work', description: errorText(error) });
  }
}

async function forget(ui, entry) {
  const confirmed = await confirmDialog({
    title: `Forget “${entry.name}”?`,
    body: entry.left
      ? 'This removes the workspace from your list. Campaigns already here stay on this device.'
      : 'This device stops being able to reconnect without the name and password. Campaigns already here stay on this device. You remain a member until you rejoin and leave, or an administrator removes you.',
    confirmLabel: 'Forget workspace',
    tone: 'danger',
  });
  if (confirmed) await run(ui, () => ui.collab.forget(entry.id));
}

function activeSections(ui, dialog) {
  const collab = ui.collab;
  const view = collab.state;
  const workspace = view.workspace;
  const shared = workspace.campaigns.filter((campaign) => campaign.included);
  const online = new Set(view.status?.connectedMembers || []);
  const members = workspace.members.filter((member) => !member.revoked);
  const canCampaigns = collab.can(CAPABILITIES.MANAGE_CAMPAIGNS);
  return html`
    ${!collab.can(CAPABILITIES.EDIT) && workspace.role ? html`<p class="ws-note">As a viewer you receive the team’s changes. Changes you make are kept on this device and held for review until someone allows them.</p>` : nothing}
    ${syncSection(ui)}
    <div class="ws-box">
      <section class="ws-section" aria-labelledby="ws-campaigns-title">
        <div class="ws-section__head">
          <h3 class="ws-section__title" id="ws-campaigns-title">Shared campaigns</h3>
          ${canCampaigns ? html`<button class="button button--ghost button--small" type="button" @click=${() => openCampaignsDialog(ui)}>${icon('plus', 14)}Add</button>` : nothing}
        </div>
        ${shared.length ? html`
          <ul class="ws-list">
            ${shared.map((campaign) => {
              const local = state.campaigns.find((item) => item.id === campaign.id);
              return html`
                <li class="ws-list__item">
                  <div class="ws-list__main">
                    <span class="ws-list__name">${local?.title || campaign.title || 'Untitled campaign'}</span>
                    <span class="ws-list__meta">Added by ${memberName(workspace, campaign.by)} · ${when(campaign.firstIncludedAt || campaign.at)}</span>
                  </div>
                  ${canCampaigns ? html`<div class="ws-list__actions"><button class="button button--ghost button--small" type="button" @click=${() => removeCampaign(ui, campaign, local)}>Remove</button></div>` : nothing}
                </li>`;
            })}
          </ul>
        ` : html`<p class="ws-empty">No campaigns are shared yet.${canCampaigns ? ' Add one to start working on it together.' : ''}</p>`}
      </section>
      <section class="ws-section" aria-labelledby="ws-members-title">
        <div class="ws-section__head">
          <h3 class="ws-section__title" id="ws-members-title">Members</h3>
          <button class="button button--ghost button--small" type="button" @click=${() => openMembersDialog(ui)}>${collab.can(CAPABILITIES.MANAGE_MEMBERS) ? 'Manage' : 'Details'}</button>
        </div>
        <ul class="ws-members">
          ${members.map((member) => {
            const isMe = member.id === workspace.me;
            const here = isMe || online.has(member.id);
            const presence = view.presence.get(member.id);
            const doc = presence?.doc ? state.submissions.find((item) => item.id === presence.doc) : null;
            return html`
              <li class="ws-members__item">
                <span class="ws-presence" data-online=${here ? 'yes' : 'no'} title=${here ? 'Online now' : 'Not online now'}></span>
                <span class="ws-members__name">${member.name}${isMe ? html` <span class="ws-muted">(you)</span>` : nothing}</span>
                <span class="ws-members__role">${profileLabel(member)}</span>
                ${doc && !isMe ? html`<span class="ws-members__doing">Editing “${doc.title || 'Untitled document'}”</span>` : nothing}
              </li>`;
          })}
        </ul>
        ${members.some((member) => member.id !== workspace.me && !online.has(member.id))
          ? html`<p class="ws-hint">Members who are not online may have changes you have not received yet.</p>` : nothing}
      </section>
    </div>
    <div class="ws-folds">
      ${conflictsSection(ui, view.conflicts, collab.requestsForMe(), collab.can(CAPABILITIES.MANAGE_MEMBERS) ? workspace.joinRequests || [] : [])}
      ${activitySection(ui, workspace, view.activity)}
    </div>
    ${pendingSection(ui)}
    ${savedSection(ui, view.info?.workspaces || [], workspace)}
    <div class="ws-actions">
      ${collab.can(CAPABILITIES.MANAGE_WORKSPACE) ? html`
        <button class="button button--secondary button--small" type="button" @click=${() => openSettingsDialog(ui)}>${icon('settings', 14)}Workspace settings</button>
        <button class="button button--secondary button--small" type="button" data-testid="ws-open-security" @click=${() => openSettingsDialog(ui, { tab: 'security' })}>${icon('shield', 14)}Security</button>` : nothing}
      <div class="ws-actions__membership">
        <button class="button button--ghost button--small ws-disconnect" type="button" data-testid="workspace-disconnect"
          @click=${() => run(ui, () => ui.collab.disconnect())}>Disconnect</button>
        <button class="button button--ghost button--small ws-danger" type="button" @click=${() => leave(ui)}>Leave workspace</button>
      </div>
    </div>
  `;
}

const CONFLICTS_LISTED = 4;

/**
 * Clashes and held changes waiting for a decision, and permission requests
 * this member can answer. Open while there is at most one; with more, it
 * folds to "Conflicts (n)" so the panel stays short.
 */
function conflictsSection(ui, conflicts, requests = [], joins = []) {
  const count = conflicts.length + requests.length + joins.length;
  const listed = conflicts.slice(0, CONFLICTS_LISTED);
  // "Decisions" once people asking to join or for permissions are among them.
  const title = requests.length || joins.length ? 'Decisions' : 'Conflicts';
  return html`
    <details class="ws-fold ws-fold--conflicts" data-attention=${count ? 'yes' : 'no'} ?open=${count <= 1 || joins.length > 0}>
      <summary class="ws-fold__summary">
        <h3 class="ws-section__title">${title}${count > 1 ? ` (${count})` : ''}</h3>
        ${icon('chevronDown', 14)}
      </summary>
      <div class="ws-fold__body">
        ${count ? html`
          <ul class="ws-clashes">
            ${joins.map((request) => html`
              <li class="ws-clashes__item" data-kind="join">
                <span class="ws-clashes__title">${request.name} asks to join</span>
                <span class="ws-clashes__detail">Code ${request.fingerprint} · ${when(request.requestedAt)}</span>
              </li>`)}
            ${listed.map((conflict) => {
              const heading = conflictHeading(ui, conflict);
              return html`
                <li class="ws-clashes__item" data-kind=${conflict.kind}>
                  <span class="ws-clashes__title">${heading.title}</span>
                  <span class="ws-clashes__detail">${heading.detail}</span>
                </li>`;
            })}
            ${requests.slice(0, Math.max(0, CONFLICTS_LISTED - listed.length)).map((request) => html`
              <li class="ws-clashes__item" data-kind="request">
                <span class="ws-clashes__title">${memberName(ui.collab.state.workspace, request.by)} asks for ${needLabel(request.need)}</span>
                <span class="ws-clashes__detail">${request.action ? `To ${request.action}. ` : ''}${when(request.at)}</span>
              </li>`)}
          </ul>
          <div class="ws-fold__row">
            <p class="ws-hint">${count > CONFLICTS_LISTED ? `And ${count - CONFLICTS_LISTED} more. ` : ''}Everything else is still being shared.</p>
            <button class="button button--small" type="button" @click=${() => openConflictsDialog(ui)}>Review</button>
          </div>
        ` : html`<p class="ws-empty">No conflicts right now.</p>`}
      </div>
    </details>
  `;
}

/** "attorney status", "the Administrator role", "Full conflict permissions" … */
function needLabel(need = {}) {
  const parts = [];
  if (need.role) parts.push(`the ${roleLabel(need.role)} role`);
  if (need.attorney === true) parts.push('attorney status');
  if (need.attorney === false) parts.push('no attorney status');
  if (need.conflicts) parts.push(`${CONFLICT_SETTINGS[need.conflicts]?.label || ''} conflict permissions`);
  return parts.join(' and ') || 'a permission';
}

/** The red banner under the app bar while this member's own changes have unresolved conflicts. */
export function conflictBanner(ui) {
  const attention = ui.collab?.attention();
  if (!attention) return nothing;
  const label = { resolvable: 'Resolve conflicts', others: 'Review status', mixed: 'Open Workspaces' }[attention.kind];
  return html`
    <div class="ws-banner" role="status" data-kind=${attention.kind} data-testid="conflict-banner">
      <div class="ws-banner__inner">
        ${icon('alert', 16)}
        <p class="ws-banner__text">${attention.text}</p>
        <button class="ws-banner__action" type="button" @click=${() => openConflictsDialog(ui)}>${label}</button>
      </div>
    </div>
  `;
}

/** Who changed what lately: folded until asked for. */
function activitySection(ui, workspace, activity) {
  return html`
    <details class="ws-fold ws-fold--activity">
      <summary class="ws-fold__summary">
        <h3 class="ws-section__title">Recent activity</h3>
        ${icon('chevronDown', 14)}
      </summary>
      <div class="ws-fold__body">
        ${activityList(workspace, activity, 6)}
        ${coalesce(activity).length > 6 ? html`
          <div class="ws-fold__row ws-fold__row--end">
            <button class="button button--ghost button--small" type="button" @click=${() => openActivityDialog(ui)}>Show all</button>
          </div>` : nothing}
      </div>
    </details>
  `;
}

async function removeCampaign(ui, campaign, local) {
  const title = local?.title || campaign.title || 'this campaign';
  const confirmed = await confirmDialog({
    title: `Stop sharing “${title}”?`,
    body: 'It stays on every device that already has it, including yours, but changes to it are no longer shared through this workspace. Removing it cannot erase copies other members already have.',
    confirmLabel: 'Stop sharing',
  });
  if (confirmed) await run(ui, () => ui.collab.excludeCampaign(campaign.id));
}

async function leave(ui) {
  const workspace = ui.collab.state.workspace;
  if (!workspace) return;
  const members = workspace.members.filter((member) => !member.revoked && member.id !== workspace.me);
  if (workspace.role === 'owner' && !members.some((member) => member.role === 'owner')) {
    const choice = await chooseDialog({
      title: 'The sole owner cannot leave',
      body: members.length
        ? 'Assign another member as an owner to leave, or dissolve the workspace for everyone.'
        : 'Add another member and assign them as an owner to leave, or dissolve the workspace for everyone.',
      choices: [
        ...(members.length ? [{ value: 'assign', label: 'Assign a new owner' }] : []),
        { value: 'dissolve', label: 'Dissolve Workspace' },
      ],
    });
    if (choice === 'dissolve') await dissolve(ui);
    if (choice === 'assign' && await assignOwner(ui, members)) await leave(ui);
    return;
  }

  const options = { forget: false, deleteLocalCopies: false };
  const confirmed = await confirmDialog({
    title: `Leave “${workspace.name}”?`,
    body: html`
      <p class="dialog__text">Your membership ends. If you rejoin, you’ll go through the workspace’s usual joining process as a new member.</p>
      <fieldset class="ws-choices">
        <legend class="field__label">On this device</legend>
        <label class="checkbox-field">
          <input type="checkbox" @change=${(event) => { options.forget = event.currentTarget.checked; }} />
          <span class="checkbox-field__text"><span>Forget this workspace</span>
            <span class="field__hint">Remove it from your workspace list.</span></span>
        </label>
        <label class="checkbox-field">
          <input type="checkbox" @change=${(event) => { options.deleteLocalCopies = event.currentTarget.checked; }} />
          <span class="checkbox-field__text"><span>Delete local copies</span>
            <span class="field__hint">Delete the workspace’s campaigns and their records, documents and files from this device.</span></span>
        </label>
      </fieldset>
    `,
    confirmLabel: 'Leave workspace',
    tone: 'danger',
  });
  if (!confirmed) return;
  try {
    await ui.collab.leave(options);
  } catch (error) {
    if (error.code === 'last-owner') await leave(ui);
    else ui.notify?.error({ title: 'Couldn’t leave workspace', description: errorText(error) });
  }
}

async function assignOwner(ui, members) {
  let memberId = members[0].id;
  const confirmed = await confirmDialog({
    title: 'Assign a new owner',
    body: html`
      <label class="field">
        New owner
        <select class="control" @change=${(event) => { memberId = event.currentTarget.value; }}>
          ${members.map((member) => html`<option value=${member.id}>${member.name}</option>`)}
        </select>
      </label>
    `,
    confirmLabel: 'Assign owner',
  });
  if (!confirmed) return false;
  try {
    await ui.collab.setRole(memberId, 'owner');
    return true;
  } catch (error) {
    ui.notify?.error({ title: 'Couldn’t assign a new owner', description: errorText(error) });
    return false;
  }
}

async function dissolve(ui, settingsDialog = null) {
  const workspace = ui.collab.state.workspace;
  if (!workspace) return;
  const confirmed = await confirmDialog({
    title: `Dissolve “${workspace.name}”?`,
    body: 'Everyone’s membership ends and the workspace is removed from their list when their device receives the update. Everyone keeps the data already on their device.',
    confirmLabel: 'Dissolve Workspace',
    tone: 'danger',
  });
  if (!confirmed) return;
  await run(ui, async () => {
    await ui.collab.dissolve();
    settingsDialog?.close();
  });
}

/* Activity ---------------------------------------------------------------------------- */

function activityText(workspace, entry) {
  const who = memberName(workspace, entry.by);
  const kind = COLLECTIONS[entry.coll]?.label || 'record';
  const thing = entry.text ? `the ${kind} “${entry.text}”` : `a ${kind}`;
  switch (entry.kind) {
    case 'workspace.created': return `${who} created the workspace`;
    case 'workspace.dissolved': return `${who} dissolved the workspace`;
    case 'workspace.changed': return `${who} changed the workspace settings`;
    case 'member.joined': return `${entry.text || 'Someone'} joined`;
    case 'member.requested': return `${entry.text || 'Someone'} asked to join`;
    case 'member.admitted': return `${who} let ${entry.text || 'someone'} in${entry.role ? ` as ${roleArticle(entry.role)}` : ''}`;
    case 'member.declined': return `${who} declined ${entry.text || 'someone'}’s request to join`;
    case 'member.device': return `${entry.text || 'A member'} added a device`;
    case 'member.role': return `${who} made ${memberName(workspace, entry.member)} ${roleArticle(entry.text)}`;
    case 'member.settings': return `${who} changed ${memberName(workspace, entry.member)}’s permissions (${settingsText(entry)})`;
    case 'change.held': return `${who} made a change that needs permission${entry.text ? ` (${entry.text})` : ''}`;
    case 'permission.allowed': return `${who} allowed ${pluralize(entry.n || 0, 'change')} by ${memberName(workspace, entry.member)} once`;
    case 'permission.granted': return `${who} granted ${memberName(workspace, entry.member)} permission for ${pluralize(entry.n || 0, 'held change')}`;
    case 'permission.denied': return `${who} denied ${pluralize(entry.n || 0, 'change')} by ${memberName(workspace, entry.member)}`;
    case 'permission.withdrawn': return `${who} withdrew ${pluralize(entry.n || 0, 'held change')}`;
    case 'permission.requested': return `${who} requested a permission${entry.text ? ` to ${entry.text}` : ''}`;
    case 'permission.request-granted': return `${who} granted ${memberName(workspace, entry.member)}’s request`;
    case 'permission.request-denied': return `${who} declined ${memberName(workspace, entry.member)}’s request`;
    case 'permission.request-withdrawn': return `${who} withdrew a permission request`;
    case 'member.removed': return `${who} removed ${entry.text || 'a member'}`;
    case 'member.left': return `${entry.text || 'A member'} left`;
    case 'member.renamed': return `${entry.previous || 'A member'} is now called ${entry.text}`;
    case 'campaign.included': return `${who} shared the campaign “${entry.text || ''}”`;
    case 'campaign.excluded': return `${who} stopped sharing “${entry.text || 'a campaign'}”`;
    case 'record.created': return `${who} added ${thing}`;
    case 'record.changed': return entry.coll === 'documents' ? `${who} edited ${documentTitle(entry.rid)}` : `${who} changed ${thing}${entry.legal ? ' (approval or filing)' : ''}`;
    case 'record.deleted': return `${who} deleted ${thing}`;
    case 'record.delete-conflict': return `${who} deleted ${thing}, which someone else had changed`;
    case 'conflict.resolved': return entry.coll === 'documents' ? `${who} decided a clash in ${documentTitle(entry.rid)}` : `${who} decided a clash in ${thing}`;
    case 'document.shared': return `${who} shared ${documentTitle(entry.rid)}`;
    case 'document.edited': return `${who} edited ${documentTitle(entry.rid)}`;
    case 'document.copy-kept': return `${who}’s copy of ${documentTitle(entry.rid)} was kept separately`;
    default: return `${who} made a change`;
  }
}

function settingsText(entry) {
  const parts = [];
  if (entry.role) parts.push(roleLabel(entry.role));
  if (entry.attorney !== undefined) parts.push(entry.attorney ? 'attorney' : 'not an attorney');
  if (entry.conflicts) parts.push(`${CONFLICT_SETTINGS[entry.conflicts]?.label || entry.conflicts} conflict permissions`);
  return parts.join(', ');
}

/** Consecutive entries by the same person about the same thing read as one. */
function coalesce(entries) {
  const result = [];
  const keyOf = (entry) => {
    const kind = ['document.edited', 'record.changed'].includes(entry.kind) ? 'edit' : entry.kind;
    return `${entry.by}|${kind}|${entry.coll || ''}|${entry.rid || entry.cid || ''}`;
  };
  for (const entry of entries) {
    const previous = result[result.length - 1];
    if (previous && !entry.conflicts && !previous.conflicts && keyOf(previous) === keyOf(entry)) continue;
    result.push(entry);
  }
  return result;
}

function documentTitle(id) {
  const document = state.submissions.find((item) => item.id === id);
  return document ? `“${document.title || 'Untitled document'}”` : 'a document';
}

function activityList(workspace, raw, limit = Infinity) {
  const entries = coalesce(raw).slice(0, limit);
  if (!entries.length) return html`<p class="ws-empty">Nothing yet.</p>`;
  return html`
    <ol class="ws-activity">
      ${entries.map((entry) => html`
        <li class="ws-activity__item">
          <span class="ws-activity__text">${activityText(workspace, entry)}${entry.conflicts ? html` <span class="ws-flag">· needs a decision</span>` : nothing}</span>
          <time class="ws-activity__time" datetime=${entry.at}>${when(entry.at)}</time>
        </li>`)}
    </ol>
  `;
}

function openActivityDialog(ui) {
  const collab = ui.collab;
  let unsubscribe = () => {};
  const dialog = openDialog({
    size: 'md',
    className: 'ws-surface',
    content: (ref) => html`
      ${dialogHeader(ref, { title: 'Activity', description: 'Who changed what, as recorded in the workspace on this device.' })}
      <div class="dialog__body">${activityList(collab.state.workspace, collab.state.activity)}</div>
      <div class="dialog__footer"><button class="button button--secondary" type="button" @click=${() => ref.close()}>Close</button></div>
    `,
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());
}

/* Create and join ---------------------------------------------------------------------- */

function campaignChoices(ui, { selected, onToggle, excluding = new Set() }) {
  const campaigns = [...state.campaigns].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  const saved = new Map((ui.collab.state.info?.workspaces || []).map((entry) => [entry.id, entry.name]));
  const activeId = ui.collab.state.workspace?.id;
  if (!campaigns.length) return html`<p class="ws-empty">There are no campaigns on this device yet. You can add campaigns to the workspace later.</p>`;
  return html`
    <fieldset class="ws-choices">
      <legend class="field__label">Campaigns to share</legend>
      ${campaigns.filter((campaign) => !excluding.has(campaign.id)).map((campaign) => {
        const home = ui.collab.homeOf(campaign.id);
        const elsewhere = home && home !== activeId && saved.has(home) ? saved.get(home) : null;
        return html`
          <label class="checkbox-field">
            <input type="checkbox" .checked=${selected.has(campaign.id)} ?disabled=${Boolean(elsewhere)}
              @change=${(event) => onToggle(campaign.id, event.currentTarget.checked)} />
            <span class="checkbox-field__text">
              <span>${campaign.title || 'Untitled campaign'}</span>
              ${elsewhere ? html`<span class="field__hint">Already shared in “${elsewhere}”. A campaign can be shared in one workspace at a time.</span>` : nothing}
            </span>
          </label>`;
      })}
      <p class="field__hint">Only the campaigns you choose are shared. Everything else stays private on this device, and new campaigns are never shared unless you add them.</p>
    </fieldset>
  `;
}

function openCreateDialog(ui) {
  const collab = ui.collab;
  const selected = new Set(state.selectedCampaignId ? [state.selectedCampaignId] : []);
  const organisation = collab.state.info?.organisation || null;
  let extras = 0;
  let error = '';
  let busy = false;
  const dialog = openDialog({
    size: 'md',
    className: 'ws-surface',
    content: (ref) => html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(ref, { title: 'Create a workspace', description: 'Choose a name and a password to share with your team. Anyone with both can ask to join from their own device.' })}
        <div class="dialog__body">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          <label class="field" for="ws-create-name">
            Workspace name
            <input id="ws-create-name" name="name" type="text" required autocomplete="off" maxlength="120" autofocus />
          </label>
          <div class="form-grid">
            <label class="field" for="ws-create-password">
              Password
              <input id="ws-create-password" name="password" type="password" required minlength="8" autocomplete="new-password" />
            </label>
            <label class="field" for="ws-create-confirm">
              Repeat password
              <input id="ws-create-confirm" name="confirm" type="password" required autocomplete="new-password" />
            </label>
          </div>
          ${extraPasswordFields({ prefix: 'ws-create-password', count: extras, autocomplete: 'new-password', onAdd: () => { extras += 1; ref.update(); } })}
          <p class="field__hint">${extras
            ? 'Joining needs every password, typed in any order. Give them to different people when no one person should be able to let others in.'
            : 'Use a long password: it is what keeps others out. Neither the name nor the password is published anywhere.'}</p>
          ${organisation ? html`
            <label class="checkbox-field">
              <input type="checkbox" name="requireOrganisation" data-testid="ws-create-organisation" />
              <span class="checkbox-field__text"><span>Members must have the same organisation name and key as me</span>
                <span class="field__hint">${organisation.name} (key ${organisation.fingerprint}). Others need it in Settings › Organisation to join.</span></span>
            </label>` : html`<p class="field__hint">To admit only people from your organisation, add its name and key in Settings › Organisation first.</p>`}
          <label class="field" for="ws-create-display">
            Your name in the workspace
            <input id="ws-create-display" name="displayName" type="text" required maxlength="80" .value=${collab.state.info?.displayName || ''} />
          </label>
          ${campaignChoices(ui, { selected, onToggle: (id, on) => { if (on) selected.add(id); else selected.delete(id); ref.update(); } })}
          <p class="ws-note">${icon('info', 14)}New members wait until an owner or administrator lets them in, and have none of the workspace’s data until then. To change that, or to hide or close the workspace, open Workspace settings › Security.</p>
        </div>
        <div class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => ref.close()}>Cancel</button>
          <button class="button" type="submit" ?disabled=${busy}>${busy ? 'Creating…' : 'Create workspace'}</button>
        </div>
      </form>
    `,
  });

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    const password = form.elements.password.value;
    const extraPasswords = extraPasswordsOf(form);
    const displayName = form.elements.displayName.value.trim();
    if (!name || !displayName) error = 'Enter a workspace name and your name.';
    else if (password.length < 8) error = 'Use a password of at least 8 characters.';
    else if (password !== form.elements.confirm.value) error = 'The passwords do not match.';
    else if (extraPasswords.some((entry) => entry.length < 4)) error = 'Each additional password needs at least 4 characters.';
    else if (new Set([password, ...extraPasswords]).size !== 1 + extraPasswords.length) error = 'The passwords must all be different.';
    else error = '';
    if (error) return dialog.update();
    busy = true;
    dialog.update();
    try {
      if (displayName !== collab.state.info?.displayName) await collab.setDisplayName(displayName);
      await collab.create({ name, password, extraPasswords, requireOrganisation: Boolean(form.elements.requireOrganisation?.checked), campaignIds: [...selected] });
      dialog.close();
      ui.notify?.success({ title: 'Workspace created', description: `Share the name “${name}” and its password${extraPasswords.length ? 's' : ''} with your team. You let each person in when they ask.` });
    } catch (failure) {
      error = errorText(failure);
      busy = false;
      dialog.update();
    }
  }
}

function openJoinDialog(ui, name = '') {
  const collab = ui.collab;
  const organisation = collab.state.info?.organisation || null;
  let extras = 0;
  let error = '';
  let busy = false;
  let waiting = null;
  let unsubscribe = () => {};
  const dialog = openDialog({
    size: 'sm',
    className: 'ws-surface',
    content: (ref) => waiting ? html`
      ${dialogHeader(ref, { title: 'Waiting to be let in', description: `Your request to join “${waiting.name}” reached a member.` })}
      <div class="dialog__body" data-testid="join-waiting">
        <p>An owner or administrator of the workspace needs to let you in. Until then, none of its data is on this device.</p>
        <p class="ws-code-block">Your code <strong class="ws-code" data-testid="join-code">${waiting.fingerprint}</strong></p>
        <p class="ws-hint">They see the same code beside your request: tell it to them, so they know it is you.</p>
        <p class="ws-hint">You can close this. ClassAct keeps asking while it is open and tells you when you are in.</p>
      </div>
      <div class="dialog__footer"><button class="button" type="button" autofocus @click=${() => ref.close()}>Close</button></div>
    ` : html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(ref, { title: 'Join a workspace', description: 'Enter the workspace’s name and password exactly as you were given them.' })}
        <div class="dialog__body">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          <label class="field" for="ws-join-name">
            Workspace name
            <input id="ws-join-name" name="name" type="text" .value=${name} required autocomplete="off" autofocus ?disabled=${busy} />
          </label>
          <label class="field" for="ws-join-password">
            Password
            <input id="ws-join-password" name="password" type="password" required autocomplete="current-password" ?disabled=${busy} />
          </label>
          ${extraPasswordFields({ prefix: 'ws-join-password', count: extras, disabled: busy, onAdd: () => { extras += 1; ref.update(); } })}
          ${organisation ? html`<p class="field__hint">Joining as a member of ${organisation.name} (key ${organisation.fingerprint}), for workspaces that require it.</p>` : nothing}
          <label class="field" for="ws-join-display">
            Your name in the workspace
            <input id="ws-join-display" name="displayName" type="text" required maxlength="80" .value=${collab.state.info?.displayName || ''} ?disabled=${busy} />
          </label>
          ${busy ? html`<p class="ws-progress" role="status">${JOIN_STAGES[collab.state.joining?.stage] || 'Joining…'}</p>` : nothing}
        </div>
        <div class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => ref.close()}>Cancel</button>
          <button class="button" type="submit" ?disabled=${busy}>${busy ? 'Joining…' : 'Join'}</button>
        </div>
      </form>
    `,
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    const passwords = [form.elements.password.value, ...extraPasswordsOf(form)].filter(Boolean);
    const displayName = form.elements.displayName.value.trim();
    if (!name || !passwords.length || !displayName) {
      error = 'Enter the workspace’s name and password, and your name.';
      return dialog.update();
    }
    error = '';
    busy = true;
    dialog.update();
    try {
      if (displayName !== collab.state.info?.displayName) await collab.setDisplayName(displayName);
      const result = await collab.join({ name, passwords });
      if (result?.pending) {
        waiting = { name: result.pending.name, fingerprint: result.fingerprint };
        busy = false;
        dialog.update();
        return;
      }
      dialog.close();
      ui.notify?.success({ title: `Joined “${collab.state.workspace?.name || name}”`, description: 'Its shared campaigns are arriving on this device.' });
    } catch (failure) {
      error = errorText(failure);
      busy = false;
      dialog.update();
    }
  }
}

/* Campaigns ------------------------------------------------------------------------------ */

function openCampaignsDialog(ui) {
  const collab = ui.collab;
  const included = new Set(collab.state.workspace.campaigns.filter((campaign) => campaign.included).map((campaign) => campaign.id));
  const selected = new Set();
  let busy = false;
  const dialog = openDialog({
    size: 'md',
    className: 'ws-surface',
    content: (ref) => html`
      ${dialogHeader(ref, { title: 'Add campaigns', description: 'Members receive the campaigns you add, with their participants, evidence, documents, schedule and submissions.' })}
      <div class="dialog__body">
        ${campaignChoices(ui, { selected, excluding: included, onToggle: (id, on) => { if (on) selected.add(id); else selected.delete(id); ref.update(); } })}
      </div>
      <div class="dialog__footer">
        <button class="button button--secondary" type="button" @click=${() => ref.close()}>Cancel</button>
        <button class="button" type="button" ?disabled=${busy || !selected.size}
          @click=${async () => {
            busy = true;
            ref.update();
            await run(ui, () => collab.includeCampaigns([...selected]));
            ref.close();
          }}>${busy ? 'Sharing…' : selected.size ? `Share ${pluralize(selected.size, 'campaign')}` : 'Share'}</button>
      </div>
    `,
  });
  return dialog;
}

/* Members --------------------------------------------------------------------------------- */

/**
 * Members and their permissions. The role selector stays where it always
 * was; attorney status and conflict permissions sit in a "More settings"
 * fold under each member, closed by default. Each setting changes only
 * itself.
 */
function openMembersDialog(ui) {
  const collab = ui.collab;
  let unsubscribe = () => {};
  const open = new Set();
  const settingsFold = (member, manageable) => {
    const profile = memberProfile(member);
    const id = `member-more-${member.id.slice(0, 12)}`;
    return html`
      <details class="ws-more" ?open=${open.has(member.id)} @toggle=${(event) => { if (event.currentTarget.open) open.add(member.id); else open.delete(member.id); }}
        data-testid="member-more">
        <summary>More settings</summary>
        <div class="ws-more__body">
          <label class="checkbox-field" for=${`${id}-attorney`}>
            <input id=${`${id}-attorney`} type="checkbox" .checked=${profile.attorney} ?disabled=${!manageable} data-testid="member-attorney"
              @change=${(event) => run(ui, () => collab.setMemberSettings(member.id, { attorney: event.currentTarget.checked }))} />
            <span class="checkbox-field__text">
              <span>Is attorney</span>
              <span class="field__hint">With editing access: gives their own attorney approval, signs, and records approval and filing. Does not change the role.</span>
            </span>
          </label>
          <label class="field" for=${`${id}-conflicts`}>
            Conflict permissions
            <select id=${`${id}-conflicts`} class="control ws-select" ?disabled=${!manageable} data-testid="member-conflicts"
              @change=${(event) => run(ui, () => collab.setMemberSettings(member.id, { conflicts: event.currentTarget.value }))}>
              ${CONFLICT_IDS.map((value) => html`<option value=${value} ?selected=${value === profile.conflicts}>${CONFLICT_SETTINGS[value].label}</option>`)}
            </select>
            <span class="field__hint">${CONFLICT_SETTINGS[profile.conflicts].description}</span>
          </label>
        </div>
      </details>
    `;
  };
  const dialog = openDialog({
    size: 'md',
    className: 'ws-surface',
    content: (ref) => {
      const workspace = collab.state.workspace;
      if (!workspace) return html`${dialogHeader(ref, { title: 'Members' })}<div class="dialog__body"><p>No workspace is active.</p></div>`;
      const me = collab.profile();
      const online = new Set(collab.state.status?.connectedMembers || []);
      const active = workspace.members.filter((member) => !member.revoked);
      const removed = workspace.members.filter((member) => member.revoked);
      return html`
        ${dialogHeader(ref, { title: 'Members', description: 'Everyone has their own identity, so changes are always attributed to the person who made them.' })}
        <div class="dialog__body">
          <ul class="ws-list ws-member-list">
            ${active.map((member) => {
              const isMe = member.id === workspace.me;
              const manageable = canManageMember(me, member);
              const profile = memberProfile(member);
              return html`
                <li class="ws-list__item ws-member" data-testid="member-row" data-member=${member.name}>
                  <div class="ws-member__row">
                    <div class="ws-list__main">
                      <span class="ws-list__name"><span class="ws-presence" data-online=${isMe || online.has(member.id) ? 'yes' : 'no'}></span>${member.name}${isMe ? ' (you)' : ''}</span>
                      <span class="ws-list__meta">Joined ${when(member.joinedAt)}${profile.attorney ? ' · Attorney' : ''}${profile.conflicts !== 'default' ? ` · ${CONFLICT_SETTINGS[profile.conflicts].label} conflict permissions` : ''}</span>
                    </div>
                    <div class="ws-list__actions">
                      ${manageable && !isMe ? html`
                        <label class="sr-only" for=${`role-${member.id}`}>Role for ${member.name}</label>
                        <select id=${`role-${member.id}`} class="control ws-select" data-testid="member-role" @change=${(event) => run(ui, () => collab.setMemberSettings(member.id, { role: event.currentTarget.value }))}>
                          ${assignableRoles(me).map((role) => html`<option value=${role} ?selected=${role === profile.role}>${roleLabel(role)}</option>`)}
                        </select>
                        <button class="button button--ghost button--small ws-danger" type="button" @click=${() => removeMember(ui, member)}>Remove</button>
                      ` : html`<span class="ws-members__role">${roleLabel(profile.role)}</span>`}
                    </div>
                  </div>
                  ${settingsFold(member, manageable)}
                </li>`;
            })}
          </ul>
          ${removed.length ? html`<p class="ws-hint">Removed: ${removed.map((member) => member.name).join(', ')}.</p>` : nothing}
          <details class="ws-details">
            <summary>What each role and setting allows</summary>
            <dl class="ws-roles">
              ${ROLE_IDS.map((role) => html`<div><dt>${roleLabel(role)}</dt><dd>${ROLES[role].description}</dd></div>`)}
              <div><dt>Is attorney</dt><dd>For members who can edit: give their own attorney approval and signature, and record approval and filing. Recording an attorney’s approval is not the same as giving it: only the attorney can give their own.</dd></div>
              ${CONFLICT_IDS.map((value) => html`<div><dt>${CONFLICT_SETTINGS[value].label} conflict permissions</dt><dd>${CONFLICT_SETTINGS[value].description}</dd></div>`)}
            </dl>
          </details>
        </div>
        <div class="dialog__footer"><button class="button button--secondary" type="button" @click=${() => ref.close()}>Close</button></div>
      `;
    },
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());
}

async function removeMember(ui, member) {
  const confirmed = await confirmDialog({
    title: `Remove ${member.name}?`,
    body: `${member.name} will stop receiving changes, and the workspace’s encryption key is replaced so later changes are unreadable to them. Anything already on their device stays there: removing someone cannot erase it. Change the workspace password afterwards, so the old one cannot be used to join again.`,
    confirmLabel: 'Remove member',
    tone: 'danger',
  });
  if (!confirmed) return;
  await run(ui, async () => {
    await ui.collab.removeMember(member.id);
    ui.notify?.success({ title: `${member.name} removed`, description: 'Consider changing the workspace password in Workspace settings.' });
  });
}

/* Settings ---------------------------------------------------------------------------------- */

/** Current-password fields: one per password the workspace has. */
function currentPasswordFields(workspace, { prefix, hint }) {
  const count = Math.max(1, workspace.passwords || 1);
  return html`
    ${Array.from({ length: count }, (_, index) => html`
      <label class="field" for=${`${prefix}-${index + 1}`}>
        <span>${count > 1 ? `Current password ${index + 1}` : 'Current password'} ${hint && index === 0 ? html`<span class="field__optional">${hint}</span>` : nothing}</span>
        <input id=${`${prefix}-${index + 1}`} name="currentPassword" type="password" autocomplete="current-password" />
      </label>`)}
  `;
}

const currentPasswordsOf = (form) => [...form.querySelectorAll('[name="currentPassword"]')].map((input) => input.value).filter(Boolean);

/** How new members join, as one choice: wait for approval, or straight in with a role. */
const ADMISSION_CHOICES = [
  { value: 'approval', label: 'Wait for approval (Provisional)', hint: 'Each person waits, holding none of the workspace’s data, until an owner or administrator lets them in and chooses their role.' },
  { value: 'viewer', label: 'Join straight away as viewers', hint: 'Anyone with the name and password reads everything shared straight away.' },
  { value: 'editor', label: 'Join straight away as editors', hint: 'Anyone with the name and password reads and edits everything shared straight away.' },
  { value: 'admin', label: 'Join straight away as administrators', hint: 'Anyone with the name and password manages the workspace straight away. Only for small teams who all trust each other.' },
];

function openSettingsDialog(ui, { tab = 'general' } = {}) {
  const collab = ui.collab;
  let current = tab;
  let error = '';
  let busy = false;
  let newExtras = 0;
  const workspace = collab.state.workspace;
  // The Security choices, as the form shows them before saving.
  const security = {
    admission: workspace.admission === 'approval' ? 'approval' : workspace.defaultRole,
    joinsOpen: workspace.joinsOpen !== false,
    hidden: Boolean(workspace.hidden),
    requireOrganisation: Boolean(workspace.organisation),
  };
  const organisation = collab.state.info?.organisation || null;
  const securityNeedsPassword = () => security.requireOrganisation !== Boolean(workspace.organisation)
    || (security.hidden && !workspace.hidden && (workspace.credentialsVersion || 1) < 2);

  const dialog = openDialog({
    size: 'md',
    className: 'ws-surface',
    content: (ref) => html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(ref, { title: 'Workspace settings', description: current === 'security'
          ? 'Who can join, and how. Members already in the workspace are not affected.'
          : 'Changing the name or password keeps the same workspace, its members and their work.' })}
        <div class="ws-tabs" role="tablist" aria-label="Workspace settings">
          ${[['general', 'General'], ['security', 'Security']].map(([id, label]) => html`
            <button class="ws-tabs__tab" type="button" role="tab" aria-selected=${current === id ? 'true' : 'false'} data-testid=${`ws-settings-${id}`}
              @click=${() => { current = id; error = ''; ref.update(); }}>${label}</button>`)}
        </div>
        <div class="dialog__body" role="tabpanel">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          ${current === 'general' ? generalTab(ref) : securityTab(ref)}
        </div>
        <div class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => ref.close()}>Cancel</button>
          <button class="button" type="submit" ?disabled=${busy}>${busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    `,
  });

  function generalTab(ref) {
    return html`
      <label class="field" for="ws-settings-name">
        Workspace name
        <input id="ws-settings-name" name="name" type="text" maxlength="120" .value=${workspace.name} />
      </label>
      <div class="form-grid">
        <label class="field" for="ws-settings-password">
          <span>New password <span class="field__optional">(optional)</span></span>
          <input id="ws-settings-password" name="password" type="password" autocomplete="new-password" />
        </label>
        <label class="field" for="ws-settings-confirm">
          Repeat new password
          <input id="ws-settings-confirm" name="confirm" type="password" autocomplete="new-password" />
        </label>
      </div>
      ${extraPasswordFields({ prefix: 'ws-settings-password', count: newExtras, label: 'New password', autocomplete: 'new-password', onAdd: () => { newExtras += 1; ref.update(); } })}
      ${currentPasswordFields(workspace, { prefix: 'ws-settings-current', hint: '(needed to change the name or password)' })}
      <p class="field__hint">Members already in the workspace are not affected by a new name or password; new members use the new ones.${workspace.passwords > 1 ? ` Joining needs all ${workspace.passwords} passwords.` : ''}${workspace.passwordChangedAt ? ` Last changed ${when(workspace.passwordChangedAt)}.` : ''}</p>
      <label class="field" for="ws-settings-retention">
        Keep the activity history for
        <select id="ws-settings-retention" name="retentionDays" class="control">
          ${[[0, 'As long as the workspace exists'], [365, 'One year'], [180, 'Six months'], [90, 'Three months'], [30, 'One month']].map(([days, label]) => html`<option value=${days} ?selected=${Number(workspace.retentionDays || 0) === days}>${label}</option>`)}
        </select>
        <span class="field__hint">Older entries are deleted from every member’s copy of the history. Records themselves are not affected.</span>
      </label>
      ${workspace.role === 'owner' ? html`
        <div class="ws-actions">
          <button class="button button--ghost ws-danger" type="button" ?disabled=${busy}
            @click=${() => dissolve(ui, ref)}>Dissolve Workspace</button>
        </div>` : nothing}
    `;
  }

  function securityTab(ref) {
    const choice = ADMISSION_CHOICES.find((entry) => entry.value === security.admission) || ADMISSION_CHOICES[0];
    return html`
      <label class="field" for="ws-security-admission">
        New members
        <select id="ws-security-admission" class="control" data-testid="ws-security-admission"
          @change=${(event) => { security.admission = event.currentTarget.value; ref.update(); }}>
          ${ADMISSION_CHOICES.map((entry) => html`<option value=${entry.value} ?selected=${entry.value === security.admission}>${entry.label}</option>`)}
        </select>
        <span class="field__hint" data-tone=${security.admission === 'admin' ? 'warning' : ''}>${choice.hint}</span>
      </label>
      <label class="field" for="ws-security-admit">
        Who answers people asking to join
        <select id="ws-security-admit" name="admitBy" class="control">
          <option value="members" ?selected=${workspace.admitBy !== 'managers'}>Any member who can edit</option>
          <option value="managers" ?selected=${workspace.admitBy === 'managers'}>Owners and administrators only</option>
        </select>
        <span class="field__hint">${security.admission === 'approval' ? 'Their devices pass requests on; only owners and administrators let people in.' : 'Their devices let people in with the right name and password.'}</span>
      </label>
      <fieldset class="ws-choices">
        <legend class="field__label">Joining</legend>
        <label class="checkbox-field">
          <input type="checkbox" data-testid="ws-security-open" .checked=${security.joinsOpen} @change=${(event) => { security.joinsOpen = event.currentTarget.checked; ref.update(); }} />
          <span class="checkbox-field__text"><span>Accept requests to join</span>
            <span class="field__hint">Untick to block join attempts: nobody new can reach the workspace, even with its name and password. Members already in it keep connecting as usual.</span></span>
        </label>
        <label class="checkbox-field">
          <input type="checkbox" data-testid="ws-security-hidden" .checked=${security.hidden} @change=${(event) => { security.hidden = event.currentTarget.checked; ref.update(); }} />
          <span class="checkbox-field__text"><span>Give no sign the workspace exists</span>
            <span class="field__hint">Without the exact name and every password${workspace.organisation ? ' and organisation key' : ''}, nobody can tell whether the workspace exists: a wrong guess looks the same as a name nobody uses.</span></span>
        </label>
        <label class="checkbox-field">
          <input type="checkbox" data-testid="ws-security-organisation" ?disabled=${!organisation && !workspace.organisation} .checked=${security.requireOrganisation}
            @change=${(event) => { security.requireOrganisation = event.currentTarget.checked; ref.update(); }} />
          <span class="checkbox-field__text"><span>Members must have the same organisation name and key as me</span>
            <span class="field__hint">${workspace.organisation
              ? `Required now: ${workspace.organisation}.`
              : organisation ? `${organisation.name} (key ${organisation.fingerprint}).` : 'Add and select your organisation in Settings › Organisation first.'} The key is part of the password check and is never sent.</span></span>
        </label>
      </fieldset>
      ${securityNeedsPassword() ? currentPasswordFields(workspace, { prefix: 'ws-security-current', hint: '(needed for this change)' }) : nothing}
      ${workspace.joinRequests?.length && !security.joinsOpen ? html`<p class="ws-hint">${pluralize(workspace.joinRequests.length, 'person', 'people')} waiting to join can only be let in while requests are accepted.</p>` : nothing}
    `;
  }

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    let settings;
    if (current === 'general') {
      const name = form.elements.name.value.trim();
      const password = form.elements.password.value;
      const extras = extraPasswordsOf(form);
      const currentPasswords = currentPasswordsOf(form);
      const changing = name !== workspace.name || password;
      if (!name) error = 'Enter a name for the workspace.';
      else if (password && password.length < 8) error = 'Use a new password of at least 8 characters.';
      else if (password !== form.elements.confirm.value) error = 'The new passwords do not match.';
      else if (extras.length && !password) error = 'Enter the new main password too.';
      else if (changing && !currentPasswords.length) error = 'Enter the current password to change the name or password.';
      else error = '';
      if (error) return dialog.update();
      settings = { name, retentionDays: Number(form.elements.retentionDays.value) };
      if (password) settings.passwords = [password, ...extras];
      if (changing) settings.currentPasswords = currentPasswords;
    } else {
      const currentPasswords = currentPasswordsOf(form);
      if (securityNeedsPassword() && !currentPasswords.length) {
        error = 'Enter the current password to change this.';
        return dialog.update();
      }
      error = '';
      settings = {
        admission: security.admission === 'approval' ? 'approval' : 'open',
        admitBy: form.elements.admitBy.value,
        joinsOpen: security.joinsOpen,
        hidden: security.hidden,
      };
      if (security.admission !== 'approval') settings.defaultRole = security.admission;
      if (security.requireOrganisation !== Boolean(workspace.organisation)) settings.requireOrganisation = security.requireOrganisation;
      if (currentPasswords.length) settings.currentPasswords = currentPasswords;
    }
    busy = true;
    dialog.update();
    try {
      await collab.configure(settings);
      dialog.close();
      ui.notify?.success({ title: current === 'security' ? 'Security settings saved' : 'Workspace settings saved' });
    } catch (failure) {
      error = errorText(failure);
      busy = false;
      dialog.update();
    }
  }
}

/* Conflicts ---------------------------------------------------------------------------------- */

function valueText(value, removed) {
  if (removed || value === undefined) return 'Removed';
  if (value === null || value === '') return '(empty)';
  if (typeof value === 'string') return value.length > 400 ? `${value.slice(0, 400)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((item) => valueText(item)).join(', ');
  const label = value.label || value.title || value.name || value.attorneyName || value.event;
  if (label) return String(label);
  const text = JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function conflictHeading(ui, conflict) {
  if (conflict.kind === 'permission') {
    const workspace = ui.collab.state.workspace;
    const own = conflict.member === workspace?.me;
    return {
      title: own ? 'Your changes need permission' : `${memberName(workspace, conflict.member)}’s changes need permission`,
      detail: `${pluralize(conflict.count || 0, 'change')} waiting for authorisation.`,
      campaign: null,
    };
  }
  const description = ui.collab.describeConflict(conflict);
  const title = ui.collabRecordTitle?.(conflict.coll, conflict.rid) || '';
  const campaign = state.campaigns.find((item) => item.id === conflict.cid);
  const subject = `${description.kind.charAt(0).toUpperCase()}${description.kind.slice(1)}${title ? ` “${title}”` : ''}`;
  if (conflict.kind === 'delete') return { title: subject, detail: 'Deleted by one person while another changed it.', campaign };
  if (conflict.kind === 'doc') {
    const reasons = {
      content: 'The same passage was rewritten differently.',
      delete: 'A part was removed while someone else was editing it.',
      move: 'The same part was moved to different places.',
      attribute: 'The same setting was changed to different values.',
      format: 'The same words were formatted differently.',
    };
    return { title: subject, detail: reasons[conflict.reason] || 'Changes to the same part clashed.', campaign };
  }
  return { title: subject, detail: `${description.field || 'A field'} was changed to different values.`, campaign };
}

function candidateCards(ui, conflict, choose, verdict = { allowed: true, merged: true }) {
  const workspace = ui.collab.state.workspace;
  if (conflict.kind === 'delete') {
    return conflict.candidates.map((candidate) => html`
      <div class="ws-version">
        <p class="ws-version__by">${memberName(workspace, candidate.by)} · ${when(candidate.at)}</p>
        <p class="ws-version__value">${candidate.choice === 'delete' ? 'Delete it' : 'Keep it, with the changes'}</p>
        <button class="button button--secondary button--small" type="button" ?disabled=${!verdict.allowed} @click=${() => choose(candidate.choice)}>${candidate.choice === 'delete' ? 'Delete' : 'Keep'}</button>
      </div>`);
  }
  if (conflict.kind === 'doc') {
    return [
      ...conflict.candidates.map((candidate) => html`
        <div class="ws-version">
          <p class="ws-version__by">${memberName(workspace, candidate.by)} · ${when(candidate.at)}</p>
          <p class="ws-version__value ws-version__value--document">${candidate.removed ? 'Removed this part' : blockText(candidate.snapshot) || '(no text)'}</p>
          <button class="button button--secondary button--small" type="button" ?disabled=${!verdict.allowed} @click=${() => choose(candidate)}>Use this version</button>
        </div>`),
      conflict.reason === 'content' || conflict.reason === 'format' || conflict.reason === 'attribute' ? html`
        <div class="ws-version ws-version--merged">
          <p class="ws-version__by">As it stands now</p>
          <p class="ws-version__value">Both changes combined, as shown in the document.</p>
          <button class="button button--ghost button--small" type="button" ?disabled=${!verdict.merged} @click=${() => choose('merged')}>Keep as it is</button>
        </div>` : nothing,
    ];
  }
  return conflict.candidates.map((candidate) => html`
    <div class="ws-version">
      <p class="ws-version__by">${memberName(workspace, candidate.by)} · ${when(candidate.at)}</p>
      <p class="ws-version__value">${valueText(candidate.value, candidate.removed)}</p>
      <button class="button button--secondary button--small" type="button" ?disabled=${!verdict.allowed} @click=${() => choose(candidate)}>Use this version</button>
    </div>`);
}

const HELD_LIST_LIMIT = 30;

function heldItemText(ui, item) {
  const kind = COLLECTIONS[item.coll]?.label || 'record';
  const title = item.text || ui.collabRecordTitle?.(item.coll, item.rid) || '';
  const campaign = state.campaigns.find((entry) => entry.id === item.cid);
  const what = item.actions?.length ? item.actions.join(', ') : `${item.label || 'change'}`;
  return {
    title: `${kind.charAt(0).toUpperCase()}${kind.slice(1)}${title ? ` “${title}”` : ''}`,
    detail: `${what.charAt(0).toUpperCase()}${what.slice(1)}${campaign ? ` · ${campaign.title}` : ''} · ${when(item.at)}`,
  };
}

/** One member's held changes: summary, details on request, and what this member may decide. */
function permissionCard(ui, conflict, ref, busy, setBusy) {
  const collab = ui.collab;
  const workspace = collab.state.workspace;
  const author = workspace.members.find((member) => member.id === conflict.member);
  const verdict = collab.resolution(conflict);
  const own = verdict.own;
  const actions = (conflict.actions || []).length ? conflict.actions : (conflict.needs || []).map((need) => describeNeed(need).action);
  const count = conflict.count || conflict.ops?.length || 0;
  const grant = ref.grants.get(conflict.id);
  const decide = async (decision, settings = null) => {
    if (decision === 'deny' && !own) {
      const confirmed = await confirmDialog({
        title: `Deny ${pluralize(count, 'change')} by ${author?.name || 'this member'}?`,
        body: 'They are not applied and leave the review. The rest of their work, and everyone else’s, is unaffected.',
        confirmLabel: 'Deny changes',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setBusy(conflict.id);
    await run(ui, async () => {
      await collab.decide(conflict, decision, settings);
      ui.notify?.success({
        title: { once: 'Allowed once', grant: 'Permissions granted', deny: own ? 'Changes withdrawn' : 'Changes denied' }[decision],
        description: decision === 'once'
          ? `${pluralize(count, 'change')} by ${author?.name || 'the member'} applied. Their permissions are unchanged.`
          : decision === 'grant' ? `${author?.name || 'The member'} now has the permissions, and their held changes were applied.` : 'The held changes were not applied.',
      });
    });
    ref.grants.delete(conflict.id);
    setBusy(null);
  };
  return html`
    <li class="ws-conflict ws-conflict--permission" ?aria-busy=${busy === conflict.id} data-testid="permission-conflict">
      <div class="ws-conflict__head">
        <p class="ws-conflict__title">${own ? 'Your changes need permission' : `${author?.name || 'A member'}’s changes need permission`}</p>
        <p class="ws-conflict__detail">${pluralize(count, 'change')}${author ? ` by ${own ? 'you' : `${author.name} (${profileLabel(author)})`}` : ''} needing permission to ${actions.join(', ')} · since ${when(conflict.since)}</p>
      </div>
      <details class="ws-held">
        <summary>Show the ${count === 1 ? 'change' : `${count} changes`}</summary>
        <ul class="ws-held__list">
          ${(conflict.items || []).slice(0, HELD_LIST_LIMIT).map((item) => {
            const text = heldItemText(ui, item);
            return html`<li class="ws-held__item"><span class="ws-held__title">${text.title}</span><span class="ws-held__detail">${text.detail}</span></li>`;
          })}
          ${count > Math.min(HELD_LIST_LIMIT, (conflict.items || []).length) ? html`<li class="ws-held__item ws-muted">And ${count - Math.min(HELD_LIST_LIMIT, (conflict.items || []).length)} more.</li>` : nothing}
        </ul>
      </details>
      ${grant ? html`
        <div class="ws-grant" data-testid="grant-form">
          <p class="ws-grant__title">Permissions for ${author?.name || 'this member'}</p>
          <div class="form-grid">
            <label class="field">Role
              <select class="control ws-select" @change=${(event) => { grant.role = event.currentTarget.value; ref.update(); }}>
                ${assignableRoles(collab.profile()).map((role) => html`<option value=${role} ?selected=${role === grant.role}>${roleLabel(role)}</option>`)}
              </select>
            </label>
            <label class="field">Conflict permissions
              <select class="control ws-select" @change=${(event) => { grant.conflicts = event.currentTarget.value; ref.update(); }}>
                ${CONFLICT_IDS.map((value) => html`<option value=${value} ?selected=${value === grant.conflicts}>${CONFLICT_SETTINGS[value].label}</option>`)}
              </select>
            </label>
          </div>
          <label class="checkbox-field"><input type="checkbox" .checked=${grant.attorney} @change=${(event) => { grant.attorney = event.currentTarget.checked; ref.update(); }} />
            <span class="checkbox-field__text"><span>Is attorney</span><span class="field__hint">Only if they are one: it lets them approve and sign as themselves.</span></span></label>
          <div class="ws-grant__actions">
            <button class="button button--ghost button--small" type="button" @click=${() => { ref.grants.delete(conflict.id); ref.update(); }}>Cancel</button>
            <button class="button button--small" type="button" ?disabled=${Boolean(busy)} @click=${() => decide('grant', { role: grant.role, attorney: grant.attorney, conflicts: grant.conflicts })}>Grant and apply</button>
          </div>
        </div>` : html`
        <div class="ws-decide">
          ${verdict.grant ? html`<button class="button button--secondary button--small" type="button" ?disabled=${Boolean(busy)} data-testid="decide-grant"
            @click=${() => { ref.grants.set(conflict.id, { ...(suggestedGrant(author, conflict.needs || []) || memberProfile(author)) }); ref.update(); }}>Grant necessary permissions…</button>` : nothing}
          ${verdict.once ? html`<button class="button button--secondary button--small" type="button" ?disabled=${Boolean(busy)} data-testid="decide-once"
            @click=${() => decide('once')}>Allow changes this once</button>` : nothing}
          ${verdict.deny ? html`<button class="button button--ghost button--small ws-danger" type="button" ?disabled=${Boolean(busy)} data-testid="decide-deny"
            @click=${() => decide('deny')}>${own ? 'Withdraw my changes' : 'Deny changes'}</button>` : nothing}
          ${own ? html`<button class="button button--ghost button--small" type="button" @click=${() => ui.permissions?.openRestrictedDialog({ missing: conflict.needs || [], action: actions.join(', ') })}>Request permission…</button>` : nothing}
        </div>`}
      ${verdict.reason ? html`<p class="ws-hint">${verdict.reason}</p>` : nothing}
    </li>
  `;
}

function requestCard(ui, request, ref, busy, setBusy) {
  const collab = ui.collab;
  const workspace = collab.state.workspace;
  const author = workspace.members.find((member) => member.id === request.by);
  const campaign = state.campaigns.find((entry) => entry.id === request.cid);
  const answer = async (decision) => {
    setBusy(request.id);
    await run(ui, async () => {
      await collab.answerRequest(request, decision);
      ui.notify?.success({ title: decision === 'grant' ? 'Request granted' : 'Request declined', description: `${author?.name || 'The member'} will see your answer.` });
    });
    setBusy(null);
  };
  return html`
    <li class="ws-conflict ws-conflict--request" ?aria-busy=${busy === request.id} data-testid="permission-request">
      <p class="ws-conflict__title">${author?.name || 'A member'} asks for ${needLabel(request.need)}</p>
      <p class="ws-conflict__detail">${author ? `${profileLabel(author)} · ` : ''}${request.action ? `To ${request.action}` : 'A permission'}${campaign ? ` in ${campaign.title}` : ''} · ${when(request.at)}</p>
      ${request.note ? html`<p class="ws-request__note">“${request.note}”</p>` : nothing}
      <div class="ws-decide">
        <button class="button button--secondary button--small" type="button" ?disabled=${Boolean(busy)} data-testid="request-grant" @click=${() => answer('grant')}>Grant</button>
        <button class="button button--ghost button--small ws-danger" type="button" ?disabled=${Boolean(busy)} data-testid="request-deny" @click=${() => answer('deny')}>Decline</button>
      </div>
    </li>
  `;
}

/**
 * Someone gave the right name and password(s) and waits, holding none of
 * the workspace's data: let them in with a role, or decline. The code is
 * the one on their screen, to check it is really them.
 */
function joinRequestCard(ui, request, ref, busy, setBusy) {
  const collab = ui.collab;
  const workspace = collab.state.workspace;
  const profile = collab.profile();
  const roles = ROLE_IDS.filter((role) => role !== 'owner' && canManageMember(profile, role));
  ref.joinRoles ||= new Map();
  if (!ref.joinRoles.has(request.member)) ref.joinRoles.set(request.member, roles.includes(workspace.defaultRole) ? workspace.defaultRole : 'editor');
  const via = request.via && request.via !== workspace.me ? memberName(workspace, request.via) : null;
  const decide = async (admit) => {
    setBusy(request.member);
    await run(ui, async () => {
      if (admit) await collab.admit(request.member, { role: ref.joinRoles.get(request.member) });
      else await collab.decline(request.member);
      ui.notify?.success({ title: admit ? `${request.name} is in` : 'Request declined', description: admit ? 'They receive the workspace’s shared campaigns the next time they connect.' : 'They cannot join from this device unless you remove and re-add them.' });
    });
    setBusy(null);
  };
  return html`
    <li class="ws-conflict ws-conflict--join" ?aria-busy=${busy === request.member} data-testid="join-request">
      <p class="ws-conflict__title">${request.name} asks to join</p>
      <p class="ws-conflict__detail">Code <strong class="ws-code" data-testid="join-request-code">${request.fingerprint}</strong> · asked ${when(request.requestedAt)}${via ? ` · reached ${via}` : ''}</p>
      <p class="ws-hint">They see the same code on their screen: check it with them before letting them in. Until then they have none of the workspace’s data.</p>
      <div class="ws-decide">
        <label class="ws-inline-field" for=${`join-role-${request.member}`}>
          Role
          <select id=${`join-role-${request.member}`} class="control ws-select" data-testid="join-role" ?disabled=${Boolean(busy)}
            @change=${(event) => ref.joinRoles.set(request.member, event.currentTarget.value)}>
            ${roles.map((role) => html`<option value=${role} ?selected=${role === ref.joinRoles.get(request.member)}>${roleLabel(role)}</option>`)}
          </select>
        </label>
        <button class="button button--secondary button--small" type="button" ?disabled=${Boolean(busy)} data-testid="join-admit" @click=${() => decide(true)}>Let in</button>
        <button class="button button--ghost button--small ws-danger" type="button" ?disabled=${Boolean(busy)} data-testid="join-decline" @click=${() => decide(false)}>Decline</button>
      </div>
    </li>
  `;
}

export function openConflictsDialog(ui) {
  const collab = ui.collab;
  let unsubscribe = () => {};
  let busy = null;
  const grants = new Map();
  const dialog = openDialog({
    size: 'lg',
    className: 'ws-surface',
    content: (ref) => {
      ref.grants = grants;
      const setBusy = (value) => { busy = value; ref.update(); };
      const workspace = collab.state.workspace;
      if (!workspace) return html`${dialogHeader(ref, { title: 'Decisions needed' })}<div class="dialog__body"><p class="ws-empty">No workspace is active.</p></div>`;
      const all = collab.state.conflicts;
      const permission = all.filter((conflict) => conflict.kind === 'permission')
        .sort((a, b) => (collab.involvesMe(b) ? 1 : 0) - (collab.involvesMe(a) ? 1 : 0));
      const conflicts = all.filter((conflict) => conflict.kind !== 'permission')
        .sort((a, b) => (collab.involvesMe(b) ? 1 : 0) - (collab.involvesMe(a) ? 1 : 0));
      const requests = collab.requestsForMe();
      const joins = collab.can(CAPABILITIES.MANAGE_MEMBERS) ? workspace.joinRequests || [] : [];
      const mine = collab.myRequest();
      const nothingLeft = !all.length && !requests.length && !joins.length;
      return html`
        ${dialogHeader(ref, { title: 'Decisions needed', description: 'People asking to join, changes that clashed, changes that need permission, and requests for permission. Your decision is shared with everyone.' })}
        <div class="dialog__body ws-decisions">
          ${nothingLeft ? html`<p class="ws-empty">Nothing needs a decision.</p>` : nothing}
          ${mine && mine.status !== 'replaced' && Date.now() - Date.parse(mine.decidedAt || mine.at) < 7 * 86400000 ? html`
            <div class="ws-note ws-request-mine" data-testid="my-request">
              Your request for ${needLabel(mine.need)}: ${{ open: 'waiting for an owner or administrator', granted: 'granted', denied: `declined${mine.answer ? ` (“${mine.answer}”)` : ''}`, withdrawn: 'withdrawn' }[mine.status] || mine.status}.
              ${mine.status === 'open' ? html`<button class="link-button" type="button" @click=${() => run(ui, () => collab.answerRequest(mine, 'withdraw'))}>Withdraw request</button>` : nothing}
            </div>` : nothing}
          ${joins.length ? html`
            <section class="ws-section" aria-labelledby="ws-joins-title">
              <h3 class="ws-section__title" id="ws-joins-title">People asking to join</h3>
              <ul class="ws-conflicts">${joins.map((request) => joinRequestCard(ui, request, ref, busy, setBusy))}</ul>
            </section>` : nothing}
          ${permission.length ? html`
            <section class="ws-section" aria-labelledby="ws-held-title">
              <h3 class="ws-section__title" id="ws-held-title">Changes waiting for authorisation</h3>
              <ul class="ws-conflicts">${permission.map((conflict) => permissionCard(ui, conflict, ref, busy, setBusy))}</ul>
            </section>` : nothing}
          ${requests.length ? html`
            <section class="ws-section" aria-labelledby="ws-requests-title">
              <h3 class="ws-section__title" id="ws-requests-title">Permission requests</h3>
              <ul class="ws-conflicts">${requests.map((request) => requestCard(ui, request, ref, busy, setBusy))}</ul>
            </section>` : nothing}
          ${conflicts.length ? html`
            <section class="ws-section" aria-labelledby="ws-clash-title">
              ${permission.length || requests.length ? html`<h3 class="ws-section__title" id="ws-clash-title">Clashing changes</h3>` : nothing}
              <ul class="ws-conflicts">
                ${conflicts.map((conflict) => {
                  const heading = conflictHeading(ui, conflict);
                  const verdict = collab.resolution(conflict);
                  const choose = async (choice) => {
                    if (busy) return;
                    if (choice === 'merged' ? !verdict.merged && !verdict.allowed : !verdict.allowed) return;
                    setBusy(conflict.id);
                    await run(ui, () => collab.resolve(conflict, choice));
                    setBusy(null);
                  };
                  return html`
                    <li class="ws-conflict" ?aria-busy=${busy === conflict.id} data-testid="data-conflict">
                      <div class="ws-conflict__head">
                        <p class="ws-conflict__title">${heading.title}${collab.involvesMe(conflict) ? html` <span class="ws-flag">· your change</span>` : nothing}</p>
                        <p class="ws-conflict__detail">${heading.detail}${heading.campaign ? ` · ${heading.campaign.title}` : ''} · since ${when(conflict.since)}</p>
                      </div>
                      <div class="ws-versions" ?inert=${Boolean(busy) || (!verdict.allowed && !verdict.merged)}>${candidateCards(ui, conflict, choose, verdict)}</div>
                      ${verdict.reason ? html`<p class="ws-hint">${verdict.reason}</p>` : nothing}
                    </li>`;
                })}
              </ul>
            </section>` : nothing}
        </div>
        <div class="dialog__footer"><button class="button button--secondary" type="button" @click=${() => ref.close()}>Close</button></div>
      `;
    },
    onClose: () => unsubscribe(),
  });
  unsubscribe = collab.subscribe(() => dialog.update());
  return dialog;
}

/* Organisation keys (Settings › Organisation) ------------------------------------------------- */

const organisationKeys = { adding: false, error: '', busy: false, loading: false, revealed: new Map() };

/**
 * Organisations this person belongs to, for workspaces that admit only
 * members of an organisation: each a name and a key, kept by the runtime.
 * The list shows fingerprints; a key appears only when someone asks to see
 * it (to give it to a colleague). One may be selected for creating and
 * joining workspaces.
 */
export function organisationKeysBlock(ui) {
  const collab = ui.collab;
  if (!collab) return nothing;
  const view = collab.state;
  const available = view.runtime === 'ready';
  if (available && view.organisations === undefined && !organisationKeys.loading) {
    organisationKeys.loading = true;
    collab.organisations.refresh().catch(() => {}).finally(() => { organisationKeys.loading = false; });
  }
  const list = view.organisations || [];
  const rerender = () => ui.invalidate();
  const reveal = async (entry) => {
    if (organisationKeys.revealed.has(entry.id)) organisationKeys.revealed.delete(entry.id);
    else organisationKeys.revealed.set(entry.id, (await collab.organisations.reveal(entry.id)).key);
    rerender();
  };
  const remove = async (entry) => {
    const confirmed = await confirmDialog({
      title: `Remove “${entry.name}”?`,
      body: 'This device forgets the organisation’s key. You will not be able to join workspaces that require it, or change their join settings, until you add the key again.',
      confirmLabel: 'Remove key',
      tone: 'danger',
    });
    if (confirmed) await run(ui, () => collab.organisations.remove(entry.id));
  };
  const add = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    organisationKeys.busy = true;
    organisationKeys.error = '';
    rerender();
    try {
      const { id } = await collab.organisations.add({ name: form.elements.orgKeyName.value, key: form.elements.orgKey.value.trim() || undefined });
      organisationKeys.adding = false;
      if (!form.elements.orgKey.value.trim()) {
        organisationKeys.revealed.set(id, (await collab.organisations.reveal(id)).key);
        ui.notify?.success({ title: 'Organisation key created', description: 'Give the key to colleagues (it is shown under the organisation), through a channel you trust.' });
      }
    } catch (failure) {
      organisationKeys.error = errorText(failure);
    }
    organisationKeys.busy = false;
    rerender();
  };
  return html`
    <div class="org-keys" data-testid="organisation-keys">
      <h3 class="section__subtitle">Organisation keys for workspaces</h3>
      <p class="section__description">A workspace can admit only people who hold the same organisation name and key as the person who set it up. The key is never sent anywhere: it becomes part of the password check.</p>
      ${!available ? html`<p class="meta">Available in the ClassAct desktop app, where workspaces can be created and joined.</p>` : html`
        ${list.length ? html`
          <ul class="org-keys__list" role="radiogroup" aria-label="Organisation used for workspaces">
            ${list.map((entry) => html`
              <li class="org-keys__item">
                <label class="checkbox-field">
                  <input type="radio" name="org-key-selected" .checked=${entry.selected} @change=${() => run(ui, () => collab.organisations.select(entry.id))} />
                  <span class="checkbox-field__text"><span>${entry.name}</span><span class="field__hint">Key fingerprint ${entry.fingerprint}: colleagues holding the same key see the same.</span></span>
                </label>
                <div class="org-keys__actions">
                  <button class="button button--ghost button--small" type="button" @click=${() => reveal(entry)}>${organisationKeys.revealed.has(entry.id) ? 'Hide key' : 'Show key'}</button>
                  <button class="button button--ghost button--small" type="button" @click=${() => remove(entry)}>Remove</button>
                </div>
                ${organisationKeys.revealed.has(entry.id) ? html`
                  <p class="org-keys__key"><code data-testid="organisation-key">${organisationKeys.revealed.get(entry.id)}</code>
                    <button class="button button--ghost button--small" type="button" @click=${() => navigator.clipboard?.writeText(organisationKeys.revealed.get(entry.id)).then(() => ui.notify?.success({ title: 'Key copied' }), () => {})}>Copy</button></p>` : nothing}
              </li>`)}
            <li class="org-keys__item">
              <label class="checkbox-field">
                <input type="radio" name="org-key-selected" .checked=${!list.some((entry) => entry.selected)} @change=${() => run(ui, () => collab.organisations.select(null))} />
                <span class="checkbox-field__text"><span>None</span><span class="field__hint">Join and create workspaces without an organisation.</span></span>
              </label>
            </li>
          </ul>` : nothing}
        ${organisationKeys.adding ? html`
          <form class="form org-keys__form" @submit=${add}>
            ${organisationKeys.error ? html`<p class="callout callout--error" role="alert">${organisationKeys.error}</p>` : nothing}
            <label class="field" for="org-key-name">
              Organisation name
              <input id="org-key-name" name="orgKeyName" type="text" required maxlength="120" .value=${state.globalSettings?.orgName || ''} />
              <span class="field__hint">Exactly as your organisation gives it (capitals and spaces do not matter).</span>
            </label>
            <label class="field" for="org-key-value">
              <span>Key <span class="field__optional">(leave empty to create a new key for your organisation)</span></span>
              <input id="org-key-value" name="orgKey" type="text" autocomplete="off" spellcheck="false" placeholder="64 letters and digits, as given to you" />
            </label>
            <div class="form__actions">
              <button class="button button--small" type="submit" ?disabled=${organisationKeys.busy}>${organisationKeys.busy ? 'Adding…' : 'Add'}</button>
              <button class="button button--ghost button--small" type="button" @click=${() => { organisationKeys.adding = false; organisationKeys.error = ''; rerender(); }}>Cancel</button>
            </div>
          </form>` : html`<button class="button button--secondary button--small" type="button" data-testid="organisation-key-add" @click=${() => { organisationKeys.adding = true; rerender(); }}>${icon('plus', 14)}Add organisation key</button>`}
      `}
    </div>
  `;
}

/* Settings page section ------------------------------------------------------------------------ */

let nameTimer = null;

/** Settings → "Your name in workspaces". */
export function collaborationSettingsSection(ui) {
  const collab = ui.collab;
  if (!collab) return nothing;
  const view = collab.state;
  const available = view.runtime === 'ready';
  return html`
    <section class="section" aria-labelledby="settings-collaboration-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="settings-collaboration-title">Workspaces</h2>
          <p class="section__description">The name other members see beside your changes. Changing it keeps your identity, your role and the record of what you did.</p>
        </div>
      </div>
      <form class="form" @submit=${(event) => event.preventDefault()}>
        <label class="field" for="settings-display-name">
          Your name in workspaces
          <input id="settings-display-name" type="text" maxlength="80" autocomplete="name" ?disabled=${!available}
            .value=${view.info?.displayName || ''}
            @input=${(event) => {
              const value = event.currentTarget.value.trim();
              clearTimeout(nameTimer);
              nameTimer = setTimeout(() => { if (value) collab.setDisplayName(value).catch(() => {}); }, 600);
            }} />
          <span class="field__hint">${available
            ? 'Used in every workspace on this device. No email address or account is needed.'
            : 'Available in the ClassAct desktop app, where workspaces can be created and joined.'}</span>
        </label>
      </form>
    </section>
  `;
}
