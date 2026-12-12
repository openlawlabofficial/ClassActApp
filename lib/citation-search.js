// Typeahead for the editor's "`" citation search.
//
// Suggestions come in two waves. Local ones are immediate and need no
// network: the typed text read as a citation (lib/citation-detector.js),
// citations already in this document, and ones used recently. CourtListener
// ones follow after a short pause: a typed reporter cite ("410 U.S. 113") is
// resolved with the citation lookup, and anything else is searched as a
// case name. Remote results are cached for the session, only one request is
// in flight at a time, and a rate limit or network failure leaves the local
// suggestions in place with a note saying why.

import { citationTypeFor, detectCitations } from './citation-detector.js';

const RECENT_KEY = 'recentCitations';
const RECENT_LIMIT = 20;

const starterCases = [
  ['Wal-Mart Stores, Inc. v. Dukes', '564 U.S. 338', 2011],
  ['Comcast Corp. v. Behrend', '569 U.S. 27', 2013],
  ['Amchem Products, Inc. v. Windsor', '521 U.S. 591', 1997],
].map(([caseName, citation, year]) => ({
  caseName, citation, year, verified: true,
  url: 'https://www.courtlistener.com/c/U.S./' + citation.split(' ')[0] + '/' + citation.split(' ')[2] + '/',
}));

function citationKey(text) {
  const matches = detectCitations(text.trim());
  if (matches.length !== 1 || matches[0].kind !== 'reporter' || matches[0].raw !== text.trim()) return null;
  const { volume, reporter, page } = matches[0].components;
  return [volume, reporter, page].join(' ');
}

function readLibrary(storage, key = 'savedCaseCitations') {
  try {
    const entries = JSON.parse(storage?.getItem(key) || '[]');
    return Array.isArray(entries) ? entries.filter(entry => entry?.citation && entry?.url) : [];
  } catch { return []; }
}

function saveCase(record, storage) {
  try {
    if (storage?.getItem('saveVerifiedCitations') !== 'true') return;
    const library = readLibrary(storage);
    const previous = library.find(entry => entry.citation === record.citation);
    const entries = library.filter(entry => entry.citation !== record.citation);
    storage.setItem('savedCaseCitations', JSON.stringify([...entries, { ...previous, ...record }]));
  } catch { /* Storage may be full. */ }
}

// "Roe v. Wade, 410 U.S. 113 (1973)"; a Supreme Court case shows only its
// year, any other court its abbreviation too.
export function formatCaseCitation({ caseName, citation, court, year }) {
  const parts = [caseName, citation].filter(Boolean).join(', ');
  const supreme = !court || /^(?:SCOTUS|U\.S\.)$/i.test(court) || /\bU\.S\.\s\d/.test(citation || '');
  const parenthetical = year ? ` (${supreme ? '' : `${court} `}${year})` : '';
  return `${parts}${parenthetical}`.trim();
}

function readRecent(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.text === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberCitation(citation, storage = globalThis.localStorage) {
  if (!citation?.text || !storage) return;
  if (citation.verified && citation.url && citation.source === 'courtlistener') {
    const key = citationKey(citation.text);
    if (key) saveCase({ citation: key, text: citation.text, url: citation.url, verified: true }, storage);
  }
  const recent = readRecent(storage).filter((item) => item.text !== citation.text);
  recent.unshift({ text: citation.text, citationType: citation.citationType || 'case', verified: Boolean(citation.verified), url: citation.url || null });
  try {
    storage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, RECENT_LIMIT)));
  } catch {
    // Storage full or blocked: recent citations are a convenience only.
  }
}

