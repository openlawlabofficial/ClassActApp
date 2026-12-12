// Submissions (court filings): courts, the requirement engine, privacy
// scanning, status changes, deadlines, the package and the ZIP writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COURTS, courtLabel, findCourt, hasCourt, resolveCourt, safeHttpUrl } from '../lib/courts.js';
import {
  analyzeDocumentContent, applyProceeding, archiveFiling, buildRequirements, caseTitle, createFiling, displayStatus,
  filingScheduleEntries, itemLabel, markRejected, markSubmitted, normalizeFiling, orderedItems, outstandingActions,
  FILING_INSTRUCTIONS_FILE, filingInstructionsHtml, filingSheet, isPdfAsset, packageEntries, packageFingerprint, partiesFingerprint, pdfProblemNotes, uploadRole, proceedingFromFiling,
  recordConfirmation, reopenPreparation, restoreFiling, scanPrivacy, suggestedPlaintiffs, suggestedTasks, summarizeRequirements,
} from '../lib/filings.js';
import { crc32, createZip } from '../lib/zip.js';
import { formatRoute, parseRoute } from '../lib/ui/router.js';
import { buildScheduleItems } from '../lib/schedule.js';

const NOW = new Date('2026-11-21T10:00:00Z');

test('every U.S. district court is listed once, with a CM/ECF address and a Bluebook abbreviation', () => {
  const federal = COURTS.filter((court) => court.system === 'federal');
  assert.equal(federal.length, 94);
  assert.equal(new Set(COURTS.map((court) => court.id)).size, COURTS.length);
  assert.equal(findCourt('us-cand').shortName, 'N.D. Cal.');
  assert.equal(findCourt('us-nysd').shortName, 'S.D.N.Y.');
  assert.equal(findCourt('us-mad').shortName, 'D. Mass.');
  assert.equal(findCourt('us-wvsd').shortName, 'S.D. W. Va.');
  assert.equal(findCourt('us-dcd').shortName, 'D.D.C.');
  assert.equal(findCourt('us-cand').efilingUrl, 'https://ecf.cand.uscourts.gov/');
  assert.equal(findCourt('us-cacd').formatting.minFontPt, 14);
  assert.ok(findCourt('us-cand').formatting.lineNumbers);
  assert.equal(findCourt('us-cand').newCaseFee, 405);
});

test('another court keeps its typed name, and only http(s) e-filing links are kept', () => {
  assert.equal(hasCourt({ id: 'other', name: '' }), false);
  assert.equal(hasCourt({ id: 'other', name: 'Court of Federal Claims' }), true);
  assert.equal(resolveCourt({ id: 'other', name: 'Court of Federal Claims', efilingUrl: 'javascript:alert(1)' }).efilingUrl, '');
  assert.equal(safeHttpUrl('https://ecf.cofc.uscourts.gov'), 'https://ecf.cofc.uscourts.gov/');
  assert.equal(courtLabel({ id: 'us-cand', division: 'San Jose' }), 'N.D. Cal. · San Jose');
});

const campaign = {
  id: 'c1',
  title: 'Overtime',
  court_id: 'us-cand',
  court_division: 'Oakland',
  proceedings: [
    { id: 'p1', title: 'Rivera v. Acme', caseNumber: '3:26-cv-01234', court: { id: 'us-cand', division: 'Oakland' }, plaintiffs: [{ id: 'a', name: 'Ana Rivera', participantId: 'r1' }], defendants: [{ id: 'd', name: 'Acme Logistics, Inc.', kind: 'organisation' }] },
  ],
};
const participants = [
  { id: 'r1', full_legal_name: 'Ana Rivera', party_role: 'plaintiff' },
  { id: 'r2', full_legal_name: 'Ben Okafor', party_role: 'proposed_plaintiff' },
  { id: 'r3', full_legal_name: 'Cara Lin', party_role: 'proposed_plaintiff' },
  { id: 'r4', full_legal_name: 'Dee Moss' },
];

