/**
 * The main process's IPC surface — the other side of desktop/preload.cjs.
 * Every message is checked: it must come from the main frame of one of the
 * app's own windows, showing the app's own origin. Collaboration requests
 * must name a method the runtime offers (native/rpc.js METHODS, as reported
 * by the backend); credentials are limited to the names in credentials.mjs
 * and can be saved, removed or checked, never read.
 */
import { ipcMain } from 'electron';

export const CHANNELS = {
  request: 'classact:native:request',
  subscribe: 'classact:native:subscribe',
  reconnect: 'classact:native:reconnect',
  event: 'classact:native:event',
  credentials: 'classact:credentials',
};

const METHOD_PATTERN = /^[a-z]+\.[A-Za-z]+$/;
const failure = (code, message) => ({ ok: false, error: { code, message } });

export function registerIpc({ backend, credentials, isTrustedSender, log = () => {} }) {
  const subscribers = new Set();

  const send = (contents, name, data) => {
    if (!contents.isDestroyed()) contents.send(CHANNELS.event, name, data);
  };
  const broadcast = (name, data) => {
    for (const contents of subscribers) send(contents, name, data);
  };

  /** What a page that has just subscribed (or reloaded) needs to know. */
  function current(contents) {
    if (backend.state === 'ready') send(contents, 'ready', backend.info);
    else if (backend.state === 'starting' && !backend.info) send(contents, 'connection', 'connecting');
    else send(contents, 'connection', 'lost');
  }

  backend.on('event', (name, data) => broadcast(name, data));
  backend.on('state', (state) => {
    if (state === 'lost' || state === 'failed') broadcast('connection', 'lost');
  });

  const refuse = (event, what) => {
    log(`refused ${what} from ${event.senderFrame?.url || 'an unknown frame'}`);
  };

  ipcMain.handle(CHANNELS.request, async (event, method, params) => {
    if (!isTrustedSender(event)) {
      refuse(event, 'a collaboration request');
      return failure('forbidden', 'This page may not use the collaboration service.');
    }
    if (typeof method !== 'string' || !METHOD_PATTERN.test(method)) return failure('unknown-method', 'Unknown request.');
    if (params !== null && typeof params !== 'object') return failure('invalid', 'Invalid request.');
    try {
      return { ok: true, result: await backend.request(method, params || {}) };
    } catch (error) {
      return failure(error?.code || 'failed', error?.message || 'Something went wrong.');
    }
  });

  ipcMain.on(CHANNELS.subscribe, (event) => {
    if (!isTrustedSender(event)) return refuse(event, 'a subscription');
    const contents = event.sender;
    if (!subscribers.has(contents)) {
      subscribers.add(contents);
      contents.once('destroyed', () => subscribers.delete(contents));
    }
    current(contents);
  });

  ipcMain.on(CHANNELS.reconnect, (event) => {
    if (!isTrustedSender(event)) return refuse(event, 'a reconnection');
    backend.reconnect();
  });

  ipcMain.handle(CHANNELS.credentials, async (event, action, name, value) => {
    if (!isTrustedSender(event)) {
      refuse(event, 'a credential request');
      return failure('forbidden', 'This page may not change credentials.');
    }
    try {
      if (action === 'status') return { ok: true, result: await credentials.status(name) };
      if (action === 'save') return { ok: true, result: await credentials.save(name, value) };
      if (action === 'remove') return { ok: true, result: await credentials.remove(name) };
      return failure('invalid', 'Unknown credential action.');
    } catch (error) {
      return failure('failed', error?.message || 'The credential could not be changed.');
    }
  });

  return { broadcast };
}
