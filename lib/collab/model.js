/**
 * What a shared campaign is made of, and how each kind of record is split
 * into independently merged parts ("paths").
 *
 * A record is flattened into paths so that two people editing different
 * fields of the same record never conflict. Most fields are one path each.
 * Lists whose items carry an `id` (a filing's tasks, a campaign's cases)
 * become one path per item, so items added by different people merge.
 * Append-only histories become one path per entry. Fields that are only a
 * "last changed" time merge by taking the latest. Fields that exist only on
 * this device (file contents, values derived from a document, import
 * bookkeeping) are never shared.
 */
import { canonicalJson, hashString, sameValue } from './canonical.js';
import { CAPABILITIES } from './permissions.js';

const SEP = '\u001f';

/** Paths whose value is only a time of last change: merged by keeping the latest. */
const LATEST_FIELDS = new Set(['updated_at', 'updatedAt', 'lastDraftUpdatedAt']);

export const COLLECTIONS = Object.freeze({
  campaigns: {
    label: 'campaign',
    source: 'idb',
    store: 'campaigns',
    campaignOf: (record) => record.id,
    keyed: ['proceedings'],
    local: [],
    title: ['title'],
  },
  participantFilings: {
    label: 'participant',
    source: 'idb',
    store: 'participantFilings',
    campaignOf: (record) => record.campaign_id,
    local: ['importBatchId'],
    title: ['full_legal_name', 'email', 'participant_id'],
  },
  joinFormResponses: {
    label: 'join response',
    source: 'idb',
    store: 'joinFormResponses',
    campaignOf: (record) => record.campaign_id,
    local: ['importBatchId'],
    title: ['participant_id'],
  },
  campaignSubmissions: {
    label: 'campaign submission',
    source: 'idb',
    store: 'campaignSubmissions',
    campaignOf: (record) => record.campaign_id,
    local: ['importBatchId'],
    title: ['submission_type_id', 'status'],
  },
  assets: {
    label: 'evidence file',
    source: 'idb',
    store: 'assets',
    campaignOf: (record) => record.campaign_id,
    local: ['importBatchId'],
    file: 'file',
    title: ['title', 'filename'],
  },
  documentImages: {
    label: 'document picture',
    source: 'idb',
    store: 'documentImages',
    // Pictures belong to a document; the caller supplies the campaign.
    campaignOf: (record, context) => context?.campaignOfDocument?.(record.submissionId) || null,
    local: [],
    file: 'blob',
    title: ['name'],
  },
  filedDocuments: {
    label: 'filed copy',
    source: 'idb',
    store: 'filedDocuments',
    campaignOf: (record) => record.campaign_id,
    local: [],
    file: 'pdf',
    title: ['title'],
  },
  documents: {
    label: 'document',
    source: 'local',
    storageKey: 'submissions',
    campaignOf: (record) => record.campaign_id,
    // `document` travels as a collaborative (Yjs) document; the rest are
    // derived from it on each device.
    local: ['document', 'draftAst', 'draftContent', 'draftText'],
    keyed: ['reviewRenders', 'packetItems'],
    title: ['title'],
  },
  deadlines: {
    label: 'deadline',
    source: 'local',
    storageKey: 'timelineDeadlines',
    campaignOf: (record) => record.campaign_id,
    local: [],
    title: ['name'],
  },
  filings: {
    label: 'submission',
    source: 'local',
    storageKey: 'classact.filings',
    campaignOf: (record) => record.campaign_id,
    local: [],
    keyed: ['items', 'tasks', 'filedVersions'],
    maps: ['confirmations', 'waived'],
    logs: ['history'],
    // Legally significant: attorney approval and signatures, the record of
    // filing, the court's confirmation or return, and the filed statuses.
    // See `legalChange` for what each needs.
    legal: { approval: 'approval', submission: 'filing', confirmation: 'filing', rejection: 'filing', status: 'status' },
    legalEntries: { confirmations: { signatures: 'signature' } },
    title: ['title'],
  },
});

export const COLLECTION_NAMES = Object.freeze(Object.keys(COLLECTIONS));
export const FILE_REF_FIELD = '__file';

