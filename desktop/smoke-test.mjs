/**
 * `ClassAct --smoke-test[=report.json]`: checks an installed or packaged
 * copy of the app end to end on the computer it runs on, then quits with
 * status 0 (passed) or 1 (failed). Used by the release workflow on every
 * operating system and architecture; best run with a throwaway
 * `--data-dir`.
 *
 * It checks that the page loads from the bundled files with the bridge but
 * without Node.js, renders the app, stores and reads IndexedDB and
 * localStorage, cannot reach the network itself, reads bundled assets with
 * the right types (WebAssembly included), and that the collaboration
 * runtime started in its utility process with its native modules and
 * answers through the bridge; and that a credential round-trips through the
 * operating system's credential store without the page seeing it.
 */
const PAGE_CHECKS = `(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const result = {
    url: location.href,
    bridge: typeof window.classactNative?.request === 'function',
    desktop: typeof window.classactDesktop?.credentials?.status === 'function',
    nodeVisible: typeof window.require !== 'undefined' || typeof window.process !== 'undefined' || typeof window.module !== 'undefined',
  };
  for (let i = 0; i < 300 && !document.querySelector('#app-bar')?.children.length; i += 1) await sleep(100);
  result.appRendered = Boolean(document.querySelector('#app-bar')?.children.length);
  result.title = document.title;

  const reply = await window.classactNative?.request('runtime.info', {});
  // The member id is a public key; its first characters identify it in reports.
  result.runtime = reply?.ok
    ? { ok: true, hasIdentity: /^[0-9a-f]{64}$/.test(reply.result.memberId || ''), identity: String(reply.result.memberId || '').slice(0, 16) }
    : { ok: false, error: reply?.error || null };
  const refused = await window.classactNative?.request('workspace.notAMethod', {});
  result.unknownMethodRefused = refused?.ok === false;

  try {
    localStorage.setItem('classact-smoke', 'kept');
    result.localStorage = localStorage.getItem('classact-smoke') === 'kept';
    localStorage.removeItem('classact-smoke');
  } catch (error) { result.localStorage = String(error); }

  result.indexedDB = await new Promise((resolve) => {
    const request = indexedDB.open('classact-smoke-test', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('items');
    request.onerror = () => resolve(String(request.error));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put({ at: Date.now() }, 'probe');
      tx.oncomplete = () => {
        const read = db.transaction('items').objectStore('items').get('probe');
        read.onsuccess = () => {
          db.close();
          indexedDB.deleteDatabase('classact-smoke-test');
          resolve(Boolean(read.result?.at));
        };
        read.onerror = () => resolve(String(read.error));
      };
      tx.onerror = () => resolve(String(tx.error));
    };
  });

  try {
    const csv = await fetch('/templates/sample-campaigns.csv');
    result.bundledAsset = csv.ok && (await csv.text()).length > 0;
  } catch (error) { result.bundledAsset = String(error); }

  try {
    await fetch('https://www.courtlistener.com/', { mode: 'no-cors', cache: 'no-store' });
    result.networkBlocked = false;
  } catch { result.networkBlocked = true; }

  const status = await window.classactDesktop?.credentials.status('courtlistener-token');
  result.credentialsStatus = status || null;
  return result;
})()`;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms); }),
  ]);
}

function waitForLoad(window) {
  const contents = window.webContents;
  if (!contents.isLoading() && contents.getURL()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    contents.once('did-finish-load', resolve);
    contents.once('did-fail-load', (_event, code, description) => reject(new Error(`page failed to load: ${description} (${code})`)));
  });
}

function waitForBackend(backend) {
  if (backend.state === 'ready' || backend.state === 'failed') return Promise.resolve();
  return new Promise((resolve) => {
    const listener = (state) => {
      if (state === 'ready' || state === 'failed') {
        backend.off('state', listener);
        resolve();
      }
    };
    backend.on('state', listener);
  });
}

async function wasmServed() {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const assets = path.join(fileURLToPath(new URL('..', import.meta.url)), 'dist', 'assets');
  return fs.readdirSync(assets).find((name) => name.endsWith('.wasm')) || null;
}

export async function runSmokeTest({ window, backend, credentials, osProtection, layout, userData, log }) {
  const started = Date.now();
  const report = {
    ok: false,
    version: (await import('electron')).app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    dataFolder: userData,
    dataLayout: layout.status,
    protection: osProtection().kind,
    failures: [],
  };
  const fail = (message) => report.failures.push(message);
  try {
    await withTimeout(waitForLoad(window), 60000, 'loading the page');
    await withTimeout(waitForBackend(backend), 90000, 'starting the collaboration runtime');
    report.backend = { state: backend.state, error: backend.error };
    if (backend.state !== 'ready') fail(`collaboration runtime ${backend.state}: ${backend.error?.message || ''}`);

    const page = await withTimeout(window.webContents.executeJavaScript(PAGE_CHECKS, true), 90000, 'checking the page');
    report.page = page;
    if (!page.url.startsWith('classact://app/') && !page.url.startsWith('http://localhost')) fail(`page loaded from ${page.url}`);
    if (!page.appRendered) fail('the app did not render');
    if (!page.bridge || !page.desktop) fail('the preload bridge is missing');
    if (page.nodeVisible) fail('Node.js is visible to the page');
    if (!page.runtime?.ok || !page.runtime.hasIdentity) fail(`runtime.info through the bridge failed: ${JSON.stringify(page.runtime)}`);
    if (!page.unknownMethodRefused) fail('an unknown runtime method was not refused');
    if (page.localStorage !== true) fail(`localStorage: ${page.localStorage}`);
    if (page.indexedDB !== true) fail(`IndexedDB: ${page.indexedDB}`);
    if (page.bundledAsset !== true) fail(`bundled asset: ${page.bundledAsset}`);
    if (!page.networkBlocked) fail('the page reached the network directly');

    const wasm = await wasmServed();
    if (wasm) {
      const type = await window.webContents.executeJavaScript(`fetch('/assets/${wasm}', { method: 'HEAD' }).then((r) => r.headers.get('content-type'))`, true);
      report.wasmType = type;
      if (type !== 'application/wasm') fail(`WebAssembly served as ${type}`);
    }

    // A credential: saved by the main process, invisible to the page, removed.
    const saved = await credentials.save('courtlistener-token', 'classact-smoke-test-token');
    const readBack = await credentials.get('courtlistener-token');
    const pageView = await window.webContents.executeJavaScript(`window.classactDesktop.credentials.status('courtlistener-token').then((s) => JSON.stringify(s))`, true);
    await credentials.remove('courtlistener-token');
    report.credentials = { saved, pageView: JSON.parse(pageView) };
    if (readBack !== 'classact-smoke-test-token') fail('the credential did not round-trip');
    if (pageView.includes('classact-smoke-test-token')) fail('the page could read the credential');
  } catch (error) {
    log('smoke test error', error);
    fail(error.message);
  }
  report.durationMs = Date.now() - started;
  report.ok = report.failures.length === 0;
  return report;
}
