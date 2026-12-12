import assert from 'node:assert/strict';
import { proxySearch, proxyDocumentText } from '../server.mjs';

class FakeResponse {
  constructor() {
    this.statusCode = null;
    this.headers = {};
    this.body = '';
  }
  writeHead(status, headers) {
    this.statusCode = status;
    Object.assign(this.headers, headers);
  }
  end(body) {
    this.body = body ?? '';
  }
}

function fakeUpstream(status, jsonBody, responseHeaders = {}, onRequest) {
  return async (url) => {
    onRequest?.(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (key) => responseHeaders[key.toLowerCase()] ?? null },
      json: async () => jsonBody,
      text: async () => JSON.stringify(jsonBody),
    };
  };
}

async function runSearch(fetchImpl, query = 'q=unique-test-query-' + Math.random()) {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.COURTLISTENER_API_TOKEN;
  globalThis.fetch = fetchImpl;
  try {
    const response = new FakeResponse();
    await proxySearch(new URL(`http://localhost/api/recap/search?${query}`), response);
    return { status: response.statusCode, body: JSON.parse(response.body || '{}') };
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.COURTLISTENER_API_TOKEN;
    else process.env.COURTLISTENER_API_TOKEN = originalToken;
  }
}

delete process.env.COURTLISTENER_API_TOKEN;

const anonThrottled = await runSearch(fakeUpstream(429, { detail: 'Request was throttled.' }, { 'retry-after': '3600' }));
assert.equal(anonThrottled.status, 429);
assert.match(anonThrottled.body.error, /exceeded the maximum number of CourtListener API calls allowed per day/);
assert.match(anonThrottled.body.error, /100\/day/);
assert.match(anonThrottled.body.error, /60 minutes/);
assert.match(anonThrottled.body.error, /COURTLISTENER_API_TOKEN/);

process.env.COURTLISTENER_API_TOKEN = 'test-token';
const authThrottled = await runSearch(fakeUpstream(429, { detail: 'Request was throttled.' }));
assert.match(authThrottled.body.error, /rate limit for the configured API account/);
assert.match(authThrottled.body.error, /5 requests\/minute, 50\/hour, 125\/day/);
delete process.env.COURTLISTENER_API_TOKEN;

const unauthorized = await runSearch(fakeUpstream(401, { detail: 'Invalid token.' }));
assert.equal(unauthorized.status, 401);
assert.match(unauthorized.body.error, /rejected the request as unauthenticated/);
assert.match(unauthorized.body.error, /Check your API token in ClassAct Settings/);

const badQuery = await runSearch(fakeUpstream(400, { error: { q: ['Invalid query.'] } }));
assert.equal(badQuery.status, 400);
assert.match(badQuery.body.error, /could not run that search/);
assert.match(badQuery.body.error, /q: Invalid query\./);

const upstreamDown = await runSearch(fakeUpstream(503, null));
assert.equal(upstreamDown.status, 503);
assert.match(upstreamDown.body.error, /temporarily unavailable/);
assert.match(upstreamDown.body.error, /weekly maintenance/);

// Advanced-search filters: nature_of_suit passes through only from the
// curated allowlist, and "filing text only" + document type both feed the
// same CourtListener `description` field (the only lever that actually
// requires a match in the filing's own text, rather than the docket's
// court/party names).
{
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=class+action&nature_of_suit=710&document_type=Complaint&filing_text_only=1',
  );
  assert.equal(requestedUrl.searchParams.get('nature_of_suit'), '710');
  assert.equal(requestedUrl.searchParams.get('description'), 'class action Complaint');
}

// A paging cursor is forwarded with the search's own terms; anything that is
// not a plain cursor token is dropped rather than sent upstream.
{
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=paging+test&cursor=cz02OS41NzM2OQ%3D%3D',
  );
  assert.equal(requestedUrl.searchParams.get('cursor'), 'cz02OS41NzM2OQ==');
  assert.equal(requestedUrl.searchParams.get('q'), 'paging test');
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=paging+rejects&cursor=' + encodeURIComponent('x&type=o'),
  );
  assert.equal(requestedUrl.searchParams.has('cursor'), false);
  assert.equal(requestedUrl.searchParams.get('type'), 'r');
}

{
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=class+action&document_type=Order',
  );
  assert.equal(requestedUrl.searchParams.get('description'), 'Order');
}

