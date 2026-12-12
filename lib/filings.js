/**
 * Submissions: preparing, filing and tracking court filings.
 *
 * A submission (stored as a "filing" record, so it never collides with the
 * document records the editor has always called submissions) assembles
 * documents from Documents into a filing package and guides it through
 * court and case, documents, court rules, privacy review, approval and
 * payment, filing and tracking. It references documents by id and never
 * edits them; the version filed is the document's Review render.
 *
 * Requirements are worked out from the filing type, the court and whether
 * the filing opens a new case. Each is either checked automatically
 * (`kind: 'auto'`) or confirmed by a person (`kind: 'manual'`), and either
 * required or recommended. Anything can be marked not needed with a
 * reason, which keeps the workflow flexible without hiding the decision.
 *
 * Filing itself happens outside ClassAct. Opening the court's e-filing
 * site records nothing; a filing is "submitted" only when someone says so,
 * and "confirmed" only when the court's confirmation is recorded.
 *
 * Pure functions over plain objects: no DOM, no storage.
 */
import { courtLabel, findCourt, hasCourt, OTHER_COURT_ID, resolveCourt, safeHttpUrl } from './courts.js';

export const FILINGS_STORAGE_KEY = 'classact.filings';
export const FILING_SCHEMA_VERSION = 1;

/* Catalogues --------------------------------------------------------------- */

export const FILING_TYPES = Object.freeze([
  { id: 'complaint', label: 'Class action complaint', opensCase: true, documentType: 'Complaint' },
  { id: 'amended-complaint', label: 'Amended complaint', documentType: 'Amended complaint' },
  { id: 'motion', label: 'Motion', proposedOrder: true, documentType: 'Motion' },
  { id: 'class-certification', label: 'Motion for class certification', proposedOrder: true, documentType: 'Motion' },
  { id: 'settlement-approval', label: 'Motion for settlement approval', proposedOrder: true, documentType: 'Motion' },
  { id: 'opposition', label: 'Opposition', documentType: 'Opposition' },
  { id: 'reply', label: 'Reply', documentType: 'Reply' },
  { id: 'declaration', label: 'Declaration or affidavit', documentType: 'Affidavit' },
  { id: 'stipulation', label: 'Stipulation', proposedOrder: true, documentType: 'Other' },
  { id: 'notice', label: 'Notice', documentType: 'Other' },
  { id: 'other', label: 'Other filing', documentType: 'Other' },
].map((type) => Object.freeze(type)));

export function filingTypeFor(id) {
  return FILING_TYPES.find((type) => type.id === id) || FILING_TYPES[FILING_TYPES.length - 1];
}

/** How the parts of a filing package are described, in filing order. */
export const DOCUMENT_ROLES = Object.freeze([
  { id: 'main', label: 'Main document', plural: 'Main document' },
  { id: 'cover_sheet', label: 'Civil cover sheet', plural: 'Cover sheet' },
  { id: 'summons', label: 'Proposed summons', plural: 'Proposed summonses' },
  { id: 'declaration', label: 'Declaration', plural: 'Declarations' },
  { id: 'exhibit', label: 'Exhibit', plural: 'Exhibits' },
  { id: 'proposed_order', label: 'Proposed order', plural: 'Proposed orders' },
  { id: 'fee_waiver', label: 'Fee-waiver application', plural: 'Fee-waiver application' },
  { id: 'attachment', label: 'Attachment', plural: 'Other attachments' },
].map((role) => Object.freeze(role)));
const ROLE_RANK = new Map(DOCUMENT_ROLES.map((role, index) => [role.id, index]));
export const roleLabel = (id) => DOCUMENT_ROLES.find((role) => role.id === id)?.label || 'Attachment';

export const STEPS = Object.freeze([
  { id: 'case', label: 'Court and case', short: 'Case' },
  { id: 'documents', label: 'Documents', short: 'Documents' },
  { id: 'rules', label: 'Court rules', short: 'Rules' },
  { id: 'privacy', label: 'Privacy and redaction', short: 'Privacy' },
  { id: 'approval', label: 'Approval and payment', short: 'Approval' },
  { id: 'file', label: 'File', short: 'File' },
  { id: 'track', label: 'Track', short: 'Track' },
].map((step) => Object.freeze(step)));
export const STEP_IDS = STEPS.map((step) => step.id);

export const STATUS_LABELS = Object.freeze({
  preparing: 'Preparing',
  ready: 'Ready to file',
  submitted: 'Submitted',
  confirmed: 'Confirmed',
  rejected: 'Returned by court',
});
const STATUSES = new Set(['preparing', 'submitted', 'confirmed', 'rejected']);

/** Participant roles in the case, kept on the participant record as `party_role`. */
export const PARTY_ROLE_KEY = 'party_role';
export const PARTY_ROLES = Object.freeze([
  { id: 'proposed_plaintiff', label: 'Proposed plaintiff' },
  { id: 'plaintiff', label: 'Plaintiff' },
]);
export const partyRoleLabel = (id) => PARTY_ROLES.find((role) => role.id === id)?.label || '';

export const DEFENDANT_KINDS = Object.freeze([
  { id: 'organisation', label: 'Organisation' },
  { id: 'individual', label: 'Individual' },
  { id: 'government', label: 'Government body' },
]);

export const FEE_METHODS = Object.freeze([
  { id: 'online', label: 'Pay online when filing (e.g. Pay.gov in CM/ECF)' },
  { id: 'account', label: 'Firm or court deposit account' },
  { id: 'check', label: 'Check or in-person payment' },
  { id: 'waiver', label: 'Fee waiver (in forma pauperis application)' },
  { id: 'none', label: 'No fee is due for this filing' },
]);

export const SUBMISSION_METHODS = Object.freeze([
  { id: 'efiling', label: 'Court e-filing system' },
  { id: 'clerk', label: 'Delivered to the clerk' },
  { id: 'mail', label: 'Mail' },
  { id: 'other', label: 'Other' },
]);

/* Small helpers ------------------------------------------------------------ */

const text = (value) => String(value ?? '').trim();
const newId = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const isoNow = (now) => (now instanceof Date ? now : new Date(now || Date.now())).toISOString();
const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const list = (value) => (Array.isArray(value) ? value : []);

