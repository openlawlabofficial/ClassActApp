import { html, nothing } from 'lit-html';
import { resolvePopulation } from '../../lib/analysis/data/filter.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { openDialog, dialogHeader, confirmDialog } from '../../lib/ui/dialog.js';
import { action, analysisFields, checkbox, conditionEditor, describeFilter, display, editorDialog, empty,
  fieldOptions, input, provenance, recordLink, recordList, runStatus, select, table } from './components.js';
import { certification, compareEvidence } from './certification.js';
import { describeDefinition, getPopulation, principalModel, scopeDescription, wholeClass } from './scenarios.js';
import { heading, number, percent, presentation } from './presentation.js';
import { saveAnalysisDialog } from './studio.js';

const SECTIONS = [
  ['profile', 'Class Profile'], ['structure', 'Groups and shared patterns'], ['definition', 'Class Definition'],
  ['certification', 'Certification Analysis'], ['discoveries', 'Discoveries & Outliers'],
];
const CORE = ['coverage', 'clusterStructure', 'crossGroupCommonality', 'outlierPrevalence', 'stability', 'completeness'];
const BASELINE = 'Standard model · whole class';

export const createCohesion = () => ({
  started: false, section: 'profile', definition: wholeClass(), principal: null, active: null,
  alternative: { ...principalModel(), name: 'Alternative model', kind: 'alternative' }, modelKind: 'principal',
  groupBy: '', groupBySecond: '', groupSelection: new Set(), groupView: null, directed: null,
  route: 'b3', representative: '', representatives: [], pruned: new Set(), compareA: 'principal', compareB: 'active',
});

function update(ctx, patch) {
  Object.assign(ctx.cohesion, patch);
  ctx.refresh();
}

function changeDefinition(ctx, patch) {
  const definition = { ...ctx.cohesion.definition, ...patch };
  const isScoped = definition.sources.length || definition.criteria.length || Object.keys(definition.exclusions).length;
  if (definition.name === 'Whole class' && (isScoped || definition.kind === 'subclass')) definition.name = '';
  update(ctx, { definition });
}

function useBase(ctx, source) {
  const s = ctx.cohesion;
  const sources = s.definition.sources.filter((record) => record.key !== source.key);
  changeDefinition(ctx, { sources: [...sources, source] });
  update(ctx, { section: 'definition' });
}

function addPattern(ctx, pattern) {
  if (!pattern.filter) return;
  const s = ctx.cohesion;
  changeDefinition(ctx, { criteria: [...s.definition.criteria, { id: crypto.randomUUID(), label: pattern.label, filter: pattern.filter }] });
  update(ctx, { section: 'definition' });
}

export function runCohesion(ctx, { active: useActive = false, baseline = false } = {}) {
  const s = ctx.cohesion;
  if (ctx.jobs.cohesion?.controller) return;
  const dataset = ctx.datasets.participants;
  const definition = baseline ? wholeClass() : useActive ? s.active.definition : s.definition;
  const model = baseline ? principalModel() : useActive ? s.active.model : s.modelKind === 'principal' ? principalModel() : s.alternative;
  const resolvedDefinition = { ...structuredClone(definition), name: definition.name.trim() || (definition.kind === 'subclass' ? 'Proposed subclass' : 'Proposed class') };
  const isBaseline = model.kind === 'principal' && resolvedDefinition.kind === 'class' && !scopeDescription(resolvedDefinition, dataset.fields).length;
  try {
    const request = {
      kind: 'cohesion.analyze', dataset: dataset.id, budget: model.budget,
      population: getPopulation(resolvedDefinition), directives: {
        ...model.directives,
        ...(model.requiredLevel?.field && model.requiredLevel.value?.trim() ? {
          require: [...(model.directives.require || []).filter((entry) => (entry.field || entry) !== model.requiredLevel.field), model.requiredLevel],
        } : {}),
      },
      params: { options: model.options },
      seed: useActive ? s.active.request.seed : undefined,
    };
    const membership = describeDefinition(dataset, resolvedDefinition);
    if (model.kind === 'alternative' && !model.name.trim()) throw new Error('Enter a name for the alternative model.');
    return ctx.run('cohesion', request, (envelope) => {
      const record = { envelope, request: { ...request, seed: envelope.provenance.seed }, definition: resolvedDefinition, model, membership };
      if (isBaseline) s.principal = record;
      if (!baseline || !s.active) {
        if (!useActive) {
          s.definition = definition;
          s.appliedDraft = definition;
          s.appliedModel = model.kind === 'principal' ? null : model;
        }
        Object.assign(s, { active: record, groupView: null, groupSelection: new Set(), directed: null, bridge: null, sameScopeBaseline: null });
      }
    });
  } catch (error) {
    ctx.jobs.cohesion = { error: error.message };
    ctx.refresh();
  }
}

function saveScenario(ctx, active) {
  editorDialog('Save class-definition scenario', () => html`
    <label class="data-field"><span>Scenario name</span><input name="title" required maxlength="120" .value=${active.definition.name} /></label>
  `, async (data) => {
    const title = data.get('title').trim();
    if (!title) throw new Error('Enter a scenario name.');
    const appState = { definition: { ...active.definition, name: title }, model: active.model, membership: active.membership, route: ctx.cohesion.route };
    const saved = await ctx.save({ title, origin: 'cohesion', mode: 'frozen', request: active.request, result: active.envelope, scenario: appState });
    update(ctx, { compareB: saved.id });
  }, { description: 'Preserve the calculation, membership, criteria, model and eligibility evidence as a reproducible snapshot.' });
}

function savedScenario(record) {
  return { ...record.scenario, frozen: true, envelope: record.result, request: record.request };
}

function loadScenario(ctx, id) {
  const stored = ctx.records.find((r) => r.id === id && r.scenario);
  if (!stored) return;
  const snap = savedScenario(stored);
  const alternative = snap.model.kind === 'alternative';
  update(ctx, { active: snap, definition: snap.definition, modelKind: alternative ? 'alternative' : 'principal',
    alternative: alternative ? snap.model : ctx.cohesion.alternative, route: snap.route || 'b3',
    appliedDraft: snap.definition, appliedModel: alternative ? snap.model : null,
    groupView: null, groupSelection: new Set(), directed: null, bridge: null, sameScopeBaseline: null });
}

