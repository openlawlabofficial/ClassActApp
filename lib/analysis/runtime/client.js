/**
 * The analysis engine client: the stable interface the Data Studio, Explore
 * and Class Cohesion screens call. It hides where computation happens:
 *
 *   worker   a dedicated Web Worker on this device (default in browsers)
 *   inline   the same executor on the calling thread (tests, Node, fallback)
 *   native   a local native engine over HTTP on this machine (future: Python
 *            with scikit-learn, mlxtend, hdbscan; native DuckDB) speaking the
 *            same protocol (docs/analysis/native-engine.md)
 *
 * Nothing is ever sent to ClassAct's hosting servers: native endpoints must
 * be loopback addresses.
 *
 *   const engine = createAnalysisEngine();
 *   await engine.loadDataset(dataset);
 *   const feed = await engine.discover({ dataset: dataset.id }, { onProgress, signal });
 */
import { AnalysisError, CancelledError, ValidationError, deserializeError } from '../core/errors.js';
import { createExecutor } from './executor.js';

let jobCounter = 0;
const nextId = () => `job-${Date.now().toString(36)}-${(jobCounter += 1)}`;

/** Inline backend: runs the executor on the calling thread. */
export function createInlineBackend(options = {}) {
  const executor = options.executor || createExecutor({ backendName: options.backendName || 'inline', duckdbLoader: options.duckdbLoader });
  return {
    name: executor.backendName,
    ready: Promise.resolve(),
    describe: async () => executor.describe(),
    loadDataset: async (dataset) => executor.loadDataset(dataset),
    unloadDataset: async (id) => executor.unloadDataset(id),
    clearCache: async () => executor.clearCache(),
    run(request, { onProgress, signal } = {}) {
      const control = { aborted: Boolean(signal?.aborted) };
      const onAbort = () => { control.aborted = true; };
      signal?.addEventListener?.('abort', onAbort, { once: true });
      return executor.execute(request, { onProgress, signal: control }).finally(() => signal?.removeEventListener?.('abort', onAbort));
    },
    dispose() {},
  };
}

/**
 * Web Worker backend with cooperative cancellation and a hard-cancel
 * fallback: if the worker does not stop within `cancelGraceMs` (e.g. it is
 * inside a long synchronous computation), it is terminated and restarted,
 * and datasets are re-sent on the next request.
 */
export function createWorkerBackend({ createWorker, cancelGraceMs = 400 } = {}) {
  if (typeof createWorker !== 'function') throw new ValidationError('createWorkerBackend needs a createWorker() function.');
  let worker = null;
  let ready = null;
  const pending = new Map();
  const datasets = new Map();
  const loadedInWorker = new Set();
  const crossOriginIsolated = typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function';

  const start = () => {
    worker = createWorker();
    loadedInWorker.clear();
    ready = new Promise((resolve, reject) => {
      const onFirst = (event) => {
        if (event.data?.type === 'ready') {
          worker.removeEventListener('message', onFirst);
          resolve();
        }
      };
      worker.addEventListener('message', onFirst);
      worker.addEventListener('error', (event) => reject(new AnalysisError('worker_failed', event.message || 'The analysis worker failed to start.')), { once: true });
    });
    worker.addEventListener('message', (event) => {
      const message = event.data || {};
      const entry = pending.get(message.id);
      if (!entry) return;
      if (message.type === 'progress') {
        entry.onProgress?.(message.progress);
        return;
      }
      pending.delete(message.id);
      clearTimeout(entry.hardCancelTimer);
      if (message.type === 'error') entry.reject(deserializeError(message.error));
      else entry.resolve(message.result);
    });
    worker.addEventListener('error', (event) => {
      const error = new AnalysisError('worker_failed', event.message || 'The analysis worker stopped unexpectedly.');
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
    });
  };

  const call = (type, payload = {}, extra = {}) => {
    const id = extra.id || nextId();
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress: extra.onProgress });
      worker.postMessage({ type, id, ...payload });
    });
  };

  const restart = (reason) => {
    worker.terminate();
    for (const entry of pending.values()) entry.reject(reason);
    pending.clear();
    start();
  };

  const ensureDataset = async (id) => {
    if (loadedInWorker.has(id)) return;
    const dataset = datasets.get(id);
    if (!dataset) throw new AnalysisError('dataset_not_loaded', `Dataset “${id}” has not been loaded.`);
    await call('load-dataset', { dataset });
    loadedInWorker.add(id);
  };

  start();
  return {
    name: 'browser-worker',
    get ready() {
      return ready;
    },
    async describe() {
      await ready;
      return call('describe');
    },
    async loadDataset(dataset) {
      datasets.set(dataset.id, dataset);
      loadedInWorker.delete(dataset.id);
      await ready;
      const result = await call('load-dataset', { dataset });
      loadedInWorker.add(dataset.id);
      return result;
    },
    async unloadDataset(id) {
      datasets.delete(id);
      loadedInWorker.delete(id);
      await ready;
      return call('unload-dataset', { datasetId: id });
    },
    async clearCache() {
      await ready;
      return call('clear-cache');
    },
    async run(request, { onProgress, signal } = {}) {
      if (signal?.aborted) throw new CancelledError();
      await ready;
      await ensureDataset(request.dataset);
      const id = nextId();
      const cancelFlag = crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
      const promise = call('run', { request, cancelFlag }, { id, onProgress });
      const onAbort = () => {
        const entry = pending.get(id);
        if (!entry) return;
        if (cancelFlag) Atomics.store(cancelFlag, 0, 1);
        worker.postMessage({ type: 'cancel', id: nextId(), jobId: id });
        entry.hardCancelTimer = setTimeout(() => {
          if (!pending.has(id)) return;
          // The job did not stop in time: terminate and restart the worker.
          const others = [...pending.keys()].filter((k) => k !== id);
          pending.get(id).reject(new CancelledError('The analysis was stopped.'));
          pending.delete(id);
          restart(new AnalysisError('worker_restarted', others.length ? 'The analysis worker was restarted to stop a cancelled job; please retry.' : 'The analysis worker was restarted.'));
        }, cancelGraceMs);
      };
      signal?.addEventListener?.('abort', onAbort, { once: true });
      try {
        return await promise;
      } finally {
        signal?.removeEventListener?.('abort', onAbort);
      }
    },
    dispose() {
      worker?.terminate();
      for (const entry of pending.values()) entry.reject(new AnalysisError('disposed', 'The analysis engine was closed.'));
      pending.clear();
    },
  };
}

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/**
 * Native local engine over HTTP (loopback only). Protocol:
 *   GET    /v1/capabilities
 *   PUT    /v1/datasets/:id        body: dataset
 *   POST   /v1/jobs                body: request        → { jobId }
 *   GET    /v1/jobs/:jobId         → { status: 'running'|'done'|'error'|'cancelled', progress?, result?, error? }
 *   DELETE /v1/jobs/:jobId         cancel
 */
