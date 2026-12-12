import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { openDialog, dialogHeader } from '../../lib/ui/dialog.js';
import { action, analysisFields, conditionEditor, conditionFilters, display, empty, fieldOptions, linkedRecordIds, linkedRecordsTable, provenance, runStatus,
  select, table } from './components.js';
import { heading, number, percent, presentation } from './presentation.js';
import { openSaved, saveAnalysisDialog, useDraft } from './studio.js';

const KIND_LABELS = { share: 'Key figure', breakdown: 'Breakdown', average: 'Typical value', distribution: 'Distribution' };
const kindLabel = (finding) => (finding.kind === 'breakdown' && finding.subject?.aspect?.startsWith('over-time') ? 'Over time'
  : KIND_LABELS[finding.kind] || heading(finding.kind));
const tierLabel = (finding) => (finding.evidence?.tier === 'lead' && finding.test?.p == null ? 'Descriptive' : heading(finding.evidence?.tier || 'lead'));

export const createExplore = () => ({
  started: false, envelope: null, choices: {}, dismissed: new Set(),
  field: '', only: '', filters: [], history: null,
});

export async function discover(ctx) {
  const s = ctx.explore;
  if (ctx.jobs.explore?.controller) return;
  const dataset = ctx.datasets.participants;
  let filters;
  try {
    filters = conditionFilters(s.filters);
    s.error = '';
  } catch (error) {
    s.error = error.message;
    ctx.refresh();
    return;
  }
  const request = {
    kind: 'explore.discover',
    population: filters.length ? { filter: { all: filters } } : undefined, dataset: dataset.id, budget: 'quick',
    directives: s.field ? { prioritise: [s.field] } : undefined,
    params: { maxFindings: 16, ...(s.only ? { generators: s.only === 'summaries' ? ['summaries', 'distributions'] : [s.only] } : {}) },
  };
  await ctx.run('explore', request, async ({ envelope, history }) => {
    await ctx.store.recordDiscovery(dataset.id, envelope, { campaignId: ctx.id });
    s.envelope = envelope;
    s.request = { ...request, seed: envelope.provenance.seed };
    s.history = history;
  }, async (options) => {
    const history = await ctx.store.historyForRequest(dataset.id);
    return { envelope: await ctx.engine.run({ ...request, params: { ...request.params, history } }, options), history };
  });
}

function saveFinding(ctx, finding) {
  const s = ctx.explore;
  // Keep the participant filings the finding was about with it, so a saved
  // stat still lists them once the campaign's records change.
  const dataset = ctx.datasets.participants;
  const linked = s.envelope?.provenance.dataset.version === dataset.version ? linkedRecordIds(dataset, finding, s.request.population) : null;
  if (linked) finding = { ...finding, linkedRowIds: linked.ids };
  const request = {
    kind: 'explore.recompute',
    dataset: s.request.dataset,
    population: s.request.population,
    directives: s.request.directives,
    budget: s.request.budget,
    seed: s.request.seed,
    params: { findingId: finding.id, generators: s.request.params.generators, history: s.history },
  };
  saveAnalysisDialog(ctx, { finding, request, result: { ...s.envelope, result: { finding } }, origin: 'explore', choice: s.choices[finding.id] });
}

function adapt(ctx, finding) {
  const request = ctx.explore.request;
  const studioSpec = finding.spec;
  useDraft(ctx, {
    ...request, kind: 'studio.run',
    population: { ...request.population, ...studioSpec.population },
    params: { analysis: studioSpec.analysis, visualization: studioSpec.visualization },
    directives: { ...request.directives, ...studioSpec.directives },
  }, finding.title);
  ctx.go('studio');
}

function investigation(ctx, finding) {
  const s = ctx.explore;
  const dataset = ctx.datasets.participants;
  const fields = analysisFields(dataset).filter((f) => finding.fields.includes(f.key));
  const matchingVersion = dataset.version === s.envelope.provenance.dataset.version;
  const records = matchingVersion ? linkedRecordIds(dataset, finding, s.request.population) : null;
  const linked = records ? records.linked : true;
  const model = presentation(null, { finding });
  const evidence = finding.evidence;
  openDialog({ size: 'lg', content: (dialog) => html`
    ${dialogHeader(dialog, { title: finding.title, description: 'Finding details' })}
    <div class="dialog__body data-stack">
      ${display(model, s.choices[finding.id], (choice) => { s.choices[finding.id] = choice; dialog.update(); ctx.refresh(); })}
      <details class="data-detail"><summary>How this was calculated</summary>
      <div class="data-facts-grid">
        <div><h3>Method</h3><p>${typeof finding.method === 'string' ? finding.method : heading(finding.method?.algorithm || finding.test?.test || finding.kind)}</p></div>
        <div><h3>Evidence</h3><p>${tierLabel(finding)} ${Number.isFinite(evidence?.q) ? `· q = ${number(evidence.q)}` : ''}</p></div>
        <div><h3>Records represented</h3><p>${finding.coverage ? `${number(finding.coverage.count)} records · ${percent(finding.coverage.share)}` : 'Unavailable'}</p></div>
      </div>
      ${finding.test ? table(['Test measure', 'Result'], Object.entries(finding.test).filter(([, v]) => typeof v === 'number' || typeof v === 'string').map(([key, v]) => [heading(key), typeof v === 'number' ? number(v) : v])) : nothing}
      ${finding.measures && Object.keys(finding.measures).length ? html`<details class="data-detail"><summary>Underlying measurements</summary><pre>${JSON.stringify(finding.measures, null, 2)}</pre></details>` : nothing}
      ${matchingVersion ? fields.filter(f => f.derivedFrom).map(f => html`<p>${f.label} is derived from ${dataset.fields.find(source => source.key === f.derivedFrom)?.label || f.derivedFrom}.</p>`) : nothing}
      </details>
      <ul>${[...new Set([...(evidence?.reasons || []), ...finding.caveats])].map((reason) => html`<li>${reason}</li>`)}</ul>
      <details class="data-detail"><summary>${linked ? 'Linked participant filings' : 'Participant filings included in the analysis'}${records ? ` (${number(records.ids.length)})` : ''}</summary>
        ${records ? linkedRecordsTable(ctx.id, dataset, records.ids, fields.map((f) => f.key))
          : html`<p>The campaign has changed since this finding was calculated. Refresh to inspect current records.</p>`}
      </details>
      ${provenance(s.envelope)}
    </div>
    <footer class="dialog__footer">
      ${finding.spec?.analysis ? action('Adjust in Data Studio', () => { dialog.close(); adapt(ctx, finding); }) : nothing}
      ${action('Save to Data Studio', () => { dialog.close(); saveFinding(ctx, finding); }, { primary: true })}
    </footer>` });
}