export function isCollection(name) {
  return Object.prototype.hasOwnProperty.call(COLLECTIONS, name);
}

/* Paths ------------------------------------------------------------------- */

export function elementPath(field, kind, key) {
  return `${field}${SEP}${kind}${SEP}${key}`;
}

/** { field, kind: 'value'|'keyed'|'map'|'log'|'marker', key } */
export function parsePath(path) {
  const parts = String(path).split(SEP);
  if (parts.length === 1) return { field: parts[0], kind: 'value', key: null };
  if (parts[1] === '#') return { field: parts[0], kind: 'marker', key: null };
  const kind = { k: 'keyed', m: 'map', l: 'log' }[parts[1]] || 'value';
  return { field: parts[0], kind, key: parts.slice(2).join(SEP) };
}

export function isValidPath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 512;
}

/** How concurrent values of a path combine: 'latest' (keep the latest) or 'value' (must agree). */
export function pathStrategy(collection, path) {
  const { field, kind } = parsePath(path);
  if (kind === 'value' && LATEST_FIELDS.has(field)) return 'latest';
  return 'value';
}

/** Statuses that say a submission was filed, or what the court did with it. */
export const FILED_STATUSES = Object.freeze(['submitted', 'confirmed', 'rejected']);

/** Which legally significant part of a record a path is, if any: 'approval', 'signature', 'filing' or 'status'. */
export function legalKind(collection, path) {
  const definition = COLLECTIONS[collection];
  if (!definition?.legal) return null;
  const { field, kind, key } = parsePath(path);
  if (kind === 'value') return definition.legal[field] || null;
  if (kind === 'map') return definition.legalEntries?.[field]?.[key] || null;
  return null;
}

/** Whether a legally significant field holds nothing: no approval, record of filing or confirmation. */
export function isEmptyLegalValue(value) {
  return value === null || value === undefined;
}

const LEGAL_ACTIONS = {
  approval: { give: 'give attorney approval', record: 'record an attorney’s approval', clear: 'withdraw an attorney’s approval' },
  signature: { give: 'sign as the filing attorney', record: 'record the attorney’s signatures', clear: 'withdraw the record of signatures' },
  filing: { record: 'record filing with the court', clear: 'clear a record of filing' },
  status: { record: 'mark a submission as filed, confirmed or returned', clear: 'reopen a filed submission' },
};

/**
 * What writing `value` to a legally significant path needs, given the
 * values the path holds now (`held`, one per head; several while in
 * conflict) and who writes it. Null when the write records nothing legally
 * significant: initialising an empty field, or writing the value it already
 * holds. Otherwise { kind, needs: [capability], action, selecting,
 * impersonation }:
 *
 *   - Giving one's own approval or signature ({ kind: 'personal' } with
 *     `approverId` / `signerId`) needs attorney status. Doing it in someone
 *     else's name is impersonation and never allowed, unless the write only
 *     chooses an approval that person already gave (`selecting`, as when a
 *     conflict is decided).
 *   - Recording an approval or signature given elsewhere, or withdrawing
 *     one, needs the authority to record approvals.
 *   - Recording filing, the court's confirmation or its return, or marking
 *     a submission filed (or reopening one), needs the authority to record
 *     filing.
 */
export function legalChange(collection, path, value, held = [], author = null) {
  const kind = legalKind(collection, path);
  if (!kind) return null;
  const empty = isEmptyLegalValue;
  const selecting = held.some((entry) => sameValue(entry, value) || (empty(entry) && empty(value)));
  if (held.length ? held.every((entry) => sameValue(entry, value) || (empty(entry) && empty(value))) : empty(value)) return null;
  const C = CAPABILITIES;
  const actions = LEGAL_ACTIONS[kind];
  if (kind === 'status') {
    const filedBefore = held.some((entry) => entry === 'submitted' || entry === 'confirmed');
    if (!FILED_STATUSES.includes(value) && !filedBefore) return null;
    return { kind, needs: [C.RECORD_FILING], action: FILED_STATUSES.includes(value) ? actions.record : actions.clear, selecting, impersonation: false };
  }
  if (kind === 'filing') {
    return { kind, needs: [C.RECORD_FILING], action: empty(value) ? actions.clear : actions.record, selecting, impersonation: false };
  }
  if (empty(value)) return { kind, needs: [C.RECORD_APPROVAL], action: actions.clear, selecting, impersonation: false };
  const personal = value && typeof value === 'object' && value.kind === 'personal';
  if (personal) {
    const owner = kind === 'approval' ? value.approverId : value.signerId;
    return {
      kind,
      needs: [kind === 'approval' ? C.ATTORNEY_APPROVE : C.ATTORNEY_SIGN],
      action: actions.give,
      selecting,
      impersonation: !selecting && (!owner || owner !== author),
    };
  }
  return { kind, needs: [C.RECORD_APPROVAL], action: actions.record, selecting, impersonation: false };
}

