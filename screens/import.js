/**
 * Import: one drop zone for CSV files and case bundles, one list showing
 * each file's progress, type and target campaign, and the import history.
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { DATA_TYPES, state } from '../lib/state.js';
import { icon } from '../lib/ui/icons.js';
import { formatDateTime, formatRelativeDay, pluralize } from '../lib/ui/format.js';

const ACCEPT = '.csv,text/csv,.json,application/json';
let dragDepth = 0;

function openPicker(event) {
  event.currentTarget.closest('.import-page')?.querySelector('#import-file-input')?.click();
}

function dropzone(ui, bundleStatus) {
  const onDragEnter = (event) => {
    event.preventDefault();
    dragDepth += 1;
    event.currentTarget.classList.add('is-drag-over');
  };
  const onDragLeave = (event) => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) event.currentTarget.classList.remove('is-drag-over');
  };
  const onDrop = (event) => {
    event.preventDefault();
    dragDepth = 0;
    event.currentTarget.classList.remove('is-drag-over');
    ui.actions.addImportFiles([...(event.dataTransfer?.files || [])]);
  };
  return html`
    <button class="dropzone" type="button" aria-describedby="import-drop-hint"
      @click=${openPicker} @dragenter=${onDragEnter} @dragover=${(event) => event.preventDefault()}
      @dragleave=${onDragLeave} @drop=${onDrop}>
      <span class="dropzone__icon">${icon('upload', 28)}</span>
      <span class="dropzone__title">Drop files here or choose files</span>
      <span id="import-drop-hint">CSV files (campaigns, participants, join responses, submissions) or a case bundle (.json)</span>
    </button>
    <input id="import-file-input" type="file" accept=${ACCEPT} multiple hidden
      @change=${(event) => { ui.actions.addImportFiles([...event.currentTarget.files]); event.currentTarget.value = ''; }} />
    ${bundleStatus ? html`
      <p class=${`callout callout--${bundleStatus.type}`} role=${bundleStatus.type === 'error' ? 'alert' : 'status'}>
        ${bundleStatus.message}
      </p>
    ` : nothing}
  `;
}

function fileStatus(entry) {
  if (entry.uploadStatus !== 'done') return { tone: 'muted', text: 'Reading file…' };
  if (!entry.type) return { tone: 'error', text: 'Choose what this file contains.' };
  if (entry.errors.length) return { tone: 'error', text: `Missing columns: ${entry.errors.join(', ')}` };
  if (!entry.rows.length) return { tone: 'error', text: 'The file has a header row but no data.' };
  if (entry.type !== 'campaigns' && !entry.selectedCampaignId) return { tone: 'error', text: 'Choose the campaign to import into.' };
  return { tone: 'success', text: `Ready: ${pluralize(entry.rows.length, 'row')} will be imported.` };
}

function fileCard(ui, entry, campaigns) {
  const status = fileStatus(entry);
  const needsCampaign = entry.type && entry.type !== 'campaigns';
  const ready = status.tone === 'success';
  const typeId = `import-type-${entry.id}`;
  const campaignId = `import-campaign-${entry.id}`;
  return html`
    <li class="import-file">
      <div class="import-file__header">
        <span class="import-file__icon">${icon('file', 18)}</span>
        <div class="import-file__name">
          <strong>${entry.file.name}</strong>
          <span class="meta">
            ${entry.uploadStatus === 'done'
              ? `${pluralize(entry.rows.length, 'row')} · ${pluralize(entry.headers.length, 'column')}${entry.detectedType ? ' · type detected from headers' : ''}`
              : 'Reading…'}
          </span>
        </div>
        <button class="icon-button" type="button" aria-label=${`Remove ${entry.file.name}`} @click=${() => ui.actions.removeImportFile(entry.id)}>
          ${icon('x', 16)}
        </button>
      </div>
      ${entry.uploadStatus !== 'done' ? html`
        <div class="progress" role="progressbar" aria-label=${`Reading ${entry.file.name}`} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${entry.progress || 0}>
          <div class="progress__bar" style=${`width: ${Math.min(entry.progress || 0, 100)}%`}></div>
        </div>
      ` : html`
        <div class="import-file__controls">
          <label class="field" for=${typeId}>
            Contains
            <select id=${typeId} .value=${entry.type || ''} @change=${(event) => ui.actions.setImportFileType(entry.id, event.currentTarget.value)}>
              <option value="" ?selected=${!entry.type}>Choose a data type…</option>
              ${Object.entries(DATA_TYPES).map(([key, meta]) => html`<option value=${key} ?selected=${entry.type === key}>${meta.label}</option>`)}
            </select>
          </label>
          ${needsCampaign ? html`
            <label class="field" for=${campaignId}>
              Import into
              <select id=${campaignId} .value=${entry.selectedCampaignId || ''}
                @change=${(event) => ui.actions.setImportFileCampaign(entry.id, event.currentTarget.value)}>
                <option value="" ?selected=${!entry.selectedCampaignId}>Choose a campaign…</option>
                ${campaigns.map((campaign) => html`<option value=${campaign.id} ?selected=${entry.selectedCampaignId === campaign.id}>${campaign.title || 'Untitled campaign'}</option>`)}
              </select>
            </label>
          ` : nothing}
        </div>
        <div class="import-file__footer">
          <p class=${`status-line status-line--${status.tone}`}>${status.text}</p>
          <button class="button button--small" type="button" ?disabled=${!ready || entry.importing}
            @click=${() => ui.actions.importFile(entry.id)}>
            ${entry.importing ? 'Importing…' : 'Import'}
          </button>
        </div>
      `}
    </li>
  `;
}

function historyTable(ui, imports, campaigns) {
  if (!imports.length) {
    return html`<p class="empty">Nothing imported yet. Imports you make appear here, and each can be undone.</p>`;
  }
  const campaignTitle = (id) => campaigns.find((campaign) => campaign.id === id)?.title || (id ? 'Deleted campaign' : 'No campaign');
  return html`
    <div class="table-scroll">
      <table class="table">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Contents</th>
            <th scope="col" class="table__num">Rows</th>
            <th scope="col">Campaign</th>
            <th scope="col">Imported</th>
            <th scope="col" class="table__actions"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          ${repeat(imports, (entry) => entry.importedAt, (entry) => html`
            <tr>
              <td><strong class="import-history__file">${entry.filename}</strong></td>
              <td>${entry.typeLabel}</td>
              <td class="table__num">${entry.count}</td>
              <td>${entry.type === 'campaigns' ? html`<span class="meta">—</span>` : campaignTitle(entry.campaignId)}</td>
              <td><time datetime=${entry.importedAt} title=${formatDateTime(entry.importedAt)}>${formatRelativeDay(entry.importedAt)}</time></td>
              <td class="table__actions">
                <button class="button button--ghost button--small" type="button" @click=${() => ui.actions.removeImport(entry.importedAt)}>
                  Undo import
                </button>
              </td>
            </tr>
          `)}
        </tbody>
      </table>
    </div>
  `;
}

export function importTemplate(ui, { bundleStatus } = {}) {
  const campaigns = [...state.campaigns].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  return html`
    <div class="page import-page">
      <header class="page-header">
        <div class="page-header__text">
          <h1 class="page-title">Import data</h1>
          <p class="page-subtitle">Add campaigns and participants from CSV files, or restore a case bundle exported from ClassAct.</p>
        </div>
        <div class="page-actions">
          <button class="button button--secondary" type="button" @click=${() => ui.actions.openHelp('csv-formats')}>
            ${icon('help')}CSV formats
          </button>
        </div>
      </header>

      <section class="section" aria-labelledby="import-files-title">
        <div class="section__header">
          <div>
            <h2 class="section__title" id="import-files-title">Files</h2>
            <p class="section__description">
              Need a starting point? Download the
              <a href="templates/campaigns.csv" download>campaigns.csv</a> or
              <a href="templates/participants.csv" download>participants.csv</a> template.
            </p>
          </div>
        </div>
        ${dropzone(ui, bundleStatus)}
        ${state.files.length ? html`
          <ul class="import-files" aria-label="Files to import">
            ${repeat(state.files, (entry) => entry.id, (entry) => fileCard(ui, entry, campaigns))}
          </ul>
        ` : nothing}
      </section>

      <section class="section section--flush" aria-labelledby="import-history-title">
        <div class="section__header">
          <div>
            <h2 class="section__title" id="import-history-title">Import history</h2>
            <p class="section__description">Undoing an import removes the records it added.</p>
          </div>
        </div>
        <div class="section__body">${historyTable(ui, state.imports, state.campaigns)}</div>
      </section>
    </div>
  `;
}