function restoreWhole(ctx) {
  const definition = wholeClass();
  const s = ctx.cohesion;
  update(ctx, { definition, modelKind: 'principal' });
  if (s.principal?.envelope.provenance.dataset.version === ctx.datasets.participants.version) {
    update(ctx, { active: s.principal, appliedDraft: definition, appliedModel: null, groupView: null, groupSelection: new Set(), directed: null, bridge: null, sameScopeBaseline: null });
  } else runCohesion(ctx);
}

function scopeBar(ctx) {
  const s = ctx.cohesion;
  const active = s.active;
  const busy = !!ctx.jobs.cohesion?.controller;
  const size = active?.envelope.result.population.count;
  const current = active?.envelope.provenance.dataset.version === ctx.datasets.participants.version;
  const wantsAlternative = s.modelKind === 'alternative';
  const pending = active && (s.appliedDraft !== s.definition || s.appliedModel !== (wantsAlternative ? s.alternative : null));
  return html`<section class="data-scope" aria-label="Active model and class definition">
    <div class="data-scope__segment"><span>Active model</span><strong>${active?.model.name || 'Standard model'}</strong></div>
    <div class="data-scope__segment"><span>Active class definition</span><strong>${active?.definition.name || 'Whole class'}</strong></div>
    <div class="data-scope__segment"><span>Records in scope</span><strong>${number(size)}${active ? ` / ${number(active.envelope.provenance.dataset.rowCount)}` : ''}</strong></div>
    <div class="data-actions">
      ${action('Whole class baseline', () => restoreWhole(ctx), { disabled: busy || !ctx.datasets.participants.rowCount })}
      ${action(pending ? 'Apply staged changes' : 'Run cohesion', () => runCohesion(ctx), { primary: true, disabled: busy || !ctx.datasets.participants.rowCount })}
    </div>
    ${pending || active && !current ? html`<div class="data-scope__note">${pending ? 'Unapplied changes are staged. The results below show the last applied model and definition.' : 'Showing a result from an earlier version of the campaign data.'}</div>` : nothing}
  </section>`;
}

function indicator(metric, key) {
  const unavailable = key === 'stability' && metric && metric.clusters == null && metric.patterns == null;
  const value = unavailable ? null : metric?.value;
  return html`<article class="data-metric">
    <h3>${metric?.label || ({ coverage: 'Participants sharing a common pattern', clusterStructure: 'Group structure', crossGroupCommonality: 'Characteristic shared across groups',
      outlierPrevalence: 'Participants flagged for review', stability: 'Analytical stability', completeness: 'Data completeness' })[key]}</h3>
    <strong>${key === 'clusterStructure' && metric ? number(metric.clusters) : percent(value)}</strong>
    ${key === 'clusterStructure' && metric ? html`<span class="data-muted">${percent(metric.clusteredShare)} assigned · silhouette ${number(metric.silhouette)}</span>`
      : Number.isFinite(value) ? html`<meter min="0" max="1" value=${value} aria-label=${metric.label}></meter>` : nothing}
    <p>${unavailable ? 'Stability could not be estimated.' : metric?.description || 'Available after a sufficient analysis.'}</p>
  </article>`;
}

function profile(ctx, active) {
  const report = active?.envelope.result;
  return html`<section aria-labelledby="cohesion-profile">
    <div class="data-section-heading"><div><h2 id="cohesion-profile">Class Profile</h2>
      <p>These measures describe similarities among the included records. Whether common evidence satisfies Rule 23 requires a separate legal assessment.</p></div>
      ${report?.composite ? html`<details class="data-composite"><summary>How the combined score was calculated</summary>
        <div class="data-composite__body">
          <strong>${number(report.composite.value)} out of 1</strong><p>${report.composite.caveat}</p>
          ${table(['Component', 'Value', 'Weight'], report.composite.parts.map((p) => [p.label, number(p.value), percent(p.weight)]))}
          <p class="data-muted">${report.composite.formula}</p>
        </div></details>` : nothing}
    </div>
    <div class="data-metrics">${CORE.map((key) => indicator(report?.metrics?.[key], key))}</div>
    ${report?.population.sampled ? html`<p class="data-message">Group and outlier results use a sample of ${number(report.population.analysedForDistances)} out of ${number(report.population.count)} participants.</p>` : nothing}
  </section>`;
}

function sectionNav(ctx) {
  return html`<nav class="data-section-nav" aria-label="Class Cohesion sections">
    ${SECTIONS.map(([key, title]) => html`<button type="button" aria-current=${key === ctx.cohesion.section ? 'location' : 'false'} @click=${() => {
      update(ctx, { section: key });
      queueMicrotask(() => document.getElementById(key === 'profile' ? 'cohesion-profile' : 'cohesion-section')?.scrollIntoView({ block: 'nearest' }));
    }}>${title}</button>`)}
  </nav>`;
}

