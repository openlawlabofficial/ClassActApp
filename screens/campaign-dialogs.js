/**
 * Dialogs for creating, editing and exporting a campaign.
 */
import { html, nothing } from 'lit-html';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { pluralize } from '../lib/ui/format.js';
import { state } from '../lib/state.js';
import { filterByCampaign } from '../lib/workflow.js';
import { OTHER_COURT_ID } from '../lib/courts.js';
import { courtFields, readCourtFields } from './court-fields.js';

/** Campaign fields in display order. `basic` fields are always shown in the form. */
export const CAMPAIGN_FIELDS = [
  { name: 'title', label: 'Title', basic: true, required: true },
  { name: 'case_type', label: 'Case type', basic: true, hint: 'For example: Wage and hour, Employment discrimination.' },
  { name: 'policy_or_practice', label: 'Policy or practice', basic: true, multiline: true, hint: 'What the defendant did that harmed people.' },
  { name: 'description', label: 'Description', multiline: true },
  { name: 'ideal_harm_summary', label: 'Ideal harm summary', multiline: true },
  { name: 'important_harm_summary', label: 'Important harm summary', multiline: true },
  { name: 'ideal_relief', label: 'Ideal relief' },
  { name: 'ideal_harm_timeframe', label: 'Harm timeframe' },
  { name: 'ideal_legal_status', label: 'Legal status' },
  { name: 'ideal_protected_classes', label: 'Protected classes' },
];

function fieldControl(field, value) {
  const id = `campaign-field-${field.name}`;
  const hintId = field.hint ? `${id}-hint` : undefined;
  return html`
    <label class=${`field${field.multiline ? ' full' : ''}`} for=${id}>
      <span>${field.label}${field.required ? nothing : html` <span class="field__optional">(optional)</span>`}</span>
      ${field.multiline
        ? html`<textarea id=${id} name=${field.name} rows="2" aria-describedby=${hintId ?? nothing} .value=${value || ''}></textarea>`
        : html`<input id=${id} name=${field.name} type="text" ?required=${field.required} ?autofocus=${field.name === 'title'}
            aria-describedby=${hintId ?? nothing} .value=${value || ''} />`}
      ${field.hint ? html`<span class="field__hint" id=${hintId}>${field.hint}</span>` : nothing}
    </label>
  `;
}

/**
 * Create a campaign (no `campaign`) or edit one. `onSave(values)` persists
 * and resolves with the saved campaign.
 */
