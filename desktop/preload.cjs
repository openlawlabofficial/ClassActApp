/**
 * The page's only door to the desktop app. Runs sandboxed, with context
 * isolation, before the page's own scripts; the page has no Node.js.
 *
 * window.classactNative   the collaboration runtime (lib/collab-client/bridge.js)
 *   request(method, params) → Promise<{ ok: true, result } | { ok: false, error: { code, message } }>
 *   subscribe((event, data) => void) → unsubscribe
 *   reconnect()            start the runtime again if it stopped
 *
 * window.classactDesktop  facts about the app and the user's credentials
 *   version, platform, arch, profile
 *   credentials.status(name) / save(name, value) / remove(name)
 *       → Promise<{ saved, readable?, protection: 'os' | 'file' }>
 *       (a saved credential can never be read back by the page)
 *
 * Everything is checked again in the main process (desktop/ipc.mjs): the
 * sender must be one of the app's own windows showing the app's own origin,
 * and requests must be ones the runtime offers.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = {
  request: 'classact:native:request',
  subscribe: 'classact:native:subscribe',
  reconnect: 'classact:native:reconnect',
  event: 'classact:native:event',
  credentials: 'classact:credentials',
};

function readInfo() {
  const argument = process.argv.find((entry) => entry.startsWith('--classact-info='));
  if (!argument) return null;
  try {
    // URI-encoded JSON: sandboxed preloads have no Buffer.
    return JSON.parse(decodeURIComponent(argument.slice('--classact-info='.length)));
  } catch {
    return null;
  }
}

const info = readInfo();
// By URL, not origin: a print window (about:blank) shares the page's origin.
const trusted = Boolean(info && window.top === window && Array.isArray(info.origins)
  && info.origins.some((origin) => window.location.href.startsWith(`${origin}/`)));

if (trusted) {
  const listeners = new Set();
  let subscribed = false;
  ipcRenderer.on(CHANNELS.event, (_event, name, data) => {
    for (const listener of listeners) {
      try {
        listener(name, data);
      } catch (error) {
        console.error('Collaboration listener failed.', error);
      }
    }
  });

  contextBridge.exposeInMainWorld('classactNative', Object.freeze({
    request(method, params) {
      return ipcRenderer.invoke(CHANNELS.request, String(method), params === undefined ? {} : params);
    },
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      if (!subscribed) {
        subscribed = true;
        ipcRenderer.send(CHANNELS.subscribe);
      }
      return () => listeners.delete(listener);
    },
    reconnect() {
      ipcRenderer.send(CHANNELS.reconnect);
    },
  }));

  const credential = (action) => async (name, value) => {
    const reply = await ipcRenderer.invoke(CHANNELS.credentials, action, String(name), action === 'save' ? String(value ?? '') : undefined);
    if (!reply?.ok) throw new Error(reply?.error?.message || 'The credential could not be changed.');
    return reply.result;
  };

  contextBridge.exposeInMainWorld('classactDesktop', Object.freeze({
    version: String(info.version || ''),
    platform: String(info.platform || ''),
    arch: String(info.arch || ''),
    profile: info.profile ? String(info.profile) : null,
    credentials: Object.freeze({
      status: credential('status'),
      save: credential('save'),
      remove: credential('remove'),
    }),
  }));
}
