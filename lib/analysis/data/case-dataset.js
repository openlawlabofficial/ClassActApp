/**
 * Builds the analytical dataset for a campaign from ClassAct's stored case
 * information: participant filings, join-form responses, evidence files and
 * dated campaign events (deadlines and submissions).
 *
 * This is the only module that knows ClassAct's record shapes; everything
 * downstream works on the generic dataset.
 */
import { buildDataset } from './dataset.js';
import { isMissing, parseDateSpan } from './values.js';
import { analysisInput, analysisOverride, isCustomKey, resolveFieldSchema } from '../../fields/schema.js';

/** Plain-language labels for ClassAct's standard intake fields. */
export const CASE_FIELD_LABELS = {
  age: 'Age',
  occupation: 'Occupation',
  national_origin: 'National origin',
  full_address: 'Address',
  protected_classes: 'Protected classes',
  selected_policies_or_practices: 'Reported policy or practice',
  additional_policy_or_practice: 'Additional policy or practice',
  relationship_to_harm: 'Relationship to harm',
  relief_sought: 'Relief sought',
  date_or_timeframe_of_harm: 'Reported harm period',
  what_happened: 'Account of what happened',
  who_did_it: 'Person identified as responsible',
  why_it_happened: 'Reported reason for the conduct',
  what_the_harm_was: 'Harm described',
  created_at: 'Intake date',
  updated_at: 'Last updated',
  consent: 'Consent',
  evidence_count: 'Evidence files',
  evidence_types: 'Evidence types',
  submission_kind: 'Submission type',
  submission_status: 'Submission status',
  submission_source: 'Submission source',
  filing_method: 'Filing method',
  submitted_on: 'Filing date',
  completed_on: 'Completion date',
  scheduled_on: 'Scheduled date',
};

const PARTICIPANT_SKIP = ['campaign_id', 'importBatchId', 'participant_id', 'user_id', 'similarity_score', 'email_eq'];

function parseResponses(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Flattens nested response objects to dotted keys, one level of arrays kept as lists. */
function flatten(object, prefix, out) {
  for (const [key, value] of Object.entries(object)) {
    const path = `${prefix}${key}`;
    if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, `${path}.`, out);
    else out[path] = Array.isArray(value) ? value.map(String) : value;
  }
  return out;
}

