/**
 * The main process's side of the local backend (desktop/backend.mjs):
 * starts it as an Electron utility process, forwards requests, relays its
 * events, seals the device key with the OS credential store on its behalf,
 * and restarts it if it stops unexpectedly.
 *
 * States: 'starting' → 'ready'; 'lost' (it stopped; a restart is
 * scheduled), 'failed' (it could not start, e.g. the credential store is
 * locked; it starts again when asked), 'stopped' (the app is quitting).
 */
import EventEmitter from 'node:events';
import { utilityProcess } from 'electron';

const RESTART_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];
const STABLE_AFTER_MS = 60000;

export class Backend extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} options.entry       path of desktop/backend.mjs
   * @param {object} options.env         environment for the utility process
   * @param {object|null} options.protector  { encrypt(Uint8Array): Promise<Buffer>, decrypt(Uint8Array): Promise<Buffer> } or null
   * @param {(line: string) => void} options.log
   */
  constructor({ entry, env, protector = null, log = () => {} }) {
    super();
    this.entry = entry;
    this.env = env;
    this.protector = protector;
    this.log = log;
    this.state = 'stopped';
    this.info = null;
    this.error = null;
    this.methods = new Set();
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.attempts = 0;
    this.restartTimer = null;
    this.startedAt = 0;
  }

  #setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('state', state);
  }

  start() {
    if (this.child || this.state === 'stopping') return;
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.error = null;
    this.#setState('starting');
    const child = utilityProcess.fork(this.entry, [], {
      serviceName: 'ClassAct Collaboration',
      stdio: 'pipe',
      env: this.env,
    });
    this.child = child;
    this.startedAt = Date.now();
    const pipe = (stream, level) => {
      let buffered = '';
      stream?.on('data', (chunk) => {
        buffered += String(chunk);
        const lines = buffered.split('\n');
        buffered = lines.pop();
        for (const line of lines) if (line.trim()) this.log(`[backend${level}] ${line}`);
      });
    };
    pipe(child.stdout, '');
    pipe(child.stderr, ':err');
    child.on('message', (message) => this.#onMessage(message));
    child.on('exit', (code) => this.#onExit(child, code));
  }

  #onMessage(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'hello':
        this.methods = new Set(Array.isArray(message.methods) ? message.methods : []);
        this.info = message.info || null;
        this.#setState('ready');
        this.emit('event', 'ready', this.info);
        break;
      case 'fatal':
        this.error = message.error || { code: 'failed', message: 'The collaboration service could not start.' };
        this.log(`collaboration runtime could not start: ${this.error.code}: ${this.error.message}`);
        break;
      case 'event':
        if (message.event === 'info') this.info = message.data;
        this.emit('event', message.event, message.data);
        break;
      case 'response': {
        const call = this.pending.get(message.id);
        if (!call) return;
        this.pending.delete(message.id);
        if (message.ok) call.resolve(message.result);
        else call.reject(Object.assign(new Error(message.error?.message || 'The request failed.'), { code: message.error?.code || 'failed' }));
        break;
      }
      case 'protector':
        this.#protect(message);
        break;
      default:
    }
  }

  async #protect({ id, op, data }) {
    const reply = (payload) => this.child?.postMessage({ type: 'protector-result', id, ...payload });
    try {
      if (!this.protector || !['encrypt', 'decrypt'].includes(op)) throw Object.assign(new Error('No credential store.'), { code: 'credential-store-unavailable' });
      const result = await this.protector[op](Buffer.from(data));
      reply({ ok: true, data: new Uint8Array(result) });
    } catch (error) {
      reply({ ok: false, error: { code: error.code || 'credential-store-refused', message: error.message } });
    }
  }

  #onExit(child, code) {
    if (this.child !== child) return;
    this.child = null;
    for (const call of this.pending.values()) {
      call.reject(Object.assign(new Error('The collaboration service on this device stopped responding.'), { code: 'runtime-lost' }));
    }
    this.pending.clear();
    if (this.state === 'stopping' || this.state === 'stopped') {
      this.#setState('stopped');
      return;
    }
    if (this.error) {
      // It could not start (a locked credential store, damaged keys): wait
      // until the page asks again rather than retrying in a loop.
      this.#setState('failed');
      return;
    }
    this.log(`collaboration runtime exited (code ${code}); restarting`);
    if (Date.now() - this.startedAt > STABLE_AFTER_MS) this.attempts = 0;
    const delay = RESTART_DELAYS_MS[Math.min(this.attempts, RESTART_DELAYS_MS.length - 1)];
    this.attempts += 1;
    this.#setState('lost');
    this.restartTimer = setTimeout(() => this.start(), delay);
  }

  /** Starts it again now if it is not running (the page's "retry"). */
  reconnect() {
    if (this.child || this.state === 'stopping' || this.state === 'stopped') return;
    this.attempts = 0;
    this.start();
  }

  request(method, params) {
    if (this.state !== 'ready' || !this.child) {
      const error = this.error && this.state === 'failed'
        ? Object.assign(new Error(this.error.message), { code: this.error.code })
        : Object.assign(new Error('The collaboration service is not available on this device.'), { code: 'runtime-unavailable' });
      return Promise.reject(error);
    }
    if (!this.methods.has(method)) {
      return Promise.reject(Object.assign(new Error(`Unknown request ${method}.`), { code: 'unknown-method' }));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.postMessage({ type: 'request', id, method, params });
    });
  }

  /** Lets the runtime close its workspace cleanly; kills it after `timeout`. */
  async stop({ timeout = 10000 } = {}) {
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const child = this.child;
    this.#setState('stopping');
    if (!child) {
      this.#setState('stopped');
      return;
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, timeout);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.postMessage({ type: 'shutdown' });
    });
    this.#setState('stopped');
  }
}