{
  // An unrecognized nature_of_suit/document_type value is dropped rather than
  // forwarded verbatim to CourtListener.
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=class+action&nature_of_suit=999&document_type=NotAType',
  );
  assert.equal(requestedUrl.searchParams.has('nature_of_suit'), false);
  assert.equal(requestedUrl.searchParams.has('description'), false);
}

// The 10-minute result cache must key on the filters too, or switching a
// dropdown would silently serve a stale, differently-filtered response.
{
  let requestCount = 0;
  const countingFetch = fakeUpstream(200, { results: [] }, {}, () => { requestCount += 1; });
  await runSearch(countingFetch, 'q=cache-key-test&nature_of_suit=710');
  await runSearch(countingFetch, 'q=cache-key-test&nature_of_suit=710');
  assert.equal(requestCount, 1, 'identical filtered searches should hit the cache');
  await runSearch(countingFetch, 'q=cache-key-test&nature_of_suit=480');
  assert.equal(requestCount, 2, 'a different nature_of_suit must bypass the cache');
}

// "Downloadable only" maps to CourtListener's own available_only filter,
// which excludes filings with no public PDF before they're even returned —
// rather than showing an unusable "not in the public archive" placeholder.
{
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=downloadable-only-test&available_only=1',
  );
  assert.equal(requestedUrl.searchParams.get('available_only'), 'true');
}
{
  let requestedUrl;
  await runSearch(
    fakeUpstream(200, { results: [] }, {}, (url) => { requestedUrl = url; }),
    'q=broad-availability-test',
  );
  assert.equal(requestedUrl.searchParams.has('available_only'), false);
}
{
  let requestCount = 0;
  const countingFetch = fakeUpstream(200, { results: [] }, {}, () => { requestCount += 1; });
  await runSearch(countingFetch, 'q=available-cache-test&available_only=1');
  await runSearch(countingFetch, 'q=available-cache-test');
  assert.equal(requestCount, 2, 'toggling available_only must bypass the cache');
}

// proxySearch itself lets network errors propagate; handleRecapRequest is the
// layer that catches them, so exercise that boundary directly.
{
  const { handleRecapRequest } = await import('../server.mjs');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const error = new Error('fetch failed');
    error.cause = { code: 'ENOTFOUND' };
    throw error;
  };
  const response = new FakeResponse();
  const request = { method: 'GET', url: '/api/recap/search?q=network-failure-test', headers: {} };
  await handleRecapRequest(request, response);
  globalThis.fetch = originalFetch;
  const body = JSON.parse(response.body);
  assert.equal(response.statusCode, 502);
  assert.match(body.error, /Unable to reach CourtListener \(ENOTFOUND\)/);
  assert.match(body.error, /not a CourtListener API error/);
}

// proxyDocumentText fetches CourtListener's own OCR'd plain_text for a RECAP
// document by id — the fallback used when local pdf.js extraction on a
// scanned filing only picks up the CM/ECF page-stamp text.
{
  let requestedUrl;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requestedUrl = url;
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: 555, plain_text: 'COMPLAINT\n\n1. Plaintiff alleges...' }),
    };
  };
  const response = new FakeResponse();
  await proxyDocumentText(new URL('http://localhost/api/recap/document-text?id=555'), response);
  globalThis.fetch = originalFetch;
  assert.equal(requestedUrl.pathname, '/api/rest/v4/recap-documents/555/');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { plainText: 'COMPLAINT\n\n1. Plaintiff alleges...' });
}

{
  const response = new FakeResponse();
  await proxyDocumentText(new URL('http://localhost/api/recap/document-text?id=not-a-number'), response);
  assert.equal(response.statusCode, 400);
}

{
  // A document CourtListener hasn't OCR'd yet has an empty plain_text field
  // rather than a missing one — surface that as an empty string, not a crash.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ id: 555, plain_text: '' }),
  });
  const response = new FakeResponse();
  await proxyDocumentText(new URL('http://localhost/api/recap/document-text?id=555'), response);
  globalThis.fetch = originalFetch;
  assert.deepEqual(JSON.parse(response.body), { plainText: '' });
}

console.log('RECAP proxy error-message tests passed.');

