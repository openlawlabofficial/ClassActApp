/**
 * Settings: appearance, organisation details and sample data. Document
 * templates are managed in Documents; `templatesSection` is exported for it.
 * The CourtListener section is static markup in index.html, wired by
 * lib/recap-settings.js.
 */
import { html, nothing } from 'lit-html';
import { collaborationSettingsSection, organisationKeysBlock } from './workspace.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { state } from '../lib/state.js';
import { icon } from '../lib/ui/icons.js';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';
import { onMenuKeydown, onPopoverToggle, closePopoverFrom } from '../lib/ui/popover.js';
import { THEME_OPTIONS, getThemePreference } from '../lib/ui/theme.js';

let orgSaveTimer = null;

function appearanceSection(ui) {
  const current = getThemePreference();
  return html`
    <section class="section" aria-labelledby="settings-appearance-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="settings-appearance-title">Appearance</h2>
          <p class="section__description">Documents always print on white, whichever theme you choose.</p>
        </div>
        <div class="segmented-control" role="radiogroup" aria-labelledby="settings-appearance-title">
          ${THEME_OPTIONS.map((option) => html`
            <button class="segmented-control__button" type="button" role="radio"
              aria-checked=${option.value === current ? 'true' : 'false'}
              @click=${() => ui.actions.setTheme(option.value)}>${option.label}</button>
          `)}
        </div>
      </div>
    </section>
  `;
}

function organisationSection(ui, savedStatus) {
  const settings = state.globalSettings || {};
  const onInput = (event) => {
    const form = event.currentTarget;
    clearTimeout(orgSaveTimer);
    orgSaveTimer = setTimeout(() => {
      ui.actions.saveOrganisation({
        orgName: form.elements.orgName.value.trim(),
        notes: form.elements.notes.value,
      });
    }, 400);
  };
  return html`
    <section class="section" aria-labelledby="settings-organisation-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="settings-organisation-title">Organisation</h2>
          <p class="section__description">Kept on this device and used across all campaigns.</p>
        </div>
        <p class="status-line" role="status" aria-live="polite">${savedStatus}</p>
      </div>
      <form class="form" @input=${onInput} @submit=${(event) => event.preventDefault()}>
        <label class="field" for="global-settings-org-name">
          Organisation name
          <input id="global-settings-org-name" name="orgName" type="text" autocomplete="organization" .value=${settings.orgName || ''} />
        </label>
        <label class="field" for="global-settings-notes">
          Internal notes
          <textarea id="global-settings-notes" name="notes" rows="4" .value=${settings.notes || ''}></textarea>
          <span class="field__hint">Private notes for anyone using ClassAct on this device.</span>
        </label>
      </form>
      ${organisationKeysBlock(ui)}
    </section>
  `;
}

function templateRow(ui, template) {
  const menuId = `template-menu-${template.id}`;
  const close = (event) => closePopoverFrom(event.currentTarget);
  const sections = template.sequence?.length || 0;
  return html`
    <tr>
      <td>
        <strong>${template.name}</strong>
        ${template.isDefault ? html` <span class="badge badge--accent">Default</span>` : nothing}
      </td>
      <td>${template.submissionType || html`<span class="meta">Any type</span>`}</td>
      <td class="table__num">${sections}</td>
      <td class="table__actions">
        <button class="button button--ghost button--small" type="button" @click=${() => ui.actions.openTemplateDialog(template)}>Edit</button>
        <button class="icon-button" type="button" popovertarget=${menuId} aria-haspopup="menu" aria-label=${`More actions for ${template.name}`}>
          ${icon('more', 18)}
        </button>
        <div id=${menuId} class="menu" popover role="menu" data-align="end" @toggle=${onPopoverToggle} @keydown=${onMenuKeydown}>
          <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.exportTemplate(template.id); }}>
            ${icon('download')}<span class="menu__item-text">Export as JSON</span>
          </button>
          ${template.submissionType ? html`
            <button class="menu__item" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.setTemplateDefault(template.id, !template.isDefault); }}>
              ${icon('check')}<span class="menu__item-text">${template.isDefault ? 'Stop using as default' : `Use as default for ${template.submissionType}`}</span>
            </button>
          ` : nothing}
          <div class="menu__separator" role="separator"></div>
          <button class="menu__item menu__item--danger" role="menuitem" type="button" @click=${(event) => { close(event); ui.actions.deleteTemplate(template.id); }}>
            ${icon('trash')}<span class="menu__item-text">Delete…</span>
          </button>
        </div>
      </td>
    </tr>
  `;
}

/** Shared by every campaign; shown in Documents. */
export function templatesSection(ui, { converting, canSaveDraft, idPrefix = 'documents' } = {}) {
  const templates = state.submissionTemplates || [];
  const titleId = `${idPrefix}-templates-title`;
  return html`
    <section class="section section--flush" aria-labelledby=${titleId}>
      <div class="section__header">
        <div>
          <h2 class="section__title" id=${titleId}>Templates</h2>
          <p class="section__description">Starting documents for New document and Begin draft. Shared by every campaign on this device.</p>
        </div>
        <div class="section__actions">
          <button class="button button--secondary button--small" type="button" @click=${() => document.getElementById('template-import-input')?.click()}>
            ${icon('upload', 15)}Import
          </button>
          <button class="button button--secondary button--small" type="button" ?disabled=${converting}
            aria-busy=${converting ? 'true' : 'false'} data-template-convert
            @click=${() => document.getElementById('template-document-import-input')?.click()}>
            ${icon('file', 15)}${converting ? 'Converting…' : 'From a document'}
          </button>
          <button class="button button--secondary button--small" type="button" ?disabled=${!canSaveDraft}
            title=${canSaveDraft ? '' : 'Open a document first'} @click=${() => ui.actions.saveDraftAsTemplate()}>
            Save open draft
          </button>
          <button class="button button--small" type="button" @click=${() => ui.actions.openTemplateDialog()}>
            ${icon('plus', 15)}New template
          </button>
        </div>
      </div>
      <div class="section__body">
        ${templates.length ? html`
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Document type</th>
                  <th scope="col" class="table__num">Sections</th>
                  <th scope="col" class="table__actions"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>${repeat(templates, (template) => template.id, (template) => templateRow(ui, template))}</tbody>
            </table>
          </div>
        ` : html`<p class="empty">No templates yet. Create one, import a template file, or convert a Word, PDF or text document.</p>`}
      </div>
    </section>
  `;
}

