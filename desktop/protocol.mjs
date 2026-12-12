/**
 * The app's own origin, classact://app, served from the files bundled
 * inside the application (the Vite build in dist/). Nothing is fetched from
 * a web server: the app opens with no network connection.
 *
 * /api/recap/* is the one dynamic path. It runs the same CourtListener
 * proxy as `npm start` (server.mjs), here in the main process, and adds the
 * CourtListener token from the operating system's credential store, so the
 * page never holds it.
 *
 * Plain functions over the Fetch API's Request and Response, with no
 * Electron imports, so they can be tested with Node alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
};

function textResponse(status, text) {
  return new Response(text, { status, headers: { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/**
 * The file a path names inside `root`, or null if it would leave it.
 * Decoding happens once; encoded separators and dot segments are refused.
 */
export function resolveStaticPath(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const resolved = path.resolve(root, `.${path.posix.normalize(decoded)}`);
  const base = path.resolve(root);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Serves the bundled app. Like `npm start`: unknown paths without an extension get index.html; missing files 404. */
export function serveStatic(root, pathname, method = 'GET') {
  const file = resolveStaticPath(root, pathname);
  if (!file) return textResponse(400, 'Bad request');
  let target = file;
  if (!isFile(target)) {
    if (path.extname(pathname)) return textResponse(404, 'Not found');
    target = path.join(root, 'index.html');
    if (!isFile(target)) return textResponse(404, 'Not found');
  }
  const headers = {
    ...BASE_HEADERS,
    'content-type': MIME_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream',
    'content-length': String(fs.statSync(target).size),
    // Everything is local and changes only with an app update.
    'cache-control': 'no-cache',
  };
  if (method === 'HEAD') return new Response(null, { status: 200, headers });
  return new Response(Readable.toWeb(fs.createReadStream(target)), { status: 200, headers });
}

/**
 * Runs server.mjs's Node-style handler (`handleRecapRequest(req, res)`)
 * for a Fetch API Request, so the desktop app and `npm start` share one
 * implementation. `getToken` returns the saved CourtListener token, or null.
 */
export function createRecapHandler({ handleRecapRequest, getToken = async () => null, log = () => {} }) {
  return async function recap(request) {
    const url = new URL(request.url);
    const headers = {};
    request.headers.forEach((value, name) => { headers[name.toLowerCase()] = value; });
    headers.host = url.host;
    // The saved token wins; the page sends none in the desktop app.
    const token = await getToken().catch((error) => {
      log('could not read the CourtListener token', error);
      return null;
    });
    if (token) headers['x-classact-courtlistener-token'] = token;
    const body = request.method === 'POST' ? await request.text() : undefined;
    const nodeRequest = Readable.from(body ? [Buffer.from(body)] : []);
    Object.assign(nodeRequest, { method: request.method, url: url.pathname + url.search, headers, body });

    return new Promise((resolve, reject) => {
      let controller;
      let settled = false;
      const stream = new ReadableStream({ start(c) { controller = c; } });
      const response = {
        statusCode: 200,
        headers: {},
        headersSent: false,
        setHeader(name, value) { this.headers[name.toLowerCase()] = String(value); },
        writeHead(status, extra = {}) {
          this.statusCode = status;
          for (const [name, value] of Object.entries(extra)) this.setHeader(name, value);
          this.headersSent = true;
          if (!settled) {
            settled = true;
            resolve(new Response(status === 204 || status === 304 ? null : stream, { status, headers: { ...BASE_HEADERS, ...this.headers } }));
          }
          return this;
        },
        write(chunk) {
          if (!this.headersSent) this.writeHead(this.statusCode);
          controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : new Uint8Array(chunk));
          return true;
        },
        end(chunk) {
          if (!this.headersSent) this.writeHead(this.statusCode);
          if (chunk !== undefined && chunk !== null) controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : new Uint8Array(chunk));
          try { controller.close(); } catch { /* Already closed. */ }
          return this;
        },
      };
      Promise.resolve(handleRecapRequest(nodeRequest, response)).then((handled) => {
        if (handled === false && !settled) {
          settled = true;
          resolve(textResponse(404, 'Not found'));
        }
      }, (error) => {
        log('CourtListener request failed', error);
        if (!settled) {
          settled = true;
          reject(error);
        } else {
          try { controller.error(error); } catch { /* Already closed. */ }
        }
      });
    });
  };
}

/**
 * The classact:// protocol handler: GET/HEAD for the bundled files,
 * anything under /api/recap/ for CourtListener.
 */
export function createAppProtocolHandler({ root, host, recap }) {
  return async function handle(request) {
    const url = new URL(request.url);
    if (url.host !== host) return textResponse(404, 'Not found');
    if (url.pathname.startsWith('/api/recap/')) {
      if (!recap) return textResponse(404, 'Not found');
      try {
        return await recap(request);
      } catch {
        return new Response(JSON.stringify({ error: 'Unable to reach CourtListener.' }), { status: 502, headers: { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8' } });
      }
    }
    if (url.pathname.startsWith('/api/')) return textResponse(404, 'Not found');
    if (request.method !== 'GET' && request.method !== 'HEAD') return textResponse(405, 'Method not allowed');
    return serveStatic(root, url.pathname, request.method);
  };
}
