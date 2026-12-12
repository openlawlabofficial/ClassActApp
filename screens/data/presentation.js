import { analysisCaption } from '../../lib/analysis/discovery/language.js';
import { toEChartsOption } from '../../lib/analysis/viz/echarts.js';
import { formatWith, measureFormatOf, valueFormatOf } from '../../lib/analysis/viz/format.js';

export const CHART_LABELS = {
  statistic: 'Statistic', bar: 'Bar chart', horizontal: 'Horizontal bars', pie: 'Pie chart',
  histogram: 'Histogram', stackedBar: 'Stacked bars', grouped: 'Grouped bars',
  line: 'Line chart', timeseriesBars: 'Time series bars', scatter: 'Scatter plot',
  heatmap: 'Heatmap', box: 'Box plot', patternBars: 'Pattern bars', projection: 'Projection', table: 'Table',
};

const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const shares = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
export const number = (value) => Number.isFinite(value)
  ? (value !== 0 && Math.abs(value) < 0.001 ? value.toExponential(2) : numbers.format(value)) : '—';
export const percent = (value) => Number.isFinite(value) ? shares.format(value) : '—';
export const heading = (value) => String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, (x) => x.toUpperCase());

/** A table cell in the axis format (dates, amounts); plain numbers are left for the table to format. */
const cell = (format, value) => (format && typeof value === 'number' ? formatWith(format, value) : value);

function tableFor(spec) {
  if (!spec) return null;
  const { data, encoding = {} } = spec;
  const value = encoding.valueLabel || 'Value';
  const v = (x) => cell(encoding.valueFormat, x);
  switch (spec.type) {
    case 'table': return data;
    case 'bar': return { columns: ['Category', value], rows: data.categories.map((c, i) => [c, v(data.values[i])]) };
    case 'histogram': return { columns: ['Range', value], rows: data.counts.map((c, i) => [`${cell(encoding.edgeFormat, data.edges[i])}–${cell(encoding.edgeFormat, data.edges[i + 1])}`, c]) };
    case 'line':
    case 'stackedBar': return {
      columns: [spec.type === 'line' ? 'Period' : 'Category', ...data.series.map((s) => s.name)],
      rows: (data.x || data.categories).map((c, i) => [c, ...data.series.map((s) => v(s.values[i]))]),
    };
    case 'heatmap': {
      const rows = data.y.map((label) => [label, ...data.x.map(() => null)]);
      for (const [x, y, z] of data.cells) rows[y][x + 1] = v(z);
      return { columns: ['Category', ...data.x], rows };
    }
    case 'scatter': return { columns: [encoding.xLabel, encoding.yLabel, 'Group'], rows: data.points.map(([x, y, g]) => [cell(encoding.xFormat, x), cell(encoding.yFormat, y), g]) };
    case 'projection': return { columns: ['X', 'Y', 'Group', 'Record'], rows: data.points };
    case 'box': return {
      columns: ['Group', 'Records', 'Minimum', 'First quartile', 'Median', 'Third quartile', 'Maximum'],
      rows: data.categories.map((c, i) => [c, data.counts[i], ...data.boxes[i].map(v)]),
    };
    case 'patternBars': return { columns: ['Pattern', 'Records', 'Share'], rows: data.patterns.map((p) => [p.label, p.count, percent(p.share)]) };
    default: return null;
  }
}

/**
 * Results saved before charts carried value formats: recover the formats of
 * date and amount axes from the analysis and the dataset, so older saved
 * analyses also show calendar dates rather than day numbers.
 */