function dataSection(ui) {
  return html`
    <section class="section" aria-labelledby="settings-data-title">
      <div class="section__header">
        <div>
          <h2 class="section__title" id="settings-data-title">Data on this device</h2>
          <p class="section__description">Campaigns, participants and drafts are stored in this browser only. Export a case bundle to back up a campaign.</p>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <strong>Sample campaigns</strong>
          <p class="meta">Six fictional campaigns, including a 50-participant campaign for trying out the Data workspace.</p>
        </div>
        <div class="toolbar">
          <button class="button button--secondary button--small" type="button" @click=${(event) => ui.actions.loadSample(event.currentTarget)}>Load sample data</button>
          <button class="button button--danger-secondary button--small" type="button" @click=${(event) => ui.actions.removeSample(event.currentTarget)}>Remove sample data</button>
        </div>
      </div>
    </section>
  `;
}

function templatesPointer(ui) {
  const count = (state.submissionTemplates || []).length;
  const campaignId = state.selectedCampaignId || state.campaigns[0]?.id;
  return html`
    <section class="section" aria-labelledby="settings-templates-title">
      <div class="settings-row">
        <div>
          <h2 class="section__title" id="settings-templates-title">Document templates</h2>
          <p class="meta">${count ? `${count} template${count === 1 ? '' : 's'} on this device.` : 'No templates yet.'} Templates are created, imported and edited in Documents, in any campaign.</p>
        </div>
        ${campaignId ? html`<a class="button button--secondary button--small" href=${`#/c/${encodeURIComponent(campaignId)}/documents`}>Open Documents</a>` : nothing}
      </div>
    </section>
  `;
}

export function settingsTemplate(ui, view = {}) {
  return html`
    ${appearanceSection(ui)}
    ${organisationSection(ui, view.organisationStatus || '')}
    ${collaborationSettingsSection(ui)}
    ${templatesPointer(ui)}
    ${dataSection(ui)}
  `;
}

/**
 * Create or edit a template. The document JSON is advanced and stays
 * folded away unless the user opens it.
 */
export function openTemplateDialog({ template = null, defaults = {}, submissionTypes, documentJson, onSave }) {
  const initial = { ...defaults, ...(template || {}) };
  let error = '';
  let saving = false;
  const dialog = openDialog({
    size: 'lg',
    content: (dialogRef) => html`
      <form class="dialog__form" novalidate @submit=${submit}>
        ${dialogHeader(dialogRef, { title: template ? 'Edit template' : 'New template' })}
        <div class="dialog__body">
          ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
          <div class="form-grid">
            <label class="field" for="template-name">
              Name
              <input id="template-name" name="name" type="text" required autofocus .value=${initial.name || ''} />
            </label>
            <label class="field" for="template-submission-type">
              <span>Submission type <span class="field__optional">(optional)</span></span>
              <input id="template-submission-type" name="submissionType" type="text" list="template-submission-types"
                .value=${initial.submissionType || ''} />
              <datalist id="template-submission-types">${submissionTypes.map((type) => html`<option value=${type}></option>`)}</datalist>
              <span class="field__hint">Leave blank to offer it for every submission type.</span>
            </label>
          </div>
          <label class="checkbox-field">
            <input name="isDefault" type="checkbox" .checked=${initial.isDefault === true} />
            <span class="checkbox-field__text">
              <span>Use as the default for this submission type</span>
              <span class="field__hint">New submissions of this type start from this template.</span>
            </span>
          </label>
          <details class="disclosure">
            <summary>Advanced: edit document JSON</summary>
            <label class="field" for="template-structure">
              Document (ProseMirror JSON)
              <textarea id="template-structure" name="document" class="control--mono" rows="14" spellcheck="false" .value=${documentJson}></textarea>
            </label>
          </details>
        </div>
        <footer class="dialog__footer">
          <button class="button button--secondary" type="button" @click=${() => dialogRef.close('cancel')}>Cancel</button>
          <button class="button" type="submit" ?disabled=${saving}>${saving ? 'Saving…' : 'Save template'}</button>
        </footer>
      </form>
    `,
  });

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    if (!name) {
      error = 'Give the template a name.';
      dialog.update();
      form.elements.name.focus();
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(form.elements.document.value || '{}');
      if (parsed?.type !== 'doc') throw new Error('root');
    } catch {
      error = 'The document JSON must be a ProseMirror document whose root has "type": "doc".';
      form.querySelector('details').open = true;
      dialog.update();
      form.elements.document.focus();
      return;
    }
    saving = true;
    error = '';
    dialog.update();
    try {
      await onSave({
        id: template?.id,
        name,
        submissionType: form.elements.submissionType.value.trim(),
        isDefault: form.elements.isDefault.checked,
        document: parsed,
      });
      dialog.close('saved');
    } catch (saveError) {
      saving = false;
      error = saveError?.message || 'The template could not be saved.';
      dialog.update();
    }
  }

  return dialog;
}
