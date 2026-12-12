/**
 * What the Submissions screens do: saving submissions, their dialogs, party
 * roles and the campaign's cases, the filing package download and status
 * changes. Registered on `ui.actions` by setupFilingActions(); the screens
 * (screens/submissions.js) only render and call these.
 *
 * Documents are read and created through `documentBridge` (app.js), never
 * edited here.
 */
import { html, nothing } from 'lit-html';
import { openDialog, dialogHeader, confirmDialog } from '../lib/ui/dialog.js';
import { pluralize } from '../lib/ui/format.js';
import { OTHER_COURT_ID, hasCourt, resolveCourt } from '../lib/courts.js';
import { courtFields, readCourtFields } from './court-fields.js';
import {
  FILINGS_STORAGE_KEY, FILING_TYPES, DOCUMENT_ROLES, FEE_METHODS, SUBMISSION_METHODS, PARTY_ROLE_KEY,
  addTask, applyProceeding, archiveFiling, buildRequirements, campaignProceedings, caseTitle, createFiling, dateKey,
  displayTitle, filingTypeFor, isDone, itemLabel, markRejected, markSubmitted, normalizeFiling, normalizeProceeding,
  FILING_INSTRUCTIONS_FILE, filingInstructionsHtml, filingSheet,
  orderedItems, packageEntries, packageFingerprint, partiesFingerprint, pdfProblemNotes,
  proceedingFromFiling, proceedingLabel, recordConfirmation, reopenPreparation, restoreFiling, roleLabel, slugify,
  suggestedTasks, summarizeRequirements, withHistory,
} from '../lib/filings.js';
import { createZip } from '../lib/zip.js';
import { notifyLocalWrite } from '../lib/sync-hooks.js';
import { CAPABILITIES } from '../lib/collab/permissions.js';

const REVIEWER_KEY = 'classact.filings.reviewer';

let ctx = null;

/* Reading ------------------------------------------------------------------ */

export const getFiling = (id) => ctx?.state.filings.find((filing) => filing.id === id) || null;
const campaignFor = (filing) => ctx.state.campaigns.find((campaign) => campaign.id === filing?.campaign_id) || null;

/** Everything the requirement engine needs to know about a filing's world. */
export function filingContext(filing) {
  const documents = new Map();
  const assets = new Map();
  filing.items.forEach((item) => {
    if (item.source === 'document' && !documents.has(item.documentId)) documents.set(item.documentId, ctx.documentBridge.facts(item.documentId));
    if (item.source === 'asset' && !assets.has(item.assetId)) {
      const asset = ctx.state.assets.find((entry) => entry.id === item.assetId);
      if (asset) assets.set(asset.id, { id: asset.id, title: asset.title || asset.filename, filename: asset.filename, size: asset.size, type: asset.type, hasFile: asset.file instanceof Blob });
    }
  });
  const campaign = campaignFor(filing);
  return {
    court: resolveCourt(filing.court),
    documents,
    assets,
    campaign,
    proceeding: campaignProceedings(campaign).find((proceeding) => proceeding.id === filing.proceedingId) || null,
  };
}

/** Requirements and their summary for a filing (recomputed each render; document facts are cached). */
export function filingProgress(filing) {
  const context = filingContext(filing);
  const requirements = buildRequirements(filing, context);
  return { context, requirements, summary: summarizeRequirements(requirements) };
}

/* Saving ------------------------------------------------------------------- */

function saveFilings() {
  try {
    localStorage.setItem(FILINGS_STORAGE_KEY, JSON.stringify(ctx.state.filings));
    notifyLocalWrite('filings');
    return true;
  } catch (error) {
    ctx.notify.error({ title: 'Submission not saved', description: `${error.message || 'Storage is full or blocked.'} Your change is kept while this page stays open.` });
    return false;
  }
}

/**
 * Whether this member may take an action in a shared campaign (any one of
 * `anyOf` is enough), checked before its dialog opens. Online, a refusal
 * explains itself and nothing changes; offline the action goes ahead and is
 * held for review when they reconnect (screens/permission-dialogs.js).
 */
function mayAct(filing, anyOf, action) {
  return ctx.ui.permissions?.allowAction({ campaignId: filing?.campaign_id, anyOf, action, collection: 'filings', id: filing?.id }) ?? true;
}

/**
 * Applies `change(filing)` to one filing, saves and re-renders. Returns the
 * saved filing, or null when nothing was saved: unchanged, or (in a shared
 * campaign) not allowed, in which case nothing changed at all and callers
 * must not report success or move on.
 */
function updateFiling(id, change, { history, action } = {}) {
  const current = getFiling(id);
  if (!current) return null;
  let next = change(current);
  if (!next) return null;
  if (history) next = withHistory(next, history[0], history[1] || '');
  next = normalizeFiling({ ...next, updatedAt: new Date().toISOString() });
  if (ctx.ui.permissions && !ctx.ui.permissions.allowChange({ campaignId: current.campaign_id, collection: 'filings', before: current, after: next, action })) return null;
  ctx.state.filings = ctx.state.filings.map((filing) => (filing.id === id ? next : filing));
  saveFilings();
  ctx.dataChanged();
  return next;
}

function reviewerName() {
  try {
    return localStorage.getItem(REVIEWER_KEY) || ctx.state.globalSettings?.orgName || '';
  } catch {
    return '';
  }
}