function modelEditor(ctx) {
  const s = ctx.cohesion;
  const m = s.alternative;
  const fields = analysisFields(ctx.datasets.participants).filter((f) => f.eligible && f.role === 'attribute');
  const busy = !!ctx.jobs.cohesion?.controller;
  const change = (patch) => update(ctx, { alternative: { ...m, ...patch } });
  const directives = (patch) => change({ directives: { ...m.directives, ...patch } });
  const options = (patch) => change({ options: { ...m.options, ...patch } });
  const labels = (items) => (items || []).map((key) => fields.find((f) => f.key === (key.field || key))?.label || key.field || key).join(', ');
  const selected = (label, key, description) => html`<label class="data-field"><span>${label}</span>
    <select aria-label=${label} multiple size="4" @change=${(e) => directives({ [key]: [...e.target.selectedOptions].map((option) => option.value) })}>
      ${fields.map((f) => html`<option value=${f.key} ?selected=${(m.directives[key] || []).some((entry) => (entry.field || entry) === f.key)}>${f.label}</option>`)}
    </select><small>${description}</small></label>`;
  const active = s.active?.model;
  return html`<details class="data-detail data-model">
    <summary>Change the factors and grouping method</summary>
    <p>The standard model compares participants using eligible characteristics. Use a custom model to change which similarities count. To change who is included, open Class Definition.</p>
    ${active && active.kind === 'alternative' ? html`<p><strong>Active differences.</strong>
      ${[
        labels(active.directives.include) && `Selected factors: ${labels(active.directives.include)}`,
        labels(active.directives.exclude) && `Omitted factors: ${labels(active.directives.exclude)}`,
        labels(active.directives.require) && `Required in patterns: ${labels(active.directives.require)}`,
        labels(active.directives.prioritise) && `Prioritised: ${labels(active.directives.prioritise)}`,
        labels(active.directives.targets) && `Outcome: ${labels(active.directives.targets)}`,
        active.requiredLevel?.value && `Required value: ${labels([active.requiredLevel.field])} = ${active.requiredLevel.value}`,
        active.options.minClusterSize && `Minimum group size ${number(active.options.minClusterSize)}`,
        active.options.clusterSelectionMethod && `Grouping: ${active.options.clusterSelectionMethod}`,
        active.budget === 'deep' ? 'Extended search' : '',
      ].filter(Boolean).join(' · ') || 'Standard factors and settings'}.</p>` : nothing}
    <fieldset class="data-form" ?disabled=${busy}>
      <div class="data-form-row">
        ${select('Model to apply', s.modelKind, [['principal', 'Standard model'], ['alternative', 'Custom model']], (modelKind) => update(ctx, { modelKind }))}
        ${s.modelKind === 'alternative' ? input('Custom model name', m.name, (name) => change({ name })) : nothing}
      </div>
      ${s.modelKind === 'alternative' ? html`<div class="data-factors">
        ${selected('Limit to selected factors', 'include', 'Use all eligible factors when the selection is empty.')}
        ${selected('Omit from the model', 'exclude', 'Omitting a field keeps every participant in scope.')}
        ${selected('Require in shared patterns', 'require', 'Require the selected characteristic in a pattern.')}
        ${selected('Prioritise factors', 'prioritise', 'Give these characteristics more weight when comparing participants.')}
      </div>
      <div class="data-form-row">
        ${select('Require a particular factor value', m.requiredLevel?.field || '', [['', 'None'], ...fieldOptions(fields.filter((f) =>
          ['categorical', 'ordinal', 'multi', 'binary'].includes(f.type)))], (field) => change({ requiredLevel: field ? { field, value: '' } : undefined }))}
        ${m.requiredLevel?.field ? input('Required factor value', m.requiredLevel.value, (value) => change({ requiredLevel: { ...m.requiredLevel, value } })) : nothing}
        ${select('Outcome to compare across combinations', m.directives.targets?.[0] || '', [['', 'Automatic'], ...fieldOptions(fields)],
          (field) => directives({ targets: field ? [field] : [] }))}
        ${input('Minimum group size', m.options.minClusterSize, (value) => options({ minClusterSize: value ? Math.max(2, Number(value)) : undefined }), 'number', { min: 2 })}
        ${select('Group selection', m.options.clusterSelectionMethod || 'eom', [['eom', 'Stable groups (EOM)'], ['leaf', 'Finer groups (leaf)']],
          (clusterSelectionMethod) => options({ clusterSelectionMethod }))}
        ${select('Analysis depth', m.budget, [['quick', 'Standard'], ['deep', 'Extended']], (budget) => change({ budget }))}
      </div>` : nothing}
      <div class="data-actions">${action('Apply model', () => runCohesion(ctx), { primary: true, disabled: busy })}
        ${action('Calculate whole-class baseline', () => runCohesion(ctx, { baseline: true }), { disabled: busy || !!s.principal })}</div>
    </fieldset>
  </details>`;
}

function saveFocus(ctx, active, type, id, title) {
  saveAnalysisDialog(ctx, { title, request: active.request, result: active.envelope, origin: 'cohesion',
    finding: { id: `${type}:${id}`, title, focus: { type, id } } });
}

function groupDetails(ctx, active, group) {
  const fields = [...group.distinguishing, ...group.shared.filter((c) => !group.distinguishing.some((d) => d.item === c.item))];
  const spec = {
    type: 'stackedBar', title: 'How common each characteristic is', encoding: { valueLabel: 'Share' },
    data: { categories: fields.slice(0, 6).map((f) => f.label),
      series: [{ name: 'In group', values: fields.slice(0, 6).map((f) => f.shareIn) }, { name: 'Outside group', values: fields.slice(0, 6).map((f) => f.shareOut) }] },
  };
  return html`<section class="data-card">
    <div class="data-panel__head"><div><h3>${group.label < 0 ? 'Unassigned participants' : `Group ${group.label + 1}`}</h3>
      <p>${group.name} · ${number(group.size)} records · stability ${percent(group.stability)}${Number.isFinite(group.internalDistance) ? ` · mean within-group distance ${number(group.internalDistance)}` : ''}</p></div>
      <div class="data-actions">${action('Use group in definition', () => useBase(ctx, groupSource(active, [group])))}
        ${action('Save group analysis', () => saveFocus(ctx, active, 'group', group.label, group.name))}</div>
    </div>
    ${fields.length ? display(presentation(null, { spec }), 'grouped', null, { compact: true }) : nothing}
    ${table(['Characteristic', 'In group', 'Outside group', 'Adjusted q'], fields.map((c) => [c.label, percent(c.shareIn), percent(c.shareOut), c.q]))}
    ${group.numeric.length ? html`<details class="data-detail"><summary>Numeric comparisons</summary>
      ${table(['Characteristic', 'Group median', 'Rest median', 'Effect', 'p'], group.numeric.map((f) => [f.label, f.medianIn, f.medianOut, f.effect, f.p]))}
    </details>` : nothing}
    <details class="data-detail"><summary>Group members</summary>${recordList(ctx.id, group.rowIds, 'participant', (id) =>
      action('Investigate', () => bridge(ctx, active, id), { disabled: !!ctx.jobs.bridge?.controller }))}</details>
  </section>`;
}

function groupSource(active, groups) {
  const names = groups.map((g) => g.label < 0 ? 'Unassigned participants' : `Group ${g.label + 1}`);
  return { key: `${active.envelope.fingerprint}:${groups.map((g) => g.label).join(',')}`, name: `${names.join(' or ')} · ${active.model.name}`,
    rowIds: groups.flatMap((g) => g.rowIds), version: active.envelope.provenance.dataset.version };
}

function directedGroups(ctx, active) {
  const s = ctx.cohesion;
  if (!s.groupBy) return;
  if (active.envelope.provenance.dataset.version !== ctx.datasets.participants.version) {
    update(ctx, { error: 'Recalculate the active scenario to group the current case records.' });
    return;
  }
  const request = {
    kind: 'studio.run', dataset: active.request.dataset, population: active.request.population,
    params: { analysis: { type: 'aggregate', groupBy: [s.groupBy, s.groupBySecond].filter(Boolean), measures: [{ agg: 'count' }], includeMissing: true } },
  };
  return ctx.run('directed', request, (envelope) => { if (s.active === active) s.directed = { envelope, request }; });
}

