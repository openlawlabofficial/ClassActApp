import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

if (process.env.HTTP_PROXY || process.env.HTTPS_PROXY || process.env.NO_PROXY) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}

const root = join(process.cwd(), existsSync(join(process.cwd(), 'dist')) ? 'dist' : '.');
const port = Number(process.env.PORT) || 4173;
const courtListener = 'https://www.courtlistener.com';
const storage = 'https://storage.courtlistener.com/';
const searchCache = new Map();
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.csv': 'text/csv; charset=utf-8', '.pdf': 'application/pdf', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(JSON.stringify(payload));
}

function upstreamErrorMessage(payload, status) {
  const detail = payload?.detail ?? payload?.error ?? payload?.message;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((value) => upstreamErrorMessage({ detail: value }, status)).join(' ');
  if (detail && typeof detail === 'object') {
    return Object.entries(detail).map(([key, value]) => `${key}: ${upstreamErrorMessage({ detail: value }, status)}`).join(' ');
  }
  return `CourtListener returned ${status}.`;
}

function formatRetryAfter(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 90) return `${Math.ceil(seconds)} seconds`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.round(seconds / 3600)} hours`;
}

// CourtListener's own rate-limit numbers (100/day anonymous; 5/min, 50/hour,
// 125/day authenticated by default) are documented at
// https://www.courtlistener.com/help/api/rest/. A 401/403/429 here always
// means CourtListener rejected the request, never a ClassAct bug, so the
// message should point at what to change (the token) rather than imply the
// search itself failed.
function describeUpstreamFailure(status, payload, retryAfterSeconds, hasToken = Boolean(process.env.COURTLISTENER_API_TOKEN?.trim())) {
  const retrySentence = formatRetryAfter(retryAfterSeconds) ? ` Try again in about ${formatRetryAfter(retryAfterSeconds)}.` : '';
  switch (status) {
    case 400:
      return `CourtListener could not run that search: ${upstreamErrorMessage(payload, status)}`;
    case 401:
      return 'CourtListener rejected the request as unauthenticated (401). Check your API token in ClassAct Settings. If no personal token is saved, check COURTLISTENER_API_TOKEN in the deployment environment variables.';
    case 403:
      return `CourtListener denied this request (403 Forbidden). ${upstreamErrorMessage(payload, status)}`;
    case 405:
      return 'CourtListener rejected the server’s GET request (405). '
        + (hasToken
          ? 'An API token is configured, but this response does not establish whether it is valid. Verify your token in ClassAct Settings (or the deployment token if no personal token is saved). If the token works outside Vercel, contact CourtListener about access from the Vercel server; this may be an upstream traffic restriction.'
          : 'No API token is configured for this deployment. Add your CourtListener API token in ClassAct Settings, then retry.');
    case 429:
      return hasToken
        ? `You've exceeded CourtListener's rate limit for the configured API account (5 requests/minute, 50/hour, 125/day).${retrySentence}`
        : `You've exceeded the maximum number of CourtListener API calls allowed per day without an account (100/day, shared by every visitor to this deployment).${retrySentence} Configure COURTLISTENER_API_TOKEN on the ClassAct server for a private quota.`;
    default:
      if (status >= 500) return `CourtListener is temporarily unavailable (${status}). They run weekly maintenance Thursdays 21:00–23:59 PT — try again shortly.`;
      return upstreamErrorMessage(payload, status);
  }
}

// Curated PACER "nature of suit" codes relevant to class-action litigation.
// nature_of_suit is a free-text field on CourtListener (no fixed choice list
// server-side), but the underlying values are the standardized federal civil
// cover sheet codes, so matching on the numeric code is reliable regardless
// of the exact trailing wording CourtListener stored.
const NATURE_OF_SUIT_CODES = new Set(['442', '443', '445', '446', '710', '720', '791', '370', '365', '480', '850', '470', '890']);