function matchesQuery(text, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

function localItems(query, { documentCitations, storage }) {
  const items = [];
  const trimmed = query.trim();
  const detected = trimmed ? detectCitations(trimmed) : [];
  const covering = detected.find((match) => match.end - match.start >= trimmed.length * 0.6);
  if (covering) {
    items.push({
      id: `typed:${covering.normalized}`,
      group: 'Typed citation',
      label: covering.normalized,
      detail: 'Insert as typed (not yet verified)',
      citation: { text: covering.normalized, citationType: citationTypeFor(covering), verified: false, url: null, source: 'typed' },
    });
  }
  const seen = new Set(items.map((item) => item.citation.text));
  (documentCitations || []).forEach((citation) => {
    if (seen.has(citation.text) || (trimmed && !matchesQuery(citation.text, trimmed))) return;
    seen.add(citation.text);
    items.push({ id: `doc:${citation.text}`, group: 'In this document', label: citation.text, detail: citation.verified ? 'Verified' : 'Not verified', citation: { ...citation, source: citation.source || 'document' } });
  });
  readRecent(storage).forEach((citation) => {
    if (seen.has(citation.text) || (trimmed && !matchesQuery(citation.text, trimmed))) return;
    seen.add(citation.text);
    items.push({ id: `recent:${citation.text}`, group: 'Recent', label: citation.text, detail: citation.verified ? 'Verified' : 'Not verified', citation: { ...citation, source: 'recent' } });
  });
  return { items: items.slice(0, 12), typed: covering || null };
}

function opinionItems(opinions) {
  return opinions.flatMap((opinion) => {
    const citation = opinion.citations?.[0] || null;
    const text = formatCaseCitation({ caseName: opinion.caseName, citation, court: opinion.court, year: opinion.year });
    return [{
      id: `cl:${opinion.clusterId || text}`,
      group: 'CourtListener',
      label: text,
      detail: [opinion.court, opinion.dateFiled].filter(Boolean).join(' · ') || 'CourtListener',
      citation: { text, citationType: 'case', verified: Boolean(citation), url: opinion.url || null, source: 'courtlistener' },
    }];
  });
}

function lookupItems(citations) {
  return citations.flatMap((entry) => {
    if (entry.status !== 200 && entry.status !== 300) return [];
    return entry.clusters.map((cluster) => {
      const text = formatCaseCitation({ caseName: cluster.caseName, citation: entry.normalized || entry.citation, court: null, year: cluster.year });
      return {
        id: `lookup:${cluster.url || text}`,
        group: 'CourtListener',
        label: text,
        detail: entry.status === 300 ? 'One of several cases with this citation' : 'Verified against CourtListener',
        citation: { text, citationType: 'case', verified: entry.status === 200, url: cluster.url || null, source: 'courtlistener' },
      };
    });
  });
}

// fetchImpl and storage are injectable for tests; getHeaders adds the
// personal CourtListener token (lib/recap-settings.js).
export function createCitationSearch({
  fetchImpl = (...args) => fetch(...args),
  getHeaders = () => ({}),
  storage = globalThis.localStorage,
  debounceMs = 450,
  minRemoteLength = 3,
  timers = { setTimeout: (...args) => setTimeout(...args), clearTimeout: (...args) => clearTimeout(...args) },
} = {}) {
  const cache = new Map();
  let timer = null;
  let generation = 0;

  const resolutions = new Map(readLibrary(storage, 'recentCaseResolutions').slice(-256).map(record => [record.citation, record]));
  const pending = new Map();
  let retryAt = 0;
  function known(query) {
    const key = citationKey(query);
    return key && (resolutions.get(key) || [...readLibrary(storage), ...starterCases].find(entry => entry.citation === key));
  }

  async function lookup(query) {
    const key = citationKey(query) || query;
    if (pending.has(key)) return pending.get(key);
    const request = (async () => {
      if (Date.now() < retryAt) throw Object.assign(new Error('CourtListener limit reached'), { status: 429 });
      const response = await fetchImpl('/api/recap/citation-lookup', { method: 'POST', headers: { 'content-type': 'application/json', ...getHeaders() }, body: JSON.stringify({ text: query }) });
      const payload = await response.json().catch(() => null);
      const entries = payload?.citations || [];
      if (response.status === 429 || entries.some(entry => entry.status === 429)) {
        retryAt = Date.now() + (Number(response.headers?.get('retry-after')) || 30) * 1000;
        throw Object.assign(new Error('CourtListener limit reached'), { status: 429 });
      }
      if (!response.ok) throw Object.assign(new Error(payload?.error || 'Citation lookup failed'), { status: response.status });
      for (const entry of entries) {
        if (entry.status !== 200 || entry.clusters.length !== 1) continue;
        const cluster = entry.clusters[0];
        const citation = citationKey(entry.normalized || entry.citation);
        if (citation) resolutions.set(citation, { citation, caseName: cluster.caseName, year: cluster.year, url: cluster.url, verified: true });
      }
      while (resolutions.size > 256) resolutions.delete(resolutions.keys().next().value);
      try { storage?.setItem('recentCaseResolutions', JSON.stringify([...resolutions.values()])); } catch { /* Optional cache. */ }
      return entries;
    })();
    pending.set(key, request);
    try { return await request; } finally { pending.delete(key); }
  }

  async function remote(query, typed) {
    const key = `${typed ? 'lookup' : 'opinions'}:${query.toLowerCase()}`;
    if (cache.has(key)) return cache.get(key);
    if (typed) return lookupItems(await lookup(query));
    if (Date.now() < retryAt) throw Object.assign(new Error('CourtListener limit reached'), { status: 429 });
    const result = await fetchImpl(`/api/recap/opinions?q=${encodeURIComponent(query)}`, { headers: getHeaders() });
    const payload = await result.json().catch(() => null);
    if (!result.ok) {
      if (result.status === 429) retryAt = Date.now() + (Number(result.headers?.get('retry-after')) || 30) * 1000;
      const error = new Error(payload?.error || `CourtListener returned ${result.status}.`);
      error.status = result.status;
      throw error;
    }
    const items = opinionItems(payload?.opinions || []);
    cache.set(key, items);
    if (cache.size > 256) cache.delete(cache.keys().next().value);
    return items;
  }

  // Calls onUpdate({ items, status, message }) with local results at once
  // and again when CourtListener answers. Returns a cancel function.
  function search(query, { documentCitations = [], onUpdate }) {
    generation += 1;
    const current = generation;
    if (timer) timers.clearTimeout(timer);
    const local = localItems(query, { documentCitations, storage });
    const trimmed = query.trim();
    const exact = trimmed && known(trimmed);
    const records = exact ? [exact] : [...readLibrary(storage), ...starterCases];
    for (const record of records) {
      const label = record.text || formatCaseCitation(record);
      if (!exact && (!trimmed || !matchesQuery(label, trimmed))) continue;
      local.items.unshift({ id: record.url, label, group: 'Citation library', citation: { text: exact && trimmed !== record.citation ? trimmed : label, url: record.url, citationType: 'case', source: 'courtlistener', verified: true } });
    }
    const wantsRemote = !exact && trimmed.length >= minRemoteLength;
    onUpdate({ items: local.items, status: wantsRemote ? 'searching' : 'idle', message: wantsRemote ? 'Searching CourtListener…' : exact ? 'Found in this browser' : 'Type a case name or citation' });
    if (!wantsRemote) return () => { generation += 1; };
    timer = timers.setTimeout(async () => {
      timer = null;
      try {
        const items = await remote(trimmed, Boolean(local.typed));
        if (current !== generation) return;
        const seen = new Set(local.items.map((item) => item.citation.text));
        const merged = [...items.filter((item) => !seen.has(item.citation.text)), ...local.items];
        onUpdate({ items: merged, status: 'done', message: items.length ? '' : 'No CourtListener matches' });
      } catch (error) {
        if (current !== generation) return;
        const message = error.status === 429
          ? 'CourtListener limit reached — showing local suggestions'
          : (error.status === 401 || error.status === 403)
            ? 'Add a CourtListener token in Settings to search cases'
            : 'CourtListener unavailable — showing local suggestions';
        onUpdate({ items: local.items, status: 'error', message });
      }
    }, debounceMs);
    return () => { generation += 1; if (timer) timers.clearTimeout(timer); };
  }

  // Resolves one citation's text to CourtListener, for "Verify".
  async function verify(text) {
    const saved = known(text);
    if (saved) { saveCase(saved, storage); return saved; }
    const entries = await lookup(text);
    const resolved = entries.find((entry) => entry.status === 200 && entry.clusters.length);
    if (!resolved) return { verified: false, message: entries[0]?.error || 'CourtListener did not find this citation.' };
    const cluster = resolved.clusters[0];
    const record = { verified: true, url: cluster.url, caseName: cluster.caseName, year: cluster.year, citation: resolved.normalized || resolved.citation };
    saveCase(record, storage);
    return record;
  }

  return { search, verify };
}