function structure(ctx, active) {
  const report = active?.envelope.result;
  const s = ctx.cohesion;
  const fields = analysisFields(ctx.datasets.participants).filter((f) => ['categorical', 'binary', 'ordinal', 'multi'].includes(f.type));
  const group = report?.clusters?.find((g) => g.label === s.groupView);
  return html`<section class="data-panel">
    <div class="data-panel__head"><div><h2>Groups and shared patterns</h2><p>Inspect the groups found automatically, or choose characteristics to group participants yourself.</p></div></div>
    ${modelEditor(ctx)}
    ${!active || report.insufficient ? empty('Group analysis unavailable', report?.message || 'Run a model to identify groups and shared patterns.') : html`
      <div class="data-split">
        <div class="data-card"><h3>Discovered participant groups</h3>
          <p class="data-muted">These groups bring together participants with similar recorded characteristics. Select a group to inspect its members.</p>
          ${display(presentation(null, { spec: report.visualizations.groups }), null, null, { compact: true })}
          ${table(['Select', 'Group', 'Records', 'Stability'], report.clusters.map((g) => [
            checkbox(html`<span class="data-sr-only">${g.label < 0 ? 'Select unassigned records' : `Select Group ${g.label + 1}`}</span>`, s.groupSelection.has(g.label), (checked) => {
              if (checked) s.groupSelection.add(g.label); else s.groupSelection.delete(g.label);
              ctx.refresh();
            }),
            html`<button type="button" class="data-title-button" @click=${() => update(ctx, { groupView: g.label })}>${g.label < 0 ? 'Unassigned' : `Group ${g.label + 1}`} · ${g.name}</button>`,
            g.size, percent(g.stability),
          ]))}
          ${action('Use selected groups in definition', () => useBase(ctx, groupSource(active, report.clusters.filter((g) => s.groupSelection.has(g.label)))), { disabled: !s.groupSelection.size })}
        </div>
        <div class="data-card"><h3>Shared patterns</h3><p class="data-muted">A participant can belong to several patterns across different groups.</p>
          ${display(presentation(null, { spec: report.visualizations.patterns }), null, null, { compact: true })}
          ${table(['Combination', 'Coverage', 'Actions'], report.patterns.map((pattern) => [html`<button type="button" class="data-title-button" @click=${() => patternDetails(ctx, active, pattern)}>${pattern.label}</button>`, percent(pattern.support), html`<div class="data-actions">
            ${action('Use as criterion', () => addPattern(ctx, pattern))}
            ${action('Save', () => saveFocus(ctx, active, 'pattern', pattern.label, pattern.label))}</div>`]))}
        </div>
      </div>
      ${group ? groupDetails(ctx, active, group) : nothing}
      <details class="data-detail"><summary>Cross-group factors and pattern overlap</summary>
        ${report.visualizations.crossGroup ? display(presentation(null, { spec: report.visualizations.crossGroup }), null, null, { compact: true })
          : html`<p class="data-muted">The engine did not find a characteristic shared by at least half of every discovered group.</p>`}
        ${table(['Factor', 'Association with group membership'], report.fragmentationFactors.map((c) => [c.label, c.strength]))}
        ${table(['Pattern A', 'Pattern B', 'Records in both', 'Jaccard overlap'], report.overlappingPatterns.map((p) => [p.a, p.b, p.both, percent(p.jaccard)]))}
      </details>
      <details class="data-detail"><summary>Model stability and alternative structures</summary>
        ${table(['Variation', 'Groups', 'Records tested', 'Adjusted Rand agreement'], report.stability.variants.map((v) => [heading(v.kind), v.clusters, v.rows, v.ari]))}
        ${table(['Hierarchy cut', 'Structure'], report.hierarchy.levels.map((level) => [
          level.k ?? level.height ?? level.distance, (level.sizes || level.groups || []).map((item) => typeof item === 'number' ? item : item.size).join(' · '),
        ]))}
        ${report.algorithmAgreement?.agreement != null ? html`<p>K-Prototypes agreement (ARI) ${number(report.algorithmAgreement.agreement)}.</p>` : nothing}
      </details>
      <div class="data-card"><h3>Group by selected characteristics</h3>
        <p>Choose one or two characteristics to see who shares each value. Records with several values can appear in several categories.</p>
        <div class="data-form-row">
          ${select('First grouping factor', s.groupBy, [['', 'Choose a factor'], ...fieldOptions(fields.filter((f) => f.key !== s.groupBySecond))], (groupBy) => update(ctx, { groupBy }))}
          ${select('Second grouping factor', s.groupBySecond, [['', 'None'], ...fieldOptions(fields.filter((f) => f.key !== s.groupBy))], (groupBySecond) => update(ctx, { groupBySecond }))}
          ${action('Group by these factors', () => directedGroups(ctx, active), { disabled: !s.groupBy || !!ctx.jobs.directed?.controller })}
        </div>
        ${runStatus(ctx.jobs.directed, s.directed?.envelope)}
        ${s.directed ? directedResult(ctx, s.directed) : nothing}
      </div>
      <div class="data-card"><h3>Combinations of three or more characteristics</h3><p>Look for combinations that occur more or less often than smaller combinations would predict.</p>
        ${higherOrderList(ctx, active, 4)}</div>
    `}
  </section>`;
}

function patternDetails(ctx, active, pattern) {
  const dataset = ctx.datasets.participants;
  const population = active.request.population;
  const matching = dataset.version === active.envelope.provenance.dataset.version;
  const filter = population?.filter ? { all: [population.filter, pattern.filter] } : pattern.filter;
  const members = matching ? resolvePopulation(dataset, { ...population, filter }).map((i) => dataset.rowIds[i]) : null;
  openDialog({ size: 'lg', content: (dialog) => html`
    ${dialogHeader(dialog, { title: pattern.label, description: 'Shared pattern' })}
    <div class="dialog__body data-stack">
      <p>${number(pattern.count)} records (${percent(pattern.support)}) share this combination.
        The estimate assuming independent characteristics is ${percent(pattern.expected)}.
        ${pattern.ci ? `95% interval for the observed share: ${pattern.ci.map(percent).join(' to ')}.` : ''}</p>
      <p>${pattern.robust ? 'The pattern met the support criterion in both halves of the data.' : 'The pattern did not meet the robustness criterion across both halves of the data.'}</p>
      ${pattern.lowerOrder ? html`<p>The higher-order check estimated ${number(pattern.lowerOrder.expected)} expected records after accounting for lower-order structure
        (observed ${number(pattern.lowerOrder.observed)} · p = ${number(pattern.lowerOrder.p)}). Review the higher-order section for evidence assessed across relationships.</p>` : nothing}
      <details class="data-detail"><summary>Matching participant records</summary>
        ${matching ? recordList(ctx.id, members) : html`<p>Run the definition with current records to inspect membership.</p>`}</details>
      ${provenance(active.envelope)}
    </div>
    <footer class="dialog__footer">
      ${action('Use as criterion', () => { dialog.close(); addPattern(ctx, pattern); })}
      ${action('Save to Data Studio', () => { dialog.close(); saveFocus(ctx, active, 'pattern', pattern.label, pattern.label); }, { primary: true })}
    </footer>` });
}