test('a complaint opens a new case in the campaign court, suggesting the proposed plaintiffs', () => {
  const filing = createFiling({ campaign, participants, filingType: 'complaint', now: NOW, id: 'f1' });
  assert.equal(filing.caseMode, 'new');
  assert.deepEqual(filing.court, { id: 'us-cand', division: 'Oakland' });
  assert.deepEqual(filing.plaintiffs.map((party) => party.name), ['Ben Okafor', 'Cara Lin']);
  assert.equal(filing.status, 'preparing');
  assert.equal(filing.history[0].event, 'Created');
});

test('a motion files in the existing case and keeps its actual named parties', () => {
  const filing = createFiling({ campaign, participants, filingType: 'motion', now: NOW, id: 'f2' });
  assert.equal(filing.caseMode, 'existing');
  assert.equal(filing.proceedingId, 'p1');
  assert.equal(filing.caseNumber, '3:26-cv-01234');
  assert.deepEqual(filing.plaintiffs.map((party) => party.name), ['Ana Rivera']);
  assert.deepEqual(filing.defendants.map((party) => party.name), ['Acme Logistics, Inc.']);
  assert.deepEqual(suggestedPlaintiffs(participants, { caseMode: 'existing' }).map((party) => party.name), ['Ana Rivera']);
  const moved = applyProceeding({ ...filing, caseNumber: '' }, campaign.proceedings[0]);
  assert.equal(moved.caseNumber, '3:26-cv-01234');
});

test('case titles use surnames for people and full names for organisations', () => {
  assert.equal(caseTitle([{ name: 'Ana Rivera' }, { name: 'Ben Okafor' }], [{ name: 'Acme Logistics, Inc.', kind: 'organisation' }]), 'Rivera et al. v. Acme Logistics, Inc.');
  assert.equal(caseTitle([{ name: 'Ana Rivera' }], [{ name: 'John Smith', kind: 'individual' }]), 'Rivera v. Smith');
  assert.equal(caseTitle([{ name: 'Robert Hale Jr.' }], [{ name: 'Acme' }]), 'Hale v. Acme');
});

const SIGNED_DOCUMENT = {
  type: 'doc',
  content: [
    { type: 'courtHeading', content: [{ type: 'heading', content: [{ type: 'text', text: 'UNITED STATES DISTRICT COURT' }] }] },
    { type: 'captionBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Case No. ' }, { type: 'documentField', attrs: { fieldName: 'caseNumber' }, content: [{ type: 'text', text: '3:26-CV-01234' }] }] }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Plaintiff Ana Rivera, SSN 123-45-6789, was born on March 3, 1990.' }] },
    { type: 'signatureBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '/s/ Jordan Lee' }] }] },
  ],
};

test('document analysis finds captions, signatures, field values and text', () => {
  const analysis = analyzeDocumentContent(SIGNED_DOCUMENT);
  assert.ok(analysis.hasCaption);
  assert.ok(analysis.hasCourtHeading);
  assert.ok(analysis.hasSignature);
  assert.deepEqual(analysis.fieldValues.get('caseNumber'), ['3:26-CV-01234']);
  assert.match(analysis.text, /UNITED STATES DISTRICT COURT\n/);
  assert.equal(analyzeDocumentContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Respectfully, /s/ J. Lee' }] }] }).hasSignature, true);
  assert.equal(analysis.bodyFontPt, 12);
  const small = analyzeDocumentContent({ type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Most of the body is set smaller than the rules allow.', marks: [{ type: 'textStyle', attrs: { fontSize: '14px' } }] }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Heading' }] },
  ] });
  assert.equal(small.bodyFontPt, 10.5);
});

