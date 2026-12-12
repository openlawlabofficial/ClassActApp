/**
 * Browser harness for the analysis engine. Exercises the real Web Worker
 * backend, IndexedDB persistence, DuckDB-Wasm and ECharts rendering, and
 * publishes results on window.__analysisHarness for the automated check
 * (scripts/analysis/browser-check.mjs).
 */
import * as echarts from 'echarts';
import { generateSyntheticCase } from '../scripts/analysis/fixtures/synthetic-case.mjs';
import { buildCaseDataset, createAnalysisEngine, createAnalysisStore, indexedDbAdapter, toEChartsOption } from '../lib/analysis/index.js';

const logEl = document.getElementById('log');
const log = (line) => {
  logEl.textContent += `${line}\n`;
};
const results = { steps: {}, errors: [], done: false };
window.__analysisHarness = results;

async function step(name, fn) {
  const t0 = performance.now();
  try {
    const value = await fn();
    results.steps[name] = { ok: true, ms: Math.round(performance.now() - t0), ...value };
    log(`✓ ${name} (${results.steps[name].ms} ms)`);
  } catch (error) {
    results.steps[name] = { ok: false, error: `${error.name}: ${error.message}`, code: error.code };
    results.errors.push(`${name}: ${error.message}`);
    log(`✗ ${name}: ${error.message}`);
  }
}

function render(spec) {
  const el = document.createElement('div');
  document.getElementById('charts').append(el);
  const chart = echarts.init(el, null, { renderer: 'svg' });
  chart.setOption(toEChartsOption(spec));
  return el.querySelectorAll('svg *').length;
}

async function main() {
  const synthetic = generateSyntheticCase();
  const dataset = buildCaseDataset(synthetic, { referenceDate: '2024-12-31' });
  const engine = createAnalysisEngine();
  results.backend = engine.backend;
  let mainThreadBlockedMs = 0;
  let last = performance.now();
  const ticker = setInterval(() => {
    const t = performance.now();
    mainThreadBlockedMs = Math.max(mainThreadBlockedMs, t - last - 50);
    last = t;
  }, 50);

  await step('capabilities', async () => {
    const caps = await engine.capabilities();
    return { backend: caps.backend, kinds: caps.kinds.length, queryBackends: caps.queryBackends };
  });
  await step('load', async () => engine.loadDataset(dataset));

  let feed;
  await step('discover', async () => {
    const progress = [];
    feed = await engine.discover({ dataset: dataset.id, seed: 'browser' }, { onProgress: (p) => progress.push(p.fraction) });
    return { findings: feed.result.findings.length, kinds: [...new Set(feed.result.findings.map((f) => f.kind))], progressEvents: progress.length, status: feed.status, backend: feed.provenance.backend };
  });

  await step('render', async () => {
    let elements = 0;
    for (const finding of feed.result.findings.slice(0, 6)) if (finding.visualization && finding.visualization.type !== 'table') elements += render(finding.visualization);
    return { svgElements: elements };
  });

  let cohesion;
  await step('cohesion', async () => {
    cohesion = await engine.cohesion({ dataset: dataset.id, seed: 'browser' });
    render(cohesion.result.visualizations.patterns);
    return { clusters: cohesion.result.clusters.filter((c) => c.label >= 0).length, composite: cohesion.result.composite.value, outliers: cohesion.result.outliers.length };
  });

  await step('bridge', async () => {
    const res = await engine.bridge({ dataset: dataset.id, seed: 'browser', params: { rowId: cohesion.result.outliers[0].rowId } });
    return { nearest: res.result.nearest.length, summary: res.result.summary.length };
  });

  await step('duckdb', async () => {
    const spec = { analysis: { type: 'aggregate', groupBy: ['occupation'], measures: [{ agg: 'count' }, { agg: 'median', field: 'claimed_damages' }] } };
    const viaDuck = await engine.studio({ dataset: dataset.id, params: { ...spec, queryBackend: 'duckdb' } });
    const viaJs = await engine.studio({ dataset: dataset.id, params: { ...spec, queryBackend: 'js' } });
    return {
      same: JSON.stringify(viaDuck.result.table.rows) === JSON.stringify(viaJs.result.table.rows),
      rows: viaDuck.result.table.rows.length,
      algorithms: Object.keys(viaDuck.provenance.algorithms),
    };
  });

  await step('cancel', async () => {
    const controller = new AbortController();
    const started = performance.now();
    const pending = engine.discover({ dataset: dataset.id, seed: 'cancel', budget: 'deep' }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    try {
      await pending;
      return { cancelled: false };
    } catch (error) {
      return { cancelled: error.code === 'cancelled', afterMs: Math.round(performance.now() - started) };
    }
  });

  await step('after-cancel', async () => {
    const res = await engine.profile({ dataset: dataset.id });
    return { fields: res.result.fields.length };
  });

  await step('persistence', async () => {
    const store = createAnalysisStore({ adapter: indexedDbAdapter({ dbName: 'classact-analysis-harness' }) });
    const finding = feed.result.findings[0];
    const saved = await store.saveAnalysis({ title: finding.title, request: { kind: 'explore.recompute', dataset: dataset.id, seed: 'browser', params: { findingId: finding.id, generator: finding.generator } }, finding, origin: 'explore', mode: 'frozen', result: feed, campaignId: synthetic.campaign.id });
    const reopened = await createAnalysisStore({ adapter: indexedDbAdapter({ dbName: 'classact-analysis-harness' }) }).getAnalysis(saved.id);
    const recalculated = await store.recalculate(saved.id, engine);
    await store.recordDiscovery(dataset.id, feed);
    const history = await store.historyForRequest(dataset.id);
    const snapshots = (await store.listSnapshots(saved.id)).length;
    await store.deleteCampaign(synthetic.campaign.id);
    const afterDelete = (await store.listAnalyses({ campaignId: synthetic.campaign.id })).length;
    return { reopened: reopened?.title === finding.title, snapshots, afterDelete, reproduced: recalculated.result.result.reproduced, historyRound: history.round };
  });

  clearInterval(ticker);
  results.mainThreadBlockedMs = Math.round(mainThreadBlockedMs);
  engine.dispose();
  results.done = true;
  log(results.errors.length ? `Finished with ${results.errors.length} error(s).` : 'All steps passed.');
}

main().catch((error) => {
  results.errors.push(`harness: ${error.message}`);
  results.done = true;
});
