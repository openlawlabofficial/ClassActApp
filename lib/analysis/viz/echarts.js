/**
 * Converts neutral visualisation specs (viz/spec.js) to Apache ECharts
 * options. Pure function with no dependency on ECharts itself, so it runs in
 * workers and tests; the page passes the result to `chart.setOption()`.
 * Styling is deliberately minimal — colours and typography belong to the
 * host application's theme.
 */

import { formatWith, isDateFormat } from './format.js';

const percent = (v) => `${Math.round(v * 1000) / 10}%`;
const DAY_MS = 86400000;

/**
 * A continuous axis for formatted numbers. On scatter plots, dates become a
 * UTC time axis (epoch days converted to milliseconds), so ticks fall on
 * calendar boundaries; elsewhere a value axis labels its ticks as dates.
 * Either way they read as dates, never as day counts.
 */
function valueAxis(format, extra = {}) {
  if (isDateFormat(format)) {
    return { ...extra, type: 'time', scale: true, axisLabel: { formatter: (ms) => formatWith(format, Math.round(ms / DAY_MS)) } };
  }
  return formattedAxis(format, extra);
}
function formattedAxis(format, extra = {}) {
  const axis = { type: 'value', ...extra };
  if (format) axis.axisLabel = { formatter: (v) => formatWith(format, v) };
  if (isDateFormat(format)) axis.scale = true;
  return axis;
}
const toAxis = (format, v) => (isDateFormat(format) && typeof v === 'number' ? v * DAY_MS : v);
const show = (format, v, unit) => (typeof v === 'number' ? formatWith(format, v, { unit }) : v ?? '—');

function base(spec) {
  const option = {
    title: { text: spec.title || '', subtext: spec.subtitle || spec.caveat || '', left: 'left' },
    tooltip: { trigger: 'item' },
    grid: { left: 48, right: 24, top: spec.subtitle || spec.caveat ? 72 : 48, bottom: 48, containLabel: true },
    aria: { enabled: true },
  };
  return option;
}

