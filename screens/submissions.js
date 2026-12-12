/**
 * Submissions: court filings assembled from Documents and guided through
 * court and case, documents, court rules, privacy, approval and payment,
 * filing and tracking. Rendering only; actions are in filing-actions.js
 * and the rules in lib/filings.js.
 *
 *   #/c/:campaignId/submissions               the list grouped by case (or one case's
 *                                             submissions), the campaign's cases and party roles
 *   #/c/:campaignId/submissions/:id[/:step]   one submission's workspace
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { formatDate, formatDateTime, formatRelativeDay, pluralize } from '../lib/ui/format.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { parseDueDate } from '../lib/schedule.js';
import { CMECF_LOOKUP_URL, FEDERAL_FORMS_URL, courtLabel, hasCourt, resolveCourt } from '../lib/courts.js';
import {
  DEFENDANT_KINDS, DOCUMENT_ROLES, FEE_METHODS, FILING_TYPES, PARTY_ROLES, PARTY_ROLE_KEY, STATUS_LABELS, STEPS,
  SUBMISSION_METHODS, campaignCourt, campaignProceedings, displayStatus, displayTitle, filingTypeFor, formatMoney, groupFilingsByCase,
  isDone, itemLabel, nextStep, orderedItems, outstandingActions, packageEntries, proceedingForFiling, proceedingLabel,
  proceedingShortTitle, suggestedPlaintiffs, suggestedTasks,
} from '../lib/filings.js';
import { filingProgress } from './filing-actions.js';
import { courtFields, readCourtFields } from './court-fields.js';

const STATUS_TONE = { preparing: 'neutral', ready: 'info', submitted: 'warning', confirmed: 'success', rejected: 'danger' };

function statusPill(status, { archived = false } = {}) {
  return html`
    <span class=${`status-pill status-pill--${status}`}>${STATUS_LABELS[status] || status}</span>
    ${archived ? html`<span class="badge badge--neutral">Archived</span>` : nothing}
  `;
}

function progress(done, total, { label = 'required items done' } = {}) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return html`
    <div class="progress" role="img" aria-label=${`${done} of ${total} ${label}`}>
      <span class="progress__bar" style=${`width: ${percent}%`}></span>
    </div>
  `;
}

const dueLabel = (filing, now) => {
  const due = parseDueDate(filing.dueDate, filing.dueTime);
  if (!due) return '';
  return `Due ${formatDate(due, { day: 'numeric', month: 'short', year: 'numeric' })}${filing.status === 'preparing' || filing.status === 'rejected' ? ` · ${formatRelativeDay(due, now)}` : ''}`;
};

/* List ------------------------------------------------------------------------ */

