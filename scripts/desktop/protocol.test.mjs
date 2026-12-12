// The classact:// origin: bundled files and the CourtListener proxy (desktop/protocol.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppProtocolHandler, createRecapHandler, resolveStaticPath } from '../../desktop/protocol.mjs';
import { handleRecapRequest } from '../../server.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-protocol-'));
await fs.mkdir(path.join(root, 'assets'));
await fs.writeFile(path.join(root, 'index.html'), '<!doctype html><title>ClassAct</title>');
await fs.writeFile(path.join(root, 'assets', 'app-1234.js'), 'export default 1;');
await fs.writeFile(path.join(root, 'assets', 'engine.wasm'), Buffer.from([0, 97, 115, 109]));
await fs.writeFile(path.join(root, 'assets', 'space name.css'), 'body{}');
await fs.writeFile(path.join(os.tmpdir(), 'classact-secret.txt'), 'secret');
test.after(() => fs.rm(root, { recursive: true, force: true }));

const handler = createAppProtocolHandler({ root, host: 'app', recap: null });
const get = (url, init) => handler(new Request(url, init));

test('serves the bundled files with their types', async () => {
  let response = await get('classact://app/');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  assert.match(await response.text(), /ClassAct/);
  response = await get('classact://app/assets/app-1234.js');
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  response = await get('classact://app/assets/engine.wasm');
  assert.equal(response.headers.get('content-type'), 'application/wasm');
  response = await get('classact://app/assets/space%20name.css');
  assert.equal(response.status, 200);
  response = await get('classact://app/assets/engine.wasm', { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), '4');
});

test('routes without a file get the app; missing files 404', async () => {
  assert.match(await (await get('classact://app/campaigns')).text(), /ClassAct/);
  assert.equal((await get('classact://app/assets/old-5678.js')).status, 404);
  assert.equal((await get('classact://other/index.html')).status, 404);
  assert.equal((await get('classact://app/api/anything')).status, 404);
  assert.equal((await get('classact://app/index.html', { method: 'POST', body: 'x' })).status, 405);
});

test('never serves anything outside the bundle', async () => {
  for (const attempt of ['/../classact-secret.txt', '/%2e%2e/classact-secret.txt', '/assets/..%2f..%2fclassact-secret.txt', '/..%5cclassact-secret.txt', '/%00']) {
    const response = await get(`classact://app${attempt}`);
    assert.notEqual(await response.text(), 'secret', attempt);
  }
  assert.equal(resolveStaticPath(root, '/%E0%A4%A'), null, 'malformed encoding');
  assert.equal(resolveStaticPath(root, '/a\\..\\b'), null);
  assert.equal(resolveStaticPath(root, '/../../etc/passwd')?.startsWith(root), true, 'dot segments stay inside');
});

test('CourtListener requests run server.mjs\'s handler with the saved token', async () => {
  const seen = [];
  const recap = createRecapHandler({
    getToken: async () => 'saved-token',
    handleRecapRequest: async (request, response) => {
      seen.push({ method: request.method, url: request.url, token: request.headers['x-classact-courtlistener-token'], body: request.body });
      if (request.url.startsWith('/api/recap/none')) return false;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"a":');
      response.end('1}');
      return true;
    },
  });
  const recapHandler = createAppProtocolHandler({ root, host: 'app', recap });
  let response = await recapHandler(new Request('classact://app/api/recap/search?q=overtime', { headers: { 'x-classact-courtlistener-token': 'from-page' } }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { a: 1 });
  assert.deepEqual(seen[0], { method: 'GET', url: '/api/recap/search?q=overtime', token: 'saved-token', body: undefined });
  response = await recapHandler(new Request('classact://app/api/recap/citation-lookup', { method: 'POST', body: '{"text":"1 U.S. 1"}', headers: { 'content-type': 'application/json' } }));
  assert.equal(seen[1].body, '{"text":"1 U.S. 1"}');
  assert.equal((await recapHandler(new Request('classact://app/api/recap/none'))).status, 404);
});

test('the real handler answers a bad request without the network', async () => {
  const recap = createRecapHandler({ handleRecapRequest });
  const response = await recap(new Request('classact://app/api/recap/search?q='));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Search terms/);
  const document = await recap(new Request('classact://app/api/recap/document?id=1&path=../../etc/passwd'));
  assert.equal(document.status, 400);
});
