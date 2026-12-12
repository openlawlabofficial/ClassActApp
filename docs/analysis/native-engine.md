# Native local engine protocol

ClassAct's analytical engine runs in the browser by default. A **native local engine** — a process on the same machine, for example Python with scikit-learn, mlxtend, hdbscan, kmodes, umap-learn, pysubgroup and native DuckDB — can take over heavier work without changing Data Studio, Explore or Class Cohesion. The screens talk to `createAnalysisEngine({ backend: 'native', nativeUrl })`, which speaks this protocol; the request and result formats are the same as the worker's ([README.md](README.md#requests-and-results)).

`scripts/analysis/native-reference-server.mjs` implements the protocol around the browser executor. It defines the expected behaviour and is used by the tests to check that native results equal inline results.

## Rules

- **Loopback only.** The client refuses any URL that is not `localhost`, `127.0.0.1` or `[::1]`. A native engine must bind to loopback and must not forward case data anywhere.
- **Same contract.** Accept `apiVersion: 1` requests and return the result envelope with identical `result` shapes. Unknown kinds or parameters are `invalid_request` errors.
- **Honest provenance.** `provenance.backend` names the native engine; `provenance.algorithms` lists the algorithms used with versions, and `provenance.engine` the engine name and version. Where the native engine uses a different algorithm or library version from the browser (for example scikit-learn's HDBSCAN instead of the JavaScript one), it must say so in `algorithms` and, if results can differ, in `warnings`.
- **Reproducibility.** The same request and seed on the same data version must give the same result.
- **Budgets and completeness.** Respect `budget` and report truncation, sampling and approximation in `completeness` and `limitations` exactly as the browser engine does.

## Endpoints

All bodies are JSON. Errors return a non-2xx status with `{ "error": { "code", "message", "details"? } }`.

| Method and path | Body | Response |
| --- | --- | --- |
| `GET /v1/capabilities` | — | `{ apiVersion, engine, backend, kinds, params, budgets, algorithms, queryBackends }` |
| `PUT /v1/datasets/{id}` | dataset (`kind: "classact.dataset"`) | `{ id, version, rowCount, fields }` |
| `DELETE /v1/datasets/{id}` | — | `{ ok: true }` |
| `DELETE /v1/cache` | — | `{ ok: true }` |
| `POST /v1/jobs` | AnalysisRequest | `202 { jobId }` |
| `GET /v1/jobs/{jobId}` | — | `{ status: "running" \| "done" \| "error" \| "cancelled", progress?, result?, error? }` |
| `DELETE /v1/jobs/{jobId}` | — | `{ ok: true }` (cancels) |

`progress` is `{ fraction, stage, message, elapsedMs }`. The client polls every 250 ms. A finished job may be forgotten after its status has been read once.

## Dataset format

The dataset is the JSON column store built by `buildDataset` / `buildCaseDataset`: `{ kind, schemaVersion, id, name, version, rowCount, rowIds, fields: [...], columns: { [fieldKey]: values[] }, meta }`. Canonical values: numbers, strings, booleans, string arrays (multi-valued), epoch days for dates, `[startDay, endDay]` for date ranges, `null` for missing. A native engine must not change `version` (it identifies the data in saved analyses).

## Mapping to native libraries

| Request | Browser implementation | Native candidate |
| --- | --- | --- |
| Frequent patterns, rules | `patterns/` | mlxtend `fpgrowth`, `fpmax`, `apriori`, `association_rules` |
| Subgroups | `subgroups/search.js` | pysubgroup `BeamSearch`, `SimpleDFS`, `GpGrowth` |
| HDBSCAN, GLOSH | `clustering/hdbscan.js` | scikit-learn `HDBSCAN` / `hdbscan` |
| DBSCAN, K-Means, LOF, Isolation Forest, PCA | `clustering/`, `outliers/`, `projection/` | scikit-learn |
| K-Modes, K-Prototypes | `clustering/partitional.js` | kmodes |
| Hierarchical | `clustering/hierarchical.js` | SciPy `linkage` |
| Higher-order relationships | `cohesion/higher-order.js`, `stats/loglinear.js` | statsmodels Poisson GLM / log-linear models |
| UMAP, t-SNE | umap-js, `projection/` | umap-learn, scikit-learn `TSNE` |
| Change points, trend | `temporal/` | ruptures, pymannkendall |
| Aggregation | JS or DuckDB-Wasm | native DuckDB (same SQL from `studio/query.js`) |

The reference fixtures in `scripts/analysis/fixtures` come from these libraries, so a native engine can be checked against the same expected values the browser engine is tested with.
