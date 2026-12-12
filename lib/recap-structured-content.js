import { createDraftBlockId } from './utils.js';

export const PARTY_ROLE_OPTIONS = Object.freeze([
  'Plaintiff', 'Plaintiffs', 'Defendant', 'Defendants',
  'Petitioner', 'Petitioners', 'Respondent', 'Respondents',
  'Movant', 'Trustee', 'Creditor', 'Debtor', 'Intervenor',
  'Appellant', 'Appellee',
]);

const PARTY_ROLE_PATTERN = new RegExp(`^(${PARTY_ROLE_OPTIONS.join('|')})([.,;:]*)$`, 'i');
const PARTY_SEPARATOR_PATTERN = /^vs?\.?$/i;
export const CASE_NUMBER_LABEL_PATTERN = /^((?:case|civil action|civil|docket)\s*no\.?\s*[:.]?\s*)(\S.*)$/i;

function textNode(text, marks) {
  return text ? { type: 'text', text, ...(marks?.length ? { marks } : {}) } : null;
}

export function fieldNode(fieldName, fieldLabel, fieldType, text, { options, marks, group } = {}) {
  const value = String(text || '');
  // A multi-line value keeps its breaks as hardBreak nodes: a raw newline is
  // not valid inline content.
  const content = value.split('\n').flatMap((line, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []),
    ...(line ? [textNode(line, marks)] : []),
  ]);
  return {
    type: 'documentField',
    attrs: {
      id: createDraftBlockId(),
      fieldName,
      fieldLabel,
      fieldType,
      fieldOptions: options ? JSON.stringify(options) : null,
      group: group || null,
    },
    ...(content.length ? { content } : {}),
  };
}

export function createFieldGroupId(prefix = 'group') {
  return `${prefix}-${createDraftBlockId().replace(/^block-/, '')}`;
}

function splitTrailingPunctuation(text) {
  const match = /^(.*?)([.,;:]+)$/.exec(text);
  return match ? { value: match[1], punctuation: match[2] } : { value: text, punctuation: '' };
}

export function captionPartyContent(text, marks) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  if (PARTY_SEPARATOR_PATTERN.test(trimmed)) return [textNode(trimmed, marks)];
  const { value, punctuation } = splitTrailingPunctuation(trimmed);
  const role = PARTY_ROLE_PATTERN.exec(trimmed);
  const field = role
    ? fieldNode('partyRole', 'Party role', 'party-role', role[1], { options: PARTY_ROLE_OPTIONS, marks })
    : fieldNode('partyName', 'Party name', 'text', value, { marks });
  const trailing = role ? role[2] : punctuation;
  return trailing ? [field, textNode(trailing, marks)] : [field];
}

// One line of a party's name in a caption. A name that wraps over several
// rows is one field group, so the structure view edits it as one value.
// Only the comma separating the name from the party's role is template
// text; an abbreviation's period ("minor K.F.,") belongs to the name.
export function captionNameContent(text, { marks, group, last = true } = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  const match = last ? /^(.*?)(,)$/.exec(trimmed) : null;
  const value = match ? match[1] : trimmed;
  const field = fieldNode('partyName', 'Party name', 'text', value, { marks, group });
  return match ? [field, textNode(match[2], marks)] : [field];
}

export function isPartyRoleText(text) {
  return PARTY_ROLE_PATTERN.test(String(text || '').trim());
}

export function isPartySeparatorText(text) {
  return PARTY_SEPARATOR_PATTERN.test(String(text || '').trim());
}

