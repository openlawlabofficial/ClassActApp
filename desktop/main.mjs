/**
 * ClassAct desktop app (Electron main process) for Windows, macOS and Linux.
 *
 *   page (renderer)            sandboxed, context-isolated, no Node.js;
 *     │  classact://app/…      the bundled Vite build (desktop/protocol.mjs)
 *     │  preload bridge        window.classactNative / classactDesktop
 *     ▼                        (desktop/preload.cjs, checked in desktop/ipc.mjs)
 *   main process (this file)   windows, menus, tray, the app's origin,
 *     │                        CourtListener proxy, credential store, updates
 *     ▼  MessagePort
 *   local backend              Electron utility process running the
 *                              collaboration runtime: Hyperswarm, Corestore,
 *                              cryptography (desktop/backend.mjs, native/)
 *
 * Nothing runs on a server: the app opens and works with no network
 * connection; Hyperswarm (workspaces), CourtListener and the update check
 * use the network when it is there.
 *
 * Start it with `npm run desktop:dev` (hot reload) or `npm run desktop:start`
 * (the production build, unpackaged); `npm run desktop:dist` builds
 * installers. See docs/desktop.md.
 */
import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, protocol, safeStorage, screen, session, shell, Tray } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_HOST, APP_SCHEME, APP_URL, PRODUCT_NAME, isTrustedUrl, resolveOptions, trustedOrigins, userDataDirectory } from './config.mjs';
import { prepareDataDirectory } from './data-layout.mjs';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const distDir = path.join(appRoot, 'dist');
const packageMeta = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));

/* Launch options and the data folder (before Electron is ready) ---------------- */

let options;
try {
  options = resolveOptions({ argv: process.argv.slice(app.isPackaged ? 1 : 2), env: process.env, isPackaged: app.isPackaged });
} catch (error) {
  dialog.showErrorBox(PRODUCT_NAME, error.message);
  app.exit(2);
  throw error;
}

const userData = userDataDirectory({ appData: app.getPath('appData'), isPackaged: app.isPackaged, profile: options.profile, dataDir: options.dataDir });
app.setPath('userData', userData);
app.setPath('sessionData', userData);
app.setAppLogsPath(path.join(userData, 'logs'));

const logFile = path.join(userData, 'logs', 'main.log');
let logStream = null;
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map((part) => (part instanceof Error ? part.stack || part.message : typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`;
  if (!app.isPackaged || options.smokeTest) console.log(line);
  try {
    if (!logStream) {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`);
      logStream = fs.createWriteStream(logFile, { flags: 'a', mode: 0o600 });
    }
    logStream.write(`${line}\n`);
  } catch {
    // Logging must never stop the app.
  }
}

// One running copy per data folder; a second launch focuses the first.
// Different profiles have different folders, so they run side by side.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // The page's origin: standard and secure, so it gets IndexedDB,
  // localStorage, module workers, WebAssembly and fetch like an https site.
  protocol.registerSchemesAsPrivileged([{
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  }]);
  // Every renderer runs in Chromium's OS sandbox. (Only an explicit
  // --no-sandbox, e.g. test machines running as root, turns it off.)
  if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox();

  let layout;
  try {
    layout = await prepareDataDirectory(userData, { appVersion: app.getVersion(), log });
    if (layout.status !== 'current') log(`data folder ${userData}: ${layout.status}${layout.snapshot ? `, snapshot in ${layout.snapshot.path}` : ''}`);
  } catch (error) {
    dialog.showErrorBox(PRODUCT_NAME, `ClassAct could not open its data folder (${userData}): ${error.message}`);
    app.exit(1);
    throw error;
  }

  // Never `await app.whenReady()` at the top level of an ES module entry
  // point: Electron fires "ready" only after this module has finished
  // evaluating, so it would wait forever.
  app.whenReady().then(() => start(layout)).catch((error) => {
    log('startup failed', error);
    dialog.showErrorBox(PRODUCT_NAME, `ClassAct could not start: ${error.message}`);
    app.exit(1);
  });
}

/* Running ------------------------------------------------------------------------------ */

const origins = trustedOrigins(options);
const preferencesFile = () => path.join(userData, 'desktop.json');
const preferences = { keepSyncing: process.platform !== 'linux', checkForUpdates: true, window: null };
const windows = new Map();
let mainWindow = null;
let tray = null;
let backend = null;
let updates = null;
let quitting = false;
let shutdownDone = false;