// There's no categorical "filing type" field in CourtListener's RECAP data —
// document_type only distinguishes a main document from an attachment. The
// only way to bias toward complaints vs. orders vs. notices is CourtListener's
// own `description` filter, which matches against the filing's own
// clerk-entered description text.
const DOCUMENT_TYPE_TERMS = new Set(['Complaint', 'Motion', 'Order', 'Notice', 'Answer', 'Brief']);

export async function proxySearch(requestUrl, response, token = process.env.COURTLISTENER_API_TOKEN?.trim()) {
  const query = requestUrl.searchParams.get('q')?.trim();
  if (!query) return sendJson(response, 400, { error: 'Search terms are required.' });
  const natureOfSuit = requestUrl.searchParams.get('nature_of_suit');
  const documentType = requestUrl.searchParams.get('document_type');
  const filingTextOnly = requestUrl.searchParams.get('filing_text_only') === '1';
  const availableOnly = requestUrl.searchParams.get('available_only') === '1';
  const natureOfSuitFilter = NATURE_OF_SUIT_CODES.has(natureOfSuit) ? natureOfSuit : null;
  const documentTypeFilter = DOCUMENT_TYPE_TERMS.has(documentType) ? documentType : null;
  // CourtListener's paging cursor is an opaque base64 token. It is forwarded
  // only when it looks like one, and always alongside this request's own
  // query and filters, so it can page a search but never redirect it.
  const cursorParam = requestUrl.searchParams.get('cursor');
  const cursor = cursorParam && /^[A-Za-z0-9+/=_-]{1,1024}$/.test(cursorParam) ? cursorParam : null;
  const cacheKey = JSON.stringify([query.toLocaleLowerCase('en-US'), natureOfSuitFilter, documentTypeFilter, filingTextOnly, availableOnly, cursor]);
  const cached = searchCache.get(cacheKey);
  if (!token && cached && Date.now() - cached.createdAt < SEARCH_CACHE_TTL_MS) {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-classact-recap-cache': 'hit' });
    response.end(cached.body);
    return;
  }
  const upstream = new URL('/api/rest/v4/search/', courtListener);
  upstream.searchParams.set('type', 'r');
  upstream.searchParams.set('q', query.slice(0, 300));
  if (natureOfSuitFilter) upstream.searchParams.set('nature_of_suit', natureOfSuitFilter);
  // `description` requires the filing's own clerk-entered text to match, so it's
  // what makes "filing text only" mode reject documents that only matched
  // because the docket's court/party names happened to contain the query terms
  // (e.g. "United States Bankruptcy Court"), and what lets the document-type
  // picker bias toward complaints/motions/orders/etc.
  const descriptionTerms = [filingTextOnly ? query.slice(0, 300) : null, documentTypeFilter].filter(Boolean);
  if (descriptionTerms.length) upstream.searchParams.set('description', descriptionTerms.join(' '));
  // CourtListener's own "Only show results with PDFs" filter — excludes
  // filings that were never made public (e.g. sealed, or PACER-only) before
  // they're even returned, rather than showing them with an unusable
  // "PDF not in the public archive" placeholder.
  if (availableOnly) upstream.searchParams.set('available_only', 'true');
  if (cursor) upstream.searchParams.set('cursor', cursor);
  const headers = { accept: 'application/json', 'user-agent': 'ClassActSubApp/0.1 RECAP integration' };
  if (token) headers.authorization = `Token ${token}`;
  const result = await fetch(upstream, { headers });
  if (!result.ok) {
    if (result.status === 405) {
      console.warn('CourtListener rejected GET', {
        endpoint: upstream.pathname,
        status: result.status,
        contentType: result.headers.get('content-type'),
        allowedMethods: result.headers.get('allow'),
        challengeAction: result.headers.get('x-amzn-waf-action'),
        tokenConfigured: Boolean(token),
      });
    }
    const payload = await result.json().catch(() => null);
    const retryAfterSeconds = Number(result.headers.get('retry-after'));
    const message = describeUpstreamFailure(result.status, payload, retryAfterSeconds, Boolean(token));
    return sendJson(response, result.status, { error: message });
  }
  const body = await result.text();
  if (!token) searchCache.set(cacheKey, { body, createdAt: Date.now() });
  if (searchCache.size > 100) searchCache.delete(searchCache.keys().next().value);
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}