test('the privacy scan flags Rule 5.2 identifiers and leaves case numbers and last-four numbers alone', () => {
  const findings = scanPrivacy([
    'Her SSN is 123-45-6789 and her date of birth: 04/12/1988.',
    'Account number 4417 1234 5678 9113 was charged. Card ending 9113.',
    'Case No. 3:26-cv-01234. Filed 11/21/2026. Docket entry 12.',
  ].join('\n'));
  const kinds = findings.map((finding) => finding.kind);
  assert.deepEqual(kinds, ['ssn', 'birth-date', 'account']);
  assert.equal(findings[0].value, '123-45-6789');
  assert.equal(findings[1].value, '04/12/1988');
  assert.match(findings[2].value, /4417 1234 5678 9113/);
  assert.equal(scanPrivacy('Born in 1988. Last four digits: 6789.').length, 0);
});

function documentFacts(id, overrides = {}) {
  const analysis = analyzeDocumentContent(overrides.json || SIGNED_DOCUMENT);
  return {
    id, exists: true, title: overrides.title || id, hasContent: true, updatedAt: '2026-11-20T00:00:00Z',
    finalVersion: overrides.draft ? null : { renderId: `render-${id}`, createdAt: '2026-11-20T00:00:00Z', label: '20 Nov' },
    settings: { pageSize: 'letter', orientation: 'portrait', fontSizePt: 12, pageNumbering: true, lineNumbering: true, ...(overrides.settings || {}) },
    analysis,
    privacy: scanPrivacy(analysis.text),
  };
}

test('requirements adapt to a new federal case: cover sheet, a summons per defendant and the filing fee', () => {
  let filing = createFiling({ campaign, participants, filingType: 'complaint', now: NOW, id: 'f3', mainDocumentId: 'doc-main' });
  filing = { ...filing, defendants: [{ id: 'd1', name: 'Acme Logistics, Inc.', kind: 'organisation' }, { id: 'd2', name: 'Acme Staffing LLC', kind: 'organisation' }] };
  const documents = new Map([['doc-main', documentFacts('doc-main', { settings: { fontSizePt: 11 } })]]);
  const requirements = buildRequirements(filing, { documents, now: NOW });
  const byId = new Map(requirements.map((entry) => [entry.id, entry]));
  assert.equal(byId.get('court').status, 'met');
  assert.equal(byId.get('division').status, 'met');
  assert.equal(byId.has('case-number'), false, 'a new case has no number yet');
  assert.equal(byId.get('cover-sheet').level, 'required');
  assert.equal(byId.get('cover-sheet').status, 'open');
  assert.equal(byId.get('summons').status, 'open');
  assert.match(byId.get('fee').detail, /\$405/);
  const itemId = filing.items[0].id;
  assert.equal(byId.get(`final:${itemId}`).status, 'met');
  assert.equal(byId.get(`font-size:${itemId}`).status, 'attention');
  assert.equal(byId.get(`line-numbers:${itemId}`).status, 'met');
  assert.equal(byId.get(`privacy-scan:${itemId}`).status, 'attention');
  assert.equal(byId.get(`privacy-scan:${itemId}`).findings.length, 2);
  assert.equal(byId.get('privacy-review').kind, 'manual');
  assert.equal(byId.get(`privacy-scan:${itemId}`).kind, 'auto');
  const summary = summarizeRequirements(requirements);
  assert.equal(summary.readyToFile, false);
  assert.ok(summary.automatic.length && summary.manual.length);
  assert.equal(displayStatus(filing, summary), 'preparing');

  // One summons covers one of two defendants: attention, not done.
  const withSummons = { ...filing, items: [...filing.items, { id: 's1', role: 'summons', source: 'document', documentId: 'doc-s1', forParty: 'Acme Logistics, Inc.', addedAt: NOW.toISOString() }] };
  const summons = buildRequirements(withSummons, { documents }).find((entry) => entry.id === 'summons');
  assert.equal(summons.status, 'attention');
  assert.match(summons.detail, /1 of 2/);
});