function filingRowMenu(ui, filing) {
  const menuId = `filing-menu-${filing.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  return html`
    <button class="icon-button" type="button" popovertarget=${menuId} aria-haspopup="menu" aria-label=${`Actions for ${displayTitle(filing)}`}>
      ${icon('more', 18)}
    </button>
    <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
      <a class="menu__item" role="menuitem" href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id })} @click=${close}>
        ${icon('overview')}<span class="menu__item-text">Open</span>
      </a>
      ${filing.archivedAt ? html`
        <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.restoreFiling(filing.id); }}>
          ${icon('redo')}<span class="menu__item-text">Restore from archive</span>
        </button>
      ` : html`
        <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.archiveFiling(filing.id); }}>
          ${icon('archive')}<span class="menu__item-text">Archive</span>
        </button>
      `}
      <div class="menu__separator" role="separator"></div>
      <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteFiling(filing.id); }}>
        ${icon('trash')}<span class="menu__item-text">Delete…</span>
      </button>
    </div>
  `;
}

function filingRow(ui, filing, now) {
  const { summary, requirements } = filingProgress(filing);
  const status = displayStatus(filing, summary);
  const actions = outstandingActions(filing, requirements);
  const due = parseDueDate(filing.dueDate, filing.dueTime);
  const overdue = due && due < now && (filing.status === 'preparing' || filing.status === 'rejected');
  const meta = [
    filingTypeFor(filing.filingType).label,
    filing.caseMode === 'new' ? 'New case' : filing.caseNumber || 'Existing case',
    courtLabel(filing.court),
  ].filter(Boolean).join(' · ');
  const preparing = filing.status === 'preparing' || filing.status === 'rejected';
  return html`
    <li class=${`filing-row${overdue ? ' is-overdue' : ''}`}>
      <div class="filing-row__main">
        <div class="filing-row__heading">
          <a class="filing-row__title" href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id })}>${displayTitle(filing)}</a>
          ${statusPill(status, { archived: Boolean(filing.archivedAt) })}
          ${overdue ? html`<span class="badge badge--danger">Overdue</span>` : nothing}
        </div>
        <p class="filing-row__meta">${meta || 'No court chosen yet'}</p>
        <p class="filing-row__meta">
          ${filing.status === 'submitted' ? `Submitted ${formatDateTime(filing.submission.submittedAt)} · awaiting confirmation`
            : filing.status === 'confirmed' ? `Filed ${formatDate(filing.confirmation.filedDate)}${filing.confirmation.docketEntry ? ` · ECF No. ${filing.confirmation.docketEntry}` : ''}`
            : dueLabel(filing, now) || 'No filing deadline'}
          ${actions.length ? html` · <span class=${actions.some((entry) => entry.status === 'attention') ? 'text-warning' : ''}>${pluralize(actions.length, 'outstanding action')}</span>` : nothing}
        </p>
      </div>
      ${preparing ? html`
        <div class="filing-row__progress">
          <span class="meta tabular-nums">${summary.requiredDone} / ${summary.required}</span>
          ${progress(summary.requiredDone, summary.required)}
        </div>
      ` : nothing}
      <div class="filing-row__actions">${filingRowMenu(ui, filing)}</div>
    </li>
  `;
}

function filingGroup(ui, title, filings, now, id, description, { headerExtra = nothing } = {}) {
  if (!filings.length) return nothing;
  return html`
    <section class="section section--flush filing-group" aria-labelledby=${id}>
      <div class="section__header">
        <div>
          <h2 class="section__title" id=${id}>${title}</h2>
          ${description ? html`<p class="section__description">${description}</p>` : nothing}
        </div>
        <div class="filing-group__aside">
          ${headerExtra}
          <span class="meta tabular-nums">${filings.length}</span>
        </div>
      </div>
      <ul class="filing-list">${repeat(filings, (filing) => filing.id, (filing) => filingRow(ui, filing, now))}</ul>
    </section>
  `;
}

/** The selected case, if it is still one of this campaign's cases. */
export function selectedCase(campaign) {
  const id = state.submissionsCaseFilter;
  if (!id) return null;
  return campaignProceedings(campaign).find((proceeding) => proceeding.id === id) || null;
}

const caseDescription = (proceeding) => [
  proceeding.caseNumber, courtLabel(proceeding.court), proceeding.status === 'closed' ? 'Closed' : '',
].filter(Boolean).join(' · ');

/** All submissions: one group per case, then new cases and submissions with no case. */
function caseGroups(ui, campaign, filings, now) {
  return groupFilingsByCase(filings, campaignProceedings(campaign)).map((group) => {
    if (group.proceeding) {
      const proceeding = group.proceeding;
      return filingGroup(ui, proceedingShortTitle(proceeding), group.filings, now, `filings-case-${proceeding.id}`, caseDescription(proceeding), {
        headerExtra: html`<button class="button button--ghost button--small" type="button" aria-label=${`Show only the submissions for ${proceedingShortTitle(proceeding)}`}
          @click=${() => ui.actions.selectSubmissionsCase(proceeding.id)}>Show only this case</button>`,
      });
    }
    return group.key === 'new-case'
      ? filingGroup(ui, 'New cases', group.filings, now, 'filings-new-case-title', 'Filings that open a case. Each joins Cases once the court confirms it.')
      : filingGroup(ui, 'No case chosen', group.filings, now, 'filings-no-case-title', 'Filings in an existing case that is not yet one of this campaign’s cases.');
  });
}

function casesSection(ui, campaign, filings) {
  const proceedings = campaignProceedings(campaign);
  const court = campaignCourt(campaign);
  const selected = selectedCase(campaign);
  const counts = new Map();
  filings.filter((filing) => !filing.archivedAt).forEach((filing) => {
    const proceeding = proceedingForFiling(filing, proceedings);
    if (proceeding) counts.set(proceeding.id, (counts.get(proceeding.id) || 0) + 1);
  });
  return html`
    <section class="section" aria-labelledby="campaign-cases-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="campaign-cases-title">Cases</h2>
          <p class="section__description">Cases and proceedings in this campaign. Select a case to see its submissions; select it again to see all of them.</p>
        </div>
        <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.openProceedingDialog({ campaignId: campaign.id })}>${icon('plus', 14)}Add case</button>
      </div>
      <p class="meta">Campaign court: ${hasCourt(court) ? courtLabel(court, { short: false }) : html`not set. <button class="link-button" type="button" @click=${() => ui.actions.openCampaignDialog(campaign)}>Set it in the campaign details</button>`}</p>
      ${proceedings.length ? html`
        <ul class="case-list">
          ${proceedings.map((proceeding) => {
            const isSelected = selected?.id === proceeding.id;
            const count = counts.get(proceeding.id) || 0;
            return html`
              <li class=${`case-list__item${isSelected ? ' is-selected' : ''}`}>
                <button class="case-list__select" type="button" aria-pressed=${isSelected ? 'true' : 'false'}
                  title=${isSelected ? 'Show all submissions' : `Show the submissions for ${proceedingShortTitle(proceeding)}`}
                  @click=${() => ui.actions.selectSubmissionsCase(isSelected ? null : proceeding.id)}>
                  <span class="case-list__title">
                    <strong>${proceedingShortTitle(proceeding)}</strong>
                    ${proceeding.status === 'closed' ? html`<span class="badge badge--neutral">Closed</span>` : nothing}
                  </span>
                  <span class="meta"><span class="mono">${proceeding.caseNumber}</span> · ${courtLabel(proceeding.court) || 'No court'}${proceeding.judge ? ` · ${proceeding.judge}` : ''}</span>
                  <span class="meta">${proceeding.plaintiffs.length ? pluralize(proceeding.plaintiffs.length, 'named plaintiff') : 'No plaintiffs recorded'} · ${proceeding.defendants.length ? pluralize(proceeding.defendants.length, 'defendant') : 'No defendants recorded'}</span>
                  <span class="meta case-list__count">${count ? pluralize(count, 'active submission') : 'No active submissions'}</span>
                </button>
                <button class="button button--ghost button--small" type="button" aria-label=${`Edit ${proceedingShortTitle(proceeding)}`}
                  @click=${() => ui.actions.openProceedingDialog({ campaignId: campaign.id, proceedingId: proceeding.id })}>${icon('pencil', 14)}Edit</button>
              </li>
            `;
          })}
        </ul>
      ` : html`<p class="empty">No cases yet. A new-case filing adds its case here once the court confirms it, or add one already open.</p>`}
    </section>
  `;
}

function roleSelect(ui, participant) {
  return html`
    <select class="control control--small" aria-label=${`Role of ${participant.full_legal_name || 'participant'}`}
      @change=${(event) => ui.actions.setParticipantRole(participant.id, event.currentTarget.value)}>
      <option value="" ?selected=${!participant[PARTY_ROLE_KEY]}>No role</option>
      ${PARTY_ROLES.map((role) => html`<option value=${role.id} ?selected=${participant[PARTY_ROLE_KEY] === role.id}>${role.label}</option>`)}
    </select>
  `;
}

function partiesSection(ui, campaign) {
  const participants = state.participantFilings.filter((participant) => participant.campaign_id === campaign.id);
  const withRole = participants.filter((participant) => participant[PARTY_ROLE_KEY]).sort((a, b) => String(a.full_legal_name || '').localeCompare(String(b.full_legal_name || '')));
  const others = participants.filter((participant) => !participant[PARTY_ROLE_KEY]).sort((a, b) => String(a.full_legal_name || '').localeCompare(String(b.full_legal_name || '')));
  return html`
    <section class="section" aria-labelledby="campaign-parties-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="campaign-parties-title">Plaintiffs</h2>
          <p class="section__description">Proposed plaintiffs are suggested for a new case. Plaintiffs are named in a filed case.</p>
        </div>
      </div>
      ${withRole.length ? html`
        <ul class="party-list">
          ${withRole.map((participant) => html`
            <li class="party-list__item">
              <a href=${href({ name: 'search', campaignId: campaign.id, recordType: 'participant', recordId: participant.id })}>${participant.full_legal_name || 'Unnamed participant'}</a>
              ${roleSelect(ui, participant)}
            </li>
          `)}
        </ul>
      ` : html`<p class="empty">No participant has a role yet.</p>`}
      ${others.length ? html`
        <form class="inline-form" @submit=${(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const id = String(data.get('participant') || '');
          if (id) ui.actions.setParticipantRole(id, String(data.get('role') || 'proposed_plaintiff'));
        }}>
          <label class="sr-only" for="party-add-participant">Participant</label>
          <select id="party-add-participant" name="participant" class="control control--small">
            ${others.map((participant) => html`<option value=${participant.id}>${participant.full_legal_name || 'Unnamed participant'}</option>`)}
          </select>
          <label class="sr-only" for="party-add-role">Role</label>
          <select id="party-add-role" name="role" class="control control--small">
            ${PARTY_ROLES.map((role) => html`<option value=${role.id}>${role.label}</option>`)}
          </select>
          <button class="button button--secondary button--small" type="submit">Assign</button>
        </form>
      ` : nothing}
    </section>
  `;
}

export function submissionsListTemplate(ui, campaign) {
  const now = new Date();
  const all = state.filings.filter((filing) => filing.campaign_id === campaign.id);
  const proceedings = campaignProceedings(campaign);
  const selected = selectedCase(campaign);
  const shown = selected ? all.filter((filing) => proceedingForFiling(filing, proceedings)?.id === selected.id) : all;
  const active = shown.filter((filing) => !filing.archivedAt).sort((a, b) => {
    const due = (filing) => parseDueDate(filing.dueDate, filing.dueTime)?.getTime() ?? Number.POSITIVE_INFINITY;
    return due(a) - due(b) || String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
  const archived = shown.filter((filing) => filing.archivedAt).sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)));
  const preparing = active.filter((filing) => filing.status === 'preparing' || filing.status === 'rejected');
  const submitted = active.filter((filing) => filing.status === 'submitted');
  const confirmed = active.filter((filing) => filing.status === 'confirmed');
  const documentCount = state.submissions.filter((document) => !document.campaign_id || document.campaign_id === campaign.id).length;
  const title = selected ? `Submissions for ${proceedingShortTitle(selected)}` : 'All Submissions';

  return html`
    <div class="page page--wide submissions-page">
      <header class="page-header">
        <div class="page-header__text">
          <h1 class="page-title" id="submissions-title">${title}</h1>
          <p class="page-subtitle">${selected
            ? `${caseDescription(selected).replace(/\.?$/, '.')} Select the case again in Cases, or All Submissions, to see every submission.`
            : 'Prepare, file and track court filings built from your documents, grouped by case. Filing happens on the court’s own system.'}</p>
        </div>
        ${all.length ? html`
          <div class="page-actions">
            ${selected ? html`<button class="button button--secondary" type="button" @click=${() => ui.actions.selectSubmissionsCase(null)}>${icon('list')}All Submissions</button>` : nothing}
            <button class="button" type="button" @click=${() => ui.actions.startSubmission(selected && selected.status !== 'closed' ? { proceedingId: selected.id } : {})}>${icon('plus')}New submission</button>
          </div>
        ` : nothing}
      </header>
      <div class="submissions-page__layout">
        <div class="submissions-page__main">
          ${active.length ? (selected ? html`
            ${filingGroup(ui, 'Preparing', preparing, now, 'filings-preparing-title', 'Being assembled and checked before filing.')}
            ${filingGroup(ui, 'Submitted', submitted, now, 'filings-submitted-title', 'Filed with the court; waiting for its confirmation.')}
            ${filingGroup(ui, 'Confirmed', confirmed, now, 'filings-confirmed-title', 'Accepted and on the docket. Archive them once nothing is left to do.')}
          ` : caseGroups(ui, campaign, active, now)) : selected ? html`
            <section class="section empty-state">
              <span class="empty-state__icon">${icon('gavel', 22)}</span>
              <h2 class="empty-state__title">No active submissions in this case</h2>
              <p class="empty-state__text">Submissions filed in ${proceedingShortTitle(selected)} appear here.${archived.length ? ' Its archived submissions are below.' : ''}</p>
              <div class="empty-state__actions">
                ${selected.status !== 'closed' ? html`<button class="button" type="button" @click=${() => ui.actions.startSubmission({ proceedingId: selected.id })}>${icon('plus')}New submission in this case</button>` : nothing}
                <button class="button button--secondary" type="button" @click=${() => ui.actions.selectSubmissionsCase(null)}>Show all submissions</button>
              </div>
            </section>
          ` : html`
            <section class="section empty-state">
              <span class="empty-state__icon">${icon('gavel', 22)}</span>
              <h2 class="empty-state__title">${all.length ? 'No active submissions' : 'Prepare your first filing'}</h2>
              <p class="empty-state__text">A submission gathers the documents for one court filing (the main document, cover sheet, summonses, exhibits and proposed orders), checks them against the court’s rules, records approval and payment, and tracks the filing once it is made.</p>
              <div class="empty-state__actions">
                <button class="button" type="button" @click=${() => ui.actions.startSubmission()}>${icon('plus')}New submission</button>
                <a class="button button--secondary" href=${href({ name: 'documents', campaignId: campaign.id })}>${icon('file')}${documentCount ? 'Go to Documents' : 'Draft a document first'}</a>
              </div>
            </section>
          `}
          ${archived.length ? html`
            <div class="archive-toggle">
              <button class="button button--ghost button--small" type="button" aria-expanded=${state.showArchivedFilings ? 'true' : 'false'}
                @click=${() => ui.actions.setShowArchivedFilings(!state.showArchivedFilings)}>
                ${icon(state.showArchivedFilings ? 'chevronDown' : 'chevronRight', 14)}${state.showArchivedFilings ? 'Hide' : 'Show'} archived (${archived.length})
              </button>
            </div>
            ${state.showArchivedFilings ? filingGroup(ui, 'Archived', archived, now, 'filings-archived-title', 'Kept with their filing records and history.') : nothing}
          ` : nothing}
        </div>
        <aside class="submissions-page__aside" aria-label="Cases and plaintiffs">
          ${casesSection(ui, campaign, all)}
          ${partiesSection(ui, campaign)}
        </aside>
      </div>
    </div>
  `;
}

/* Workspace: shared pieces ------------------------------------------------------- */

const STATUS_ICON = { met: 'check', open: 'circle', attention: 'alert', waived: 'minusCircle' };

function kindChip(entry) {
  return entry.kind === 'auto'
    ? html`<span class="req__kind req__kind--auto" title="ClassAct checks this from the documents">${icon('zap', 12)}Automatic</span>`
    : html`<span class="req__kind req__kind--manual" title="A person confirms this">${icon('user', 12)}Confirm</span>`;
}

function findingsList(findings) {
  return html`
    <ul class="req__findings">
      ${findings.slice(0, 8).map((finding) => html`
        <li><span class="req__finding-label">${finding.label}</span>
          <span class="req__excerpt">${finding.excerpt.before}<mark>${finding.excerpt.match}</mark>${finding.excerpt.after}</span>
          <span class="meta">${finding.advice}</span></li>
      `)}
      ${findings.length > 8 ? html`<li class="meta">and ${findings.length - 8} more</li>` : nothing}
    </ul>
  `;
}

function requirementActions(ui, filing, entry) {
  const parts = [];
  const id = filing.id;
  const locked = filing.status === 'submitted' || filing.status === 'confirmed';
  if (entry.action?.type === 'open-document') {
    parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.openFilingDocument(id, entry.action.documentId, entry.step)}>${icon('external', 14)}Open in Documents</button>`);
  }
  if (!locked && !isDone(entry)) {
    if (entry.action?.type === 'add-role') {
      parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.addDocumentToFiling(id, { role: entry.action.role })}>From Documents…</button>`);
      parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.attachFileToFiling(id, { role: entry.action.role })}>Attach a file…</button>`);
    }
    if (entry.action?.type === 'prepare-summons') {
      parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.prepareSummonses(id)}>Prepare summonses</button>`);
      parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.attachFileToFiling(id, { role: 'summons' })}>Attach a file…</button>`);
    }
    if (entry.kind === 'manual' && !['attorney-approval', 'fee'].includes(entry.id)) {
      parts.push(html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.confirmRequirement(id, entry)}>${icon('check', 14)}Confirm…</button>`);
    }
    if (entry.waivable && entry.status !== 'waived') {
      parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.waiveRequirement(id, entry)}>${entry.findings?.length ? 'Reviewed: not identifiers…' : 'Not needed…'}</button>`);
    }
  }
  if (!locked && entry.status === 'waived') {
    parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.unwaiveRequirement(id, entry.id)}>Undo</button>`);
  }
  if (!locked && entry.kind === 'manual' && entry.confirmation && !['attorney-approval', 'fee'].includes(entry.id)) {
    if (entry.status === 'attention') parts.push(html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.confirmRequirement(id, entry)}>Confirm again…</button>`);
    parts.push(html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.clearConfirmation(id, entry.id)}>Withdraw</button>`);
  }
  return parts.length ? html`<div class="req__actions">${parts}</div>` : nothing;
}

function requirementRow(ui, filing, entry) {
  return html`
    <li class=${`req req--${entry.status}`} data-requirement=${entry.id}>
      <span class="req__status" aria-hidden="true">${icon(STATUS_ICON[entry.status], 16)}</span>
      <div class="req__body">
        <div class="req__heading">
          <span class="req__label">${entry.label}</span>
          <span class="sr-only">${{ met: 'Done', open: 'To do', attention: 'Needs attention', waived: 'Not needed' }[entry.status]}.</span>
          ${kindChip(entry)}
          ${entry.level === 'recommended' ? html`<span class="req__level">Recommended</span>` : nothing}
        </div>
        ${entry.detail ? html`<p class="req__detail">${entry.detail}</p>` : nothing}
        ${entry.status === 'attention' && entry.staleReason && entry.confirmation ? html`<p class="req__detail req__detail--warning">${entry.staleReason}</p>` : nothing}
        ${entry.findings?.length ? findingsList(entry.findings) : nothing}
        ${entry.confirmation ? html`<p class="req__record">${icon('user', 12)}Confirmed by ${entry.confirmation.by || 'someone'} · ${formatDateTime(entry.confirmation.at)}${entry.confirmation.note ? ` · “${entry.confirmation.note}”` : ''}</p>` : nothing}
        ${entry.status === 'waived' ? html`<p class="req__record">${icon('minusCircle', 12)}Not needed: ${entry.waiver.reason}${entry.waiver.by ? ` (${entry.waiver.by})` : ''} · ${formatDateTime(entry.waiver.at)}</p>` : nothing}
        ${requirementActions(ui, filing, entry)}
      </div>
    </li>
  `;
}

function requirementList(ui, filing, entries, { title, description } = {}) {
  if (!entries.length) return nothing;
  const done = entries.filter(isDone).length;
  return html`
    <section class="req-group">
      ${title ? html`
        <div class="req-group__header">
          <h3 class="req-group__title">${title}</h3>
          <span class="meta tabular-nums">${done} of ${entries.length}</span>
        </div>
      ` : nothing}
      ${description ? html`<p class="meta">${description}</p>` : nothing}
      <ul class="req-list">${entries.map((entry) => requirementRow(ui, filing, entry))}</ul>
    </section>
  `;
}

function groupBy(entries, key) {
  const groups = new Map();
  entries.forEach((entry) => {
    const name = entry[key] || '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  });
  return groups;
}

/* Steps --------------------------------------------------------------------------- */

function caseStep(ui, filing, model) {
  const { context, requirements } = model;
  const campaign = context.campaign;
  const proceedings = campaignProceedings(campaign);
  const locked = filing.status !== 'preparing' && filing.status !== 'rejected';
  const participants = state.participantFilings.filter((participant) => participant.campaign_id === filing.campaign_id);
  const included = new Set(filing.plaintiffs.map((party) => party.participantId).filter(Boolean));
  const suggestions = suggestedPlaintiffs(participants, { caseMode: filing.caseMode }).filter((party) => !included.has(party.participantId));
  const addable = participants.filter((participant) => !included.has(participant.id));
  const isNew = filing.caseMode === 'new';
  const campaignCourtSelection = campaignCourt(campaign);
  const differsFromCampaign = hasCourt(filing.court) && (filing.court.id !== campaignCourtSelection.id || (filing.court.division || '') !== (campaignCourtSelection.division || ''));

  return html`
    <fieldset class="workspace-card" ?disabled=${locked}>
      <legend class="workspace-card__title">Filing</legend>
      <div class="form-grid">
        <label class="field" for="filing-type">Filing type
          <select id="filing-type" @change=${(event) => ui.actions.setFilingType(filing.id, event.currentTarget.value)}>
            ${FILING_TYPES.map((type) => html`<option value=${type.id} ?selected=${type.id === filing.filingType}>${type.label}</option>`)}
          </select>
        </label>
        <label class="field" for="filing-title">Name
          <input id="filing-title" type="text" .value=${filing.title} placeholder=${displayTitle({ ...filing, title: '' }, { documents: context.documents })}
            @change=${(event) => ui.actions.updateFilingFields(filing.id, { title: event.currentTarget.value.trim() })} />
        </label>
        <fieldset class="field full choice-row">
          <legend>Case</legend>
          <label class="choice"><input type="radio" name="filing-case-mode" .checked=${isNew} @change=${() => ui.actions.setCaseMode(filing.id, 'new')} />
            <span><strong>Opens a new case</strong><span class="field__hint">Suggests the campaign’s proposed plaintiffs.</span></span></label>
          <label class="choice"><input type="radio" name="filing-case-mode" .checked=${!isNew} @change=${() => ui.actions.setCaseMode(filing.id, 'existing')} />
            <span><strong>In an existing case</strong><span class="field__hint">Keeps the case’s actual named parties.</span></span></label>
        </fieldset>
        ${isNew ? nothing : html`
          <div class="field full">
            <label for="filing-proceeding">Case in this campaign</label>
            <div class="inline-form">
              ${proceedings.length ? html`
                <select id="filing-proceeding" class="control" @change=${(event) => ui.actions.chooseProceeding(filing.id, event.currentTarget.value)}>
                  ${filing.proceedingId ? nothing : html`<option value="" selected>Choose a case…</option>`}
                  ${proceedings.map((proceeding) => html`<option value=${proceeding.id} ?selected=${proceeding.id === filing.proceedingId}>${proceedingLabel(proceeding)}</option>`)}
                </select>
              ` : html`<span class="meta">No cases recorded yet.</span>`}
              ${filing.proceedingId ? html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.openProceedingDialog({ campaignId: filing.campaign_id, proceedingId: filing.proceedingId })}>${icon('pencil', 14)}Edit case</button>` : nothing}
              <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.openProceedingDialog({ campaignId: filing.campaign_id, forFilingId: filing.id })}>${icon('plus', 14)}Add a case</button>
            </div>
          </div>
        `}
      </div>
    </fieldset>

    <fieldset class="workspace-card" ?disabled=${locked || (!isNew && filing.proceedingId)}>
      <legend class="workspace-card__title">Court</legend>
      ${!isNew && filing.proceedingId ? html`<p class="meta">From the case: ${courtLabel(filing.court, { short: false }) || 'no court recorded'}. Edit the case to change it.</p>` : html`
        <form class="form-grid" @change=${(event) => {
          const data = new FormData(event.currentTarget);
          ui.actions.setFilingCourt(filing.id, readCourtFields(data, 'filing-court'));
        }} @submit=${(event) => event.preventDefault()}>
          ${courtFields({ court: filing.court, prefix: 'filing-court' })}
        </form>
        ${differsFromCampaign ? html`<p class="meta">${hasCourt(campaignCourtSelection) ? 'Different from the campaign’s court.' : 'The campaign has no court yet.'}
          <button class="link-button" type="button" @click=${() => ui.actions.useAsCampaignCourt(filing.id)}>Use as the campaign’s court</button></p>` : nothing}
      `}
    </fieldset>

    <fieldset class="workspace-card" ?disabled=${locked}>
      <legend class="workspace-card__title">Filing deadline</legend>
      <div class="form-grid form-grid--3">
        <label class="field" for="filing-due-date"><span>Due date <span class="field__optional">(optional)</span></span>
          <input id="filing-due-date" type="date" .value=${filing.dueDate} @change=${(event) => ui.actions.updateFilingFields(filing.id, { dueDate: event.currentTarget.value })} />
        </label>
        <label class="field" for="filing-due-time"><span>Time <span class="field__optional">(optional)</span></span>
          <input id="filing-due-time" type="time" .value=${filing.dueTime} @change=${(event) => ui.actions.updateFilingFields(filing.id, { dueTime: event.currentTarget.value })} />
        </label>
        <label class="checkbox-field field--inline"><input type="checkbox" .checked=${filing.dueHard} @change=${(event) => ui.actions.updateFilingFields(filing.id, { dueHard: event.currentTarget.checked })} /> Hard deadline</label>
      </div>
      <p class="meta">Shown on the campaign’s Schedule until the filing is submitted.</p>
    </fieldset>

    <fieldset class="workspace-card" ?disabled=${locked}>
      <legend class="workspace-card__title">Parties</legend>
      ${!isNew && filing.proceedingId ? html`<p class="meta">The named parties of ${proceedingLabel(context.proceeding)}. Changes here update the case.</p>` : nothing}
      <div class="parties">
        <div class="parties__column">
          <h3 class="parties__title">Plaintiffs</h3>
          ${filing.plaintiffs.length ? html`
            <ul class="party-chips">
              ${filing.plaintiffs.map((party) => html`
                <li class="party-chip">${icon('user', 13)}<span>${party.name}</span>
                  ${(() => {
                    const participant = participants.find((entry) => entry.id === party.participantId);
                    return participant?.[PARTY_ROLE_KEY] ? html`<span class="party-chip__role">${PARTY_ROLES.find((role) => role.id === participant[PARTY_ROLE_KEY])?.label}</span>` : nothing;
                  })()}
                  <button class="icon-button icon-button--small" type="button" aria-label=${`Remove ${party.name}`} @click=${() => ui.actions.removePlaintiff(filing.id, party.id)}>${icon('x', 14)}</button></li>
              `)}
            </ul>
          ` : html`<p class="meta">No plaintiffs yet.</p>`}
          ${suggestions.length ? html`
            <div class="suggestions">
              <p class="meta">${isNew ? 'Proposed plaintiffs not named yet:' : 'Plaintiffs not on this filing:'}</p>
              <div class="suggestions__list">
                ${suggestions.map((party) => html`<button class="chip-button" type="button" @click=${() => ui.actions.addPlaintiff(filing.id, party)}>${icon('plus', 12)}${party.name}</button>`)}
              </div>
            </div>
          ` : nothing}
          <form class="inline-form" @submit=${(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const participantId = String(data.get('participant') || '');
            const name = String(data.get('name') || '').trim();
            if (participantId) {
              const participant = participants.find((entry) => entry.id === participantId);
              ui.actions.addPlaintiff(filing.id, { participantId, name: participant?.full_legal_name || 'Unnamed participant' });
              if (isNew && participant && !participant[PARTY_ROLE_KEY]) ui.actions.setParticipantRole(participantId, 'proposed_plaintiff');
            } else if (name) {
              ui.actions.addPlaintiff(filing.id, { name });
            }
            event.currentTarget.reset();
          }}>
            ${addable.length ? html`
              <label class="sr-only" for="plaintiff-participant">Participant</label>
              <select id="plaintiff-participant" name="participant" class="control control--small">
                <option value="">Add a participant…</option>
                ${addable.map((participant) => html`<option value=${participant.id}>${participant.full_legal_name || 'Unnamed participant'}</option>`)}
              </select>
              <span class="meta">or</span>
            ` : nothing}
            <label class="sr-only" for="plaintiff-name">Plaintiff name</label>
            <input id="plaintiff-name" name="name" class="control control--small" type="text" placeholder="Type a name" />
            <button class="button button--secondary button--small" type="submit">Add</button>
          </form>
          ${isNew ? html`<p class="meta">Participants added here become proposed plaintiffs. Manage roles in <a href=${href({ name: 'submissions', campaignId: filing.campaign_id })}>Submissions</a> or a participant’s profile.</p>` : nothing}
        </div>
        <div class="parties__column">
          <h3 class="parties__title">Defendants</h3>
          ${filing.defendants.length ? html`
            <ul class="party-rows">
              ${filing.defendants.map((party) => html`
                <li class="party-row">
                  <span class="party-row__name">${party.name}</span>
                  <select class="control control--small" aria-label=${`Kind of party: ${party.name}`} @change=${(event) => ui.actions.updateDefendant(filing.id, party.id, { kind: event.currentTarget.value })}>
                    ${DEFENDANT_KINDS.map((kind) => html`<option value=${kind.id} ?selected=${kind.id === party.kind}>${kind.label}</option>`)}
                  </select>
                  <button class="icon-button icon-button--small" type="button" aria-label=${`Remove ${party.name}`} @click=${() => ui.actions.removeDefendant(filing.id, party.id)}>${icon('x', 14)}</button>
                </li>
              `)}
            </ul>
          ` : html`<p class="meta">No defendants yet.</p>`}
          <form class="inline-form" @submit=${(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = String(data.get('name') || '').trim();
            if (!name) return;
            ui.actions.addDefendant(filing.id, { name, kind: String(data.get('kind') || 'organisation') });
            event.currentTarget.reset();
          }}>
            <label class="sr-only" for="defendant-name">Defendant name</label>
            <input id="defendant-name" name="name" class="control control--small" type="text" placeholder="Defendant’s full name" />
            <label class="sr-only" for="defendant-kind">Kind</label>
            <select id="defendant-kind" name="kind" class="control control--small">
              ${DEFENDANT_KINDS.map((kind) => html`<option value=${kind.id}>${kind.label}</option>`)}
            </select>
            <button class="button button--secondary button--small" type="submit">Add</button>
          </form>
        </div>
      </div>
    </fieldset>

    ${requirementList(ui, filing, requirements.filter((entry) => entry.step === 'case'), { title: 'Checklist' })}
  `;
}