export async function proxyDocument(requestUrl, response) {
  const id = requestUrl.searchParams.get('id');
  const filepath = requestUrl.searchParams.get('path') || '';
  if (!/^\d+$/.test(id || '') || !/^recap\/[a-zA-Z0-9._/-]+\.pdf$/.test(filepath) || filepath.includes('..')) {
    return sendJson(response, 400, { error: 'A valid RECAP document is required.' });
  }
  const pdfUrl = new URL(filepath, storage);
  if (pdfUrl.origin !== new URL(storage).origin) return sendJson(response, 400, { error: 'Invalid RECAP document path.' });
  const pdf = await fetch(pdfUrl);
  if (!pdf.ok) return sendJson(response, pdf.status, { error: `RECAP storage returned ${pdf.status}.` });
  response.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="recap-${id}.pdf"`, 'cache-control': 'private, max-age=3600' });
  for await (const chunk of pdf.body) response.write(chunk);
  response.end();
}

export async function proxyDocumentText(requestUrl, response, token = process.env.COURTLISTENER_API_TOKEN?.trim()) {
  const id = requestUrl.searchParams.get('id');
  if (!/^\d+$/.test(id || '')) return sendJson(response, 400, { error: 'A valid RECAP document id is required.' });
  // CourtListener already runs OCR on scanned RECAP documents and stores the
  // result as `plain_text` on the document resource. Many older or scanned
  // filings have no embedded text layer at all — this is how ClassAct gets
  // real content out of those instead of just a PDF's page-stamp text.
  const upstream = new URL(`/api/rest/v4/recap-documents/${id}/`, courtListener);
  const headers = { accept: 'application/json', 'user-agent': 'ClassActSubApp/0.1 RECAP integration' };
  if (token) headers.authorization = `Token ${token}`;
  const result = await fetch(upstream, { headers });
  if (!result.ok) {
    if (result.status === 405) {
      console.warn('CourtListener rejected GET', {
        endpoint: upstream.pathname,
        status: result.status,
        contentType: result.headers.get('content-type'),
        allowedMethods: result.headers.get('allow'),
        challengeAction: result.headers.get('x-amzn-waf-action'),
        tokenConfigured: Boolean(token),
      });
    }
    const payload = await result.json().catch(() => null);
    const retryAfterSeconds = Number(result.headers.get('retry-after'));
    const message = describeUpstreamFailure(result.status, payload, retryAfterSeconds, Boolean(token));
    return sendJson(response, result.status, { error: message });
  }
  const payload = await result.json();
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ plainText: payload.plain_text || '' }));
}

// --- Citations ---------------------------------------------------------
// Case-name typeahead for the editor's "`" citation search: CourtListener's
// opinion search (type=o), trimmed to what a suggestion needs. Anonymous
// results are cached like docket searches.
const opinionCache = new Map();

function opinionYear(dateFiled) {
  return /^(\d{4})/.exec(String(dateFiled || ''))?.[1] || null;
}

export async function proxyOpinionSearch(requestUrl, response, token = process.env.COURTLISTENER_API_TOKEN?.trim()) {
  const query = requestUrl.searchParams.get('q')?.trim();
  if (!query || query.length < 2) return sendJson(response, 400, { error: 'Type at least two characters to search for a case.' });
  const cacheKey = query.toLowerCase();
  const cached = opinionCache.get(cacheKey);
  if (!token && cached && Date.now() - cached.createdAt < SEARCH_CACHE_TTL_MS) {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-classact-cache': 'hit' });
    response.end(cached.body);
    return;
  }
  const upstream = new URL('/api/rest/v4/search/', courtListener);
  upstream.searchParams.set('type', 'o');
  upstream.searchParams.set('q', query.slice(0, 200));
  upstream.searchParams.set('order_by', 'score desc');
  const headers = { accept: 'application/json', 'user-agent': 'ClassActSubApp/0.1 citation search' };
  if (token) headers.authorization = `Token ${token}`;
  const result = await fetch(upstream, { headers });
  if (!result.ok) {
    const payload = await result.json().catch(() => null);
    const retry = result.headers.get('retry-after');
    const headers = retry && result.status === 429 ? { 'retry-after': retry } : {};
    return sendJson(response, result.status, { error: describeUpstreamFailure(result.status, payload, Number(retry), Boolean(token)) }, headers);
  }
  const payload = await result.json();
  const opinions = (Array.isArray(payload?.results) ? payload.results : []).slice(0, 8).map((item) => ({
    caseName: String(item.caseName || item.caseNameFull || '').trim(),
    citations: (Array.isArray(item.citation) ? item.citation : []).map(String).filter(Boolean),
    court: String(item.court_citation_string || item.court || '').trim() || null,
    dateFiled: item.dateFiled || null,
    year: opinionYear(item.dateFiled),
    url: item.absolute_url ? new URL(item.absolute_url, courtListener).href : null,
    clusterId: item.cluster_id ?? null,
  })).filter((item) => item.caseName);
  const body = JSON.stringify({ opinions });
  if (!token) opinionCache.set(cacheKey, { body, createdAt: Date.now() });
  if (opinionCache.size > 200) opinionCache.delete(opinionCache.keys().next().value);
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}

async function readJsonBody(request) {
  if (request.body && typeof request.body === 'object' && !Buffer.isBuffer(request.body)) return request.body;
  if (typeof request.body === 'string') return JSON.parse(request.body || '{}');
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 20000) throw Object.assign(new Error('Request body too large.'), { status: 413 });
  }
  return raw ? JSON.parse(raw) : {};
}

