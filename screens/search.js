/**
 * Search across the open campaign: participants, join responses, evidence,
 * submissions and deadlines. Selecting a participant, evidence file or join
 * response opens it in the detail pane (and gives it its own URL).
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { highlight } from '../lib/ui/highlight.js';
import { formatBytesShort, formatDate, pluralize } from '../lib/ui/format.js';
import { buildScheduleItems } from '../lib/schedule.js';
import { filterByCampaign } from '../lib/workflow.js';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { FIELD_TYPES } from '../lib/fields/infer.js';
import { editorFor, formatFieldValue, resolveFieldSchema, searchText, serializeInput } from '../lib/fields/schema.js';
import { rankFields } from '../lib/fields/relevance.js';
import { PARTY_ROLES, PARTY_ROLE_KEY, STATUS_LABELS, displayTitle, filingTypeFor, partyRoleLabel } from '../lib/filings.js';
import { courtLabel } from '../lib/courts.js';

const PAGE_SIZE = 20;
let searchTimer = null;
let editingRecordKey = null;

export const SEARCH_TYPES = [
  { key: 'all', label: 'All' },
  { key: 'participant', label: 'Participants' },
  { key: 'join', label: 'Join responses' },
  { key: 'asset', label: 'Evidence' },
  { key: 'submission', label: 'Documents' },
  { key: 'filing', label: 'Submissions' },
  { key: 'deadline', label: 'Deadlines' },
  { key: 'analysis', label: 'Saved analyses' },
];

// `submission` results are documents (the editor's records); `filing` results are submissions.
const TYPE_LABEL = { participant: 'Participant', join: 'Join response', asset: 'Evidence', submission: 'Document', filing: 'Submission', deadline: 'Deadline', analysis: 'Analysis' };
const TYPE_ICON = { participant: 'users', join: 'inbox', asset: 'paperclip', submission: 'file', filing: 'gavel', deadline: 'calendar', analysis: 'chart' };
const ANALYSIS_ORIGINS = { studio: 'Data Studio', explore: 'Explore', cohesion: 'Class Cohesion' };

/** Shown in the record header rather than among the fields. */
const HEADER_KEYS = new Set(['full_legal_name', 'email']);
/** How many short facts lead a profile. */
const KEY_FACTS = 6;

const hasValue = (value) => value !== null && value !== undefined && (Array.isArray(value) ? value.length > 0 : String(value).trim() !== '');

let fieldMemo = null;
/**
 * The campaign's participant fields — core and custom alike — ranked by
 * relevance to this campaign (lib/fields/relevance.js).
 */
function campaignFields(campaignId) {
  if (fieldMemo && fieldMemo.records === state.participantFilings && fieldMemo.campaigns === state.campaigns && fieldMemo.campaignId === campaignId) {
    return fieldMemo.value;
  }
  const campaign = state.campaigns.find((item) => item.id === campaignId) || null;
  const participants = state.participantFilings.filter((item) => item.campaign_id === campaignId);
  const schema = resolveFieldSchema(campaign, participants);
  const ranked = rankFields(schema, participants, campaign, { exclude: HEADER_KEYS });
  const value = { campaign, participants, schema, ranked };
  fieldMemo = { records: state.participantFilings, campaigns: state.campaigns, campaignId, value };
  return value;
}

function matches(fields, query) {
  return fields.filter((field) => field.value && String(field.search ?? field.value).toLowerCase().includes(query));
}

function score(entry, query) {
  if (!query) return 0;
  const title = String(entry.title).toLowerCase();
  return (title === query ? 100 : title.startsWith(query) ? 50 : title.includes(query) ? 20 : 0) + entry.details.length;
}