function packageRow(ui, filing, entry, items, context, locked) {
  const item = entry.item;
  const ordered = orderedItems(items);
  const index = ordered.findIndex((candidate) => candidate.id === item.id);
  const sameRoleBefore = index > 0 && ordered[index - 1].role === item.role;
  const sameRoleAfter = index < ordered.length - 1 && ordered[index + 1].role === item.role;
  const facts = item.source === 'document' ? context.documents.get(item.documentId) : null;
  const asset = item.source === 'asset' ? context.assets.get(item.assetId) : null;
  const source = item.source === 'document'
    ? facts?.exists
      ? `Document · ${facts.status === 'completed' ? 'Ready' : facts.status === 'review' ? 'In review' : 'Draft'}${facts.finalVersion ? ` · version of ${facts.finalVersion.label}` : ''}`
      : 'Deleted from Documents'
    : asset ? `File · ${asset.filename}${asset.hasFile ? '' : ' (not on this device)'}` : 'File removed';
  const ready = item.source === 'document' ? Boolean(facts?.finalVersion) : Boolean(asset?.hasFile);
  return html`
    <li class="package-row">
      <span class="package-row__number tabular-nums">${entry.number}</span>
      <div class="package-row__main">
        <div class="package-row__heading">
          <span class="package-row__label">${itemLabel(item, items)}</span>
          ${ready ? html`<span class="badge badge--success">${item.source === 'document' ? 'Version ready' : 'Ready'}</span>` : html`<span class="badge badge--warning">${item.source === 'document' ? 'Not in Review yet' : 'Missing file'}</span>`}
        </div>
        <p class="package-row__title">${item.source === 'document' ? facts?.title : asset?.title || 'File'}</p>
        <p class="meta">${source}</p>
        ${!locked ? html`
          <div class="package-row__controls">
            <label class="sr-only" for=${`role-${item.id}`}>Part of the package</label>
            <select id=${`role-${item.id}`} class="control control--small" @change=${(event) => ui.actions.updateItem(filing.id, item.id, { role: event.currentTarget.value })}>
              ${DOCUMENT_ROLES.map((role) => html`<option value=${role.id} ?selected=${role.id === item.role}>${role.label}</option>`)}
            </select>
            ${item.role === 'summons' && filing.defendants.length ? html`
              <label class="sr-only" for=${`party-${item.id}`}>For defendant</label>
              <select id=${`party-${item.id}`} class="control control--small" @change=${(event) => ui.actions.updateItem(filing.id, item.id, { forParty: event.currentTarget.value })}>
                <option value="" ?selected=${!item.forParty}>For defendant…</option>
                ${filing.defendants.map((party) => html`<option value=${party.name} ?selected=${party.name === item.forParty}>${party.name}</option>`)}
              </select>
            ` : nothing}
            ${['exhibit', 'attachment', 'declaration'].includes(item.role) ? html`
              <label class="sr-only" for=${`label-${item.id}`}>Label</label>
              <input id=${`label-${item.id}`} class="control control--small" type="text" placeholder=${itemLabel({ ...item, label: '' }, items)} .value=${item.label}
                @change=${(event) => ui.actions.updateItem(filing.id, item.id, { label: event.currentTarget.value.trim() })} />
            ` : nothing}
          </div>
        ` : nothing}
      </div>
      <div class="package-row__actions">
        ${item.source === 'document' && facts?.exists ? html`
          <button class="button button--ghost button--small" type="button" @click=${() => ui.actions.openFilingDocument(filing.id, item.documentId)}>${icon('external', 14)}Open</button>
        ` : nothing}
        ${!locked ? html`
          <button class="icon-button" type="button" aria-label="Move up" title="Move up" ?disabled=${!sameRoleBefore} @click=${() => ui.actions.moveItem(filing.id, item.id, -1)}>${icon('arrowUp', 16)}</button>
          <button class="icon-button" type="button" aria-label="Move down" title="Move down" ?disabled=${!sameRoleAfter} @click=${() => ui.actions.moveItem(filing.id, item.id, 1)}>${icon('arrowDown', 16)}</button>
          <button class="icon-button" type="button" aria-label=${`Remove ${itemLabel(item, items)} from the package`} title="Remove from the package" @click=${() => ui.actions.removeItem(filing.id, item.id)}>${icon('x', 16)}</button>
        ` : nothing}
      </div>
    </li>
  `;
}

