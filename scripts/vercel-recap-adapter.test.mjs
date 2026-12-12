import assert from 'node:assert/strict';
import searchHandler from '../api/recap/search.mjs';
import documentHandler from '../api/recap/document.mjs';
import documentTextHandler from '../api/recap/document-text.mjs';

class FakeResponse {
  writeHead(status, headers) {
    this.statusCode = status;
    this.headers = headers;
  }
  end(body) {
    this.body = body ?? '';
  }
}

async function withFetch(fetchImpl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

// Vercel invokes api/recap/search.mjs and api/recap/document.mjs directly as
// standalone functions with a plain (req, res) — this proves the adapter
// wires that into the exact same handleRecapRequest logic server.mjs uses,
// so the two deployment paths (Vercel functions vs. `npm start`) behave
// identically instead of one of them silently 404ing at the platform layer.
await withFetch(
  async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ results: [] }) }),
  async () => {
    const res = new FakeResponse();
    const req = { method: 'GET', url: '/api/recap/search?q=vercel-adapter-test', headers: { host: 'example.vercel.app' } };
    await searchHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { results: [] });
  },
);

await withFetch(
  async () => ({ ok: true, status: 200, headers: { get: () => 'application/pdf' }, body: (async function* () { yield Buffer.from('pdf-bytes'); })() }),
  async () => {
    const res = new FakeResponse();
    const chunks = [];
    res.write = (chunk) => chunks.push(chunk);
    const req = {
      method: 'GET',
      url: '/api/recap/document?id=1&path=recap%2Fexample.pdf',
      headers: { host: 'example.vercel.app' },
    };
    await documentHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(Buffer.concat(chunks).toString(), 'pdf-bytes');
  },
);

await withFetch(
  async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ plain_text: 'COMPLAINT text' }) }),
  async () => {
    const res = new FakeResponse();
    const req = { method: 'GET', url: '/api/recap/document-text?id=555', headers: { host: 'example.vercel.app' } };
    await documentTextHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { plainText: 'COMPLAINT text' });
  },
);

// A request the adapter doesn't recognize falls through to a real 404 from
// ClassAct's own code, rather than the platform's generic one.
{
  const res = new FakeResponse();
  const req = { method: 'GET', url: '/api/recap/unknown', headers: { host: 'example.vercel.app' } };
  await searchHandler(req, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(JSON.parse(res.body), { error: 'Not found.' });
}

console.log('Vercel RECAP adapter tests passed.');

// Personal settings override deployment credentials, remain request-local, and
// bypass shared search caching even when two accounts use the same query.
{
  const previousToken = process.env.COURTLISTENER_API_TOKEN;
  process.env.COURTLISTENER_API_TOKEN = 'deployment-token';
  const seen = [];
  try {
    await withFetch(async (url, options) => {
      seen.push({ url: String(url), authorization: options.headers.authorization });
      return { ok: true, text: async () => JSON.stringify({ results: [] }), json: async () => ({ plain_text: 'OCR text' }) };
    }, async () => {
      for (const token of ['personal-one', 'personal-two', undefined]) {
        const res = new FakeResponse();
        await searchHandler({ method: 'GET', url: '/api/recap/search?q=account-isolation', headers: { host: 'example.vercel.app', ...(token ? { 'x-classact-courtlistener-token': token } : {}) } }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers['cache-control'], 'no-store');
      }
      const res = new FakeResponse();
      await documentTextHandler({ method: 'GET', url: '/api/recap/document-text?id=123', headers: { host: 'example.vercel.app', 'x-classact-courtlistener-token': 'personal-ocr' } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['cache-control'], 'no-store');
    });
    assert.deepEqual(seen.map(request => request.authorization), ['Token personal-one', 'Token personal-two', 'Token deployment-token', 'Token personal-ocr']);
    assert.ok(seen.every(request => !request.url.includes('token')));
    const res = new FakeResponse();
    await searchHandler({ method: 'GET', url: '/api/recap/search?q=invalid-token', headers: { host: 'example.vercel.app', 'x-classact-courtlistener-token': 'Token wrong-format' } }, res);
    assert.equal(res.statusCode, 400);
  } finally {
    if (previousToken === undefined) delete process.env.COURTLISTENER_API_TOKEN;
    else process.env.COURTLISTENER_API_TOKEN = previousToken;
  }
}
