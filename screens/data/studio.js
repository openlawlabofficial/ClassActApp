import { html, nothing } from 'lit-html';
import { compareResults } from '../../lib/analysis/persistence/store.js';
import { confirmDialog } from '../../lib/ui/dialog.js';
import { action, analysisFields, DATA_SOURCES, checkbox, conditionEditor, conditionFilters, describeFilter, display, editorDialog, empty,
  fieldOptions, input, linkedRecordIds, linkedRecordsTable, options, provenance, runStatus, select, table } from './components.js';
import { heading, number, percent, presentation } from './presentation.js';

const METHODS = [
  ['aggregate', 'Count or summarise records'], ['distribution', 'See how values are distributed'], ['summary', 'Summarise selected fields'],
  ['compare', 'Group comparison'], ['crosstab', 'Compare two categories'], ['timeseries', 'Time series'],
  ['scatter', 'Plot two numeric or date fields'], ['correlation', 'Compare numeric relationships'], ['patterns', 'Shared patterns'],
  ['clusters', 'Find groups of similar records'], ['subgroups', 'Find groups with different outcomes'], ['interactions', 'Compare combinations of factors'],
  ['outliers', 'Outlier detection'], ['projection', 'Map similar records'],
];
const AGGREGATES = ['count', 'share', 'distinct', 'sum', 'mean', 'median', 'min', 'max'];
const INTERVALS = ['day', 'week', 'month', 'quarter', 'year'];
/** Date fields recorded by month or year are not offered finer groupings. */
const intervalsFor = (field) => INTERVALS.slice(INTERVALS.indexOf({ month: 'month', year: 'year' }[field?.datePrecision] || 'day'));
const allowedInterval = (field, interval) => (intervalsFor(field).includes(interval) ? interval : intervalsFor(field)[0]);
/** Calculations that also apply to dates (earliest, latest, middle date). */
const DATE_AGGREGATES = new Set(['min', 'max', 'median']);
const ORIGINS = { studio: 'Data Studio', explore: 'Explore', cohesion: 'Class Cohesion' };
const MODE_OPTIONS = [['live', 'Live · updates with campaign data'], ['frozen', 'Frozen · preserves this result']];
const calculationLabels = { count: 'Number of records', share: 'Share of records', distinct: 'Number of different values', sum: 'Total', mean: 'Average', median: 'Median', min: 'Lowest value', max: 'Highest value' };
const methodLabels = {
  spearman: 'Compare ranks (Spearman)', pearson: 'Compare linear relationships (Pearson)',
  fpmax: 'Maximal qualifying combinations (FPmax)', fpgrowth: 'All qualifying combinations (FP-growth)',
  closed: 'Omit shorter combinations with identical membership', apriori: 'All qualifying combinations (Apriori)',
  hdbscan: 'Find dense groups at different scales (HDBSCAN)', dbscan: 'Find dense groups within a fixed distance (DBSCAN)',
  hierarchical: 'Build a hierarchy of groups', kmeans: 'Group numeric values (k-means)',
  kmodes: 'Group categories (k-modes)', kprototypes: 'Group numbers and categories (k-prototypes)',
  pcoa: 'Map distances between records (PCoA)', pca: 'Map the main directions of variation (PCA)',
  umap: 'Map local neighbourhoods (UMAP)', tsne: 'Map nearby records (t-SNE)',
};
const optionList = (values) => values.map((value) => [value, methodLabels[value] || heading(value)]);
const values = (event) => [...event.target.selectedOptions].map((option) => option.value);

const defaultAnalysis = (type = 'aggregate') => {
  if (type === 'aggregate') return { type, groupBy: [], measures: [{ agg: 'count' }], includeMissing: false };
  if (type === 'timeseries') return { type, interval: 'month', measure: { agg: 'count' } };
  if (type === 'clusters') return { type, algorithm: 'hdbscan' };
  if (type === 'correlation') return { type, method: 'spearman' };
  if (type === 'projection') return { type, method: 'pcoa' };
  if (type === 'patterns') return { type, algorithm: 'fpmax', rules: false };
  return { type };
};
const newDraft = () => ({ source: 'participants', analysis: defaultAnalysis(), population: {}, filters: [], budget: 'quick' });

export const createStudio = () => ({
  draft: newDraft(), view: 'builder', selection: new Set(), filter: '', origin: '', collection: '',
  choice: null, draftChoice: null, selectedId: null, builderId: null, result: null, request: null, lastDraft: null, snapshot: null,
});

export function useDraft(ctx, request, title) {
  const s = ctx.studio;
  const source = Object.entries(ctx.datasets).find(([, dataset]) => dataset.id === request.dataset)?.[0] || 'participants';
  s.draft = {
    source, analysis: structuredClone(request.params.analysis), population: structuredClone(request.population || {}),
    directives: structuredClone(request.directives || {}), filters: [], budget: request.budget ?? 'quick',
    seed: request.seed, queryBackend: request.params.queryBackend, visualization: request.params.visualization,
  };
  s.title = title;
  s.builderId = null;
  s.view = 'builder';
  s.result = null;
  s.request = null;
  s.draftChoice = null;
  ctx.refresh();
}