/** Small stable hash, used to tell when parties or documents changed after a confirmation. */
export function fingerprint(value) {
  const input = typeof value === 'string' ? value : JSON.stringify(value);
  let hash = 5381;
  for (let index = 0; index < input.length; index += 1) hash = ((hash * 33) ^ input.charCodeAt(index)) >>> 0;
  return hash.toString(36);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function slugify(value, fallback = 'document') {
  const slug = text(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return slug || fallback;
}

/** "YYYY-MM-DD" in local time. */
export function dateKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function addDaysToKey(key, days) {
  const [year, month, day] = String(key || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  return dateKey(new Date(year, month - 1, day + days));
}

/* Parties ------------------------------------------------------------------ */

function normalizeParty(raw, { defendant = false } = {}) {
  const party = obj(raw);
  const name = text(party.name);
  if (!name) return null;
  return {
    id: text(party.id) || newId(),
    name,
    participantId: defendant ? null : (text(party.participantId) || null),
    ...(defendant ? { kind: DEFENDANT_KINDS.some((kind) => kind.id === party.kind) ? party.kind : 'organisation' } : {}),
  };
}

export const normalizePlaintiffs = (parties) => list(parties).map((party) => normalizeParty(party)).filter(Boolean);
export const normalizeDefendants = (parties) => list(parties).map((party) => normalizeParty(party, { defendant: true })).filter(Boolean);

/** A party's short caption name: an individual's surname, an organisation's full name. */
export function captionName(party, { individual = true } = {}) {
  const name = text(party?.name);
  if (!name) return '';
  if (!individual) return name;
  // Surname: the last word that is not a suffix (Jr., III) or a number.
  const words = name.replace(/,.*$/, '').split(/\s+/).filter(Boolean)
    .filter((word, index, all) => index === 0 || !/^(jr|sr|ii|iii|iv|v|esq|\d+)\.?$/i.test(word) || all.length === 1);
  return words.length > 1 ? words[words.length - 1] : words[0] || name;
}

/** "Doe et al. v. Acme Corp." */
export function caseTitle(plaintiffs, defendants) {
  const first = list(plaintiffs)[0];
  const firstDefendant = list(defendants)[0];
  if (!first && !firstDefendant) return '';
  const left = first ? `${captionName(first)}${list(plaintiffs).length > 1 ? ' et al.' : ''}` : '[Plaintiff]';
  const right = firstDefendant
    ? `${captionName(firstDefendant, { individual: firstDefendant.kind === 'individual' })}${list(defendants).length > 1 ? ' et al.' : ''}`
    : '[Defendant]';
  return `${left} v. ${right}`;
}

/**
 * Plaintiffs to suggest for a filing. A new case suggests the campaign's
 * proposed plaintiffs; an existing case keeps its own named parties, so
 * only its plaintiffs are offered.
 */
export function suggestedPlaintiffs(participants, { caseMode = 'new' } = {}) {
  const wanted = caseMode === 'new' ? ['proposed_plaintiff'] : ['plaintiff'];
  return list(participants)
    .filter((participant) => wanted.includes(participant?.[PARTY_ROLE_KEY]))
    .map((participant) => ({ participantId: participant.id, name: text(participant.full_legal_name) || 'Unnamed participant' }));
}

export const partiesFingerprint = (filing) => fingerprint({
  plaintiffs: list(filing?.plaintiffs).map((party) => party.name),
  defendants: list(filing?.defendants).map((party) => party.name),
});

/* Proceedings (cases within a campaign) ------------------------------------- */

/**
 * A case or proceeding in a campaign. Campaigns keep a list of them, so
 * related cases (a federal action and a state action, an appeal) share one
 * campaign's participants, evidence and documents.
 */
export function normalizeProceeding(raw) {
  const proceeding = obj(raw);
  const id = text(proceeding.id);
  if (!id) return null;
  return {
    id,
    title: text(proceeding.title),
    caseNumber: text(proceeding.caseNumber),
    court: normalizeCourtSelection(proceeding.court),
    judge: text(proceeding.judge),
    plaintiffs: normalizePlaintiffs(proceeding.plaintiffs),
    defendants: normalizeDefendants(proceeding.defendants),
    status: proceeding.status === 'closed' ? 'closed' : 'open',
    openedAt: text(proceeding.openedAt),
    sourceFilingId: text(proceeding.sourceFilingId) || null,
    createdAt: text(proceeding.createdAt) || isoNow(),
  };
}

export const campaignProceedings = (campaign) => list(campaign?.proceedings).map(normalizeProceeding).filter(Boolean);

export function proceedingLabel(proceeding) {
  if (!proceeding) return '';
  const title = proceeding.title || caseTitle(proceeding.plaintiffs, proceeding.defendants) || 'Untitled case';
  return [title, proceeding.caseNumber, courtLabel(proceeding.court)].filter(Boolean).join(' · ');
}

/** A case's short title: its own short title, else "Doe et al. v. Acme", else its number. */
export function proceedingShortTitle(proceeding) {
  if (!proceeding) return '';
  return proceeding.title || caseTitle(proceeding.plaintiffs, proceeding.defendants) || proceeding.caseNumber || 'Untitled case';
}

/** The campaign case a submission belongs to, or null (a new case not yet added, or no case chosen). */
export function proceedingForFiling(filing, proceedings = []) {
  if (!filing) return null;
  const cases = list(proceedings);
  const byId = filing.proceedingId && cases.find((proceeding) => proceeding.id === filing.proceedingId);
  if (byId) return byId;
  // The case a new-case filing opened, once it was added to the campaign.
  const opened = cases.find((proceeding) => proceeding.sourceFilingId && proceeding.sourceFilingId === filing.id);
  if (opened) return opened;
  const number = normalizeCaseNumber(filing.confirmation?.caseNumber || (filing.caseMode === 'existing' ? filing.caseNumber : ''));
  return number ? cases.find((proceeding) => normalizeCaseNumber(proceeding.caseNumber) === number) || null : null;
}

const STATUS_ORDER = { rejected: 0, preparing: 0, submitted: 1, confirmed: 2 };

/**
 * Submissions grouped by the case they are filed in, in the order the
 * campaign lists its cases (cases without submissions are left out), then
 * new cases not yet added to the campaign and submissions with no case.
 * Within a group: still being prepared first, then submitted, then
 * confirmed; then by filing deadline and most recently changed.
 */
export function groupFilingsByCase(filings, proceedings = []) {
  const due = (filing) => {
    if (!filing.dueDate) return Number.POSITIVE_INFINITY;
    const parsed = new Date(`${filing.dueDate}T${filing.dueTime || '23:59'}`).getTime();
    return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
  };
  const order = (a, b) => (STATUS_ORDER[a.status] ?? 0) - (STATUS_ORDER[b.status] ?? 0)
    || due(a) - due(b) || String(b.updatedAt).localeCompare(String(a.updatedAt));
  const cases = list(proceedings);
  const byCase = new Map(cases.map((proceeding) => [proceeding.id, []]));
  const newCases = [];
  const noCase = [];
  list(filings).forEach((filing) => {
    const proceeding = proceedingForFiling(filing, cases);
    if (proceeding) byCase.get(proceeding.id).push(filing);
    else if (filing.caseMode === 'new') newCases.push(filing);
    else noCase.push(filing);
  });
  return [
    ...cases.map((proceeding) => ({ key: proceeding.id, proceeding, filings: byCase.get(proceeding.id).sort(order) })),
    { key: 'new-case', proceeding: null, filings: newCases.sort(order) },
    { key: 'no-case', proceeding: null, filings: noCase.sort(order) },
  ].filter((group) => group.filings.length);
}

/** The case a confirmed new-case filing opened, ready to add to the campaign. */
export function proceedingFromFiling(filing, { now = new Date() } = {}) {
  return normalizeProceeding({
    id: newId(),
    title: caseTitle(filing.plaintiffs, filing.defendants),
    caseNumber: filing.confirmation?.caseNumber || filing.caseNumber,
    court: filing.court,
    plaintiffs: filing.plaintiffs,
    defendants: filing.defendants,
    openedAt: filing.confirmation?.filedDate || dateKey(filing.submission?.submittedAt || now),
    sourceFilingId: filing.id,
    createdAt: isoNow(now),
  });
}

/* Filing records ----------------------------------------------------------- */

export function normalizeCourtSelection(raw) {
  const court = obj(raw);
  const id = text(court.id);
  if (findCourt(id)) return { id, division: text(court.division) };
  if (id === OTHER_COURT_ID || text(court.name)) {
    return { id: OTHER_COURT_ID, name: text(court.name), division: text(court.division), efilingUrl: safeHttpUrl(court.efilingUrl) };
  }
  return { id: '', division: '' };
}

/** The campaign's own court, for a new submission to start from. */
export function campaignCourt(campaign) {
  const c = obj(campaign);
  return normalizeCourtSelection({ id: c.court_id, division: c.court_division, name: c.court_name, efilingUrl: c.court_efiling_url });
}

function normalizeItem(raw) {
  const item = obj(raw);
  const source = ['document', 'asset'].includes(item.source) ? item.source : null;
  if (!source) return null;
  const refId = text(source === 'document' ? item.documentId : item.assetId);
  if (!refId) return null;
  return {
    id: text(item.id) || newId(),
    role: ROLE_RANK.has(item.role) ? item.role : 'attachment',
    source,
    ...(source === 'document' ? { documentId: refId } : { assetId: refId }),
    label: text(item.label),
    forParty: text(item.forParty),
    addedAt: text(item.addedAt) || isoNow(),
  };
}

function normalizeTask(raw) {
  const task = obj(raw);
  const label = text(task.label);
  if (!label) return null;
  return {
    id: text(task.id) || newId(),
    label,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(text(task.dueDate)) ? text(task.dueDate) : '',
    hard: Boolean(task.hard),
    done: Boolean(task.done),
    doneAt: task.done ? text(task.doneAt) || null : null,
    source: text(task.source) || 'user',
    createdAt: text(task.createdAt) || isoNow(),
  };
}

function normalizeRecordMap(raw) {
  const result = {};
  Object.entries(obj(raw)).forEach(([key, value]) => {
    const entry = obj(value);
    if (!entry.at) return;
    result[key] = { ...entry, at: text(entry.at) };
  });
  return result;
}

export function normalizeFiling(raw) {
  const filing = obj(raw);
  const id = text(filing.id);
  if (!id) return null;
  const type = filingTypeFor(filing.filingType);
  const createdAt = text(filing.createdAt) || isoNow();
  return {
    schemaVersion: FILING_SCHEMA_VERSION,
    id,
    campaign_id: text(filing.campaign_id) || null,
    title: text(filing.title),
    filingType: type.id,
    caseMode: filing.caseMode === 'existing' ? 'existing' : filing.caseMode === 'new' ? 'new' : (type.opensCase ? 'new' : 'existing'),
    proceedingId: text(filing.proceedingId) || null,
    court: normalizeCourtSelection(filing.court),
    caseNumber: text(filing.caseNumber),
    plaintiffs: normalizePlaintiffs(filing.plaintiffs),
    defendants: normalizeDefendants(filing.defendants),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(text(filing.dueDate)) ? text(filing.dueDate) : '',
    dueTime: /^\d{2}:\d{2}$/.test(text(filing.dueTime)) ? text(filing.dueTime) : '',
    dueHard: Boolean(filing.dueHard),
    notes: String(filing.notes ?? ''),
    items: list(filing.items).map(normalizeItem).filter(Boolean),
    confirmations: normalizeRecordMap(filing.confirmations),
    waived: normalizeRecordMap(filing.waived),
    approval: filing.approval && obj(filing.approval).approvedAt
      ? {
          attorneyName: text(filing.approval.attorneyName),
          barNumber: text(filing.approval.barNumber),
          approvedAt: text(filing.approval.approvedAt),
          note: text(filing.approval.note),
          fingerprint: text(filing.approval.fingerprint),
          recordedAt: text(filing.approval.recordedAt) || text(filing.approval.approvedAt),
          // In a workspace: the attorney's own approval ('personal', with the
          // member who gave it), or one recorded by someone else ('recorded').
          ...(filing.approval.kind === 'personal' || filing.approval.kind === 'recorded' ? { kind: filing.approval.kind } : {}),
          ...(text(filing.approval.approverId) ? { approverId: text(filing.approval.approverId) } : {}),
          ...(text(filing.approval.recordedById) ? { recordedById: text(filing.approval.recordedById) } : {}),
          ...(text(filing.approval.recordedBy) ? { recordedBy: text(filing.approval.recordedBy) } : {}),
        }
      : null,
    fee: {
      amount: Number.isFinite(Number(filing.fee?.amount)) && filing.fee?.amount !== '' && filing.fee?.amount !== null ? Number(filing.fee.amount) : null,
      method: FEE_METHODS.some((method) => method.id === filing.fee?.method) ? filing.fee.method : '',
      arrangedAt: text(filing.fee?.arrangedAt) || null,
      note: text(filing.fee?.note),
    },
    package: filing.package && obj(filing.package).preparedAt
      ? { preparedAt: text(filing.package.preparedAt), fingerprint: text(filing.package.fingerprint), fileName: text(filing.package.fileName) }
      : null,
    efilingOpenedAt: text(filing.efilingOpenedAt) || null,
    status: STATUSES.has(filing.status) ? filing.status : 'preparing',
    submission: filing.submission && obj(filing.submission).submittedAt
      ? {
          submittedAt: text(filing.submission.submittedAt),
          submittedBy: text(filing.submission.submittedBy),
          method: SUBMISSION_METHODS.some((method) => method.id === filing.submission.method) ? filing.submission.method : 'efiling',
          note: text(filing.submission.note),
        }
      : null,
    confirmation: filing.confirmation && obj(filing.confirmation).confirmedAt
      ? {
          confirmedAt: text(filing.confirmation.confirmedAt),
          filedDate: text(filing.confirmation.filedDate),
          caseNumber: text(filing.confirmation.caseNumber),
          docketEntry: text(filing.confirmation.docketEntry),
          receipt: text(filing.confirmation.receipt),
          note: text(filing.confirmation.note),
        }
      : null,
    rejection: filing.rejection && obj(filing.rejection).at ? { at: text(filing.rejection.at), reason: text(filing.rejection.reason) } : null,
    filedVersions: list(filing.filedVersions).map((version) => obj(version)).filter((version) => version.itemId),
    tasks: list(filing.tasks).map(normalizeTask).filter(Boolean),
    archivedAt: text(filing.archivedAt) || null,
    history: list(filing.history).map((entry) => obj(entry)).filter((entry) => entry.at && entry.event)
      .map((entry) => ({ at: text(entry.at), event: text(entry.event), detail: text(entry.detail) })),
    createdAt,
    updatedAt: text(filing.updatedAt) || createdAt,
  };
}

export function loadFilings(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(FILINGS_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(normalizeFiling).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function withHistory(filing, event, detail = '', now = new Date()) {
  const at = isoNow(now);
  return { ...filing, updatedAt: at, history: [...list(filing.history), { at, event, detail: text(detail) }] };
}

/**
 * A new submission. A filing type that opens a case starts as a new case
 * with the campaign's court and proposed plaintiffs; anything else starts
 * in the campaign's first open case, with that case's own parties.
 */
export function createFiling({
  campaign, participants = [], filingType = 'complaint', caseMode, proceedingId = null, title = '',
  mainDocumentId = null, now = new Date(), id = newId(),
} = {}) {
  const type = filingTypeFor(filingType);
  const proceedings = campaignProceedings(campaign);
  const mode = caseMode === 'new' || caseMode === 'existing' ? caseMode : (type.opensCase || !proceedings.length ? 'new' : 'existing');
  const proceeding = mode === 'existing'
    ? proceedings.find((item) => item.id === proceedingId) || proceedings.find((item) => item.status === 'open') || null
    : null;
  const at = isoNow(now);
  const base = {
    id,
    campaign_id: campaign?.id || null,
    title: text(title),
    filingType: type.id,
    caseMode: mode,
    proceedingId: proceeding?.id || null,
    court: proceeding ? proceeding.court : campaignCourt(campaign),
    caseNumber: proceeding?.caseNumber || '',
    plaintiffs: proceeding ? proceeding.plaintiffs : suggestedPlaintiffs(participants, { caseMode: 'new' }),
    defendants: proceeding ? proceeding.defendants : [],
    items: mainDocumentId ? [{ role: 'main', source: 'document', documentId: mainDocumentId, addedAt: at }] : [],
    status: 'preparing',
    createdAt: at,
    updatedAt: at,
    history: [{ at, event: 'Created', detail: `${type.label}${mode === 'new' ? ', opening a new case' : ''}` }],
  };
  return normalizeFiling(base);
}

/** Point a filing at one of the campaign's cases, taking its court, number and named parties. */
export function applyProceeding(filing, proceeding) {
  if (!proceeding) return { ...filing, caseMode: 'existing', proceedingId: null, caseNumber: '' };
  return {
    ...filing,
    caseMode: 'existing',
    proceedingId: proceeding.id,
    court: proceeding.court,
    caseNumber: proceeding.caseNumber,
    plaintiffs: proceeding.plaintiffs,
    defendants: proceeding.defendants,
  };
}

export function displayTitle(filing, { documents } = {}) {
  if (filing?.title) return filing.title;
  const main = list(filing?.items).find((item) => item.role === 'main' && item.source === 'document');
  const document = main ? documents?.get?.(main.documentId) : null;
  return document?.title || filingTypeFor(filing?.filingType).label;
}

/** Package items in filing order: by role, then the order they were added or arranged. */
export function orderedItems(items) {
  return list(items)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (ROLE_RANK.get(a.item.role) - ROLE_RANK.get(b.item.role)) || (a.index - b.index))
    .map(({ item }) => item);
}

/** "Exhibit A", "Exhibit B" …, unless the item has its own label. */
export function itemLabel(item, items) {
  if (item.label) return item.label;
  if (item.role === 'exhibit') {
    const exhibits = orderedItems(items).filter((entry) => entry.role === 'exhibit');
    const position = exhibits.findIndex((entry) => entry.id === item.id);
    return `Exhibit ${exhibitLetter(position)}`;
  }
  if (item.role === 'summons' && item.forParty) return `Proposed summons: ${item.forParty}`;
  return roleLabel(item.role);
}

export function exhibitLetter(index) {
  let value = Math.max(0, index);
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (value % 26)) + letters;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return letters;
}

/* Document content --------------------------------------------------------- */

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'listItem', 'tableCell', 'tableHeader', 'blockquote', 'splitLine', 'hardBreak']);

/**
 * What compliance needs from a document's canonical content: its text, the
 * native node types it uses and its field values. Reads the Tiptap JSON
 * only; the document is never changed.
 */
export function cssSizeToPt(value, basePt = 12) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(pt|px|rem|em|%)?\s*$/i.exec(String(value ?? ''));
  if (!match) return null;
  const number = Number(match[1]);
  switch ((match[2] || 'pt').toLowerCase()) {
    case 'px': return number * 0.75;
    case 'rem':
    case 'em': return number * basePt;
    case '%': return (number / 100) * basePt;
    default: return number;
  }
}

