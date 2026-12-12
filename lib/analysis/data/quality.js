/**
 * Data quality and completeness. Missing information limits every analysis,
 * so it is measured explicitly and carried into confidence assessments.
 */

/**
 * @param {object} dataset
 * @param {object[]} fields - fields under analysis
 * @param {number[]} [rows]
 */
export function dataQuality(dataset, fields, rows) {
  const indices = rows || Array.from({ length: dataset.rowCount }, (_, i) => i);
  const n = indices.length;
  const perField = fields.map((field) => {
    const column = dataset.columns[field.key];
    let missing = 0;
    for (const i of indices) if (column[i] === null || column[i] === undefined) missing += 1;
    return {
      field: field.key,
      label: field.label,
      completeness: n ? (n - missing) / n : 0,
      missing,
      reliability: field.reliability || 'high',
    };
  });
  const rowCompleteness = new Float64Array(n);
  if (fields.length) {
    indices.forEach((row, r) => {
      let present = 0;
      for (const field of fields) {
        const value = dataset.columns[field.key][row];
        if (value !== null && value !== undefined) present += 1;
      }
      rowCompleteness[r] = present / fields.length;
    });
  }
  const overall = perField.length ? perField.reduce((sum, f) => sum + f.completeness, 0) / perField.length : 0;
  const sortedRows = Array.from(rowCompleteness).sort((a, b) => a - b);
  const lowRows = [];
  indices.forEach((row, r) => {
    if (rowCompleteness[r] < 0.5) lowRows.push({ rowId: dataset.rowIds[row], completeness: rowCompleteness[r] });
  });
  const lowReliability = fields.filter((f) => f.reliability === 'low').length;
  return {
    rowCount: n,
    fieldCount: fields.length,
    overallCompleteness: overall,
    medianRowCompleteness: sortedRows.length ? sortedRows[Math.floor(sortedRows.length / 2)] : 0,
    sparseFields: perField.filter((f) => f.completeness < 0.7).sort((a, b) => a.completeness - b.completeness),
    lowCompletenessRows: lowRows.slice(0, 200),
    lowCompletenessRowCount: lowRows.length,
    derivedShare: fields.length ? fields.filter((f) => f.source === 'derived').length / fields.length : 0,
    lowReliabilityShare: fields.length ? lowReliability / fields.length : 0,
    perField,
    rowCompleteness: Array.from(rowCompleteness),
  };
}

/** Smallest sample sizes for which a statistic is reported as more than a lead. */
export const SAMPLE_THRESHOLDS = {
  minRowsForInference: 10,
  minGroupSize: 5,
  minExpectedCell: 5,
};