/** Builds every result for the campaign, before type filtering and paging. */
function collectResults(campaignId, query, timeframe) {
  const results = [];
  const add = (entry, fields) => {
    // Without a query, show context the title and subtitle don't already give.
    const hits = query
      ? matches(fields, query)
      : fields.filter((field) => field.value && field.value !== entry.title && field.value !== entry.subtitle).slice(0, 2);
    if (query && !hits.length) return;
    results.push({ ...entry, details: hits.slice(0, 3) });
  };

  // Every participant field is searchable, core and custom alike, by its stored
  // value and its readable form; without a query the most relevant facts show.
  const { ranked } = campaignFields(campaignId);
  const searchable = ranked.filter((entry) => !entry.hidden);
  state.participantFilings
    .filter((item) => item.campaign_id === campaignId)
    .filter((item) => !timeframe || String(item.date_or_timeframe_of_harm || '').toLowerCase().includes(timeframe))
    .forEach((participant) => add(
      { type: 'participant', id: participant.id, title: participant.full_legal_name || 'Unnamed participant', subtitle: participant.email || '', date: participant.created_at },
      [
        { label: 'Name', value: participant.full_legal_name },
        { label: 'Email', value: participant.email },
        ...searchable
          .filter(({ def }) => hasValue(participant[def.key]))
          .map(({ def }) => ({ label: def.label, value: formatFieldValue(def, participant[def.key]), search: searchText(def, participant[def.key]) })),
      ],
    ));

  if (timeframe) return results;

  state.joinFormResponses
    .filter((item) => item.campaign_id === campaignId)
    .forEach((response) => add(
      { type: 'join', id: response.id, title: summarizeResponse(response.responses), subtitle: `Received ${formatDate(response.created_at)}`, date: response.created_at },
      [{ label: 'Response', value: response.responses }],
    ));

  const participantNames = new Map(state.participantFilings.map((item) => [item.id, item.full_legal_name]));
  state.assets
    .filter((item) => item.campaign_id === campaignId)
    .forEach((asset) => add(
      {
        type: 'asset',
        id: asset.id,
        title: asset.title || asset.filename,
        subtitle: `${participantNames.get(asset.participant_id) || 'Campaign file'} · ${formatBytesShort(asset.size)}`,
        date: asset.uploadedAt,
      },
      [
        { label: 'File', value: asset.filename },
        { label: 'Participant', value: participantNames.get(asset.participant_id) },
      ],
    ));

  filterByCampaign(state.submissions, campaignId, { includeUnscoped: true }).forEach((submission) => add(
    { type: 'submission', id: submission.id, title: submission.title || 'Untitled document', subtitle: `${submission.completedAt ? 'ready' : submission.status === 'review' ? 'in review' : 'draft'}${submission.date ? ` · due ${formatDate(submission.date)}` : ''}`, date: submission.createdAt },
    [
      { label: 'Title', value: submission.title },
      { label: 'Description', value: submission.description },
      { label: 'Type', value: submission.submissionType },
    ],
  ));

  (state.filings || []).filter((filing) => filing.campaign_id === campaignId).forEach((filing) => add(
    {
      type: 'filing',
      id: filing.id,
      title: displayTitle(filing),
      subtitle: [STATUS_LABELS[filing.status], filing.archivedAt && 'archived', filing.caseNumber, courtLabel(filing.court)].filter(Boolean).join(' · '),
      date: filing.createdAt,
    },
    [
      { label: 'Filing', value: filingTypeFor(filing.filingType).label },
      { label: 'Case number', value: filing.caseNumber || filing.confirmation?.caseNumber },
      { label: 'Court', value: courtLabel(filing.court, { short: false }) },
      { label: 'Parties', value: [...filing.plaintiffs, ...filing.defendants].map((party) => party.name).join('; ') },
      { label: 'Docket entry', value: filing.confirmation?.docketEntry },
      { label: 'Notes', value: filing.notes },
    ],
  ));

  buildScheduleItems({ deadlines: state.deadlines, submissions: [], campaignId })
    .forEach((item) => add(
      { type: 'deadline', id: item.id, title: item.title, subtitle: `Due ${formatDate(item.due)}${item.completed ? ' · done' : item.overdue ? ' · overdue' : ''}`, date: item.source.createdAt },
      [
        { label: 'Name', value: item.title },
        { label: 'Notes', value: item.description },
      ],
    ));

  // Saved analyses and statistics from Data Studio, Explore and Class Cohesion.
  const saved = state.savedAnalyses?.campaignId === campaignId ? state.savedAnalyses.records : [];
  saved.forEach((entry) => add(
    {
      type: 'analysis',
      id: entry.id,
      title: entry.title || 'Untitled analysis',
      subtitle: `${ANALYSIS_ORIGINS[entry.origin?.environment] || 'Data'} · ${entry.mode === 'frozen' ? 'Frozen' : 'Live'}${entry.updatedAt ? ` · updated ${formatDate(entry.updatedAt)}` : ''}`,
      date: entry.updatedAt || entry.createdAt,
    },
    [
      { label: 'Title', value: entry.title },
      { label: 'Tags', value: (entry.tags || []).join(', ') },
      { label: 'Notes', value: entry.notes },
      { label: 'Finding', value: entry.finding?.summary || entry.finding?.title },
      { label: 'Chart', value: entry.result?.result?.visualization?.title },
    ],
  ));

  return results;
}

