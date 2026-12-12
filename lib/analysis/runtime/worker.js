/**
 * Web Worker entry point: all analytical computation runs here, off the
 * page's main thread, on the user's device.
 *
 * Messages in:  { type: 'describe' | 'load-dataset' | 'unload-dataset' | 'run' | 'cancel' | 'clear-cache', id, ... }
 * Messages out: { type: 'ready' } once, then { type: 'progress' | 'result' | 'error' | 'ack', id, ... }
 */
import { createExecutor } from './executor.js';
import { serializeError } from '../core/errors.js';

const executor = createExecutor({
  backendName: 'browser-worker',
  duckdbLoader: () => import('./duckdb-browser.js').then((m) => m.loadDuckDbBrowser()),
});
const jobs = new Map();

const post = (message) => self.postMessage(message);

self.onmessage = async (event) => {
  const message = event.data || {};
  const { type, id } = message;
  try {
    switch (type) {
      case 'describe':
        post({ type: 'ack', id, result: executor.describe() });
        break;
      case 'load-dataset':
        post({ type: 'ack', id, result: executor.loadDataset(message.dataset) });
        break;
      case 'unload-dataset':
        executor.unloadDataset(message.datasetId);
        post({ type: 'ack', id, result: true });
        break;
      case 'clear-cache':
        executor.clearCache();
        post({ type: 'ack', id, result: true });
        break;
      case 'cancel': {
        const job = jobs.get(message.jobId);
        if (job) job.aborted = true;
        post({ type: 'ack', id, result: Boolean(job) });
        break;
      }
      case 'run': {
        const signal = { aborted: false };
        jobs.set(id, signal);
        try {
          const result = await executor.execute(message.request, {
            signal,
            cancelFlag: message.cancelFlag,
            onProgress: (progress) => post({ type: 'progress', id, progress }),
          });
          post({ type: 'result', id, result });
        } finally {
          jobs.delete(id);
        }
        break;
      }
      default:
        post({ type: 'error', id, error: { code: 'invalid_message', message: `Unknown message type “${type}”.` } });
    }
  } catch (error) {
    post({ type: 'error', id, error: serializeError(error) });
  }
};

post({ type: 'ready' });