function documentsStep(ui, filing, model) {
  const { context, requirements } = model;
  const entries = packageEntries(filing, context);
  const locked = filing.status !== 'preparing' && filing.status !== 'rejected';
  const federal = context.court.system === 'federal';
  return html`
    <section class="workspace-card">
      <div class="workspace-card__header">
        <h3 class="workspace-card__title">Filing package</h3>
        ${!locked ? html`
          <div class="toolbar">
            <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.addDocumentToFiling(filing.id, { role: filing.items.some((item) => item.role === 'main') ? 'attachment' : 'main' })}>${icon('file', 14)}From Documents…</button>
            <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.createDocumentForFiling(filing.id, { role: filing.items.some((item) => item.role === 'main') ? 'declaration' : 'main' })}>${icon('plus', 14)}New document…</button>
            <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.attachFileToFiling(filing.id, { role: 'exhibit' })}>${icon('paperclip', 14)}Attach a file…</button>
          </div>
        ` : nothing}
      </div>
      <p class="meta">In filing order. Authored documents are filed as their Review render; documents are only ever edited in Documents.</p>
      ${entries.length
        ? html`<ol class="package-list">${entries.map((entry) => packageRow(ui, filing, entry, filing.items, context, locked))}</ol>`
        : html`<p class="empty">Nothing in the package yet. Start with the main document.</p>`}
      ${federal && filing.caseMode === 'new' ? html`<p class="meta">Official forms: civil cover sheet JS 44, summons AO 440 and fee-waiver application AO 240, at <a href=${FEDERAL_FORMS_URL} target="_blank" rel="noopener noreferrer">uscourts.gov</a>.</p>` : nothing}
    </section>
    ${requirementList(ui, filing, requirements.filter((entry) => entry.step === 'documents'), { title: 'Checklist' })}
  `;
}