export function toEChartsOption(spec) {
  if (!spec || !spec.type) throw new Error('A visualisation spec needs a type.');
  const option = base(spec);
  const { data, encoding = {} } = spec;
  switch (spec.type) {
    case 'bar': {
      const category = { type: 'category', data: data.categories, axisLabel: { interval: 0, overflow: 'truncate', width: 140 } };
      const value = formattedAxis(encoding.valueFormat, { name: encoding.valueLabel });
      option.tooltip.trigger = 'axis';
      if (encoding.valueFormat) option.tooltip.formatter = (params) => [].concat(params).map((p) => `${p.name}: ${show(encoding.valueFormat, p.value, true)}`).join('\n');
      option.xAxis = encoding.horizontal ? value : category;
      option.yAxis = encoding.horizontal ? category : value;
      option.series = [{
        type: 'bar',
        data: data.values.map((v, i) => (encoding.highlight !== null && encoding.highlight !== undefined && i === encoding.highlight ? { value: v, itemStyle: { opacity: 1 } } : { value: v, itemStyle: { opacity: encoding.highlight === null || encoding.highlight === undefined ? 1 : 0.55 } })),
      }];
      return option;
    }
    case 'stackedBar':
      option.tooltip.trigger = 'axis';
      option.legend = { top: 28 };
      option.xAxis = { type: 'category', data: data.categories, axisLabel: { interval: 0, overflow: 'truncate', width: 120 } };
      option.yAxis = { type: 'value', name: encoding.valueLabel, max: encoding.normalised ? 1 : undefined, axisLabel: encoding.normalised ? { formatter: (v) => percent(v) } : undefined };
      option.series = data.series.map((s) => ({ type: 'bar', name: s.name, stack: 'total', data: s.values }));
      return option;
    case 'histogram': {
      const edge = (v) => (encoding.edgeFormat ? formatWith(encoding.edgeFormat, v) : v);
      const labels = data.counts.map((_, i) => `${edge(data.edges[i])}–${edge(data.edges[i + 1])}${encoding.unit && !encoding.edgeFormat ? ` ${encoding.unit}` : ''}`);
      option.tooltip.trigger = 'axis';
      option.xAxis = { type: 'category', data: labels };
      option.yAxis = { type: 'value', name: encoding.valueLabel };
      option.series = [{ type: 'bar', barCategoryGap: '2%', data: data.counts }];
      return option;
    }
    case 'line': {
      option.tooltip.trigger = 'axis';
      option.legend = data.series.length > 1 ? { top: 28 } : undefined;
      option.xAxis = { type: 'category', data: data.x, boundaryGap: false };
      option.yAxis = formattedAxis(encoding.valueFormat, { name: encoding.valueLabel });
      if (encoding.valueFormat) {
        option.tooltip.formatter = (params) => {
          const list = [].concat(params);
          return [list[0]?.name, ...list.map((p) => `${p.seriesName}: ${show(encoding.valueFormat, p.value, true)}`)].join('\n');
        };
      }
      const markers = (spec.annotations || []).filter((a) => a.kind === 'marker');
      const segments = (spec.annotations || []).filter((a) => a.kind === 'segment');
      option.series = data.series.map((s, k) => ({
        type: 'line',
        name: s.name,
        data: s.values,
        showSymbol: data.x.length < 40,
        markLine: k === 0 && markers.length ? { symbol: 'none', label: { formatter: '{b}' }, data: markers.map((m) => ({ name: m.label, xAxis: m.x })) } : undefined,
        markArea: k === 0 && segments.length ? { silent: true, itemStyle: { opacity: 0.08 }, data: segments.map((sg) => [{ xAxis: sg.from, name: sg.label }, { xAxis: sg.to }]) } : undefined,
      }));
      return option;
    }
    case 'scatter': {
      const { xFormat, yFormat } = encoding;
      option.xAxis = valueAxis(xFormat, { name: encoding.xLabel, scale: true });
      option.yAxis = valueAxis(yFormat, { name: encoding.yLabel, scale: true });
      if (isDateFormat(xFormat) || isDateFormat(yFormat)) option.useUTC = true;
      const point = (x, y) => [toAxis(xFormat, x), toAxis(yFormat, y)];
      const groups = new Map();
      for (const p of data.points) {
        const g = p[2] ?? 'all';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(point(p[0], p[1]));
      }
      option.legend = groups.size > 1 ? { top: 28 } : undefined;
      option.series = [...groups.entries()].map(([name, points]) => ({ type: 'scatter', name: String(name), data: points, symbolSize: 6 }));
      const regression = (spec.annotations || []).find((a) => a.kind === 'regression');
      if (regression && data.points.length) {
        const xs = data.points.map((p) => p[0]);
        const lo = Math.min(...xs);
        const hi = Math.max(...xs);
        option.series.push({ type: 'line', name: 'Trend', showSymbol: false, tooltip: { show: false }, data: [point(lo, regression.intercept + regression.slope * lo), point(hi, regression.intercept + regression.slope * hi)] });
      }
      const fromAxis = (format, v) => (isDateFormat(format) ? v / DAY_MS : v);
      option.tooltip.formatter = (p) => {
        const [x, y] = p.value || p.data || [];
        const text = `${encoding.xLabel || 'X'}: ${show(xFormat, fromAxis(xFormat, x), true)}\n${encoding.yLabel || 'Y'}: ${show(yFormat, fromAxis(yFormat, y), true)}`;
        return groups.size > 1 ? `${p.seriesName}\n${text}` : text;
      };
      return option;
    }
    case 'heatmap': {
      const values = data.cells.map((c) => c[2]).filter((v) => typeof v === 'number');
      option.tooltip.position = 'top';
      option.xAxis = { type: 'category', data: data.x, splitArea: { show: true }, axisLabel: { interval: 0, rotate: data.x.length > 6 ? 30 : 0 } };
      option.yAxis = { type: 'category', data: data.y, splitArea: { show: true } };
      option.visualMap = { min: encoding.min ?? Math.min(...values, 0), max: encoding.max ?? Math.max(...values, 1), calculable: true, orient: 'horizontal', left: 'center', bottom: 0 };
      option.grid.bottom = 72;
      option.series = [{ type: 'heatmap', data: data.cells, label: { show: data.cells.length <= 64 } }];
      if (encoding.valueFormat) {
        const cell = (p) => show(encoding.valueFormat, Array.isArray(p.value) ? p.value[2] : p.value);
        option.series[0].label.formatter = cell;
        option.tooltip.formatter = (p) => `${data.y[p.value[1]]} · ${data.x[p.value[0]]}: ${cell(p)}`;
        option.visualMap.formatter = (v) => formatWith(encoding.valueFormat, v);
      }
      return option;
    }
    case 'box': {
      const format = encoding.valueFormat;
      option.xAxis = { type: 'category', data: data.categories, axisLabel: { interval: 0 } };
      option.yAxis = formattedAxis(format, { name: encoding.valueLabel, scale: true });
      option.series = [{ type: 'boxplot', data: data.boxes }];
      if (format) {
        const names = ['Lowest', 'Lower quartile', 'Median', 'Upper quartile', 'Highest'];
        option.tooltip.formatter = (p) => {
          const box = (Array.isArray(p.data) ? p.data : p.value || []).slice(-5);
          return [p.name, ...box.map((v, i) => `${names[i]}: ${formatWith(format, v)}`)].join('\n');
        };
      }
      return option;
    }
    case 'patternBars': {
      const patterns = [...data.patterns].reverse();
      option.tooltip.trigger = 'axis';
      option.xAxis = { type: 'value', max: 1, name: encoding.valueLabel, axisLabel: { formatter: (v) => percent(v) } };
      option.yAxis = { type: 'category', data: patterns.map((p) => p.label), axisLabel: { width: 260, overflow: 'truncate' } };
      option.series = [{ type: 'bar', data: patterns.map((p) => p.share), label: { show: true, position: 'right', formatter: ({ value }) => percent(value) } }];
      return option;
    }
    case 'projection': {
      option.xAxis = { type: 'value', show: false, scale: true };
      option.yAxis = { type: 'value', show: false, scale: true };
      const groups = new Map();
      for (const p of data.points) {
        const g = p[2] ?? -1;
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push({ value: [p[0], p[1]], name: p[3] ?? '' });
      }
      option.legend = { top: 28, type: 'scroll' };
      option.series = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([g, points]) => ({
        type: 'scatter',
        name: data.groupLabels?.[g] || (g < 0 ? 'Not in a cluster' : `Group ${g + 1}`),
        data: points,
        symbolSize: 6,
      }));
      return option;
    }
    case 'table':
      // ECharts has no table component; return a dataset the host can render as a table.
      return { ...option, dataset: { dimensions: data.columns, source: data.rows }, table: true };
    default:
      throw new Error(`Unknown visualisation type “${spec.type}”.`);
  }
}
