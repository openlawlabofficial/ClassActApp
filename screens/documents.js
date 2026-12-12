/**
 * Documents: every document in the campaign, drafted and reviewed in the
 * document editor (Document and Structure views, Review), and the shared
 * templates new documents start from.
 *
 * This screen lists and opens documents; the editor itself is unchanged
 * (app.js and the #submission-draft, #submission-review and
 * #submission-packet views). Document records are still stored under the
 * `submissions` key the editor has always used.
 *
 * Documents are grouped In progress, Ready, History (filed with the court
 * in a submission) and Archive; the archive settings say when History moves
 * to the archive and whether archived documents are deleted
 * (lib/document-archive.js).
 *
 * The page header and the New document form are static markup in
 * index.html (#submission-add-toggle, #submission-form); this module
 * renders the list into #documents-list.
 */
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { href } from '../lib/ui/router.js';
import { icon } from '../lib/ui/icons.js';
import { formatDate, formatRelativeDay, pluralize } from '../lib/ui/format.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { parseDueDate } from '../lib/schedule.js';
import { filterByCampaign } from '../lib/workflow.js';
import { hasMeaningfulDraftContent } from '../lib/draft-content.js';
import { displayTitle, STATUS_LABELS } from '../lib/filings.js';
import {
  ARCHIVE_AFTER_OPTIONS, DELETE_AFTER_OPTIONS, applyArchivePolicy, archiveAfterLabel, archiveDueAt, deleteAfterLabel, deletionDueAt, documentStage, documentUse,
  normalizeArchiveSettings,
} from '../lib/document-archive.js';
import { templatesSection } from './settings.js';

export function documentStatus(document, filings = state.filings) {
  const stage = documentStage(document, filings);
  if (stage === 'archive') return { key: 'archived', label: 'Archived', tone: 'neutral' };
  if (stage === 'history') return { key: 'filed', label: 'Filed', tone: 'success' };
  // Marked as ready in Review: final, and ready to file in a submission.
  if (document.completedAt) return { key: 'ready', label: 'Ready', tone: 'success' };
  if (document.status === 'review') return { key: 'review', label: 'In review', tone: 'info' };
  if (document.previousDraftId) return { key: 'redraft', label: 'Redrafting', tone: 'neutral' };
  return { key: 'draft', label: 'Draft', tone: 'neutral' };
}

/** Submissions that include a document, newest first. */
export function submissionsUsingDocument(documentId, campaignId) {
  return (state.filings || [])
    .filter((filing) => filing.campaign_id === campaignId && filing.items.some((item) => item.source === 'document' && item.documentId === documentId))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function primaryAction(ui, document, stage) {
  if (stage === 'archive') {
    return html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.restoreDocument(document.id)}>Restore</button>`;
  }
  if (stage === 'history') {
    return html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.openDocument(document.id)}>Open</button>`;
  }
  if (document.completedAt) {
    return html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.reopenDocument(document.id)}>Reopen</button>`;
  }
  const label = document.status === 'review' ? 'Continue review' : hasMeaningfulDraftContent(document) ? 'Continue draft' : 'Begin draft';
  return html`<button class="button button--secondary button--small" type="button" @click=${() => ui.actions.openDocument(document.id)}>${label}</button>`;
}

function rowMenu(ui, document, stage) {
  const menuId = `document-menu-${document.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  return html`
    <button class="icon-button" type="button" popovertarget=${menuId} aria-haspopup="menu" aria-label=${`More actions for ${document.title || 'this document'}`}>
      ${icon('more', 18)}
    </button>
    <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
      <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.startSubmission({ mainDocumentId: document.id }); }}>
        ${icon('send')}<span class="menu__item-text">Start a submission with it…</span>
      </button>
      <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.openDocument(document.id); }}>
        ${icon('pencil')}<span class="menu__item-text">Open</span>
      </button>
      ${document.completedAt && stage !== 'archive' ? html`
        <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.reopenDocument(document.id); }}>
          ${icon('redo')}<span class="menu__item-text">Reopen for drafting</span>
        </button>
      ` : nothing}
      ${stage === 'archive' ? html`
        <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.restoreDocument(document.id); }}>
          ${icon('redo')}<span class="menu__item-text">Restore from archive</span>
        </button>
      ` : html`
        <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.archiveDocument(document.id); }}>
          ${icon('archive')}<span class="menu__item-text">Move to archive</span>
        </button>
      `}
      <div class="menu__separator" role="separator"></div>
      <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteDocument(document.id); }}>
        ${icon('trash')}<span class="menu__item-text">Delete…</span>
      </button>
    </div>
  `;
}