test('a motion in an existing case has no cover sheet or summons, recommends a proposed order and checks the case number', () => {
  const filing = createFiling({ campaign, participants, filingType: 'motion', now: NOW, id: 'f4', mainDocumentId: 'doc-main' });
  const requirements = buildRequirements(filing, { documents: new Map([['doc-main', documentFacts('doc-main')]]) });
  const ids = new Set(requirements.map((entry) => entry.id));
  assert.equal(ids.has('cover-sheet'), false);
  assert.equal(ids.has('summons'), false);
  assert.equal(requirements.find((entry) => entry.id === 'proposed-order').level, 'recommended');
  assert.equal(requirements.find((entry) => entry.id === 'case-number').status, 'met');
  assert.equal(requirements.find((entry) => entry.id === `case-number-in-document:${filing.items[0].id}`).status, 'met');
  assert.match(requirements.find((entry) => entry.id === 'fee').detail, /no fee/i);
});

test('a draft document is not ready to file until it has a Review render', () => {
  const filing = createFiling({ campaign, participants, filingType: 'motion', now: NOW, id: 'f5', mainDocumentId: 'doc-main' });
  const requirements = buildRequirements(filing, { documents: new Map([['doc-main', documentFacts('doc-main', { draft: true })]]) });
  const final = requirements.find((entry) => entry.id.startsWith('final:'));
  assert.equal(final.status, 'open');
  assert.match(final.detail, /Move it to Review/);
  assert.deepEqual(final.action, { type: 'open-document', documentId: 'doc-main' });
});

test('waivers need a waivable requirement, and confirmations go stale when what they confirmed changes', () => {
  const documents = new Map([['doc-main', documentFacts('doc-main')]]);
  let filing = createFiling({ campaign, participants, filingType: 'motion', now: NOW, id: 'f6', mainDocumentId: 'doc-main' });
  filing = normalizeFiling({
    ...filing,
    waived: { 'proposed-order': { at: NOW.toISOString(), reason: 'Judge does not want one' }, court: { at: NOW.toISOString(), reason: 'no' } },
    confirmations: { 'parties-confirmed': { at: NOW.toISOString(), fingerprint: partiesFingerprint(filing) } },
    approval: { attorneyName: 'Jordan Lee', barNumber: '123456', approvedAt: NOW.toISOString(), fingerprint: packageFingerprint(filing, { documents }) },
  });
  let requirements = buildRequirements(filing, { documents });
  const byId = () => new Map(requirements.map((entry) => [entry.id, entry]));
  assert.equal(byId().get('proposed-order').status, 'waived');
  assert.equal(byId().get('court').status, 'met', 'a non-waivable requirement ignores a waiver');
  assert.equal(byId().get('parties-confirmed').status, 'met');
  assert.equal(byId().get('attorney-approval').status, 'met');

  const changedParties = { ...filing, defendants: [...filing.defendants, { id: 'd9', name: 'Acme Holdings', kind: 'organisation' }] };
  requirements = buildRequirements(changedParties, { documents });
  assert.equal(byId().get('parties-confirmed').status, 'attention');

  const redrafted = new Map([['doc-main', { ...documentFacts('doc-main'), finalVersion: { renderId: 'render-2', createdAt: '2026-11-21T00:00:00Z' } }]]);
  requirements = buildRequirements(filing, { documents: redrafted });
  assert.equal(byId().get('attorney-approval').status, 'attention', 'approval is bound to the versions approved');
});