const recovered = new WeakMap();
function withFormats(spec, analysis, dataset) {
  if (!spec?.encoding || !dataset || !analysis) return spec;
  // Keep the same object across renders so the chart is not repainted needlessly.
  if (recovered.has(spec)) return recovered.get(spec);
  const field = (key) => dataset.fields.find((f) => f.key === key);
  const missing = {};
  const recover = (key, format) => { if (!spec.encoding[key] && format) missing[key] = format; };
  if (spec.type === 'scatter' && analysis.type === 'scatter') {
    recover('xFormat', valueFormatOf(field(analysis.x)));
    recover('yFormat', valueFormatOf(field(analysis.y)));
  } else if (spec.type === 'box' && analysis.type === 'compare') {
    recover('valueFormat', valueFormatOf(field(analysis.field)));
  } else if (['bar', 'line', 'heatmap'].includes(spec.type) && analysis.type === 'aggregate' && analysis.measures?.[0]?.field) {
    recover('valueFormat', measureFormatOf(field(analysis.measures[0].field), analysis.measures[0].agg));
  }
  const out = Object.keys(missing).length ? { ...spec, encoding: { ...spec.encoding, ...missing } } : spec;
  recovered.set(spec, out);
  return out;
}

/** Chart formats are based on the relationship encoded by the engine. */
export function presentation(result, { finding, dataset, analysis, spec: given = finding?.visualization ?? result?.visualization, caption } = {}) {
  const spec = withFormats(given, analysis, dataset);
  let table = tableFor(spec);
  const groupCount = analysis?.groupBy?.length || 0;
  const measureFormats = (analysis?.measures || []).map((m) => (m.field ? measureFormatOf(dataset?.fields.find((f) => f.key === m.field), m.agg) : null));
  if (result?.table?.columnLabels) {
    const { columnLabels, rows, labels } = result.table;
    table = {
      columns: columnLabels, rows: rows.map((row, i) => [
        ...(labels[i] || []), ...row.slice(groupCount).map((value, j) => analysis?.measures?.[j]?.agg === 'share' ? percent(value) : cell(measureFormats[j], value)),
      ]),
    };
  }
  if (result?.frequencies && analysis?.type === 'distribution') {
    table = { columns: ['Value', 'Records'], rows: result.frequencies.map(({ value, count }) => [value, count]) };
  }
  const field = dataset?.fields.find((f) => f.key === (analysis?.field ?? analysis?.groupBy?.[0]?.field ?? analysis?.groupBy?.[0]));
  const missingnessPie = finding?.kind === 'distribution' && finding.subject?.aspect === 'missing'
    && spec?.data?.values?.reduce((a, b) => a + b, 0) === finding.test?.n;
  const distributionPie = analysis?.type === 'distribution' && result?.frequencies?.length === spec?.data?.values?.length
    && result?.missing === 0 && field && ['binary', 'categorical', 'ordinal'].includes(field.type);
  const aggregatePie = analysis?.type === 'aggregate' && groupCount === 1 && field
    && ['binary', 'categorical', 'ordinal'].includes(field.type) && analysis.measures?.[0]?.agg === 'count'
    && !analysis.limit && result?.table?.rows.length === spec?.data?.values?.length
    && result?.table?.rows.reduce((sum, row) => sum + row[1], 0) === result.population?.count;
  // Breakdowns and key shares from Explore count every participant once, so they can be read as a pie.
  const findingPie = ['breakdown', 'share'].includes(finding?.kind) && finding.measures?.disjoint === true;
  const headline = finding?.kind === 'distribution' && (finding.subject?.aspect === 'dominant' || finding.subject?.aspect === 'missing')
    && Number.isFinite(finding.coverage?.share) ? percent(finding.coverage.share)
    : finding?.kind === 'share' && Number.isFinite(finding.measures?.share) ? percent(finding.measures.share)
    : finding?.kind === 'average' && Number.isFinite(finding.measures?.value) ? number(finding.measures.value)
    : analysis?.type === 'aggregate' && !groupCount && table?.rows.length === 1 && table.columns.length === 1
      ? (analysis.measures[0].agg === 'share' ? percent(result.table.rows[0][0])
        : measureFormats[0] ? cell(measureFormats[0], result.table.rows[0][0]) : number(table.rows[0][0])) : null;
  const extra = {
    bar: [spec?.encoding?.horizontal ? 'bar' : 'horizontal', ...((aggregatePie || distributionPie || missingnessPie || findingPie) && spec.data.values.length >= 2
      && spec.data.values.length <= 7 && spec.data.values.every((v) => v >= 0) ? ['pie'] : [])],
    stackedBar: ['grouped'],
    line: (spec?.annotations?.length || analysis?.cumulative || finding?.subject?.aspect === 'cumulative') ? [] : ['timeseriesBars'],
    heatmap: (analysis?.type === 'crosstab' || analysis?.type === 'aggregate') && spec?.data?.x?.length >= 2
      && spec.data.x.length <= 5 && spec.data.y.length <= 12 ? ['grouped'] : [],
  };
  let alternatives = [...new Set([headline !== null && 'statistic', (spec?.type === 'bar' && spec.encoding?.horizontal ? 'horizontal' : spec?.type), ...(extra[spec?.type] || []), table && 'table'].filter(Boolean))];
  if (finding?.kind === 'breakdown' && alternatives.includes('pie')) alternatives = ['pie', ...alternatives.filter((choice) => choice !== 'pie')];
  const defaultCaption = analysisCaption(result, field, dataset, analysis);
  return { spec, headline, table, alternatives, caption: caption ?? finding?.summary ?? defaultCaption };
}