export function runStudio(ctx) {
  const s = ctx.studio;
  const d = s.draft;
  try {
    validate(d.analysis);
    const rules = [d.population.filter, ...conditionFilters(d.filters)].filter(Boolean);
    const analysis = d.analysis.type === 'aggregate' ? {
      ...d.analysis, measures: d.analysis.measures.map((measure, i) => ({
        ...measure, as: measure.as ?? `measure_${i + 1}`,
        label: measure.label ?? [heading(measure.agg), ctx.datasets[d.source].fields.find((f) => f.key === measure.field)?.label].filter(Boolean).join(' · '),
      })),
    } : d.analysis;
    const request = {
      kind: 'studio.run', dataset: ctx.datasets[d.source].id, budget: d.budget, seed: d.seed,
      population: { ...d.population, filter: rules.length === 1 ? rules[0] : rules.length ? { all: rules } : undefined },
      directives: d.directives,
      params: { analysis, queryBackend: d.queryBackend || 'auto', visualization: d.visualization },
    };
    return ctx.run('studio', request, (result) => {
      if (s.draft !== d) return;
      s.result = result;
      s.request = { ...request, seed: result.provenance.seed };
      s.lastDraft = d;
    });
  } catch (error) {
    ctx.jobs.studio = { error: error.message };
    ctx.refresh();
  }
}

function validate(a) {
  const required = {
    distribution: ['field'], compare: ['field', 'groupBy'], crosstab: ['rows', 'columns'],
    timeseries: ['dateField'], scatter: ['x', 'y'], subgroups: ['target'], interactions: ['target'],
  };
  if (required[a.type]?.some((key) => !a[key] || (key === 'target' && !a[key].field && typeof a[key] !== 'string'))) {
    throw new Error('Choose the fields required by this method.');
  }
  if ((a.type === 'scatter' && a.x === a.y) || (a.type === 'crosstab' && a.rows === a.columns)
    || (a.type === 'compare' && a.field === a.groupBy)) throw new Error('Choose two different fields.');
  const measures = a.type === 'timeseries' ? [a.measure] : a.measures || [];
  if (measures.some((m) => !['count', 'share'].includes(m.agg) && !m.field)) throw new Error('Choose a field for each selected aggregation.');
}

function multiField(label, all, chosen, change) {
  return html`<label class="data-field"><span>${label}</span>
    <select aria-label=${label} multiple size="4" @change=${(event) => change(values(event))}>
      ${all.map((f) => html`<option value=${f.key} ?selected=${(chosen || []).includes(f.key)}>${f.label}</option>`)}
    </select></label>`;
}