// "Case No. 3:26-cv-01234-ABC", "Civil Action No. 05-11764-RWZ",
// "No. 1:26-cv-00890": a label, then a value containing a digit.
export const CAPTION_CASE_NUMBER_PATTERN = /^((?:(?:case|civil action|civil|criminal|docket|cause|index|adversary|misc\.?|miscellaneous|mdl)\s+)?(?:no\.?|number|#)\s*[:.]?\s*)((?:[A-Za-z.-]{1,6}\s+){0,2}\S*\d\S*(?:\s+\S+)*)$/i;

const HEARING_FIELDS = [
  [/^(hearing\s+date|date)$/i, 'hearingDate', 'Hearing date'],
  [/^(hearing\s+time|time)$/i, 'hearingTime', 'Hearing time'],
  [/^(judge|hon\.?|before)$/i, 'assignedJudge', 'Judge'],
  [/^(courtroom|ctrm\.?|crtrm\.?|dept\.?|department|room|place|location|floor)$/i, 'courtroom', 'Courtroom'],
];

export function hearingLineContent(text, marks) {
  const match = /^([A-Za-z. ]{2,20}?)(\s*:\s*)(.+)$/.exec(String(text || '').trim());
  if (!match) return null;
  const entry = HEARING_FIELDS.find(([pattern]) => pattern.test(match[1].trim()));
  if (!entry) return null;
  return [textNode(`${match[1]}${match[2]}`, marks), fieldNode(entry[1], entry[2], 'text', match[3], { marks })];
}

export function caseNumberContent(text, marks) {
  const match = CAPTION_CASE_NUMBER_PATTERN.exec(String(text || '').trim());
  if (!match) return null;
  return [textNode(match[1], marks), fieldNode('caseNumber', 'Case number', 'case-number', match[2], { marks })].filter(Boolean);
}

// Signature-block line roles. Each line of a signature block is one field;
// lines that wrap one value (an address, the party represented) share a
// group. See lib/pdf-layout-structure.js's signature parsing.
const SIGNATURE_FIELDS = Object.freeze({
  principal: ['principal', 'On behalf of'],
  firm: ['signerFirm', 'Firm'],
  esig: ['electronicSignature', 'Electronic signature'],
  name: ['signerName', 'Signer name'],
  title: ['signerTitle', 'Signer title'],
  bar: ['signerBarNumber', 'Bar number'],
  address: ['signerAddress', 'Address'],
  phone: ['signerPhone', 'Phone / fax'],
  email: ['signerEmail', 'Email'],
  representation: ['representedParty', 'Represented party'],
  date: ['signingDate', 'Date'],
  detail: ['signerDetail', 'Signer detail'],
});

export const EMAIL_PATTERN = /\S+@\S+\.\S+/;
export const PHONE_PATTERN = /^(?:(?:tel(?:ephone)?|phone|ph|fax|facsimile|cell|mobile|t|f|p)\b\.?\s*:?\s*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/i;
export const FIRM_PATTERN = /(?:\b(?:LLP|LLC|PLLC|LPA|Group|Law\s+Firm|Law\s+Offices?|Associates|Attorneys\s+at\s+Law|Chartered|Partners)\b|\b(?:L\.L\.P\.|L\.L\.C\.|P\.C\.|P\.A\.|P\.L\.L\.C\.|S\.C\.)(?![A-Za-z]))/i;
export const BAR_NUMBER_PATTERN = /\b(?:SBN|Bar\s+(?:No|Nos|Number|#)\.?|BBO|VSB|ARDC|State\s+Bar|Bar\s+Roll|Reg\.\s*No\.?)\b/i;
export const ADDRESS_PATTERN = /(?:^\d+[A-Za-z]?\s+\S|\b(?:street|avenue|road|way|suite|floor|plaza|building|box|boulevard|drive|lane|place|square|center|centre|courthouse|tower|parkway|highway)\b|\b(?:st|ave|rd|ste|bldg|blvd|ln|pkwy)\.(?![A-Za-z])|,\s*[A-Z]{2}\.?\s+\d{5}(?:-\d{4})?$|,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+\d{5}(?:-\d{4})?$)/i;
export const SIGNER_TITLE_PATTERN = /\b(?:attorney|counsel|judge|magistrate|general|solicitor|director|chief|partner|esq\.?|trustee|clerk|deputy|assistant|special|pro\s+se|paralegal|prosecutor|defender|commissioner|secretary|president|officer|agent|member)\b/i;
export const REPRESENTATION_PATTERN = /^((?:attorneys?|counsel|lawyers?)\s+for\s+)(.+)$/i;

export function signatureLineContent(text, role, { marks, group } = {}) {
  const value = String(text || '').trim();
  if (!value) return [];
  if (role === 'by') {
    const match = /^(by\s*:?\s*)(.*)$/i.exec(value);
    const rest = match ? match[2].trim() : '';
    if (!rest) return [textNode(value, marks)];
    const restRole = /^\/?s\//i.test(rest) ? 'esig' : 'name';
    return [textNode(match[1], marks), fieldNode(...SIGNATURE_FIELDS[restRole], 'text', rest, { marks })];
  }
  if (role === 'rule') return [textNode(value, marks)];
  if (role === 'representation') {
    const match = REPRESENTATION_PATTERN.exec(value);
    if (match) return [textNode(match[1], marks), fieldNode(...SIGNATURE_FIELDS.representation, 'text', match[2], { marks, group })];
    return [fieldNode(...SIGNATURE_FIELDS.representation, 'text', value, { marks, group })];
  }
  if (role === 'phone') {
    const match = /^((?:tel(?:ephone)?|phone|ph|fax|facsimile|cell|mobile|t|f|p)\b\.?\s*:?\s*)(.+)$/i.exec(value);
    if (match && /\d/.test(match[2])) return [textNode(match[1], marks), fieldNode(...SIGNATURE_FIELDS.phone, 'phone', match[2], { marks })];
  }
  if (role === 'email') {
    const match = /^((?:e-?mail|email)\s*:?\s*)(.+)$/i.exec(value);
    if (match) return [textNode(match[1], marks), fieldNode(...SIGNATURE_FIELDS.email, 'text', match[2], { marks })];
  }
  if (role === 'date') {
    const match = /^((?:dated|date|executed(?:\s+on)?|signed(?:\s+on)?)\s*:?\s*)(.*)$/i.exec(value);
    if (match) return [textNode(match[1], marks), fieldNode(...SIGNATURE_FIELDS.date, 'date', match[2], { marks })];
  }
  const [fieldName, label] = SIGNATURE_FIELDS[role] || SIGNATURE_FIELDS.detail;
  return [fieldNode(fieldName, label, 'text', value, { marks, group })];
}

export function representationContent(text, marks) {
  const match = /^((?:attorneys?|counsel)\s+for\s+)([\s\S]+)$/i.exec(String(text || '').trim());
  if (!match) return [fieldNode('representedParty', 'Represented party', 'text', text, { marks })];
  return [textNode(match[1], marks), fieldNode('representedParty', 'Represented party', 'text', match[2], { marks })];
}

export function courtHeadingContent(text, index, marks) {
  return [fieldNode(
    index === 0 ? 'courtName' : 'courtDivision',
    index === 0 ? 'Court name' : (index === 1 ? 'District / division' : 'Division'),
    'text',
    text,
    { marks },
  )];
}

export function attorneyLineContent(text, index, marks) {
  const value = String(text || '').trim();
  const labelled = /^(telephone|phone|fax|email|e-mail)\s*(:\s*)(.+)$/i.exec(value);
  if (labelled) {
    return [
      textNode(`${labelled[1]}${labelled[2]}`, marks),
      fieldNode('attorneyContact', 'Contact detail', 'text', labelled[3], { marks }),
    ];
  }
  if (index === 0) return [fieldNode('attorneyName', 'Attorney name', 'text', value, { marks })];
  return [fieldNode('attorneyDetail', 'Attorney / office detail', 'text', value, { marks })];
}

export function closingContent(text, marks) {
  const value = String(text || '').trim();
  const match = /^(respectfully submitted,?)(\s*)(.*)$/i.exec(value);
  if (!match) return [fieldNode('closingDetails', 'Closing details', 'text', value, { marks })];
  const content = [textNode(match[1], marks)];
  if (match[3]) {
    content.push(textNode(match[2] || ' ', marks));
    content.push(fieldNode('closingDetails', 'Date / location details', 'text', match[3], { marks }));
  }
  return content;
}

export function signerLineContent(text, index, { approval = false, marks } = {}) {
  const value = String(text || '').trim();
  if (index === 0 && approval) {
    const match = /^(approved\s+by\s*[:,]?)(\s*)(.*)$/i.exec(value);
    if (match) return [
      textNode(match[1], marks),
      ...(match[3] ? [textNode(match[2] || ' ', marks), fieldNode('signerName', 'Approver name', 'text', match[3], { marks })] : []),
    ];
  }
  if (index === 0) {
    const match = /^(by\s*:\s*)(.*)$/i.exec(value);
    if (match) return [textNode(match[1], marks), fieldNode('signerName', 'Signer name', 'text', match[2], { marks })];
    return [fieldNode('signerName', 'Signer name', 'text', value, { marks })];
  }
  return [fieldNode(index === 1 ? 'signerTitle' : 'signerDetail', index === 1 ? 'Signer title' : 'Signer detail', 'text', value, { marks })];
}

export function identifyTextArtifacts(lines) {
  const values = (Array.isArray(lines) ? lines : []).map((line) => String(line?.text ?? line ?? '').trim());
  const gutterNumbers = values
    .map((text) => /^(\d{1,2})\s+\S/.exec(text))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  const sequentialPairs = gutterNumbers.slice(1).filter((number, index) => number === gutterNumbers[index] + 1).length;
  const lineNumbering = gutterNumbers.length >= 3 && sequentialPairs >= gutterNumbers.length - 1;
  return {
    ecfHeader: values.some((text) => /(?:case\s+\d.*document\s+\d+.*filed|page\s+\d+\s+of\s+\d+)/i.test(text)),
    clerkStamp: values.some((text) => /^(?:filed|received)\s*$|\bclerk(?:'s)?\s+(?:office|of court)\b/i.test(text)),
    electronicSignature: values.some((text) => /^\/s\//i.test(text)),
    lineNumbering,
    lineNumberSeparator: lineNumbering,
    pageNumbering: values.some((text) => /\bpage\s*\d+(?:\s+of\s+\d+)?\b/i.test(text)),
    // This converter receives recognized text and line boxes, not source
    // pixels. `null` is deliberate: false would incorrectly claim that an
    // image-stage check ran and found nothing.
    handwrittenSignature: null,
    scanArtifacts: null,
  };
}

export function isCourtArtifactText(text) {
  const value = String(text || '').trim();
  return /(?:case\s+\d.*document\s+\d+.*filed.*page\s+\d+\s+of\s+\d+)/i.test(value)
    || /^(?:filed|received)\s*$/i.test(value)
    || /\bclerk(?:'s)?\s+(?:office|of court)\b/i.test(value);
}
