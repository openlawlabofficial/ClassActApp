import { html, nothing } from 'lit-html';
import { countLabel, countStatement } from '../../lib/analysis/discovery/language.js';
import { certificationIndicators } from '../../lib/analysis/cohesion/certification.js';
import { action, empty, input, recordLink, select, table } from './components.js';
import { heading, number, percent } from './presentation.js';

export const ROUTES = [
  ['b3', 'Rule 23(b)(3) · Predominance and superiority'],
  ['b2', 'Rule 23(b)(2) · Classwide injunctive or declaratory relief'],
  ['b1', 'Rule 23(b)(1) · Separate adjudications'],
];

const STRENGTH = { strong: 'Strong', moderate: 'Moderate', weak: 'Weak', unmeasured: 'Not measured' };
const indexes = new WeakMap();

export function evidenceTable(evidence) {
  if (!evidence) return html`<p class="data-muted">Case evidence was unavailable for this calculation.</p>`;
  return table(['Evidence dimension', 'Documented field', 'Recorded', 'Observed values'], evidence.dimensions.flatMap((dimension) => dimension.fields.length
    ? dimension.fields.map((f) => [
      dimension.label, f.label, `${number(f.n)} of ${number(evidence.count)}${f.missing ? ` · ${number(f.missing)} missing` : ''}`,
      f.withRecords !== undefined ? `${number(f.withRecords)} records have linked files`
        : f.levels?.length ? f.levels.slice(0, 4).map((level) => `${level.value} (${number(level.count)})`).join(' · ')
          : f.stats ? `Median ${number(f.stats.median)} · range ${number(f.stats.min)} to ${number(f.stats.max)}`
            : f.dates ? f.dates.join(' to ') : f.n ? 'Recorded; review source for content.' : 'No values recorded',
    ]) : [[dimension.label, 'No corresponding field imported', '—', '—']]), { caption: 'Measured facts for the active definition' });
}

export function compareEvidence(left, right) {
  const fields = (record) => record?.envelope.result.caseEvidence?.dimensions.flatMap((d) => d.fields) || [];
  const a = fields(left);
  const b = fields(right);
  const keys = [...new Set([...a, ...b].map((f) => f.key))];
  const describe = (field, count) => field ? `${number(field.n)} of ${number(count)} recorded${field.levels?.[0]
    ? ` · ${field.levels[0].value} (${number(field.levels[0].count)})`
    : field.withRecords !== undefined ? ` · ${number(field.withRecords)} with files`
      : field.stats ? ` · median ${number(field.stats.median)}` : ''}` : 'Unavailable';
  return table(['Factual indicator', left.definition.name, right.definition.name], keys.map((key) => {
    const first = a.find((f) => f.key === key);
    const second = b.find((f) => f.key === key);
    return [(first || second).label, describe(first, left.envelope.result.population.count), describe(second, right.envelope.result.population.count)];
  }), { caption: 'Rule 23 evidence comparison' });
}

function rowIndex(dataset) {
  let index = indexes.get(dataset);
  if (!index) {
    index = new Map(dataset.rowIds.map((id, i) => [id, i]));
    indexes.set(dataset, index);
  }
  return index;
}

/** Baseline indicators for the applied definition, and the same indicators with the pruned records removed. */
function indicators(ctx, active) {
  const s = ctx.cohesion;
  const dataset = ctx.datasets.participants;
  if (s.prunedFor !== active) {
    s.pruned = new Set();
    s.prunedFor = active;
  }
  const index = rowIndex(dataset);
  const rows = active.membership.included.map((id) => index.get(id)).filter((i) => i !== undefined);
  const options = { route: s.route, representatives: s.representatives || [] };
  const key = [dataset.version, active.envelope.fingerprint, rows.length, s.route, options.representatives.join(',')].join('|');
  if (s.certification?.key !== key) s.certification = { key, baseline: certificationIndicators(dataset, rows, options) };
  const memo = s.certification;
  const pruned = [...s.pruned].filter((id) => index.has(id)).sort();
  if (!pruned.length) return { baseline: memo.baseline, current: memo.baseline };
  const prunedKey = pruned.join(',');
  if (memo.prunedKey !== prunedKey) {
    const removed = new Set(pruned.map((id) => index.get(id)));
    memo.current = certificationIndicators(dataset, rows.filter((r) => !removed.has(r)), { ...options, outliers: false });
    memo.prunedKey = prunedKey;
  }
  return { baseline: memo.baseline, current: memo.current };
}

