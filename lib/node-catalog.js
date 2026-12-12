// Every node a user can insert, in one catalog shared by the "/" menu and
// the toolbar's Insert tab. Each entry builds plain ProseMirror JSON for the
// editor schema (lib/tiptap-document.js); entries whose insertion needs the
// editor or the user (a table, a picture, a citation search) name an
// `action` the app performs instead.
//
// Filing parts are built blank but fielded, exactly like the parts the PDF
// importer recognises: a caption has its party-name, role, case-number and
// title fields; a signature block has its signer fields. Inserting one gives
// the same Structure view form an imported filing has.

import { createDraftBlockId } from './utils.js';
import {
  PARTY_ROLE_OPTIONS,
  courtHeadingContent,
  createFieldGroupId,
  fieldNode,
  signatureLineContent,
} from './recap-structured-content.js';
import { sectionKindFor } from './document-sections.js';

const id = () => createDraftBlockId();
const text = (value, marks) => (value ? [{ type: 'text', text: value, ...(marks ? { marks } : {}) }] : undefined);

function paragraph(content, attrs = {}) {
  const inline = typeof content === 'string' ? text(content) : content;
  return { type: 'paragraph', attrs: { id: id(), ...attrs }, ...(inline?.length ? { content: inline } : {}) };
}

function heading(level, content, attrs = {}) {
  const inline = typeof content === 'string' ? text(content) : content;
  return { type: 'heading', attrs: { id: id(), level, ...attrs }, ...(inline?.length ? { content: inline } : {}) };
}

function section(type, content, attrs = {}) {
  return { type, attrs: { id: id(), ...attrs }, content };
}

function brace(gap = 0, width = 1.5) {
  return { type: 'structuralElement', attrs: { id: id(), structuralRole: 'caption-brace', gap, width } };
}

function segment(content, gap = 0, width = null) {
  return { type: 'splitLineSegment', attrs: { id: id(), gap, ...(width ? { width } : {}) }, ...(content?.length ? { content } : {}) };
}

function row(left, right) {
  // Left column 46% of the line, the brace, then the right column.
  const parts = left ? [segment(left, 0, 46), brace(0)] : [brace(46)];
  if (right) parts.push(segment(right, 4));
  return { type: 'splitLine', attrs: { id: id(), lineRole: 'caption-row' }, content: parts };
}

const SIGNATURE_INDENT = 252; // points: the right half of a 6.5in text column

// A labelled contact line ("Telephone: ") with an empty field after it.
const LABELLED_FIELDS = Object.freeze({
  phone: ['signerPhone', 'Phone / fax', 'phone'],
  email: ['signerEmail', 'Email', 'text'],
});

function signatureLine(role, value, group) {
  if (LABELLED_FIELDS[role] && /:\s*$/.test(value)) {
    const [name, label, type] = LABELLED_FIELDS[role];
    return [{ type: 'text', text: value }, fieldNode(name, label, type, '')];
  }
  return signatureLineContent(value, role, { group: role === 'address' ? group : null });
}

function signatureBlock(lines, { approval = false } = {}) {
  const group = createFieldGroupId('address');
  const content = lines.map(([role, value]) => paragraph(signatureLine(role, value, group), { indent: SIGNATURE_INDENT }));
  return section(approval ? 'approvalBlock' : 'signatureBlock', content, { title: approval ? 'Approval' : 'Signature' });
}

export function buildCourtHeading() {
  return section('courtHeading', [
    heading(2, courtHeadingContent('UNITED STATES DISTRICT COURT', 0), { textAlign: 'center' }),
    heading(2, courtHeadingContent('DISTRICT OF', 1), { textAlign: 'center' }),
  ], { title: 'Court' });
}

export function buildCaption() {
  const plaintiff = createFieldGroupId('party');
  const defendant = createFieldGroupId('party');
  const title = createFieldGroupId('title');
  const roles = { options: PARTY_ROLE_OPTIONS };
  return section('captionBlock', [
    row([fieldNode('partyName', 'Party name', 'text', 'PLAINTIFF NAME', { group: plaintiff }), { type: 'text', text: ',' }],
      [{ type: 'text', text: 'Case No. ' }, fieldNode('caseNumber', 'Case number', 'case-number', '')]),
    row(null, null),
    row([fieldNode('partyRole', 'Party role', 'party-role', 'Plaintiff', roles), { type: 'text', text: ',' }],
      [fieldNode('documentTitle', 'Document title', 'multiline', 'DOCUMENT TITLE', { group: title })]),
    row(null, null),
    row(text('v.'), null),
    row(null, null),
    row([fieldNode('partyName', 'Party name', 'text', 'DEFENDANT NAME', { group: defendant }), { type: 'text', text: ',' }], null),
    row(null, null),
    row([fieldNode('partyRole', 'Party role', 'party-role', 'Defendant', roles), { type: 'text', text: '.' }], null),
    { type: 'structuralElement', attrs: { id: id(), structuralRole: 'caption-rule', gap: 0 } },
  ], { title: 'Caption' });
}

