/**
 * Hardening for every page the app shows.
 *
 * - The app's windows load only the app's own origin (classact://app, or
 *   the Vite dev server in development). Links to websites open in the
 *   user's browser; nothing else can be navigated to or framed.
 * - window.open('') print windows are allowed as plain, sandboxed windows
 *   without the preload bridge; every other new window is refused.
 * - The page cannot reach the network: http(s) and WebSocket requests from
 *   pages are cancelled (the dev server excepted). CourtListener requests
 *   go through classact://app/api/recap/, which the main process serves.
 * - Permissions are limited to clipboard access, for the app's own pages.
 * - <webview> is refused.
 */
import { app, session, shell } from 'electron';
import { isTrustedUrl } from './config.mjs';

const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);

export function openExternally(url, log = () => {}) {
  try {
    const parsed = new URL(url);
    if (!EXTERNAL_PROTOCOLS.has(parsed.protocol)) return false;
    shell.openExternal(parsed.href).catch((error) => log('could not open a link', error));
    return true;
  } catch {
    return false;
  }
}

/** Child windows the page opens to print; same sandbox, no bridge. */
const PRINT_WINDOW = {
  width: 900,
  height: 1000,
  autoHideMenuBar: true,
  webPreferences: {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
  },
};

export function hardenWebContents({ origins, log = () => {} }) {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());

    const guard = (event, url) => {
      if (isTrustedUrl(url, origins)) return;
      event.preventDefault();
      // A link without target="_blank" to a website: the user's browser.
      if (/^(https?|mailto):/i.test(url)) openExternally(url, log);
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-frame-navigate', (event) => {
      if (!event.isMainFrame && !isTrustedUrl(event.url, origins) && !/^(about:blank|blob:|data:)/.test(event.url)) event.preventDefault();
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || url === '') return { action: 'allow', overrideBrowserWindowOptions: PRINT_WINDOW };
      openExternally(url, log);
      return { action: 'deny' };
    });
  });
}

/** Session-wide rules for the pages' network access and permissions. */
export function hardenSession({ origins, devServerUrl = null, log = () => {} }) {
  const ses = session.defaultSession;
  const devOrigin = devServerUrl ? new URL(devServerUrl) : null;

  // Nothing legitimate uses this session for the network: CourtListener
  // requests go through the main process's own "classact-upstream" session
  // and update checks through electron-updater's. So everything is refused,
  // including requests no page made (such as Linux spell-check dictionary
  // downloads); only the Vite dev server is allowed, in development.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
    if (devOrigin) {
      const url = new URL(details.url);
      if (url.hostname === devOrigin.hostname && url.port === devOrigin.port) return callback({});
    }
    log(`blocked a network request from the page: ${details.url.slice(0, 200)}`);
    callback({ cancel: true });
  });

  const fromTrusted = (url) => Boolean(url) && isTrustedUrl(url, origins);
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && fromTrusted(details?.requestingUrl || contents?.getURL()));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => (
    ALLOWED_PERMISSIONS.has(permission) && (fromTrusted(requestingOrigin) || fromTrusted(contents?.getURL()))
  ));
  ses.setDevicePermissionHandler(() => false);
  return ses;
}
