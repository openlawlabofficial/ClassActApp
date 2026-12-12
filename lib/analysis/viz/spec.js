/**
 * Renderer-neutral visualisation specs. Every analytical result carries one
 * of these; `toEChartsOption` (viz/echarts.js) turns it into an Apache
 * ECharts option, and another renderer could be added without touching the
 * engine. Specs are plain JSON and are stored with saved analyses.
 *
 *   { type, title, subtitle?, data, encoding?, annotations?, caveat? }
 *
 * Types: bar, stackedBar, histogram, line, scatter, heatmap, box, table,
 *        patternBars, projection
 *
 * Numeric values may carry a format in `encoding` (`xFormat`, `yFormat`,
 * `valueFormat`; see viz/format.js) so that dates read as calendar dates and
 * amounts with their currency in every renderer.
 */

export const VIZ_TYPES = ['bar', 'stackedBar', 'histogram', 'line', 'scatter', 'heatmap', 'box', 'table', 'patternBars', 'projection'];

const round = (v, d = 4) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

/** Category counts or shares. */
const withFormats = (encoding, formats) => {
  for (const [key, value] of Object.entries(formats)) if (value) encoding[key] = value;
  return encoding;
};

export function barSpec({ title, categories, values, valueLabel = 'Participants', horizontal = false, highlight = null, subtitle, valueFormat }) {
  return { type: 'bar', title, subtitle, data: { categories: categories.map(String), values: values.map((v) => round(v)) }, encoding: withFormats({ valueLabel, horizontal, highlight }, { valueFormat }) };
}

/** Grouped/stacked shares, e.g. an outcome across combinations. */
export function stackedBarSpec({ title, categories, series, valueLabel = 'Share', normalised = true, subtitle }) {
  return {
    type: 'stackedBar',
    title,
    subtitle,
    data: { categories: categories.map(String), series: series.map((s) => ({ name: String(s.name), values: s.values.map((v) => round(v)) })) },
    encoding: { valueLabel, normalised },
  };
}

export function histogramSpec({ title, edges, counts, valueLabel = 'Participants', unit, subtitle, markers, edgeFormat }) {
  return { type: 'histogram', title, subtitle, data: { edges: edges.map((v) => round(v)), counts }, encoding: withFormats({ valueLabel, unit }, { edgeFormat }), annotations: markers || [] };
}

/** Time series; `markers` are vertical lines (events, change points); `segments` shaded means. */
export function lineSpec({ title, x, series, valueLabel = 'Participants', markers = [], segments = [], subtitle, valueFormat }) {
  return {
    type: 'line',
    title,
    subtitle,
    data: { x: x.map(String), series: series.map((s) => ({ name: String(s.name), values: s.values.map((v) => round(v)) })) },
    encoding: withFormats({ valueLabel }, { valueFormat }),
    annotations: [...markers.map((m) => ({ kind: 'marker', ...m })), ...segments.map((s) => ({ kind: 'segment', ...s }))],
  };
}

export function scatterSpec({ title, points, xLabel, yLabel, groups, regression, subtitle, xFormat, yFormat }) {
  return {
    type: 'scatter',
    title,
    subtitle,
    data: { points: points.map((p) => [round(p[0]), round(p[1]), p[2] ?? null]), groups: groups || null },
    encoding: withFormats({ xLabel, yLabel }, { xFormat, yFormat }),
    annotations: regression ? [{ kind: 'regression', slope: round(regression.slope, 6), intercept: round(regression.intercept, 6) }] : [],
  };
}

export function heatmapSpec({ title, xCategories, yCategories, values, valueLabel = 'Value', min, max, subtitle, valueFormat }) {
  const cells = [];
  values.forEach((row, y) => row.forEach((v, x) => cells.push([x, y, round(v)])));
  return { type: 'heatmap', title, subtitle, data: { x: xCategories.map(String), y: yCategories.map(String), cells }, encoding: withFormats({ valueLabel, min, max }, { valueFormat }) };
}

/** Box summaries per group: [min, q1, median, q3, max]. */
export function boxSpec({ title, groups, valueLabel, subtitle, valueFormat }) {
  return {
    type: 'box',
    title,
    subtitle,
    data: { categories: groups.map((g) => String(g.name)), boxes: groups.map((g) => g.box.map((v) => round(v))), counts: groups.map((g) => g.n) },
    encoding: withFormats({ valueLabel }, { valueFormat }),
  };
}

export function tableSpec({ title, columns, rows, subtitle }) {
  return { type: 'table', title, subtitle, data: { columns, rows: rows.map((r) => r.map((v) => round(v))) } };
}

/** Coverage of combinations of characteristics (an UpSet-style bar list). */
export function patternBarsSpec({ title, patterns, subtitle }) {
  return {
    type: 'patternBars',
    title,
    subtitle,
    data: { patterns: patterns.map((p) => ({ label: p.label, items: p.items, share: round(p.share), count: p.count })) },
    encoding: { valueLabel: 'Share of participants' },
  };
}

/** 2-D layout of participants, coloured by group. Always carries the projection caveat. */
export function projectionSpec({ title, points, groupLabels, method, caveat, trust }) {
  return {
    type: 'projection',
    title,
    data: { points: points.map((p) => [round(p[0]), round(p[1]), p[2] ?? null, p[3] ?? null]), groupLabels: groupLabels || {} },
    encoding: { method, trustworthiness: round(trust) },
    caveat,
  };
}

/** Quartile box from values. */
export function boxOf(values) {
  const s = [...values].sort((a, b) => a - b);
  const q = (p) => {
    const pos = (s.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  };
  return [s[0], q(0.25), q(0.5), q(0.75), s[s.length - 1]];
}
