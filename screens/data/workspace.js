import { html, nothing, render } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { buildCaseDataset } from '../../lib/analysis/data/case-dataset.js';
import { createAnalysisEngine } from '../../lib/analysis/runtime/client.js';
import { createAnalysisStore } from '../../lib/analysis/persistence/store.js';
import { href } from '../../lib/ui/router.js';
import { icon } from '../../lib/ui/icons.js';
import { action, DATA_SOURCES, fieldTypeLabel, provenance, runStatus, table } from './components.js';
import { number, percent } from './presentation.js';
import { createStudio, openSaved, studio } from './studio.js';
import { createExplore, explore, discover } from './explore.js';
import { createCohesion, cohesion, runCohesion } from './cohesion.js';

const VIEWS = [
  ['studio', 'Data Studio', 'chart', 'Choose records, compare values and save charts.'],
  ['explore', 'Explore', 'search', 'Find shared characteristics, differences between groups and changes over time.'],
  ['cohesion', 'Class Cohesion', 'users', 'Investigate shared facts, participant groups and proposed class definitions.'],
];

export function createDataWorkspace({ state, ui }) {
  const engine = createAnalysisEngine({ backend: 'worker' });
  const store = createAnalysisStore();
  const sessions = new Map();
  const loaded = new Map();
  let revision = 0;
  let tail = Promise.resolve();

  function schedule(work) {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  }

  function context(campaign) {
    let ctx = sessions.get(campaign.id);
    if (ctx) return ctx;
    ctx = {
      id: campaign.id, campaign, ui, store, engine, revision: -1, jobs: {}, datasets: {},
      studio: createStudio(), explore: createExplore(), cohesion: createCohesion(),
      records: [], collections: [], storageLoading: true, profiles: {}, refresh: ui.invalidate,
      async syncLibrary() {
        try {
          [ctx.records, ctx.collections] = await Promise.all([
            store.listAnalyses({ campaignId: ctx.id }), store.listCollections({ campaignId: ctx.id }),
          ]);
          ctx.storageError = '';
        } catch (error) {
          ctx.storageError = error.message;
        } finally {
          ctx.storageLoading = false;
          ctx.refresh();
        }
      },
      go(dataView) {
        ui.navigate({ name: 'data', campaignId: ctx.id, dataView });
      },
      prepare() {
        if (ctx.revision !== revision) {
          ctx.revision = revision;
          const input = { ...state, campaign: ctx.campaign };
          ctx.datasets = Object.fromEntries(DATA_SOURCES.map(([source]) => [source, buildCaseDataset(input, { population: source })]));
          return true;
        }
        return false;
      },
      datasetFor(id) {
        return Object.values(ctx.datasets).find((dataset) => dataset.id === id);
      },
      async run(key, request, commit, execute = (options) => engine.run(request, options)) {
        if (ctx.jobs[key]?.controller || ctx.deleted) return;
        const job = { controller: new AbortController(), progress: null, error: '' };
        ctx.jobs[key] = job;
        ctx.refresh();
        try {
          const dataset = ctx.datasetFor(request.dataset);
          if (!dataset) throw new Error('This data source is unavailable in the current campaign.');
          const signal = job.controller.signal;
          await schedule(async () => {
            signal.throwIfAborted();
            if (ctx.deleted) return;
            if (ctx.datasetFor(request.dataset)?.version !== dataset.version) {
              throw new Error('The campaign data changed while this analysis was queued. Run it again to use the new data.');
            }
            if (loaded.get(dataset.id) !== dataset.version) {
              await engine.loadDataset(dataset);
              loaded.set(dataset.id, dataset.version);
            }
            signal.throwIfAborted();
            const data = await execute({ signal, onProgress: (progress) => { job.progress = progress; ctx.refresh(); } });
            signal.throwIfAborted();
            if (!ctx.deleted) await commit(data);
          });
        } catch (error) {
          if (!job.controller.signal.aborted) job.error = error.message;
          else job.error = 'Analysis cancelled.';
        } finally {
          job.controller = null;
          ctx.refresh();
        }
      },
      async persist(work) {
        if (ctx.deleted) throw new Error('This campaign has been deleted.');
        return schedule(async () => {
          if (ctx.deleted) throw new Error('This campaign has been deleted.');
          return work();
        });
      },
      async save(input) {
        const saved = await ctx.persist(() => store.saveAnalysis({ ...input, campaignId: ctx.id }));
        await ctx.syncLibrary();
        return saved;
      },
      refreshLive() {
        if (ctx.jobs.live?.controller || ctx.deleted) return;
        const versionKey = Object.values(ctx.datasets).map((d) => d.version).join('|');
        if (ctx.lastLive === versionKey) return;
        ctx.lastLive = versionKey;
        void (async () => {
          try {
            const datasetVersions = Object.values(ctx.datasets);
            const current = await ctx.persist(async () => {
              for (const dataset of datasetVersions) await store.markStale(dataset.id, dataset.version);
              return store.listAnalyses({ campaignId: ctx.id });
            });
            for (const record of current) {
              if (!record.stale || record.mode !== 'live' || ctx.deleted) continue;
              await ctx.recalculate(record, 'live');
              if (ctx.jobs.live?.error === 'Analysis cancelled.') break;
            }
          } catch (error) {
            ctx.storageError = error.message;
          } finally {
            await ctx.syncLibrary();
            ctx.refreshLive();
          }
        })();
      },
      recalculate(record, key = 'studio', after = () => {}) {
        return ctx.run(key, record.request, async (outcome) => {
          await ctx.syncLibrary();
          after(outcome);
        }, (options) => store.recalculate(record.id, engine, options));
      },
      profile(source) {
        const dataset = ctx.datasets[source];
        return ctx.run('profile', { kind: 'dataset.profile', dataset: dataset.id }, (result) => { ctx.profiles[source] = result; });
      },
    };
    sessions.set(campaign.id, ctx);
    void ctx.syncLibrary();
    return ctx;
  }

  return {
    dataChanged() { revision += 1; },
    async forgetCampaign(id) {
      const ctx = sessions.get(id);
      if (ctx) {
        ctx.deleted = true;
        for (const job of Object.values(ctx.jobs)) job.controller?.abort();
        sessions.delete(id);
      }
      await schedule(async () => {
        for (const [source] of DATA_SOURCES) {
          const key = `campaign:${id}:${source}`;
          if (loaded.delete(key)) await engine.unloadDataset(key);
        }
        await store.deleteCampaign(id);
      });
    },
    render(target, campaign, view = 'studio', { analysisId, visit } = {}) {
      const ctx = context(campaign);
      ctx.campaign = campaign;
      const changed = ctx.prepare();
      // A saved analysis opened from its own address (for example from Search),
      // once per arrival so the person can then move on within Data Studio.
      if (analysisId && ctx.routedVisit !== visit && !ctx.storageLoading) {
        ctx.routedVisit = visit;
        const entry = ctx.records.find((record) => record.id === analysisId);
        if (entry) queueMicrotask(() => openSaved(ctx, entry));
        else ctx.studio.error = 'That saved analysis is no longer in this campaign.';
      }
      if (changed) queueMicrotask(() => ctx.refreshLive());
      if (ctx.showProfile && changed && ctx.profiles.participants && ctx.profiles.participants.provenance.dataset.version !== ctx.datasets.participants.version) {
        queueMicrotask(() => ctx.profile('participants'));
      }
      if (view === 'explore' && !ctx.explore.started && ctx.datasets.participants.rowCount) {
        ctx.explore.started = true;
        queueMicrotask(() => discover(ctx));
      }
      if (view === 'cohesion' && ctx.datasets.participants.rowCount && !ctx.cohesion.started) {
        ctx.cohesion.started = true;
        queueMicrotask(() => runCohesion(ctx));
      } else if (view === 'cohesion' && ctx.cohesion.active && !ctx.cohesion.active.frozen
        && ctx.cohesion.active.envelope.provenance.dataset.version !== ctx.datasets.participants.version
        && ctx.cohesion.autoVersion !== ctx.datasets.participants.version) {
        ctx.cohesion.autoVersion = ctx.datasets.participants.version;
        queueMicrotask(() => runCohesion(ctx, { active: true }));
      }
      const [, title, symbol, description] = VIEWS.find(([key]) => key === view);
      const dataset = ctx.datasets.participants;
      render(keyed(campaign.id, html`<div class="data-workspace">
        <div class="data-nav-row">
          <nav class="data-nav" aria-label="Data workspaces">
            ${VIEWS.map(([key, label, navIcon]) => html`<a href=${href({ name: 'data', campaignId: campaign.id, dataView: key })}
              aria-current=${key === view ? 'page' : 'false'}>${icon(navIcon, 16)}${label}</a>`)}
          </nav>
          <span class="data-local">${icon('success', 14)} On-device analysis</span>
        </div>
        <header class="data-hero">
          <div class="data-hero__copy"><span class="data-hero__icon">${icon(symbol, 23)}</span>
            <div><h1 class="page-title" tabindex="-1">${title}</h1><p class="page-subtitle">${description}</p></div>
          </div>
          <div class="data-hero__context"><strong>${number(dataset.rowCount)}</strong> participant records
            <span aria-hidden="true">·</span> ${action('Data profile', () => {
              ctx.showProfile = !ctx.showProfile;
              if (ctx.showProfile && ctx.profiles.participants?.provenance.dataset.version !== dataset.version) ctx.profile('participants');
              ctx.refresh();
            })}</div>
        </header>
        ${ctx.showProfile ? profilePanel(ctx) : nothing}
        ${ctx.storageError ? html`<p class="data-message data-message--warning" role="alert">Saved work could not be accessed. ${ctx.storageError} ${action('Retry', () => ctx.syncLibrary())}</p>` : nothing}
        ${runStatus(ctx.jobs.live)}
        ${keyed(view, view === 'explore' ? explore(ctx) : view === 'cohesion' ? cohesion(ctx) : studio(ctx))}
      </div>`), target);
    },
  };
}

function profilePanel(ctx) {
  const p = ctx.profiles.participants;
  return html`<section class="data-panel" aria-labelledby="data-profile-heading">
    <div class="data-panel__head"><div><h2 id="data-profile-heading">Campaign data profile</h2>
      <p>Field eligibility, coverage and source in the participant dataset.</p></div>
      ${action('Refresh profile', () => ctx.profile('participants'), { disabled: !!ctx.jobs.profile?.controller })}
    </div>
    ${runStatus(ctx.jobs.profile, p)}
    ${p ? html`${table(['Field', 'Type', 'Source', 'Recorded', 'Eligibility'], p.result.fields.map((f) =>
      [f.label, fieldTypeLabel(f), f.source, percent(f.completeness), f.eligible ? 'Eligible' : f.eligibilityReason]))}
      ${provenance(p)}` : nothing}
  </section>`;
}