function evidenceKind(asset) {
  const type = String(asset.type || '').toLowerCase();
  const name = String(asset.filename || '').toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (/word|document|rtf|text\//.test(type) || /\.(docx?|rtf|txt)$/.test(name)) return 'document';
  if (/sheet|excel|csv/.test(type) || /\.(xlsx?|csv)$/.test(name)) return 'spreadsheet';
  if (/message|rfc822/.test(type) || /\.(eml|msg)$/.test(name)) return 'email';
  return 'other';
}

function withLabels(records, overrides = {}) {
  const out = {};
  const keys = new Set(records.flatMap((record) => Object.keys(record)));
  for (const key of keys) {
    if (CASE_FIELD_LABELS[key]) out[key] = { label: CASE_FIELD_LABELS[key] };
  }
  for (const [key, value] of Object.entries(overrides || {})) out[key] = { ...(out[key] || {}), ...value };
  return out;
}

/**
 * @param {object} input
 * @param {object} input.campaign
 * @param {object[]} [input.participantFilings]
 * @param {object[]} [input.joinFormResponses]
 * @param {object[]} [input.assets]
 * @param {object[]} [input.deadlines]
 * @param {object[]} [input.submissions]
 * @param {object[]} [input.campaignSubmissions]
 * @param {object} [options]
 * @param {'participants'|'joinResponses'|'submissions'} [options.population='participants']
 * @param {string} [options.referenceDate]
 * @param {Record<string, object>} [options.fieldOverrides]
 */
export function buildCaseDataset(input, options = {}) {
  const { campaign } = input;
  const campaignId = campaign?.id ?? null;
  const inCampaign = (record) => !campaignId || record.campaign_id === campaignId;
  const participants = (input.participantFilings || []).filter(inCampaign);
  const joins = (input.joinFormResponses || []).filter(inCampaign);
  const assets = (input.assets || []).filter(inCampaign);
  const population = options.population || 'participants';
  const fieldSources = {};

  const campaignSubmissions = [...(input.campaignSubmissions || []), ...(input.submissions || [])].filter(inCampaign);
  const customOverrides = {};
  let records;
  if (population === 'submissions') {
    records = [...new Map(campaignSubmissions.map((record) => [record.id, record])).values()].map((record) => ({
      id: record.id,
      submission_kind: record.submissionType || record.submission_type_id,
      submission_status: record.status,
      submission_source: record.source,
      filing_method: record.filing_method || record.filingMethod,
      created_at: record.created_at || record.createdAt,
      submitted_on: record.filed_at || record.filedDate,
      completed_on: record.completed_at || record.completedAt,
      scheduled_on: record.dueDate || record.date,
    }));
    for (const record of records) for (const key of Object.keys(record)) fieldSources[key] = 'submissions';
  } else if (population === 'joinResponses') {
    records = joins.map((join) => {
      const flat = flatten(parseResponses(join.responses), 'response.', {});
      for (const key of Object.keys(flat)) fieldSources[key] = 'joinFormResponses';
      return { id: join.id, ...flat, consent: join.consent, created_at: join.created_at };
    });
  } else {
    // Join responses attach to participants by participant id, user id or email.
    const joinsByKey = new Map();
    for (const join of joins) {
      const responses = flatten(parseResponses(join.responses), 'response.', {});
      for (const key of [join.participant_id, join.user_id, responses['response.email']]) {
        if (!isMissing(key)) joinsByKey.set(String(key).toLowerCase(), responses);
      }
    }
    const assetsByParticipant = new Map();
    for (const asset of assets) {
      if (!asset.participant_id) continue;
      if (!assetsByParticipant.has(asset.participant_id)) assetsByParticipant.set(asset.participant_id, []);
      assetsByParticipant.get(asset.participant_id).push(asset);
    }
    // Additional (custom) fields are read with the campaign's field
    // definitions, so Data uses the same types as participant records.
    // Core fields keep the engine's own inference.
    const schema = resolveFieldSchema(campaign, participants);
    for (const def of schema.custom) customOverrides[def.key] = analysisOverride(def);
    records = participants.map((participant) => {
      const record = {};
      for (const [key, value] of Object.entries(participant)) {
        if (PARTICIPANT_SKIP.includes(key) || key === 'file') continue;
        const def = isCustomKey(key) ? schema.byKey.get(key) : null;
        record[key] = def ? analysisInput(def, value) : value;
        fieldSources[key] = 'participantFilings';
      }
      const join = [participant.participant_id, participant.user_id, participant.id, participant.email]
        .filter((key) => !isMissing(key))
        .map((key) => joinsByKey.get(String(key).toLowerCase()))
        .find(Boolean);
      if (join) {
        for (const [key, value] of Object.entries(join)) {
          if (key === 'response.email') continue;
          record[key] = value;
          fieldSources[key] = 'joinFormResponses';
        }
      }
      if (assets.length) {
        const own = assetsByParticipant.get(participant.id) || [];
        record.evidence_count = own.length;
        record.evidence_types = own.length ? [...new Set(own.map(evidenceKind))].sort() : null;
        fieldSources.evidence_count = 'assets';
        fieldSources.evidence_types = 'assets';
      }
      return record;
    });
  }

  const events = [];
  for (const deadline of input.deadlines || []) {
    if (!inCampaign(deadline)) continue;
    const span = parseDateSpan(String(deadline.date || deadline.dueDate || deadline.due_date || ''));
    if (span) events.push({ id: `deadline:${deadline.id}`, label: deadline.title || deadline.label || 'Deadline', day: span.start, kind: 'deadline' });
  }
  for (const submission of campaignSubmissions) {
    const span = parseDateSpan(String(submission.filedDate || submission.filed_at || submission.dueDate || ''));
    if (span) events.push({ id: `submission:${submission.id}`, label: submission.title || 'Submission', day: span.start, kind: 'submission' });
  }
  events.sort((a, b) => a.day - b.day || (a.id < b.id ? -1 : 1));

  const overrides = population === 'submissions' ? {
    created_at: { label: 'Record creation date', type: 'temporal', role: 'process' },
    submitted_on: { type: 'temporal', role: 'process' },
    completed_on: { type: 'temporal', role: 'process' },
    scheduled_on: { type: 'temporal', role: 'process' },
    ...options.fieldOverrides,
  } : { ...customOverrides, ...options.fieldOverrides };
  return buildDataset(records, {
    id: campaignId ? `campaign:${campaignId}:${population}` : `local:${population}`,
    name: campaign?.title || 'Case data',
    referenceDate: options.referenceDate,
    fieldOverrides: withLabels(records, overrides),
    fieldSources,
    meta: {
      campaignId,
      campaignTitle: campaign?.title || null,
      population,
      events,
      sources: {
        participantFilings: participants.length,
        joinFormResponses: joins.length,
        assets: assets.length,
        ...(population === 'submissions' ? { submissions: records.length } : {}),
      },
    },
  });
}