/**
 * What changing a record from `before` to `after` needs, for checking an
 * action before it is taken: editing, plus whatever its legally significant
 * paths need. Returns { needs: [capability], actions: [text], impersonation }.
 */
export function changeNeeds(collection, before, after, author = null) {
  const previous = before ? flattenRecord(collection, before).paths : {};
  const next = after ? flattenRecord(collection, after).paths : {};
  const needs = new Set([CAPABILITIES.EDIT]);
  const actions = [];
  let impersonation = false;
  const paths = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const path of paths) {
    if (sameValue(previous[path], next[path])) continue;
    const change = legalChange(collection, path, after ? next[path] : undefined, path in previous ? [previous[path]] : [], author);
    if (!change) continue;
    change.needs.forEach((need) => needs.add(need));
    if (!actions.includes(change.action)) actions.push(change.action);
    impersonation ||= change.impersonation;
  }
  if (!after && collection === 'campaigns') needs.add(CAPABILITIES.MANAGE_CAMPAIGNS);
  return { needs: [...needs], actions, impersonation };
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value)
  && !(typeof Blob !== 'undefined' && value instanceof Blob);

function keyedItems(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  for (const item of value) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id || seen.has(item.id)) return null;
    seen.add(item.id);
  }
  return value;
}

/**
 * Order keys for list items that keep their relative order: items that were
 * already in order keep their key; new or moved items get a key between
 * their neighbours. So adding or removing one item rewrites only that item.
 */
export function assignOrders(ids, previous = {}) {
  const kept = new Array(ids.length).fill(undefined);
  let last = -Infinity;
  ids.forEach((id, index) => {
    const order = previous[id];
    if (Number.isFinite(order) && order > last) {
      kept[index] = order;
      last = order;
    }
  });
  const result = {};
  let index = 0;
  while (index < ids.length) {
    if (kept[index] !== undefined) {
      result[ids[index]] = kept[index];
      index += 1;
      continue;
    }
    let end = index;
    while (end < ids.length && kept[end] === undefined) end += 1;
    const low = index > 0 ? result[ids[index - 1]] : undefined;
    const high = end < ids.length ? kept[end] : undefined;
    const count = end - index;
    for (let step = 0; step < count; step += 1) {
      let order;
      if (low === undefined && high === undefined) order = step;
      else if (high === undefined) order = low + step + 1;
      else if (low === undefined) order = high - (count - step);
      else order = low + ((high - low) * (step + 1)) / (count + 1);
      result[ids[index + step]] = order;
    }
    index = end;
  }
  return result;
}

/**
 * Splits a record into paths. `previousOrders` holds the order keys of list
 * items as last shared, so unchanged items keep theirs.
 * Returns { paths: { path: value }, orders: { path: order } }.
 */