export function buildTitle() {
  return section('titleBlock', [
    heading(1, [fieldNode('documentTitle', 'Document title', 'multiline', 'DOCUMENT TITLE')], { textAlign: 'center' }),
  ], { title: 'Title' });
}

export function buildAttorneyBlock() {
  return section('attorneyBlock', [
    paragraph([fieldNode('attorneyName', 'Attorney name', 'text', 'ATTORNEY NAME (Bar No. )')]),
    paragraph([fieldNode('attorneyDetail', 'Attorney / office detail', 'text', 'Firm name')]),
    paragraph([fieldNode('attorneyDetail', 'Attorney / office detail', 'text', 'Street address')]),
    paragraph([fieldNode('attorneyDetail', 'Attorney / office detail', 'text', 'City, State ZIP')]),
    paragraph([{ type: 'text', text: 'Telephone: ' }, fieldNode('attorneyContact', 'Contact detail', 'text', '')]),
    paragraph([{ type: 'text', text: 'Email: ' }, fieldNode('attorneyContact', 'Contact detail', 'text', '')]),
  ], { title: 'Attorney' });
}

export function buildRepresentation() {
  return section('representationLine', [
    paragraph([{ type: 'text', text: 'Attorneys for ' }, fieldNode('representedParty', 'Represented party', 'text', 'Plaintiff')]),
  ], { title: 'Representation' });
}

export function buildClosing() {
  return section('closingBlock', [paragraph('Respectfully submitted,', { indent: SIGNATURE_INDENT })], { title: 'Closing' });
}

export function buildSignature() {
  return signatureBlock([
    ['date', 'Dated: '],
    ['esig', '/s/ '],
    ['name', 'Signer name'],
    ['title', 'Attorney for Plaintiff'],
    ['firm', 'Firm name'],
    ['address', 'Street address'],
    ['address', 'City, State ZIP'],
    ['phone', 'Telephone: '],
    ['email', 'Email: '],
  ]);
}

export function buildApproval() {
  return signatureBlock([
    ['rule', 'Approved by:'],
    ['esig', '/s/ '],
    ['name', 'Approver name'],
    ['title', 'Title'],
  ], { approval: true });
}

function certificateSignature() {
  return signatureBlock([['esig', '/s/ '], ['name', 'Signer name']]);
}

export function buildCertificateOfService() {
  return section('certificateBlock', [
    heading(2, 'CERTIFICATE OF SERVICE', { textAlign: 'center' }),
    paragraph('I hereby certify that on [date], I electronically filed the foregoing with the Clerk of the Court using the CM/ECF system, which will send notification of such filing to all counsel of record.', { firstLineIndent: 36 }),
    certificateSignature(),
  ], { title: 'CERTIFICATE OF SERVICE' });
}

export function buildCertificateOfConference() {
  return section('certificateBlock', [
    heading(2, 'CERTIFICATE OF CONFERENCE', { textAlign: 'center' }),
    paragraph('I certify that on [date], counsel for the parties conferred in good faith to resolve the issues raised in this motion and were unable to reach agreement.', { firstLineIndent: 36 }),
    certificateSignature(),
  ], { title: 'CERTIFICATE OF CONFERENCE' });
}

export function buildProposedOrder() {
  return section('orderBlock', [
    heading(2, '[PROPOSED] ORDER', { textAlign: 'center' }),
    paragraph('Having considered the motion and the papers filed in support and in opposition, IT IS SO ORDERED.', { firstLineIndent: 36 }),
    signatureBlock([
      ['date', 'Dated: '],
      ['rule', '______________________________'],
      ['name', 'Hon. '],
      ['title', 'United States District Judge'],
    ]),
  ], { title: '[PROPOSED] ORDER' });
}

// A section titled by its own heading, the same structure section detection
// builds for an imported filing (lib/document-sections.js).
// `depth` is the section's rank (1 for a top-level part); its heading is one
// level below the document title. With no title the heading is left empty
// for the writer to name where it is inserted (the caret lands in it, and
// it shows "Section title" until typed).
export function buildSection(title = '', { depth = 1 } = {}) {
  const rank = Math.max(1, Math.min(6, Number(depth) || 1));
  return {
    type: 'classActSection',
    attrs: { id: id(), title: title || 'Untitled section', titleSource: 'heading', sectionKind: sectionKindFor(title), depth: rank },
    content: [heading(Math.min(6, rank + 1), title), paragraph('')],
  };
}