test('package items are ordered by role, exhibits are lettered, and files are named in order', () => {
  const items = [
    { id: 'x2', role: 'exhibit', source: 'asset', assetId: 'a2' },
    { id: 'm', role: 'main', source: 'document', documentId: 'doc-main' },
    { id: 'x1', role: 'exhibit', source: 'asset', assetId: 'a1' },
    { id: 'po', role: 'proposed_order', source: 'document', documentId: 'doc-order' },
  ];
  assert.deepEqual(orderedItems(items).map((item) => item.id), ['m', 'x2', 'x1', 'po']);
  assert.equal(itemLabel(items[0], items), 'Exhibit A');
  assert.equal(itemLabel(items[2], items), 'Exhibit B');
  const filing = normalizeFiling({ id: 'f7', campaign_id: 'c1', filingType: 'motion', court: { id: 'us-cand' }, items });
  const entries = packageEntries(filing, {
    documents: new Map([['doc-main', documentFacts('doc-main', { title: 'Motion to Compel' })], ['doc-order', documentFacts('doc-order', { title: 'Order', draft: true })]]),
    assets: new Map([['a2', { id: 'a2', title: 'Pay stubs', filename: 'stubs.PDF', hasFile: true }], ['a1', { id: 'a1', title: 'Emails', filename: 'emails.pdf', hasFile: false }]]),
  });
  assert.deepEqual(entries.map((entry) => entry.fileName), ['01-motion-to-compel.pdf', '02-exhibit-a-pay-stubs.pdf', '03-exhibit-b-emails.pdf', '04-order.pdf'], 'documents are filed as PDFs');
  assert.deepEqual(entries.map((entry) => entry.kind), ['document', 'file', 'missing', 'missing']);
  assert.deepEqual(entries.map((entry) => entry.format), ['pdf', 'pdf', 'pdf', 'pdf']);
  assert.deepEqual(uploadRole(entries[0]), { upload: 'Main document', category: '', description: 'Motion to Compel' });
  assert.deepEqual(uploadRole(entries[1]), { upload: 'Attachment', category: 'Exhibit', description: 'Exhibit A: Pay stubs' });
  assert.deepEqual(uploadRole(entries[3]), { upload: 'Attachment', category: 'Proposed Order', description: 'Proposed order: Order' });
  assert.equal(uploadRole({ role: 'summons', label: 'Proposed summons: Acme Logistics, Inc.', title: 'Summons: Acme Logistics, Inc.' }).description, 'Proposed summons: Acme Logistics, Inc.');
  assert.equal(uploadRole({ role: 'proposed_order', label: 'Proposed order', title: '[Proposed] Order Granting Class Certification' }).description, '[Proposed] Order Granting Class Certification');
});