function rulesStep(ui, filing, model) {
  const { context, requirements } = model;
  const court = context.court;
  const rules = court.formatting;
  const entries = requirements.filter((entry) => entry.step === 'rules');
  const groups = groupBy(entries.filter((entry) => entry.group), 'group');
  return html`
    <section class="workspace-card">
      <h3 class="workspace-card__title">${court.shortName || court.name || 'Court'} formatting</h3>
      ${hasCourt(filing.court) ? html`
        <ul class="facts">
          <li>${rules.pageSize === 'letter' ? 'Letter' : rules.pageSize} paper, portrait</li>
          <li>Body text at least ${rules.minFontPt}-point</li>
          <li>${rules.lineNumbers ? 'Numbered pleading lines' : 'Line numbers not required'}</li>
          <li>Numbered pages</li>
        </ul>
        <p class="meta">ClassAct checks each authored document against these. They are a starting point, not the court’s rules: confirm the local rules below. Attached files are not checked.</p>
      ` : html`<p class="meta">Choose the court in Court and case to check documents against its rules.</p>`}
    </section>
    ${groups.size ? [...groups.entries()].map(([group, list]) => requirementList(ui, filing, list, { title: group })) : html`<p class="meta">Add authored documents to check them.</p>`}
    ${requirementList(ui, filing, entries.filter((entry) => !entry.group), { title: 'Confirmed by a person' })}
  `;
}

function privacyStep(ui, filing, model) {
  const { requirements, context } = model;
  const entries = requirements.filter((entry) => entry.step === 'privacy');
  return html`
    <section class="workspace-card workspace-card--note">
      <h3 class="workspace-card__title">${icon('shield', 16)}Privacy and redaction review</h3>
      <p>${context.court.system === 'federal' ? 'Fed. R. Civ. P. 5.2' : 'Most courts’ privacy rules'} require filings to show only the last four digits of Social Security, taxpayer and financial-account numbers, only the year of a birth date, and only the initials of a minor. ClassAct scans authored documents for the numbers and dates it can recognise; a person reviews everything, including attachments and names. Text redacted in a document (Redact, in the document’s Review) is left out of the scan and taken out of the package: each word becomes a black bar, with the words themselves removed.</p>
    </section>
    ${requirementList(ui, filing, entries.filter((entry) => entry.kind === 'auto'), { title: 'Automatic scan' })}
    ${requirementList(ui, filing, entries.filter((entry) => entry.kind === 'manual'), { title: 'Review by a person' })}
  `;
}