/**
 * `bodyFontPt` is the type size of most of the text: the page's base size
 * (12pt in the editor) unless a size mark covers more characters.
 */
export function analyzeDocumentContent(documentJson, { basePt = 12 } = {}) {
  const nodeTypes = new Set();
  const fields = new Map();
  const sizes = new Map();
  let output = '';
  const walk = (node, fieldName = null) => {
    if (!node || typeof node !== 'object') return;
    if (node.type) nodeTypes.add(node.type);
    const name = node.type === 'documentField' ? node.attrs?.fieldName : fieldName;
    if (typeof node.text === 'string') {
      output += node.text;
      if (name) fields.set(name, `${fields.get(name) || ''}${node.text}`);
      const marked = list(node.marks).find((mark) => mark?.type === 'textStyle' && mark.attrs?.fontSize);
      const size = (marked && cssSizeToPt(marked.attrs.fontSize, basePt)) || basePt;
      const visible = node.text.replace(/\s+/g, '').length;
      if (visible) sizes.set(size, (sizes.get(size) || 0) + visible);
    }
    if (node.type === 'redactionBox') output += ' █ ';
    if (node.type === 'legalFootnote' && node.attrs?.note) output += ` ${node.attrs.note} `;
    list(node.content).forEach((child) => walk(child, name));
    if (BLOCK_TYPES.has(node.type)) output += '\n';
    if (node.type === 'documentField' && name) fields.set(name, `${fields.get(name) || ''}\u0000`);
  };
  walk(documentJson);
  const fieldValues = new Map();
  fields.forEach((value, key) => fieldValues.set(key, value.split('\u0000').map((part) => part.trim()).filter(Boolean)));
  const textContent = output.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const bodyFontPt = sizes.size ? [...sizes.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0] : basePt;
  return {
    text: textContent,
    nodeTypes,
    fieldValues,
    bodyFontPt,
    hasCaption: nodeTypes.has('captionBlock'),
    hasCourtHeading: nodeTypes.has('courtHeading'),
    hasSignature: nodeTypes.has('signatureBlock') || /(^|\s)\/s\/\s*\S/m.test(textContent),
  };
}

