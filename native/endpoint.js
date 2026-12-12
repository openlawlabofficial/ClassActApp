/**
 * The local WebSocket endpoint the app uses to reach the collaboration
 * runtime when it is not running inside the desktop app: the development
 * server and `npm start` attach it to their own HTTP server, so it is
 * same-origin for the page (and allowed by its Content Security Policy).
 *
 * Only pages from the server's own loopback origin may connect: browsers
 * always send an Origin header with WebSocket handshakes, so another website
 * open in the same browser is refused, and connections from other computers
 * are refused even if the server listens on the network.
 */
import { WebSocketServer } from 'ws';
import { dispatch, forwardEvents, serializeError } from './rpc.js';

export const ENDPOINT_PATH = '/__classact/native';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function loopbackAddress(address = '') {
  return address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');
}

/**
 * The page must come from this server, the connection from this computer,
 * and the host name must be a loopback name (so a website that points its
 * own domain at 127.0.0.1, "DNS rebinding", is refused too).
 * CLASSACT_ENDPOINT_HOSTS adds host names for unusual local setups.
 */
function allowed(request) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host || !loopbackAddress(request.socket?.remoteAddress)) return false;
  try {
    const url = new URL(origin);
    const extra = new Set(String(process.env.CLASSACT_ENDPOINT_HOSTS || '').split(',').map((entry) => entry.trim()).filter(Boolean));
    return url.host === host && ['http:', 'https:'].includes(url.protocol) && (LOOPBACK_HOSTS.has(url.hostname) || extra.has(url.hostname));
  } catch {
    return false;
  }
}

export function attachNativeEndpoint(server, getHost, { log = () => {} } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 * 1024 });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== ENDPOINT_PATH) return;
    if (!allowed(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  });

  wss.on('connection', async (ws) => {
    let host;
    try {
      host = await getHost();
    } catch (error) {
      log('collaboration runtime unavailable', error);
      ws.close(1011, 'runtime unavailable');
      return;
    }
    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const stop = forwardEvents(host, (event, data) => send({ event, data }));
    ws.on('close', stop);
    ws.on('message', async (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!message || typeof message.method !== 'string') return;
      try {
        const result = await dispatch(host, message.method, message.params);
        send({ id: message.id, result: result === undefined ? null : result });
      } catch (error) {
        if (!error?.code) log('request failed', message.method, error);
        send({ id: message.id, error: serializeError(error) });
      }
    });
    send({ event: 'ready', data: host.info() });
  });
  return wss;
}

let shared = null;

/**
 * CLASSACT_DHT_BOOTSTRAP=host:port[,host:port] points the runtime at a
 * private discovery network (for tests and closed networks) instead of the
 * public one; CLASSACT_DHT_HOST sets the address it binds to.
 */
async function swarmFactoryFromEnv() {
  const bootstrap = process.env.CLASSACT_DHT_BOOTSTRAP;
  if (!bootstrap) return undefined;
  const [{ default: Hyperswarm }, { default: DHT }] = await Promise.all([import('hyperswarm'), import('hyperdht')]);
  const nodes = bootstrap.split(',').map((entry) => {
    const [host, port] = entry.trim().split(':');
    return { host, port: Number(port) };
  });
  const host = process.env.CLASSACT_DHT_HOST || undefined;
  return (keyPair) => new Hyperswarm({ keyPair, dht: new DHT({ bootstrap: nodes, ...(host ? { host } : {}) }) });
}

/**
 * One runtime per process, created on first use. Returns null (and the app
 * shows collaboration as unavailable) if the native modules are missing.
 */
export function lazyHost({ dataDir, log = () => {} }) {
  return async () => {
    if (!shared) {
      shared = (async () => {
        const { CollabHost } = await import('./host.js');
        const host = new CollabHost({ dataDir, log, resume: true, swarmFactory: await swarmFactoryFromEnv() });
        await host.ready();
        const stop = () => host.shutdown().finally(() => process.exit(0));
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        return host;
      })();
      shared.catch(() => { shared = null; });
    }
    return shared;
  };
}