function summarizeResponse(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Join response';
  return text.length > 80 ? `${text.slice(0, 80).replace(/\s+\S*$/, '')}…` : text;
}

function sortResults(results, sort, query) {
  const sorted = [...results];
  if (sort === 'name') sorted.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === 'newest') sorted.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  else if (query) sorted.sort((a, b) => score(b, query) - score(a, query));
  return sorted;
}

/* Detail pane -------------------------------------------------------------- */

/** A value short enough to read at a glance among the key facts. */
const isFact = (def, text) => def.type !== 'longText' && !def.personal && text.length <= 48 && !/\n/.test(text);

function fieldValue(def, raw) {
  const text = formatFieldValue(def, raw);
  if (def.type === 'identifier' && def.role === 'email') return html`<a href=${`mailto:${text}`}>${text}</a>`;
  if (def.format === 'url' && /^https?:\/\//i.test(text)) return html`<a href=${text} target="_blank" rel="noopener noreferrer">${text}</a>`;
  return text;
}

function fieldControl(def, raw) {
  const editor = editorFor(def, raw);
  const id = `participant-${def.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  const hintId = editor.hint ? `${id}-hint` : undefined;
  const listId = editor.options?.length ? `${id}-options` : undefined;
  const common = { id, name: def.key };
  let control;
  switch (editor.control) {
    case 'textarea':
      control = html`<textarea id=${common.id} name=${common.name} rows="2" aria-describedby=${hintId ?? nothing} .value=${editor.value}></textarea>`;
      break;
    case 'boolean':
      control = html`<select id=${common.id} name=${common.name}>
        <option value="" ?selected=${editor.value === ''}>Not recorded</option>
        <option value="yes" ?selected=${editor.value === 'yes'}>Yes</option>
        <option value="no" ?selected=${editor.value === 'no'}>No</option>
      </select>`;
      break;
    case 'number':
      control = html`<input id=${common.id} name=${common.name} type="number" step="any" inputmode="decimal" aria-describedby=${hintId ?? nothing} .value=${editor.value} />`;
      break;
    case 'year':
      control = html`<input id=${common.id} name=${common.name} type="number" min="1900" max="2200" step="1" .value=${editor.value} />`;
      break;
    case 'date':
    case 'month':
      control = html`<input id=${common.id} name=${common.name} type=${editor.control} .value=${editor.value} />`;
      break;
    case 'datetime':
      control = html`<input id=${common.id} name=${common.name} type="datetime-local" .value=${editor.value} />`;
      break;
    default:
      control = html`<input id=${common.id} name=${common.name} type=${editor.control === 'email' ? 'email' : 'text'}
        list=${listId ?? nothing} aria-describedby=${hintId ?? nothing} .value=${editor.value} />`;
  }
  return html`
    <label class="field" for=${id}>
      ${def.label}
      ${control}
      ${listId ? html`<datalist id=${listId}>${editor.options.map((option) => html`<option value=${option}></option>`)}</datalist>` : nothing}
      ${editor.hint ? html`<span class="field__hint" id=${hintId}>${editor.hint}</span>` : nothing}
    </label>
  `;
}

function participantDetail(ui, campaignId, participant) {
  const key = `participant:${participant.id}`;
  const editing = editingRecordKey === key;
  const files = state.assets.filter((asset) => asset.participant_id === participant.id);
  const { campaign, schema, ranked } = campaignFields(campaignId);
  const header = ['full_legal_name', 'email'].map((name) => schema.byKey.get(name));

  if (editing) {
    // Every field of the campaign, in the same relevance order as the profile;
    // custom fields are edited exactly like core ones.
    const editable = [...header, ...ranked.map((entry) => entry.def)];
    const save = async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const updates = {};
      for (const def of editable) {
        const next = serializeInput(def, participant[def.key], data.get(def.key));
        if (next === undefined) continue;
        if (next === '' && !(def.key in participant)) continue;
        updates[def.key] = next;
      }
      if (await ui.actions.updateParticipant(participant.id, updates)) {
        editingRecordKey = null;
        ui.invalidate();
      }
    };
    return html`
      <form class="record__form form" @submit=${save}>
        <div class="record__header">
          <h2 class="record__title">Edit participant</h2>
        </div>
        ${editable.map((def) => fieldControl(def, participant[def.key]))}
        <div class="form-actions">
          <button class="button button--secondary" type="button" @click=${() => { editingRecordKey = null; ui.invalidate(); }}>Cancel</button>
          <button class="button" type="submit">Save changes</button>
        </div>
      </form>
    `;
  }

  // Fields with a value, most relevant first. The leading short facts are
  // shown prominently whether they are core or campaign-specific.
  const shown = ranked
    .filter((entry) => !entry.hidden && hasValue(participant[entry.def.key]))
    .map((entry) => ({ ...entry, text: formatFieldValue(entry.def, participant[entry.def.key]) }));
  const facts = shown.filter((entry) => isFact(entry.def, entry.text)).slice(0, KEY_FACTS);
  const rest = shown.filter((entry) => !facts.includes(entry));

  return html`
    <div class="record__header">
      <div>
        <p class="eyebrow">Participant</p>
        <h2 class="record__title">${participant.full_legal_name || 'Unnamed participant'}</h2>
        ${participant.email ? html`<a class="meta" href=${`mailto:${participant.email}`}>${participant.email}</a>` : nothing}
      </div>
      <div class="record__actions">
        ${participant[PARTY_ROLE_KEY] ? html`<span class="badge badge--accent">${partyRoleLabel(participant[PARTY_ROLE_KEY])}</span>` : nothing}
        <button class="button button--secondary button--small" type="button" @click=${() => { editingRecordKey = key; ui.invalidate(); }}>
          ${icon('pencil', 14)}Edit
        </button>
        <button class="button button--danger-secondary button--small" type="button" @click=${() => ui.actions.deleteParticipant(participant.id)}>
          Delete
        </button>
      </div>
    </div>
    ${facts.length ? html`
      <dl class="kv record__facts" aria-label="Key facts">
        ${facts.map(({ def, text }) => html`<div><dt>${def.label}</dt><dd>${fieldValue(def, participant[def.key]) || text}</dd></div>`)}
      </dl>
    ` : nothing}
    <dl class="kv kv--stacked record__fields">
      ${rest.map(({ def }) => html`<div><dt>${def.label}</dt><dd>${fieldValue(def, participant[def.key])}</dd></div>`)}
      ${participant.created_at ? html`<div><dt>Added</dt><dd>${formatDate(participant.created_at)}</dd></div>` : nothing}
    </dl>
    <div class="record__section record__section--inline">
      <label class="field field--inline" for="participant-party-role">
        <span>Role in the case</span>
        <select id="participant-party-role" class="control control--small" @change=${(event) => ui.actions.setParticipantRole(participant.id, event.currentTarget.value)}>
          <option value="" ?selected=${!participant[PARTY_ROLE_KEY]}>None</option>
          ${PARTY_ROLES.map((role) => html`<option value=${role.id} ?selected=${participant[PARTY_ROLE_KEY] === role.id}>${role.label}</option>`)}
        </select>
      </label>
      <span class="meta">Proposed plaintiffs are suggested when a submission opens a new case.</span>
    </div>
    <div class="record__section record__section--inline">
      <button class="button button--ghost button--small" type="button" @click=${() => openFieldSettings(ui, campaign, schema, ranked)}>
        ${icon('list', 14)}Arrange fields
      </button>
      <span class="meta">Choose which fields lead every profile in this campaign.</span>
    </div>
    <div class="record__section">
      <h3 class="record__subtitle">Evidence</h3>
      ${files.length ? html`
        <ul class="file-list">
          ${files.map((asset) => html`
            <li>${icon('file', 15)}<span class="file-list__name">${asset.title || asset.filename}</span>
              <span class="meta">${asset.filename} · ${formatBytesShort(asset.size)}</span></li>
          `)}
        </ul>
      ` : html`<p class="meta">No files yet. Upload files named “${participant.full_legal_name || 'Name'}__title.pdf” on the campaign overview.</p>`}
    </div>
  `;
}

const VISIBILITY = [['featured', 'Prominent'], ['auto', 'By relevance'], ['hidden', 'Only when editing']];
const TYPE_CHOICES = Object.entries(FIELD_TYPES).map(([type, meta]) => [type, meta.label]);

/**
 * Campaign-level field settings: which fields lead every profile, which are
 * left out of profiles, and — for fields found in imported data — the type
 * and label to use. Core and custom fields are listed together.
 */
function openFieldSettings(ui, campaign, schema, ranked) {
  if (!campaign) return;
  const featured = schema.featured || [];
  const hidden = new Set(campaign.participantFieldSchema?.hidden || []);
  const rows = ranked.map(({ def }) => ({ def, visibility: featured.includes(def.key) ? 'featured' : hidden.has(def.key) ? 'hidden' : 'auto' }));
  let saving = false;
  const dialog = openDialog({
    size: 'lg',
    content: (controller) => html`
      <form class="dialog__form" @submit=${async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const types = {};
        const labels = {};
        for (const { def } of rows) {
          if (def.core) continue;
          const type = data.get(`type:${def.key}`);
          if (type && type !== def.type) types[def.key] = type;
          const label = String(data.get(`label:${def.key}`) || '').trim();
          if (label && label !== def.label) labels[def.key] = label;
        }
        const visibility = rows.map(({ def }) => [def.key, data.get(`show:${def.key}`)]);
        saving = true;
        controller.update();
        const ok = await ui.actions.saveFieldPreferences(campaign.id, {
          featured: visibility.filter(([, v]) => v === 'featured').map(([k]) => k),
          hidden: visibility.filter(([, v]) => v === 'hidden').map(([k]) => k),
          types, labels,
        });
        saving = false;
        if (ok) controller.close('saved');
        else controller.update();
      }}>
        ${dialogHeader(controller, {
          title: 'Arrange participant fields',
          description: 'Applies to every participant in this campaign. Fields are ordered by relevance to the campaign unless you make them prominent. Types of fields found in imported data were recognised automatically; changing one keeps the stored values as they are.',
        })}
        <div class="dialog__body">
          <div class="table-scroll">
            <table class="table field-settings">
              <thead><tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">In profiles</th></tr></thead>
              <tbody>
                ${rows.map(({ def, visibility }) => html`<tr>
                  <td>${def.core ? def.label : html`<input class="control" name=${`label:${def.key}`} aria-label=${`Label for ${def.key}`} .value=${def.label} />
                    <span class="meta field-settings__key">${def.key}</span>`}</td>
                  <td>${def.core ? FIELD_TYPES[def.type]?.label : html`<select class="control" name=${`type:${def.key}`} aria-label=${`Type of ${def.label}`}>
                    ${TYPE_CHOICES.map(([type, label]) => html`<option value=${type} ?selected=${type === def.type}>${label}</option>`)}
                  </select>`}</td>
                  <td><select class="control" name=${`show:${def.key}`} aria-label=${`Show ${def.label} in profiles`}>
                    ${VISIBILITY.map(([value, label]) => html`<option value=${value} ?selected=${value === visibility}>${label}</option>`)}
                  </select></td>
                </tr>`)}
              </tbody>
            </table>
          </div>
        </div>
        <footer class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => controller.close('cancel')}>Cancel</button>
          <button class="button" type="submit" ?disabled=${saving}>${saving ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    `,
  });
  return dialog;
}

function assetDetail(campaignId, asset) {
  const participant = state.participantFilings.find((item) => item.id === asset.participant_id);
  return html`
    <div class="record__header">
      <div>
        <p class="eyebrow">Evidence</p>
        <h2 class="record__title">${asset.title || asset.filename}</h2>
      </div>
    </div>
    <dl class="kv kv--stacked record__fields">
      <div><dt>File name</dt><dd>${asset.filename}</dd></div>
      <div><dt>Size</dt><dd>${formatBytesShort(asset.size)}</dd></div>
      <div><dt>Type</dt><dd>${asset.type || 'Unknown'}</dd></div>
      ${asset.uploadedAt ? html`<div><dt>Uploaded</dt><dd>${formatDate(asset.uploadedAt)}</dd></div>` : nothing}
      <div>
        <dt>Belongs to</dt>
        <dd>${participant
          ? html`<a href=${href({ name: 'search', campaignId, recordType: 'participant', recordId: participant.id })}>${participant.full_legal_name || 'Unnamed participant'}</a>`
          : 'The whole campaign'}</dd>
      </div>
    </dl>
  `;
}

function joinDetail(response) {
  return html`
    <div class="record__header">
      <div>
        <p class="eyebrow">Join response</p>
        <h2 class="record__title">Received ${formatDate(response.created_at)}</h2>
      </div>
    </div>
    <dl class="kv kv--stacked record__fields">
      <div><dt>Response</dt><dd>${response.responses || '—'}</dd></div>
      ${response.updated_at ? html`<div><dt>Last updated</dt><dd>${formatDate(response.updated_at)}</dd></div>` : nothing}
    </dl>
  `;
}

function detailPane(ui, campaignId, route) {
  const { recordType, recordId } = route;
  let content = null;
  if (recordType === 'participant') {
    const participant = state.participantFilings.find((item) => item.id === recordId && item.campaign_id === campaignId);
    if (participant) content = participantDetail(ui, campaignId, participant);
  } else if (recordType === 'asset') {
    const asset = state.assets.find((item) => item.id === recordId && item.campaign_id === campaignId);
    if (asset) content = assetDetail(campaignId, asset);
  } else if (recordType === 'join') {
    const response = state.joinFormResponses.find((item) => item.id === recordId && item.campaign_id === campaignId);
    if (response) content = joinDetail(response);
  }
  if (recordType && !content) {
    content = html`<p class="empty">This record no longer exists.</p>`;
  }
  return html`
    <aside class="search__detail" aria-label="Record detail">
      ${recordType ? html`
        <a class="button button--ghost button--small search__back" href=${href({ name: 'search', campaignId })}>
          ${icon('arrowLeft', 15)}Results
        </a>
        <div class="section record">${content}</div>
      ` : html`
        <div class="section search__placeholder">
          <span class="empty-state__icon">${icon('search', 20)}</span>
          <p>Select a participant, evidence file or join response to see the full record here.</p>
        </div>
      `}
    </aside>
  `;
}

/* Page -------------------------------------------------------------------- */

function onResultActivate(ui, campaignId, event) {
  const item = event.target.closest('[data-result-type]');
  if (!item) return;
  const { resultType, resultId } = item.dataset;
  if (resultType === 'submission') {
    ui.navigate({ name: 'document', campaignId, documentId: resultId });
  } else if (resultType === 'filing') {
    ui.navigate({ name: 'submission', campaignId, submissionId: resultId });
  } else if (resultType === 'analysis') {
    ui.navigate({ name: 'data', campaignId, dataView: 'studio', analysisId: resultId });
  } else if (resultType === 'deadline') {
    const deadline = state.deadlines.find((entry) => entry.id === resultId);
    if (deadline) ui.actions.openDeadlineDialog({ deadline });
  } else {
    editingRecordKey = null;
    ui.navigate({ name: 'search', campaignId, recordType: resultType, recordId: resultId });
  }
}

export function searchTemplate(ui, campaignId) {
  const route = ui.route();
  const query = state.searchQuery.trim().toLowerCase();
  const timeframe = state.searchTimeframe.trim().toLowerCase();
  const all = collectResults(campaignId, query, timeframe);
  const counts = Object.fromEntries(SEARCH_TYPES.map((type) => [type.key, type.key === 'all' ? all.length : all.filter((entry) => entry.type === type.key).length]));
  const filtered = state.searchType === 'all' ? all : all.filter((entry) => entry.type === state.searchType);
  const sorted = sortResults(filtered, state.searchSort, query);
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const page = Math.min(state.searchPage, totalPages);
  const start = (page - 1) * PAGE_SIZE;
  const pageResults = sorted.slice(start, start + PAGE_SIZE);
  const selectedKey = route.recordType ? `${route.recordType}:${route.recordId}` : null;

  const onQueryInput = (event) => {
    state.searchQuery = event.currentTarget.value;
    state.searchPage = 1;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => ui.invalidate(), 150);
  };

  return html`
    <div class=${`page search${route.recordType ? ' has-selection' : ''}`}>
      <header class="page-header">
        <div class="page-header__text">
          <h1 class="page-title">Search</h1>
          <p class="page-subtitle">Participants, join responses, evidence, documents, submissions, deadlines and saved analyses in this campaign.</p>
        </div>
      </header>

      <div class="search__layout">
        <div class="search__main">
          <div class="search__controls" role="search">
            <div class="search__field">
              <span class="search__field-icon">${icon('search', 18)}</span>
              <label class="sr-only" for="search-input">Search this campaign</label>
              <input id="search-input" class="control" type="search" placeholder="Search names, emails, notes, file names…"
                autocomplete="off" .value=${state.searchQuery} @input=${onQueryInput} />
            </div>
            <div class="chip-group" role="group" aria-label="Filter by type">
              ${SEARCH_TYPES.map((type) => html`
                <button class="chip" type="button" aria-pressed=${state.searchType === type.key ? 'true' : 'false'}
                  @click=${() => { state.searchType = type.key; state.searchPage = 1; ui.invalidate(); }}>
                  ${type.label}<span class="chip__count">${counts[type.key]}</span>
                </button>
              `)}
            </div>
            <details class="disclosure search__more" ?open=${Boolean(state.searchTimeframe)}>
              <summary>More filters</summary>
              <label class="field search__timeframe" for="filter-timeframe">
                Participant harm timeframe contains
                <input id="filter-timeframe" type="search" placeholder="For example: 2023" .value=${state.searchTimeframe}
                  @input=${(event) => { state.searchTimeframe = event.currentTarget.value; state.searchPage = 1; ui.invalidate(); }} />
                <span class="field__hint">Limits results to participants.</span>
              </label>
            </details>
          </div>

          <div class="search__results-header">
            <p class="search__count" aria-live="polite">${pluralize(sorted.length, 'result')}${query ? html` for “${state.searchQuery.trim()}”` : nothing}</p>
            <label class="toolbar__label" for="search-sort">Sort by</label>
            <select id="search-sort" class="control search__sort" .value=${state.searchSort}
              @change=${(event) => { state.searchSort = event.currentTarget.value; ui.invalidate(); }}>
              <option value="relevance" ?selected=${state.searchSort === 'relevance'}>Relevance</option>
              <option value="name" ?selected=${state.searchSort === 'name'}>Name (A–Z)</option>
              <option value="newest" ?selected=${state.searchSort === 'newest'}>Newest</option>
            </select>
          </div>

          ${pageResults.length ? html`
            <ul class="results" @click=${(event) => onResultActivate(ui, campaignId, event)}>
              ${repeat(pageResults, (entry) => `${entry.type}:${entry.id}`, (entry) => html`
                <li>
                  <button class=${`result${selectedKey === `${entry.type}:${entry.id}` ? ' is-selected' : ''}`} type="button"
                    data-result-type=${entry.type} data-result-id=${entry.id}
                    aria-current=${selectedKey === `${entry.type}:${entry.id}` ? 'true' : 'false'}>
                    <span class="result__icon">${icon(TYPE_ICON[entry.type], 16)}</span>
                    <span class="result__body">
                      <span class="result__title">${highlight(entry.title, query)}</span>
                      <span class="result__subtitle">${highlight(entry.subtitle, query)}</span>
                      ${entry.details.length ? html`
                        <span class="result__details">
                          ${entry.details.map((detail) => html`<span><span class="result__label">${detail.label}:</span> ${highlight(detail.value, query)}</span>`)}
                        </span>
                      ` : nothing}
                    </span>
                    <span class="badge">${TYPE_LABEL[entry.type]}</span>
                  </button>
                </li>
              `)}
            </ul>
            ${totalPages > 1 ? html`
              <nav class="pagination" aria-label="Result pages">
                <button type="button" ?disabled=${page === 1} @click=${() => { state.searchPage = page - 1; ui.invalidate(); }}>
                  ${icon('chevronLeft', 15)}<span class="sr-only">Previous page</span>
                </button>
                <span class="pagination__summary">${start + 1}–${Math.min(start + PAGE_SIZE, sorted.length)} of ${sorted.length}</span>
                <button type="button" ?disabled=${page === totalPages} @click=${() => { state.searchPage = page + 1; ui.invalidate(); }}>
                  ${icon('chevronRight', 15)}<span class="sr-only">Next page</span>
                </button>
              </nav>
            ` : nothing}
          ` : html`
            <div class="section empty-state empty-state--compact">
              <span class="empty-state__icon">${icon('search', 20)}</span>
              <p class="empty-state__text">${all.length || query || timeframe
                ? 'Nothing matches. Try fewer words or a different type.'
                : 'This campaign has no records yet. Import participants to get started.'}</p>
              ${!all.length && !query && !timeframe ? html`<div class="empty-state__actions"><a class="button button--secondary" href="#/import">Import data</a></div>` : nothing}
            </div>
          `}
        </div>
        ${detailPane(ui, campaignId, route)}
      </div>
    </div>
  `;
}

/** Forget an in-progress edit when the selected record changes. */
export function resetSearchEditing() {
  editingRecordKey = null;
}