test('the package holds only what is uploaded, with an instruction sheet that is not filed', () => {
  const items = [
    { id: 'm', role: 'main', source: 'document', documentId: 'doc-main' },
    { id: 'x1', role: 'exhibit', source: 'asset', assetId: 'a1' },
    { id: 'cs', role: 'cover_sheet', source: 'asset', assetId: 'a2' },
  ];
  const filing = normalizeFiling({
    id: 'f9', campaign_id: 'c1', filingType: 'complaint', caseMode: 'new', court: { id: 'us-cand', division: 'Oakland' }, items,
    plaintiffs: [{ id: 'p1', name: 'Ana Rivera' }], defendants: [{ id: 'd1', name: 'Acme Logistics, Inc.', kind: 'organisation' }],
    approval: { attorneyName: 'Jordan Lee', barNumber: '123456', approvedAt: NOW.toISOString() },
    fee: { method: 'online', amount: 405 }, dueDate: '2026-12-01',
    waived: { 'local-rules': { reason: 'internal reason <b>', by: 'x', at: NOW.toISOString() } },
  });
  const context = {
    documents: new Map([['doc-main', documentFacts('doc-main', { title: 'Class Action Complaint' })]]),
    assets: new Map([['a1', { id: 'a1', title: 'Contract', filename: 'contract.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', hasFile: true }], ['a2', { id: 'a2', title: 'JS 44', filename: 'js44.pdf', type: 'application/pdf', hasFile: true }]]),
  };
  assert.equal(isPdfAsset({ filename: 'scan.PDF' }), true);
  assert.equal(isPdfAsset({ filename: 'contract.docx' }), false);
  const requirements = buildRequirements(filing, context);
  const pdfCheck = requirements.find((entry) => entry.id === 'pdf:x1');
  assert.equal(pdfCheck.status, 'attention', 'an attachment that is not a PDF needs attention');
  assert.equal(pdfCheck.waivable, true, 'it can be marked not needed when lodged with the clerk');
  assert.equal(requirements.find((entry) => entry.id === 'pdf:cs').status, 'met');
  assert.equal(requirements.some((entry) => entry.id === 'pdf-ready'), false, 'ClassAct writes the PDFs; no manual “saved as PDF” step');

  const entries = packageEntries(filing, context);
  entries[0].output = { pages: 12, bytes: 84000, notes: pdfProblemNotes({ substitutedFonts: ['georgia'], missingCharacters: [] }) };
  entries[1].output = { bytes: 11 * 1024 * 1024 };
  entries[2].output = { bytes: 20000 };
  const sheet = filingSheet(filing, { court: resolveCourt(filing.court), entries, requirements, preparedAt: NOW.toISOString() });
  assert.equal(sheet.case.isNew, true);
  assert.deepEqual(sheet.files.map((file) => file.fileName), ['01-class-action-complaint.pdf', '02-civil-cover-sheet-js-44.pdf', '03-exhibit-a-contract.docx']);
  assert.deepEqual(sheet.files.map((file) => file.upload), ['Main document', 'Attachment', 'Attachment']);
  assert.equal(sheet.files[0].pages, 12);
  assert.match(sheet.files[2].notes[0].text, /Not a PDF/);
  assert.match(sheet.files[1].notes.at(-1).text, /Larger than 10 MB/);
  assert.equal(sheet.ready, false);
  assert.ok(sheet.open.length > 0);

  const page = filingInstructionsHtml(sheet);
  assert.equal(FILING_INSTRUCTIONS_FILE, '00-filing-instructions-not-for-filing.html');
  assert.match(page, /This sheet is not filed/);
  assert.match(page, /Files to upload, in this order/);
  assert.match(page, /Parties to enter/);
  assert.match(page, /Acme Logistics, Inc\./);
  assert.match(page, /Jordan Lee \(Bar No\. 123456\)/);
  assert.match(page, /\$405/);
  assert.match(page, /Category: Civil Cover Sheet/);
  assert.match(page, /Not ready to file/);
  assert.match(page, /metric-compatible substitute/);
  // ClassAct's internal record is not in what goes to the court.
  assert.doesNotMatch(page, /internal reason/, 'reasons for items marked not needed stay in ClassAct');
  assert.doesNotMatch(page, /manifest/i);
  assert.doesNotMatch(filingInstructionsHtml({ ...sheet, title: '<script>x</script>' }), /<script>x/);

  assert.deepEqual(pdfProblemNotes({}), []);
  assert.equal(pdfProblemNotes({ missingCharacters: ['\u65e5'] })[0].level, 'warning');
  assert.equal(pdfProblemNotes({ overflow: [1] })[0].level, 'warning');
});

test('status moves from prepared to submitted to confirmed, keeps history, and can be returned or archived', () => {
  let filing = createFiling({ campaign, participants, filingType: 'complaint', now: NOW, id: 'f8' });
  filing = { ...filing, defendants: [{ id: 'd1', name: 'Acme Logistics, Inc.', kind: 'organisation' }] };
  filing = markSubmitted(filing, { submittedAt: '2026-11-21T15:00:00Z', submittedBy: 'Jordan Lee', filedVersions: [{ itemId: 'm', renderId: 'r1' }] }, NOW);
  assert.equal(filing.status, 'submitted');
  assert.equal(outstandingActions(filing, [])[0].id, 'confirm');
  filing = recordConfirmation(filing, { filedDate: '2026-11-21', caseNumber: '4:26-cv-09999', docketEntry: '1', receipt: 'ACAND-1' }, NOW);
  assert.equal(filing.status, 'confirmed');
  assert.equal(filing.caseNumber, '4:26-cv-09999');
  assert.deepEqual(filing.history.map((entry) => entry.event), ['Created', 'Submitted', 'Confirmed by the court']);
  const tasks = suggestedTasks(filing);
  assert.equal(tasks[0].dueDate, '2027-02-19', 'service within 90 days of filing (Rule 4(m))');
  const proceeding = proceedingFromFiling(filing, { now: NOW });
  assert.equal(proceeding.caseNumber, '4:26-cv-09999');
  assert.equal(proceeding.title, 'Okafor et al. v. Acme Logistics, Inc.');
  const returned = markRejected(filing, { reason: 'Missing civil cover sheet' }, NOW);
  assert.equal(returned.status, 'rejected');
  assert.equal(outstandingActions(returned, [])[0].id, 'resubmit');
  assert.equal(reopenPreparation(returned, NOW).status, 'preparing');
  const archived = archiveFiling(filing, NOW);
  assert.ok(archived.archivedAt);
  assert.equal(restoreFiling(archived, NOW).archivedAt, null);
  assert.equal(normalizeFiling(JSON.parse(JSON.stringify(archived))).history.length, archived.history.length);
});

