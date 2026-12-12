// The page's bridge over the desktop preload API (lib/collab-client/bridge.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridge } from '../../lib/collab-client/bridge.js';

function fakeNative() {
  const native = {
    listener: null,
    requests: [],
    reconnects: 0,
    reply: { ok: true, result: { memberId: 'abc' } },
    request(method, params) {
      native.requests.push([method, params]);
      return Promise.resolve(native.reply);
    },
    subscribe(listener) {
      native.listener = listener;
      return () => { native.listener = null; };
    },
    reconnect() { native.reconnects += 1; },
  };
  return native;
}

test('uses the preload API, and follows the runtime\'s state', async (t) => {
  const native = fakeNative();
  globalThis.classactNative = native;
  t.after(() => { delete globalThis.classactNative; });
  const bridge = createBridge({ WebSocketImpl: null, location: null });
  const seen = [];
  bridge.on('connection', (state) => seen.push(['connection', state]));
  bridge.on('ready', (info) => seen.push(['ready', info]));
  bridge.on('status', (status) => seen.push(['status', status]));

  assert.equal(bridge.state, 'connecting');
  await assert.rejects(bridge.request('runtime.info'), (error) => error.code === 'runtime-unavailable');
  native.listener('ready', { memberId: 'abc', active: null });
  assert.equal(bridge.state, 'ready');
  assert.deepEqual(await bridge.request('runtime.info'), { memberId: 'abc' });
  assert.deepEqual(native.requests, [['runtime.info', {}]]);

  native.reply = { ok: false, error: { code: 'wrong-password', message: 'The password is not right.' } };
  await assert.rejects(bridge.request('workspace.join', { name: 'x', password: 'y' }), (error) => error.code === 'wrong-password' && /password/.test(error.message));

  native.listener('status', { state: 'ok' });
  native.listener('connection', 'lost');
  assert.equal(bridge.state, 'lost');
  bridge.reconnect();
  assert.equal(native.reconnects, 1);
  native.listener('ready', { memberId: 'abc', active: 'w1' });
  assert.deepEqual(seen, [
    ['connection', 'ready'],
    ['ready', { memberId: 'abc', active: null }],
    ['status', { state: 'ok' }],
    ['connection', 'lost'],
    ['connection', 'ready'],
    ['ready', { memberId: 'abc', active: 'w1' }],
  ]);
});
