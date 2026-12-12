/**
 * The desktop app's local backend: a Node.js utility process (Electron
 * utilityProcess) that runs the collaboration runtime (native/host.js) —
 * Hyperswarm networking, the encrypted Corestore on disk and the
 * cryptography — away from both the page and the main process. A crash or
 * a long sync here never freezes the window; the main process restarts it.
 *
 * It talks only to the main process, over its parent port:
 *
 *   main → backend   { type: 'request', id, method, params }
 *                    { type: 'protector-result', id, ok, data | error }
 *                    { type: 'shutdown' }
 *   backend → main   { type: 'hello', methods, info }      runtime ready
 *                    { type: 'fatal', error }              could not start
 *                    { type: 'response', id, ok, result | error }
 *                    { type: 'event', event, data }        native/rpc.js EVENTS
 *                    { type: 'protector', id, op, data }   encrypt/decrypt the
 *                                                          device key with the
 *                                                          OS credential store
 *
 * Requests are the same allowlisted methods as the development WebSocket
 * endpoint (native/rpc.js METHODS); anything else is refused.
 */
const port = process.parentPort;
const dataDir = process.env.CLASSACT_RUNTIME_DIR;
const useProtector = process.env.CLASSACT_RUNTIME_PROTECTOR === 'os';
const log = (...args) => console.log('[collaboration]', ...args);

let host = null;
let stopping = false;
const protectorCalls = new Map();
let nextProtectorId = 1;

function send(message) {
  try {
    port.postMessage(message);
  } catch (error) {
    console.error('Could not reach the main process.', error);
  }
}

function serializeError(error) {
  return { code: error?.code || 'failed', message: error?.message || 'Something went wrong.' };
}

/** The device key is sealed by the main process (safeStorage lives there). */
function protectorCall(op, data) {
  const id = nextProtectorId++;
  return new Promise((resolve, reject) => {
    protectorCalls.set(id, { resolve, reject });
    send({ type: 'protector', id, op, data: new Uint8Array(data) });
  });
}

const protector = useProtector ? {
  encrypt: (bytes) => protectorCall('encrypt', bytes),
  decrypt: (bytes) => protectorCall('decrypt', bytes),
} : null;

async function swarmFactory() {
  const bootstrap = process.env.CLASSACT_DHT_BOOTSTRAP;
  if (!bootstrap) return undefined;
  const [{ default: Hyperswarm }, { default: DHT }] = await Promise.all([import('hyperswarm'), import('hyperdht')]);
  const nodes = bootstrap.split(',').map((entry) => {
    const index = entry.lastIndexOf(':');
    return { host: entry.slice(0, index), port: Number(entry.slice(index + 1)) };
  });
  const bindHost = process.env.CLASSACT_DHT_HOST || undefined;
  log(`using the private discovery network at ${bootstrap}`);
  return (keyPair) => new Hyperswarm({ keyPair, dht: new DHT({ bootstrap: nodes, ...(bindHost ? { host: bindHost } : {}) }) });
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  const timer = setTimeout(() => process.exit(0), 8000);
  try {
    await host?.shutdown();
  } catch (error) {
    console.error('Shutdown failed.', error);
  }
  clearTimeout(timer);
  process.exit(0);
}

async function start() {
  if (!dataDir) throw Object.assign(new Error('No data folder was given to the collaboration runtime.'), { code: 'misconfigured' });
  const [{ CollabHost }, { METHODS, EVENTS, dispatch }] = await Promise.all([import('../native/host.js'), import('../native/rpc.js')]);

  port.on('message', async ({ data: message }) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'shutdown') return shutdown();
    if (message.type === 'protector-result') {
      const call = protectorCalls.get(message.id);
      if (!call) return;
      protectorCalls.delete(message.id);
      if (message.ok) call.resolve(Buffer.from(message.data));
      else call.reject(Object.assign(new Error(message.error?.message || 'The credential store refused.'), { code: message.error?.code }));
      return;
    }
    if (message.type !== 'request') return;
    if (!host) {
      send({ type: 'response', id: message.id, ok: false, error: { code: 'runtime-unavailable', message: 'The collaboration service is still starting.' } });
      return;
    }
    try {
      const result = await dispatch(host, String(message.method), message.params || {});
      send({ type: 'response', id: message.id, ok: true, result: result === undefined ? null : result });
    } catch (error) {
      if (!error?.code) console.error('request failed', message.method, error);
      send({ type: 'response', id: message.id, ok: false, error: serializeError(error) });
    }
  });

  const runtime = new CollabHost({ dataDir, protector, resume: true, swarmFactory: await swarmFactory(), log });
  await runtime.ready();
  host = runtime;
  for (const event of EVENTS) host.on(event, (data) => send({ type: 'event', event, data }));
  send({ type: 'hello', methods: Object.keys(METHODS), info: host.info() });
}

// After an uncaught exception the runtime's state is unknown: stop, and let
// the main process start it again (the page then catches up as after any
// lost connection).
process.on('uncaughtException', (error) => {
  console.error('Uncaught error in the collaboration runtime.', error);
  process.exit(70);
});
process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection in the collaboration runtime.', error);
});

start().catch((error) => {
  console.error('The collaboration runtime could not start.', error);
  send({ type: 'fatal', error: serializeError(error) });
  // Stay alive briefly so the main process receives the message.
  setTimeout(() => process.exit(1), 500);
});