function rememberReviewer(name) {
  try {
    if (name) localStorage.setItem(REVIEWER_KEY, name);
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

async function updateCampaign(campaign, patch) {
  await ctx.db.addRecord('campaigns', { ...campaign, ...patch });
  await ctx.refreshData();
  ctx.dataChanged();
}

function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const localDateTimeValue = (date = new Date()) => {
  const value = new Date(date);
  value.setMinutes(value.getMinutes() - value.getTimezoneOffset());
  return value.toISOString().slice(0, 16);
};
const fromLocalDateTime = (value) => (value ? new Date(value).toISOString() : new Date().toISOString());

function textDialog({ title, description, label, value = '', confirmLabel = 'Save', multiline = false, required = true }) {
  return new Promise((resolve) => {
    let result = null;
    openDialog({
      size: 'sm',
      onClose: () => resolve(result),
      content: (dialog) => html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          const text = String(new FormData(event.currentTarget).get('value') || '').trim();
          if (required && !text) return;
          result = text;
          dialog.close('saved');
        }}>
          ${dialogHeader(dialog, { title, description })}
          <div class="dialog__body">
            <label class="field" for="text-dialog-value">
              ${label}
              ${multiline
                ? html`<textarea id="text-dialog-value" name="value" rows="3" ?required=${required} .value=${value} autofocus></textarea>`
                : html`<input id="text-dialog-value" name="value" type="text" ?required=${required} .value=${value} autofocus />`}
            </label>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit">${confirmLabel}</button>
          </footer>
        </form>
      `,
    });
  });
}

/* Setup ------------------------------------------------------------------- */

/**
 * @param {object} context
 * @param {object} context.ui        app ui (actions, navigate, invalidate)
 * @param {object} context.state     lib/state.js state
 * @param {object} context.db        lib/db.js interface
 * @param {object} context.notify    lib/notify.js
 * @param {Function} context.refreshData
 * @param {Function} context.dataChanged
 * @param {object} context.documentBridge  app.js: facts, list, create, open, printHtml, pdf, print
 */
export function setupFilingActions(context) {
  ctx = context;
  const { ui, state, notify, documentBridge } = context;
  const actions = ui.actions;
  const returnTo = (filing, step) => ({ name: 'submission', campaignId: filing.campaign_id, submissionId: filing.id, step: step || null });

  actions.resetFilingWorkspace = () => {};

  /* Creating and opening ------------------------------------------------- */

  actions.startSubmission = ({ mainDocumentId = null, filingType = null, proceedingId = null } = {}) => {
    const campaign = state.campaigns.find((item) => item.id === state.selectedCampaignId);
    if (!campaign) return;
    const proceedings = campaignProceedings(campaign).filter((proceeding) => proceeding.status === 'open');
    // Started from a case (Submissions showing one case): a filing in that case.
    const inCase = proceedings.find((proceeding) => proceeding.id === proceedingId) || null;
    const documents = documentBridge.list(campaign.id);
    const mainDocument = documents.find((document) => document.id === mainDocumentId) || null;
    // A title says more than the document's broad type ("Motion" covers many filings).
    const titled = mainDocument?.title || '';
    const guessType = filingType
      || (/amended complaint/i.test(titled) ? 'amended-complaint' : null)
      || (/complaint/i.test(titled) ? 'complaint' : null)
      || (/class certification/i.test(titled) ? 'class-certification' : null)
      || (/opposition/i.test(titled) ? 'opposition' : null)
      || (/\breply\b/i.test(titled) ? 'reply' : null)
      || (/declaration|affidavit/i.test(titled) ? 'declaration' : null)
      || (/stipulat/i.test(titled) ? 'stipulation' : null)
      || FILING_TYPES.find((type) => type.documentType === mainDocument?.submissionType && type.documentType !== 'Other')?.id
      || (inCase ? 'motion' : 'complaint');
    let typeId = inCase && !filingType && filingTypeFor(guessType).opensCase ? 'motion' : guessType;
    let caseMode = inCase ? 'existing' : filingTypeFor(typeId).opensCase || !proceedings.length ? 'new' : 'existing';

    openDialog({
      size: 'md',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const participants = state.participantFilings.filter((participant) => participant.campaign_id === campaign.id);
          const filing = createFiling({
            campaign,
            participants,
            filingType: String(data.get('filingType')),
            caseMode,
            proceedingId: String(data.get('proceedingId') || '') || null,
            title: String(data.get('title') || '').trim(),
            mainDocumentId: String(data.get('mainDocumentId') || '') || null,
          });
          if (ui.permissions && !ui.permissions.allowChange({ campaignId: campaign.id, collection: 'filings', after: filing, action: 'start a submission' })) return;
          state.filings = [...state.filings, filing];
          saveFilings();
          dialog.close('created');
          ctx.dataChanged();
          ui.navigate({ name: 'submission', campaignId: campaign.id, submissionId: filing.id, step: 'case' });
          notify.success({ title: 'Submission started', description: 'Work through the steps on the left; nothing is filed until you file it with the court.' });
        }}>
          ${dialogHeader(dialog, {
            title: 'New submission',
            description: 'A filing package for one court filing. You can change any of this later.',
          })}
          <div class="dialog__body form-grid">
            <label class="field full" for="new-filing-type">
              What are you filing?
              <select id="new-filing-type" name="filingType" @change=${(event) => {
                typeId = event.currentTarget.value;
                if (filingTypeFor(typeId).opensCase) caseMode = 'new';
                else if (proceedings.length) caseMode = 'existing';
                dialog.update();
              }}>
                ${FILING_TYPES.map((type) => html`<option value=${type.id} ?selected=${type.id === typeId}>${type.label}</option>`)}
              </select>
            </label>
            <fieldset class="field full choice-row">
              <legend>Case</legend>
              <label class="choice"><input type="radio" name="caseMode" value="new" .checked=${caseMode === 'new'} @change=${() => { caseMode = 'new'; dialog.update(); }} />
                <span><strong>Opens a new case</strong><span class="field__hint">Proposed plaintiffs are suggested as the named plaintiffs.</span></span></label>
              <label class="choice"><input type="radio" name="caseMode" value="existing" .checked=${caseMode === 'existing'} @change=${() => { caseMode = 'existing'; dialog.update(); }} />
                <span><strong>In an existing case</strong><span class="field__hint">Uses the case’s court, number and named parties.</span></span></label>
            </fieldset>
            ${caseMode === 'existing' ? html`
              <label class="field full" for="new-filing-case">
                Case
                ${proceedings.length ? html`
                  <select id="new-filing-case" name="proceedingId">
                    ${proceedings.map((proceeding) => html`<option value=${proceeding.id} ?selected=${proceeding.id === inCase?.id}>${proceedingLabel(proceeding)}</option>`)}
                  </select>
                ` : html`<span class="field__hint">No cases are recorded in this campaign yet. Add the case in the next step.</span>`}
              </label>
            ` : nothing}
            <label class="field full" for="new-filing-main">
              Main document
              <select id="new-filing-main" name="mainDocumentId">
                <option value="">Choose later</option>
                ${documents.map((document) => html`<option value=${document.id} ?selected=${document.id === mainDocumentId}>${document.title || 'Untitled document'}</option>`)}
              </select>
              <span class="field__hint">From Documents. You can also create it from the submission.</span>
            </label>
            <label class="field full" for="new-filing-title">
              <span>Name <span class="field__optional">(optional)</span></span>
              <input id="new-filing-title" name="title" type="text" .value=${mainDocument?.title || ''} placeholder=${filingTypeFor(typeId).label} />
            </label>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit">Start submission</button>
          </footer>
        </form>
      `,
    });
  };

  /** Shows one case's submissions in the Submissions list; null shows all of them. */
  actions.selectSubmissionsCase = (proceedingId) => {
    state.submissionsCaseFilter = proceedingId || null;
    ui.invalidate();
  };

  actions.setShowArchivedFilings = (show) => {
    state.showArchivedFilings = Boolean(show);
    ui.invalidate();
  };

  actions.archiveFiling = (id) => {
    const next = updateFiling(id, (filing) => archiveFiling(filing));
    if (next) notify.success({ title: 'Submission archived', description: 'It is kept with its filing record. Show archived submissions to see it again.' });
  };
  actions.restoreFiling = (id) => updateFiling(id, (filing) => restoreFiling(filing));

  actions.deleteFiling = async (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    if (ui.permissions && !ui.permissions.allowChange({ campaignId: filing.campaign_id, collection: 'filings', before: filing, after: null, action: 'delete this submission' })) return;
    const filed = filing.status === 'submitted' || filing.status === 'confirmed';
    const confirmed = await confirmDialog({
      title: `Delete “${displayTitle(filing)}”?`,
      body: filed
        ? 'This submission was filed. Deleting it removes its filing record, history and frozen copies of the filed documents. Archive it instead to keep the record out of the way. The documents themselves stay in Documents.'
        : 'The submission and its checklist are deleted. The documents stay in Documents. This can’t be undone.',
      confirmLabel: 'Delete submission',
      tone: 'danger',
    });
    if (!confirmed) return;
    state.filings = state.filings.filter((item) => item.id !== id);
    saveFilings();
    deleteFiledCopies([filing]);
    if (state.selectedFilingId === id) ui.navigate({ name: 'submissions', campaignId: filing.campaign_id }, { replace: true });
    ctx.dataChanged();
    notify.success({ title: 'Submission deleted' });
  };

  /* Court and case ------------------------------------------------------- */

  actions.updateFilingFields = (id, patch) => updateFiling(id, (filing) => ({ ...filing, ...patch }));

  actions.setFilingType = (id, filingType) => updateFiling(id, (filing) => ({ ...filing, filingType }), { history: ['Filing type changed', filingTypeFor(filingType).label] });

  actions.setCaseMode = (id, mode) => updateFiling(id, (filing) => {
    if (mode === filing.caseMode) return null;
    const campaign = campaignFor(filing);
    if (mode === 'existing') {
      const proceeding = campaignProceedings(campaign).find((item) => item.status === 'open');
      return proceeding ? applyProceeding(filing, proceeding) : { ...filing, caseMode: 'existing', proceedingId: null };
    }
    const participants = state.participantFilings.filter((participant) => participant.campaign_id === filing.campaign_id);
    return {
      ...filing,
      caseMode: 'new',
      proceedingId: null,
      caseNumber: '',
      plaintiffs: participants.filter((participant) => participant[PARTY_ROLE_KEY] === 'proposed_plaintiff').map((participant) => ({ participantId: participant.id, name: participant.full_legal_name || 'Unnamed participant' })),
      defendants: filing.defendants,
    };
  }, { history: ['Case changed', mode === 'new' ? 'Opens a new case' : 'In an existing case'] });

  actions.chooseProceeding = (id, proceedingId) => {
    const filing = getFiling(id);
    const proceeding = campaignProceedings(campaignFor(filing)).find((item) => item.id === proceedingId);
    if (!proceeding) return;
    updateFiling(id, (current) => applyProceeding(current, proceeding), { history: ['Case chosen', proceedingLabel(proceeding)] });
  };

  actions.setFilingCourt = (id, court) => updateFiling(id, (filing) => ({ ...filing, court }));

  actions.useAsCampaignCourt = async (id) => {
    const filing = getFiling(id);
    const campaign = campaignFor(filing);
    if (!campaign || !hasCourt(filing.court)) return;
    await updateCampaign(campaign, {
      court_id: filing.court.id,
      court_division: filing.court.division || '',
      court_name: filing.court.id === OTHER_COURT_ID ? filing.court.name : '',
      court_efiling_url: filing.court.id === OTHER_COURT_ID ? filing.court.efilingUrl || '' : '',
    });
    notify.success({ title: 'Campaign court saved', description: 'New submissions in this campaign start with this court.' });
  };

  /* Parties ----------------------------------------------------------- */

  const setParties = (id, change, label) => updateFiling(id, (filing) => {
    const next = change(filing);
    // A filing in an existing case keeps the case's parties; changing them updates the case.
    if (next.caseMode === 'existing' && next.proceedingId) void syncProceedingParties(next);
    return next;
  }, label ? { history: label } : undefined);

  actions.addPlaintiff = (id, plaintiff) => setParties(id, (filing) => (
    filing.plaintiffs.some((party) => (plaintiff.participantId && party.participantId === plaintiff.participantId) || party.name === plaintiff.name)
      ? filing
      : { ...filing, plaintiffs: [...filing.plaintiffs, plaintiff] }
  ), ['Plaintiff added', plaintiff.name]);
  actions.removePlaintiff = (id, partyId) => setParties(id, (filing) => ({ ...filing, plaintiffs: filing.plaintiffs.filter((party) => party.id !== partyId) }));
  actions.addDefendant = (id, defendant) => setParties(id, (filing) => ({ ...filing, defendants: [...filing.defendants, defendant] }), ['Defendant added', defendant.name]);
  actions.updateDefendant = (id, partyId, patch) => setParties(id, (filing) => ({ ...filing, defendants: filing.defendants.map((party) => (party.id === partyId ? { ...party, ...patch } : party)) }));
  actions.removeDefendant = (id, partyId) => setParties(id, (filing) => ({ ...filing, defendants: filing.defendants.filter((party) => party.id !== partyId) }));

  async function syncProceedingParties(filing) {
    const campaign = campaignFor(filing);
    const proceedings = campaignProceedings(campaign);
    if (!proceedings.some((item) => item.id === filing.proceedingId)) return;
    await updateCampaign(campaign, {
      proceedings: proceedings.map((proceeding) => (proceeding.id === filing.proceedingId
        ? { ...proceeding, plaintiffs: filing.plaintiffs, defendants: filing.defendants }
        : proceeding)),
    });
    // Other submissions still being prepared in the same case follow.
    state.filings = state.filings.map((other) => (other.id !== filing.id && other.proceedingId === filing.proceedingId && other.status === 'preparing'
      ? normalizeFiling({ ...other, plaintiffs: filing.plaintiffs, defendants: filing.defendants })
      : other));
    saveFilings();
  }

  /** Proposed plaintiff / plaintiff, kept on the participant record. */
  actions.setParticipantRole = async (participantId, role) => {
    const participant = state.participantFilings.find((item) => item.id === participantId);
    if (!participant) return false;
    try {
      await ctx.db.addRecord('participantFilings', { ...participant, [PARTY_ROLE_KEY]: role || '', updated_at: new Date().toISOString() });
      await ctx.refreshData();
      ctx.dataChanged();
      return true;
    } catch (error) {
      notify.error({ title: 'Role not saved', description: error.message });
      return false;
    }
  };

  /* Cases (proceedings) ------------------------------------------------- */

  actions.openProceedingDialog = ({ campaignId = state.selectedCampaignId, proceedingId = null, forFilingId = null } = {}) => {
    const campaign = state.campaigns.find((item) => item.id === campaignId);
    if (!campaign) return;
    const proceedings = campaignProceedings(campaign);
    const existing = proceedings.find((item) => item.id === proceedingId) || null;
    const plaintiffParticipants = state.participantFilings.filter((participant) => participant.campaign_id === campaignId && participant[PARTY_ROLE_KEY] === 'plaintiff');
    const draft = existing
      ? { ...existing }
      : {
          id: crypto.randomUUID(),
          court: { id: campaign.court_id || '', division: campaign.court_division || '', name: campaign.court_name || '', efilingUrl: campaign.court_efiling_url || '' },
          plaintiffs: plaintiffParticipants.map((participant) => ({ participantId: participant.id, name: participant.full_legal_name })),
          defendants: [],
        };
    let court = { ...draft.court };
    let error = '';
    const dialog = openDialog({
      size: 'lg',
      content: (controller) => html`
        <form class="dialog__form" @submit=${async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const caseNumber = String(data.get('caseNumber') || '').trim();
          const lines = (name) => String(data.get(name) || '').split('\n').map((line) => line.trim()).filter(Boolean);
          const plaintiffs = lines('plaintiffs').map((name) => draft.plaintiffs?.find((party) => party.name === name) || { name, participantId: plaintiffParticipants.find((participant) => participant.full_legal_name === name)?.id || null });
          const defendants = lines('defendants').map((name) => draft.defendants?.find((party) => party.name === name) || { name, kind: 'organisation' });
          if (!caseNumber) {
            error = 'Add the case number.';
            controller.update();
            return;
          }
          const proceeding = normalizeProceeding({
            ...draft,
            title: String(data.get('title') || '').trim() || caseTitle(plaintiffs, defendants),
            caseNumber,
            court: readCourtFields(data, 'case'),
            judge: String(data.get('judge') || '').trim(),
            plaintiffs,
            defendants,
            status: data.get('closed') ? 'closed' : 'open',
          });
          const next = existing ? proceedings.map((item) => (item.id === proceeding.id ? proceeding : item)) : [...proceedings, proceeding];
          await updateCampaign(campaign, { proceedings: next });
          // Submissions being prepared in this case follow its details.
          state.filings = state.filings.map((filing) => (filing.proceedingId === proceeding.id && filing.status === 'preparing' ? normalizeFiling(applyProceeding(filing, proceeding)) : filing));
          if (forFilingId) state.filings = state.filings.map((filing) => (filing.id === forFilingId ? normalizeFiling(withHistory(applyProceeding(filing, proceeding), 'Case chosen', proceedingLabel(proceeding))) : filing));
          saveFilings();
          ctx.dataChanged();
          controller.close('saved');
          notify.success({ title: existing ? 'Case updated' : 'Case added', description: proceedingLabel(proceeding) });
        }}>
          ${dialogHeader(controller, {
            title: existing ? 'Edit case' : 'Add a case',
            description: 'A case or proceeding in this campaign. Filings in it use its court, number and named parties.',
          })}
          <div class="dialog__body">
            ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
            <div class="form-grid">
              <label class="field" for="case-number">Case number
                <input id="case-number" name="caseNumber" type="text" class="mono" required .value=${draft.caseNumber || ''} placeholder="e.g. 3:26-cv-01234" />
              </label>
              <label class="field" for="case-title"><span>Short title <span class="field__optional">(optional)</span></span>
                <input id="case-title" name="title" type="text" .value=${draft.title || ''} placeholder="Rivera v. Acme Logistics, Inc." />
              </label>
              <div class="form-grid full" @change=${(event) => {
                if (event.target.name === 'caseId') {
                  court = { ...court, id: event.target.value };
                  controller.update();
                }
              }}>
                ${courtFields({ court, prefix: 'case' })}
              </div>
              <label class="field" for="case-judge"><span>Judge <span class="field__optional">(optional)</span></span>
                <input id="case-judge" name="judge" type="text" .value=${draft.judge || ''} />
              </label>
              <label class="field full" for="case-plaintiffs">Named plaintiffs, one per line
                <textarea id="case-plaintiffs" name="plaintiffs" rows="3" .value=${(draft.plaintiffs || []).map((party) => party.name).join('\n')}></textarea>
                <span class="field__hint">As they appear in the caption. Participants with the Plaintiff role are filled in.</span>
              </label>
              <label class="field full" for="case-defendants">Defendants, one per line
                <textarea id="case-defendants" name="defendants" rows="3" .value=${(draft.defendants || []).map((party) => party.name).join('\n')}></textarea>
              </label>
              ${existing ? html`
                <label class="checkbox-field full"><input type="checkbox" name="closed" .checked=${draft.status === 'closed'} /> This case is closed</label>
              ` : nothing}
            </div>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => controller.close('cancel')}>Cancel</button>
            <button class="button" type="submit">${existing ? 'Save case' : 'Add case'}</button>
          </footer>
        </form>
      `,
    });
    return dialog;
  };

  actions.addCaseFromFiling = async (id, { promotePlaintiffs = true } = {}) => {
    const filing = getFiling(id);
    const campaign = campaignFor(filing);
    if (!filing || !campaign) return;
    const proceeding = proceedingFromFiling(filing);
    await updateCampaign(campaign, { proceedings: [...campaignProceedings(campaign), proceeding] });
    updateFiling(id, (current) => ({ ...current, proceedingId: proceeding.id }), { history: ['Case added to the campaign', proceedingLabel(proceeding)] });
    if (promotePlaintiffs) {
      const ids = filing.plaintiffs.map((party) => party.participantId).filter(Boolean);
      for (const participantId of ids) {
        const participant = state.participantFilings.find((item) => item.id === participantId);
        if (participant && participant[PARTY_ROLE_KEY] !== 'plaintiff') {
          // eslint-disable-next-line no-await-in-loop
          await ctx.db.addRecord('participantFilings', { ...participant, [PARTY_ROLE_KEY]: 'plaintiff', updated_at: new Date().toISOString() });
        }
      }
      await ctx.refreshData();
      ctx.dataChanged();
    }
    notify.success({ title: 'Case added', description: `${proceedingLabel(proceeding)}. Later filings in this campaign can file in it.` });
  };

  /* Requirements: confirmations and waivers ---------------------------------- */

  actions.confirmRequirement = (id, requirement) => {
    const current = getFiling(id);
    const signing = requirement.id === 'signatures';
    if (signing && !mayAct(current, [CAPABILITIES.ATTORNEY_SIGN, CAPABILITIES.RECORD_APPROVAL], 'record the attorney’s signatures')) return;
    // In a shared campaign an attorney signs as themselves; recording that
    // someone else signed is a separate act, open to those who record approvals.
    const who = ctx.ui.permissions?.context(current?.campaign_id);
    const personalAllowed = signing && who?.shared && who.can(CAPABILITIES.ATTORNEY_SIGN);
    const recordAllowed = !signing || !who?.shared || who.can(CAPABILITIES.RECORD_APPROVAL) || !personalAllowed;
    let mode = personalAllowed ? 'personal' : 'recorded';
    let error = '';
    openDialog({
      size: 'sm',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const by = String(data.get('by') || '').trim();
          if (!by) {
            error = 'Say who checked it.';
            dialog.update();
            return;
          }
          if (mode !== 'personal') rememberReviewer(by);
          const note = String(data.get('note') || '').trim();
          const extra = signing && who?.shared
            ? (mode === 'personal' ? { kind: 'personal', signerId: who.me } : { kind: 'recorded', recordedById: who.me })
            : {};
          const saved = updateFiling(id, (filing) => ({
            ...filing,
            confirmations: {
              ...filing.confirmations,
              [requirement.id]: {
                at: new Date().toISOString(), by, note, ...extra,
                ...(requirement.id === 'parties-confirmed' ? { fingerprint: partiesFingerprint(filing) } : {}),
              },
            },
          }), { history: [signing && mode === 'personal' ? 'Signed by the attorney' : 'Confirmed', `${requirement.label} (${by})`], action: signing ? (mode === 'personal' ? 'sign as the filing attorney' : 'record the attorney’s signatures') : null });
          dialog.close(saved ? 'saved' : 'cancel');
        }}>
          ${dialogHeader(dialog, { title: requirement.label, description: requirement.detail })}
          <div class="dialog__body">
            ${error ? html`<p class="callout callout--error" role="alert">${error}</p>` : nothing}
            ${personalAllowed && recordAllowed ? html`
              <fieldset class="field">
                <legend class="field__label">Signature</legend>
                <label class="checkbox-field"><input type="radio" name="mode" .checked=${mode === 'personal'} @change=${() => { mode = 'personal'; dialog.update(); }} />
                  <span class="checkbox-field__text"><span>I signed as the filing attorney</span><span class="field__hint">Recorded as your own signature, ${who.name}.</span></span></label>
                <label class="checkbox-field"><input type="radio" name="mode" .checked=${mode === 'recorded'} @change=${() => { mode = 'recorded'; dialog.update(); }} />
                  <span class="checkbox-field__text"><span>Record that another attorney signed</span><span class="field__hint">Name who checked the signatures.</span></span></label>
              </fieldset>` : nothing}
            <label class="field" for="confirm-by">${mode === 'personal' ? 'Signed by' : 'Checked by'}
              <input id="confirm-by" name="by" type="text" autocomplete="name" .value=${mode === 'personal' ? who.name || reviewerName() : reviewerName()} required />
            </label>
            ${mode === 'personal'
              ? html`<p class="meta">Recorded as your own signature as the filing attorney.</p>`
              : signing && who?.shared ? html`<p class="meta">This records that the attorney signed; it is not your own signature.</p>` : nothing}
            <label class="field" for="confirm-note"><span>Note <span class="field__optional">(optional)</span></span>
              <textarea id="confirm-note" name="note" rows="2"></textarea>
            </label>
            ${mode === 'personal' ? nothing : html`<p class="meta">Recorded with today’s date and time.</p>`}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit">${signing && mode === 'personal' ? 'Sign' : 'Confirm'}</button>
          </footer>
        </form>
      `,
    });
  };

  actions.clearConfirmation = (id, requirementId) => updateFiling(id, (filing) => {
    const confirmations = { ...filing.confirmations };
    delete confirmations[requirementId];
    return { ...filing, confirmations };
  }, { history: ['Confirmation withdrawn', requirementId] });

  actions.waiveRequirement = async (id, requirement) => {
    const reason = await textDialog({
      title: `Mark “${requirement.label}” as not needed`,
      description: 'Say why, so whoever files it can see the decision.',
      label: 'Reason',
      confirmLabel: 'Mark not needed',
      multiline: true,
    });
    if (!reason) return;
    updateFiling(id, (filing) => ({ ...filing, waived: { ...filing.waived, [requirement.id]: { at: new Date().toISOString(), reason, by: reviewerName() } } }), { history: ['Marked not needed', `${requirement.label}: ${reason}`] });
  };

  actions.unwaiveRequirement = (id, requirementId) => updateFiling(id, (filing) => {
    const waived = { ...filing.waived };
    delete waived[requirementId];
    return { ...filing, waived };
  });

  /* Package contents ------------------------------------------------------ */

  const addItem = (id, item, label) => updateFiling(id, (filing) => ({ ...filing, items: [...filing.items, { ...item, id: crypto.randomUUID(), addedAt: new Date().toISOString() }] }), { history: ['Added to the package', label] });

  actions.removeItem = (id, itemId) => {
    const filing = getFiling(id);
    const item = filing?.items.find((entry) => entry.id === itemId);
    if (!item) return;
    updateFiling(id, (current) => ({ ...current, items: current.items.filter((entry) => entry.id !== itemId) }), { history: ['Removed from the package', itemLabel(item, filing.items)] });
  };

  actions.updateItem = (id, itemId, patch) => updateFiling(id, (filing) => ({ ...filing, items: filing.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)) }));

  /** Moves an item before or after its neighbour with the same role. */
  actions.moveItem = (id, itemId, direction) => updateFiling(id, (filing) => {
    const ordered = orderedItems(filing.items);
    const index = ordered.findIndex((item) => item.id === itemId);
    const target = index + (direction < 0 ? -1 : 1);
    if (index < 0 || target < 0 || target >= ordered.length || ordered[target].role !== ordered[index].role) return null;
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    return { ...filing, items: ordered };
  });

  actions.addDocumentToFiling = (id, { role = 'attachment', forParty = '' } = {}) => {
    const filing = getFiling(id);
    if (!filing) return;
    const documents = documentBridge.list(filing.campaign_id);
    const used = new Set(filing.items.filter((item) => item.source === 'document').map((item) => item.documentId));
    let selectedRole = role;
    openDialog({
      size: 'md',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const documentId = String(data.get('documentId') || '');
          const chosenRole = String(data.get('role') || selectedRole);
          if (!documentId) return;
          const document = documents.find((entry) => entry.id === documentId);
          if (chosenRole === 'main' && filing.items.some((item) => item.role === 'main')) {
            updateFiling(id, (current) => ({ ...current, items: current.items.map((item) => (item.role === 'main' ? { ...item, role: 'attachment' } : item)) }));
          }
          addItem(id, { role: chosenRole, source: 'document', documentId, forParty: String(data.get('forParty') || forParty || '') }, `${roleLabel(chosenRole)}: ${document?.title || 'document'}`);
          dialog.close('added');
        }}>
          ${dialogHeader(dialog, { title: 'Add from Documents', description: 'The version filed is the document’s Review render. The document itself is not changed.' })}
          <div class="dialog__body form-grid">
            <label class="field full" for="add-document-role">Part of the package
              <select id="add-document-role" name="role" @change=${(event) => { selectedRole = event.currentTarget.value; dialog.update(); }}>
                ${DOCUMENT_ROLES.map((entry) => html`<option value=${entry.id} ?selected=${entry.id === selectedRole}>${entry.label}</option>`)}
              </select>
            </label>
            ${selectedRole === 'summons' && filing.defendants.length ? html`
              <label class="field full" for="add-document-party">For defendant
                <select id="add-document-party" name="forParty">
                  ${filing.defendants.map((party) => html`<option value=${party.name} ?selected=${party.name === forParty}>${party.name}</option>`)}
                </select>
              </label>
            ` : nothing}
            <fieldset class="field full doc-picker">
              <legend>Document</legend>
              ${documents.length ? documents.map((document) => html`
                <label class="choice">
                  <input type="radio" name="documentId" value=${document.id} ?disabled=${used.has(document.id)} required />
                  <span><strong>${document.title || 'Untitled document'}</strong>
                    <span class="field__hint">${[document.submissionType, document.completedAt ? 'Ready' : document.status === 'review' ? 'In review' : 'Draft', used.has(document.id) ? 'Already in this package' : ''].filter(Boolean).join(' · ')}</span></span>
                </label>
              `) : html`<p class="meta">No documents in this campaign yet. Create one instead.</p>`}
            </fieldset>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary dialog__footer-start" type="button" @click=${() => { dialog.close('create'); actions.createDocumentForFiling(id, { role: selectedRole }); }}>Create a new document…</button>
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit" ?disabled=${!documents.length}>Add</button>
          </footer>
        </form>
      `,
    });
  };

  const DEFAULT_TITLES = {
    main: (filing) => filingTypeFor(filing.filingType).label,
    cover_sheet: () => 'Civil cover sheet',
    declaration: () => 'Declaration',
    proposed_order: () => '[Proposed] Order',
    fee_waiver: () => 'Application to proceed without prepaying fees',
    exhibit: () => 'Exhibit',
    attachment: () => 'Attachment',
    summons: () => 'Summons in a civil action',
  };

  actions.createDocumentForFiling = async (id, { role = 'main' } = {}) => {
    const filing = getFiling(id);
    if (!filing) return;
    const title = await textDialog({
      title: `Create ${roleLabel(role).toLowerCase()} in Documents`,
      description: 'It opens in the document editor, where you can start from a template, a RECAP filing or a blank page. Back returns you here.',
      label: 'Document title',
      value: `${DEFAULT_TITLES[role]?.(filing) || 'Document'}`,
      confirmLabel: 'Create and open',
    });
    if (!title) return;
    const record = documentBridge.create({
      title,
      date: filing.dueDate || '',
      time: filing.dueTime || '',
      hard: filing.dueHard,
      submissionType: role === 'main' ? filingTypeFor(filing.filingType).documentType : role === 'declaration' ? 'Affidavit' : 'Other',
      description: `For the submission “${displayTitle(filing)}”.`,
      campaignId: filing.campaign_id,
    });
    if (role === 'main' && filing.items.some((item) => item.role === 'main')) {
      updateFiling(id, (current) => ({ ...current, items: current.items.map((item) => (item.role === 'main' ? { ...item, role: 'attachment' } : item)) }));
    }
    addItem(id, { role, source: 'document', documentId: record.id }, `${roleLabel(role)}: ${title}`);
    documentBridge.open(record.id, { returnTo: returnTo(filing, 'documents') });
  };

  actions.openFilingDocument = (id, documentId, step = 'documents') => {
    const filing = getFiling(id);
    if (!filing) return;
    documentBridge.open(documentId, { returnTo: returnTo(filing, step) });
  };

  actions.attachFileToFiling = (id, { role = 'exhibit' } = {}) => {
    const filing = getFiling(id);
    if (!filing) return;
    const files = state.assets.filter((asset) => asset.campaign_id === filing.campaign_id);
    const used = new Set(filing.items.filter((item) => item.source === 'asset').map((item) => item.assetId));
    const names = new Map(state.participantFilings.map((participant) => [participant.id, participant.full_legal_name]));
    let selectedRole = role;
    let uploading = false;
    openDialog({
      size: 'md',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const chosenRole = String(data.get('role') || selectedRole);
          const upload = data.get('upload');
          let assetId = String(data.get('assetId') || '');
          let label = '';
          if (upload instanceof File && upload.size) {
            uploading = true;
            dialog.update();
            const asset = {
              id: crypto.randomUUID(),
              filename: upload.name,
              title: upload.name.replace(/\.[^.]+$/, ''),
              size: upload.size,
              type: upload.type || 'unknown',
              uploadedAt: new Date().toISOString(),
              campaign_id: filing.campaign_id,
              participant_id: null,
              filingId: filing.id,
              file: upload,
            };
            try {
              await ctx.db.addRecord('assets', asset);
              await ctx.refreshData();
            } catch (error) {
              uploading = false;
              dialog.update();
              notify.error({ title: 'File not saved', description: error.message });
              return;
            }
            assetId = asset.id;
            label = asset.filename;
          }
          if (!assetId) return;
          label = label || files.find((asset) => asset.id === assetId)?.filename || 'file';
          addItem(id, { role: chosenRole, source: 'asset', assetId }, `${roleLabel(chosenRole)}: ${label}`);
          dialog.close('added');
        }}>
          ${dialogHeader(dialog, { title: 'Attach a file', description: 'A completed form (such as a cover sheet), an exhibit or any other attachment. Uploaded files are also kept with the campaign’s evidence.' })}
          <div class="dialog__body form-grid">
            <label class="field full" for="attach-role">Part of the package
              <select id="attach-role" name="role" @change=${(event) => { selectedRole = event.currentTarget.value; }}>
                ${DOCUMENT_ROLES.map((entry) => html`<option value=${entry.id} ?selected=${entry.id === selectedRole}>${entry.label}</option>`)}
              </select>
            </label>
            <label class="field full" for="attach-upload">Upload a file
              <input id="attach-upload" name="upload" type="file" accept=".pdf,application/pdf,image/*,.doc,.docx" />
              <span class="field__hint">Courts generally accept PDF.</span>
            </label>
            ${files.length ? html`
              <fieldset class="field full doc-picker">
                <legend>Or choose from the campaign’s evidence</legend>
                ${files.map((asset) => html`
                  <label class="choice">
                    <input type="radio" name="assetId" value=${asset.id} ?disabled=${used.has(asset.id)} />
                    <span><strong>${asset.title || asset.filename}</strong>
                      <span class="field__hint">${[asset.filename, names.get(asset.participant_id), asset.file instanceof Blob ? '' : 'File not on this device', used.has(asset.id) ? 'Already attached' : ''].filter(Boolean).join(' · ')}</span></span>
                  </label>
                `)}
              </fieldset>
            ` : nothing}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit" ?disabled=${uploading}>${uploading ? 'Saving…' : 'Attach'}</button>
          </footer>
        </form>
      `,
    });
  };

  /** One proposed summons per defendant, drafted as documents in Documents. */
  actions.prepareSummonses = (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    if (!filing.defendants.length) {
      notify.info({ title: 'Name the defendants first', description: 'A summons is prepared for each defendant.' });
      return;
    }
    const covered = new Set(filing.items.filter((item) => item.role === 'summons').map((item) => item.forParty));
    const missing = filing.defendants.filter((party) => !covered.has(party.name));
    if (!missing.length) {
      notify.info({ title: 'Every defendant has a summons' });
      return;
    }
    const court = resolveCourt(filing.court);
    const created = missing.map((defendant) => {
      const record = documentBridge.create({
        title: `Summons: ${defendant.name}`,
        submissionType: 'Other',
        description: `Proposed summons for the submission “${displayTitle(filing)}”.`,
        campaignId: filing.campaign_id,
        content: summonsContent({ court, filing, defendant }),
      });
      return { role: 'summons', source: 'document', documentId: record.id, forParty: defendant.name, id: crypto.randomUUID(), addedAt: new Date().toISOString() };
    });
    updateFiling(id, (current) => ({ ...current, items: [...current.items, ...created] }), { history: ['Summonses prepared', missing.map((party) => party.name).join('; ')] });
    notify.success({
      title: `${pluralize(created.length, 'summons', 'summonses')} prepared`,
      description: 'Each is a document in Documents. Check the details and move each to Review before filing.',
    });
  };

  /* Approval and payment ---------------------------------------------------- */

  actions.recordApproval = (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    if (!mayAct(filing, [CAPABILITIES.ATTORNEY_APPROVE, CAPABILITIES.RECORD_APPROVAL], 'record attorney approval')) return;
    // In a shared campaign, approving as the attorney yourself and recording
    // another attorney's approval are different acts with different authority.
    const who = ctx.ui.permissions?.context(filing.campaign_id);
    const personalAllowed = Boolean(who?.shared && who.can(CAPABILITIES.ATTORNEY_APPROVE));
    const recordAllowed = !who?.shared || who.can(CAPABILITIES.RECORD_APPROVAL) || !personalAllowed;
    let mode = personalAllowed ? 'personal' : 'recorded';
    let error = '';
    openDialog({
      size: 'sm',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const attorneyName = mode === 'personal' ? (String(data.get('attorneyName') || '').trim() || who.name) : String(data.get('attorneyName') || '').trim();
          if (!attorneyName) {
            error = 'Name the approving attorney.';
            dialog.update();
            return;
          }
          const current = getFiling(id);
          const { context } = filingProgress(current);
          const by = who?.shared
            ? (mode === 'personal' ? { kind: 'personal', approverId: who.me } : { kind: 'recorded', recordedById: who.me, recordedBy: who.name })
            : {};
          const saved = updateFiling(id, (entry) => ({
            ...entry,
            approval: {
              attorneyName,
              barNumber: String(data.get('barNumber') || '').trim(),
              approvedAt: fromLocalDateTime(data.get('approvedAt')),
              note: String(data.get('note') || '').trim(),
              fingerprint: packageFingerprint(entry, context),
              recordedAt: new Date().toISOString(),
              ...by,
            },
          }), { history: [mode === 'personal' && who?.shared ? 'Approved by the attorney' : 'Attorney approval recorded', attorneyName], action: mode === 'personal' ? 'give attorney approval' : 'record attorney approval' });
          dialog.close(saved ? 'saved' : 'cancel');
        }}>
          ${dialogHeader(dialog, {
            title: mode === 'personal' ? 'Approve as the attorney' : 'Record attorney approval',
            description: 'An attorney authorised to file in this court approves the package as it now stands. If a document changes afterwards, approval has to be recorded again.',
          })}
          <div class="dialog__body form-grid">
            ${error ? html`<p class="callout callout--error full" role="alert">${error}</p>` : nothing}
            ${personalAllowed && recordAllowed ? html`
              <fieldset class="field full">
                <legend class="field__label">Approval</legend>
                <label class="checkbox-field"><input type="radio" name="mode" .checked=${mode === 'personal'} @change=${() => { mode = 'personal'; dialog.update(); }} />
                  <span class="checkbox-field__text"><span>I approve this package as the attorney</span><span class="field__hint">Your own attorney approval, ${who.name}.</span></span></label>
                <label class="checkbox-field"><input type="radio" name="mode" .checked=${mode === 'recorded'} @change=${() => { mode = 'recorded'; dialog.update(); }} />
                  <span class="checkbox-field__text"><span>Record another attorney’s approval</span><span class="field__hint">For an approval given outside ClassAct.</span></span></label>
              </fieldset>` : nothing}
            ${who?.shared && mode === 'recorded' ? html`<p class="meta full">You are recording an approval the attorney gave; it is not your own approval or signature.</p>` : nothing}
            <label class="field" for="approval-name">Attorney
              <input id="approval-name" name="attorneyName" type="text" required
                .value=${mode === 'personal' ? (filing.approval?.approverId === who?.me && filing.approval?.attorneyName) || who.name : (filing.approval?.kind === 'personal' ? '' : filing.approval?.attorneyName || '')} />
            </label>
            <label class="field" for="approval-bar"><span>Bar number <span class="field__optional">(optional)</span></span>
              <input id="approval-bar" name="barNumber" type="text" class="mono" .value=${filing.approval?.barNumber || ''} />
            </label>
            <label class="field full" for="approval-at">Approved
              <input id="approval-at" name="approvedAt" type="datetime-local" .value=${localDateTimeValue()} />
            </label>
            <label class="field full" for="approval-note"><span>Note <span class="field__optional">(optional)</span></span>
              <textarea id="approval-note" name="note" rows="2"></textarea>
            </label>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit">${mode === 'personal' && who?.shared ? 'Approve' : 'Record approval'}</button>
          </footer>
        </form>
      `,
    });
  };

  actions.clearApproval = (id) => updateFiling(id, (filing) => ({ ...filing, approval: null }), { history: ['Attorney approval withdrawn'], action: 'withdraw the attorney’s approval' });

  actions.setFee = (id, patch) => updateFiling(id, (filing) => {
    const fee = { ...filing.fee, ...patch };
    if (patch.method && patch.method !== filing.fee.method) fee.arrangedAt = null;
    return { ...filing, fee };
  });

  actions.markFeeArranged = (id, arranged) => updateFiling(id, (filing) => ({ ...filing, fee: { ...filing.fee, arrangedAt: arranged ? new Date().toISOString() : null } }), {
    history: arranged ? ['Filing fee arranged', FEE_METHODS.find((method) => method.id === getFiling(id)?.fee.method)?.label || ''] : ['Filing fee marked not arranged'],
  });

  /* Filing ------------------------------------------------------------- */

  // The PDF of one document in a submission: its version to file, with the
  // filing attorney and the part it plays in the metadata.
  async function filingDocumentPdf(filing, entry) {
    const type = filingTypeFor(filing.filingType).label;
    return documentBridge.pdf(entry.documentId, {
      renderId: entry.version?.renderId,
      author: filing.approval?.attorneyName || '',
      subject: entry.role === 'main' ? type : `${entry.label} · ${type}`,
    });
  }

  actions.downloadPackage = async (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    const { context, requirements } = filingProgress(filing);
    const entries = packageEntries(filing, context);
    if (!entries.length) {
      notify.info({ title: 'The package is empty', description: 'Add the main document first.' });
      return;
    }
    const preparedAt = new Date();
    const documentCount = entries.filter((entry) => entry.kind === 'document').length;
    if (documentCount) notify.info({ title: 'Preparing the filing package', description: `Writing ${pluralize(documentCount, 'PDF')}…` });
    try {
      const files = [];
      for (const entry of entries) {
        if (entry.kind === 'document') {
          try {
            // eslint-disable-next-line no-await-in-loop
            const pdf = await filingDocumentPdf(filing, entry);
            if (pdf) {
              files.push({ name: entry.fileName, data: pdf.bytes, date: preparedAt });
              entry.output = { pages: pdf.pageCount, bytes: pdf.bytes.length, notes: pdfProblemNotes(pdf.problems) };
            } else entry.kind = 'missing';
          } catch (error) {
            console.error('Could not write a PDF for the filing package.', error);
            entry.kind = 'missing';
            entry.missingReason = `The PDF could not be written (${error.message || 'unknown error'}).`;
          }
        } else if (entry.kind === 'file') {
          const asset = state.assets.find((item) => item.id === entry.assetId);
          if (asset?.file instanceof Blob) {
            // eslint-disable-next-line no-await-in-loop
            const data = new Uint8Array(await asset.file.arrayBuffer());
            files.push({ name: entry.fileName, data, date: preparedAt });
            entry.output = { bytes: data.length };
          } else entry.kind = 'missing';
        }
      }
      const sheet = filingSheet(filing, { court: context.court, entries, requirements, proceeding: context.proceeding, preparedAt: preparedAt.toISOString() });
      if (!files.length) {
        const first = sheet.files[0];
        notify.error({ title: 'Package not prepared', description: `${first.title}. ${first.missingReason}` });
        return;
      }
      files.unshift({ name: FILING_INSTRUCTIONS_FILE, data: filingInstructionsHtml(sheet), date: preparedAt });
      const fileName = `filing-package-${slugify(displayTitle(filing), 'submission')}-${dateKey(preparedAt)}.zip`;
      download(new Blob([createZip(files)], { type: 'application/zip' }), fileName);
      updateFiling(id, (current) => ({
        ...current,
        package: { preparedAt: preparedAt.toISOString(), fingerprint: packageFingerprint(current, context), fileName },
      }), { history: ['Filing package prepared', `${fileName} · ${pluralize(files.length - 1, 'file')} to file`] });
      const missing = entries.filter((entry) => entry.kind === 'missing').length;
      const warnings = entries.filter((entry) => entry.output?.notes?.some((note) => note.level === 'warning')).length;
      if (missing) notify.warning({ title: 'Package downloaded with gaps', description: `${pluralize(missing, 'part')} ${missing === 1 ? 'is' : 'are'} missing; the filing instructions in the package list ${missing === 1 ? 'it' : 'them'}.` });
      else if (warnings) notify.warning({ title: 'Filing package downloaded', description: `Check the notes on ${pluralize(warnings, 'document')} in ${FILING_INSTRUCTIONS_FILE}.` });
      else notify.success({ title: 'Filing package downloaded', description: `Upload the numbered PDFs in order; ${FILING_INSTRUCTIONS_FILE} says how. It is not filed.` });
    } catch (error) {
      console.error('Could not prepare the filing package.', error);
      notify.error({ title: 'Package not prepared', description: error.message || 'Something went wrong while building it.' });
    }
  };

  /** One document of a submission as the PDF the package holds. */
  actions.downloadFilingDocumentPdf = async (id, documentId) => {
    const filing = getFiling(id);
    if (!filing) return;
    const { context } = filingProgress(filing);
    const entry = packageEntries(filing, context).find((candidate) => candidate.documentId === documentId && candidate.kind === 'document');
    if (!entry) {
      notify.warning({ title: 'No version to file yet', description: 'Move the document to Review first.' });
      return;
    }
    try {
      const pdf = await filingDocumentPdf(filing, entry);
      if (!pdf) {
        notify.warning({ title: 'No version to file yet', description: 'Move the document to Review first.' });
        return;
      }
      download(new Blob([pdf.bytes], { type: 'application/pdf' }), entry.fileName);
      const warning = pdfProblemNotes(pdf.problems).find((note) => note.level === 'warning');
      if (warning) notify.warning({ title: 'PDF downloaded with a problem', description: warning.text });
    } catch (error) {
      console.error('Could not write the PDF.', error);
      notify.error({ title: 'PDF not written', description: error.message || 'Something went wrong while writing it.' });
    }
  };

  /** Opening the court's site is noted, but it never records a filing. */
  actions.openEfiling = (id, url) => {
    window.open(url, '_blank', 'noopener');
    updateFiling(id, (filing) => ({ ...filing, efilingOpenedAt: new Date().toISOString() }));
  };

  actions.recordSubmission = (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    if (!mayAct(filing, [CAPABILITIES.RECORD_FILING], 'record filing with the court')) return;
    const { summary, requirements, context } = filingProgress(filing);
    const open = requirements.filter((entry) => entry.level === 'required' && !isDone(entry) && entry.step !== 'file');
    let saving = false;
    openDialog({
      size: 'md',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          saving = true;
          dialog.update();
          const submittedBy = String(data.get('submittedBy') || '').trim();
          // Checked again before anything is written (frozen copies included):
          // permissions may have changed while the dialog was open.
          if (!mayAct(getFiling(id), [CAPABILITIES.RECORD_FILING], 'record filing with the court')) {
            dialog.close('cancel');
            return;
          }
          rememberReviewer(submittedBy);
          const filedVersions = await freezeFiledVersions(getFiling(id), context);
          const saved = updateFiling(id, (current) => markSubmitted(current, {
            submittedAt: fromLocalDateTime(data.get('submittedAt')),
            submittedBy,
            method: String(data.get('method') || 'efiling'),
            note: String(data.get('note') || '').trim(),
            filedVersions,
          }), { action: 'record filing with the court' });
          dialog.close(saved ? 'saved' : 'cancel');
          // A refused change stays where it was: no next step, no success message.
          if (!saved) return;
          ui.navigate(returnTo(saved, 'track'));
          notify.success({ title: 'Submission recorded', description: 'Record the court’s confirmation when it arrives.' });
        }}>
          ${dialogHeader(dialog, {
            title: 'Record the submission',
            description: 'Only record this once the filing has been submitted to the court. ClassAct does not file it for you.',
          })}
          <div class="dialog__body form-grid">
            ${!summary.readyToFile ? html`
              <div class="callout callout--warning full" role="note">
                <p><strong>${pluralize(open.length, 'required item')} still open.</strong> You can record the submission anyway; the open items stay in its record.</p>
                <ul class="compact-list">${open.slice(0, 5).map((entry) => html`<li>${entry.group ? `${entry.group}: ` : ''}${entry.label}</li>`)}</ul>
              </div>
            ` : nothing}
            <label class="field" for="submitted-at">Submitted
              <input id="submitted-at" name="submittedAt" type="datetime-local" .value=${localDateTimeValue()} required />
            </label>
            <label class="field" for="submitted-method">How
              <select id="submitted-method" name="method">
                ${SUBMISSION_METHODS.map((method) => html`<option value=${method.id}>${method.label}</option>`)}
              </select>
            </label>
            <label class="field full" for="submitted-by">Submitted by
              <input id="submitted-by" name="submittedBy" type="text" .value=${reviewerName()} />
            </label>
            <label class="field full" for="submitted-note"><span>Note <span class="field__optional">(optional)</span></span>
              <textarea id="submitted-note" name="note" rows="2" placeholder="e.g. filed as one entry with three attachments"></textarea>
            </label>
            <p class="meta full">A copy of each document’s version to file is kept with the record.</p>
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit" ?disabled=${saving}>${saving ? 'Recording…' : 'Record submission'}</button>
          </footer>
        </form>
      `,
    });
  };

  actions.recordConfirmation = (id) => {
    const filing = getFiling(id);
    if (!filing) return;
    if (!mayAct(filing, [CAPABILITIES.RECORD_FILING], 'record the court’s confirmation')) return;
    const isNew = filing.caseMode === 'new';
    const campaign = campaignFor(filing);
    const caseKnown = (number) => campaignProceedings(campaign).some((proceeding) => proceeding.caseNumber && proceeding.caseNumber === number);
    let error = '';
    openDialog({
      size: 'md',
      content: (dialog) => html`
        <form class="dialog__form" @submit=${async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const caseNumber = String(data.get('caseNumber') || '').trim();
          if (isNew && !caseNumber) {
            error = 'Add the case number the court assigned.';
            dialog.update();
            return;
          }
          const saved = updateFiling(id, (current) => recordConfirmation(current, {
            filedDate: String(data.get('filedDate') || ''),
            caseNumber,
            docketEntry: String(data.get('docketEntry') || '').trim(),
            receipt: String(data.get('receipt') || '').trim(),
            note: String(data.get('note') || '').trim(),
          }), { action: 'record the court’s confirmation' });
          dialog.close(saved ? 'saved' : 'cancel');
          if (!saved) return;
          if (isNew && data.get('addCase') && !caseKnown(caseNumber)) await actions.addCaseFromFiling(id, { promotePlaintiffs: Boolean(data.get('promote')) });
          notify.success({ title: 'Filing confirmed', description: 'Follow-up actions and deadlines are in Track.' });
        }}>
          ${dialogHeader(dialog, { title: 'Record the court’s confirmation', description: 'From the notice of electronic filing, the receipt or the docket.' })}
          <div class="dialog__body form-grid">
            ${error ? html`<p class="callout callout--error full" role="alert">${error}</p>` : nothing}
            <label class="field" for="confirm-filed">Filed on
              <input id="confirm-filed" name="filedDate" type="date" .value=${dateKey(filing.submission?.submittedAt || new Date())} required />
            </label>
            <label class="field" for="confirm-case">${isNew ? 'Case number assigned' : 'Case number'}
              <input id="confirm-case" name="caseNumber" type="text" class="mono" .value=${filing.caseNumber || ''} ?required=${isNew} placeholder="e.g. 3:26-cv-01234" />
            </label>
            <label class="field" for="confirm-docket"><span>Docket entry (ECF No.) <span class="field__optional">(optional)</span></span>
              <input id="confirm-docket" name="docketEntry" type="text" class="mono" />
            </label>
            <label class="field" for="confirm-receipt"><span>Receipt or NEF number <span class="field__optional">(optional)</span></span>
              <input id="confirm-receipt" name="receipt" type="text" class="mono" />
            </label>
            <label class="field full" for="confirm-note"><span>Note <span class="field__optional">(optional)</span></span>
              <textarea id="confirm-note" name="note" rows="2"></textarea>
            </label>
            ${isNew ? html`
              <label class="checkbox-field full"><input type="checkbox" name="addCase" checked />
                <span class="checkbox-field__text"><span>Add the new case to this campaign</span><span class="field__hint">Later filings can then file in it, with these named parties.</span></span></label>
              <label class="checkbox-field full"><input type="checkbox" name="promote" checked />
                <span class="checkbox-field__text"><span>Mark the named plaintiffs as Plaintiffs</span><span class="field__hint">Participants named as plaintiffs change from Proposed plaintiff to Plaintiff.</span></span></label>
            ` : nothing}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" type="button" @click=${() => dialog.close('cancel')}>Cancel</button>
            <button class="button" type="submit">Record confirmation</button>
          </footer>
        </form>
      `,
    });
  };

  actions.markReturned = async (id) => {
    if (!mayAct(getFiling(id), [CAPABILITIES.RECORD_FILING], 'record that the court returned the filing')) return;
    const reason = await textDialog({
      title: 'Returned by the court',
      description: 'The clerk rejected the filing or asked for corrections. It goes back into preparation.',
      label: 'What the court said',
      multiline: true,
      confirmLabel: 'Record',
    });
    if (reason === null) return;
    updateFiling(id, (filing) => markRejected(filing, { reason }), { action: 'record that the court returned the filing' });
  };

  actions.reopenFiling = (id) => updateFiling(id, (filing) => reopenPreparation(filing), { action: 'reopen a filed submission' });

  /* Tracking --------------------------------------------------------------- */

  actions.addFilingTask = (id, task) => updateFiling(id, (filing) => addTask(filing, task));
  actions.addSuggestedTask = (id, source) => {
    const filing = getFiling(id);
    const suggestion = suggestedTasks(filing).find((entry) => entry.source === source);
    if (suggestion) updateFiling(id, (current) => addTask(current, suggestion));
  };
  actions.toggleFilingTask = (id, taskId) => updateFiling(id, (filing) => {
    const task = filing.tasks.find((entry) => entry.id === taskId);
    const next = { ...filing, tasks: filing.tasks.map((entry) => (entry.id === taskId ? { ...entry, done: !entry.done, doneAt: entry.done ? null : new Date().toISOString() } : entry)) };
    return task ? withHistory(next, task.done ? 'Action reopened' : 'Action done', task.label) : next;
  });
  actions.removeFilingTask = (id, taskId) => updateFiling(id, (filing) => ({ ...filing, tasks: filing.tasks.filter((task) => task.id !== taskId) }));

  actions.downloadFiledVersion = async (id, version) => {
    try {
      const record = await ctx.db.getRecord('filedDocuments', version.snapshotKey);
      if (!record?.html && !record?.pdf) {
        notify.warning({ title: 'Filed copy not found', description: 'It may have been removed with browser data.' });
        return;
      }
      // Copies kept before ClassAct wrote PDFs hold only the print page.
      if (record.pdf) download(new Blob([record.pdf], { type: 'application/pdf' }), `${slugify(`${version.label} ${version.title}`)}-as-filed.pdf`);
      else download(new Blob([record.html], { type: 'text/html' }), `${slugify(`${version.label} ${version.title}`)}-as-filed.html`);
    } catch (error) {
      notify.error({ title: 'Couldn’t open the filed copy', description: error.message });
    }
  };

  /* Filed copies ------------------------------------------------------------ */

  async function freezeFiledVersions(filing, context) {
    const versions = [];
    const items = orderedItems(filing.items);
    for (const item of items) {
      const base = { itemId: item.id, role: item.role, label: itemLabel(item, items), source: item.source };
      if (item.source === 'document') {
        const facts = context.documents.get(item.documentId);
        const version = facts?.finalVersion;
        const entry = { ...base, documentId: item.documentId, title: facts?.title || 'Document', renderId: version?.renderId || null, renderCreatedAt: version?.createdAt || null, snapshotKey: null };
        if (version) {
          try {
            // eslint-disable-next-line no-await-in-loop
            const page = await documentBridge.printHtml(item.documentId, { renderId: version.renderId });
            if (page) {
              // The PDF as the package has it: the same version gives the
              // same file, so this is the copy that was uploaded.
              let pdf = null;
              try {
                // eslint-disable-next-line no-await-in-loop
                const written = await documentBridge.pdf(item.documentId, {
                  renderId: version.renderId,
                  author: filing.approval?.attorneyName || '',
                  subject: item.role === 'main' ? filingTypeFor(filing.filingType).label : `${base.label} · ${filingTypeFor(filing.filingType).label}`,
                });
                pdf = written?.bytes || null;
              } catch (error) {
                console.warn('Could not keep the PDF of a filed document.', error);
              }
              entry.snapshotKey = `${filing.id}:${item.id}:${version.renderId}`;
              // eslint-disable-next-line no-await-in-loop
              await ctx.db.addRecord('filedDocuments', { id: entry.snapshotKey, filingId: filing.id, campaign_id: filing.campaign_id, documentId: item.documentId, renderId: version.renderId, title: entry.title, html: page, pdf, frozenAt: new Date().toISOString() });
            }
          } catch (error) {
            console.warn('Could not keep a copy of a filed document.', error);
          }
        }
        versions.push(entry);
      } else {
        const asset = context.assets.get(item.assetId);
        versions.push({ ...base, assetId: item.assetId, title: asset?.title || 'File', filename: asset?.filename || '' });
      }
    }
    return versions;
  }

  function deleteFiledCopies(filings) {
    const keys = filings.flatMap((filing) => filing.filedVersions.map((version) => version.snapshotKey).filter(Boolean));
    if (keys.length) ctx.db.deleteRecords('filedDocuments', keys).catch((error) => console.warn('Could not remove filed copies.', error));
  }

  /** Called when a campaign is deleted. */
  actions.forgetCampaignFilings = (campaignId) => {
    const removed = state.filings.filter((filing) => filing.campaign_id === campaignId);
    if (!removed.length) return;
    state.filings = state.filings.filter((filing) => filing.campaign_id !== campaignId);
    saveFilings();
    deleteFiledCopies(removed);
  };

  /** Adds a case bundle's submissions; returns how many were skipped as duplicates. */
  actions.importFilings = (filings) => {
    const existing = new Set(state.filings.map((filing) => filing.id));
    const incoming = (Array.isArray(filings) ? filings : []).map(normalizeFiling).filter(Boolean);
    const fresh = incoming.filter((filing) => !existing.has(filing.id));
    state.filings = [...state.filings, ...fresh];
    saveFilings();
    return incoming.length - fresh.length;
  };
}

/* Generated documents ---------------------------------------------------------- */

const para = (text, attrs = {}) => ({ type: 'paragraph', attrs: { id: crypto.randomUUID(), ...attrs }, ...(text ? { content: [{ type: 'text', text }] } : {}) });
const heading = (text, attrs = {}) => ({ type: 'heading', attrs: { id: crypto.randomUUID(), level: 2, textAlign: 'center', ...attrs }, content: [{ type: 'text', text }] });

/**
 * A proposed summons for one defendant. For a U.S. district court it
 * follows form AO 440 (Summons in a Civil Action); elsewhere it is a
 * starting point to be replaced by the court's own form.
 */
export function summonsContent({ court, filing, defendant }) {
  const plaintiffs = filing.plaintiffs.map((party) => party.name).join(', ') || '[Plaintiffs]';
  const defendants = filing.defendants.map((party) => party.name).join(', ') || defendant.name;
  const lines = court.headingLines?.length ? court.headingLines : [court.name || '[COURT]'];
  const federal = court.system === 'federal';
  return [
    ...lines.map((line) => heading(line)),
    ...(court.division ? [para(court.division, { textAlign: 'center' })] : []),
    para(''),
    para(`${plaintiffs}, Plaintiff${filing.plaintiffs.length === 1 ? '' : 's'},`),
    para('v.', { indent: 36 }),
    para(`${defendants}, Defendant${filing.defendants.length === 1 ? '' : 's'}.`),
    para(`Civil Action No. ${filing.caseNumber || '________________'}`),
    para(''),
    heading('SUMMONS IN A CIVIL ACTION'),
    para(`To: ${defendant.name}`),
    para('[Defendant’s address]', { indent: 36 }),
    ...(federal ? [
      para('A lawsuit has been filed against you.', { firstLineIndent: 36 }),
      para('Within 21 days after service of this summons on you (not counting the day you received it) — or 60 days if you are the United States or a United States agency, or an officer or employee of the United States described in Fed. R. Civ. P. 12 (a)(2) or (3) — you must serve on the plaintiff an answer to the attached complaint or a motion under Rule 12 of the Federal Rules of Civil Procedure. The answer or motion must be served on the plaintiff or plaintiff’s attorney, whose name and address are:', { firstLineIndent: 36 }),
      para('[Attorney name, firm and address]', { indent: 72 }),
      para('If you fail to respond, judgment by default will be entered against you for the relief demanded in the complaint. You also must file your answer or motion with the court.', { firstLineIndent: 36 }),
    ] : [
      para('[Use the court’s own summons form and wording. This page lists the parties and the defendant to be served.]'),
    ]),
    para(''),
    para('CLERK OF COURT', { indent: 252 }),
    para('Date: ______________', { indent: 252 }),
    para('______________________________', { indent: 252 }),
    para('Signature of Clerk or Deputy Clerk', { indent: 252 }),
  ];
}