function directedResult(ctx, directed) {
  const result = directed.envelope.result;
  const analysis = directed.request.params.analysis;
  const model = presentation(result, { analysis, dataset: ctx.datasets.participants });
  const clauses = (row) => ({ all: analysis.groupBy.map((field, i) => row[i] == null ? { field, op: 'missing' } : { field, op: 'eq', value: row[i] }) });
  return html`${display(model, ctx.cohesion.directedChart, (directedChart) => update(ctx, { directedChart }), { compact: true })}
    ${table([...model.table.columns, 'Action'], model.table.rows.map((row, i) => [...row,
      action('Use as criterion', () => addPattern(ctx, { label: row.slice(0, -1).join(' · '), filter: clauses(result.table.rows[i]) })),
    ]))}`;
}

function definitionWorkbench(ctx, active) {
  const s = ctx.cohesion;
  const d = s.definition;
  const dataset = ctx.datasets.participants;
  const fields = analysisFields(dataset);
  const stored = ctx.records.filter((r) => r.scenario);
  const busy = !!ctx.jobs.cohesion?.controller;
  const nextCriteria = d.criteria.filter((rule) => !rule.filter);
  const locked = d.criteria.filter((rule) => rule.filter);
  const sourceChoices = stored.map((r) => [r.id, r.title]);
  const change = (patch) => changeDefinition(ctx, patch);
  const appliedHere = active?.definition && active.envelope.provenance.dataset.version === dataset.version;
  return html`<section class="data-panel">
    <div class="data-panel__head"><div><h2>Class Definition</h2><p>Construct proposed populations and compare the factual consequences of each choice.</p></div>
      <div class="data-actions">
        ${active ? action('Save applied scenario', () => saveScenario(ctx, active), { disabled: busy }) : nothing}
        ${action('Reset to whole class', () => restoreWhole(ctx), { disabled: busy })}
      </div>
    </div>
    ${stored.length ? html`<div class="data-form-row">
      ${select('Saved scenarios', s.savedScenario || '', [['', 'Choose a scenario'], ...sourceChoices], (savedScenario) => update(ctx, { savedScenario }))}
      ${action('Open scenario', () => loadScenario(ctx, s.savedScenario), { disabled: busy || !s.savedScenario })}
      ${action('Delete scenario', async () => {
        const selected = stored.find((r) => r.id === s.savedScenario);
        if (!selected || !await confirmDialog({ title: 'Delete saved scenario?', body: 'The saved scenario and its snapshot will be removed.', confirmLabel: 'Delete', tone: 'danger' })) return;
        try {
          await ctx.persist(() => ctx.store.deleteAnalysis(selected.id));
          update(ctx, { savedScenario: '' });
          await ctx.syncLibrary();
        } catch (error) { update(ctx, { error: error.message }); }
      }, { disabled: busy || !s.savedScenario })}</div>` : nothing}
    <form class="data-stack" @submit=${(event) => { event.preventDefault(); runCohesion(ctx); }}>
      <fieldset class="data-stack" ?disabled=${busy}>
        <div class="data-form-row">
          ${input('Definition name', d.name, (name) => change({ name }), 'text', { placeholder: 'Proposed class name' })}
          ${select('Definition type', d.kind, [['class', 'Proposed class'], ['subclass', 'Proposed subclass']], (kind) => change({ kind }))}
        </div>
        <div class="data-split">
          <div class="data-card"><h3>Starting records</h3>
            ${!d.sources.length ? html`<p>All participant records. Select a discovered group in Groups and shared patterns or use a higher-order finding as a starting point.</p>`
              : html`<p>Include anyone in at least one of these selections. Group and interaction memberships use the recorded participant IDs from the source calculation.</p>
                ${d.sources.map((source) => html`<div class="data-inline"><span>${source.name} · ${number(source.rowIds.length)} records
                  ${source.version !== dataset.version ? html`<span class="data-tag">Earlier data version</span>` : nothing}</span>
                  ${action('Remove selection', () => change({ sources: d.sources.filter((item) => item.key !== source.key) }))}</div>`)}`}
            ${action('Choose discovered groups', () => update(ctx, { section: 'structure' }))}
          </div>
          <div class="data-card"><h3>Temporary record exclusions</h3>
            <p>Enter a record ID to leave that participant out when you apply this definition. The campaign retains the record. Removing an exclusion restores the record if it still meets the definition.</p>
            <div class="data-form-row">
              ${input('Participant record ID', s.exclusionId, (exclusionId) => { s.exclusionId = exclusionId; }, 'text')}
              ${input('Exclusion reason', s.exclusionReason, (exclusionReason) => { s.exclusionReason = exclusionReason; }, 'text')}
              ${action('Exclude from draft definition', () => stageExclusion(ctx, s.exclusionId, s.exclusionReason))}
            </div>
            ${Object.keys(d.exclusions).length ? table(['Record', 'Reason', 'Action'], Object.entries(d.exclusions).map(([id, reason]) => [
              recordLink(ctx.id, id), reason, action('Restore', () => {
                const exclusions = { ...d.exclusions };
                delete exclusions[id];
                change({ exclusions });
              }),
            ])) : nothing}
          </div>
        </div>
        <div class="data-card"><h3>Proposed membership criteria</h3><p>All conditions apply. Exclusion criteria remove matching records from the proposed class.</p>
          ${locked.map((rule) => html`<div class="data-inline"><span>${rule.label || describeFilter(rule.filter, fields)}</span>
            ${action('Remove criterion', () => change({ criteria: d.criteria.filter((item) => item.id !== rule.id) }))}</div>`)}
          ${conditionEditor(nextCriteria, fields, (criteria) => change({ criteria: [...locked, ...criteria] }), { exclusions: true, addLabel: 'Add criterion' })}
        </div>
        <div class="data-actions"><button type="submit" class="button" ?disabled=${busy || !dataset.rowCount}>Apply definition</button></div>
      </fieldset>
    </form>
    ${active ? html`<details class="data-detail"><summary>Membership and reasons for exclusion (${number(active.membership.excluded.length)} excluded)</summary>
      <p class="data-muted">Membership at the time of the applied calculation${appliedHere ? '.' : ' · earlier campaign data version.'}</p>
      ${table(['Excluded record', 'Reason'], active.membership.excluded.map(({ id, reasons }) => [recordLink(ctx.id, id), reasons.join(' · ')]))}
      <details class="data-detail"><summary>Included participant records (${number(active.membership.included.length)})</summary>
      ${recordList(ctx.id, active.membership.included, 'participant', (id) => action('Exclude from draft definition', () => stageExclusion(ctx, id)))}</details>
    </details>` : nothing}
    ${scenarioComparison(ctx, active, stored)}
  </section>`;
}

