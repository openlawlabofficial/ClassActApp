import { html, nothing, render } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { init, use } from 'echarts/core';
import { BarChart, BoxplotChart, HeatmapChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { AriaComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { state } from '../../lib/state.js';
import { href } from '../../lib/ui/router.js';
import { icon } from '../../lib/ui/icons.js';
import { openDialog, dialogHeader } from '../../lib/ui/dialog.js';
import { resolvePopulation } from '../../lib/analysis/data/filter.js';
import { formatValue } from '../../lib/analysis/data/dataset.js';
import { CHART_LABELS, chartOption, number } from './presentation.js';

export { describeFilter } from '../../lib/analysis/discovery/language.js';

use([AriaComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent,
  TooltipComponent, VisualMapComponent, SVGRenderer, BarChart, BoxplotChart, HeatmapChart, LineChart, PieChart, ScatterChart]);

export const DATA_SOURCES = [['participants', 'Participant filings'], ['joinResponses', 'Join form responses'], ['submissions', 'Case submissions']];

/** Date inputs at the field's precision: a day, a month, or a year. */
function dateInputType(field) {
  if (field?.type !== 'temporal' && field?.type !== 'interval') return null;
  return field.datePrecision === 'year' ? 'number' : field.datePrecision === 'month' ? 'month' : 'date';
}

const TYPE_NAMES = {
  numeric: 'Number', categorical: 'Category', ordinal: 'Ordered category', binary: 'Yes / no', multi: 'Multiple categories',
  temporal: 'Date', interval: 'Date range', text: 'Text', identifier: 'Identifier', empty: 'No values',
};
const VALUE_TYPE_NAMES = { currency: 'Currency', percentage: 'Percentage', duration: 'Duration', datetime: 'Date and time', longText: 'Long text' };

/** Readable type of a dataset field, with its unit or date precision: “Currency (USD)”, “Date (by month)”. */
export function fieldTypeLabel(field) {
  const name = VALUE_TYPE_NAMES[field.valueType] || TYPE_NAMES[field.type] || field.type;
  const detail = (field.type === 'temporal' || field.type === 'interval') && field.datePrecision && field.datePrecision !== 'day'
    ? `by ${field.datePrecision}` : field.format === 'currency' ? field.currency || field.symbol : field.format === 'duration' ? field.unit : field.unit && field.type === 'numeric' ? field.unit : null;
  return detail ? `${name} (${detail})` : name;
}

export function analysisFields(dataset) {
  return dataset.fields.filter((f) => !['identifier', 'pii'].includes(f.role) && !['text', 'empty', 'identifier'].includes(f.type));
}

const themeQuery = matchMedia('(prefers-color-scheme: dark)');

class AnalysisChart extends HTMLElement {
  set view(value) {
    if (this.model?.spec === value.spec && this.model?.representation === value.representation) return;
    this.model = value;
    this.dirty = true;
    this.paint();
  }

  connectedCallback() {
    this.resizeObserver = new ResizeObserver(() => {
      this.paint();
      if (this.clientWidth && this.clientHeight) this.chart?.resize();
    });
    this.resizeObserver.observe(this);
    this.themeObserver = new MutationObserver(this.restyle);
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    themeQuery.addEventListener('change', this.restyle);
    this.restyle();
  }

  disconnectedCallback() {
    this.resizeObserver?.disconnect();
    this.themeObserver?.disconnect();
    themeQuery.removeEventListener('change', this.restyle);
    this.chart?.dispose();
    this.chart = null;
  }

  restyle = () => {
    this.dirty = true;
    this.paint();
  };

  paint() {
    if (!this.isConnected || !this.clientWidth || !this.clientHeight || !this.model || !this.dirty) return;
    const css = getComputedStyle(this);
    const token = (key) => css.getPropertyValue(key).trim();
    this.chart ??= init(this, undefined, { renderer: 'svg' });
    this.chart.setOption(chartOption(this.model.spec, this.model.representation, {
      color: ['--accent-indicator', '--teal-600', '--sky-700', '--violet-600', '--orange-700'].map(token),
      text: token('--fg-secondary'), border: token('--border'), surface: token('--surface-raised'),
      font: token('--font-sans'), ramp: ['--surface-sunken', '--accent-indicator', '--accent-text'].map(token),
    }), true);
    this.dirty = false;
  }
}

customElements.define('classact-analysis-chart', AnalysisChart);

export const action = (label, onclick, { primary = false, disabled = false, symbol } = {}) => html`
  <button class=${`button button--small${primary ? '' : ' button--secondary'}`} type="button" ?disabled=${disabled} @click=${onclick}>
    ${symbol ? icon(symbol, 15) : nothing}${label}
  </button>`;

export const empty = (title, description, controls = nothing) => html`
  <div class="data-empty"><h3>${title}</h3><p>${description}</p>${controls}</div>`;

export const options = (items, selected) => items.map(([value, label]) => html`<option value=${value} ?selected=${value === selected}>${label}</option>`);
export const fieldOptions = (fields) => fields.map(({ key, label }) => [key, label]);

export function select(label, value, items, onChange, { disabled = false } = {}) {
  return html`<label class="data-field"><span>${label}</span><select aria-label=${label} ?disabled=${disabled}
    @change=${(e) => onChange(e.target.value)}>${options(items, value)}</select></label>`;
}

export function input(label, value, onChange, type = 'text', attrs = {}) {
  return html`<label class="data-field"><span>${label}</span><input aria-label=${label} type=${type} .value=${live(String(value ?? ''))}
    placeholder=${attrs.placeholder ?? ''} min=${attrs.min ?? ''} max=${attrs.max ?? ''}
    @input=${(e) => onChange(e.target.value)} /></label>`;
}

export function checkbox(label, checked, onChange) {
  return html`<label class="data-check"><input type="checkbox" .checked=${live(Boolean(checked))}
    @change=${(e) => onChange(e.target.checked)} /> ${label}</label>`;
}

export function table(columns, rows, { caption, limit = 25 } = {}) {
  if (!rows?.length) return html`<p class="data-muted">No rows to display.</p>`;
  const grid = (slice) => html`<div class="data-table-wrap" tabindex="0" role="region" aria-label=${caption || 'Analytical results'}>
    <table class="data-table">${caption ? html`<caption>${caption}</caption>` : nothing}
      <thead><tr>${columns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead>
      <tbody>${slice.map((row) => html`<tr>${row.map((cell) => html`<td>${typeof cell === 'number' ? number(cell) : cell ?? '—'}</td>`)}</tr>`)}</tbody>
    </table></div>`;
  return html`${grid(rows.slice(0, limit))}
    ${rows.length > limit ? html`<details class="data-more-rows" @toggle=${(event) => {
      const detail = event.currentTarget;
      if (detail.open && !detail.querySelector('table')) {
        const mount = detail.querySelector('.data-more-rows__mount');
        let start = limit;
        const pageSize = 75;
        const paint = () => render(html`${grid(rows.slice(start, start + pageSize))}
          <div class="data-actions">
            ${action('Previous page', () => { start -= pageSize; paint(); }, { disabled: start === limit })}
            <span role="status">${number(start + 1)}–${number(Math.min(start + pageSize, rows.length))} of ${number(rows.length)}</span>
            ${action('Next page', () => { start += pageSize; paint(); }, { disabled: start + pageSize >= rows.length })}
          </div>`, mount);
        paint();
      }
    }}><summary>Show remaining ${number(rows.length - limit)} rows</summary><div class="data-more-rows__mount"></div></details>` : nothing}`;
}

export function display(model, choice, setChoice, { compact = false, caption = true } = {}) {
  const current = model.alternatives.includes(choice) ? choice : model.alternatives[0];
  return html`<figure class=${`data-figure${compact ? ' data-figure--compact' : ''}`}>
    ${setChoice && model.alternatives.length > 1 ? html`<div class="data-representation">${select('View as', current,
      model.alternatives.map((key) => [key, CHART_LABELS[key]]), setChoice)}</div>` : nothing}
    ${current === 'statistic' ? html`<div class="data-statistic">${model.headline}</div>`
      : !model.table?.rows.length ? html`<p class="data-muted">There are no values to display for this selection.</p>`
        : current === 'table' ? table(model.table.columns, model.table.rows, { caption: model.spec?.title })
          : html`<classact-analysis-chart aria-label=${model.spec.title} .view=${{ spec: model.spec, representation: current }}></classact-analysis-chart>`}
    ${caption && (model.caption || model.spec?.caveat) ? html`<figcaption>${model.caption}
      ${model.spec?.caveat ? html`<span class="data-caveat">${model.spec.caveat}</span>` : nothing}</figcaption>` : nothing}
  </figure>`;
}

export function runStatus(job, envelope) {
  const caveats = [...new Set([...(envelope?.limitations || []), ...(envelope?.warnings || []),
    ...(envelope?.completeness?.notes || []), ...(envelope?.result?.caveats || [])]
    .map((entry) => typeof entry === 'string' ? entry : entry.message).filter(Boolean))];
  return html`
    ${job?.controller ? html`<div class="data-run" role="status">
      <span>${job.progress?.message || 'Preparing analysis…'}</span>
      <progress aria-label="Analysis progress" max="1" value=${job.progress?.fraction ?? 0}></progress>
      ${action('Cancel', () => job.controller.abort())}
    </div>` : nothing}
    ${job?.error ? html`<p class="data-message data-message--warning" role="alert">${job.error}</p>` : nothing}
    ${envelope?.status === 'partial' || caveats.length ? html`
      <details class="data-message" ?open=${envelope?.status === 'partial'}>
        <summary>${envelope?.status === 'partial' ? 'Partial result · review limitations' : 'How this was calculated'}</summary>
        ${caveats.length ? html`<ul>${caveats.map((note) => html`<li>${note}</li>`)}</ul>` : nothing}
      </details>` : nothing}`;
}

export function provenance(envelope) {
  const p = envelope?.provenance;
  if (!p) return nothing;
  return html`<details class="data-detail"><summary>Reproducibility and methods</summary>
    <dl class="data-facts">
      <dt>Engine</dt><dd>${p.engine.name} ${p.engine.version} · ${p.backend}</dd>
      <dt>Data version</dt><dd class="mono">${p.dataset.version}</dd>
      <dt>Calculated</dt><dd>${new Date(p.computedAt).toLocaleString()}</dd>
      <dt>Seed</dt><dd class="mono">${p.seed}</dd>
      <dt>Algorithms</dt><dd>${Object.entries(p.algorithms).map(([key, version]) => `${key} ${version}`).join(', ') || 'Descriptive query'}</dd>
    </dl>
  </details>`;
}

/** The name saved on a participant filing (or join response), for showing beside its record link. */
export function recordName(recordId, type = 'participant') {
  const id = String(recordId ?? '');
  if (!id) return '';
  let record = (state.participantFilings || []).find((entry) => String(entry.id) === id);
  if (!record && type !== 'participant') {
    // A join response is named by the participant it belongs to.
    const response = (state.joinFormResponses || []).find((entry) => String(entry.id) === id);
    record = response && ((state.participantFilings || []).find((entry) => entry.id === response.participant_id) || response);
  }
  if (!record) return '';
  return String(record.full_legal_name || '').trim() || 'Unnamed participant';
}

/**
 * A link to a participant filing in Search, with the participant's saved
 * name beside it. Pass `withName: false` where a table shows the name in a
 * column of its own.
 */
export function recordLink(campaignId, recordId, type = 'participant', { withName = true } = {}) {
  const link = html`<a class="data-record" href=${href({ name: 'search', campaignId, recordType: type, recordId })}>${recordId}</a>`;
  if (!withName) return link;
  const name = recordName(recordId, type);
  return html`<span class="data-record-ref">${link}${name ? html`<span class="data-record-ref__name">${name}</span>`
    : html`<span class="data-record-ref__name data-record-ref__name--missing">Not in this campaign now</span>`}</span>`;
}

/** The name cell of a record table: the saved name, or a note that the record is gone. */
export function recordNameCell(recordId, type = 'participant') {
  const name = recordName(recordId, type);
  return name ? html`<span class="data-record-name">${name}</span>` : html`<span class="data-muted">Not in this campaign now</span>`;
}

/**
 * The records an Explore finding is about, within the records that were
 * explored: the finding's own rows, or the rows its population selects.
 * Returns participant filing ids, or null when the finding names none.
 */
export function linkedRecordIds(dataset, finding, original) {
  if (!dataset || !finding) return null;
  const own = finding.population;
  const linked = finding.rowIds?.length ? { rowIds: finding.rowIds }
    : own?.field || own?.all || own?.any || own?.not ? { filter: own }
      : own;
  const filter = original?.filter && linked?.filter ? { all: [original.filter, linked.filter] } : linked?.filter || original?.filter;
  const rows = resolvePopulation(dataset, linked || original ? { ...original, ...linked, filter } : undefined);
  return { linked: Boolean(linked), ids: rows.map((row) => dataset.rowIds[row]) };
}

/**
 * A table of participant filings: the link to each filing, the participant's
 * saved name beside it, then the finding's fields as they are now.
 */
export function linkedRecordsTable(campaignId, dataset, ids, fieldKeys = [], { caption } = {}) {
  const fields = dataset ? analysisFields(dataset).filter((f) => fieldKeys.includes(f.key)) : [];
  const rowOf = new Map((dataset?.rowIds || []).map((id, row) => [id, row]));
  return table(['Participant filing', 'Name', ...fields.map((f) => f.label)], ids.map((id) => {
    const row = rowOf.get(String(id));
    return [
      recordLink(campaignId, id, 'participant', { withName: false }), recordNameCell(id),
      ...fields.map((f) => (row === undefined ? null : formatValue(f, dataset.columns[f.key][row]))),
    ];
  }), { caption });
}

export function recordList(campaignId, ids, type, additionalAction) {
  if (!ids) return html`<p class="data-muted">The engine did not return a record list for this result.</p>`;
  return table(additionalAction ? ['Participant filing', 'Name', 'Action'] : ['Participant filing', 'Name'], ids.map((id) => [
    recordLink(campaignId, id, type, { withName: false }), recordNameCell(id, type), ...(additionalAction ? [additionalAction(id)] : []),
  ]));
}

export function editorDialog(title, content, onSubmit, { description, submit = 'Save', size = 'md' } = {}) {
  let pending = false;
  let error = '';
  return openDialog({ size, content: (dialog) => html`
    <form class="dialog__form" @submit=${async (event) => {
      event.preventDefault();
      if (pending) return;
      const data = new FormData(event.currentTarget);
      pending = true;
      error = '';
      dialog.update();
      try {
        await onSubmit(data);
        dialog.close();
      } catch (err) {
        error = err.message;
        pending = false;
        dialog.update();
      }
    }}>
      ${dialogHeader(dialog, { title, description })}
      <div class="dialog__body data-form">${content(dialog)}
        ${error ? html`<p role="alert" class="data-message data-message--warning">${error}</p>` : nothing}
      </div>
      <footer class="dialog__footer">
        ${action('Cancel', () => dialog.close())}
        <button type="submit" class="button" ?disabled=${pending}>${pending ? 'Saving…' : submit}</button>
      </footer>
    </form>` });
}

const operators = {
  eq: 'Is', neq: 'Is different from', contains: 'Contains', gte: 'At least',
  lte: 'At most', gt: 'Greater than', lt: 'Less than', missing: 'Is missing', present: 'Is recorded',
};

export function conditionEditor(conditions, fields, change, { exclusions = false, addLabel = 'Add filter' } = {}) {
  return html`<div class="data-conditions">
    ${repeat(conditions, (c) => c.id, (c, i) => {
      const field = fields.find((f) => f.key === c.field);
      const ordered = ['numeric', 'temporal', 'interval'].includes(field?.type);
      const available = Object.entries(operators).filter(([op]) => op === c.op || (ordered ? op !== 'contains' && (field.type !== 'interval' || !['eq', 'neq'].includes(op)) : !['gte', 'lte', 'gt', 'lt'].includes(op)));
      const update = (patch) => change(conditions.map((item) => item === c ? { ...item, ...patch } : item));
      return html`<div class="data-condition">
        ${exclusions ? select(`Criterion ${i + 1}`, c.exclude ? 'exclude' : 'require', [['require', 'Require'], ['exclude', 'Exclude matches']], (value) => update({ exclude: value === 'exclude' })) : nothing}
        ${select(`Field ${i + 1}`, c.field, [['', 'Choose a field'], ...fieldOptions(fields)], (value) => update({ field: value, op: fields.find((f) => f.key === value)?.type === 'interval' ? 'gte' : 'eq', value: '' }))}
        ${select(`Condition ${i + 1}`, c.op, available, (op) => update({ op, value: '' }), { disabled: !field })}
        ${!['present', 'missing'].includes(c.op) ? field?.type === 'binary'
          ? select(`Value ${i + 1}`, c.value, [['', 'Choose a value'], ['true', 'Yes'], ['false', 'No']], (value) => update({ value }))
          : input(`Value ${i + 1}`, c.value, (value) => update({ value }), dateInputType(field) || (field?.type === 'numeric' ? 'number' : 'text')) : nothing}
        <button class="button button--ghost button--icon" type="button" aria-label=${`Remove criterion ${i + 1}`}
          @click=${() => change(conditions.filter((item) => item !== c))}>${icon('x', 16)}</button>
      </div>`;
    })}
    ${action(addLabel, () => change([...conditions, { id: crypto.randomUUID(), field: '', op: 'eq', value: '', exclude: false }]), { symbol: 'plus', disabled: !fields.length })}
  </div>`;
}

export function conditionFilters(conditions) {
  return conditions.map(({ field, op, value, exclude }) => {
    if (!field || (!['present', 'missing'].includes(op) && !String(value ?? '').trim())) {
      throw new Error('Complete or remove each unfinished filter.');
    }
    const filter = ['present', 'missing'].includes(op) ? { field, op } : { field, op, value };
    return exclude ? { not: filter } : filter;
  });
}