function approvalStep(ui, filing, model) {
  const { requirements, context } = model;
  const locked = filing.status !== 'preparing' && filing.status !== 'rejected';
  const approvalEntry = requirements.find((entry) => entry.id === 'attorney-approval');
  const feeEntry = requirements.find((entry) => entry.id === 'fee');
  const suggested = feeEntry?.suggestedFee;
  return html`
    <section class="workspace-card">
      <div class="workspace-card__header">
        <h3 class="workspace-card__title">${icon('user', 16)}Attorney approval</h3>
        ${!locked ? html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.recordApproval(filing.id)}>${filing.approval ? 'Record again…' : 'Record approval…'}</button>` : nothing}
      </div>
      ${filing.approval ? html`
        <dl class="kv">
          <div><dt>Approved by</dt><dd>${filing.approval.attorneyName}${filing.approval.barNumber ? html` <span class="mono">(Bar No. ${filing.approval.barNumber})</span>` : nothing}</dd></div>
          <div><dt>When</dt><dd>${formatDateTime(filing.approval.approvedAt)}</dd></div>
          ${filing.approval.kind === 'personal' ? html`<div><dt>How</dt><dd>The attorney’s own approval in ClassAct</dd></div>` : nothing}
          ${filing.approval.kind === 'recorded' && filing.approval.recordedBy ? html`<div><dt>Recorded by</dt><dd>${filing.approval.recordedBy}</dd></div>` : nothing}
          ${filing.approval.note ? html`<div><dt>Note</dt><dd>${filing.approval.note}</dd></div>` : nothing}
        </dl>
        ${approvalEntry?.status === 'attention' ? html`<p class="callout callout--warning">${approvalEntry.staleReason}</p>` : html`<p class="meta">${icon('check', 12)} Covers the package as it is now.</p>`}
        ${!locked ? html`<button class="link-button" type="button" @click=${() => ui.actions.clearApproval(filing.id)}>Withdraw approval</button>` : nothing}
      ` : html`<p class="meta">Not recorded. Approval is bound to the exact versions in the package; if a document changes afterwards it must be approved again.</p>`}
    </section>

    ${requirementList(ui, filing, requirements.filter((entry) => entry.id === 'signatures'), { title: 'Signatures' })}

    <fieldset class="workspace-card" ?disabled=${locked}>
      <legend class="workspace-card__title">${icon('dollar', 16)}Filing fee</legend>
      ${suggested ? html`<p class="meta">Opening a civil case in ${context.court.shortName} costs $${formatMoney(suggested)}.</p>` : nothing}
      <div class="form-grid">
        <fieldset class="field full">
          <legend>Payment</legend>
          ${FEE_METHODS.map((method) => html`
            <label class="checkbox-field"><input type="radio" name="fee-method" .checked=${filing.fee.method === method.id}
              @change=${() => ui.actions.setFee(filing.id, { method: method.id, amount: filing.fee.amount ?? (method.id === 'none' || method.id === 'waiver' ? null : suggested ?? null) })} /> ${method.label}</label>
          `)}
        </fieldset>
        ${filing.fee.method && filing.fee.method !== 'none' ? html`
          <label class="field" for="fee-amount">Amount (USD)
            <input id="fee-amount" type="number" min="0" step="0.01" inputmode="decimal" .value=${filing.fee.amount ?? ''}
              @change=${(event) => ui.actions.setFee(filing.id, { amount: event.currentTarget.value === '' ? null : Number(event.currentTarget.value) })} />
          </label>
          <label class="field" for="fee-note"><span>Note <span class="field__optional">(optional)</span></span>
            <input id="fee-note" type="text" .value=${filing.fee.note} placeholder="e.g. firm card ending 1234" @change=${(event) => ui.actions.setFee(filing.id, { note: event.currentTarget.value.trim() })} />
          </label>
        ` : nothing}
      </div>
      ${filing.fee.method && filing.fee.method !== 'none' ? html`
        <label class="checkbox-field confirm-toggle"><input type="checkbox" .checked=${Boolean(filing.fee.arrangedAt)} @change=${(event) => ui.actions.markFeeArranged(filing.id, event.currentTarget.checked)} />
          <span class="checkbox-field__text"><span>${filing.fee.method === 'waiver' ? 'The fee-waiver application is ready to file with the package' : 'Payment is arranged and can be made when filing'}</span>
          ${filing.fee.arrangedAt ? html`<span class="field__hint">Confirmed ${formatDateTime(filing.fee.arrangedAt)}</span>` : nothing}</span></label>
      ` : nothing}
      ${filing.fee.method === 'waiver' ? html`<p class="meta">The fee-waiver application is now required in Documents.</p>` : nothing}
    </fieldset>
    ${requirementList(ui, filing, requirements.filter((entry) => entry.id === 'fee'), { title: 'Fee checklist' })}
  `;
}

function fileStep(ui, filing, model) {
  const { requirements, summary, context } = model;
  const court = context.court;
  const entries = packageEntries(filing, context);
  const openRequired = requirements.filter((entry) => entry.level === 'required' && !isDone(entry) && entry.step !== 'file' && entry.step !== 'track');
  const efilingUrl = court.efilingUrl;
  const submitted = filing.status === 'submitted' || filing.status === 'confirmed';
  return html`
    ${!submitted ? html`
      <section class=${`workspace-card ${summary.readyToFile ? 'workspace-card--ready' : 'workspace-card--note'}`}>
        <h3 class="workspace-card__title">${summary.readyToFile ? html`${icon('check', 16)}Ready to file` : html`${icon('alert', 16)}${pluralize(openRequired.length, 'required item')} still open`}</h3>
        ${summary.readyToFile
          ? html`<p>Everything required before filing is done. Prepare the package, file it with the court, then record the submission.</p>`
          : html`<ul class="compact-list">${openRequired.slice(0, 6).map((entry) => html`<li><a href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: entry.step })}>${entry.group ? `${entry.group}: ` : ''}${entry.label}</a></li>`)}</ul>
            <p class="meta">You can prepare the package now; its filing instructions say what is still open.</p>`}
      </section>
    ` : nothing}

    <section class="workspace-card">
      <div class="workspace-card__header">
        <h3 class="workspace-card__title">${icon('package', 16)}Filing package</h3>
        <button class="button button--small" type="button" ?disabled=${!entries.length} @click=${() => ui.actions.downloadPackage(filing.id)}>${icon('download', 14)}Download package</button>
      </div>
      <p class="meta">A .zip of what you upload, in filing order: each document as a text-searchable PDF (PDF/A, fonts embedded, redactions taken out) and each attached file, with an instruction sheet for the person filing that is not filed. ${filing.package ? `Last prepared ${formatDateTime(filing.package.preparedAt)}.` : ''}</p>
      ${entries.length ? html`
        <ol class="package-files">
          ${entries.map((entry) => html`
            <li>
              <span class="mono">${entry.kind === 'missing' ? '—' : entry.fileName}</span>
              <span>${entry.label}${entry.title && entry.title !== entry.label ? html` · <span class="meta">${entry.title}</span>` : nothing}</span>
              ${entry.kind === 'document' ? html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.downloadFilingDocumentPdf(filing.id, entry.documentId)}>${icon('download', 14)}PDF</button>` : nothing}
              ${entry.kind === 'file' && entry.format !== 'pdf' ? html`<span class="badge badge--warning">Not a PDF</span>` : nothing}
              ${entry.kind === 'missing' ? html`<span class="badge badge--warning">No version ready</span>` : nothing}
            </li>
          `)}
        </ol>
      ` : html`<p class="empty">Add documents in the Documents step.</p>`}
    </section>

    ${requirementList(ui, filing, requirements.filter((entry) => entry.step === 'file'), { title: 'Before filing' })}

    <section class="workspace-card">
      <h3 class="workspace-card__title">${icon('external', 16)}File with the court</h3>
      ${efilingUrl ? html`
        <p>File through ${court.efilingLabel || 'the court’s e-filing system'} for ${court.shortName || court.name}${/\.$/.test(court.shortName || court.name || '') ? '' : '.'}</p>
        <button class="button button--secondary" type="button" @click=${() => ui.actions.openEfiling(filing.id, efilingUrl)}>${icon('external', 15)}Open ${court.efilingLabel || 'e-filing site'}</button>
        ${filing.efilingOpenedAt ? html`<p class="meta">Opened ${formatDateTime(filing.efilingOpenedAt)}.</p>` : nothing}
      ` : court.system === 'federal' || !hasCourt(filing.court) ? html`
        <p class="meta">${hasCourt(filing.court) ? '' : 'Choose the court first. '}Find any federal court’s CM/ECF site with the <a href=${CMECF_LOOKUP_URL} target="_blank" rel="noopener noreferrer">PACER court lookup</a>.</p>
      ` : html`<p class="meta">${court.known ? `File through ${court.efilingLabel}.` : 'Add the court’s e-filing address in Court and case to link it here.'}</p>`}
      <p class="callout callout--info">Opening the court’s site does not record anything. Once the filing is submitted there, record it here.</p>
      ${submitted
        ? html`<p class="meta">${icon('check', 12)} Submission recorded ${formatDateTime(filing.submission.submittedAt)}. <a href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: 'track' })}>Track it</a>.</p>`
        : html`<button class="button" type="button" @click=${() => ui.actions.recordSubmission(filing.id)}>${icon('send', 15)}Record submission…</button>`}
    </section>
  `;
}