function stageExclusion(ctx, id, reason) {
  const rowId = id?.trim();
  if (!rowId || !ctx.datasets.participants.rowIds.includes(rowId)) {
    update(ctx, { error: 'Enter an existing participant record ID to stage an exclusion.' });
    return;
  }
  changeDefinition(ctx, { exclusions: { ...ctx.cohesion.definition.exclusions, [rowId]: reason?.trim() || 'Temporarily excluded by user' } });
  update(ctx, { exclusionId: '', exclusionReason: '', error: '', section: 'definition' });
}

function scenarioComparison(ctx, active, stored, { evidenceOnly = false } = {}) {
  const s = ctx.cohesion;
  const entries = new Map([['principal', s.principal], ['active', active], ['same-scope', s.sameScopeBaseline], ...stored.map((r) => [r.id, savedScenario(r)])]);
  const compareA = entries.has(s.compareA) && (s.compareA !== 'same-scope' || s.sameScopeBaseline) ? s.compareA : 'principal';
  const compareB = entries.has(s.compareB) && (s.compareB !== 'same-scope' || s.sameScopeBaseline) ? s.compareB : 'active';
  const lhs = entries.get(compareA);
  const rhs = entries.get(compareB);
  const choices = [['principal', BASELINE], ['active', 'Active definition'],
    ...(s.sameScopeBaseline ? [['same-scope', 'Standard model · active definition']] : []), ...stored.map((r) => [r.id, r.title])];
  const fields = ctx.datasets.participants.fields;
  const metrics = [...CORE, 'fragmentation', 'higherOrderStructure'];
  const metricValue = (m, key) => !m ? 'Unavailable' : key === 'clusterStructure'
    ? `${number(m.clusters)} groups · silhouette ${number(m.silhouette)}`
    : key === 'crossGroupCommonality' ? percent(m.value)
      : key === 'stability' && m.clusters == null && m.patterns == null ? 'Unavailable' : percent(m.value);
  const measured = (entry, key) => metricValue(entry.envelope.result.metrics?.[key], key);
  return html`<section class="data-comparison" aria-label=${evidenceOnly ? 'Compare certification evidence' : 'Compare class-definition scenarios'}>
    <div class="data-panel__head"><div><h3>${evidenceOnly ? 'Compare certification evidence' : 'Compare definitions and models'}</h3>
      <p>Select two calculations to see how the population and results differ.</p></div>
      ${!s.principal ? action('Calculate whole-class baseline', () => runCohesion(ctx, { baseline: true }), { disabled: !!ctx.jobs.cohesion?.controller }) : nothing}</div>
    <div class="data-form-row">
      ${select('First scenario', compareA, choices, (compareA) => update(ctx, { compareA }))}
      ${select('Second scenario', compareB, choices, (compareB) => update(ctx, { compareB }))}
      ${!evidenceOnly && active?.model.kind === 'alternative' && active.envelope.provenance.dataset.version === ctx.datasets.participants.version
        ? action('Compare models on this population', () => compareModels(ctx, active), { disabled: !!ctx.jobs.modelComparison?.controller }) : nothing}
    </div>
    ${runStatus(ctx.jobs.modelComparison, s.sameScopeBaseline?.envelope)}
    ${lhs && rhs ? html`
      ${lhs.envelope.provenance.dataset.version !== rhs.envelope.provenance.dataset.version
        ? html`<p class="data-message">These calculations use different data versions. Differences may reflect changes to the campaign records.</p>` : nothing}
      ${!evidenceOnly ? table(['Indicator', lhs.definition.name, rhs.definition.name], [
        ['Model', lhs.model.name, rhs.model.name],
        ['Included records', lhs.membership.included.length, rhs.membership.included.length],
        ['Excluded records', lhs.membership.excluded.length, rhs.membership.excluded.length],
        ['Population selection', scopeDescription(lhs.definition, fields).join(' · ') || 'Whole class', scopeDescription(rhs.definition, fields).join(' · ') || 'Whole class'],
        ...metrics.map((key) => [lhs.envelope.result.metrics?.[key]?.label ?? rhs.envelope.result.metrics?.[key]?.label ?? heading(key), measured(lhs, key), measured(rhs, key)]),
        ['Leading shared characteristics', ...[lhs, rhs].map((entry) => entry.envelope.result.sharedCharacteristics?.slice(0, 4)
          .map((item) => `${item.label} (${percent(item.share)})`).join(' · ') || 'Unavailable')],
      ]) : nothing}
      ${lhs !== rhs && !evidenceOnly ? membershipChange(ctx, lhs, rhs) : nothing}
      ${compareEvidence(lhs, rhs)}
    ` : html`<p class="data-muted">Run or open both scenarios to compare their results.</p>`}
  </section>`;
}

function compareModels(ctx, active) {
  const model = principalModel();
  const request = { ...active.request, directives: {}, params: { options: {} }, budget: model.budget };
  return ctx.run('modelComparison', request, (envelope) => {
    if (ctx.cohesion.active === active) {
      update(ctx, { sameScopeBaseline: { ...active, model, envelope, request }, compareA: 'same-scope', compareB: 'active' });
    }
  });
}