const formatEstimate = (estimate) => (!estimate || !Number.isFinite(estimate.value) ? '—'
  : estimate.kind === 'count' ? number(estimate.value) : percent(estimate.value));

function strengthTag(strength) {
  return html`<span class="data-tag" data-strength=${strength}>${STRENGTH[strength]}</span>`;
}

function figure(stat) {
  if (Number.isFinite(stat.share)) return percent(stat.share);
  return stat.value ?? '';
}

function delta(stat, before) {
  if (!before || !Number.isFinite(stat.share) || !Number.isFinite(before.share)) return nothing;
  const change = Math.round((stat.share - before.share) * 1000) / 10;
  if (!change) return nothing;
  return html`<span class="data-delta" data-direction=${change > 0 ? 'up' : 'down'}>${change > 0 ? '+' : '−'}${number(Math.abs(change))} pts after pruning</span>`;
}

function statList(stats, baselineStats) {
  const before = new Map((baselineStats || []).map((stat) => [stat.key, stat]));
  return html`<ul class="data-cert-stats">${stats.map((stat) => html`<li data-tone=${stat.tone || 'fact'}>
    <span class="data-cert-stats__figure">${figure(stat)}</span>
    <span class="data-cert-stats__text">${stat.label ? html`<strong>${stat.label}</strong> ` : nothing}${stat.text}
      ${Number.isFinite(stat.of) && Number.isFinite(stat.count) ? html`<small>${number(stat.count)} of ${number(stat.of)} recorded${stat.missing ? ` · ${number(stat.missing)} not recorded` : ''}</small>` : nothing}
      ${baselineStats ? delta(stat, before.get(stat.key)) : nothing}</span>
  </li>`)}</ul>`;
}

function setPruned(ctx, ids, prune) {
  const s = ctx.cohesion;
  for (const id of ids) {
    if (prune) s.pruned.add(id);
    else s.pruned.delete(id);
  }
  ctx.refresh();
}

function outlierRows(ctx, outliers, flagged) {
  const s = ctx.cohesion;
  return table(['Prune', 'Participant', 'How they differ from the class'], outliers.map((o) => [
    html`<label class="data-check"><input type="checkbox" .checked=${s.pruned.has(o.rowId)}
      @change=${(event) => setPruned(ctx, [o.rowId], event.target.checked)} /><span class="data-sr-only">Prune ${o.rowId}</span></label>`,
    html`${recordLink(ctx.id, o.rowId)}
      ${flagged.has(o.rowId) ? html`<span class="data-tag" title=${`Flagged by ${flagged.get(o.rowId)}`}>Also unusual in the cohesion model</span>` : nothing}`,
    html`<ul class="data-cert-differences">${o.differences.map((d) => html`<li data-rare=${d.rare ? 'true' : 'false'}>${d.label}${d.rare ? html` <span class="data-tag" data-strength="weak">Rare</span>` : nothing}</li>`)}</ul>`,
  ]), { caption: 'Participants who may weaken this criterion', limit: 12 });
}

