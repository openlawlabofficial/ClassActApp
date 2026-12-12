/**
 * Hash router. Every screen has a URL, so Back, Forward, refresh and
 * bookmarks behave the way people expect.
 *
 *   #/campaigns                          campaign list
 *   #/import                             import data
 *   #/settings                           settings
 *   #/c/:campaignId                      campaign overview
 *   #/c/:campaignId/documents            documents list (drafting, templates)
 *   #/c/:campaignId/documents/:id        an open document (draft or review)
 *   #/c/:campaignId/documents/:id/packet its source packet
 *   #/c/:campaignId/submissions          court filings being prepared and tracked
 *   #/c/:campaignId/submissions/:id[/:step]  one filing's workspace
 *   #/c/:campaignId/schedule[/timeline|/calendar]
 *   #/c/:campaignId/search[/:recordType/:recordId]
 *   #/c/:campaignId/data[/explore|/cohesion]
 *   #/c/:campaignId/data/studio/:analysisId   a saved analysis in Data Studio
 */

import { STEP_IDS } from '../filings.js';

export const DATA_VIEWS = ['studio', 'explore', 'cohesion'];
export const SCHEDULE_VIEWS = ['agenda', 'timeline', 'calendar'];
const RECORD_TYPES = new Set(['participant', 'asset', 'join']);

const decode = (segment) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export function parseRoute(hash) {
  const path = String(hash || '').replace(/^#\/?/, '').split('?')[0];
  const parts = path.split('/').filter(Boolean).map(decode);
  const [head, campaignId, section, ...rest] = parts;

  if (!head || head === 'campaigns') return { name: 'campaigns' };
  if (head === 'import') return { name: 'import' };
  if (head === 'settings') return { name: 'settings' };
  if (head !== 'c' || !campaignId) return { name: 'campaigns', unknown: true };

  if (!section) return { name: 'overview', campaignId };
  if (section === 'documents') {
    const [documentId, mode] = rest;
    if (!documentId) return { name: 'documents', campaignId };
    return { name: 'document', campaignId, documentId, mode: mode === 'packet' ? 'packet' : 'draft' };
  }
  if (section === 'submissions') {
    const [submissionId, step] = rest;
    if (!submissionId) return { name: 'submissions', campaignId };
    // Documents used to live here; an old address (…/submissions/<document>/packet)
    // is recognised so it can be sent on to Documents.
    if (step === 'packet') return { name: 'submission', campaignId, submissionId, step: null, legacyPacket: true };
    return { name: 'submission', campaignId, submissionId, step: STEP_IDS.includes(step) ? step : null };
  }
  if (section === 'schedule') {
    const scheduleView = SCHEDULE_VIEWS.includes(rest[0]) ? rest[0] : 'agenda';
    return { name: 'schedule', campaignId, scheduleView };
  }
  if (section === 'data') {
    const dataView = DATA_VIEWS.includes(rest[0]) ? rest[0] : 'studio';
    if (dataView === 'studio' && rest[1]) return { name: 'data', campaignId, dataView, analysisId: rest[1] };
    return { name: 'data', campaignId, dataView };
  }
  if (section === 'search') {
    const [recordType, recordId] = rest;
    if (RECORD_TYPES.has(recordType) && recordId) return { name: 'search', campaignId, recordType, recordId };
    return { name: 'search', campaignId };
  }
  return { name: 'overview', campaignId, unknown: true };
}

export function formatRoute(route) {
  const enc = encodeURIComponent;
  switch (route?.name) {
    case 'import':
      return '#/import';
    case 'settings':
      return '#/settings';
    case 'overview':
      return `#/c/${enc(route.campaignId)}`;
    case 'documents':
      return `#/c/${enc(route.campaignId)}/documents`;
    case 'document':
      return `#/c/${enc(route.campaignId)}/documents/${enc(route.documentId)}${route.mode === 'packet' ? '/packet' : ''}`;
    case 'submissions':
      return `#/c/${enc(route.campaignId)}/submissions`;
    case 'submission':
      return `#/c/${enc(route.campaignId)}/submissions/${enc(route.submissionId)}${route.step ? `/${enc(route.step)}` : ''}`;
    case 'schedule':
      return `#/c/${enc(route.campaignId)}/schedule${route.scheduleView && route.scheduleView !== 'agenda' ? `/${route.scheduleView}` : ''}`;
    case 'data':
      if (route.analysisId) return `#/c/${enc(route.campaignId)}/data/studio/${enc(route.analysisId)}`;
      return `#/c/${enc(route.campaignId)}/data${DATA_VIEWS.includes(route.dataView) && route.dataView !== 'studio' ? `/${route.dataView}` : ''}`;
    case 'search':
      return route.recordType && route.recordId
        ? `#/c/${enc(route.campaignId)}/search/${enc(route.recordType)}/${enc(route.recordId)}`
        : `#/c/${enc(route.campaignId)}/search`;
    default:
      return '#/campaigns';
  }
}

export const href = (route) => formatRoute(route);

/**
 * Creates the router. `onRoute(route, { initial })` runs for the first load
 * and for every Back/Forward or manual URL change. Calls to `navigate`
 * update the address bar and then run `onRoute` too.
 */
export function createRouter({ onRoute }) {
  let current = parseRoute(location.hash);

  const apply = (options) => {
    current = parseRoute(location.hash);
    onRoute(current, options);
  };

  return {
    get current() {
      return current;
    },
    start(fallbackHash) {
      if (!location.hash && fallbackHash) {
        history.replaceState(history.state, '', fallbackHash);
      }
      window.addEventListener('popstate', () => apply({ initial: false, fromHistory: true }));
      apply({ initial: true, fromHistory: false });
    },
    /** Moves to a route. Returns false when it was already current. */
    navigate(routeOrHash, { replace = false, silent = false } = {}) {
      const hash = typeof routeOrHash === 'string' ? routeOrHash : formatRoute(routeOrHash);
      if (hash === location.hash) {
        current = parseRoute(hash);
        return false;
      }
      if (replace) history.replaceState(null, '', hash);
      else history.pushState(null, '', hash);
      current = parseRoute(hash);
      if (!silent) onRoute(current, { initial: false, fromHistory: false });
      return true;
    },
  };
}