async function loadPreferences() {
  try {
    const saved = JSON.parse(await fsp.readFile(preferencesFile(), 'utf8'));
    if (typeof saved.keepSyncing === 'boolean') preferences.keepSyncing = saved.keepSyncing;
    if (typeof saved.checkForUpdates === 'boolean') preferences.checkForUpdates = saved.checkForUpdates;
    if (saved.window && typeof saved.window === 'object') preferences.window = saved.window;
  } catch {
    // First run, or unreadable: defaults.
  }
}

async function savePreferences() {
  const temporary = `${preferencesFile()}.${process.pid}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify(preferences, null, 2), { mode: 0o600 });
  await fsp.rename(temporary, preferencesFile());
}

/**
 * How secrets are protected on this computer, decided once at start-up.
 * Linux without a Secret Service (GNOME Keyring, KWallet) gets Electron's
 * fixed-key "basic_text" store, which is no protection, so it counts as
 * none: secrets then go in files only this user account can read.
 */
let protectionKind = 'file';
async function detectProtection() {
  try {
    if (!await safeStorage.isAsyncEncryptionAvailable()) return 'file';
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return 'file';
    return 'os';
  } catch (error) {
    log('the credential store is unavailable', error);
    return 'file';
  }
}

function osProtection() {
  if (protectionKind !== 'os') return { kind: 'file' };
  return {
    kind: 'os',
    encrypt: (text) => safeStorage.encryptStringAsync(text),
    decrypt: async (bytes) => (await safeStorage.decryptStringAsync(Buffer.from(bytes))).result,
  };
}

/** The runtime's device key, sealed by the credential store (as base64 text). */
function deviceKeyProtector() {
  if (protectionKind !== 'os') return null;
  return {
    encrypt: (bytes) => safeStorage.encryptStringAsync(Buffer.from(bytes).toString('base64')),
    decrypt: async (bytes) => Buffer.from((await safeStorage.decryptStringAsync(Buffer.from(bytes))).result, 'base64'),
  };
}

function backendEnvironment(protector) {
  const env = { ...process.env };
  // Weak key derivation is for automated tests of unpackaged builds only:
  // members must agree on it, so an installed app always uses the default.
  if (app.isPackaged) delete env.CLASSACT_KDF;
  delete env.CLASSACT_DHT_BOOTSTRAP;
  delete env.CLASSACT_DHT_HOST;
  delete env.ELECTRON_RUN_AS_NODE;
  if (options.dhtBootstrap) env.CLASSACT_DHT_BOOTSTRAP = options.dhtBootstrap;
  if (options.dhtHost) env.CLASSACT_DHT_HOST = options.dhtHost;
  env.CLASSACT_RUNTIME_DIR = path.join(userData, 'collaboration');
  env.CLASSACT_RUNTIME_PROTECTOR = protector ? 'os' : 'none';
  return env;
}

function isTrustedSender(event) {
  const frame = event.senderFrame;
  return Boolean(frame) && !frame.parent && windows.has(event.sender.id) && isTrustedUrl(frame.url, origins);
}

function windowIcon() {
  const file = path.join(distDir, 'icon-512.png');
  return fs.existsSync(file) ? file : undefined;
}

function visibleBounds(saved) {
  if (!saved || !Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return { width: 1360, height: 900 };
  const width = Math.max(900, Math.round(saved.width));
  const height = Math.max(600, Math.round(saved.height));
  if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return { width, height };
  const onScreen = screen.getAllDisplays().some(({ workArea }) => saved.x < workArea.x + workArea.width - 100 && saved.x + width > workArea.x + 100 && saved.y >= workArea.y - 10 && saved.y < workArea.y + workArea.height - 100);
  return onScreen ? { x: Math.round(saved.x), y: Math.round(saved.y), width, height } : { width, height };
}

function createWindow() {
  const info = encodeURIComponent(JSON.stringify({
    origins,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    profile: options.profile,
  }));
  const window = new BrowserWindow({
    ...visibleBounds(preferences.window),
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: options.profile ? `${PRODUCT_NAME} — ${options.profile}` : PRODUCT_NAME,
    icon: process.platform === 'darwin' ? undefined : windowIcon(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#182632' : '#f4f1ea',
    webPreferences: {
      preload: path.join(appRoot, 'desktop', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
      spellcheck: true,
      devTools: options.devTools,
      additionalArguments: [`--classact-info=${info}`],
    },
  });
  const id = window.webContents.id;
  windows.set(id, window);
  if (preferences.window?.maximized) window.maximize();

  window.once('ready-to-show', () => window.show());
  if (options.profile) {
    window.on('page-title-updated', (event, title) => {
      event.preventDefault();
      window.setTitle(`${title} — ${options.profile}`);
    });
  }
  window.webContents.on('render-process-gone', (_event, details) => {
    log(`page stopped: ${details.reason} (${details.exitCode})`);
    if (details.reason !== 'clean-exit' && !quitting && !window.isDestroyed()) {
      // Everything is saved as it is typed; reopen the page.
      setTimeout(() => !window.isDestroyed() && window.webContents.reload(), 500);
    }
  });
  window.webContents.on('preload-error', (_event, file, error) => log(`preload failed (${file})`, error));
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') log(`[page] ${event.message}`);
  });
  window.on('close', (event) => {
    if (!window.isDestroyed()) {
      preferences.window = { ...window.getNormalBounds(), maximized: window.isMaximized() };
      savePreferences().catch(() => {});
    }
    if (!quitting && preferences.keepSyncing && (tray || process.platform === 'darwin')) {
      // Keep the collaboration runtime running in the background.
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => {
    windows.delete(id);
    if (mainWindow === window) mainWindow = null;
  });
  window.loadURL(options.devServerUrl ? `${options.devServerUrl}/` : APP_URL);
  return window;
}

function openWindow() {
  if (!app.isReady() || quitting) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = createWindow();
}

function showDataFolder() {
  shell.openPath(userData).catch(() => {});
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const releases = packageMeta.classact?.releases;
  const template = [
    ...(isMac ? [{
      label: PRODUCT_NAME,
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: () => updates?.check({ interactive: true }), enabled: Boolean(updates) },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Show Data Folder', click: showDataFolder },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...(options.devTools ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }] : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        ...(releases ? [{ label: 'Release Notes', click: () => shell.openExternal(releases) }] : []),
        ...(!isMac ? [{ label: 'Check for Updates…', click: () => updates?.check({ interactive: true }), enabled: Boolean(updates) }] : []),
        {
          label: 'Check for Updates Automatically',
          type: 'checkbox',
          checked: preferences.checkForUpdates,
          enabled: Boolean(updates?.configured),
          click: (item) => updates?.setAutomatic(item.checked),
        },
        {
          label: 'Keep Syncing When the Window Is Closed',
          type: 'checkbox',
          checked: preferences.keepSyncing,
          click: async (item) => {
            preferences.keepSyncing = item.checked;
            await savePreferences();
            buildTray();
          },
        },
        { type: 'separator' },
        { label: 'Show Data Folder', click: showDataFolder },
        { label: 'Show Log File', click: () => shell.showItemInFolder(logFile) },
        ...(!isMac ? [{ type: 'separator' }, { label: `About ${PRODUCT_NAME}`, click: () => app.showAboutPanel() }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildTray() {
  if (options.smokeTest) return;
  if (!tray) {
    const file = path.join(distDir, 'icon-192.png');
    if (!fs.existsSync(file)) return;
    try {
      tray = new Tray(nativeImage.createFromPath(file).resize({ width: 18, height: 18 }));
    } catch (error) {
      log('no system tray', error);
      return;
    }
    tray.setToolTip(options.profile ? `${PRODUCT_NAME} — ${options.profile}` : PRODUCT_NAME);
    tray.on('click', openWindow);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Open ${PRODUCT_NAME}`, click: openWindow },
    { type: 'separator' },
    {
      label: 'Keep syncing when the window is closed',
      type: 'checkbox',
      checked: preferences.keepSyncing,
      click: async (item) => {
        preferences.keepSyncing = item.checked;
        await savePreferences();
        buildMenu();
      },
    },
    { type: 'separator' },
    { label: `Quit ${PRODUCT_NAME}`, click: () => app.quit() },
  ]));
}