// Verifies citations in a passage with CourtListener's citation lookup
// (which runs Free Law Project's eyecite): each citation found comes back
// with the case or cases it resolves to.
export async function proxyCitationLookup(request, response, token = process.env.COURTLISTENER_API_TOKEN?.trim()) {
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    return sendJson(response, error.status || 400, { error: error.status ? error.message : 'Send JSON: { "text": "..." }.' });
  }
  const text = String(body?.text || '').trim();
  if (!text) return sendJson(response, 400, { error: 'Citation text is required.' });
  if (text.length > 2000) return sendJson(response, 400, { error: 'Look up at most 2,000 characters at a time.' });
  const upstream = new URL('/api/rest/v4/citation-lookup/', courtListener);
  const headers = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'ClassActSubApp/0.1 citation lookup' };
  if (token) headers.authorization = `Token ${token}`;
  const result = await fetch(upstream, { method: 'POST', headers, body: new URLSearchParams({ text }).toString() });
  if (!result.ok) {
    const payload = await result.json().catch(() => null);
    const retry = result.headers.get('retry-after');
    const headers = retry && result.status === 429 ? { 'retry-after': retry } : {};
    return sendJson(response, result.status, { error: describeUpstreamFailure(result.status, payload, Number(retry), Boolean(token)) }, headers);
  }
  const payload = await result.json();
  const citations = (Array.isArray(payload) ? payload : []).map((entry) => ({
    citation: String(entry.citation || ''),
    normalized: Array.isArray(entry.normalized_citations) ? entry.normalized_citations[0] || null : null,
    status: Number(entry.status) || null,
    error: entry.error_message || null,
    start: Number.isFinite(entry.start_index) ? entry.start_index : null,
    end: Number.isFinite(entry.end_index) ? entry.end_index : null,
    clusters: (Array.isArray(entry.clusters) ? entry.clusters : []).slice(0, 5).map((cluster) => ({
      caseName: String(cluster.case_name || cluster.case_name_full || '').trim(),
      url: cluster.absolute_url ? new URL(cluster.absolute_url, courtListener).href : null,
      dateFiled: cluster.date_filed || null,
      year: opinionYear(cluster.date_filed),
      citations: (Array.isArray(cluster.citations) ? cluster.citations : [])
        .map((cite) => (typeof cite === 'string' ? cite : [cite.volume, cite.reporter, cite.page].filter(Boolean).join(' ')))
        .filter(Boolean),
    })),
  }));
  sendJson(response, 200, { citations });
}