function methodFields(a, fields, patch) {
  const numbers = fields.filter((f) => f.type === 'numeric');
  const dates = fields.filter((f) => f.type === 'temporal');
  const fieldFor = (key) => fields.find((f) => f.key === key);
  const groups = fields.filter((f) => ['categorical', 'binary', 'ordinal', 'multi', 'temporal'].includes(f.type));
  const fld = (label, key, pool = fields, emptyLabel = 'Choose a field') =>
    select(label, a[key] || '', [['', emptyLabel], ...fieldOptions(pool)], (value) => patch({ [key]: value || undefined }));
  const grouping = (i) => {
    const value = a.groupBy[i];
    return select(`Group by${i ? ' (second field)' : ''}`, value?.field || value || '', [['', 'None'], ...fieldOptions(fields.filter((f) =>
      f.type !== 'interval' && !a.groupBy.some((g, j) => j !== i && (g.field || g) === f.key)))],
    (key) => {
      const next = [...a.groupBy];
      if (key) {
        const field = fields.find((f) => f.key === key);
        next[i] = field.type === 'temporal' ? { field: key, interval: allowedInterval(field, 'month') } : key;
      } else next.splice(i, 1);
      patch({ groupBy: next });
    });
  };
  const measure = (m, change, id = 0) => html`
    ${select(id ? `Calculation ${id + 1}` : 'Calculation', m.agg, AGGREGATES.map(key => [key, calculationLabels[key]]), (agg) => change({ agg }))}
    ${!['count', 'share'].includes(m.agg) ? select(id ? `Field to calculate ${id + 1}` : 'Field to calculate', m.field || '',
      [['', 'Choose a field'], ...fieldOptions(m.agg === 'distinct' ? fields : DATE_AGGREGATES.has(m.agg) ? [...numbers, ...dates] : numbers)], (field) => change({ ...m, field })) : nothing}`;
  switch (a.type) {
    case 'aggregate': return html`${grouping(0)}${a.groupBy.length ? grouping(1) : nothing}
      ${a.groupBy.map((g, i) => g.interval ? select(`Date grouping ${i + 1}`, allowedInterval(fieldFor(g.field), g.interval), optionList(intervalsFor(fieldFor(g.field))),
        (interval) => patch({ groupBy: a.groupBy.map((item, j) => j === i ? { ...g, interval } : item) })) : nothing)}
      ${a.measures.map((m, i) => measure(m, (next) => patch({ measures: a.measures.map((item, j) => j === i ? next : item) }), i))}
      <div class="data-actions">${a.measures.length < 4 ? action('Add measure', () => patch({ measures: [...a.measures, { agg: 'count' }] })) : nothing}
        ${a.measures.length > 1 ? action('Remove last measure', () => patch({ measures: a.measures.slice(0, -1) })) : nothing}</div>
      ${checkbox('Include records with missing grouping values', a.includeMissing !== false, (includeMissing) => patch({ includeMissing }))}`;
    case 'distribution': {
      const type = fields.find((f) => f.key === a.field)?.type;
      return html`${fld('Field to examine', 'field')}
        ${type === 'numeric' ? input('Number of ranges in chart (optional)', a.bins, (value) => patch({ bins: value ? Math.max(1, Math.min(80, Number(value))) : undefined }), 'number', { min: 1, max: 80 })
          : ['temporal', 'interval'].includes(type) ? select('Interval', allowedInterval(fieldFor(a.field), a.interval || 'month'), optionList(intervalsFor(fieldFor(a.field))), (interval) => patch({ interval }))
            : type ? checkbox('Show shares of all records', a.share, (share) => patch({ share })) : nothing}`;
    }
    case 'summary': return multiField('Fields to summarise (leave blank for all eligible fields)', fields, a.fields, (keys) => patch({ fields: keys.length ? keys : undefined }));
    case 'correlation': return html`${multiField('Numeric variables (all if none selected)', numbers, a.fields, (keys) => patch({ fields: keys.length ? keys : undefined }))}
      ${select('Correlation method', a.method || 'spearman', optionList(['spearman', 'pearson']), (method) => patch({ method }))}`;
    case 'compare': return html`${fld('Field to compare', 'field', fields.filter((f) => f.type !== 'interval'))}${fld('Group by', 'groupBy', groups)}`;
    case 'crosstab': return html`${fld('Rows', 'rows', groups)}${fld('Columns', 'columns', groups)}
      ${select('Show each cell as', a.normalize || 'none', [['none', 'Show counts'], ['row', 'Percentage of its row'], ['column', 'Percentage of its column'], ['all', 'Percentage of all records']], (normalize) => patch({ normalize }))}`;
    case 'scatter': return html`${fld('X variable', 'x', [...numbers, ...dates])}${fld('Y variable', 'y', [...numbers, ...dates])}${fld('Colour by', 'colorBy', groups.filter((f) => f.type !== 'multi' && f.type !== 'temporal'), 'None')}`;
    case 'timeseries': return html`${fld('Date field', 'dateField', dates)}
      ${select('Interval', allowedInterval(fieldFor(a.dateField), a.interval || 'month'), optionList(intervalsFor(fieldFor(a.dateField))), (interval) => patch({ interval }))}
      ${fld('Split into series by', 'groupBy', groups.filter((f) => f.type !== 'temporal'), 'None')}
      ${measure(a.measure || { agg: 'count' }, (next) => patch({ measure: next, cumulative: next.agg === 'count' && a.cumulative }))}
      ${(a.measure?.agg || 'count') === 'count' ? checkbox('Cumulative counts', a.cumulative, (cumulative) => patch({ cumulative })) : nothing}`;
    case 'patterns': return html`${select('Pattern method', a.algorithm || 'fpmax', optionList(['fpmax', 'fpgrowth', 'closed', 'apriori']), (algorithm) => patch({ algorithm }))}
      ${checkbox('Show how often one characteristic accompanies another', a.rules !== false, (rules) => patch({ rules }))}`;
    case 'subgroups':
    case 'interactions': return html`
      ${select('Outcome', a.target?.field || a.target || '', [['', 'Choose a field'], ...fieldOptions(fields.filter((f) =>
        (a.type === 'interactions' ? ['categorical', 'ordinal', 'binary'] : ['categorical', 'ordinal', 'binary', 'numeric', 'multi']).includes(f.type)))],
        (field) => patch({ target: field ? (a.type === 'interactions' ? field : { field }) : undefined }))}
      ${a.target && a.type === 'subgroups' && !['numeric', 'binary'].includes(fields.find((f) => f.key === a.target?.field)?.type)
        ? input('Outcome value', a.target.value, (value) => patch({ target: { ...a.target, value } })) : nothing}
      ${a.type === 'interactions' ? multiField('Factors (automatic if none selected)', fields, a.factors, (factors) => patch({ factors: factors.length ? factors : undefined })) : nothing}`;
    case 'clusters': return select('Clustering algorithm', a.algorithm || 'hdbscan', optionList(['hdbscan', 'dbscan', 'hierarchical', 'kmeans', 'kmodes', 'kprototypes']), (algorithm) => patch({ algorithm, params: undefined }));
    case 'projection': return select('Projection method', a.method || 'pcoa', optionList(['pcoa', 'pca', 'umap', 'tsne']), (method) => patch({ method }));
    default: return nothing;
  }
}