test('a filing deadline is on the schedule until the filing is submitted, and dated actions stay on it', () => {
  let filing = normalizeFiling({ id: 'f9', campaign_id: 'c1', title: 'Complaint', filingType: 'complaint', dueDate: '2026-12-01', tasks: [{ label: 'Serve defendants', dueDate: '2027-02-19' }, { label: 'Undated' }] });
  let entries = filingScheduleEntries([filing], 'c1');
  assert.deepEqual(entries.map((entry) => [entry.title, entry.completed]), [['File: Complaint', false], ['Serve defendants', false]]);
  const items = buildScheduleItems({ deadlines: [], submissions: [], filings: [filing], campaignId: 'c1', now: NOW });
  assert.deepEqual(items.map((item) => item.kind), ['filing', 'filing']);
  filing = markSubmitted(filing, {}, NOW);
  entries = filingScheduleEntries([filing], 'c1');
  assert.equal(entries[0].completed, true);
  assert.equal(filingScheduleEntries([archiveFiling(filing, NOW)], 'c1').length, 0);
});

test('normalising tolerates damaged records', () => {
  assert.equal(normalizeFiling(null), null);
  assert.equal(normalizeFiling({}), null);
  const repaired = normalizeFiling({ id: 'x', status: 'bogus', items: [{ source: 'document' }, { role: 'nope', source: 'asset', assetId: 'a' }], fee: { amount: '' } });
  assert.equal(repaired.status, 'preparing');
  assert.equal(repaired.items.length, 1);
  assert.equal(repaired.items[0].role, 'attachment');
  assert.equal(repaired.fee.amount, null);
});

test('routes: Documents keep the editor addresses; Submissions have their own, with steps', () => {
  assert.deepEqual(parseRoute('#/c/c1/documents'), { name: 'documents', campaignId: 'c1' });
  assert.deepEqual(parseRoute('#/c/c1/documents/d1'), { name: 'document', campaignId: 'c1', documentId: 'd1', mode: 'draft' });
  assert.deepEqual(parseRoute('#/c/c1/documents/d1/packet'), { name: 'document', campaignId: 'c1', documentId: 'd1', mode: 'packet' });
  assert.deepEqual(parseRoute('#/c/c1/submissions'), { name: 'submissions', campaignId: 'c1' });
  assert.deepEqual(parseRoute('#/c/c1/submissions/f1'), { name: 'submission', campaignId: 'c1', submissionId: 'f1', step: null });
  assert.deepEqual(parseRoute('#/c/c1/submissions/f1/privacy'), { name: 'submission', campaignId: 'c1', submissionId: 'f1', step: 'privacy' });
  // An old document address (submissions/<id>/packet) is kept for the redirect to Documents.
  assert.deepEqual(parseRoute('#/c/c1/submissions/d1/packet'), { name: 'submission', campaignId: 'c1', submissionId: 'd1', step: null, legacyPacket: true });
  for (const hash of ['#/c/c1/documents', '#/c/c1/documents/d1', '#/c/c1/documents/d1/packet', '#/c/c1/submissions', '#/c/c1/submissions/f1', '#/c/c1/submissions/f1/privacy']) {
    assert.equal(formatRoute(parseRoute(hash)), hash);
  }
});

