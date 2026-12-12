/**
 * Execution context passed to every analytical routine: progress reporting,
 * cooperative cancellation, time budgets, seeded randomness and a record of
 * anything that made the result incomplete or approximate.
 *
 * Cancellation is cooperative. Synchronous inner loops call `check()`;
 * pipelines `await yieldNow()` between steps so a cancel message posted to a
 * worker can be processed. When the page is cross-origin isolated a
 * SharedArrayBuffer flag lets `check()` see a cancel immediately; otherwise
 * the client falls back to terminating the worker (see runtime/client.js).
 */
import { CancelledError } from './errors.js';
import { createRng } from './random.js';
import { resolveBudget } from './budget.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const yieldMacrotask = (() => {
  if (typeof setImmediate === 'function') return () => new Promise((resolve) => setImmediate(resolve));
  if (typeof MessageChannel === 'function') {
    return () => new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(0);
    });
  }
  return () => new Promise((resolve) => setTimeout(resolve, 0));
})();

export class ExecutionContext {
  /**
   * @param {object} [options]
   * @param {{aborted: boolean}} [options.signal]
   * @param {Int32Array} [options.cancelFlag] - shared flag; non-zero means cancelled
   * @param {(event: object) => void} [options.onProgress]
   * @param {string|object} [options.budget]
   * @param {string|number} [options.seed]
   */
  constructor(options = {}) {
    this.signal = options.signal || null;
    this.cancelFlag = options.cancelFlag || null;
    this.onProgress = options.onProgress || null;
    this.budget = resolveBudget(options.budget);
    this.seed = options.seed ?? 'classact';
    this.startedAt = now();
    this.deadline = this.startedAt + (this.budget.timeLimitMs ?? Infinity);
    this.cancelled = false;
    this.lastYield = this.startedAt;
    this.lastProgressAt = 0;
    this.completeness = {
      complete: true,
      approximate: false,
      sampled: null,
      truncated: [],
      notes: [],
    };
    this.warnings = [];
    this.algorithms = new Set();
    this.cache = options.cache || null;
    this._range = [0, 1];
    this._stage = '';
  }

  /** Marks the context cancelled; the next check() throws. */
  cancel() {
    this.cancelled = true;
  }

  get isCancelled() {
    return this.cancelled
      || Boolean(this.signal && this.signal.aborted)
      || Boolean(this.cancelFlag && Atomics.load(this.cancelFlag, 0) !== 0);
  }

  /** Throws CancelledError if cancelled. Cheap enough for inner loops. */
  check() {
    if (this.isCancelled) throw new CancelledError();
  }

  /**
   * Yields to the event loop when at least `minIntervalMs` has passed since
   * the last yield, so cancel messages and progress can be delivered.
   */
  async yieldNow(minIntervalMs = 30) {
    const t = now();
    if (t - this.lastYield >= minIntervalMs) {
      this.lastYield = t;
      await yieldMacrotask();
    }
    this.check();
  }

  elapsedMs() {
    return now() - this.startedAt;
  }

  /** True once the time budget is spent. Searches stop early and say so. */
  overBudget() {
    return now() > this.deadline;
  }

  rng(label) {
    return createRng(`${this.seed}/${label}`);
  }

  /** Records that an algorithm ran, for provenance. */
  uses(...names) {
    for (const name of names) this.algorithms.add(name);
  }

  /**
   * Records something that limited the result.
   * @param {'truncated'|'sampled'|'approximate'|'note'} kind
   * @param {string} message
   * @param {object} [details]
   */
  limit(kind, message, details) {
    if (kind === 'truncated') {
      this.completeness.complete = false;
      this.completeness.truncated.push({ message, ...details });
    } else if (kind === 'sampled') {
      this.completeness.approximate = true;
      this.completeness.sampled = { ...(this.completeness.sampled || {}), ...details, message };
    } else if (kind === 'approximate') {
      this.completeness.approximate = true;
      this.completeness.notes.push(message);
    } else {
      this.completeness.notes.push(message);
    }
  }

  warn(message) {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }

  /**
   * Reports progress within the current stage (0..1). Throttled to ~10/s.
   */
  progress(fraction, message) {
    if (!this.onProgress) return;
    const t = now();
    const [lo, hi] = this._range;
    const overall = lo + (hi - lo) * Math.min(1, Math.max(0, fraction));
    if (t - this.lastProgressAt < 100 && fraction < 1) return;
    this.lastProgressAt = t;
    this.onProgress({ fraction: overall, stage: this._stage, message: message || this._stage, elapsedMs: Math.round(t - this.startedAt) });
  }

  /**
   * Runs `fn` as a stage occupying [from, to] of this context's progress
   * range. The child shares cancellation, budget, rng seed and completeness.
   */
  async stage(name, from, to, fn) {
    const [lo, hi] = this._range;
    const child = Object.create(this);
    child._range = [lo + (hi - lo) * from, lo + (hi - lo) * to];
    child._stage = name;
    child.lastProgressAt = 0;
    child.progress(0, name);
    const result = await fn(child);
    child.lastProgressAt = 0;
    child.progress(1, name);
    return result;
  }
}

/** A context for synchronous library use and tests. */
export function createContext(options) {
  return new ExecutionContext(options);
}