function builder(ctx) {
  const s = ctx.studio;
  const d = s.draft;
  const dataset = ctx.datasets[d.source];
  const fields = analysisFields(dataset);
  const busy = !!ctx.jobs.studio?.controller;
  const update = (patch) => { s.draft = { ...s.draft, ...patch }; ctx.refresh(); };
  const existing = ctx.records.find((record) => record.id === s.builderId);
  const runMatches = s.lastDraft === d && s.result?.provenance.dataset.version === dataset.version;
  return html`<div class="data-studio-grid">
    <section class="data-panel" aria-labelledby="data-builder-title">
      <div class="data-panel__head"><div><h2 id="data-builder-title">Analysis builder</h2><p>${s.title || 'Choose the records to examine and the question you want to answer.'}</p></div></div>
      <form class="data-form" @submit=${(event) => { event.preventDefault(); runStudio(ctx); }}>
        <fieldset class="data-form" ?disabled=${busy}>
          ${select('Data source', d.source, DATA_SOURCES, (source) => update({ source, analysis: defaultAnalysis(d.analysis.type),
            population: {}, directives: {}, filters: [] }))}
          ${select('Analysis to run', d.analysis.type, METHODS, (type) => update({ analysis: defaultAnalysis(type) }))}
          ${methodFields(d.analysis, fields, (patch) => update({ analysis: { ...d.analysis, ...patch } }))}
          ${d.population.filter || d.population.rowIds || d.population.excludeRowIds?.length ? html`
            <div class="data-message"><strong>Population from source analysis</strong>
              <p>${d.population.filter ? describeFilter(d.population.filter, fields) : 'Uses selected records.'}
                ${d.population.rowIds ? ` · ${number(d.population.rowIds.length)} selected` : ''}
                ${d.population.excludeRowIds?.length ? ` · ${number(d.population.excludeRowIds.length)} excluded` : ''}</p>
              ${action('Remove inherited record restrictions', () => update({ population: {} }))}
            </div>` : nothing}
          <details class="data-detail" ?open=${d.filters.length > 0}><summary>Filter records</summary>
            ${conditionEditor(d.filters, fields, (filters) => update({ filters }))}
          </details>
          ${input('Chart title (optional)', d.visualization?.title, (title) => update({ visualization: title.trim() ? { title } : undefined }))}
          <details class="data-detail"><summary>Advanced search settings</summary>${select('Search depth', typeof d.budget === 'string' ? d.budget : d.budget.mode, [['quick', 'Standard'], ['deep', 'Extended (takes longer)']], (budget) => update({ budget }))}</details>
          <button type="submit" class="button" ?disabled=${!dataset.rowCount}>${busy ? 'Running…' : 'Run analysis'}</button>
          ${!dataset.rowCount ? html`<span class="data-muted">This source has no records. Import records to run an analysis.</span>` : nothing}
        </fieldset>
      </form>
    </section>
    <section class="data-panel data-result" aria-labelledby="data-result-title">
      <div class="data-panel__head"><div><h2 id="data-result-title">Analysis result</h2><p>${s.result?.result?.visualization?.title || 'Choose an analysis and select Run analysis to see the result.'}</p></div>
        ${s.result && runMatches ? html`<div class="data-actions">
          ${existing?.mode === 'live' ? action('Update analysis', () => saveAnalysisDialog(ctx, {
            existing, request: s.request, result: s.result, choice: s.draftChoice,
          })) : nothing}
          ${action(existing ? 'Save as new' : 'Save analysis', () => saveAnalysisDialog(ctx, {
            title: s.title || s.result.result.visualization?.title, request: s.request, result: s.result, choice: s.draftChoice,
          }), { primary: true })}</div>` : nothing}
      </div>
      ${runStatus(ctx.jobs.studio, s.result)}
      ${s.result ? html`${!runMatches ? html`<p class="data-message">Showing the previous calculation. Run again to apply the current settings and data.</p>` : nothing}
        ${renderAnalysis(ctx, { request: s.request, result: s.result, choice: s.draftChoice }, (choice) => { s.draftChoice = choice; ctx.refresh(); })}`
        : empty('Ready when you are', 'Results will appear here with the relevant table or chart and information about the method.', html`<span class="data-empty__icon">${number(dataset.rowCount)}</span>`)}
    </section>
  </div>`;
}