const assetsDir = join(root, 'assets') + sep;

function serveStatic(requestUrl, response) {
  const pathname = decodeURIComponent(requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname);
  const path = normalize(join(root, pathname));
  const found = path.startsWith(root + sep) && existsSync(path) && statSync(path).isFile();
  // A missing file 404s rather than receiving index.html: after a deploy, a
  // stale page asking for an old hashed script should get a clean miss, not
  // HTML that fails as a module.
  if (!found && extname(pathname)) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    response.end('Not found');
    return;
  }
  const file = found ? path : join(root, 'index.html');
  response.writeHead(200, {
    'content-type': mime[extname(file)] || 'application/octet-stream',
    // Vite fingerprints everything under assets/; the rest (index.html, the
    // service worker, the manifest) must be revalidated so updates arrive.
    'cache-control': file.startsWith(assetsDir) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(response);
}

export async function handleRecapRequest(request, response) {
  const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    const personalToken = request.headers['x-classact-courtlistener-token'];
    if (personalToken != null && (typeof personalToken !== 'string' || !personalToken.trim() || /\s/.test(personalToken.trim()) || personalToken.length > 4096)) {
      return sendJson(response, 400, { error: 'Invalid CourtListener API token. Update it in Settings.' });
    }
    const token = personalToken?.trim() || process.env.COURTLISTENER_API_TOKEN?.trim();
    if (request.method === 'GET' && requestUrl.pathname === '/api/recap/search') return await proxySearch(requestUrl, response, token);
    if (request.method === 'GET' && requestUrl.pathname === '/api/recap/document') return await proxyDocument(requestUrl, response);
    if (request.method === 'GET' && requestUrl.pathname === '/api/recap/document-text') return await proxyDocumentText(requestUrl, response, token);
    if (request.method === 'GET' && requestUrl.pathname === '/api/recap/opinions') return await proxyOpinionSearch(requestUrl, response, token);
    if (request.method === 'POST' && requestUrl.pathname === '/api/recap/citation-lookup') return await proxyCitationLookup(request, response, token);
    return false;
  } catch (error) {
    console.error(error);
    const code = error?.cause?.code || error?.code;
    const detail = code ? ` (${code})` : '';
    sendJson(response, 502, { error: `Unable to reach CourtListener${detail}. This is a network problem between the ClassAct server and CourtListener, not a CourtListener API error — check outbound connectivity from this deployment and try again.` });
    return true;
  }
}

/** The app's HTTP server: the RECAP proxy, then the built app. */
export function createAppServer() {
  return createServer(async (request, response) => {
    const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (await handleRecapRequest(request, response) !== false) return;
    try {
      if (request.method === 'GET' || request.method === 'HEAD') return serveStatic(requestUrl, response);
      sendJson(response, 405, { error: 'Method not allowed.' });
    } catch (error) {
      console.error(error);
      sendJson(response, 500, { error: 'Unable to serve ClassAct.' });
    }
  });
}

async function startServer() {
  const server = createAppServer();
  // CLASSACT_NATIVE=1 runs the collaboration runtime in this local process
  // (never on a hosted deployment: it holds this device's identity and data).
  if (process.env.CLASSACT_NATIVE === '1') {
    try {
      const { attachNativeEndpoint, lazyHost } = await import('./native/endpoint.js');
      const dataDir = process.env.CLASSACT_DATA_DIR || join(process.cwd(), '.classact-native');
      attachNativeEndpoint(server, lazyHost({ dataDir, log: (...args) => console.warn('[collaboration]', ...args) }));
      console.log(`Collaboration runtime enabled (data in ${dataDir}).`);
    } catch (error) {
      console.warn('Collaboration runtime not available:', error.message);
    }
  }
  server.listen(port, process.env.HOST || undefined, () => console.log(`ClassAct listening on http://localhost:${port}`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) startServer();
