/**
 * DuckDB-Wasm loader for the analysis worker. Uses DuckDB's synchronous
 * ("blocking") browser build, which runs directly in this worker without a
 * nested worker. Only the exception-handling build is shipped: every
 * supported browser (Chrome 95+, Firefox 100+, Safari 15.2+) supports
 * WebAssembly exceptions. The ~34 MB module is fetched on first use and
 * cached by the service worker for offline use afterwards.
 *
 * `duckdb-wasm-blocking` is a Vite alias (vite.config.js): the package does
 * not list its browser blocking build in its exports map.
 */
import * as duckdb from 'duckdb-wasm-blocking';
import ehModule from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';

export async function loadDuckDbBrowser() {
  const bundles = {
    mvp: { mainModule: ehModule, mainWorker: '' },
    eh: { mainModule: ehModule, mainWorker: '' },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.BROWSER_RUNTIME);
  await db.instantiate(() => {});
  const conn = db.connect();
  return {
    query: (sql) => conn.query(sql),
    version: db.getVersion(),
    close: () => conn.close(),
  };
}
