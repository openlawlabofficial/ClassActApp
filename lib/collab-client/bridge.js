/**
 * The app's connection to the collaboration runtime on this device.
 *
 * In the desktop app the preload script exposes `window.classactNative`
 * (desktop/preload.cjs): request(method, params) resolves to
 * { ok, result } or { ok: false, error: { code, message } }, and
 * subscribe(listener) delivers the runtime's events, including `ready`
 * (with the runtime's info) and `connection` ('connecting' or 'lost').
 * With `npm run dev:collab` the runtime answers on a same-origin WebSocket
 * instead. In a plain browser deployment (such as the Vercel test site)
 * there is no runtime; the bridge reports `unavailable` and ClassAct works
 * on its own.
 */
const ENDPOINT_PATH = '/__classact/native';
const RETRY_MS = [1000, 2000, 5000, 10000, 30000];

function addListener(listeners, event, listener) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(listener);
  return () => listeners.get(event).delete(listener);
}

/** The desktop app's preload bridge: same events and states as the WebSocket. */
function nativeBridge(native, { emit, setState, listeners, getState }) {
  native.subscribe?.((event, data) => {
    if (event === 'ready') {
      setState('ready');
      emit('ready', data);
      return;
    }
    if (event === 'connection') {
      setState(data === 'ready' ? 'ready' : data === 'connecting' ? 'connecting' : 'lost');
      return;
    }
    emit(event, data);
  });
  return {
    get state() { return getState(); },
    async request(method, params = {}) {
      if (getState() !== 'ready') {
        throw Object.assign(new Error('The collaboration service is not available on this device.'), { code: 'runtime-unavailable' });
      }
      const reply = await native.request(method, params);
      if (reply && reply.ok) return reply.result;
      const error = reply?.error || {};
      throw Object.assign(new Error(error.message || 'Something went wrong.'), { code: error.code || 'failed' });
    },
    on: (event, listener) => addListener(listeners, event, listener),
    reconnect() {
      if (getState() !== 'ready') native.reconnect?.();
    },
    close() {},
  };
}

export function createBridge({ WebSocketImpl = globalThis.WebSocket, location = globalThis.location } = {}) {
  const listeners = new Map();
  const pending = new Map();
  let socket = null;
  let nextId = 1;
  let state = 'connecting';
  let attempts = 0;
  let everConnected = false;
  let retryTimer = null;

  const emit = (event, data) => {
    for (const listener of listeners.get(event) || []) {
      try {
        listener(data);
      } catch (error) {
        console.error('Collaboration listener failed.', error);
      }
    }
  };
  const setState = (next) => {
    if (state === next) return;
    state = next;
    emit('connection', state);
  };

  const native = globalThis.classactNative;
  if (native && typeof native.request === 'function') return nativeBridge(native, { emit, setState, listeners, getState: () => state });

  function connect() {
    clearTimeout(retryTimer);
    if (!WebSocketImpl || !location?.host) {
      setState('unavailable');
      return;
    }
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${ENDPOINT_PATH}`;
    let opened = false;
    try {
      socket = new WebSocketImpl(url);
    } catch {
      setState('unavailable');
      return;
    }
    socket.addEventListener('open', () => {
      opened = true;
      everConnected = true;
      attempts = 0;
    });
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.event === 'ready') {
        setState('ready');
        emit('ready', message.data);
        return;
      }
      if (message.event) {
        emit(message.event, message.data);
        return;
      }
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
      else request.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      socket = null;
      for (const request of pending.values()) request.reject(Object.assign(new Error('The collaboration service on this device stopped responding.'), { code: 'runtime-lost' }));
      pending.clear();
      // Never reached: there is no runtime here. Reached before: it was lost.
      setState(everConnected || opened ? 'lost' : 'unavailable');
      attempts += 1;
      // Where there is no runtime (a plain web deployment), stop asking after
      // a couple of tries; opening the workspace panel asks again.
      if (!everConnected && attempts >= 2) return;
      retryTimer = setTimeout(connect, RETRY_MS[Math.min(attempts - 1, RETRY_MS.length - 1)]);
    });
  }

  connect();

  return {
    get state() { return state; },
    request(method, params = {}) {
      if (!socket || socket.readyState !== 1 || state !== 'ready') {
        return Promise.reject(Object.assign(new Error('The collaboration service is not available on this device.'), { code: 'runtime-unavailable' }));
      }
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(listener);
      return () => listeners.get(event).delete(listener);
    },
    reconnect() {
      if (!socket) {
        attempts = 0;
        connect();
      }
    },
    close() {
      clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
