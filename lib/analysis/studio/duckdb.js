/**
 * DuckDB query backend. The dataset is loaded into an in-memory DuckDB table
 * (`cases`) with typed columns; Data Studio aggregations compile to SQL
 * (studio/query.js) and run locally — in the browser through DuckDB-Wasm's
 * synchronous build inside the analysis worker, in Node through its Node
 * build, and in future through native DuckDB with the same SQL.
 *
 * DuckDB-Wasm is large (~34 MB of WebAssembly), so it is loaded only when
 * this backend is first used. The loader is injected so each environment
 * supplies its own bundle locations.
 */
import { AnalysisError } from '../core/errors.js';
import { aggregateToSql, finishAggregate, normaliseAggregate, sqlColumns, sqlLiteral, sqlType, whereSql } from './query.js';

/**
 * @typedef {object} DuckDbHandle
 * @property {(sql: string) => any} query - query returning an Arrow table (or a promise of one)
 * @property {string} version
 * @property {() => void} [close]
 */

export class DuckDbQueryBackend {
  /**
   * @param {() => Promise<DuckDbHandle>} loader
   */
  constructor(loader) {
    this.name = 'duckdb';
    this.loader = loader;
    this.handle = null;
    this.loadedVersion = null;
    this.version = null;
  }

  async connect() {
    if (!this.handle) {
      try {
        this.handle = await this.loader();
      } catch (error) {
        throw new AnalysisError('backend_unavailable', `DuckDB could not be loaded: ${error.message}`);
      }
      this.version = this.handle.version;
    }
    return this.handle;
  }

  /** Loads (or reloads) the dataset into the `cases` table. */
  async load(dataset) {
    const handle = await this.connect();
    if (this.loadedVersion === dataset.version) return;
    const columns = sqlColumns(dataset);
    const defs = [];
    for (const field of dataset.fields) {
      const col = columns.get(field.key);
      if (field.type === 'interval') defs.push(`${col.start} INTEGER`, `${col.end} INTEGER`);
      else defs.push(`${col.name} ${sqlType(field)}`);
    }
    await handle.query('DROP TABLE IF EXISTS cases');
    await handle.query(`CREATE TABLE cases (__row INTEGER, ${defs.join(', ')})`);
    const batch = 500;
    for (let start = 0; start < dataset.rowCount; start += batch) {
      const values = [];
      for (let r = start; r < Math.min(dataset.rowCount, start + batch); r += 1) {
        const cells = [String(r)];
        for (const field of dataset.fields) {
          const v = dataset.columns[field.key][r];
          if (field.type === 'interval') cells.push(v ? String(v[0]) : 'NULL', v ? String(v[1]) : 'NULL');
          else cells.push(sqlLiteral(field, v));
        }
        values.push(`(${cells.join(', ')})`);
      }
      // eslint-disable-next-line no-await-in-loop
      if (values.length) await handle.query(`INSERT INTO cases VALUES ${values.join(', ')}`);
    }
    this.loadedVersion = dataset.version;
  }

  /**
   * @param {object} dataset
   * @param {object} rawSpec - aggregate spec
   * @param {number[]} [baseRows] - restrict to these row indices
   */
  async aggregate(dataset, rawSpec, baseRows) {
    await this.load(dataset);
    const spec = normaliseAggregate(dataset, rawSpec);
    const baseFilterSql = baseRows ? (baseRows.length ? `__row IN (${baseRows.join(',')})` : 'FALSE') : 'TRUE';
    const sql = aggregateToSql(dataset, spec, { baseFilterSql });
    const table = await this.handle.query(sql);
    const rows = table.toArray().map((record) => {
      const json = record.toJSON();
      const out = [];
      spec.groupBy.forEach((g, i) => out.push(fromSql(json[`g${i}`])));
      spec.measures.forEach((m, i) => out.push(fromSql(json[`m${i}`])));
      return out;
    });
    const totalTable = await this.handle.query(`SELECT COUNT(*) AS n FROM cases WHERE ${whereSql(dataset, spec, baseFilterSql)}`);
    const total = Number(totalTable.toArray()[0].toJSON().n);
    const result = finishAggregate(spec, rows, total);
    result.sql = sql;
    return result;
  }

  close() {
    this.handle?.close?.();
    this.handle = null;
    this.loadedVersion = null;
  }
}

function fromSql(value) {
  if (typeof value === 'bigint') return Number(value);
  if (value === undefined) return null;
  return value;
}

/**
 * Loader for Node (tests and a future local service): DuckDB-Wasm's
 * synchronous Node build.
 */
export async function loadDuckDbNode() {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs');
  const dist = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs').replace(/duckdb-node-blocking\.cjs$/, '');
  const bundles = {
    mvp: { mainModule: `${dist}duckdb-mvp.wasm`, mainWorker: `${dist}duckdb-node-mvp.worker.cjs` },
    eh: { mainModule: `${dist}duckdb-eh.wasm`, mainWorker: `${dist}duckdb-node-eh.worker.cjs` },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate(() => {});
  const conn = db.connect();
  return { query: (sql) => conn.query(sql), version: db.getVersion(), close: () => conn.close() };
}