// A section nested one deeper than the sections around the caret.
const sectionBuilder = (title) => (context = {}) => buildSection(title, { depth: (context.sectionDepth || 0) + 1 });

// A table with a header row; the Insert tab's grid picks the size.
export function buildTable(rows = 3, cols = 3) {
  const cell = (type) => ({ type, content: [paragraph('')] });
  return {
    type: 'table',
    attrs: { id: id() },
    content: Array.from({ length: rows }, (_, index) => ({
      type: 'tableRow',
      content: Array.from({ length: cols }, () => cell(index === 0 ? 'tableHeader' : 'tableCell')),
    })),
  };
}

export function buildMotionSkeleton() {
  return [
    buildCourtHeading(),
    buildCaption(),
    paragraph(''),
    buildSection('I. INTRODUCTION'),
    buildSection('II. BACKGROUND'),
    buildSection('III. ARGUMENT'),
    buildSection('IV. CONCLUSION'),
    buildClosing(),
    buildSignature(),
    buildCertificateOfService(),
  ];
}

const classActBlock = (classActType, label) => ({ type: 'classActBlock', attrs: { id: id(), classActType, label } });

export const NODE_GROUPS = Object.freeze([
  'Text',
  'Lists and tables',
  'Notes, citations and pictures',
  'Sections',
  'Filing parts',
  'Certificates and orders',
  'Page',
  'Case data',
]);