export function saveAnalysisDialog(ctx, { title, request, result, finding, origin = 'studio', choice, existing }) {
  const groupSnapshot = finding?.focus?.type === 'group';
  editorDialog(existing ? 'Update saved analysis' : 'Save to Data Studio', () => html`
    <label class="data-field"><span>Title</span><input name="title" .value=${existing?.title || title || finding?.title || 'Untitled analysis'} required maxlength="120" /></label>
    <label class="data-field"><span>Tags (comma separated)</span><input name="tags" .value=${existing?.tags?.join(', ') || ''} maxlength="220" /></label>
    <label class="data-field"><span>Notes</span><textarea name="notes" rows="3">${existing?.notes || ''}</textarea></label>
    ${existing ? nothing : html`<label class="data-field"><span>Save mode</span><select name="mode">${options(groupSnapshot ? [MODE_OPTIONS[1]] : MODE_OPTIONS, origin === 'cohesion' ? 'frozen' : 'live')}</select></label>`}
  `, async (data) => {
    const title = data.get('title').trim();
    if (!title) throw new Error('Enter a title.');
    const metadata = { title, tags: data.get('tags').split(',').map((tag) => tag.trim()).filter(Boolean), notes: data.get('notes').trim() };
    const visualization = choice ? { representation: choice } : undefined;
    const record = existing
      ? await ctx.persist(() => ctx.store.updateAnalysis(existing.id, { ...metadata, request, result, visualization }))
      : await ctx.save({ ...metadata, request, result, finding, origin, mode: data.get('mode'), visualization });
    await ctx.syncLibrary();
    if (origin === 'explore' && finding) {
      await ctx.persist(() => ctx.store.markFinding(request.dataset, finding, 'saved'));
    }
    if (origin === 'studio') openSaved(ctx, record);
    else ctx.refresh();
  }, { description: 'Save the result, the calculation settings and the data version on this device.' });
}

export function renderAnalysis(ctx, entry, onChoice) {
  const envelope = entry.result;
  const result = envelope?.result;
  const finding = result?.finding ?? (envelope?.kind === 'explore.recompute' ? null : entry.finding);
  if (!result) return empty('Awaiting result', 'Refresh this analysis to calculate the result.');
  if (result.insufficient) return empty('Insufficient data', result.message || 'This method needs more recorded values.');
  if (result.reproduced === false) return empty('Finding not reproduced', result.note);
  const analysis = entry.request?.params?.analysis;
  const { type, id: focusId } = entry.finding?.focus ?? {};
  const higher = type === 'higher' ? result.higherOrder?.relationships.find((r) => r.id === focusId) : null;
  const pattern = type === 'pattern' ? result.patterns?.find((p) => p.label === focusId) : null;
  const group = type === 'group' ? result.clusters?.find((g) => g.label === focusId)
    : null;
  if ((type === 'higher' && !higher) || (type === 'pattern' && !pattern) || (type === 'group' && !group)) {
    return empty('Finding not reproduced', 'This structure does not appear in the saved result.');
  }
  const spec = higher?.visualization ?? finding?.visualization
    ?? (group ? { type: 'bar', title: group.name, data: { categories: group.distinguishing.map((c) => c.label),
      values: group.distinguishing.map((c) => c.shareIn) }, encoding: { valueLabel: 'Share in group', horizontal: true } } : null)
    ?? (pattern ? { type: 'patternBars', title: pattern.label, data: { patterns: [{ label: pattern.label, share: pattern.support, count: pattern.count }] } } : null)
    ?? result.visualization ?? result.visualizations?.groups;
  const model = presentation(result, { analysis, finding, spec, dataset: ctx.datasetFor(entry.request?.dataset),
    caption: higher?.summary ?? (type === 'bridge' ? result.summary?.join(' ') : undefined) });
  return html`
    ${spec || model.headline !== null ? display(model, entry.choice ?? entry.visualization?.representation, onChoice) : html`<p>${model.caption || 'No chart is available for this result.'}</p>`}
    ${(finding?.test || result.test || result.pairs?.length) ? html`<details class="data-detail"><summary>Statistical evidence</summary>
      ${result.pairs ? table(['Variable A', 'Variable B', 'Correlation', 'Paired records', 'p', 'q'], result.pairs.map((p) => [p.a, p.b, p.r, p.n, p.p, p.q]))
        : table(['Measure', 'Value'], Object.entries(finding?.test || result.test).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
          .map(([key, v]) => [heading(key), typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v]))}
      ${finding?.evidence ? html`<p>${heading(finding.evidence.tier)}. ${finding.evidence.reasons.join(' ')}</p>` : nothing}</details>` : nothing}
    ${studioMeasures(result)}
    ${provenance(envelope)}`;
}