export function openCampaignDialog({ campaign = null, onSave }) {
  const editing = Boolean(campaign);
  const hasExtraDetails = editing && CAMPAIGN_FIELDS.some((field) => !field.basic && campaign[field.name]);
  let saving = false;
  let error = '';
  // The court new submissions start from (lib/courts.js).
  let court = { id: campaign?.court_id || '', division: campaign?.court_division || '', name: campaign?.court_name || '', efilingUrl: campaign?.court_efiling_url || '' };

  const dialog = openDialog({
    size: 'lg',
    content: (dialogRef) => html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(dialogRef, {
          title: editing ? 'Edit campaign details' : 'New campaign',
          description: editing ? null : 'Only a title is needed now. You can add the case framing later.',
        })}
        <div class="dialog__body">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          <div class="form-grid">
            ${CAMPAIGN_FIELDS.filter((field) => field.basic).map((field) => fieldControl(field, campaign?.[field.name]))}
          </div>
          <fieldset class="form-grid campaign-court" @change=${(event) => {
            if (event.target.name === 'campaignCourtId') {
              court = { ...court, id: event.target.value };
              dialogRef.update();
            }
          }}>
            <legend>Court <span class="field__optional">(optional)</span></legend>
            ${courtFields({ court, prefix: 'campaignCourt' })}
            <p class="field__hint full">New submissions in this campaign start with this court. A campaign can hold several cases; each keeps its own court.</p>
          </fieldset>
          <details class="disclosure" ?open=${hasExtraDetails}>
            <summary>Case framing</summary>
            <div class="form-grid">
              ${CAMPAIGN_FIELDS.filter((field) => !field.basic).map((field) => fieldControl(field, campaign?.[field.name]))}
            </div>
          </details>
        </div>
        <footer class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => dialogRef.close('cancel')}>Cancel</button>
          <button class="button" type="submit" ?disabled=${saving}>${saving ? 'Saving…' : editing ? 'Save changes' : 'Create campaign'}</button>
        </footer>
      </form>
    `,
  });

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(CAMPAIGN_FIELDS.map((field) => [field.name, String(data.get(field.name) || '').trim()]));
    const chosenCourt = readCourtFields(data, 'campaignCourt');
    Object.assign(values, {
      court_id: chosenCourt.id,
      court_division: chosenCourt.division,
      court_name: chosenCourt.id === OTHER_COURT_ID ? chosenCourt.name : '',
      court_efiling_url: chosenCourt.id === OTHER_COURT_ID ? chosenCourt.efilingUrl : '',
    });
    if (!values.title) {
      error = 'Give the campaign a title.';
      dialog.update();
      form.querySelector('[name="title"]')?.focus();
      return;
    }
    saving = true;
    error = '';
    dialog.update();
    try {
      await onSave(values);
      dialog.close('saved');
    } catch (saveError) {
      saving = false;
      error = saveError?.message || 'The campaign could not be saved.';
      dialog.update();
    }
  }

  return dialog;
}

/** Export options; keys match the bundle sections built by exportCaseBundle. */
const EXPORT_OPTIONS = [
  { key: 'participants', label: 'Participants and join responses', hint: 'Intake records as imported, with your edits.' },
  { key: 'evidence', label: 'Evidence file list', hint: 'File names, sizes and who each file belongs to. The files themselves are not included.' },
  { key: 'submissions', label: 'Documents and drafts', hint: 'Every document for this campaign, with its draft.' },
  { key: 'reviews', label: 'Review renders and comments', hint: 'Review copies of each document. Requires documents.' },
  { key: 'filings', label: 'Submissions', hint: 'Court filings with their checklists, history and filing records.' },
  { key: 'deadlines', label: 'Deadlines', hint: 'Everything on the campaign’s schedule.' },
];

export function openExportDialog({ campaign, onExport }) {
  const selected = new Set(EXPORT_OPTIONS.map((option) => option.key));
  let exporting = false;
  const counts = {
    participants: state.participantFilings.filter((item) => item.campaign_id === campaign.id).length,
    evidence: state.assets.filter((item) => item.campaign_id === campaign.id).length,
    submissions: filterByCampaign(state.submissions, campaign.id, { includeUnscoped: true }).length,
    filings: (state.filings || []).filter((item) => item.campaign_id === campaign.id).length,
    deadlines: state.deadlines.filter((item) => item.campaign_id === campaign.id).length,
  };
  const countLabel = {
    participants: pluralize(counts.participants, 'participant'),
    evidence: pluralize(counts.evidence, 'file'),
    submissions: pluralize(counts.submissions, 'document'),
    filings: pluralize(counts.filings, 'submission'),
    deadlines: pluralize(counts.deadlines, 'deadline'),
  };

  const toggle = (key, checked) => {
    if (checked) selected.add(key);
    else selected.delete(key);
    if (key === 'submissions' && !checked) selected.delete('reviews');
    dialog.update();
  };

  const dialog = openDialog({
    size: 'md',
    content: (dialogRef) => html`
      <form class="dialog__form" @submit=${submit}>
        ${dialogHeader(dialogRef, {
          title: `Export “${campaign.title || 'Untitled campaign'}”`,
          description: 'Creates a JSON case bundle you can import on another device or keep as a backup.',
        })}
        <div class="dialog__body">
          <fieldset class="option-list">
            <legend class="sr-only">Include in the bundle</legend>
            ${EXPORT_OPTIONS.map((option) => {
              const disabled = option.key === 'reviews' && !selected.has('submissions');
              return html`
                <label class="checkbox-field option-list__item">
                  <input type="checkbox" .checked=${selected.has(option.key)} ?disabled=${disabled}
                    @change=${(event) => toggle(option.key, event.currentTarget.checked)} />
                  <span class="checkbox-field__text">
                    <span>${option.label}${countLabel[option.key] ? html` <span class="meta">· ${countLabel[option.key]}</span>` : nothing}</span>
                    <span class="field__hint">${option.hint}</span>
                  </span>
                </label>
              `;
            })}
          </fieldset>
          <p class="meta">The campaign’s own details are always included.</p>
        </div>
        <footer class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => dialogRef.close('cancel')}>Cancel</button>
          <button class="button" type="submit" ?disabled=${exporting}>${exporting ? 'Exporting…' : 'Export bundle'}</button>
        </footer>
      </form>
    `,
  });

  async function submit(event) {
    event.preventDefault();
    exporting = true;
    dialog.update();
    const ok = await onExport(campaign.id, {
      participants: selected.has('participants'),
      evidence: selected.has('evidence'),
      submissions: selected.has('submissions'),
      reviews: selected.has('reviews'),
      filings: selected.has('filings'),
      deadlines: selected.has('deadlines'),
    });
    if (ok) dialog.close('exported');
    else {
      exporting = false;
      dialog.update();
    }
  }

  return dialog;
}