function outlierSection(ctx, criterion, flagged) {
  const outliers = criterion.outliers;
  if (!outliers) return nothing;
  const serious = outliers.filter((o) => o.serious);
  const group = outliers.filter((o) => !o.serious);
  const allPruned = (list) => list.length && list.every((o) => ctx.cohesion.pruned.has(o.rowId));
  return html`<div class="data-cert-outliers">
    <div class="data-cert-outliers__head">
      <h4>${serious.length ? countLabel(serious.length, 'serious outlier') : 'No serious outliers'}</h4>
      ${serious.length ? action(allPruned(serious) ? 'Restore these outliers' : 'Prune all serious outliers',
        () => setPruned(ctx, serious.map((o) => o.rowId), !allPruned(serious))) : nothing}
    </div>
    <p class="data-muted">${criterion.outlierRule} Serious outliers also hold a value found in fewer than 10% of the class, or a number far outside the rest. Tick a participant to see how the estimates could change without them. Removing someone may or may not be appropriate: whether they belong in the class is a judgement for counsel.</p>
    ${serious.length ? outlierRows(ctx, serious, flagged) : nothing}
    ${group.length ? html`<details class="data-detail"><summary>${countStatement(group.length, 'other participant', 'differ', 'as part of a larger group', { title: true })}</summary>
      <p class="data-muted">These participants share their differing values with at least 10% of the class. That may point to a division of the class, such as a possible subclass, rather than a few unusual records.</p>
      ${outlierRows(ctx, group, flagged)}</details>` : nothing}
  </div>`;
}

function representativeForm(ctx, active, investigate) {
  const s = ctx.cohesion;
  return html`<form class="data-form-row data-cert-representative" @submit=${(event) => {
    event.preventDefault();
    const ids = (s.representative || '').split(/[\s,;]+/).map((id) => id.trim()).filter(Boolean);
    const unknown = ids.filter((id) => !active.membership.included.includes(id));
    s.representativeError = unknown.length ? `Not in the applied definition: ${unknown.join(', ')}.` : '';
    s.representatives = ids.filter((id) => !unknown.includes(id));
    ctx.refresh();
  }}>
    ${input('Proposed representative record IDs', s.representative, (value) => { s.representative = value; }, 'text', { placeholder: 'One or more IDs, separated by commas' })}
    <button type="submit" class="button button--secondary button--small">Compare with the typical claim</button>
    ${s.representatives?.length ? action('Open participant investigation', () => investigate(s.representatives[0])) : nothing}
    ${s.representativeError ? html`<p class="data-message data-message--warning" role="alert">${s.representativeError}</p>` : nothing}
  </form>`;
}

function criterionCard(ctx, criterion, before, { pruned, flagged, active, investigate }) {
  const changed = pruned && before && Number.isFinite(before.estimate.value) && before.estimate.value !== criterion.estimate.value;
  const without = before?.withoutOutliers;
  const measured = Number.isFinite(criterion.estimate.value);
  return html`<article class="data-card data-criterion" id=${`criterion-${criterion.key}`} aria-labelledby=${`criterion-${criterion.key}-title`}>
    <div class="data-criterion__head">
      <div><span class="data-card__eyebrow">${criterion.rule}</span><h3 id=${`criterion-${criterion.key}-title`}>${criterion.title}</h3></div>
      ${strengthTag(criterion.strength)}
    </div>
    <div class="data-criterion__estimate">
      <strong class="data-criterion__value">${formatEstimate(criterion.estimate)}</strong>
      <div class="data-criterion__summary">
        <p>${heading(criterion.estimate.label)}${pruned ? ' after pruning' : ''}</p>
        ${changed ? html`<p class="data-muted">${formatEstimate(before.estimate)} before pruning ${countLabel(pruned, 'record')}</p>` : nothing}
        ${without ? html`<p>Could be <strong>${formatEstimate(without)}</strong> ${strengthTag(without.strength)} without the ${countLabel(without.removed, 'serious outlier')}</p>`
          : before?.outliers && measured ? html`<p class="data-muted">No serious outliers affect this estimate.</p>` : nothing}
      </div>
    </div>
    ${measured && criterion.estimate.kind !== 'count' ? html`<meter min="0" max="1" low="0.5" high="0.75" optimum="1" value=${criterion.estimate.value}
      aria-label=${`${criterion.title}: ${formatEstimate(criterion.estimate)}`}></meter>` : nothing}
    <h4>Supporting statistics</h4>
    ${statList(criterion.stats, pruned ? before?.stats : null)}
    ${criterion.key === 'typicality' ? representativeForm(ctx, active, investigate) : nothing}
    ${criterion.key === 'numerosity' && before?.withoutOutliers ? html`<p class="data-muted">The count without outliers removes every serious outlier identified for the other criteria on this page.</p>` : nothing}
    ${outlierSection(ctx, before || criterion, flagged)}
    <details class="data-detail"><summary>How this is estimated</summary>
      <p>${criterion.basis}</p>
      <p><strong>Question for counsel.</strong> ${criterion.question}</p>
      <p><strong>Evidence limits.</strong> ${criterion.limits}</p>
    </details>
  </article>`;
}