test('the ZIP writer produces an archive standard tools can read', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const zip = createZip([
    { name: '00-instructions.html', data: '<p>Instructions</p>', date: NOW },
    { name: 'notes.json', data: '{"a":1}', date: NOW },
    { name: '01-exhibit-a.pdf', data: new Uint8Array([37, 80, 68, 70, 0, 255]), date: NOW },
  ]);
  const dir = mkdtempSync(join(tmpdir(), 'classact-zip-'));
  const file = join(dir, 'package.zip');
  writeFileSync(file, zip);
  let python = null;
  try {
    python = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()));print(z.read("notes.json").decode())', file], { encoding: 'utf8' });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (python) {
    const [names, notes] = python.trim().split('\n');
    assert.equal(names, '00-instructions.html|notes.json|01-exhibit-a.pdf');
    assert.equal(notes, '{"a":1}');
  }
});

test('a generated summons keeps its blank lines as spacing, not empty paragraphs', async () => {
  // As buildDocumentRecord (app.js) makes the document: folded like an import or a template.
  const { summonsContent } = await import('../screens/filing-actions.js');
  const { foldBlankParagraphsJson } = await import('../lib/editor-blank-lines.js');
  const filing = normalizeFiling({ id: 'f1', campaign_id: 'c1', court: { id: 'us-cand' }, defendants: [{ name: 'Acme Logistics, Inc.' }] });
  const content = summonsContent({ court: resolveCourt(filing.court), filing, defendant: filing.defendants[0] });
  const isBlank = (node) => node.type === 'paragraph' && !(node.content || []).some((child) => String(child.text || '').trim());
  assert.ok(content.some(isBlank), 'the generator spaces the form with blank lines');
  const folded = foldBlankParagraphsJson({ type: 'doc', content });
  assert.equal(folded.content.filter(isBlank).length, 0);
  assert.equal(folded.content.length, content.length - content.filter(isBlank).length);
  const title = folded.content.find((node) => node.content?.[0]?.text === 'SUMMONS IN A CIVIL ACTION');
  assert.equal(title.attrs.blankLinesBefore, 1);
});

test('the privacy scan reads a document as it is filed: redacted text is left out and counted', async () => {
  // As documentFacts (app.js) does: every redaction is taken out before the checks.
  const { redactDocumentJson } = await import('../lib/editor-redaction.js');
  const json = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Her SSN is ' },
    { type: 'text', text: '123-45-6789', marks: [{ type: 'redaction', attrs: { state: 'marked' } }] },
    { type: 'text', text: '. Account number 4417 1234 5678 9113 was charged.' },
  ] }] };
  const { document: redacted, count } = redactDocumentJson(json);
  const filing = createFiling({ campaign, participants, filingType: 'complaint', now: NOW, id: 'f-redacted', mainDocumentId: 'doc-r' });
  const documents = new Map([['doc-r', { ...documentFacts('doc-r', { json: redacted }), redactions: count }]]);
  const scan = buildRequirements(filing, { documents, now: NOW }).find((entry) => entry.id === `privacy-scan:${filing.items[0].id}`);
  assert.deepEqual(scan.findings.map((finding) => finding.kind), ['account'], 'the redacted SSN is not reported');
  assert.match(scan.detail, /1 redacted passage is left out of the scan and taken out of the package\./);
  const clean = buildRequirements(filing, { documents: new Map([['doc-r', documentFacts('doc-r', { json })]]), now: NOW })
    .find((entry) => entry.id === `privacy-scan:${filing.items[0].id}`);
  assert.equal(clean.findings.length, 2, 'without the redaction both are found');
  assert.doesNotMatch(clean.detail, /redacted passage/);
});
