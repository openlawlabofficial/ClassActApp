/**
 * Launch options and data locations for the desktop app. Plain functions
 * with no Electron imports, so they can be tested with Node alone.
 *
 * Command-line options (each also accepts `--name=value`):
 *
 *   --profile <name>        A separate local identity: its own data
 *                           directory, browser storage, collaboration
 *                           identity and single-instance lock. Several
 *                           profiles can run at once (collaboration tests).
 *   --data-dir <path>       Use exactly this data directory instead.
 *   --dht-bootstrap <h:p,…> Discover peers on a private Hyperswarm network
 *                           (closed networks and offline tests) instead of
 *                           the public one.
 *   --dht-host <address>    The address the runtime binds to.
 *   --no-update-check       Do not look for new versions on GitHub.
 *   --devtools              Allow the developer tools in a packaged build.
 *   --smoke-test[=<file>]   Start, check the app and its native runtime,
 *                           print (or write) a JSON report and quit.
 *
 * Environment equivalents: CLASSACT_PROFILE, CLASSACT_USER_DATA_DIR,
 * CLASSACT_DHT_BOOTSTRAP, CLASSACT_DHT_HOST, CLASSACT_NO_UPDATE_CHECK=1.
 * CLASSACT_DEV_SERVER_URL loads the page from a Vite dev server
 * (development only; ignored by packaged builds).
 */
import path from 'node:path';

/**
 * The page's origin. Browser storage (IndexedDB, localStorage) belongs to
 * an origin, so this must never change: a different scheme or host would
 * open an empty app with the user's data still on disk under the old one.
 */
export const APP_SCHEME = 'classact';
export const APP_HOST = 'app';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}/`;

export const PRODUCT_NAME = 'ClassAct';
export const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const BOOTSTRAP_PATTERN = /^[A-Za-z0-9.:[\]-]+:\d{1,5}$/;

const VALUE_OPTIONS = new Set(['profile', 'data-dir', 'dht-bootstrap', 'dht-host', 'smoke-test']);
const FLAG_OPTIONS = new Set(['no-update-check', 'devtools', 'smoke-test']);

/** Reads `--name value` and `--name=value` options; unknown ones (Chromium's own switches) are ignored. */
export function readArguments(argv = []) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = String(argv[index]);
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(argument);
    if (!match) continue;
    const [, name, inline] = match;
    if (inline !== undefined) {
      if (VALUE_OPTIONS.has(name)) options[name] = inline;
      continue;
    }
    if (name === 'smoke-test') {
      options[name] = true;
      continue;
    }
    if (VALUE_OPTIONS.has(name)) {
      const next = argv[index + 1];
      if (next !== undefined && !String(next).startsWith('--')) {
        options[name] = String(next);
        index += 1;
      }
      continue;
    }
    if (FLAG_OPTIONS.has(name)) options[name] = true;
  }
  return options;
}

export class LaunchError extends Error {}

function validBootstrap(value) {
  if (!value) return null;
  const entries = String(value).split(',').map((entry) => entry.trim()).filter(Boolean);
  if (!entries.length || !entries.every((entry) => BOOTSTRAP_PATTERN.test(entry))) {
    throw new LaunchError(`--dht-bootstrap must be host:port[,host:port], not "${value}".`);
  }
  return entries.join(',');
}

function validDevServer(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new LaunchError('CLASSACT_DEV_SERVER_URL must be an http://localhost address.');
  }
  return url.origin;
}

/**
 * Everything the app needs to know about how it was started.
 * `isPackaged` is Electron's `app.isPackaged`: development-only options are
 * ignored in installed builds.
 */
export function resolveOptions({ argv = [], env = {}, isPackaged = false } = {}) {
  const args = readArguments(argv);
  const profile = args.profile ?? env.CLASSACT_PROFILE ?? null;
  if (profile !== null && !PROFILE_PATTERN.test(profile)) {
    throw new LaunchError(`A profile name uses letters, digits, "-" and "_" (at most 48), not "${profile}".`);
  }
  const dataDir = args['data-dir'] ?? env.CLASSACT_USER_DATA_DIR ?? null;
  const smoke = args['smoke-test'];
  return {
    profile: profile || null,
    dataDir: dataDir ? path.resolve(dataDir) : null,
    dhtBootstrap: validBootstrap(args['dht-bootstrap'] ?? env.CLASSACT_DHT_BOOTSTRAP),
    dhtHost: args['dht-host'] ?? env.CLASSACT_DHT_HOST ?? null,
    updateCheck: !args['no-update-check'] && env.CLASSACT_NO_UPDATE_CHECK !== '1',
    devTools: !isPackaged || Boolean(args.devtools),
    devServerUrl: isPackaged ? null : validDevServer(env.CLASSACT_DEV_SERVER_URL),
    smokeTest: smoke ? { output: typeof smoke === 'string' ? path.resolve(smoke) : null } : null,
  };
}

/**
 * Where this instance keeps its data. Installed builds use the platform's
 * application-data folder (outside the install location, so updates and
 * reinstalls never touch it); development builds use a separate "Dev"
 * folder so they never open an installed copy's data.
 *
 *   Windows  %APPDATA%\ClassAct
 *   macOS    ~/Library/Application Support/ClassAct
 *   Linux    $XDG_CONFIG_HOME/ClassAct (usually ~/.config/ClassAct)
 *
 * A profile lives beside it in "ClassAct Profiles/<name>".
 */
export function userDataDirectory({ appData, isPackaged, profile = null, dataDir = null }) {
  if (dataDir) return dataDir;
  const base = isPackaged ? PRODUCT_NAME : `${PRODUCT_NAME} Dev`;
  return profile ? path.join(appData, `${base} Profiles`, profile) : path.join(appData, base);
}

/** The origins whose pages may use the desktop bridge. */
export function trustedOrigins(options) {
  return options.devServerUrl ? [options.devServerUrl] : [APP_ORIGIN];
}

/** True when `url` is a page of the app itself (not a print window, not another site). */
export function isTrustedUrl(url, origins) {
  try {
    const parsed = new URL(url);
    // classact://app URLs report their origin as "null" in Node; compare by parts.
    const origin = parsed.protocol === `${APP_SCHEME}:` ? `${APP_SCHEME}://${parsed.host}` : parsed.origin;
    return origins.includes(origin);
  } catch {
    return false;
  }
}