function summaryTiles(current, baseline) {
  return html`<div class="data-metrics data-cert-summary">${current.criteria.map((c, i) => {
    const without = baseline.criteria[i]?.withoutOutliers;
    return html`<button type="button" class="data-metric data-cert-tile" aria-label=${`${c.title}: ${formatEstimate(c.estimate)}, ${STRENGTH[c.strength]}`}
      @click=${() => document.getElementById(`criterion-${c.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      <span class="data-cert-tile__title">${c.title}</span>
      <strong>${formatEstimate(c.estimate)}</strong>
      ${strengthTag(c.strength)}
      <span class="data-cert-tile__note">${without ? `Could be ${formatEstimate(without)} without ${countLabel(without.removed, 'serious outlier')}` : c.rule}</span>
    </button>`;
  })}</div>`;
}

export function certification(ctx, active, { investigate, exclude }) {
  const s = ctx.cohesion;
  if (!active) return empty('Run a class analysis', 'Certification evidence is scoped to the applied class definition.');
  const dataset = ctx.datasets.participants;
  const report = active.envelope.result;
  const current = active.envelope.provenance.dataset.version === dataset.version;
  const { baseline, current: pruned } = current ? indicators(ctx, active) : {};
  const prunedCount = current ? [...s.pruned].filter((id) => active.membership.included.includes(id)).length : 0;
  const flagged = new Map((report.outliers || []).map((o) => [o.rowId, o.flaggedBy.map(heading).join(', ')]));
  return html`<section class="data-panel data-cert">
    <div class="data-panel__head"><div><h2>Certification Analysis</h2><p>${active.definition.name} · how far the case records support each Rule 23 requirement</p></div>
      <a class="data-record" href="https://www.law.cornell.edu/rules/frcp/rule_23" target="_blank" rel="noopener noreferrer">Read Rule 23 ↗</a></div>
    <div class="data-form-row">
      ${select('Certification route', s.route, ROUTES, (route) => { s.route = route; ctx.refresh(); })}
      ${active.definition.kind === 'subclass' ? html`<span class="data-tag">Proposed subclass · Rule 23(c)(5)</span>` : nothing}
    </div>
    ${!current ? html`<p class="data-message" role="status">The campaign data has changed since this definition was applied. Use “Run cohesion” above to estimate the criteria on the current records.</p>`
      : html`
      <p class="data-muted">${baseline.caveat}</p>
      ${summaryTiles(pruned, baseline)}
      ${prunedCount ? html`<div class="data-message data-cert-pruning" role="status">
        <span><strong>${countStatement(prunedCount, 'record', 'be', 'pruned', { title: true })}</strong> from the estimates below (${number(pruned.population.count)} of ${number(baseline.population.count)} remain). The campaign and the applied definition are unchanged.</span>
        <div class="data-actions">
          ${action('Restore all', () => { s.pruned = new Set(); ctx.refresh(); })}
          ${action('Exclude pruned records from the class definition', () => exclude([...s.pruned]), { primary: true })}
        </div>
      </div>` : nothing}
      <div class="data-cert-grid">${pruned.criteria.map((criterion, i) => criterionCard(ctx, criterion, baseline.criteria[i],
        { pruned: prunedCount, flagged, active, investigate }))}</div>`}
    <details class="data-detail"><summary>Recorded case evidence</summary>${evidenceTable(report.caseEvidence)}</details>
    <details class="data-detail"><summary>Subclasses under Rule 23(c)(5)</summary>
      <p>Where a characteristic divides the class, save each group as a proposed subclass in Class Definition and review the requirements for each separately.</p>
      ${action('Go to Class Definition', () => { s.section = 'definition'; ctx.refresh(); })}</details>
  </section>`;
}
