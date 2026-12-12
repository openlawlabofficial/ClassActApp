/**
 * Where a document stands in Documents, and the archive settings.
 *
 *   In progress  being drafted or reviewed
 *   Ready        marked as ready in Review, not yet filed
 *   History      filed with the court in a submission (submitted or
 *                confirmed) and not changed since
 *   Archive      moved out of History, by hand or by the archive settings
 *
 * The archive settings say how long a document stays in History before it
 * moves to the archive, and whether (and when) archived documents are
 * deleted. A submission keeps its own copy of every document version it
 * filed, so deleting a document never loses the filing record.
 *
 * Pure functions only: app.js stores the settings and applies the result.
 */

export const ARCHIVE_SETTINGS_KEY = 'classact.documentArchive';

const DAY = 24 * 60 * 60 * 1000;

/** How long a document stays in History before it moves to the archive. */
export const ARCHIVE_AFTER_OPTIONS = [
  { days: 0, label: 'As soon as it is filed' },
  { days: 30, label: '30 days after filing' },
  { days: 90, label: '90 days after filing' },
  { days: 180, label: '6 months after filing' },
  { days: 365, label: '1 year after filing' },
  { days: null, label: 'Never: keep it in History' },
];

/** How long an archived document is kept before it is deleted. */
export const DELETE_AFTER_OPTIONS = [
  { days: null, label: 'Never: keep archived documents' },
  { days: 30, label: '30 days after archiving' },
  { days: 90, label: '90 days after archiving' },
  { days: 365, label: '1 year after archiving' },
  { days: 365 * 3, label: '3 years after archiving' },
  { days: 365 * 7, label: '7 years after archiving' },
];

export const DEFAULT_ARCHIVE_SETTINGS = Object.freeze({ archiveAfterDays: 90, deleteAfterDays: null });

const FILED_STATUSES = new Set(['submitted', 'confirmed']);
const PREPARING_STATUSES = new Set(['preparing', 'rejected']);

const allowedDays = (value, options, fallback) => {
  if (value === null) return options.some((option) => option.days === null) ? null : fallback;
  const days = Number(value);
  return options.some((option) => option.days === days) ? days : fallback;
};

export function normalizeArchiveSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return {
    archiveAfterDays: 'archiveAfterDays' in settings
      ? allowedDays(settings.archiveAfterDays, ARCHIVE_AFTER_OPTIONS, DEFAULT_ARCHIVE_SETTINGS.archiveAfterDays)
      : DEFAULT_ARCHIVE_SETTINGS.archiveAfterDays,
    deleteAfterDays: 'deleteAfterDays' in settings
      ? allowedDays(settings.deleteAfterDays, DELETE_AFTER_OPTIONS, DEFAULT_ARCHIVE_SETTINGS.deleteAfterDays)
      : DEFAULT_ARCHIVE_SETTINGS.deleteAfterDays,
  };
}

export function loadArchiveSettings(storage) {
  try {
    return normalizeArchiveSettings(JSON.parse(storage?.getItem(ARCHIVE_SETTINGS_KEY) || 'null'));
  } catch {
    return normalizeArchiveSettings(null);
  }
}

export function saveArchiveSettings(storage, settings) {
  const next = normalizeArchiveSettings(settings);
  storage?.setItem(ARCHIVE_SETTINGS_KEY, JSON.stringify(next));
  return next;
}

const time = (value) => {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

const includesDocument = (filing, documentId) => (filing?.items || [])
  .some((item) => item?.source === 'document' && item.documentId === documentId);

/**
 * The filed submissions a document was used in, and when it was first filed.
 * Only submissions recorded as submitted or confirmed count: a submission
 * still being prepared has not used the document yet.
 */
export function documentUse(document, filings = []) {
  const filed = (filings || []).filter((filing) => FILED_STATUSES.has(filing?.status) && includesDocument(filing, document?.id));
  const times = filed.map((filing) => time(filing.submission?.submittedAt) ?? time(filing.confirmation?.filedDate) ?? time(filing.updatedAt))
    .filter((value) => value !== null);
  return { filed, usedAt: times.length ? new Date(Math.min(...times)).toISOString() : null };
}

/**
 * The group a document belongs in: 'archive', 'history', 'ready' or
 * 'in-progress'. A filed document that has been redrafted since it was filed
 * is back in progress (or Ready once it is marked ready again).
 */
export function documentStage(document, filings = []) {
  if (!document) return 'in-progress';
  if (document.archivedAt) return 'archive';
  const { usedAt } = documentUse(document, filings);
  if (usedAt) {
    const filedAt = time(usedAt);
    const changed = time(document.lastDraftUpdatedAt);
    const markedReady = time(document.completedAt);
    const workedOnSince = (changed !== null && changed > filedAt) || (markedReady !== null && markedReady > filedAt);
    if (!workedOnSince) return 'history';
  }
  return document.completedAt ? 'ready' : 'in-progress';
}

/** When a document in History moves to the archive under these settings, or null. */
export function archiveDueAt(document, filings, settings) {
  const { archiveAfterDays } = normalizeArchiveSettings(settings);
  if (archiveAfterDays === null || documentStage(document, filings) !== 'history') return null;
  const { usedAt } = documentUse(document, filings);
  // Restoring a document from the archive starts its time in History again.
  const from = Math.max(time(usedAt) ?? 0, time(document.restoredAt) ?? 0);
  return new Date(from + archiveAfterDays * DAY).toISOString();
}

/** When an archived document is deleted under these settings, or null. */
export function deletionDueAt(document, settings) {
  const { deleteAfterDays } = normalizeArchiveSettings(settings);
  const archivedAt = time(document?.archivedAt);
  if (deleteAfterDays === null || archivedAt === null) return null;
  return new Date(archivedAt + deleteAfterDays * DAY).toISOString();
}

/** True while a submission still being prepared includes the document. */
export function inPreparingSubmission(document, filings = []) {
  return (filings || []).some((filing) => !filing?.archivedAt && PREPARING_STATUSES.has(filing?.status) && includesDocument(filing, document?.id));
}

/**
 * Applies the archive settings: documents whose time in History is up are
 * archived, and archived documents whose time is up are listed for deletion.
 * A document in a submission still being prepared is never deleted.
 *
 * Returns the documents (with `archivedAt` set where they were archived),
 * the ids archived, and the ids to delete.
 */
export function applyArchivePolicy(documents = [], filings = [], settings, now = new Date()) {
  const current = now.getTime();
  const archived = [];
  const toDelete = [];
  const next = (documents || []).map((document) => {
    if (!document) return document;
    let record = document;
    const due = archiveDueAt(record, filings, settings);
    if (due && time(due) <= current) {
      record = { ...record, archivedAt: new Date(current).toISOString(), archivedBy: 'settings' };
      archived.push(record.id);
    }
    const deleteAt = deletionDueAt(record, settings);
    if (deleteAt && time(deleteAt) <= current && !inPreparingSubmission(record, filings)) toDelete.push(record.id);
    return record;
  });
  return { documents: next, archived, toDelete };
}

export function archiveDocument(document, now = new Date()) {
  return { ...document, archivedAt: now.toISOString(), archivedBy: 'person' };
}

export function restoreDocument(document, now = new Date()) {
  const { archivedAt, archivedBy, ...rest } = document;
  return { ...rest, restoredAt: now.toISOString() };
}

export const archiveAfterLabel = (days) => ARCHIVE_AFTER_OPTIONS.find((option) => option.days === days)?.label || '';
export const deleteAfterLabel = (days) => DELETE_AFTER_OPTIONS.find((option) => option.days === days)?.label || '';
