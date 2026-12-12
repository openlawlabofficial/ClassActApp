/**
 * New versions, from the project's GitHub Releases (electron-updater reads
 * the latest*.yml files the release workflow publishes).
 *
 * Updates replace only the application; the data folder is elsewhere and is
 * snapshotted before a new version first opens it (data-layout.mjs).
 *
 * - Windows (installer) and Linux AppImage: offered, downloaded on the
 *   user's say-so, installed on restart.
 * - macOS: installing in place needs a Developer ID signature, so unless
 *   the build was signed (package.json "classact.signedMac"), the user is
 *   told about the new version and sent to its download page. Likewise for
 *   the Windows portable build and Linux .deb installs.
 *
 * Nothing is checked when offline, when the user turned checks off, or in
 * builds made without a publish configuration (no app-update.yml).
 */
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, shell } from 'electron';
import updaterModule from 'electron-updater';

const { autoUpdater } = updaterModule;
const FIRST_CHECK_MS = 20 * 1000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

function installMode(meta) {
  if (process.platform === 'win32') return process.env.PORTABLE_EXECUTABLE_DIR ? 'notify' : 'install';
  if (process.platform === 'linux') return process.env.APPIMAGE ? 'install' : 'notify';
  if (process.platform === 'darwin') return meta?.signedMac ? 'install' : 'notify';
  return 'notify';
}

export function setupUpdates({ meta = {}, preferences, savePreferences, getWindow, log = () => {} }) {
  const configured = fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  const mode = installMode(meta);
  const releases = meta.releases || null;
  let timer = null;
  let checking = false;
  let downloading = false;
  let offered = null;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = /-/.test(app.getVersion());
  autoUpdater.logger = {
    info: (message) => log(`[updates] ${message}`),
    warn: (message) => log(`[updates] ${message}`),
    error: (message) => log(`[updates] ${message}`),
    debug: () => {},
  };

  const parent = () => {
    const window = getWindow();
    return window && !window.isDestroyed() ? window : undefined;
  };
  const show = (options) => (parent() ? dialog.showMessageBox(parent(), options) : dialog.showMessageBox(options));

  autoUpdater.on('update-downloaded', async (info) => {
    downloading = false;
    const { response } = await show({
      type: 'info',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `ClassAct ${info.version} is ready to install`,
      detail: 'ClassAct restarts to finish the update. Your data stays where it is. If you choose Later, it is installed when you next quit.',
    });
    // Silently, reopening ClassAct afterwards: an update needs no installer
    // pages (Windows; elsewhere the arguments are ignored).
    if (response === 0) autoUpdater.quitAndInstall(true, true);
  });

  async function offer(info, interactive) {
    if (offered === info.version && !interactive) return;
    offered = info.version;
    const page = releases ? `${releases}/tag/v${info.version}` : null;
    if (mode === 'install') {
      const { response } = await show({
        type: 'info',
        buttons: ['Download', 'Later'],
        defaultId: 0,
        cancelId: 1,
        message: `ClassAct ${info.version} is available`,
        detail: `You have ${app.getVersion()}. The update downloads in the background and is installed when ClassAct restarts. Your data is kept.`,
      });
      if (response === 0 && !downloading) {
        downloading = true;
        autoUpdater.downloadUpdate().catch((error) => {
          downloading = false;
          log(`[updates] download failed: ${error.message}`);
          if (interactive) show({ type: 'error', message: 'The update could not be downloaded', detail: error.message });
        });
      }
      return;
    }
    const { response } = await show({
      type: 'info',
      buttons: page ? ['Open download page', 'Later'] : ['OK'],
      defaultId: 0,
      cancelId: page ? 1 : 0,
      message: `ClassAct ${info.version} is available`,
      detail: `You have ${app.getVersion()}. Download the new version and install it over this one; your data is kept.`,
    });
    if (page && response === 0) shell.openExternal(page);
  }

  async function check({ interactive = false } = {}) {
    if (!configured) {
      if (interactive) show({ type: 'info', message: 'Updates are not available for this build', detail: 'This copy of ClassAct was built without a release channel. Download new versions from the project’s GitHub Releases page.' });
      return;
    }
    if (checking) return;
    checking = true;
    try {
      const result = await autoUpdater.checkForUpdates();
      const info = result?.updateInfo;
      if (result?.isUpdateAvailable && info) await offer(info, interactive);
      else if (interactive) show({ type: 'info', message: 'ClassAct is up to date', detail: `You have the latest version, ${app.getVersion()}.` });
    } catch (error) {
      log(`[updates] check failed: ${error.message}`);
      if (interactive) show({ type: 'warning', message: 'Could not check for updates', detail: 'ClassAct could not reach GitHub. Check your connection and try again. Everything else works offline.' });
    } finally {
      checking = false;
    }
  }

  function schedule() {
    clearInterval(timer);
    timer = null;
    if (!preferences.checkForUpdates || !configured) return;
    setTimeout(() => check(), FIRST_CHECK_MS).unref?.();
    timer = setInterval(() => check(), INTERVAL_MS);
  }
  schedule();

  return {
    configured,
    check,
    get automatic() { return preferences.checkForUpdates; },
    async setAutomatic(value) {
      preferences.checkForUpdates = Boolean(value);
      await savePreferences();
      schedule();
    },
  };
}