function studioMeasures(result) {
  const distribution = result.stats;
  const numeric = result.type === 'summary' ? result.fields.filter((field) => field.stats?.n) : [];
  return html`
    ${distribution?.n ? html`<details class="data-detail"><summary>Descriptive statistics</summary>
      ${table(['Measure', 'Value'], Object.entries(distribution).filter(([, value]) => typeof value === 'number').map(([key, value]) => [heading(key), value]))}
      ${distribution.meanCI ? html`<p>95% interval for the mean: ${distribution.meanCI.map(number).join(' to ')}.</p>` : nothing}
    </details>` : nothing}
    ${numeric.length ? html`<details class="data-detail"><summary>Numeric field statistics</summary>
      ${table(['Field', 'Recorded', 'Mean', 'Median', 'Standard deviation', 'Min', 'Max'],
        numeric.map(({ label, stats }) => [label, stats.n, stats.mean, stats.median, stats.sd, stats.min, stats.max]))}</details>` : nothing}
    ${result.rules ? html`<details class="data-detail"><summary>Association rules (${number(result.rules.length)})</summary>
      ${table(['Rule', 'Support', 'Confidence', 'Lift', 'Adjusted q'], result.rules.map((r) => [r.label, percent(r.support), percent(r.confidence), r.lift, r.q]))}</details>` : nothing}
    ${result.trend ? html`<details class="data-detail"><summary>Time series evidence</summary>
      ${table(['Mann–Kendall trend', 'Tau', 'p', 'Change points'],
        [[result.trend.trend, result.trend.tau, result.trend.p, result.changePoints?.breakpoints?.join(', ') || 'None detected']])}</details>` : nothing}
  `;
}

function editMetadata(ctx, entry) {
  editorDialog('Edit saved analysis', () => html`
    <label class="data-field"><span>Title</span><input name="title" .value=${entry.title} required /></label>
    <label class="data-field"><span>Tags (comma separated)</span><input name="tags" .value=${entry.tags.join(', ')} /></label>
    <label class="data-field"><span>Notes</span><textarea name="notes" rows="4">${entry.notes}</textarea></label>
  `, async (data) => {
    await ctx.persist(() => ctx.store.updateAnalysis(entry.id, { title: data.get('title').trim() || entry.title,
      notes: data.get('notes').trim(), tags: data.get('tags').split(',').map((tag) => tag.trim()).filter(Boolean) }));
    await ctx.syncLibrary();
  });
}

export function openSaved(ctx, entry) {
  const s = ctx.studio;
  s.selectedId = entry.id;
  s.choice = entry.visualization?.representation;
  s.snapshot = null;
  s.view = 'saved';
  ctx.refresh();
}

function saved(ctx, entry) {
  const s = ctx.studio;
  const busy = !!ctx.jobs.studio?.controller;
  const current = s.snapshot ? { ...entry, request: s.snapshot.request, result: s.snapshot.result } : entry;
  return html`<section class="data-panel data-result">
    <div class="data-panel__head"><div><div class="data-meta">${ORIGINS[entry.origin.environment]} · ${entry.mode === 'live' ? 'Live analysis' : 'Frozen analysis'}</div>
      <h2>${entry.title}</h2>${entry.notes ? html`<p>${entry.notes}</p>` : nothing}
      ${entry.stale ? html`<span class="data-tag">Updates pending</span>` : nothing}</div>
      <div class="data-actions">
        ${action(entry.mode === 'frozen' ? 'Recalculate snapshot' : 'Refresh', () => ctx.recalculate(entry, 'studio', async () => {
          if (entry.mode !== 'frozen' || s.selectedId !== entry.id) return;
          const snapshots = await ctx.store.listSnapshots(entry.id);
          s.snapshot = snapshots.at(-1);
          ctx.refresh();
        }), { disabled: busy || !!ctx.jobs.live?.controller || entry.finding?.focus?.type === 'group' })}
        ${action('Edit details', () => editMetadata(ctx, entry))}
        ${entry.request.kind === 'studio.run' ? action(entry.mode === 'frozen' ? 'Open in builder as copy' : 'Edit in builder', () => {
          useDraft(ctx, entry.request, entry.title);
          s.builderId = entry.id;
          s.draftChoice = entry.visualization?.representation;
        }) : nothing}
        ${entry.request.kind === 'explore.recompute' && (current.result?.result.finding || entry.finding)?.spec?.analysis
          ? action('Adapt in builder', () => {
            const spec = (current.result?.result.finding || entry.finding).spec;
            useDraft(ctx, { ...entry.request, kind: 'studio.run',
              population: { ...entry.request.population, ...spec.population },
              directives: { ...entry.request.directives, ...spec.directives },
              params: { analysis: spec.analysis, visualization: spec.visualization } }, entry.title);
          }) : nothing}
        ${action('Duplicate', () => ctx.save({ ...entry, id: undefined, origin: entry.origin.environment, title: `${entry.title} (copy)` })
          .then((copy) => openSaved(ctx, copy)).catch((err) => studioError(ctx, err)))}
        ${action('Delete', async () => {
          if (!await confirmDialog({ title: 'Delete saved analysis?', body: 'The saved analysis and its snapshots will be removed.', confirmLabel: 'Delete', tone: 'danger' })) return;
          try {
            await ctx.persist(() => ctx.store.deleteAnalysis(entry.id));
            s.view = 'builder';
            await ctx.syncLibrary();
          } catch (err) { studioError(ctx, err); }
        }, { disabled: busy || !!ctx.jobs.live?.controller })}
      </div>
    </div>
    ${entry.finding?.focus?.type === 'group' ? html`<p class="data-muted">This snapshot preserves the original group. Run cohesion on the current campaign to discover its current groups.</p>` : nothing}
    ${entry.snapshotIds.length ? select('Snapshot', s.snapshot?.id || '', [['', 'Saved result'], ...entry.snapshotIds.map((id, i) => [id, `Snapshot ${i + 1}`])],
      async (id) => {
        try { s.snapshot = id ? await ctx.store.getSnapshot(id) : null; ctx.refresh(); }
        catch (err) { studioError(ctx, err); }
      }) : nothing}
    ${runStatus(ctx.jobs.studio, current.result)}
    ${renderAnalysis(ctx, { ...current, choice: s.choice }, (choice) => { s.choice = choice; ctx.refresh(); })}
    ${savedLinkedRecords(ctx, entry, current)}
    ${s.choice && s.choice !== entry.visualization?.representation ? html`<div class="data-actions">
      ${action('Save presentation', () => ctx.persist(() => ctx.store.updateAnalysis(entry.id, { visualization: { representation: s.choice } }))
        .then(() => ctx.syncLibrary()).catch((err) => studioError(ctx, err)))}</div>` : nothing}
  </section>`;
}