export function flattenRecord(collection, record, { previousOrders = {}, fileRef = undefined } = {}) {
  const definition = COLLECTIONS[collection];
  const local = new Set(definition?.local || []);
  if (definition?.file) local.add(definition.file);
  const keyed = new Set(definition?.keyed || []);
  const maps = new Set(definition?.maps || []);
  const logs = new Set(definition?.logs || []);
  const paths = {};
  const orders = {};

  for (const [field, value] of Object.entries(record || {})) {
    if (local.has(field) || value === undefined || typeof value === 'function' || field === FILE_REF_FIELD) continue;
    if (typeof Blob !== 'undefined' && value instanceof Blob) continue;
    if (keyed.has(field) && keyedItems(value)) {
      paths[`${field}${SEP}#`] = 'keyed';
      const ids = value.map((item) => item.id);
      const prev = {};
      for (const id of ids) {
        const order = previousOrders[elementPath(field, 'k', id)];
        if (order !== undefined) prev[id] = order;
      }
      const assigned = assignOrders(ids, prev);
      for (const item of value) {
        const path = elementPath(field, 'k', item.id);
        paths[path] = { ...item, __o: assigned[item.id] };
        orders[path] = assigned[item.id];
      }
      continue;
    }
    if (maps.has(field) && isPlainObject(value)) {
      paths[`${field}${SEP}#`] = 'map';
      for (const [key, entry] of Object.entries(value)) {
        if (entry !== undefined) paths[elementPath(field, 'm', key)] = entry;
      }
      continue;
    }
    if (logs.has(field) && Array.isArray(value)) {
      paths[`${field}${SEP}#`] = 'log';
      for (const entry of value) {
        paths[elementPath(field, 'l', hashString(canonicalJson(entry)))] = entry;
      }
      continue;
    }
    paths[field] = value;
  }
  if (fileRef !== undefined) paths[FILE_REF_FIELD] = fileRef;
  return { paths, orders };
}

/**
 * Builds a record from shared paths, keeping this device's own fields
 * (file contents, derived values) from `localRecord`.
 */
export function unflattenRecord(collection, paths, localRecord = null) {
  const definition = COLLECTIONS[collection];
  const record = {};
  const local = new Set(definition?.local || []);
  if (definition?.file) local.add(definition.file);
  if (localRecord) {
    for (const field of local) {
      if (localRecord[field] !== undefined) record[field] = localRecord[field];
    }
  }
  const groups = new Map();
  for (const [path, value] of Object.entries(paths)) {
    if (value === undefined) continue;
    const parsed = parsePath(path);
    if (parsed.kind === 'value') {
      if (!groups.has(parsed.field)) record[parsed.field] = value;
      continue;
    }
    if (!groups.has(parsed.field)) groups.set(parsed.field, { marker: null, entries: [] });
    const group = groups.get(parsed.field);
    if (parsed.kind === 'marker') group.marker = value;
    else group.entries.push({ ...parsed, value });
  }
  for (const [field, group] of groups) {
    const kind = group.marker || group.entries[0]?.kind;
    if (kind === 'keyed') {
      record[field] = group.entries
        .filter((entry) => entry.kind === 'keyed')
        .sort((a, b) => (a.value.__o ?? 0) - (b.value.__o ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((entry) => {
          const { __o, ...item } = entry.value;
          return item;
        });
    } else if (kind === 'map') {
      record[field] = Object.fromEntries(group.entries.filter((entry) => entry.kind === 'map').map((entry) => [entry.key, entry.value]));
    } else if (kind === 'log') {
      record[field] = group.entries
        .filter((entry) => entry.kind === 'log')
        .sort((a, b) => String(a.value?.at ?? '').localeCompare(String(b.value?.at ?? '')) || (a.key < b.key ? -1 : 1))
        .map((entry) => entry.value);
    }
  }
  return record;
}

/** A short human label for a record, from its shared paths. */
export function recordLabel(collection, paths) {
  const definition = COLLECTIONS[collection];
  for (const field of definition?.title || []) {
    const value = paths?.[field];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 80);
  }
  return '';
}

/** A readable name for the part of a record a path refers to. */
export function describePath(collection, path, paths = {}) {
  const { field, kind, key } = parsePath(path);
  const name = humanise(field);
  if (field === FILE_REF_FIELD) return 'Attached file';
  if (kind === 'keyed') {
    const label = paths[path]?.label || paths[path]?.title || paths[path]?.name || '';
    return label ? `${name}: ${label}` : `${name} item`;
  }
  if (kind === 'map') return `${name}: ${humanise(key)}`;
  if (kind === 'log') return `${name} entry`;
  return name;
}

function humanise(field) {
  const text = String(field || '').replace(/^_+/, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : 'Field';
}
