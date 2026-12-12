/**
 * Runs the analysis engine in a real browser (Chromium via Playwright):
 * the Web Worker backend, cancellation and worker restart, IndexedDB
 * persistence, DuckDB-Wasm and ECharts rendering.
 *
 *   node scripts/analysis/browser-check.mjs           # Vite dev server
 *   node scripts/analysis/browser-check.mjs --build   # production build + preview
 *
 * Starts its own server on a free port. Set CHROMIUM_PATH if Playwright's
 * own browser does not match the installed Playwright version.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build, createServer, preview } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const useBuild = process.argv.includes('--build');

async function startServer() {
  if (!useBuild) {
    const server = await createServer({ root, configFile: path.join(root, 'vite.config.js'), server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
    await server.listen();
    const { port } = server.httpServer.address();
    return { url: `http://127.0.0.1:${port}/dev/analysis-harness.html`, close: () => server.close() };
  }
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'classact-analysis-build-'));
  await build({
    root,
    configFile: path.join(root, 'vite.config.js'),
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, sourcemap: false, rollupOptions: { input: { main: path.join(root, 'index.html'), harness: path.join(root, 'dev/analysis-harness.html') } } },
  });
  const assets = fs.readdirSync(path.join(outDir, 'assets'));
  const realizers = assets.filter((file) => /^jsrealb-.*\.js$/.test(file));
  assert.equal(realizers.length, 1, 'page and analysis worker share one realizer asset');
  const serviceWorker = fs.readFileSync(path.join(outDir, 'service-worker.js'), 'utf8');
  assert.ok(serviceWorker.includes(`assets/${realizers[0]}`), 'the realizer is available offline after precaching');
  const wasm = assets.filter((f) => f.endsWith('.wasm'));
  assert.ok(wasm.some((f) => f.startsWith('duckdb-eh')), 'DuckDB eh module is emitted');
  assert.ok(!wasm.some((f) => f.startsWith('duckdb-mvp') || f.startsWith('duckdb-coi')), 'only the eh DuckDB module is shipped');
  const server = await preview({ root, configFile: path.join(root, 'vite.config.js'), build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
  const { port } = server.httpServer.address();
  return {
    url: `http://127.0.0.1:${port}/dev/analysis-harness.html`,
    close: async () => {
      await new Promise((resolve) => server.httpServer.close(resolve));
      fs.rmSync(outDir, { recursive: true, force: true });
    },
  };
}

const server = await startServer();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) consoleErrors.push(message.text());
  });
  page.on('response', (response) => {
    // The harness page has no favicon; any other failed request is an error.
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) consoleErrors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(server.url);
  await page.waitForFunction(() => window.__analysisHarness?.done === true, null, { timeout: 240000 });
  const results = await page.evaluate(() => window.__analysisHarness);
  console.log(JSON.stringify(results, null, 1));
  assert.deepEqual(results.errors, [], 'harness steps all succeed');
  const s = results.steps;
  assert.equal(results.backend, 'browser-worker');
  assert.equal(s.capabilities.backend, 'browser-worker');
  assert.deepEqual(s.capabilities.queryBackends, ['js', 'duckdb']);
  assert.ok(s.discover.findings >= 10 && s.discover.kinds.length >= 5);
  assert.equal(s.discover.backend, 'browser-worker');
  assert.ok(s.discover.progressEvents >= 3, 'progress reaches the page');
  assert.ok(s.render.svgElements > 50, 'ECharts renders the visualisation specs');
  assert.equal(s.cohesion.clusters, 4);
  assert.equal(s.bridge.nearest, 5);
  assert.equal(s.duckdb.same, true, 'DuckDB-Wasm agrees with the JS backend in the browser');
  assert.ok(s.duckdb.algorithms.includes('studio.duckdb'));
  assert.equal(s.cancel.cancelled, true);
  assert.ok(s.cancel.afterMs < 3000, `cancellation took ${s.cancel.afterMs} ms`);
  assert.ok(s['after-cancel'].fields > 10, 'engine keeps working after a cancellation');
  assert.equal(s.persistence.reopened, true);
  assert.equal(s.persistence.snapshots, 2);
  assert.equal(s.persistence.afterDelete, 0);
  assert.equal(s.persistence.reproduced, true);
  assert.equal(s.persistence.historyRound, 1);
  assert.ok(results.mainThreadBlockedMs < 500, `main thread stayed responsive (${results.mainThreadBlockedMs} ms max stall)`);
  assert.deepEqual(consoleErrors, [], 'no console errors');
  console.log(`Analysis browser check passed (${useBuild ? 'production build' : 'dev server'}).`);
} finally {
  await browser.close();
  await server.close();
}