function membershipChange(ctx, left, right) {
  const inLeft = new Set(left.membership.included);
  const inRight = new Set(right.membership.included);
  const leftReasons = new Map(left.membership.excluded.map(({ id, reasons }) => [id, reasons]));
  const rightReasons = new Map(right.membership.excluded.map(({ id, reasons }) => [id, reasons]));
  const added = right.membership.included.filter((id) => !inLeft.has(id));
  const removed = left.membership.included.filter((id) => !inRight.has(id));
  return html`<details class="data-detail"><summary>${number(added.length)} enter and ${number(removed.length)} leave the second definition</summary>
    ${table(['Record', 'Membership change', 'Reason in excluding scenario'], [
      ...added.map((id) => [recordLink(ctx.id, id), 'Included in second', leftReasons.get(id)?.join(' · ') || 'Outside the first dataset']),
      ...removed.map((id) => [recordLink(ctx.id, id), 'Excluded from second', rightReasons.get(id)?.join(' · ') || 'Outside the second dataset']),
    ])}</details>`;
}

function higherOrderList(ctx, active, limit) {
  const higher = active.envelope.result.higherOrder;
  const relationships = higher?.relationships || [];
  if (!relationships.length) return html`<p class="data-muted">${higher
    ? 'No combinations of three or more characteristics met the reporting criteria. Try different factors or an extended search.'
    : 'Higher-order results are unavailable for this run.'}</p>`;
  return html`<div class="data-stack">${repeat(relationships.slice(0, limit), (r) => r.id, (r) => html`
    <article class="data-insight">
      <div class="data-card__eyebrow"><span>${r.order}-factor ${r.kind === 'outcome-linked' ? 'outcome relationship' : 'interaction'}${r.emergent ? ' · Emergent' : ''}</span>
        <span class="data-tag" data-tier=${r.evidence.tier}>${heading(r.evidence.tier)}</span></div>
      <h4><button type="button" class="data-title-button" @click=${() => higherDetails(ctx, active, r)}>${r.label}</button></h4>
      <p>${r.summary}</p>
      <div class="data-actions">${action('Investigate', () => higherDetails(ctx, active, r))}
        ${action('Save to Studio', () => saveFocus(ctx, active, 'higher', r.id, r.label))}
        ${action('Use members in definition', () => useBase(ctx, { key: r.id, name: r.label, rowIds: r.members.rowIds,
          version: active.envelope.provenance.dataset.version }), { disabled: !r.members.rowIds?.length })}</div>
    </article>`)}
    ${limit && relationships.length > limit ? action('See all discoveries', () => update(ctx, { section: 'discoveries' })) : nothing}</div>`;
}

function higherDetails(ctx, active, r) {
  const outliers = new Set(active.envelope.result.outliers.map((o) => o.rowId));
  const among = r.members.rowIds?.filter((id) => outliers.has(id));
  const model = presentation(null, { spec: r.visualization, caption: r.summary });
  let selected;
  openDialog({ size: 'lg', content: (dialog) => html`
    ${dialogHeader(dialog, { title: r.label, description: `${r.order}-factor interaction · ${heading(r.evidence.tier)} evidence` })}
    <div class="dialog__body data-stack">
      ${display(model, selected, (choice) => { selected = choice; dialog.update(); })}
      ${table(['Configuration', 'Observed', 'Expected from lower-order model', 'Observed ÷ expected', 'Direction'],
        [...r.configurations.over.map((c) => [c, 'Over-represented']), ...r.configurations.under.map((c) => [c, 'Under-represented'])]
          .map(([c, direction]) => [c.label, c.observed, c.expected, c.ratio, direction]))}
      <div class="data-facts-grid">
        <div><h3>Statistical evidence</h3><p>Log-linear G² ${number(r.test.g2)} · q ${number(r.test.q)} · ${number(r.test.n)} complete records tested.</p></div>
        <div><h3>Cluster alignment</h3><p>${r.clusterAlignment?.bestCluster != null
          ? `Closest to Group ${r.clusterAlignment.bestCluster + 1} with ${percent(r.clusterAlignment.jaccard)} overlap (Jaccard).`
          : 'No matching discovered group was identified.'} ${r.clusterAlignment?.crossCutting ? 'The combination cuts across the density-based structure.' : ''}</p></div>
        <div><h3>Connections to outliers</h3><p>${among?.length ? `${number(among.length)} of the reported outliers share an over-represented configuration.`
          : among ? 'The available outlier list and reported participant IDs have no overlap.' : 'Participant IDs are unavailable for this comparison.'}</p></div>
      </div>
      <ul>${[...r.evidence.reasons, ...r.caveats].map((reason) => html`<li>${reason}</li>`)}</ul>
      <details class="data-detail"><summary>Lower-order tests</summary>
        ${table(['Factors', 'Order', 'Holm-adjusted p'], r.lowerOrder.tests.map((t) => [t.members.join(' × '), t.order, t.pAdjusted]))}</details>
      ${r.outcome?.rates?.length ? table(['Combination', 'Records', `${r.outcome.level} rate`], r.outcome.rates.map((g) => [g.configuration, g.n, percent(g.rate)]), { caption: r.outcome.label }) : nothing}
      <details class="data-detail"><summary>Participants in over-represented combinations (${number(r.members.count)})</summary>
        ${recordList(ctx.id, r.members.rowIds)}</details>
      ${among?.length ? html`<details class="data-detail"><summary>Unusual participants with this connection</summary>${recordList(ctx.id, among, 'participant',
        (id) => action('Investigate', () => { dialog.close(); bridge(ctx, active, id); }, { disabled: !!ctx.jobs.bridge?.controller }))}</details>` : nothing}
      ${provenance(active.envelope)}
    </div>
    <footer class="dialog__footer">
      ${action('Use members in definition', () => { dialog.close(); useBase(ctx, { key: r.id, name: r.label, rowIds: r.members.rowIds,
        version: active.envelope.provenance.dataset.version }); }, { disabled: !r.members.rowIds?.length })}
      ${action('Save to Data Studio', () => { dialog.close(); saveFocus(ctx, active, 'higher', r.id, r.label); }, { primary: true })}
    </footer>` });
}

function bridge(ctx, active, id, representative = false) {
  const s = ctx.cohesion;
  if (!active?.membership.included.includes(id)) {
    update(ctx, { error: 'Select a participant record included in the active class definition.' });
    return;
  }
  if (active.envelope.provenance.dataset.version !== ctx.datasets.participants.version) {
    update(ctx, { error: 'Recalculate the active scenario with the current data before investigating individual records.' });
    return;
  }
  const request = { ...active.request, kind: 'cohesion.bridge', params: { ...active.request.params, rowId: id } };
  return ctx.run('bridge', request, (envelope) => {
    if (s.active !== active) return;
    s.bridge = { envelope, request, id, representative };
  });
}