async function start(layout) {
  if (layout.status === 'too-new') {
    dialog.showErrorBox(PRODUCT_NAME, `This data folder was last used by a newer version of ClassAct (${layout.marker.lastOpenedBy || 'unknown'}), which stores data in a way this version (${app.getVersion()}) does not understand. Install that version or a newer one; your data has not been changed.\n\n${userData}`);
    app.exit(3);
    return;
  }
  await loadPreferences();

  const { hardenSession, hardenWebContents } = await import('./security.mjs');
  hardenWebContents({ origins, log });
  hardenSession({ origins, devServerUrl: options.devServerUrl, log });

  // CourtListener requests leave from their own in-memory session, which
  // follows the system's proxy settings and certificates; the pages' session
  // cannot reach the network at all.
  const upstream = session.fromPartition('classact-upstream', { cache: false });
  globalThis.fetch = (input, init) => upstream.fetch(input, init);

  protectionKind = await detectProtection();
  log(`secrets protected by: ${protectionKind === 'os' ? 'the system credential store' : 'files readable only by this user'}`);
  const { createCredentialStore } = await import('./credentials.mjs');
  const credentials = createCredentialStore(path.join(userData, 'credentials'), osProtection);

  const { createAppProtocolHandler, createRecapHandler } = await import('./protocol.mjs');
  const { handleRecapRequest } = await import('../server.mjs');
  const recap = createRecapHandler({
    handleRecapRequest,
    getToken: async () => {
      try {
        return await credentials.get('courtlistener-token');
      } catch (error) {
        log('the saved CourtListener token could not be read', error.message);
        return null;
      }
    },
    log,
  });
  protocol.handle(APP_SCHEME, createAppProtocolHandler({ root: distDir, host: APP_HOST, recap }));
  if (options.devServerUrl) {
    // In development the page comes from Vite, whose /api/recap proxy is
    // server.mjs; the token is added on the way there.
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${options.devServerUrl}/api/recap/*`] }, async (details, callback) => {
      const token = await credentials.get('courtlistener-token').catch(() => null);
      callback({ requestHeaders: token ? { ...details.requestHeaders, 'x-classact-courtlistener-token': token } : details.requestHeaders });
    });
  }

  const { Backend } = await import('./backend-client.mjs');
  const protector = deviceKeyProtector();
  backend = new Backend({ entry: path.join(appRoot, 'desktop', 'backend.mjs'), env: backendEnvironment(protector), protector, log });
  backend.on('state', (state) => log(`collaboration runtime: ${state}`));
  let warned = false;
  backend.on('state', (state) => {
    // Once per run: workspaces cannot start (for example a locked keyring).
    if (state !== 'failed' || warned || options.smokeTest) return;
    warned = true;
    const box = { type: 'warning', message: 'Workspaces are unavailable', detail: `${backend.error?.message || 'The collaboration service could not start.'}\n\nEverything else in ClassAct works as usual.` };
    if (mainWindow && !mainWindow.isDestroyed()) dialog.showMessageBox(mainWindow, box);
    else dialog.showMessageBox(box);
  });
  const { registerIpc } = await import('./ipc.mjs');
  registerIpc({ backend, credentials, isTrustedSender, log });
  backend.start();

  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    copyright: 'Your data stays on this computer.',
    iconPath: windowIcon(),
  });

  if (app.isPackaged && options.updateCheck && !options.smokeTest && !options.profile && !options.dataDir) {
    const { setupUpdates } = await import('./updater.mjs');
    updates = setupUpdates({ meta: packageMeta.classact || {}, preferences, savePreferences, getWindow: () => mainWindow, log });
  }
  buildMenu();
  buildTray();
  openWindow();
  log(`ClassAct ${app.getVersion()} started (${process.platform}-${process.arch}, data in ${userData}${options.profile ? `, profile ${options.profile}` : ''})`);

  if (options.smokeTest) {
    const finish = (report) => {
      const text = `${JSON.stringify(report, null, 2)}\n`;
      if (options.smokeTest.output) fs.writeFileSync(options.smokeTest.output, text);
      process.stdout.write(`CLASSACT_SMOKE_TEST ${JSON.stringify(report)}\n`);
    };
    // Whatever happens (a credential-store prompt nobody answers, a hang),
    // the smoke test ends with a report and a failing status.
    const watchdog = setTimeout(() => {
      finish({ ok: false, failures: ['the smoke test did not finish within 4 minutes'] });
      app.exit(1);
    }, 4 * 60 * 1000);
    const { runSmokeTest } = await import('./smoke-test.mjs');
    const report = await runSmokeTest({ window: mainWindow, backend, credentials, osProtection, layout, userData, log });
    clearTimeout(watchdog);
    finish(report);
    quitting = true;
    await shutdown();
    app.exit(report.ok ? 0 : 1);
  }
}

/** Closes the windows (the page saves pending edits as it unloads), then stops the runtime. */
async function shutdown() {
  if (shutdownDone) return;
  shutdownDone = true;
  for (const window of [...windows.values()]) {
    if (window.isDestroyed()) continue;
    const closed = new Promise((resolve) => window.once('closed', resolve));
    window.close();
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  await backend?.stop().catch((error) => log('runtime did not stop cleanly', error));
  tray?.destroy();
  tray = null;
}

app.on('second-instance', () => openWindow());
app.on('activate', () => openWindow());
app.on('window-all-closed', () => {
  if (quitting) return;
  if (process.platform === 'darwin') return;
  if (!preferences.keepSyncing || !tray) app.quit();
});
app.on('before-quit', (event) => {
  quitting = true;
  if (shutdownDone) return;
  event.preventDefault();
  shutdown().finally(() => app.quit());
});