function statusTimeline(filing, summary) {
  const ready = filing.status !== 'preparing' || summary.readyToFile;
  const steps = [
    { key: 'prepared', label: 'Prepared', done: ready || filing.status !== 'preparing', detail: filing.package ? `Package ${formatDateTime(filing.package.preparedAt)}` : summary.readyToFile ? 'Ready to file' : 'In preparation' },
    { key: 'submitted', label: 'Submitted', done: Boolean(filing.submission) && filing.status !== 'preparing', detail: filing.submission ? `${formatDateTime(filing.submission.submittedAt)}${filing.submission.submittedBy ? ` · ${filing.submission.submittedBy}` : ''} · ${SUBMISSION_METHODS.find((method) => method.id === filing.submission.method)?.label || ''}` : 'Not yet' },
    { key: 'confirmed', label: 'Confirmed', done: filing.status === 'confirmed', detail: filing.confirmation ? [`Filed ${formatDate(filing.confirmation.filedDate)}`, filing.confirmation.caseNumber && `Case ${filing.confirmation.caseNumber}`, filing.confirmation.docketEntry && `ECF No. ${filing.confirmation.docketEntry}`, filing.confirmation.receipt && `Receipt ${filing.confirmation.receipt}`].filter(Boolean).join(' · ') : 'Waiting for the court' },
  ];
  return html`
    <ol class="status-track">
      ${steps.map((step) => html`
        <li class=${`status-track__step${step.done ? ' is-done' : ''}`}>
          <span class="status-track__marker" aria-hidden="true">${step.done ? icon('check', 14) : nothing}</span>
          <div><strong>${step.label}</strong><span class="sr-only">${step.done ? ': done' : ': not yet'}</span><p class="meta">${step.detail}</p></div>
        </li>
      `)}
    </ol>
    ${filing.status === 'rejected' ? html`<p class="callout callout--error">Returned by the court ${formatDateTime(filing.rejection?.at)}${filing.rejection?.reason ? `: ${filing.rejection.reason}` : ''}. Correct it and file again.</p>` : nothing}
  `;
}

function trackStep(ui, filing, model) {
  const { summary, context } = model;
  const suggestions = suggestedTasks(filing, context.court);
  const caseAdded = campaignProceedings(context.campaign).some((proceeding) => proceeding.sourceFilingId === filing.id || (filing.confirmation?.caseNumber && proceeding.caseNumber === filing.confirmation.caseNumber));
  const now = new Date();
  return html`
    <section class="workspace-card">
      <div class="workspace-card__header">
        <h3 class="workspace-card__title">${icon('flag', 16)}Status</h3>
        <div class="toolbar">
          ${filing.status === 'submitted' ? html`
            <button class="button button--small" type="button" @click=${() => ui.actions.recordConfirmation(filing.id)}>${icon('check', 14)}Record confirmation…</button>
            <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.markReturned(filing.id)}>Returned by court…</button>
          ` : nothing}
          ${filing.status === 'confirmed' ? html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.markReturned(filing.id)}>Returned by court…</button>` : nothing}
          ${filing.status === 'preparing' ? html`<a class="button button--secondary button--small" href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: 'file' })}>Go to File</a>` : nothing}
          ${filing.status === 'rejected' || filing.status === 'submitted' ? html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.reopenFiling(filing.id)}>Reopen preparation</button>` : nothing}
          ${filing.archivedAt
            ? html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.restoreFiling(filing.id)}>${icon('redo', 14)}Restore</button>`
            : filing.status === 'confirmed' ? html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.archiveFiling(filing.id)}>${icon('archive', 14)}Archive</button>` : nothing}
        </div>
      </div>
      ${statusTimeline(filing, summary)}
      ${filing.status === 'confirmed' && filing.caseMode === 'new' && !caseAdded ? html`
        <div class="callout callout--info">
          <p>The case this filing opened is not in the campaign’s cases yet.</p>
          <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.addCaseFromFiling(filing.id)}>Add the case and mark the plaintiffs</button>
        </div>
      ` : nothing}
    </section>

    <section class="workspace-card">
      <h3 class="workspace-card__title">${icon('calendar', 16)}Deadlines and actions</h3>
      ${filing.dueDate ? html`<p class="meta">Filing deadline: ${dueLabel(filing, now)}${filing.dueHard ? ' · hard deadline' : ''}${filing.status === 'submitted' || filing.status === 'confirmed' ? ' · met' : ''}</p>` : nothing}
      ${suggestions.length ? html`
        <div class="suggestions">
          <p class="meta">Suggested:</p>
          ${suggestions.map((task) => html`
            <div class="suggestion"><span>${task.label}${task.dueDate ? html` · <strong>due ${formatDate(task.dueDate)}</strong>` : nothing}</span>
              <button class="button button--secondary button--small" type="button" @click=${() => ui.actions.addSuggestedTask(filing.id, task.source)}>${icon('plus', 14)}Add</button></div>
          `)}
        </div>
      ` : nothing}
      ${filing.tasks.length ? html`
        <ul class="task-list">
          ${filing.tasks.map((task) => {
            const due = parseDueDate(task.dueDate, '');
            const overdue = due && !task.done && due < now;
            return html`
              <li class=${`task${task.done ? ' is-done' : ''}`}>
                <label class="checkbox-field"><input type="checkbox" .checked=${task.done} @change=${() => ui.actions.toggleFilingTask(filing.id, task.id)} />
                  <span class="checkbox-field__text"><span>${task.label}</span>
                  ${due ? html`<span class=${`field__hint${overdue ? ' text-danger' : ''}`}>Due ${formatDate(due)}${task.hard ? ' · hard deadline' : ''}${task.done ? '' : ` · ${formatRelativeDay(due, now)}`}</span>` : nothing}</span></label>
                <button class="icon-button icon-button--small" type="button" aria-label=${`Remove ${task.label}`} @click=${() => ui.actions.removeFilingTask(filing.id, task.id)}>${icon('x', 14)}</button>
              </li>
            `;
          })}
        </ul>
      ` : html`<p class="meta">No follow-up actions yet.</p>`}
      <form class="inline-form inline-form--wrap" @submit=${(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const label = String(data.get('label') || '').trim();
        if (!label) return;
        ui.actions.addFilingTask(filing.id, { label, dueDate: String(data.get('dueDate') || ''), hard: Boolean(data.get('hard')) });
        event.currentTarget.reset();
      }}>
        <label class="sr-only" for="task-label">Action</label>
        <input id="task-label" name="label" class="control control--small inline-form__grow" type="text" placeholder="Add an action, e.g. serve the opposing party" />
        <label class="sr-only" for="task-due">Due</label>
        <input id="task-due" name="dueDate" class="control control--small" type="date" />
        <label class="checkbox-field"><input type="checkbox" name="hard" /> Hard</label>
        <button class="button button--secondary button--small" type="submit">Add</button>
      </form>
      <p class="meta">Dated actions appear on the campaign’s Schedule.</p>
    </section>

    ${filing.filedVersions.length ? html`
      <section class="workspace-card">
        <h3 class="workspace-card__title">${icon('file', 16)}As filed</h3>
        <p class="meta">The versions recorded with the submission. They are kept even if the documents change later.</p>
        <ul class="package-files">
          ${filing.filedVersions.map((version) => html`
            <li>
              <span>${version.label}</span>
              <span class="meta">${version.title}${version.renderCreatedAt ? ` · Review render of ${formatDateTime(version.renderCreatedAt)}` : version.filename ? ` · ${version.filename}` : ''}</span>
              ${version.snapshotKey ? html`<button class="button button--ghost button--small" type="button" @click=${() => ui.actions.downloadFiledVersion(filing.id, version)}>${icon('download', 14)}Filed copy</button>` : nothing}
            </li>
          `)}
        </ul>
      </section>
    ` : nothing}

    <section class="workspace-card">
      <label class="field" for="filing-notes"><span class="workspace-card__title">Notes</span>
        <textarea id="filing-notes" rows="3" .value=${filing.notes} @change=${(event) => ui.actions.updateFilingFields(filing.id, { notes: event.currentTarget.value })}></textarea>
      </label>
    </section>

    <section class="workspace-card">
      <h3 class="workspace-card__title">History</h3>
      <ol class="history">
        ${[...filing.history].reverse().map((entry) => html`
          <li><time datetime=${entry.at}>${formatDateTime(entry.at)}</time><span><strong>${entry.event}</strong>${entry.detail ? html` · ${entry.detail}` : nothing}</span></li>
        `)}
      </ol>
    </section>
  `;
}

