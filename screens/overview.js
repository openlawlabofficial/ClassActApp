/**
 * Campaign overview: what needs attention first, the case framing, then
 * the participants and their evidence.
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { formatBytesShort, formatDate, formatRelativeDay, pluralize } from '../lib/ui/format.js';
import { highlight } from '../lib/ui/highlight.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { buildScheduleItems, nextScheduleItem } from '../lib/schedule.js';
import { filterByCampaign } from '../lib/workflow.js';
import { CAMPAIGN_FIELDS } from './campaign-dialogs.js';
import { campaignCourt } from '../lib/filings.js';
import { courtLabel, hasCourt } from '../lib/courts.js';
import { workspaceTag } from './workspace.js';

const PAGE_SIZE = 25;
const expandedParticipants = new Set();
let dragDepth = 0;

const SORTS = {
  name: { label: 'Name', compare: (a, b) => a.name.localeCompare(b.name) },
  files: { label: 'Most evidence', compare: (a, b) => b.assets.length - a.assets.length || a.name.localeCompare(b.name) },
  recent: { label: 'Recently added', compare: (a, b) => String(b.participant.created_at || '').localeCompare(String(a.participant.created_at || '')) },
};

function filingBreakdown(filings, documents) {
  const preparing = filings.filter((item) => item.status === 'preparing' || item.status === 'rejected').length;
  const submitted = filings.filter((item) => item.status === 'submitted').length;
  const confirmed = filings.filter((item) => item.status === 'confirmed').length;
  const parts = [preparing && `${preparing} preparing`, submitted && `${submitted} awaiting confirmation`, confirmed && `${confirmed} filed`].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  if (!documents.length) return 'None started';
  // Before any submission: the documents, and how many are marked ready to file.
  const ready = documents.filter((item) => item.completedAt).length;
  return `${documents.length} document${documents.length === 1 ? '' : 's'}${ready ? `, ${ready} ready` : ' drafted'}`;
}

function kpis(ui, campaign, data, now) {
  const { participants, joinResponses, submissions, filings, scheduleItems, assets } = data;
  const next = nextScheduleItem(scheduleItems, now);
  const overdue = scheduleItems.filter((item) => item.overdue).length;
  const withEvidence = new Set(assets.filter((asset) => asset.participant_id).map((asset) => asset.participant_id)).size;
  return html`
    <div class="kpis">
      <a class="kpi" href="#participants" @click=${(event) => { event.preventDefault(); document.getElementById('participants')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
        <span class="kpi__label">${icon('users', 15)}Participants</span>
        <span class="kpi__value">${participants.length}</span>
        <span class="kpi__meta">${participants.length ? `${withEvidence} with evidence` : 'None imported yet'}</span>
      </a>
      <a class="kpi" href=${href({ name: 'search', campaignId: campaign.id })} @click=${() => ui.actions.setSearchType('join')}>
        <span class="kpi__label">${icon('inbox', 15)}Join responses</span>
        <span class="kpi__value">${joinResponses.length}</span>
        <span class="kpi__meta">${joinResponses.length ? 'View in Search' : 'None received yet'}</span>
      </a>
      <a class="kpi" href=${href({ name: 'submissions', campaignId: campaign.id })}>
        <span class="kpi__label">${icon('gavel', 15)}Submissions</span>
        <span class="kpi__value">${filings.length}</span>
        <span class="kpi__meta">${filingBreakdown(filings, submissions)}</span>
      </a>
      <a class="kpi" href=${href({ name: 'schedule', campaignId: campaign.id, scheduleView: state.scheduleView })}>
        <span class="kpi__label">${icon('calendar', 15)}Next due</span>
        <span class="kpi__value kpi__value--text">${next ? formatDate(next.due, { day: 'numeric', month: 'short' }) : '—'}</span>
        <span class=${`kpi__meta${overdue ? ' kpi__meta--danger' : ''}`}>
          ${overdue ? `${overdue} overdue` : next ? `${next.title} · ${formatRelativeDay(next.due, now)}` : 'Nothing scheduled'}
        </span>
      </a>
    </div>
  `;
}

function checklist(ui, campaign, data) {
  const steps = [
    {
      done: data.participants.length > 0,
      title: 'Add participants',
      text: 'Import a participants CSV for this campaign.',
      action: html`<a class="button button--secondary button--small" href="#/import">Import CSV</a>`,
    },
    {
      done: data.scheduleItems.some((item) => item.kind === 'deadline'),
      title: 'Add a deadline',
      text: 'Track court dates and filing deadlines on the schedule.',
      action: html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.openDeadlineDialog()}>Add deadline</button>`,
    },
    {
      done: data.submissions.length > 0,
      title: 'Draft a document',
      text: 'Draft a filing from a template, a precedent or a blank document.',
      action: html`<a class="button button--secondary button--small" href=${href({ name: 'documents', campaignId: campaign.id })}>Go to Documents</a>`,
    },
    {
      done: data.filings.length > 0,
      title: 'Prepare a submission',
      text: 'Assemble documents into a filing package and check it before filing.',
      action: html`<a class="button button--secondary button--small" href=${href({ name: 'submissions', campaignId: campaign.id })}>Go to Submissions</a>`,
    },
  ];
  const remaining = steps.filter((step) => !step.done).length;
  if (!remaining) return nothing;
  return html`
    <section class="section" aria-labelledby="overview-checklist-title">
      <div class="section__header">
        <h2 class="section__title" id="overview-checklist-title">Get this campaign ready</h2>
        <span class="meta">${steps.length - remaining} of ${steps.length} done</span>
      </div>
      <ol class="checklist">
        ${steps.map((step) => html`
          <li class=${`checklist__item${step.done ? ' is-done' : ''}`}>
            <span class="checklist__mark" aria-hidden="true">${step.done ? icon('check', 14) : nothing}</span>
            <div class="checklist__text">
              <strong>${step.title}</strong>
              <span class="meta">${step.done ? 'Done' : step.text}</span>
            </div>
            ${step.done ? nothing : step.action}
          </li>
        `)}
      </ol>
    </section>
  `;
}

function framing(ui, campaign) {
  const lead = ['policy_or_practice', 'description'];
  const details = CAMPAIGN_FIELDS.filter((field) => !field.basic || field.name === 'case_type')
    .filter((field) => !lead.includes(field.name) && field.name !== 'title' && campaign[field.name]);
  const hasLead = lead.some((name) => campaign[name]);
  return html`
    <section class="section" aria-labelledby="overview-framing-title">
      <div class="section__header">
        <h2 class="section__title" id="overview-framing-title">Case framing</h2>
        <button class="button button--ghost button--small" type="button" @click=${() => ui.actions.openCampaignDialog(campaign)}>
          ${icon('pencil', 14)}Edit
        </button>
      </div>
      ${hasLead || details.length ? html`
        ${hasCourt(campaignCourt(campaign)) ? html`<p class="meta">${icon('gavel', 13)} ${courtLabel(campaignCourt(campaign), { short: false })}</p>` : nothing}
        ${hasLead ? html`
          <dl class="kv kv--stacked">
            ${campaign.policy_or_practice ? html`<div><dt>Policy or practice</dt><dd>${campaign.policy_or_practice}</dd></div>` : nothing}
            ${campaign.description ? html`<div><dt>Description</dt><dd>${campaign.description}</dd></div>` : nothing}
          </dl>
        ` : nothing}
        ${details.length ? html`
          <details class="disclosure" ?open=${!hasLead}>
            <summary>${pluralize(details.length, 'more detail')}</summary>
            <dl class="kv">
              ${details.map((field) => html`<div><dt>${field.label}</dt><dd>${campaign[field.name]}</dd></div>`)}
            </dl>
          </details>
        ` : nothing}
      ` : html`
        <p class="empty">No case framing yet. Add the policy or practice, relief sought and harm timeframe so drafts and searches have context.</p>
      `}
    </section>
  `;
}

function namingRulePopover(ui) {
  return html`
    <button class="button button--ghost button--icon button--small" type="button" popovertarget="evidence-naming-help"
      aria-label="How evidence files are matched to participants">
      ${icon('help', 16)}
    </button>
    <div id="evidence-naming-help" class="note-popover" popover data-align="end" @toggle=${onPopoverToggle}>
      <p><strong>Name files to file them automatically.</strong></p>
      <p>Start the file name with the participant’s name or ID, then two underscores and a title:
        <code>Sample Participant 01__pay stub.pdf</code>.</p>
      <p>Start with <code>general__</code> for files that belong to the whole campaign.</p>
      <p><button class="button button--ghost button--small" type="button"
        @click=${(event) => { closePopoverFrom(event.currentTarget); ui.actions.openHelp('evidence'); }}>More in Help</button></p>
    </div>
  `;
}

function participantRows(ui, campaign, rows, query) {
  return repeat(rows, (row) => row.participant.id, (row) => {
    const { participant, assets } = row;
    const expanded = expandedParticipants.has(participant.id);
    const toggle = () => {
      if (expanded) expandedParticipants.delete(participant.id);
      else expandedParticipants.add(participant.id);
      ui.invalidate();
    };
    return html`
      <tr>
        <td>
          <a class="participants__name" href=${href({ name: 'search', campaignId: campaign.id, recordType: 'participant', recordId: participant.id })}>
            ${highlight(row.name, query)}
          </a>
          ${participant.email ? html`<span class="meta participants__email">${highlight(participant.email, query)}</span>` : nothing}
        </td>
        <td>${participant.date_or_timeframe_of_harm ? highlight(participant.date_or_timeframe_of_harm, query) : html`<span class="meta">—</span>`}</td>
        <td>
          ${assets.length ? html`
            <button class="button button--ghost button--small participants__files" type="button" aria-expanded=${expanded ? 'true' : 'false'}
              aria-controls=${`files-${participant.id}`} @click=${toggle}>
              ${icon('paperclip', 14)}${pluralize(assets.length, 'file')}${icon(expanded ? 'chevronDown' : 'chevronRight', 14)}
            </button>
          ` : html`<span class="meta">No files</span>`}
        </td>
        <td class="participants__added">${formatDate(participant.created_at)}</td>
      </tr>
      ${expanded ? html`
        <tr class="participants__file-row" id=${`files-${participant.id}`}>
          <td colspan="4">
            <ul class="file-list">
              ${assets.map((asset) => html`
                <li>
                  ${icon('file', 15)}
                  <span class="file-list__name">${asset.title || asset.filename}</span>
                  <span class="meta">${asset.filename} · ${formatBytesShort(asset.size)}</span>
                </li>
              `)}
            </ul>
          </td>
        </tr>
      ` : nothing}
    `;
  });
}

function participantsSection(ui, campaign, data) {
  const query = state.participantQuery.trim().toLowerCase();
  const assetsByParticipant = new Map();
  data.assets.forEach((asset) => {
    if (!asset.participant_id) return;
    if (!assetsByParticipant.has(asset.participant_id)) assetsByParticipant.set(asset.participant_id, []);
    assetsByParticipant.get(asset.participant_id).push(asset);
  });
  const rows = data.participants
    .map((participant) => ({ participant, name: participant.full_legal_name || 'Unnamed participant', assets: assetsByParticipant.get(participant.id) || [] }))
    .filter((row) => !query || [row.name, row.participant.email, row.participant.date_or_timeframe_of_harm]
      .some((value) => String(value || '').toLowerCase().includes(query)))
    .sort((SORTS[state.participantSort] || SORTS.name).compare);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(state.participantAssetsPage, totalPages);
  const start = (page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  const uploading = state.assetUploads.filter((upload) => upload.status !== 'done');

  const onDragEnter = (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    event.currentTarget.classList.add('is-drag-over');
  };
  const onDragLeave = (event) => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) event.currentTarget.classList.remove('is-drag-over');
  };
  const onDrop = (event) => {
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    dragDepth = 0;
    event.currentTarget.classList.remove('is-drag-over');
    ui.actions.uploadEvidence([...event.dataTransfer.files]);
  };

  return html`
    <section class="section section--flush participants" id="participants" aria-labelledby="participants-title"
      @dragenter=${onDragEnter} @dragover=${(event) => event.dataTransfer?.types?.includes('Files') && event.preventDefault()}
      @dragleave=${onDragLeave} @drop=${onDrop}>
      <div class="section__header">
        <div>
          <h2 class="section__title" id="participants-title">Participants</h2>
          <p class="section__description">
            ${data.participants.length ? `${pluralize(data.participants.length, 'participant')} · ${pluralize(data.assets.length, 'evidence file')}` : 'Import participants to start collecting their evidence.'}
          </p>
        </div>
        <div class="section__actions">
          ${namingRulePopover(ui)}
          <button class="button button--secondary button--small" type="button" @click=${(event) => event.currentTarget.nextElementSibling.click()}>
            ${icon('upload', 15)}Upload evidence
          </button>
          <input type="file" multiple hidden aria-label="Upload evidence files"
            @change=${(event) => { ui.actions.uploadEvidence([...event.currentTarget.files]); event.currentTarget.value = ''; }} />
        </div>
      </div>
      ${uploading.length ? html`
        <div class="participants__uploads" role="status">
          ${uploading.map((upload) => html`
            <div class="upload-line">
              <span>${upload.file.name}</span>
              <div class="progress"><div class="progress__bar" style=${`width: ${Math.min(upload.progress || 0, 100)}%`}></div></div>
            </div>
          `)}
        </div>
      ` : nothing}
      ${data.participants.length ? html`
        <div class="participants__toolbar toolbar">
          <label class="sr-only" for="participant-filter">Filter participants</label>
          <input id="participant-filter" class="control participants__filter" type="search" placeholder="Filter by name, email or timeframe"
            .value=${state.participantQuery}
            @input=${(event) => { state.participantQuery = event.currentTarget.value; state.participantAssetsPage = 1; ui.invalidate(); }} />
          <label class="toolbar__label" for="participant-sort">Sort</label>
          <select id="participant-sort" class="control participants__sort" .value=${state.participantSort}
            @change=${(event) => { state.participantSort = event.currentTarget.value; ui.invalidate(); }}>
            ${Object.entries(SORTS).map(([key, sort]) => html`<option value=${key} ?selected=${state.participantSort === key}>${sort.label}</option>`)}
          </select>
        </div>
        ${rows.length ? html`
          <div class="table-scroll">
            <table class="table participants__table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Harm timeframe</th>
                  <th scope="col">Evidence</th>
                  <th scope="col">Added</th>
                </tr>
              </thead>
              <tbody>${participantRows(ui, campaign, pageRows, query)}</tbody>
            </table>
          </div>
          ${totalPages > 1 ? html`
            <nav class="pagination participants__pagination" aria-label="Participant pages">
              <button type="button" ?disabled=${page === 1} @click=${() => { state.participantAssetsPage = page - 1; ui.invalidate(); }}>
                ${icon('chevronLeft', 15)}<span class="sr-only">Previous page</span>
              </button>
              <span class="pagination__summary">${start + 1}–${Math.min(start + PAGE_SIZE, rows.length)} of ${rows.length}</span>
              <button type="button" ?disabled=${page === totalPages} @click=${() => { state.participantAssetsPage = page + 1; ui.invalidate(); }}>
                ${icon('chevronRight', 15)}<span class="sr-only">Next page</span>
              </button>
            </nav>
          ` : nothing}
        ` : html`<p class="empty">No participants match “${state.participantQuery}”.</p>`}
      ` : html`
        <div class="empty-state empty-state--compact">
          <span class="empty-state__icon">${icon('users', 20)}</span>
          <p class="empty-state__text">No participants in this campaign yet.</p>
          <div class="empty-state__actions"><a class="button button--secondary" href="#/import">${icon('upload')}Import participants</a></div>
        </div>
      `}
    </section>
  `;
}

function unassignedSection(data) {
  const unassigned = data.assets.filter((asset) => !asset.participant_id);
  if (!unassigned.length) return nothing;
  return html`
    <section class="section" aria-labelledby="overview-unassigned-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="overview-unassigned-title">Campaign files</h2>
          <p class="section__description">Files that aren’t linked to a participant. Rename a file with a participant’s name and upload it again to link it.</p>
        </div>
      </div>
      <ul class="file-list">
        ${unassigned.map((asset) => html`
          <li>
            ${icon('file', 15)}
            <span class="file-list__name">${asset.title || asset.filename}</span>
            <span class="meta">${asset.filename} · ${formatBytesShort(asset.size)} · ${formatDate(asset.uploadedAt)}</span>
          </li>
        `)}
      </ul>
    </section>
  `;
}

export function overviewTemplate(ui, campaign) {
  const now = new Date();
  const data = {
    participants: state.participantFilings.filter((item) => item.campaign_id === campaign.id),
    joinResponses: state.joinFormResponses.filter((item) => item.campaign_id === campaign.id),
    submissions: filterByCampaign(state.submissions, campaign.id, { includeUnscoped: true }),
    filings: (state.filings || []).filter((item) => item.campaign_id === campaign.id && !item.archivedAt),
    assets: state.assets.filter((item) => item.campaign_id === campaign.id),
    scheduleItems: buildScheduleItems({ deadlines: state.deadlines, submissions: state.submissions, filings: state.filings, campaignId: campaign.id, now }),
  };
  const subtitle = [campaign.case_type, campaign.created_at && `Created ${formatDate(campaign.created_at)}`].filter(Boolean).join(' · ');
  const close = (event) => closePopoverFrom(event.currentTarget);

  return html`
    <div class="page">
      <header class="page-header">
        <div class="page-header__text">
          <h1 class="page-title">${campaign.title || 'Untitled campaign'}${workspaceTag(ui, campaign.id)}</h1>
          ${subtitle ? html`<p class="page-subtitle">${subtitle}</p>` : nothing}
        </div>
        <div class="page-actions">
          <button class="button button--secondary" type="button" @click=${() => ui.actions.openCampaignDialog(campaign)}>
            ${icon('pencil')}Edit details
          </button>
          <button class="button button--secondary button--icon" type="button" popovertarget="overview-menu" aria-haspopup="menu" aria-label="More campaign actions">
            ${icon('more', 18)}
          </button>
          <div id="overview-menu" class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
            <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.openExportDialog(campaign); }}>
              ${icon('download')}<span class="menu__item-text">Export bundle…</span>
            </button>
            <a class="menu__item" role="menuitem" href="#/import" @click=${close}>
              ${icon('upload')}<span class="menu__item-text">Import data…</span>
            </a>
            <div class="menu__separator" role="separator"></div>
            <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteCampaign(campaign.id); }}>
              ${icon('trash')}<span class="menu__item-text">Delete campaign…</span>
            </button>
          </div>
        </div>
      </header>
      ${kpis(ui, campaign, data, now)}
      ${checklist(ui, campaign, data)}
      ${framing(ui, campaign)}
      ${participantsSection(ui, campaign, data)}
      ${unassignedSection(data)}
    </div>
  `;
}