export function chartOption(spec, representation, theme) {
  const option = toEChartsOption(representation === 'horizontal' || representation === 'bar'
    ? { ...spec, encoding: { ...spec.encoding, horizontal: representation === 'horizontal' } } : spec);
  const { color, text, border, surface, font, ramp } = theme;
  delete option.title;
  option.animation = false;
  option.color = color;
  option.textStyle = { color: text, fontFamily: font, fontSize: 12 };
  option.tooltip = { ...option.tooltip, renderMode: 'richText', confine: true, backgroundColor: surface, borderColor: border, textStyle: { color: text } };
  option.aria = { enabled: true, decal: { show: true } };
  if (option.grid) Object.assign(option.grid, { left: 12, right: 26, top: option.legend ? 46 : 31, bottom: spec.type === 'heatmap' ? 68 : 24 });
  if (option.legend) option.legend = { ...option.legend, top: 0, type: 'scroll', textStyle: { color: text }, pageTextStyle: { color: text } };
  for (const axis of [option.xAxis, option.yAxis].filter(Boolean)) {
    axis.axisLabel = { ...axis.axisLabel, color: text, overflow: 'truncate', hideOverlap: true, width: 115 };
    if (axis.type === 'value' && /^(share|cumulative share)/i.test(axis.name || '')) axis.axisLabel.formatter = percent;
    axis.nameTextStyle = { color: text };
    axis.splitLine = { lineStyle: { color: border } };
    if (axis.name) {
      axis.nameLocation = 'middle';
      axis.nameGap = axis === option.yAxis ? 52 : 25;
      if (axis === option.yAxis) option.grid.left = 54;
      else option.grid.bottom += 16;
    }
  }
  if (option.visualMap) {
    option.visualMap.textStyle = { color: text };
    option.visualMap.inRange = { color: ramp };
  }
  if (representation === 'grouped' && spec.type === 'heatmap') {
    const { data } = spec;
    const cells = new Map(data.cells.map(([x, y, value]) => [`${x}:${y}`, value]));
    return chartOption({
      type: 'stackedBar', title: spec.title,
      encoding: { valueLabel: spec.encoding.valueLabel },
      data: { categories: data.y, series: data.x.map((name, x) => ({
        name, values: data.y.map((_, y) => cells.get(`${x}:${y}`) ?? null),
      })) },
    }, 'grouped', theme);
  }
  if (representation === 'grouped') option.series = option.series.map(({ stack, ...series }) => series);
  if (representation === 'timeseriesBars') option.series = option.series.map(({ name, data }) => ({ type: 'bar', name, data }));
  if (representation === 'pie') {
    delete option.xAxis;
    delete option.yAxis;
    option.tooltip.trigger = 'item';
    option.series = [{
      type: 'pie', radius: ['27%', '60%'], avoidLabelOverlap: true,
      label: { color: text, formatter: '{b}\n{d}%', overflow: 'break', width: 88, lineHeight: 15 },
      data: spec.data.categories.map((name, i) => ({ name, value: spec.data.values[i] })),
    }];
  }
  return option;
}
