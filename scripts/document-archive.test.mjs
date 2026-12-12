// Documents' groups (In progress, Ready, History, Archive), the archive
// settings, and Submissions grouped by case.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ARCHIVE_SETTINGS, applyArchivePolicy, archiveDocument, archiveDueAt, deletionDueAt, documentStage, documentUse,
  inPreparingSubmission, loadArchiveSettings, normalizeArchiveSettings, restoreDocument, saveArchiveSettings,
} from '../lib/document-archive.js';
import { groupFilingsByCase, normalizeProceeding, proceedingForFiling, proceedingShortTitle } from '../lib/filings.js';
import { buildScheduleItems } from '../lib/schedule.js';

const NOW = new Date('2026-11-25T12:00:00Z');
const daysAgo = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();

const doc = (id, fields = {}) => ({ id, title: `Document ${id}`, campaign_id: 'c1', status: 'draft', lastDraftUpdatedAt: daysAgo(200), ...fields });
const filing = (id, status, documentIds, fields = {}) => ({
  id,
  campaign_id: 'c1',
  status,
  caseMode: 'existing',
  items: documentIds.map((documentId) => ({ source: 'document', documentId })),
  submission: status === 'submitted' || status === 'confirmed' ? { submittedAt: fields.submittedAt || daysAgo(100) } : null,
  updatedAt: daysAgo(1),
  ...fields,
});

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)) };
}

test('a document is in progress, ready, in History once filed, or archived', () => {
  const filings = [filing('f1', 'submitted', ['filed']), filing('f2', 'preparing', ['ready', 'draft'])];
  assert.equal(documentStage(doc('draft'), filings), 'in-progress');
  assert.equal(documentStage(doc('review', { status: 'review' }), filings), 'in-progress');
  assert.equal(documentStage(doc('ready', { completedAt: daysAgo(150) }), filings), 'ready');
  assert.equal(documentStage(doc('filed', { completedAt: daysAgo(150) }), filings), 'history');
  // Filed without being marked ready still counts as used.
  assert.equal(documentStage(doc('filed'), filings), 'history');
  assert.equal(documentStage(doc('filed', { archivedAt: daysAgo(1) }), filings), 'archive');
});

test('only a submitted or confirmed submission puts a document in History', () => {
  for (const status of ['preparing', 'rejected']) {
    assert.equal(documentStage(doc('d', { completedAt: daysAgo(5) }), [filing('f', status, ['d'])]), 'ready', status);
  }
  for (const status of ['submitted', 'confirmed']) {
    assert.equal(documentStage(doc('d', { completedAt: daysAgo(150) }), [filing('f', status, ['d'])]), 'history', status);
  }
  // Another document's filing does not count.
  assert.equal(documentStage(doc('d'), [filing('f', 'submitted', ['other'])]), 'in-progress');
});

test('a filed document redrafted since it was filed is back in progress, or Ready once marked ready again', () => {
  const filings = [filing('f', 'confirmed', ['d'], { submittedAt: daysAgo(30) })];
  assert.equal(documentStage(doc('d', { lastDraftUpdatedAt: daysAgo(10) }), filings), 'in-progress');
  assert.equal(documentStage(doc('d', { lastDraftUpdatedAt: daysAgo(10), completedAt: daysAgo(5) }), filings), 'ready');
});

test('documentUse gives the first filing date across submissions', () => {
  const filings = [
    filing('late', 'confirmed', ['d'], { submittedAt: daysAgo(10) }),
    filing('early', 'submitted', ['d'], { submittedAt: daysAgo(40) }),
    filing('prep', 'preparing', ['d']),
  ];
  const use = documentUse(doc('d'), filings);
  assert.deepEqual(use.filed.map((entry) => entry.id), ['late', 'early']);
  assert.equal(use.usedAt, daysAgo(40));
});

test('archive settings normalise to the offered choices and default to 90 days, never deleting', () => {
  assert.deepEqual(normalizeArchiveSettings(null), DEFAULT_ARCHIVE_SETTINGS);
  assert.deepEqual(normalizeArchiveSettings({ archiveAfterDays: 13, deleteAfterDays: 'x' }), DEFAULT_ARCHIVE_SETTINGS);
  assert.deepEqual(normalizeArchiveSettings({ archiveAfterDays: null, deleteAfterDays: 365 }), { archiveAfterDays: null, deleteAfterDays: 365 });
  assert.deepEqual(normalizeArchiveSettings({ archiveAfterDays: 0, deleteAfterDays: null }), { archiveAfterDays: 0, deleteAfterDays: null });
  const storage = memoryStorage();
  assert.deepEqual(loadArchiveSettings(storage), DEFAULT_ARCHIVE_SETTINGS);
  saveArchiveSettings(storage, { archiveAfterDays: 30, deleteAfterDays: 90 });
  assert.deepEqual(loadArchiveSettings(storage), { archiveAfterDays: 30, deleteAfterDays: 90 });
  storage.setItem('classact.documentArchive', '{broken');
  assert.deepEqual(loadArchiveSettings(storage), DEFAULT_ARCHIVE_SETTINGS);
});

test('History moves to the archive after the chosen time; restoring starts the time again', () => {
  const filings = [filing('f', 'submitted', ['d'], { submittedAt: daysAgo(100) })];
  const settings = { archiveAfterDays: 90, deleteAfterDays: null };
  assert.equal(archiveDueAt(doc('d'), filings, settings), daysAgo(10));
  assert.equal(archiveDueAt(doc('d'), filings, { archiveAfterDays: null }), null);
  assert.equal(archiveDueAt(doc('d', { completedAt: daysAgo(150) }), [], settings), null, 'not filed: not in History');
  const restored = restoreDocument(archiveDocument(doc('d'), new Date(daysAgo(5))), new Date(daysAgo(2)));
  assert.equal(restored.archivedAt, undefined);
  assert.equal(documentStage(restored, filings), 'history');
  assert.equal(archiveDueAt(restored, filings, settings), new Date(new Date(daysAgo(2)).getTime() + 90 * 86400000).toISOString());
});