function discoveryCard(ctx, finding, index) {
  const s = ctx.explore;
  const model = presentation(null, { finding });
  const selected = s.choices[finding.id] || model.alternatives[0];
  const wide = ['line', 'scatter', 'projection', 'stackedBar', 'patternBars'].includes(model.spec?.type) || index === 0 && model.headline === null;
  const saved = ctx.records.find((entry) => entry.origin.environment === 'explore' && entry.origin.findingId === finding.id);
  return html`<article class=${`data-finding${wide ? ' data-finding--wide' : ''}${selected === 'statistic' ? ' data-finding--statistic' : ''}`}>
    <div class="data-card__eyebrow"><span>${kindLabel(finding)}</span><span class="data-tag" data-tier=${finding.evidence?.tier || 'lead'}>${tierLabel(finding)}</span></div>
    <h2><button type="button" class="data-title-button" @click=${() => investigation(ctx, finding)}>${finding.title}</button></h2>
    ${display(model, selected, (choice) => { s.choices[finding.id] = choice; ctx.refresh(); }, { compact: true })}
    <footer class="data-actions">
      ${action('Investigate', () => investigation(ctx, finding))}
      ${action(saved ? 'View in Data Studio' : 'Save to Data Studio', () => {
        if (!saved) return saveFinding(ctx, finding);
        openSaved(ctx, saved);
        ctx.go('studio');
      })}
      <button type="button" class="button button--ghost button--small data-dismiss" @click=${async () => {
        try {
          await ctx.persist(() => ctx.store.markFinding(ctx.datasets.participants.id, finding, 'dismissed'));
          s.dismissed.add(finding.id);
        } catch (error) { s.error = error.message; }
        ctx.refresh();
      }}>Dismiss<span class="data-sr-only"> ${finding.title}</span></button>
    </footer>
  </article>`;
}

export function explore(ctx) {
  const s = ctx.explore;
  const dataset = ctx.datasets.participants;
  const job = ctx.jobs.explore;
  const result = s.envelope?.result;
  const cards = (result?.findings || []).filter((f) => !s.dismissed.has(f.id));
  return html`<div class="data-stack">
    ${dataset.rowCount ? html`<section class="data-actions data-explore-tools" aria-label="Discovery feed controls">
      <details class="data-explore-filter"><summary>Choose what to explore</summary>
        <div class="data-explore-filter__body data-form">
          ${select('Prioritise a field', s.field, [['', 'Any field'], ...fieldOptions(analysisFields(dataset).filter((f) => f.eligible))],
            (field) => { s.field = field; ctx.refresh(); }, { disabled: !!job?.controller })}
          ${select('Type of finding', s.only, [['', 'All finding types'], ['summaries', 'Simple summaries'], ['distributions', 'Distributions'], ['associations', 'Associations'],
            ['temporal', 'Trends and timing'], ['patterns', 'Shared patterns'], ['clusters', 'Groups of similar participants']],
            (only) => { s.only = only; ctx.refresh(); }, { disabled: !!job?.controller })}
          ${conditionEditor(s.filters, analysisFields(dataset), (filters) => { s.filters = filters; ctx.refresh(); }, { addLabel: 'Limit records to explore' })}
          ${action('Search with these settings', () => discover(ctx), { disabled: !!job?.controller })}
        </div>
      </details>
      ${action(result ? 'Refresh discoveries' : 'Discover findings', () => discover(ctx), { primary: true, disabled: !!job?.controller })}
    </section>` : nothing}
    ${s.error ? html`<p role="alert" class="data-message data-message--warning">${s.error}</p>` : nothing}
    ${runStatus(job, s.envelope)}
    ${s.envelope && s.envelope.provenance.dataset.version !== dataset.version ? html`<p class="data-message">Campaign data has changed. Refresh to explore the current records.</p>` : nothing}
    ${cards.length ? html`<div class="data-feed-meta"><span>${number(cards.length)} findings</span>
      <span>Discovery round ${(result.feed?.round ?? 0) + 1}${result.feed?.repeated ? ` · ${number(result.feed.repeated)} shown in recent rounds` : ''}${result.feed?.exhausted ? ' · few unseen findings remain' : ''}</span></div>
      <div class="data-gallery">${repeat(cards, (f) => f.id, (f, i) => discoveryCard(ctx, f, i))}</div>`
      : job?.controller ? nothing : result?.insufficient || dataset.rowCount < 10
        ? empty('More records needed', 'Add participant filings, or broaden the filters to include more records.')
        : empty('No findings in this round', result?.feed?.exhausted ? 'The current search has few unseen results left. Focus on a field or refresh to try another discovery round.' : 'Refresh to look for findings in your campaign data.')}
  </div>`;
}
