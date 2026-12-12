// Launch options, data folders and trusted origins (desktop/config.mjs).
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { APP_ORIGIN, LaunchError, isTrustedUrl, readArguments, resolveOptions, trustedOrigins, userDataDirectory } from '../../desktop/config.mjs';

test('reads --name value and --name=value, ignoring Chromium switches', () => {
  assert.deepEqual(readArguments(['--profile', 'alice', '--no-sandbox', '--dht-bootstrap=127.0.0.1:1234', '--smoke-test', 'stray']), {
    profile: 'alice',
    'dht-bootstrap': '127.0.0.1:1234',
    'smoke-test': true,
  });
  assert.deepEqual(readArguments(['--smoke-test=/tmp/r.json', '--no-update-check']), { 'smoke-test': '/tmp/r.json', 'no-update-check': true });
  assert.deepEqual(readArguments(['--profile', '--devtools']), { devtools: true }, 'a flag is not taken as a value');
});

test('profiles, data folders and the network options are validated', () => {
  const options = resolveOptions({ argv: ['--profile', 'bob', '--dht-bootstrap', '127.0.0.1:4000,10.0.0.2:4001'], env: {}, isPackaged: true });
  assert.equal(options.profile, 'bob');
  assert.equal(options.dhtBootstrap, '127.0.0.1:4000,10.0.0.2:4001');
  assert.equal(options.devTools, false, 'no developer tools in installed builds by default');
  assert.equal(options.updateCheck, true);
  assert.throws(() => resolveOptions({ argv: ['--profile', '../escape'] }), LaunchError);
  assert.throws(() => resolveOptions({ argv: ['--profile', 'a b'] }), LaunchError);
  assert.throws(() => resolveOptions({ argv: ['--dht-bootstrap', 'nonsense'] }), LaunchError);
  assert.equal(resolveOptions({ env: { CLASSACT_PROFILE: 'carol' } }).profile, 'carol');
  assert.equal(resolveOptions({ argv: ['--data-dir', 'rel/dir'] }).dataDir, path.resolve('rel/dir'));
  assert.equal(resolveOptions({ argv: ['--no-update-check'] }).updateCheck, false);
});

test('the dev server is only honoured in development, and only on localhost', () => {
  const env = { CLASSACT_DEV_SERVER_URL: 'http://127.0.0.1:5173/' };
  assert.equal(resolveOptions({ env, isPackaged: false }).devServerUrl, 'http://127.0.0.1:5173');
  assert.equal(resolveOptions({ env, isPackaged: true }).devServerUrl, null);
  assert.throws(() => resolveOptions({ env: { CLASSACT_DEV_SERVER_URL: 'https://example.com' } }), LaunchError);
});

test('each profile has its own folder; development never shares the installed app\'s', () => {
  const appData = path.join(path.sep, 'home', 'u', '.config');
  assert.equal(userDataDirectory({ appData, isPackaged: true }), path.join(appData, 'ClassAct'));
  assert.equal(userDataDirectory({ appData, isPackaged: true, profile: 'alice' }), path.join(appData, 'ClassAct Profiles', 'alice'));
  assert.equal(userDataDirectory({ appData, isPackaged: false }), path.join(appData, 'ClassAct Dev'));
  assert.equal(userDataDirectory({ appData, isPackaged: false, profile: 'bob' }), path.join(appData, 'ClassAct Dev Profiles', 'bob'));
  assert.equal(userDataDirectory({ appData, isPackaged: true, profile: 'x', dataDir: '/data/here' }), '/data/here');
});

test('only the app\'s own pages are trusted', () => {
  const origins = trustedOrigins({ devServerUrl: null });
  assert.deepEqual(origins, [APP_ORIGIN]);
  assert.equal(isTrustedUrl('classact://app/#/campaigns', origins), true);
  assert.equal(isTrustedUrl('classact://other/', origins), false);
  assert.equal(isTrustedUrl('https://app/', origins), false);
  assert.equal(isTrustedUrl('about:blank', origins), false);
  assert.equal(isTrustedUrl('not a url', origins), false);
  const dev = trustedOrigins({ devServerUrl: 'http://127.0.0.1:5173' });
  assert.equal(isTrustedUrl('http://127.0.0.1:5173/#/x', dev), true);
  assert.equal(isTrustedUrl('http://127.0.0.1:5174/', dev), false);
});