const shortDate = (value) => formatDate(value, { day: 'numeric', month: 'short', year: 'numeric' });

/** The second line of a row: due date while being worked on, filing and archive dates after. */
function rowMeta(document, stage, settings, now) {
  const due = parseDueDate(document.date, document.time);
  if (stage === 'history' || stage === 'archive') {
    const { usedAt } = documentUse(document, state.filings);
    const parts = [document.submissionType, usedAt ? `Filed ${shortDate(usedAt)}` : ''];
    if (stage === 'history') {
      const archiveAt = archiveDueAt(document, state.filings, settings);
      parts.push(archiveAt ? `Moves to the archive ${new Date(archiveAt) <= now ? 'today' : shortDate(archiveAt)}` : 'Stays in History');
    } else {
      parts.push(`Archived ${shortDate(document.archivedAt)}${document.archivedBy === 'settings' ? ' by the archive settings' : ''}`);
      const deleteAt = deletionDueAt(document, settings);
      parts.push(deleteAt ? `Deleted ${new Date(deleteAt) <= now ? 'soon' : shortDate(deleteAt)}` : 'Kept until you delete it');
    }
    return parts.filter(Boolean).join(' · ');
  }
  return [
    document.submissionType,
    due ? `Due ${shortDate(due)}${document.completedAt ? '' : ` · ${formatRelativeDay(due, now)}`}` : 'No due date',
    document.hard && due ? 'Hard deadline' : '',
  ].filter(Boolean).join(' · ');
}

function documentRow(ui, document, campaignId, now, settings) {
  const stage = documentStage(document, state.filings);
  const status = documentStatus(document);
  const due = parseDueDate(document.date, document.time);
  const overdue = stage === 'in-progress' && due && due < now;
  const usedIn = submissionsUsingDocument(document.id, campaignId);
  return html`
    <li class=${`doc-row${overdue ? ' is-overdue' : ''}${stage === 'ready' || stage === 'history' ? ' is-completed' : ''}${stage === 'archive' ? ' is-archived' : ''}`}>
      <span class="doc-row__icon" aria-hidden="true">${icon(stage === 'archive' ? 'archive' : 'file', 18)}</span>
      <div class="doc-row__main">
        <div class="doc-row__heading">
          <a class="doc-row__title" href=${href({ name: 'document', campaignId, documentId: document.id })}>${document.title || 'Untitled document'}</a>
          <span class=${`badge badge--${status.tone}`}>${status.label}</span>
          ${overdue ? html`<span class="badge badge--danger">Overdue</span>` : nothing}
        </div>
        <p class="doc-row__meta">${rowMeta(document, stage, settings, now)}</p>
        ${document.description ? html`<p class="doc-row__description">${document.description}</p>` : nothing}
        ${usedIn.length ? html`
          <p class="doc-row__used">
            ${icon('send', 13)}<span>In ${usedIn.length === 1 ? 'submission' : 'submissions'}:</span>
            ${usedIn.map((filing, index) => html`${index ? ', ' : ''}<a href=${href({ name: 'submission', campaignId, submissionId: filing.id })}>${displayTitle(filing)}</a>
              <span class="meta">(${STATUS_LABELS[filing.status]})</span>`)}
          </p>
        ` : nothing}
      </div>
      <div class="doc-row__actions">
        ${primaryAction(ui, document, stage)}
        ${rowMenu(ui, document, stage)}
      </div>
    </li>
  `;
}

function group(ui, title, documents, campaignId, now, settings, { id, emptyText, tone, description, action } = {}) {
  if (!documents.length && !emptyText) return nothing;
  return html`
    <section class="section section--flush doc-group" aria-labelledby=${id}>
      <div class="section__header">
        <div>
          <h2 class=${`section__title${tone ? ` section__title--${tone}` : ''}`} id=${id}>${title}</h2>
          ${description ? html`<p class="section__description">${description}</p>` : nothing}
        </div>
        <div class="doc-group__aside">
          ${action || nothing}
          <span class="meta tabular-nums">${documents.length}</span>
        </div>
      </div>
      ${documents.length
        ? html`<ul class="doc-list">${repeat(documents, (document) => document.id, (document) => documentRow(ui, document, campaignId, now, settings))}</ul>`
        : html`<p class="empty">${emptyText}</p>`}
    </section>
  `;
}