function bridgeResult(ctx, entry) {
  const b = entry.envelope.result;
  return html`<section class="data-panel" aria-label="Participant investigation">
    <div class="data-panel__head"><div><h2>${entry.representative ? 'Representative factual review' : 'Participant investigation'}</h2>
      <p>${recordLink(ctx.id, entry.id)} · ${b.status.robustness || 'Current model comparison'}</p></div>
      <div class="data-actions">
        ${action('Save investigation', () => saveAnalysisDialog(ctx, { title: `Participant investigation · ${entry.id}`, request: entry.request,
          result: entry.envelope, origin: 'cohesion', finding: { id: `bridge:${entry.id}`, focus: { type: 'bridge', id: entry.id } } }))}
        ${action('Exclude from draft definition', () => stageExclusion(ctx, entry.id))}
        ${action('Close investigation', () => update(ctx, { bridge: null }))}</div>
    </div>
    ${runStatus(null, entry.envelope)}
    ${b.summary.length ? html`<ul>${b.summary.map((note) => html`<li>${note}</li>`)}</ul>` : nothing}
    ${table(['Closest record', 'Distance', 'Shared facts', 'Differences'], b.nearest.map((n) => [recordLink(ctx.id, n.rowId), n.distance,
      (n.shared || []).map((v) => v.label || v.field || v).join(' · '), (n.differing || []).map((v) => `${v.label}: ${v.theirs ?? 'missing'} / ${v.other ?? 'missing'}`).join(' · ')]))}
    ${table(['Alternative assumption', 'Group', 'Flagged unusual'], b.assumptions.map((a) => [a.setting, a.group < 0 ? 'Unassigned' : a.group + 1, a.outlier ? 'Yes' : 'No']))}
    <p class="data-muted">${b.missingInformation.note}</p>${provenance(entry.envelope)}
  </section>`;
}

function discoveries(ctx, active) {
  if (!active || active.envelope.result.insufficient) return empty('A cohesion result is needed', 'Run the class analysis to investigate additional findings.');
  const report = active.envelope.result;
  return html`<section class="data-panel">
    <div class="data-panel__head"><div><h2>Discoveries & Outliers</h2><p>Investigate less obvious combinations, subgroup differences and records flagged by the engine.</p></div></div>
    <div class="data-split">
      <div><h3>Findings involving three or more characteristics</h3>${higherOrderList(ctx, active)}</div>
      <div class="data-stack">
        <div class="data-card"><h3>Potential outliers</h3>
          <p>${number(report.metrics.outlierPrevalence.count)} were flagged by at least two methods. Review the listed records for differences and connections to the class.</p>
          ${table(['Participant', 'Flagged by', 'Action'], report.outliers.map((o) => [recordLink(ctx.id, o.rowId), o.flaggedBy.map(heading).join(', '),
            action('Investigate', () => bridge(ctx, active, o.rowId), { disabled: !!ctx.jobs.bridge?.controller })]))}
        </div>
        <div class="data-card"><h3>Small cohesive subgroups</h3>
          ${table(['Subgroup', 'Records', 'Relative tightness', 'Action'], report.cohesiveSubgroups.map((g) => [g.name, g.size, percent(g.relativeTightness),
            action('Use in definition', () => useBase(ctx, groupSource(active, report.clusters.filter((c) => c.label === g.label))))]))}
          ${report.patternSubgroups.length ? table(['Uncommon shared pattern', 'Records', 'Action'], report.patternSubgroups.map((p) => [p.label, p.count,
            action('Use as criterion', () => addPattern(ctx, p))])) : nothing}
        </div>
      </div>
    </div>
  </section>`;
}

export function cohesion(ctx) {
  const s = ctx.cohesion;
  const active = s.active;
  const report = active?.envelope.result;
  const stored = ctx.records.filter((r) => r.scenario);
  const renderSection = {
    profile: () => active ? html`<section class="data-panel">
      <div class="data-panel__head"><div><h2>Profile details</h2><p>Shared characteristics, model assumptions and evidence coverage.</p></div>
        ${action('Save profile to Studio', () => saveAnalysisDialog(ctx, { title: `Class profile · ${active.definition.name}`,
          request: active.request, result: active.envelope, origin: 'cohesion' }), { disabled: report.insufficient })}</div>
      ${modelEditor(ctx)}
      ${report.sharedCharacteristics?.length ? table(['Shared characteristic', 'Records', 'Share'], report.sharedCharacteristics.map((c) => [c.label, c.count, percent(c.share)])) : nothing}
      ${report.dataQuality?.sparseFields.length ? table(['Incomplete field', 'Recorded', 'Missing records'], report.dataQuality.sparseFields.map((f) => [f.label, percent(f.completeness), f.missing])) : nothing}
      ${provenance(active.envelope)}
    </section>` : nothing,
    structure: () => structure(ctx, active),
    definition: () => definitionWorkbench(ctx, active),
    certification: () => html`${certification(ctx, active, {
      investigate: (id) => bridge(ctx, active, id, true),
      exclude: (ids) => {
        const reason = 'Pruned in Certification Analysis';
        changeDefinition(ctx, { exclusions: { ...s.definition.exclusions, ...Object.fromEntries(ids.map((id) => [id, reason])) } });
        update(ctx, { pruned: new Set(), section: 'definition' });
      },
    })}
      ${active ? html`<div class="data-panel">${scenarioComparison(ctx, active, stored, { evidenceOnly: true })}</div>` : nothing}`,
    discoveries: () => discoveries(ctx, active),
  };
  if (!ctx.datasets.participants.rowCount) return empty('No participant records', 'Import participant filings to investigate class structure.');
  return html`<div class="data-stack">
    ${scopeBar(ctx)}
    ${runStatus(ctx.jobs.cohesion, active?.envelope)}
    ${s.error ? html`<p role="alert" class="data-message data-message--warning">${s.error} ${action('Dismiss', () => update(ctx, { error: '' }))}</p>` : nothing}
    ${report?.insufficient ? html`<div class="data-message" role="status">${report.message} Certification Analysis can still show recorded facts.</div>` : nothing}
    ${profile(ctx, active)}
    ${sectionNav(ctx)}
    ${runStatus(ctx.jobs.bridge)}
    ${s.bridge ? bridgeResult(ctx, s.bridge) : nothing}
    <div id="cohesion-section" class="data-stack">${renderSection[s.section]()}</div>
  </div>`;
}