// A deployment-side GET rejection needs actionable guidance, not an opaque 405.
delete process.env.COURTLISTENER_API_TOKEN;
const blockedWithoutToken = await runSearch(fakeUpstream(405, null, { 'content-type': 'text/html' }));
assert.equal(blockedWithoutToken.status, 405);
assert.match(blockedWithoutToken.body.error, /No API token is configured/);
assert.match(blockedWithoutToken.body.error, /ClassAct Settings/);
process.env.COURTLISTENER_API_TOKEN = ' test-token-with-whitespace \n';
let authorization;
const blockedWithToken = await runSearch(async (url, options) => {
  authorization = options.headers.authorization;
  return { ok: false, status: 405, headers: new Headers({ 'content-type': 'text/html', 'x-amzn-waf-action': 'challenge' }), json: async () => { throw new Error('Not JSON'); } };
});
assert.equal(authorization, 'Token test-token-with-whitespace');
assert.match(blockedWithToken.body.error, /An API token is configured/);
assert.match(blockedWithToken.body.error, /may be an upstream traffic restriction/);
assert.doesNotMatch(blockedWithToken.body.error, /test-token-with-whitespace/);
delete process.env.COURTLISTENER_API_TOKEN;

// --- Citation endpoints ----------------------------------------------------
const { proxyOpinionSearch, proxyCitationLookup } = await import('../server.mjs');
{
  const originalFetch = globalThis.fetch;
  let requested;
  globalThis.fetch = async (url, options) => {
    requested = { url: String(url), options };
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ results: [
        { caseName: 'Roe v. Wade', citation: ['410 U.S. 113', '93 S. Ct. 705'], court_citation_string: 'SCOTUS', dateFiled: '1973-01-22', absolute_url: '/opinion/108713/roe-v-wade/', cluster_id: 108713 },
        { caseNameFull: '', citation: [] },
      ] }),
    };
  };
  try {
    const response = new FakeResponse();
    await proxyOpinionSearch(new URL('http://localhost/api/recap/opinions?q=roe%20v%20wade-unique'), response, 'personal-token');
    assert.equal(response.statusCode, 200);
    assert.match(requested.url, /\/api\/rest\/v4\/search\/\?type=o&q=roe\+v\+wade-unique/);
    assert.equal(requested.options.headers.authorization, 'Token personal-token');
    assert.deepEqual(JSON.parse(response.body).opinions, [{
      caseName: 'Roe v. Wade', citations: ['410 U.S. 113', '93 S. Ct. 705'], court: 'SCOTUS', dateFiled: '1973-01-22', year: '1973',
      url: 'https://www.courtlistener.com/opinion/108713/roe-v-wade/', clusterId: 108713,
    }]);
    const short = new FakeResponse();
    await proxyOpinionSearch(new URL('http://localhost/api/recap/opinions?q=r'), short);
    assert.equal(short.statusCode, 400);

    // Citation lookup posts the text as a form and maps clusters.
    globalThis.fetch = async (url, options) => {
      requested = { url: String(url), options };
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ([{
          citation: '410 U.S. 113', normalized_citations: ['410 U.S. 113'], start_index: 4, end_index: 16, status: 200, error_message: '',
          clusters: [{ case_name: 'Roe v. Wade', absolute_url: '/opinion/108713/roe-v-wade/', date_filed: '1973-01-22', citations: [{ volume: 410, reporter: 'U.S.', page: '113', type: 1 }] }],
        }]),
      };
    };
    const lookup = new FakeResponse();
    const request = { body: { text: 'See 410 U.S. 113.' } };
    await proxyCitationLookup(request, lookup);
    assert.equal(lookup.statusCode, 200);
    assert.equal(requested.options.method, 'POST');
    assert.equal(requested.options.body, 'text=See+410+U.S.+113.');
    assert.deepEqual(JSON.parse(lookup.body).citations[0], {
      citation: '410 U.S. 113', normalized: '410 U.S. 113', status: 200, error: null, start: 4, end: 16,
      clusters: [{ caseName: 'Roe v. Wade', url: 'https://www.courtlistener.com/opinion/108713/roe-v-wade/', dateFiled: '1973-01-22', year: '1973', citations: ['410 U.S. 113'] }],
    });
    const empty = new FakeResponse();
    await proxyCitationLookup({ body: { text: '' } }, empty);
    assert.equal(empty.statusCode, 400);

    // Rate limits read the same as for docket search.
    globalThis.fetch = async () => ({ ok: false, status: 429, headers: new Headers({ 'retry-after': '60' }), json: async () => ({ detail: 'Throttled.' }) });
    const throttled = new FakeResponse();
    await proxyOpinionSearch(new URL('http://localhost/api/recap/opinions?q=throttle-case'), throttled, 'token');
    assert.equal(throttled.statusCode, 429);
    assert.match(JSON.parse(throttled.body).error, /rate limit/);
  } finally {
    globalThis.fetch = originalFetch;
  }
}
console.log('Citation proxy tests passed.');