const PRIVACY_PATTERNS = [
  {
    kind: 'ssn',
    label: 'Social Security or taxpayer number',
    advice: 'Use only the last four digits.',
    pattern: /\b(?!000|666|9\d\d)\d{3}[- ]\d{2}[- ]\d{4}\b/g,
  },
  {
    kind: 'ssn',
    label: 'Social Security or taxpayer number',
    advice: 'Use only the last four digits.',
    pattern: /\b(?:SSN|social security(?: number| no\.?)?|TIN|EIN|taxpayer (?:id|identification) number)\s*[:#]?\s*(\d[\d -]{7,10}\d)\b/gi,
  },
  {
    kind: 'birth-date',
    label: 'Full date of birth',
    advice: 'Use only the year of birth.',
    pattern: /\b(?:date of birth|birth ?date|DOB|born(?: on)?)\s*[:,]?\s*((?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? \d{1,2},? \d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/gi,
  },
  {
    kind: 'account',
    label: 'Financial account or card number',
    advice: 'Use only the last four digits.',
    pattern: /\b(?:account|acct\.?|card|routing|IBAN)\s*(?:no\.?|number|#)?\s*[:#]?\s*((?:\d[ -]?){8,19}\d)\b/gi,
  },
  {
    kind: 'account',
    label: 'Financial account or card number',
    advice: 'Use only the last four digits.',
    pattern: /\b(?:\d{4}[ -]){3}\d{1,4}\b/g,
  },
];

/**
 * Looks for personal identifiers Fed. R. Civ. P. 5.2 (and most state rules)
 * require to be redacted. Findings are leads for a person to review, never
 * proof that a document is clean: names of minors, for example, cannot be
 * recognised.
 */
export function scanPrivacy(input) {
  const source = String(input || '');
  const findings = [];
  const seen = new Set();
  PRIVACY_PATTERNS.forEach(({ kind, label, advice, pattern }) => {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source))) {
      const value = match[1] || match[0];
      const start = match.index + match[0].lastIndexOf(value);
      const key = `${kind}:${start}`;
      if (seen.has(key) || [...seen].some((entry) => entry.startsWith(`${kind}:`) && Math.abs(Number(entry.split(':')[1]) - start) < value.length)) continue;
      seen.add(key);
      const before = source.slice(Math.max(0, start - 32), start).replace(/\s+/g, ' ');
      const after = source.slice(start + value.length, start + value.length + 24).replace(/\s+/g, ' ');
      findings.push({ kind, label, advice, value, excerpt: { before: `${start > 32 ? '…' : ''}${before}`, match: value, after: `${after}${start + value.length + 24 < source.length ? '…' : ''}` }, index: start });
    }
  });
  return findings.sort((a, b) => a.index - b.index);
}

/* Requirements ------------------------------------------------------------- */

const MAIN_LIKE = new Set(['main', 'declaration', 'proposed_order', 'summons']);
const normalizeCaseNumber = (value) => text(value).toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The fingerprint of what would be filed: each part and the version of it
 * that would go in. Approval and the prepared package are bound to it, so
 * either goes out of date when a document changes.
 */
export function packageFingerprint(filing, { documents } = {}) {
  return fingerprint(orderedItems(filing?.items).map((item) => {
    if (item.source === 'asset') return [item.role, 'asset', item.assetId, item.label];
    const document = documents?.get?.(item.documentId);
    const version = document?.finalVersion;
    const part = [item.role, 'document', item.documentId, item.label, version?.renderId || document?.updatedAt || 'missing'];
    if (version?.redactedAt) part.push(version.redactedAt);
    return part;
  }));
}

function requirement(fields) {
  return {
    level: 'required',
    waivable: true,
    detail: '',
    ...fields,
  };
}

/**
 * Every requirement that applies to a filing, with its current status:
 * `met`, `open` (not done yet), `attention` (an automatic check found a
 * problem, or a confirmation went out of date) or `waived` (marked not
 * needed, with the reason). Requirements that do not apply are left out.
 *
 * `context`:
 *   court       resolveCourt(filing.court)
 *   documents   Map of document id → facts (see app.js documentFacts):
 *               { id, title, exists, status, hasContent, finalVersion,
 *                 updatedAt, settings: { pageSize, orientation, fontSizePt,
 *                 pageNumbering, lineNumbering }, analysis, redactions,
 *                 privacy }; `analysis` and `privacy` read the content with
 *                 its redactions taken out, as it is filed, and
 *                 `redactions` counts them
 *   assets      Map of asset id → { id, title, filename, hasFile }
 *   now
 */
export function buildRequirements(filing, context = {}) {
  const court = context.court || resolveCourt(filing.court);
  const documents = context.documents || new Map();
  const assets = context.assets || new Map();
  const type = filingTypeFor(filing.filingType);
  const isNew = filing.caseMode === 'new';
  const federal = court.system === 'federal';
  const items = orderedItems(filing.items);
  const documentItems = items.filter((item) => item.source === 'document');
  const assetItems = items.filter((item) => item.source === 'asset');
  const currentPackage = packageFingerprint(filing, { documents });
  const out = [];
  const add = (fields) => out.push(requirement(fields));

  /* Court and case */
  add({
    id: 'court', step: 'case', kind: 'auto', waivable: false,
    label: 'Court chosen',
    detail: hasCourt(filing.court) ? courtLabel(filing.court, { short: false }) : 'Choose the court this goes to.',
    status: hasCourt(filing.court) ? 'met' : 'open',
  });
  if (court.divisions?.length) {
    add({
      id: 'division', step: 'case', kind: 'auto', level: 'recommended',
      label: 'Division chosen',
      detail: court.division || `Divisions: ${court.divisions.join(', ')}.`,
      status: court.division ? 'met' : 'open',
    });
  }
  if (!isNew) {
    add({
      id: 'case-number', step: 'case', kind: 'auto', waivable: false,
      label: 'Case number recorded',
      detail: filing.caseNumber || 'A filing in an existing case needs its case number.',
      status: filing.caseNumber ? 'met' : 'open',
    });
  }
  add({
    id: 'plaintiffs', step: 'case', kind: 'auto', waivable: false,
    label: isNew ? 'Plaintiffs named' : 'Plaintiffs on record',
    detail: filing.plaintiffs.length ? filing.plaintiffs.map((party) => party.name).join('; ') : (isNew ? 'Choose the proposed plaintiffs who will be named.' : 'Add the plaintiffs named in the case.'),
    status: filing.plaintiffs.length ? 'met' : 'open',
  });
  add({
    id: 'defendants', step: 'case', kind: 'auto', waivable: false,
    label: isNew ? 'Defendants named' : 'Defendants on record',
    detail: filing.defendants.length ? filing.defendants.map((party) => party.name).join('; ') : 'Add each defendant.',
    status: filing.defendants.length ? 'met' : 'open',
  });
  const partiesConfirmation = filing.confirmations['parties-confirmed'];
  add({
    id: 'parties-confirmed', step: 'case', kind: 'manual', waivable: false,
    label: isNew ? 'Parties checked against the complaint' : 'Parties checked against the case caption',
    detail: isNew
      ? 'The plaintiffs and defendants here are exactly the parties the complaint names.'
      : 'The parties here match the caption of the case on the docket.',
    confirmation: partiesConfirmation,
    status: !partiesConfirmation ? 'open' : partiesConfirmation.fingerprint && partiesConfirmation.fingerprint !== partiesFingerprint(filing) ? 'attention' : 'met',
    staleReason: 'The parties changed after they were checked.',
  });

  /* Documents */
  const main = documentItems.find((item) => item.role === 'main') || items.find((item) => item.role === 'main');
  add({
    id: 'main-document', step: 'documents', kind: 'auto', waivable: false,
    label: 'Main document chosen',
    detail: main ? (main.source === 'document' ? documents.get(main.documentId)?.title : assets.get(main.assetId)?.title) || 'Chosen' : 'Choose it from Documents, or create it there.',
    status: main ? 'met' : 'open',
  });
  documentItems.forEach((item) => {
    const document = documents.get(item.documentId);
    const label = itemLabel(item, items);
    if (!document?.exists) {
      add({ id: `exists:${item.id}`, step: 'documents', kind: 'auto', waivable: false, itemId: item.id, label: `${label} is available`, detail: 'This document was deleted from Documents. Remove it from the package or choose another.', status: 'attention' });
      return;
    }
    const ready = Boolean(document.finalVersion);
    const tracked = Number(document.finalVersion?.trackedChanges) || 0;
    add({
      id: `final:${item.id}`, step: 'documents', kind: 'auto', waivable: false, itemId: item.id, documentId: item.documentId,
      label: `${label}: version to file is ready`,
      detail: ready
        ? tracked
          ? `“${document.title}” has ${tracked} tracked change${tracked === 1 ? '' : 's'} in Review that ${tracked === 1 ? 'is' : 'are'} not in the version to file. Redraft to make ${tracked === 1 ? 'it' : 'them'}, then move it to Review again, or reject ${tracked === 1 ? 'it' : 'them'}.`
          : `“${document.title}”, Review render of ${document.finalVersion.label || 'its last review'}.`
        : document.hasContent
          ? `“${document.title}” is still a draft. Move it to Review in Documents; the Review render is the version that is filed.`
          : `“${document.title}” is empty. Write it in Documents, then move it to Review.`,
      status: ready ? (tracked ? 'attention' : 'met') : 'open',
      action: { type: 'open-document', documentId: item.documentId },
    });
  });
  assetItems.forEach((item) => {
    const asset = assets.get(item.assetId);
    const label = itemLabel(item, items);
    add({
      id: `file:${item.id}`, step: 'documents', kind: 'auto', waivable: false, itemId: item.id,
      label: `${label}: file is on this device`,
      detail: asset?.hasFile ? `${asset.filename}` : asset ? `Only the file’s details are here (${asset.filename}); upload the file again.` : 'The file was removed from Evidence.',
      status: asset?.hasFile ? 'met' : 'attention',
    });
    // E-filing systems take PDFs only. Something that cannot be a PDF (a
    // recording, a physical exhibit) is lodged with the clerk instead, so
    // this can be marked not needed with that reason.
    if (asset) {
      add({
        id: `pdf:${item.id}`, step: 'documents', kind: 'auto', waivable: true, itemId: item.id,
        label: `${label} is a PDF`,
        detail: isPdfAsset(asset)
          ? 'E-filing systems accept PDF files. Scanned pages should be text-searchable (run OCR) where the court requires it.'
          : `${asset.filename || 'This file'} is not a PDF. Convert it to a text-searchable PDF and attach that instead, or mark this not needed if it is lodged with the clerk.`,
        status: isPdfAsset(asset) ? 'met' : 'attention',
      });
    }
  });
  const hasRole = (role) => items.some((item) => item.role === role);
  if (isNew) {
    add({
      id: 'cover-sheet', step: 'documents', kind: 'auto', level: federal ? 'required' : 'recommended',
      label: federal ? 'Civil cover sheet (JS 44)' : 'Cover sheet, if the court requires one',
      detail: federal ? 'Attach the completed JS 44, or prepare it in Documents.' : 'Many state courts require a case cover sheet with a new case.',
      status: hasRole('cover_sheet') ? 'met' : 'open',
      action: { type: 'add-role', role: 'cover_sheet' },
    });
    const summonses = items.filter((item) => item.role === 'summons');
    const covered = filing.defendants.filter((party) => summonses.some((item) => item.forParty === party.name)).length;
    const enough = filing.defendants.length ? (covered >= filing.defendants.length || summonses.length >= filing.defendants.length) : summonses.length > 0;
    add({
      id: 'summons', step: 'documents', kind: 'auto',
      label: 'Proposed summons for each defendant',
      detail: filing.defendants.length
        ? `${Math.max(covered, Math.min(summonses.length, filing.defendants.length))} of ${filing.defendants.length} defendant${filing.defendants.length === 1 ? '' : 's'} covered${federal ? ' (form AO 440)' : ''}.`
        : 'Name the defendants first.',
      status: enough && summonses.length ? 'met' : summonses.length ? 'attention' : 'open',
      action: { type: 'prepare-summons' },
    });
  }
  if (type.proposedOrder) {
    add({
      id: 'proposed-order', step: 'documents', kind: 'auto', level: 'recommended',
      label: 'Proposed order',
      detail: 'Many courts expect a proposed order with a motion or stipulation.',
      status: hasRole('proposed_order') ? 'met' : 'open',
      action: { type: 'add-role', role: 'proposed_order' },
    });
  }
  if (filing.fee.method === 'waiver') {
    add({
      id: 'fee-waiver-application', step: 'documents', kind: 'auto', waivable: false,
      label: federal ? 'Fee-waiver application (AO 240)' : 'Fee-waiver application',
      detail: 'Required because the fee is to be waived.',
      status: hasRole('fee_waiver') ? 'met' : 'open',
      action: { type: 'add-role', role: 'fee_waiver' },
    });
  }

  /* Court rules and formatting (automatic checks per authored document) */
  const rules = court.formatting || { pageSize: 'letter', minFontPt: 12, lineNumbers: false };
  documentItems.forEach((item) => {
    const document = documents.get(item.documentId);
    if (!document?.exists) return;
    const label = itemLabel(item, items);
    const settings = document.settings || {};
    const base = { step: 'rules', kind: 'auto', itemId: item.id, documentId: item.documentId, group: label, action: { type: 'open-document', documentId: item.documentId } };
    add({
      ...base, id: `page-size:${item.id}`, label: 'Page size',
      detail: `${titleCase(settings.pageSize || 'letter')}, ${settings.orientation || 'portrait'}. The court uses ${titleCase(rules.pageSize)} portrait.`,
      status: (settings.pageSize || 'letter') === rules.pageSize && (settings.orientation || 'portrait') === 'portrait' ? 'met' : 'attention',
    });
    if (Number.isFinite(settings.fontSizePt)) {
      add({
        ...base, id: `font-size:${item.id}`, label: 'Type size',
        detail: `Body text is ${round(settings.fontSizePt)}-point. ${court.shortName || 'The court'} asks for at least ${rules.minFontPt}-point.`,
        status: settings.fontSizePt + 0.05 >= rules.minFontPt ? 'met' : 'attention',
      });
    }
    add({
      ...base, id: `page-numbers:${item.id}`, label: 'Page numbers', level: 'recommended',
      detail: settings.pageNumbering ? 'Pages are numbered.' : 'Pages are not numbered. Most local rules require page numbers.',
      status: settings.pageNumbering ? 'met' : 'attention',
    });
    if (rules.lineNumbers) {
      add({
        ...base, id: `line-numbers:${item.id}`, label: 'Numbered pleading lines',
        detail: settings.lineNumbering ? 'Lines are numbered.' : `${court.shortName || 'This court'} files on numbered pleading paper. Turn on line numbers in the Layout tab.`,
        status: settings.lineNumbering ? 'met' : 'attention',
      });
    }
    if (MAIN_LIKE.has(item.role)) {
      const analysis = document.analysis || {};
      add({
        ...base, id: `caption:${item.id}`, label: 'Court heading and caption', level: 'recommended',
        detail: analysis.hasCaption || analysis.hasCourtHeading ? 'A court heading or caption was found.' : 'No court heading or caption was found.',
        status: analysis.hasCaption || analysis.hasCourtHeading ? 'met' : 'attention',
      });
      if (!isNew && filing.caseNumber) {
        const found = normalizeCaseNumber(analysis.text).includes(normalizeCaseNumber(filing.caseNumber));
        add({
          ...base, id: `case-number-in-document:${item.id}`, label: 'Case number in the document', level: 'recommended',
          detail: found ? `${filing.caseNumber} appears in the document.` : `${filing.caseNumber} does not appear in the document.`,
          status: found ? 'met' : 'attention',
        });
      }
      if (item.role !== 'summons') {
        add({
          ...base, id: `signature:${item.id}`, label: 'Signature block', level: 'recommended',
          detail: analysis.hasSignature ? 'A signature block or /s/ signature was found.' : 'No signature block or /s/ signature was found.',
          status: analysis.hasSignature ? 'met' : 'attention',
        });
      }
    }
  });
  add({
    id: 'local-rules', step: 'rules', kind: 'manual', waivable: false,
    label: 'Local rules and standing orders checked',
    detail: `Checked ${court.shortName || court.name || 'the court'}’s local rules${court.division ? ` (${court.division})` : ''} and the assigned judge’s standing orders for this filing: length limits, formatting, required notices and any courtesy copies.`,
    confirmation: filing.confirmations['local-rules'],
    status: filing.confirmations['local-rules'] ? 'met' : 'open',
  });

  /* Privacy and redaction */
  documentItems.forEach((item) => {
    const document = documents.get(item.documentId);
    if (!document?.exists) return;
    const findings = list(document.privacy);
    const redactions = Number(document.redactions) || 0;
    const redactedNote = redactions ? ` ${redactions} redacted passage${redactions === 1 ? ' is' : 's are'} left out of the scan and taken out of the package.` : '';
    add({
      id: `privacy-scan:${item.id}`, step: 'privacy', kind: 'auto', itemId: item.id, documentId: item.documentId,
      label: `${itemLabel(item, items)}: identifier scan`,
      detail: findings.length
        ? `${findings.length} possible personal identifier${findings.length === 1 ? '' : 's'} found. Open the document in Review and redact them (Redact, on Review’s toolbar), or mark them reviewed if they are not identifiers.${redactedNote}`
        : `No Social Security, taxpayer, account or card numbers or full birth dates were found.${redactedNote}`,
      findings,
      status: findings.length ? 'attention' : 'met',
      action: { type: 'open-document', documentId: item.documentId },
    });
  });
  add({
    id: 'privacy-review', step: 'privacy', kind: 'manual', waivable: false,
    label: 'Every document and attachment reviewed for personal identifiers',
    detail: `${federal ? 'Under Fed. R. Civ. P. 5.2' : 'Under the court’s privacy rules'}: Social Security, taxpayer and financial-account numbers show only the last four digits, birth dates only the year, and minors only their initials.${assetItems.length ? ` Attached files (${assetItems.length}) can only be checked by a person.` : ''}`,
    confirmation: filing.confirmations['privacy-review'],
    status: filing.confirmations['privacy-review'] ? 'met' : 'open',
  });
  add({
    id: 'sealing', step: 'privacy', kind: 'manual', level: 'recommended',
    label: 'Sealed or confidential material handled',
    detail: 'Anything confidential or subject to a protective order is redacted, or filed under seal with leave of court.',
    confirmation: filing.confirmations.sealing,
    status: filing.confirmations.sealing ? 'met' : 'open',
  });

  /* Approval and payment */
  const approvalCurrent = filing.approval && (!filing.approval.fingerprint || filing.approval.fingerprint === currentPackage);
  add({
    id: 'attorney-approval', step: 'approval', kind: 'manual', waivable: false,
    label: 'Authorised attorney approval recorded',
    detail: filing.approval
      ? `${filing.approval.attorneyName}${filing.approval.barNumber ? ` (Bar No. ${filing.approval.barNumber})` : ''} approved this package${filing.approval.kind === 'personal' ? ' as the filing attorney' : filing.approval.recordedBy ? `; recorded by ${filing.approval.recordedBy}` : ''}.`
      : 'An attorney authorised to file in this court approves the package as it will be filed.',
    status: !filing.approval ? 'open' : approvalCurrent ? 'met' : 'attention',
    staleReason: 'Documents in the package changed after approval. Record approval again.',
  });
  const signed = documentItems.filter((item) => documents.get(item.documentId)?.analysis?.hasSignature).length;
  add({
    id: 'signatures', step: 'approval', kind: 'manual', waivable: false,
    label: 'Signatures confirmed',
    detail: `Each document that must be signed carries the filing attorney’s signature (an /s/ signature for electronic filing).${documentItems.length ? ` ClassAct found signature blocks in ${signed} of ${documentItems.length} authored document${documentItems.length === 1 ? '' : 's'}.` : ''}`,
    confirmation: filing.confirmations.signatures,
    status: filing.confirmations.signatures ? 'met' : 'open',
  });
  const suggestedFee = isNew ? court.newCaseFee : 0;
  const feeArranged = Boolean(filing.fee.method && (filing.fee.arrangedAt || filing.fee.method === 'none'));
  add({
    id: 'fee', step: 'approval', kind: 'manual', waivable: false,
    label: filing.fee.method === 'waiver' ? 'Fee waiver requested' : 'Filing fee arranged',
    detail: filing.fee.method
      ? FEE_METHODS.find((method) => method.id === filing.fee.method)?.label + (filing.fee.amount !== null ? ` · $${formatMoney(filing.fee.amount)}` : '')
      : isNew
        ? suggestedFee ? `Opening a case in ${court.shortName} costs $${formatMoney(suggestedFee)}. Say how it will be paid, or apply for a fee waiver.` : 'Check the court’s fee schedule and say how the fee will be paid.'
        : 'Most filings in an existing case have no fee. Say whether one is due.',
    status: feeArranged ? 'met' : 'open',
    suggestedFee,
  });

  /* File */
  const prepared = filing.package;
  // The package's PDFs are written by ClassAct (text-searchable PDF/A with
  // embedded fonts), so there is no separate "saved as PDF" step.
  add({
    id: 'package', step: 'file', kind: 'auto', waivable: false,
    label: 'Filing package prepared',
    detail: !prepared
      ? `Download the package: each document as a PDF${court.efilingLabel ? ` for ${court.efilingLabel}` : ''}, in filing order, with instructions for the person filing.`
      : prepared.fingerprint === currentPackage ? `Prepared ${prepared.fileName || ''}`.trim() : 'The package changed after it was prepared. Download it again.',
    status: !prepared ? 'open' : prepared.fingerprint === currentPackage ? 'met' : 'attention',
  });

  return out.map((entry) => {
    const waiver = filing.waived[entry.id];
    if (waiver && entry.waivable && entry.status !== 'met') return { ...entry, status: 'waived', waiver };
    return entry;
  });
}

const titleCase = (value) => String(value || '').replace(/^\w/, (char) => char.toUpperCase());
const round = (value) => Math.round(value * 10) / 10;
export const formatMoney = (value) => (Number.isInteger(value) ? String(value) : Number(value).toFixed(2));

const DONE = new Set(['met', 'waived']);
export const isDone = (entry) => DONE.has(entry.status);
const PRE_FILING_STEPS = new Set(['case', 'documents', 'rules', 'privacy', 'approval']);

/** Counts per step, and whether everything required before filing is done. */
export function summarizeRequirements(requirements) {
  const byStep = Object.fromEntries(STEP_IDS.map((id) => [id, { total: 0, done: 0, required: 0, requiredDone: 0, attention: 0 }]));
  requirements.forEach((entry) => {
    const step = byStep[entry.step];
    if (!step) return;
    step.total += 1;
    if (isDone(entry)) step.done += 1;
    if (entry.level === 'required') {
      step.required += 1;
      if (isDone(entry)) step.requiredDone += 1;
    }
    if (entry.status === 'attention') step.attention += 1;
  });
  const required = requirements.filter((entry) => entry.level === 'required');
  const preFiling = required.filter((entry) => PRE_FILING_STEPS.has(entry.step));
  return {
    byStep,
    required: required.length,
    requiredDone: required.filter(isDone).length,
    readyToFile: preFiling.every(isDone),
    automatic: requirements.filter((entry) => entry.kind === 'auto'),
    manual: requirements.filter((entry) => entry.kind === 'manual'),
  };
}

/** The status shown for a filing: "Ready to file" is derived, never stored. */
export function displayStatus(filing, summary) {
  if (filing.status === 'preparing' && summary?.readyToFile) return 'ready';
  return filing.status;
}

/**
 * What still needs doing, most pressing first: required items before
 * recommended ones, problems before plain gaps; after filing, the
 * confirmation; then open tasks.
 */
export function outstandingActions(filing, requirements) {
  const actions = [];
  if (filing.status === 'preparing' || filing.status === 'rejected') {
    const open = requirements
      .filter((entry) => !isDone(entry) && entry.step !== 'track')
      .sort((a, b) => (a.level === b.level ? 0 : a.level === 'required' ? -1 : 1)
        || (a.status === b.status ? 0 : a.status === 'attention' ? -1 : 1)
        || STEP_IDS.indexOf(a.step) - STEP_IDS.indexOf(b.step));
    open.forEach((entry) => actions.push({ kind: 'requirement', id: entry.id, step: entry.step, label: entry.label, level: entry.level, status: entry.status, requirementKind: entry.kind, group: entry.group }));
    if (filing.status === 'rejected') actions.unshift({ kind: 'status', id: 'resubmit', step: 'track', label: 'Correct and resubmit the returned filing', level: 'required', status: 'attention' });
  }
  if (filing.status === 'submitted') {
    actions.push({ kind: 'status', id: 'confirm', step: 'track', label: 'Record the court’s confirmation of filing', level: 'required', status: 'open' });
  }
  filing.tasks.filter((task) => !task.done).forEach((task) => actions.push({ kind: 'task', id: task.id, step: 'track', label: task.label, dueDate: task.dueDate, level: 'required', status: 'open' }));
  return actions;
}

/** The first step with something required still open, else Track. */
export function nextStep(filing, requirements) {
  if (filing.status !== 'preparing' && filing.status !== 'rejected') return 'track';
  const open = requirements.find((entry) => entry.level === 'required' && !isDone(entry));
  return open ? open.step : 'file';
}

/* Status changes ------------------------------------------------------------ */

export function markSubmitted(filing, { submittedAt, submittedBy = '', method = 'efiling', note = '', filedVersions = [] } = {}, now = new Date()) {
  const when = text(submittedAt) || isoNow(now);
  const next = {
    ...filing,
    status: 'submitted',
    submission: { submittedAt: when, submittedBy: text(submittedBy), method, note: text(note) },
    confirmation: null,
    rejection: null,
    filedVersions: filedVersions.length ? filedVersions : filing.filedVersions,
  };
  return withHistory(next, 'Submitted', [SUBMISSION_METHODS.find((entry) => entry.id === method)?.label, submittedBy && `by ${submittedBy}`, note].filter(Boolean).join(' · '), now);
}

export function recordConfirmation(filing, { filedDate = '', caseNumber = '', docketEntry = '', receipt = '', note = '' } = {}, now = new Date()) {
  const confirmation = {
    confirmedAt: isoNow(now),
    filedDate: text(filedDate) || dateKey(filing.submission?.submittedAt || now),
    caseNumber: text(caseNumber) || filing.caseNumber,
    docketEntry: text(docketEntry),
    receipt: text(receipt),
    note: text(note),
  };
  const next = { ...filing, status: 'confirmed', confirmation, caseNumber: confirmation.caseNumber || filing.caseNumber };
  return withHistory(next, 'Confirmed by the court', [confirmation.caseNumber && `Case ${confirmation.caseNumber}`, confirmation.docketEntry && `ECF No. ${confirmation.docketEntry}`, confirmation.receipt && `Receipt ${confirmation.receipt}`].filter(Boolean).join(' · '), now);
}

export function markRejected(filing, { reason = '' } = {}, now = new Date()) {
  return withHistory({ ...filing, status: 'rejected', rejection: { at: isoNow(now), reason: text(reason) } }, 'Returned by the court', reason, now);
}

/** Back to preparation, keeping every earlier submission and confirmation in the history. */
export function reopenPreparation(filing, now = new Date()) {
  return withHistory({ ...filing, status: 'preparing', package: null }, 'Reopened for preparation', '', now);
}

export const archiveFiling = (filing, now = new Date()) => withHistory({ ...filing, archivedAt: isoNow(now) }, 'Archived', '', now);
export const restoreFiling = (filing, now = new Date()) => withHistory({ ...filing, archivedAt: null }, 'Restored from the archive', '', now);

/* Deadlines ----------------------------------------------------------------- */

/**
 * Follow-ups a filing suggests once it is confirmed. A new federal case must
 * be served within 90 days of filing (Fed. R. Civ. P. 4(m)).
 */
export function suggestedTasks(filing, court = resolveCourt(filing.court)) {
  const suggestions = [];
  if (filing.caseMode === 'new' && filing.status === 'confirmed') {
    const filed = filing.confirmation?.filedDate || dateKey(filing.submission?.submittedAt || '');
    if (court.system === 'federal' && filed) {
      suggestions.push({ source: 'frcp-4m', label: 'Serve the summons and complaint on each defendant (Fed. R. Civ. P. 4(m))', dueDate: addDaysToKey(filed, 90), hard: true });
    }
    suggestions.push({ source: 'proof-of-service', label: 'File proof of service for each defendant', dueDate: '', hard: false });
  }
  return suggestions.filter((suggestion) => !filing.tasks.some((task) => task.source === suggestion.source));
}

export function addTask(filing, task, now = new Date()) {
  const created = normalizeTask({ ...task, createdAt: isoNow(now) });
  if (!created) return filing;
  return withHistory({ ...filing, tasks: [...filing.tasks, created] }, 'Action added', created.label, now);
}

/** Schedule entries: a submission's filing deadline until it is filed, and its dated actions. */
export function filingScheduleEntries(filings, campaignId) {
  const entries = [];
  list(filings).filter((filing) => filing.campaign_id === campaignId && !filing.archivedAt).forEach((filing) => {
    const title = filing.title || filingTypeFor(filing.filingType).label;
    if (filing.dueDate) {
      const filed = filing.status === 'submitted' || filing.status === 'confirmed';
      entries.push({ id: `${filing.id}:due`, filingId: filing.id, title: `File: ${title}`, date: filing.dueDate, time: filing.dueTime, hard: filing.dueHard, completed: filed, status: filing.status });
    }
    filing.tasks.filter((task) => task.dueDate).forEach((task) => {
      entries.push({ id: `${filing.id}:${task.id}`, filingId: filing.id, title: task.label, date: task.dueDate, time: '', hard: task.hard, completed: task.done, status: filing.status });
    });
  });
  return entries;
}

/* Package ------------------------------------------------------------------- */

/**
 * The filing package is what the person filing uploads, and nothing else
 * the court would see:
 * - one PDF per document, numbered in filing order (the main document
 *   first), each written by ClassAct as text-searchable PDF/A from the
 *   document's Review render with redactions taken out;
 * - each attached file as it was uploaded (attachments should be PDFs:
 *   e-filing systems accept nothing else);
 * - one instruction sheet for the person filing, which is not filed. It is
 *   an HTML page so it cannot be mistaken for, or uploaded as, a court
 *   document: e-filing systems accept only PDFs.
 * ClassAct's own records (readiness, items marked not needed, history)
 * stay in the submission; they are not part of what is filed.
 */
export const FILING_INSTRUCTIONS_FILE = '00-filing-instructions-not-for-filing.html';

/** Whether an uploaded file is a PDF, by its type or name. */
export function isPdfAsset(asset) {
  return /^application\/pdf$/i.test(text(asset?.type)) || /\.pdf$/i.test(text(asset?.filename));
}

// How each part is uploaded in CM/ECF (and described in other e-filing
// systems): the main document, then attachments by category.
const UPLOAD_CATEGORIES = Object.freeze({
  main: '',
  cover_sheet: 'Civil Cover Sheet',
  summons: 'Summons',
  declaration: 'Declaration',
  exhibit: 'Exhibit',
  proposed_order: 'Proposed Order',
  fee_waiver: 'Application to proceed without prepaying fees',
  attachment: 'Other',
});

/**
 * The files in a filing package, in filing order, with the names they get
 * in the download. Documents are PDFs; attached files keep their own type.
 */
export function packageEntries(filing, { documents = new Map(), assets = new Map() } = {}) {
  const items = orderedItems(filing.items);
  return items.map((item, index) => {
    const number = String(index + 1).padStart(2, '0');
    const label = itemLabel(item, items);
    if (item.source === 'document') {
      const document = documents.get(item.documentId);
      const title = document?.title || label;
      return {
        item, number, label, title, role: item.role, kind: document?.finalVersion ? 'document' : 'missing',
        fileName: `${number}-${slugify(label === roleLabel(item.role) ? title : `${label} ${title}`)}.pdf`,
        format: 'pdf',
        version: document?.finalVersion || null,
        documentId: item.documentId,
      };
    }
    const asset = assets.get(item.assetId);
    const extension = (/\.([a-z0-9]{1,8})$/i.exec(asset?.filename || '')?.[1] || (isPdfAsset(asset) ? 'pdf' : 'bin')).toLowerCase();
    return {
      item, number, label, title: asset?.title || asset?.filename || label, role: item.role,
      kind: asset?.hasFile ? 'file' : 'missing',
      fileName: `${number}-${slugify(`${label} ${asset?.title || ''}`)}.${extension}`,
      format: isPdfAsset(asset) ? 'pdf' : extension,
      assetId: item.assetId,
    };
  });
}

/** How an entry is uploaded: as the main document, or an attachment with a category and description. */
export function uploadRole(entry) {
  if (entry.role === 'main') return { upload: 'Main document', category: '', description: entry.title };
  const category = UPLOAD_CATEGORIES[entry.role] || UPLOAD_CATEGORIES.attachment;
  return { upload: 'Attachment', category, description: describeEntry(entry.label, entry.title) };
}

// "Exhibit A: Pay stubs", but not "Proposed summons: Acme: Summons: Acme".
function describeEntry(label, title) {
  const plainLabel = text(label);
  const plainTitle = text(title);
  const lower = (value) => value.toLowerCase().replace(/[[\]]/g, '');
  if (!plainTitle || lower(plainTitle) === lower(plainLabel)) return plainLabel;
  if (lower(plainTitle).includes(lower(plainLabel))) return plainTitle;
  const detail = plainLabel.includes(':') ? plainLabel.slice(plainLabel.indexOf(':') + 1).trim() : '';
  if (detail && lower(plainTitle).includes(lower(detail))) return plainLabel;
  return `${plainLabel}: ${plainTitle}`;
}

/** Plain-language notes on a PDF ClassAct wrote (lib/pdf problems). */
export function pdfProblemNotes(problems = {}) {
  const notes = [];
  const missing = list(problems.missingCharacters);
  if (missing.length) notes.push({ level: 'warning', text: `${missing.length} character${missing.length === 1 ? '' : 's'} the PDF fonts cannot show ${missing.length === 1 ? 'was' : 'were'} left out (${missing.slice(0, 12).join(' ')}). Replace ${missing.length === 1 ? 'it' : 'them'} in the document and move it to Review again.` });
  const overflow = list(problems.overflow);
  if (overflow.length) notes.push({ level: 'warning', text: `From page ${Math.min(...overflow.map((page) => Number(page) || 1))}, text needs more pages than the page numbers allow for, so they may be off. It happens when a paragraph, table or quotation is longer than a page (split it in the document), or when the pages changed after Review (move it to Review again).` });
  if (Number(problems.images) > 0) notes.push({ level: 'warning', text: `${problems.images} picture${problems.images === 1 ? '' : 's'} could not be included.` });
  const unsupported = list(problems.unsupported);
  if (unsupported.length) notes.push({ level: 'warning', text: 'Some drawn content (a chart or embedded media) could not be included.' });
  const fonts = list(problems.substitutedFonts);
  if (fonts.length) notes.push({ level: 'info', text: `Set in ${fonts.map((name) => titleCase(name)).join(', ')}, which the PDF shows in a metric-compatible substitute (the same line and page breaks, a slightly different letterform). Times New Roman, Arial and Courier New print exactly.` });
  return notes;
}

const fileSize = (bytes) => {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
};

// Many courts cap each upload between 10 and 75 MB; above the lowest
// common cap, the sheet says to check.
const LARGE_FILE_BYTES = 10 * 1024 * 1024;

/**
 * What the person filing needs, as data for the instruction sheet: where
 * and what to file, the parties to enter, the files in upload order with
 * how to describe each, the fee and the deadline, and what is still open.
 *
 * `entries` are packageEntries, optionally with `output: { pages, bytes,
 * notes }` for files that went into the download.
 */
export function filingSheet(filing, { court, entries, requirements = [], proceeding = null, preparedAt }) {
  const summary = summarizeRequirements(requirements);
  const open = requirements.filter((entry) => entry.level === 'required' && !isDone(entry) && PRE_FILING_STEPS.has(entry.step));
  const type = filingTypeFor(filing.filingType);
  const isNew = filing.caseMode === 'new';
  const feeMethod = FEE_METHODS.find((method) => method.id === filing.fee?.method) || null;
  return {
    title: filing.title || type.label,
    preparedAt,
    filingType: type.label,
    ready: summary.readyToFile,
    open: open.map((entry) => (entry.group ? `${entry.group}: ${entry.label}` : entry.label)),
    court: {
      name: court?.name || '',
      division: court?.division || '',
      system: court?.system || '',
      efilingLabel: court?.efilingLabel || '',
      efilingUrl: court?.efilingUrl || '',
    },
    case: {
      isNew,
      number: isNew ? '' : (filing.caseNumber || proceeding?.caseNumber || ''),
      title: proceeding ? proceedingShortTitle(proceeding) : caseTitle(filing.plaintiffs, filing.defendants),
      judge: proceeding?.judge || '',
    },
    filer: filing.approval?.attorneyName
      ? { name: filing.approval.attorneyName, barNumber: filing.approval.barNumber || '' }
      : null,
    plaintiffs: list(filing.plaintiffs).map((party) => party.name).filter(Boolean),
    defendants: list(filing.defendants).map((party) => ({ name: party.name, kind: DEFENDANT_KINDS.find((kind) => kind.id === party.kind)?.label || '' })).filter((party) => party.name),
    fee: feeMethod && feeMethod.id !== 'none'
      ? { method: feeMethod.label, amount: Number.isFinite(filing.fee.amount) ? filing.fee.amount : null, waiver: feeMethod.id === 'waiver' }
      : null,
    dueDate: filing.dueDate || '',
    files: entries.map((entry) => {
      const role = uploadRole(entry);
      const output = entry.output || {};
      const notes = [...list(output.notes)];
      if (entry.kind !== 'missing' && entry.format !== 'pdf') notes.unshift({ level: 'warning', text: `Not a PDF (.${entry.format}). E-filing systems accept PDFs only: convert it, or lodge it with the clerk.` });
      if (Number(output.bytes) > LARGE_FILE_BYTES) notes.push({ level: 'warning', text: 'Larger than 10 MB. Check the court’s upload limit (in CM/ECF, under Court Information) and split it if needed.' });
      return {
        number: entry.number,
        fileName: entry.kind === 'missing' ? '' : entry.fileName,
        missing: entry.kind === 'missing',
        missingReason: entry.kind === 'missing' ? (entry.missingReason || (entry.item?.source === 'document' ? 'No version to file: move the document to Review first.' : 'The file is not on this device.')) : '',
        label: entry.label,
        title: entry.title,
        ...role,
        pages: Number(output.pages) || null,
        size: fileSize(output.bytes),
        notes,
      };
    }),
  };
}

/** The instruction sheet for the person filing (never filed), as a standalone HTML page. */
export function filingInstructionsHtml(sheet) {
  const row = (label, value) => (value ? `<tr><th scope="row">${escapeHtml(label)}</th><td>${value}</td></tr>` : '');
  const esc = escapeHtml;
  const files = sheet.files.filter((file) => !file.missing);
  const missing = sheet.files.filter((file) => file.missing);
  const efiling = sheet.court.efilingUrl
    ? `<a href="${esc(sheet.court.efilingUrl)}">${esc(sheet.court.efilingLabel || sheet.court.efilingUrl)}</a>`
    : esc(sheet.court.efilingLabel || (sheet.court.system === 'federal' ? 'CM/ECF' : ''));
  const caseValue = sheet.case.isNew
    ? `New case: this filing opens it${sheet.case.title ? ` (<i>${esc(sheet.case.title)}</i>)` : ''}`
    : [sheet.case.number ? `<span class="mono">${esc(sheet.case.number)}</span>` : 'Existing case (number not recorded)', sheet.case.title ? `<i>${esc(sheet.case.title)}</i>` : ''].filter(Boolean).join(' · ');
  const fileRows = files.map((file) => `
      <tr>
        <td class="num">${esc(file.number)}</td>
        <td><span class="mono">${esc(file.fileName)}</span>${file.pages || file.size ? `<div class="sub">${[file.pages ? `${file.pages} page${file.pages === 1 ? '' : 's'}` : '', file.size].filter(Boolean).join(' · ')}</div>` : ''}</td>
        <td>${esc(file.upload)}${file.category ? `<div class="sub">Category: ${esc(file.category)}</div>` : ''}</td>
        <td>${esc(file.description)}${file.notes.map((note) => `<div class="${note.level === 'warning' ? 'warn' : 'sub'}">${esc(note.text)}</div>`).join('')}</td>
      </tr>`).join('');
  const parties = sheet.case.isNew
    ? `<h2>Parties to enter</h2>
<p class="sub">Opening a case, the e-filing system asks for every party named in the complaint.</p>
<table>
${row('Plaintiffs', sheet.plaintiffs.length ? sheet.plaintiffs.map(esc).join('<br>') : '<span class="warn">None recorded</span>')}
${row('Defendants', sheet.defendants.length ? sheet.defendants.map((party) => `${esc(party.name)}${party.kind ? ` <span class="sub">(${esc(party.kind)})</span>` : ''}`).join('<br>') : '<span class="warn">None recorded</span>')}
</table>`
    : sheet.plaintiffs.length ? `<h2>Filed for</h2><p>${esc(sheet.plaintiffs.join('; '))}</p>` : '';
  const fee = sheet.fee
    ? `${sheet.fee.amount !== null && !sheet.fee.waiver ? `$${esc(formatMoney(sheet.fee.amount))} · ` : ''}${esc(sheet.fee.method)}`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Filing instructions (not for filing): ${esc(sheet.title)}</title>
<style>
body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c2430;background:#fff;max-width:900px;margin:32px auto;padding:0 20px}
h1{font-size:22px;margin:4px 0 2px}h2{font-size:16px;margin:26px 0 8px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:7px 10px;border-bottom:1px solid #dde2ea}
th{color:#4d5a6b;font-weight:500}tbody th{width:190px}thead th{font-size:13px}
.num{width:28px;color:#4d5a6b}.mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;word-break:break-all}
.sub{color:#5b6676;font-size:13px}.warn{color:#9a2b1f;font-size:13px}
.banner{border-radius:6px;padding:12px 14px;margin:14px 0;border:1px solid #e6dccb;background:#f8f4ec}
.banner--stop{border-color:#e3b4ad;background:#fbefed}
ol{padding-left:20px}li{margin:4px 0}
@media print{body{margin:0}a{color:inherit;text-decoration:none}}
</style></head><body>
<p class="sub">Filing instructions · for the person filing · prepared ${esc(new Date(sheet.preparedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}</p>
<h1>${esc(sheet.title)}</h1>
<p class="banner"><strong>This sheet is not filed.</strong> Upload only the numbered files listed under “Files to upload”, in that order.</p>
${!sheet.ready && sheet.open.length ? `<div class="banner banner--stop"><strong>Not ready to file.</strong> ${sheet.open.length} required item${sheet.open.length === 1 ? ' is' : 's are'} still open in ClassAct:<ul>${sheet.open.slice(0, 8).map((label) => `<li>${esc(label)}</li>`).join('')}</ul></div>` : ''}
${missing.length ? `<div class="banner banner--stop"><strong>Missing from this package:</strong><ul>${missing.map((file) => { const name = file.description || file.label; return `<li>${esc(name)}${/[.!?]$/.test(name) ? '' : '.'} ${esc(file.missingReason)}</li>`; }).join('')}</ul></div>` : ''}
<h2>Where and what</h2>
<table>
${row('Court', esc([sheet.court.name, sheet.court.division ? `${sheet.court.division} Division` : ''].filter(Boolean).join(', ')) || '<span class="warn">Not chosen</span>')}
${row('E-filing', efiling)}
${row('Case', caseValue)}
${row('Judge', esc(sheet.case.judge))}
${row('Filing', esc(sheet.filingType))}
${row('Signing attorney', sheet.filer ? `${esc(sheet.filer.name)}${sheet.filer.barNumber ? ` (Bar No. ${esc(sheet.filer.barNumber)})` : ''}` : '<span class="warn">No attorney approval recorded</span>')}
${row('Filing fee', fee)}
${row('Due', esc(sheet.dueDate))}
</table>
${parties}
<h2>Files to upload, in this order</h2>
${files.length ? `<table><thead><tr><th>#</th><th>File</th><th>Upload as</th><th>Description</th></tr></thead><tbody>${fileRows}</tbody></table>` : '<p class="warn">No files are ready.</p>'}
<p class="sub">Documents written in ClassAct are text-searchable PDF/A files with their fonts embedded, at the page size they were drafted on, with every redaction taken out. Attached files are included as they were uploaded.</p>
<h2>After filing</h2>
<ol>
<li>Keep the court’s receipt (in CM/ECF, the Notice of Electronic Filing).</li>
<li>In ClassAct, record the submission, then the court’s confirmation: the filed date, case number and docket entry. Downloading this package or opening the e-filing site records nothing.</li>
</ol>
</body></html>`;
}