/**
 * The participant filings a stat saved from Explore is about, each with the
 * participant's saved name. Listed from the current records while the saved
 * result matches them; otherwise the filings kept when it was saved.
 */
function savedLinkedRecords(ctx, entry, current) {
  if (entry.origin.environment !== 'explore' || !entry.finding) return nothing;
  const envelope = current.result;
  const finding = envelope?.result?.finding || entry.finding;
  const dataset = ctx.datasetFor(entry.request?.dataset) || ctx.datasets.participants;
  const fieldKeys = finding.fields || entry.finding.fields || [];
  const matches = envelope?.result?.reproduced !== false && envelope?.provenance?.dataset?.version === dataset?.version;
  const records = matches ? linkedRecordIds(dataset, finding, entry.request.population) : null;
  const ids = records?.ids || entry.finding.linkedRowIds || null;
  return html`<details class="data-detail data-linked-records" open>
    <summary>Linked participant filings${ids ? ` (${number(ids.length)})` : ''}</summary>
    ${ids ? html`
      ${records ? nothing : html`<p class="data-muted">As saved. The campaign’s records have changed since; refresh to list the current filings.</p>`}
      ${linkedRecordsTable(ctx.id, dataset, ids, fieldKeys)}`
      : html`<p class="data-muted">The campaign’s records have changed since this was calculated. Refresh to list the linked filings.</p>`}
  </details>`;
}

function studioError(ctx, error) {
  ctx.studio.error = error.message;
  ctx.refresh();
}

function library(ctx) {
  const s = ctx.studio;
  const records = ctx.records.filter((entry) => !entry.scenario);
  const matches = records.filter((entry) => (!s.origin || s.origin === entry.origin.environment) &&
    [entry.title, ...entry.tags].some((part) => part.toLowerCase().includes(s.filter.toLowerCase())));
  return html`<section class="data-panel data-library">
    <div class="data-panel__head"><div><h2>Saved analyses</h2><p>${number(records.length)} saved · ${number(ctx.collections.length)} dashboards</p></div>
      <div class="data-actions">
        ${s.view !== 'builder' ? action('Return to builder', () => { s.view = 'builder'; ctx.refresh(); }) : nothing}
        ${action('New analysis', () => { Object.assign(s, { draft: newDraft(), view: 'builder', result: null, request: null, builderId: null, title: '', draftChoice: null }); ctx.refresh(); }, { symbol: 'plus' })}
        ${action('New dashboard', () => dashboardDialog(ctx), { disabled: !records.length })}
        ${action(`Compare${s.selection.size ? ` (${s.selection.size})` : ''}`, () => { s.view = 'compare'; ctx.refresh(); }, { disabled: records.filter((r) => s.selection.has(r.id)).length < 2 })}
      </div>
    </div>
    ${s.error ? html`<p role="alert" class="data-message data-message--warning">${s.error}</p>` : nothing}
    ${ctx.storageLoading ? html`<p role="status">Opening the analysis library…</p>` : nothing}
    ${records.length ? html`
      <div class="data-form-row">
        ${input('Find an analysis', s.filter, (filter) => { s.filter = filter; ctx.refresh(); }, 'search', { placeholder: 'Search title or tag' })}
        ${select('Origin', s.origin, [['', 'All workspaces'], ...Object.entries(ORIGINS)], (origin) => { s.origin = origin; ctx.refresh(); })}
        ${ctx.collections.length ? select('Dashboard', s.view === 'dashboard' ? s.collection : '', [['', 'Choose a dashboard'], ...ctx.collections.map((c) => [c.id, c.title])],
          (id) => { s.collection = id; s.view = id ? 'dashboard' : 'builder'; ctx.refresh(); }) : nothing}
      </div>
      ${matches.length ? table(['Compare', 'Analysis', 'Source', 'Mode', 'Tags'], matches.map((entry) => [
        checkbox(html`<span class="data-sr-only">${`Compare ${entry.title}`}</span>`, s.selection.has(entry.id), (checked) => {
          if (checked) s.selection.add(entry.id); else s.selection.delete(entry.id);
          ctx.refresh();
        }),
        html`<button class="data-title-button" type="button" @click=${() => openSaved(ctx, entry)}>${entry.title}</button>`,
        ORIGINS[entry.origin.environment], entry.mode + (entry.stale ? ' · stale' : ''), entry.tags.join(', ') || '—',
      ])) : empty('No matching analyses', 'Try a different title, tag or source.')}
    ` : !ctx.storageLoading ? empty('Your library is empty', 'Save a result from the builder, Explore or Class Cohesion to return to it here.') : nothing}
  </section>`;
}