export function createNativeBackend({ url, fetchImpl = globalThis.fetch, pollMs = 250 } = {}) {
  if (!url || !LOOPBACK.test(url)) throw new ValidationError('The native engine must run on this device (a localhost URL).');
  const base = url.replace(/\/$/, '');
  const json = async (path, init = {}) => {
    const response = await fetchImpl(`${base}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw deserializeError(body.error || { code: 'native_error', message: `Native engine returned ${response.status}` });
    return body;
  };
  const versions = new Map();
  return {
    name: 'native',
    ready: Promise.resolve(),
    describe: () => json('/v1/capabilities'),
    async loadDataset(dataset) {
      const result = await json(`/v1/datasets/${encodeURIComponent(dataset.id)}`, { method: 'PUT', body: JSON.stringify(dataset) });
      versions.set(dataset.id, dataset.version);
      return result;
    },
    unloadDataset: (id) => json(`/v1/datasets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    clearCache: () => json('/v1/cache', { method: 'DELETE' }),
    async run(request, { onProgress, signal } = {}) {
      const { jobId } = await json('/v1/jobs', { method: 'POST', body: JSON.stringify(request) });
      let cancelled = false;
      const onAbort = () => {
        cancelled = true;
        json(`/v1/jobs/${jobId}`, { method: 'DELETE' }).catch(() => {});
      };
      signal?.addEventListener?.('abort', onAbort, { once: true });
      try {
        for (;;) {
          if (cancelled) throw new CancelledError();
          // eslint-disable-next-line no-await-in-loop
          const status = await json(`/v1/jobs/${jobId}`);
          if (status.progress) onProgress?.(status.progress);
          if (status.status === 'done') return status.result;
          if (status.status === 'error') throw deserializeError(status.error);
          if (status.status === 'cancelled') throw new CancelledError();
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
      } finally {
        signal?.removeEventListener?.('abort', onAbort);
      }
    },
    dispose() {},
  };
}

function defaultCreateWorker() {
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'classact-analysis' });
}

/**
 * @param {object} [options]
 * @param {'auto'|'worker'|'inline'|'native'} [options.backend='auto']
 * @param {() => Worker} [options.createWorker]
 * @param {string} [options.nativeUrl] - loopback URL of a native engine; tried first in 'auto' mode
 * @param {number} [options.cancelGraceMs]
 */
export function createAnalysisEngine(options = {}) {
  const mode = options.backend || 'auto';
  let backend;
  if (mode === 'inline') backend = createInlineBackend(options);
  else if (mode === 'native') backend = createNativeBackend({ url: options.nativeUrl, fetchImpl: options.fetchImpl });
  else if (mode === 'worker' || (mode === 'auto' && typeof Worker === 'function')) {
    backend = createWorkerBackend({ createWorker: options.createWorker || defaultCreateWorker, cancelGraceMs: options.cancelGraceMs });
  } else {
    backend = createInlineBackend(options);
  }

  const run = (request, runOptions = {}) => backend.run({ apiVersion: 1, ...request }, runOptions);

  return {
    get backend() {
      return backend.name;
    },
    ready: () => backend.ready,
    capabilities: () => backend.describe(),
    loadDataset: (dataset) => backend.loadDataset(dataset),
    unloadDataset: (id) => backend.unloadDataset(id),
    clearCache: () => backend.clearCache(),
    /** Runs any AnalysisRequest. */
    run,
    /** Field types, eligibility, summaries and data quality. */
    profile: (request, o) => run({ ...request, kind: 'dataset.profile' }, o),
    /** Explore feed. Pass params.history from the discovery history store to refresh. */
    discover: (request, o) => run({ ...request, kind: 'explore.discover' }, o),
    /** Re-evaluates one saved Explore finding on the current data. */
    recomputeFinding: (request, o) => run({ ...request, kind: 'explore.recompute' }, o),
    /** Class Cohesion report. */
    cohesion: (request, o) => run({ ...request, kind: 'cohesion.analyze' }, o),
    /** Bridging analysis for one participant (params.rowId). */
    bridge: (request, o) => run({ ...request, kind: 'cohesion.bridge' }, o),
    /** Data Studio analysis (params.analysis). */
    studio: (request, o) => run({ ...request, kind: 'studio.run' }, o),
    dispose: () => backend.dispose(),
  };
}
