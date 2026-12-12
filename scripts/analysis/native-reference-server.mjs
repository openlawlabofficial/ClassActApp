/**
 * Reference implementation of the native local engine protocol
 * (docs/analysis/native-engine.md), wrapping the same executor the browser
 * worker runs. It exists to pin down the protocol and to test the native
 * client; a production native engine (e.g. Python with scikit-learn,
 * mlxtend and native DuckDB) implements the same endpoints.
 *
 * Listens on 127.0.0.1 only. Usage: node scripts/analysis/native-reference-server.mjs [port]
 */
import http from 'node:http';
import { createExecutor } from '../../lib/analysis/runtime/executor.js';
import { serializeError } from '../../lib/analysis/core/errors.js';
import { loadDuckDbNode } from '../../lib/analysis/studio/duckdb.js';

export function createNativeReferenceServer({ executor = createExecutor({ backendName: 'native-reference', duckdbLoader: loadDuckDbNode }) } = {}) {
  const jobs = new Map();
  let counter = 0;
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': 'null' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (error) {
        reject(error);
      }
    });
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] !== 'v1') return send(res, 404, { error: { code: 'not_found', message: 'Unknown endpoint' } });
      if (parts[1] === 'capabilities' && req.method === 'GET') return send(res, 200, executor.describe());
      if (parts[1] === 'datasets' && parts[2] && req.method === 'PUT') return send(res, 200, executor.loadDataset(await readBody(req)));
      if (parts[1] === 'datasets' && parts[2] && req.method === 'DELETE') {
        executor.unloadDataset(decodeURIComponent(parts[2]));
        return send(res, 200, { ok: true });
      }
      if (parts[1] === 'cache' && req.method === 'DELETE') {
        executor.clearCache();
        return send(res, 200, { ok: true });
      }
      if (parts[1] === 'jobs' && !parts[2] && req.method === 'POST') {
        const request = await readBody(req);
        const jobId = `job-${(counter += 1)}`;
        const job = { status: 'running', progress: null, signal: { aborted: false } };
        jobs.set(jobId, job);
        executor.execute(request, { signal: job.signal, onProgress: (p) => { job.progress = p; } })
          .then((result) => { job.status = 'done'; job.result = result; })
          .catch((error) => { job.status = error.code === 'cancelled' ? 'cancelled' : 'error'; job.error = serializeError(error); });
        return send(res, 202, { jobId });
      }
      if (parts[1] === 'jobs' && parts[2]) {
        const job = jobs.get(parts[2]);
        if (!job) return send(res, 404, { error: { code: 'not_found', message: 'Unknown job' } });
        if (req.method === 'DELETE') {
          job.signal.aborted = true;
          return send(res, 200, { ok: true });
        }
        const { signal, ...status } = job;
        if (job.status !== 'running') jobs.delete(parts[2]);
        return send(res, 200, status);
      }
      return send(res, 404, { error: { code: 'not_found', message: 'Unknown endpoint' } });
    } catch (error) {
      return send(res, error.code === 'invalid_request' ? 400 : 500, { error: serializeError(error) });
    }
  });
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 8765);
  createNativeReferenceServer().listen(port, '127.0.0.1', () => {
    console.log(`ClassAct native reference engine on http://127.0.0.1:${port}/v1`);
  });
}