function dashboardDialog(ctx, existing) {
  const records = ctx.records.filter((r) => !r.scenario);
  const selected = (existing?.items || []).map((item) => item.analysisId);
  let title = existing?.title || '';
  editorDialog(existing ? 'Edit dashboard' : 'Create dashboard', (dialog) => html`
    <label class="data-field"><span>Title</span><input name="title" .value=${title} @input=${(e) => { title = e.target.value; }} required maxlength="120" /></label>
    <div class="data-check-list">${[...selected, ...records.map((r) => r.id).filter((id) => !selected.includes(id))].map((id) => {
      const record = records.find((r) => r.id === id);
      if (!record) return nothing;
      const index = selected.indexOf(id);
      return html`<div class="data-inline">
        ${checkbox(record.title, index !== -1, (checked) => { if (checked) selected.push(id); else selected.splice(index, 1); dialog.update(); })}
        ${index > 0 ? action('Move up', () => { selected.splice(index - 1, 0, selected.splice(index, 1)[0]); dialog.update(); }) : nothing}
      </div>`;
    })}</div>`, async (data) => {
    if (!selected.length) throw new Error('Select at least one analysis.');
    const collection = await ctx.persist(() => ctx.store.saveCollection({
      ...existing, title: data.get('title').trim(), kind: 'dashboard', campaignId: ctx.id, items: selected.map((analysisId) => ({ analysisId })),
    }));
    ctx.studio.collection = collection.id;
    ctx.studio.view = 'dashboard';
    await ctx.syncLibrary();
  }, { description: 'Choose and order the saved analyses to display together.' });
}

function dashboard(ctx, group) {
  const entries = group.items.map(({ analysisId }) => ctx.records.find((r) => r.id === analysisId)).filter(Boolean);
  return html`<section class="data-panel">
    <div class="data-panel__head"><div><h2>${group.title}</h2><p>Dashboard · ${number(entries.length)} analyses</p></div>
      <div class="data-actions">${action('Edit dashboard', () => dashboardDialog(ctx, group))}
        ${action('Delete dashboard', async () => {
          if (!await confirmDialog({ title: 'Delete dashboard?', body: 'This removes the dashboard layout. The analyses will still be in the library.', confirmLabel: 'Delete', tone: 'danger' })) return;
          try {
            await ctx.persist(() => ctx.store.deleteCollection(group.id));
            ctx.studio.view = 'builder';
            await ctx.syncLibrary();
          } catch (err) { studioError(ctx, err); }
        })}</div>
    </div>
    <div class="data-compare">${entries.map((entry) => html`<article class="data-card"><h3><button class="data-title-button" @click=${() => openSaved(ctx, entry)}>${entry.title}</button></h3>
      ${renderAnalysis(ctx, entry)}</article>`)}</div>
  </section>`;
}

function compareSaved(ctx) {
  const chosen = ctx.records.filter((entry) => ctx.studio.selection.has(entry.id) && !entry.scenario);
  return html`<section class="data-panel"><div class="data-panel__head"><div><h2>Compare saved analyses</h2><p>Check the method, data version and scope before interpreting differences.</p></div></div>
    ${chosen.length === 2 && chosen.every((entry) => entry.result) ? html`<p class="data-muted">${compareResults(chosen[0].result, chosen[1].result).dataChanged
      ? 'These results use different data versions.' : 'Both results use the same data version.'}</p>` : nothing}
    <div class="data-compare">${chosen.map((entry) => html`<article class="data-card"><h3>${entry.title}</h3>${renderAnalysis(ctx, entry)}</article>`)}</div>
  </section>`;
}

export function studio(ctx) {
  const s = ctx.studio;
  const selected = ctx.records.find((entry) => entry.id === s.selectedId);
  const group = ctx.collections.find((collection) => collection.id === s.collection);
  return html`<div class="data-stack">
    ${s.view === 'saved' && selected ? saved(ctx, selected)
      : s.view === 'compare' ? compareSaved(ctx)
        : s.view === 'dashboard' && group ? dashboard(ctx, group) : builder(ctx)}
    ${library(ctx)}
  </div>`;
}