test('the policy archives what is due and deletes archived documents only when their time is up', () => {
  const filings = [
    filing('f1', 'submitted', ['due', 'recent'], { submittedAt: daysAgo(100) }),
    filing('f2', 'confirmed', ['recent'], { submittedAt: daysAgo(100) }),
    filing('prep', 'preparing', ['held']),
  ];
  const documents = [
    doc('due'),
    doc('recent', { lastDraftUpdatedAt: daysAgo(50) }), // redrafted since filing: in progress, not archived
    doc('old-archive', { archivedAt: daysAgo(400), archivedBy: 'person' }),
    doc('new-archive', { archivedAt: daysAgo(10), archivedBy: 'person' }),
    doc('held', { archivedAt: daysAgo(400), archivedBy: 'person' }), // in a submission being prepared
    doc('draft'),
  ];
  const keep = applyArchivePolicy(documents, filings, { archiveAfterDays: 90, deleteAfterDays: null }, NOW);
  assert.deepEqual(keep.archived, ['due']);
  assert.deepEqual(keep.toDelete, []);
  const archivedNow = keep.documents.find((document) => document.id === 'due');
  assert.equal(archivedNow.archivedAt, NOW.toISOString());
  assert.equal(archivedNow.archivedBy, 'settings');
  assert.equal(documentStage(archivedNow, filings), 'archive');

  const purge = applyArchivePolicy(documents, filings, { archiveAfterDays: 90, deleteAfterDays: 365 }, NOW);
  assert.deepEqual(purge.toDelete, ['old-archive']);
  assert.ok(inPreparingSubmission(documents.find((document) => document.id === 'held'), filings));

  // Archived "as soon as it is filed" and deleted after 30 days in the same pass only once both times are up.
  const immediate = applyArchivePolicy([doc('due')], filings, { archiveAfterDays: 0, deleteAfterDays: 30 }, NOW);
  assert.deepEqual(immediate.archived, ['due']);
  assert.deepEqual(immediate.toDelete, []);
  assert.equal(deletionDueAt(immediate.documents[0], { deleteAfterDays: 30 }), new Date(NOW.getTime() + 30 * 86400000).toISOString());

  const untouched = applyArchivePolicy(documents, filings, { archiveAfterDays: null, deleteAfterDays: null }, NOW);
  assert.deepEqual([untouched.archived, untouched.toDelete], [[], []]);
  assert.equal(untouched.documents[0], documents[0], 'unchanged records are returned as they were');
});

test('archived documents leave the schedule', () => {
  const items = buildScheduleItems({
    deadlines: [],
    submissions: [doc('a', { date: '2026-12-01' }), doc('b', { date: '2026-12-02', archivedAt: daysAgo(1) })],
    campaignId: 'c1',
    now: NOW,
  });
  assert.deepEqual(items.filter((item) => item.kind === 'submission').map((item) => item.id), ['a']);
});

test('submissions group by case, then new cases and submissions with no case', () => {
  const rivera = normalizeProceeding({ id: 'p1', title: 'Rivera v. Acme', caseNumber: '3:26-cv-01234' });
  const unnamed = normalizeProceeding({ id: 'p2', caseNumber: '1:25-cv-9', plaintiffs: [{ name: 'Jane Doe' }, { name: 'Sam Roe' }], defendants: [{ name: 'Acme Corp.' }] });
  const opened = normalizeProceeding({ id: 'p3', caseNumber: '2:26-cv-7', sourceFilingId: 'complaint' });
  const empty = normalizeProceeding({ id: 'p4', title: 'No filings yet', caseNumber: '9' });
  const proceedings = [rivera, unnamed, opened, empty];
  assert.equal(proceedingShortTitle(rivera), 'Rivera v. Acme');
  assert.equal(proceedingShortTitle(unnamed), 'Doe et al. v. Acme Corp.');
  assert.equal(proceedingShortTitle(normalizeProceeding({ id: 'x', caseNumber: '4:26-cv-1' })), '4:26-cv-1');

  const filings = [
    filing('confirmed-motion', 'confirmed', [], { proceedingId: 'p1' }),
    filing('preparing-motion', 'preparing', [], { proceedingId: 'p1', dueDate: '2026-12-10' }),
    filing('by-number', 'submitted', [], { caseNumber: '1:25-CV-9' }),
    filing('complaint', 'confirmed', [], { caseMode: 'new' }),
    filing('new-complaint', 'preparing', [], { caseMode: 'new' }),
    filing('unknown-case', 'preparing', [], { caseNumber: '5:00-cv-1' }),
  ];
  assert.equal(proceedingForFiling(filings[2], proceedings)?.id, 'p2', 'matched by case number');
  assert.equal(proceedingForFiling(filings[3], proceedings)?.id, 'p3', 'the case a new-case filing opened');
  assert.equal(proceedingForFiling(filings[5], proceedings), null);

  const groups = groupFilingsByCase(filings, proceedings);
  assert.deepEqual(groups.map((group) => group.key), ['p1', 'p2', 'p3', 'new-case', 'no-case']);
  assert.deepEqual(groups[0].filings.map((entry) => entry.id), ['preparing-motion', 'confirmed-motion'], 'preparing before confirmed');
  assert.deepEqual(groups[3].filings.map((entry) => entry.id), ['new-complaint']);
  assert.deepEqual(groups[4].filings.map((entry) => entry.id), ['unknown-case']);
});