const STEP_RENDERERS = { case: caseStep, documents: documentsStep, rules: rulesStep, privacy: privacyStep, approval: approvalStep, file: fileStep, track: trackStep };
const STEP_INTRO = {
  case: 'Where this is filed, whether it opens a new case, and the parties.',
  documents: 'The main document and everything filed with it.',
  rules: 'Each authored document against the court’s page and type rules.',
  privacy: 'Personal identifiers redacted before anything is filed.',
  approval: 'Authorised attorney approval, signatures and the filing fee.',
  file: 'Download the package and file it on the court’s own system.',
  track: 'Status, the court’s confirmation, deadlines and history.',
};

function stepNav(filing, model, current) {
  const { summary } = model;
  return html`
    <nav class="filing-steps" aria-label="Submission steps">
      <ol>
        ${STEPS.map((step, index) => {
          const counts = summary.byStep[step.id];
          const complete = step.id === 'track' ? filing.status === 'confirmed' : counts.total > 0 && counts.requiredDone === counts.required && !counts.attention;
          const marker = step.id === 'track' ? null : counts.attention ? 'attention' : complete ? 'done' : null;
          return html`
            <li>
              <a class=${`filing-steps__link${marker ? ` is-${marker}` : ''}`} href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: step.id })}
                aria-current=${current === step.id ? 'step' : 'false'}>
                <span class="filing-steps__marker" aria-hidden="true">${marker === 'done' ? icon('check', 13) : marker === 'attention' ? icon('alert', 13) : index + 1}</span>
                <span class="filing-steps__label">${step.label}</span>
                ${step.id !== 'track' && counts.required ? html`<span class="filing-steps__count tabular-nums">${counts.requiredDone}/${counts.required}</span>` : nothing}
                ${marker === 'attention' ? html`<span class="sr-only">(needs attention)</span>` : marker === 'done' ? html`<span class="sr-only">(done)</span>` : nothing}
              </a>
            </li>
          `;
        })}
      </ol>
    </nav>
  `;
}

function readinessPanel(ui, filing, model) {
  const { summary, requirements } = model;
  const actions = outstandingActions(filing, requirements);
  const auto = summary.automatic.filter((entry) => entry.level === 'required');
  const manual = summary.manual.filter((entry) => entry.level === 'required');
  const preparing = filing.status === 'preparing' || filing.status === 'rejected';
  return html`
    <aside class="filing__aside" aria-label="Readiness">
      <section class="workspace-card readiness">
        <h2 class="workspace-card__title">Readiness</h2>
        ${preparing ? html`
          <p class="readiness__figure"><span class="tabular-nums">${summary.requiredDone}</span> of <span class="tabular-nums">${summary.required}</span> required done</p>
          ${progress(summary.requiredDone, summary.required)}
          <ul class="readiness__split">
            <li>${icon('zap', 13)}<span>Automatic checks</span><span class="tabular-nums">${auto.filter(isDone).length}/${auto.length}</span></li>
            <li>${icon('user', 13)}<span>Confirmed by a person</span><span class="tabular-nums">${manual.filter(isDone).length}/${manual.length}</span></li>
          </ul>
        ` : html`<p class="meta">${filing.status === 'submitted' ? 'Submitted; waiting for the court to confirm.' : filing.status === 'confirmed' ? 'Filed and confirmed.' : ''}</p>`}
        <h3 class="readiness__subtitle">Outstanding actions</h3>
        ${actions.length ? html`
          <ul class="readiness__actions">
            ${actions.slice(0, 7).map((action) => html`
              <li class=${`readiness__action readiness__action--${action.status}`}>
                <a href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: action.step })}>${action.group ? `${action.group}: ` : ''}${action.label}</a>
                <span class="meta">${action.kind === 'task' ? action.dueDate ? `Due ${formatDate(action.dueDate)}` : 'Action' : action.kind === 'status' ? 'Tracking' : `${action.requirementKind === 'auto' ? 'Automatic' : 'Confirm'}${action.level === 'recommended' ? ' · recommended' : ''}`}</span>
              </li>
            `)}
            ${actions.length > 7 ? html`<li class="meta">and ${actions.length - 7} more</li>` : nothing}
          </ul>
        ` : html`<p class="meta">${icon('check', 12)} Nothing outstanding.</p>`}
      </section>
    </aside>
  `;
}

export function filingWorkspaceTemplate(ui, campaign) {
  const filing = state.filings.find((item) => item.id === state.selectedFilingId);
  if (!filing || filing.campaign_id !== campaign.id) {
    return html`<div class="page"><p class="empty">This submission could not be found. <a href=${href({ name: 'submissions', campaignId: campaign.id })}>Back to Submissions</a></p></div>`;
  }
  const model = filingProgress(filing);
  const step = state.filingStep || nextStep(filing, model.requirements);
  const status = displayStatus(filing, model.summary);
  const court = resolveCourt(filing.court);
  const stepMeta = STEPS.find((entry) => entry.id === step);
  const menuId = `filing-workspace-menu-${filing.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  return html`
    <div class="page page--wide filing">
      <a class="back-link" href=${href({ name: 'submissions', campaignId: campaign.id })}>${icon('arrowLeft', 14)}Submissions</a>
      <header class="filing__header">
        <div class="filing__identity">
          <p class="eyebrow">${filingTypeFor(filing.filingType).label} · ${filing.caseMode === 'new' ? 'opens a new case' : filing.caseNumber ? html`<span class="mono">${filing.caseNumber}</span>` : 'existing case'}</p>
          <div class="filing__title-row">
            <h1 class="page-title" id="filing-title-heading">${displayTitle(filing, { documents: model.context.documents })}</h1>
            ${statusPill(status, { archived: Boolean(filing.archivedAt) })}
          </div>
          <p class="page-subtitle">${[court.known || court.name ? courtLabel(filing.court, { short: false }) : 'No court chosen', dueLabel(filing, new Date())].filter(Boolean).join(' · ')}</p>
        </div>
        <div class="page-actions">
          <button class="button button--secondary" type="button" ?disabled=${!filing.items.length} @click=${() => ui.actions.downloadPackage(filing.id)}>${icon('download')}Download package</button>
          <button class="icon-button" type="button" popovertarget=${menuId} aria-haspopup="menu" aria-label="More actions">${icon('more', 18)}</button>
          <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
            ${filing.archivedAt
              ? html`<button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.restoreFiling(filing.id); }}>${icon('redo')}<span class="menu__item-text">Restore from archive</span></button>`
              : html`<button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.archiveFiling(filing.id); }}>${icon('archive')}<span class="menu__item-text">Archive</span></button>`}
            <div class="menu__separator" role="separator"></div>
            <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteFiling(filing.id); }}>${icon('trash')}<span class="menu__item-text">Delete…</span></button>
          </div>
        </div>
      </header>
      ${filing.status === 'submitted' || filing.status === 'confirmed' ? html`
        <p class="callout callout--info filing__locked">${icon('info', 15)} ${filing.status === 'submitted' ? 'Submitted' : 'Filed and confirmed'}: the package is fixed as it was filed. Reopen preparation from Track to change it.</p>
      ` : nothing}
      <div class="filing__layout">
        ${stepNav(filing, model, step)}
        <main class="filing__main" aria-labelledby="filing-step-title">
          <div class="filing__step-header">
            <h2 class="filing__step-title" id="filing-step-title">${stepMeta?.label}</h2>
            <p class="meta">${STEP_INTRO[step]}</p>
          </div>
          ${STEP_RENDERERS[step](ui, filing, model)}
          ${(() => {
            const index = STEPS.findIndex((entry) => entry.id === step);
            const next = STEPS[index + 1];
            const previous = STEPS[index - 1];
            return html`
              <nav class="filing__pager" aria-label="Step navigation">
                ${previous ? html`<a class="button button--ghost" href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: previous.id })}>${icon('chevronLeft', 15)}${previous.label}</a>` : html`<span></span>`}
                ${next ? html`<a class="button button--secondary" href=${href({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: next.id })}>${next.label}${icon('chevronRight', 15)}</a>` : nothing}
              </nav>
            `;
          })()}
        </main>
        ${readinessPanel(ui, filing, model)}
      </div>
    </div>
  `;
}