// { id, label, group, description, keywords, inline?, build?(context), action? }
export const NODE_CATALOG = Object.freeze([
  { id: 'paragraph', label: 'Paragraph', group: 'Text', description: 'Ordinary body text', keywords: 'text normal body', build: () => paragraph('') },
  { id: 'heading-1', label: 'Heading 1', group: 'Text', description: 'Largest heading', keywords: 'h1 title', build: () => heading(1, '') },
  { id: 'heading-2', label: 'Heading 2', group: 'Text', description: 'Section heading', keywords: 'h2 subtitle', build: () => heading(2, '') },
  { id: 'heading-3', label: 'Heading 3', group: 'Text', description: 'Subsection heading', keywords: 'h3', build: () => heading(3, '') },
  { id: 'quote', label: 'Block quote', group: 'Text', description: 'Indented quotation', keywords: 'blockquote quotation', build: () => ({ type: 'blockquote', attrs: { id: id(), indent: 36 }, content: [paragraph('')] }) },
  { id: 'bullet-list', label: 'Bulleted list', group: 'Lists and tables', description: 'Unordered list', keywords: 'unordered bullets', build: () => ({ type: 'bulletList', attrs: { id: id() }, content: [{ type: 'listItem', content: [paragraph('')] }] }) },
  { id: 'numbered-list', label: 'Numbered list', group: 'Lists and tables', description: 'Ordered list', keywords: 'ordered numbers', build: () => ({ type: 'orderedList', attrs: { id: id() }, content: [{ type: 'listItem', content: [paragraph('')] }] }) },
  { id: 'table', label: 'Table', group: 'Lists and tables', description: '3 × 3 table with a header row', keywords: 'grid rows columns exhibit', build: () => buildTable(3, 3) },
  { id: 'footnote', label: 'Footnote', group: 'Notes, citations and pictures', description: 'Numbered note at the foot of the page', keywords: 'note reference', inline: true, action: 'footnote', build: () => ({ type: 'legalFootnote', attrs: { id: id(), number: 1, note: '' } }) },
  { id: 'citation', label: 'Citation', group: 'Notes, citations and pictures', description: 'Search for a case, statute or rule', keywords: 'cite case statute rule authority', inline: true, action: 'citation' },
  { id: 'image', label: 'Picture', group: 'Notes, citations and pictures', description: 'Insert an image from this device', keywords: 'image photo figure exhibit screenshot', action: 'image' },
  { id: 'section', label: 'Section', group: 'Sections', description: 'A heading with the text it governs', keywords: 'part heading container', build: sectionBuilder('') },
  { id: 'section-introduction', label: 'Introduction', group: 'Sections', description: 'Introduction section', keywords: 'preliminary statement summary', build: sectionBuilder('INTRODUCTION') },
  { id: 'section-facts', label: 'Statement of facts', group: 'Sections', description: 'Background section', keywords: 'background facts', build: sectionBuilder('STATEMENT OF FACTS') },
  { id: 'section-standard', label: 'Legal standard', group: 'Sections', description: 'Standard of review section', keywords: 'standard review law', build: sectionBuilder('LEGAL STANDARD') },
  { id: 'section-argument', label: 'Argument', group: 'Sections', description: 'Argument section', keywords: 'discussion analysis', build: sectionBuilder('ARGUMENT') },
  { id: 'section-relief', label: 'Prayer for relief', group: 'Sections', description: 'Relief requested section', keywords: 'relief requested prayer', build: sectionBuilder('PRAYER FOR RELIEF') },
  { id: 'section-conclusion', label: 'Conclusion', group: 'Sections', description: 'Conclusion section', keywords: 'end', build: sectionBuilder('CONCLUSION') },
  { id: 'motion', label: 'Motion outline', group: 'Sections', description: 'Court, caption, sections, signature and certificate', keywords: 'motion brief skeleton template filing', build: buildMotionSkeleton },
  { id: 'court-heading', label: 'Court heading', group: 'Filing parts', description: 'Court name and district', keywords: 'court district', build: buildCourtHeading },
  { id: 'caption', label: 'Caption', group: 'Filing parts', description: 'Parties, case number and title', keywords: 'parties case number plaintiff defendant', build: buildCaption },
  { id: 'title', label: 'Document title', group: 'Filing parts', description: 'Centred title below the caption', keywords: 'title name of filing', build: buildTitle },
  { id: 'attorney', label: 'Attorney block', group: 'Filing parts', description: 'Counsel name, firm and contact details', keywords: 'letterhead counsel firm', build: buildAttorneyBlock },
  { id: 'representation', label: 'Representation line', group: 'Filing parts', description: '"Attorneys for …"', keywords: 'attorneys for counsel party', build: buildRepresentation },
  { id: 'closing', label: 'Closing', group: 'Filing parts', description: '"Respectfully submitted,"', keywords: 'respectfully submitted', build: buildClosing },
  { id: 'signature', label: 'Signature block', group: 'Filing parts', description: 'Date, /s/ signature and signer details', keywords: 'sign signer esignature', build: buildSignature },
  { id: 'approval', label: 'Approval block', group: 'Filing parts', description: '"Approved by" sign-off', keywords: 'approved concurrence', build: buildApproval },
  { id: 'certificate-service', label: 'Certificate of service', group: 'Certificates and orders', description: 'Certificate with its own signature', keywords: 'service cm/ecf', build: buildCertificateOfService },
  { id: 'certificate-conference', label: 'Certificate of conference', group: 'Certificates and orders', description: 'Meet-and-confer certification', keywords: 'conference local rule meet confer', build: buildCertificateOfConference },
  { id: 'proposed-order', label: 'Proposed order', group: 'Certificates and orders', description: 'Order with the judge’s signature line', keywords: 'order judge so ordered', build: buildProposedOrder },
  { id: 'page-break', label: 'Page break', group: 'Page', description: 'Start a new page', keywords: 'new page', build: () => classActBlock('page-break', 'Page break') },
  { id: 'divider', label: 'Divider', group: 'Page', description: 'Horizontal rule', keywords: 'horizontal rule line', build: () => ({ type: 'horizontalRule' }) },
  { id: 'participant-list', label: 'Participant list', group: 'Case data', description: 'Participants from this campaign', keywords: 'parties class members', build: (context = {}) => classActBlock('participant-list', `Participant list (${context.participantCount ?? 0} participants)`) },
  { id: 'data-block', label: 'Data block', group: 'Case data', description: 'A participant, filing or piece of evidence from this campaign', keywords: 'data structured participant filing evidence record', action: 'data', build: () => ({ type: 'classActDataContainer', attrs: { id: id(), title: 'Data block', classActType: 'data' } }) },
  { id: 'placeholder', label: 'Placeholder', group: 'Case data', description: 'Marks something to fill in before filing', keywords: 'todo token fill', build: () => classActBlock('placeholder', 'Placeholder') },
]);

export function catalogEntry(entryId) {
  return NODE_CATALOG.find((entry) => entry.id === entryId) || null;
}

// Filters the catalog for a typed query: every word must appear in the
// label, group, description or keywords; label matches rank first.
export function searchCatalog(query, catalog = NODE_CATALOG) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return catalog.slice();
  return catalog
    .map((entry) => {
      const label = entry.label.toLowerCase();
      const haystack = `${label} ${entry.group} ${entry.description} ${entry.keywords}`.toLowerCase();
      if (!words.every((word) => haystack.includes(word))) return null;
      const score = words.reduce((total, word) => total + (label.startsWith(word) ? 3 : label.includes(word) ? 2 : 1), 0);
      return { entry, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .map(({ entry }) => entry);
}
