// The local endpoint: same-origin pages get the runtime; other origins are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import { attachNativeEndpoint, lazyHost, ENDPOINT_PATH } from '../../native/endpoint.js';

test('the endpoint answers same-origin pages and refuses others', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-endpoint-'));
  const server = http.createServer((request, response) => response.end('ok'));
  attachNativeEndpoint(server, lazyHost({ dataDir }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  const connect = (origin) => new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${ENDPOINT_PATH}`, { headers: origin ? { Origin: origin } : {} });
    socket.once('open', () => resolve(socket));
    socket.once('unexpected-response', (_request, response) => reject(Object.assign(new Error('refused'), { status: response.statusCode })));
    socket.once('error', reject);
  });

  await assert.rejects(connect('http://evil.example'), (error) => error.status === 403);
  await assert.rejects(connect(null), (error) => error.status === 403);
  // DNS rebinding: a foreign host name pointed at this computer.
  const rebinding = new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${ENDPOINT_PATH}`, { headers: { Origin: `http://attacker.example:${port}`, Host: `attacker.example:${port}` } });
    socket.once('open', () => reject(new Error('accepted')));
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode));
    socket.once('error', () => resolve('refused'));
  });
  assert.ok([403, 'refused'].includes(await rebinding));

  const socket = await connect(`http://127.0.0.1:${port}`);
  const messages = [];
  socket.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  const waitFor = async (predicate) => {
    for (let index = 0; index < 100; index += 1) {
      const found = messages.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('no message');
  };
  const ready = await waitFor((message) => message.event === 'ready');
  assert.match(ready.data.memberId, /^[0-9a-f]{64}$/);
  socket.send(JSON.stringify({ id: 1, method: 'identity.setDisplayName', params: { name: 'Tester' } }));
  const reply = await waitFor((message) => message.id === 1);
  assert.equal(reply.result.displayName, 'Tester');
  socket.send(JSON.stringify({ id: 2, method: 'workspace.info' }));
  const error = await waitFor((message) => message.id === 2);
  assert.equal(error.error.code, 'no-workspace');
  socket.send(JSON.stringify({ id: 3, method: 'nope' }));
  assert.equal((await waitFor((message) => message.id === 3)).error.code, 'unknown-method');
  socket.close();
});