/** Plain-language summary of the archive settings, for the History and Archive headings. */
function archivePolicySummary(settings) {
  const archive = settings.archiveAfterDays === null
    ? 'Filed documents stay in History until you archive them.'
    : settings.archiveAfterDays === 0 ? 'Filed documents move to the archive as soon as they are filed.'
      : `Filed documents move to the archive ${archiveAfterLabel(settings.archiveAfterDays).replace(/ after filing$/, '')} after filing.`;
  const remove = settings.deleteAfterDays === null
    ? 'Archived documents are kept.'
    : `Archived documents are deleted ${deleteAfterLabel(settings.deleteAfterDays).replace(/ after archiving$/, '')} after archiving.`;
  return `${archive} ${remove}`;
}

/** The archive settings dialog. Saving applies them straight away. */
export function openArchiveSettingsDialog(ui, campaignId) {
  let settings = normalizeArchiveSettings(ui.actions.documentArchiveSettings());
  const parse = (value) => (value === 'never' ? null : Number(value));
  const now = new Date();
  const documents = filterByCampaign(state.submissions, campaignId, { includeUnscoped: true });
  const effect = () => {
    const { archived, toDelete } = applyArchivePolicy(documents, state.filings, settings, now);
    const byId = new Map(documents.map((document) => [document.id, document]));
    return { archiving: archived.map((id) => byId.get(id)), deleting: toDelete.map((id) => byId.get(id)) };
  };
  openDialog({
    size: 'md',
    content: (dialog) => {
      const { archiving, deleting } = effect();
      return html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          ui.actions.saveDocumentArchiveSettings(settings);
          dialog.close('saved');
        }}>
          ${dialogHeader(dialog, {
            title: 'Archive settings',
            description: 'When filed documents leave History, and whether archived documents are deleted. These settings apply to every campaign on this device.',
          })}
          <div class="dialog__body form-grid">
            <label class="field full" for="archive-after">
              Move documents in History to the archive
              <select id="archive-after" name="archiveAfter" @change=${(event) => { settings = { ...settings, archiveAfterDays: parse(event.currentTarget.value) }; dialog.update(); }}>
                ${ARCHIVE_AFTER_OPTIONS.map((option) => html`<option value=${option.days === null ? 'never' : option.days} ?selected=${option.days === settings.archiveAfterDays}>${option.label}</option>`)}
              </select>
              <span class="field__hint">A document is in History once a submission that includes it has been recorded as submitted. Restoring a document from the archive starts its time in History again.</span>
            </label>
            <label class="field full" for="archive-delete-after">
              Delete archived documents
              <select id="archive-delete-after" name="deleteAfter" @change=${(event) => { settings = { ...settings, deleteAfterDays: parse(event.currentTarget.value) }; dialog.update(); }}>
                ${DELETE_AFTER_OPTIONS.map((option) => html`<option value=${option.days === null ? 'never' : option.days} ?selected=${option.days === settings.deleteAfterDays}>${option.label}</option>`)}
              </select>
              <span class="field__hint">The document, its drafts and its Review renders are deleted. Each submission keeps the copy it filed, so filing records are not affected. A document in a submission still being prepared is never deleted.</span>
            </label>
            ${archiving.length || deleting.length ? html`
              <div class=${`callout ${deleting.length ? 'callout--warning' : 'callout--info'} full`} role="status">
                ${icon(deleting.length ? 'alert' : 'archive', 16)}
                <p>In this campaign, saving ${[
                  archiving.length ? `moves ${pluralize(archiving.length, 'document')} to the archive` : '',
                  deleting.length ? `deletes ${pluralize(deleting.length, 'archived document')} (${deleting.map((document) => `“${document.title || 'Untitled document'}”`).join(', ')})` : '',
                ].filter(Boolean).join(' and ')} now.</p>
              </div>
            ` : nothing}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class=${`button${deleting.length ? ' button--danger' : ''}`} type="submit">${deleting.length ? 'Save and delete' : 'Save settings'}</button>
          </footer>
        </form>
      `;
    },
  });
}

export function documentsTemplate(ui, campaign, view = {}) {
  const now = new Date();
  const settings = normalizeArchiveSettings(ui.actions.documentArchiveSettings?.());
  // Documents made before campaigns existed have no campaign and show in every campaign.
  const documents = filterByCampaign(state.submissions, campaign.id, { includeUnscoped: true });
  const dueTime = (document) => parseDueDate(document.date, document.time)?.getTime() ?? Number.POSITIVE_INFINITY;
  const sorted = [...documents].sort((a, b) => dueTime(a) - dueTime(b) || String(a.title || '').localeCompare(String(b.title || '')));
  const stages = new Map(sorted.map((document) => [document.id, documentStage(document, state.filings)]));
  const inStage = (stage) => sorted.filter((document) => stages.get(document.id) === stage);
  // In progress: overdue documents first, then by due date.
  const isOverdue = (document) => dueTime(document) < now.getTime();
  const open = inStage('in-progress');
  const inProgress = [...open.filter(isOverdue), ...open.filter((document) => !isOverdue(document))];
  const ready = inStage('ready').sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  const filedAt = (document) => documentUse(document, state.filings).usedAt || '';
  const history = inStage('history').sort((a, b) => filedAt(b).localeCompare(filedAt(a)));
  const archived = inStage('archive').sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)));
  const activeSubmissions = (state.filings || []).filter((filing) => filing.campaign_id === campaign.id && !filing.archivedAt).length;
  const settingsButton = html`<button class="button button--ghost button--small" type="button" @click=${() => openArchiveSettingsDialog(ui, campaign.id)}>${icon('settings', 14)}Archive settings</button>`;

  return html`
    ${documents.length ? html`
      <div class="callout callout--info doc-callout">
        ${icon('send', 16)}
        <p>Ready to go to court? Assemble documents into a filing package in
          <a href=${href({ name: 'submissions', campaignId: campaign.id })}>Submissions</a>${activeSubmissions ? html` (${pluralize(activeSubmissions, 'active submission')})` : nothing}.
          Once a submission is filed, its documents move to History.</p>
      </div>
      ${group(ui, 'In progress', inProgress, campaign.id, now, settings, {
        id: 'documents-open-title', emptyText: 'Nothing in progress.', description: 'Being drafted or reviewed.',
      })}
      ${group(ui, 'Ready', ready, campaign.id, now, settings, {
        id: 'documents-ready-title', emptyText: 'No documents marked ready yet.', description: 'Marked as ready in Review, and not yet filed.',
      })}
      ${group(ui, 'History', history, campaign.id, now, settings, {
        id: 'documents-history-title', emptyText: 'No documents filed yet. A document moves here once a submission that includes it is recorded as submitted.',
        description: `Used in a filed submission. ${archivePolicySummary(settings)}`, action: settingsButton,
      })}
      ${archived.length ? html`
        <div class="archive-toggle">
          <button class="button button--ghost button--small" type="button" aria-expanded=${state.showArchivedDocuments ? 'true' : 'false'}
            @click=${() => ui.actions.setShowArchivedDocuments(!state.showArchivedDocuments)}>
            ${icon(state.showArchivedDocuments ? 'chevronDown' : 'chevronRight', 14)}${state.showArchivedDocuments ? 'Hide' : 'Show'} archive (${archived.length})
          </button>
        </div>
        ${state.showArchivedDocuments ? group(ui, 'Archive', archived, campaign.id, now, settings, {
          id: 'documents-archive-title', description: settings.deleteAfterDays === null
            ? 'Kept until you delete them. Restore a document to bring it back.'
            : `Deleted ${deleteAfterLabel(settings.deleteAfterDays).replace(/ after archiving$/, '')} after archiving. Restore a document to keep it.`,
          action: settingsButton,
        }) : nothing}
      ` : nothing}
    ` : html`
      <section class="section empty-state">
        <span class="empty-state__icon">${icon('file', 22)}</span>
        <h2 class="empty-state__title">No documents yet</h2>
        <p class="empty-state__text">Start a document from a template, a filed precedent from RECAP, or a blank page. Draft it in Document or Structure view, then move it to Review.</p>
        <div class="empty-state__actions">
          <button class="button" type="button" @click=${() => ui.actions.newDocument()}>${icon('plus')}New document</button>
        </div>
      </section>
    `}
    ${templatesSection(ui, { converting: view.converting, canSaveDraft: view.canSaveDraft, idPrefix: 'documents' })}
  `;
}
