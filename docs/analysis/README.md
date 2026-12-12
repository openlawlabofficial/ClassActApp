# Analytical engine (Data Studio, Explore, Class Cohesion)

`lib/analysis/` is the analytical engine behind ClassAct's Data Analysis section. It provides the statistical, discovery, clustering, cohesion and persistence systems that the Data Studio, Explore and Class Cohesion screens share. The campaign’s Data tab opens the user workspaces in `screens/data/`. The standalone `dev/analysis-harness.html` is for engine testing.

**All computation runs on the user's device.** In the browser it runs in a dedicated Web Worker; nothing is sent to Vercel, Render or any other server. A future native engine on the same machine can take over heavier work through the same request and result formats ([native-engine.md](native-engine.md)).

## Contents

- [Architecture](#architecture)
- [Using the engine](#using-the-engine)
- [Requests and results](#requests-and-results)
- [Datasets](#datasets)
- [Explore: automatic discovery](#explore-automatic-discovery)
- [Class Cohesion](#class-cohesion)
- [Higher-order relationships (Class Cohesion)](#higher-order-relationships-class-cohesion)
- [Certification Analysis](#certification-analysis)
- [Data Studio](#data-studio)
- [Saving, reproducibility and live analyses](#saving-reproducibility-and-live-analyses)
- [Statistical safeguards](#statistical-safeguards)
- [Budgets, performance and local execution](#budgets-performance-and-local-execution)
- [Libraries and validation](#libraries-and-validation)
- [Testing](#testing)
- [Limitations](#limitations)

## Campaign Data workspace

- **Data Studio** runs typed analyses over participant filings, join form responses, or case submissions. It stores results, tags, chart selections and dashboards in the analysis database. When a campaign’s Data workspace opens or receives a data change, it refreshes live analyses whose data versions differ. Frozen analyses retain their saved result and expose separate recalculation snapshots.
- **Explore** is mostly simple statistics about one characteristic at a time (“44% of participants are located in Phoenix”, participants by city as a pie chart, the median claim), with a minority of connections, groupings and trends. It keeps discovery history for each case dataset. Refresh advances the engine’s discovery round, which draws a new feed with the same mix of key figures, breakdowns, timelines and connections; simple statistics come back after a round or two, and dismissed findings never do. Representation changes leave the finding and its query intact. A saved finding retains the history and generator selection from the original run.
- **Class Cohesion** starts with the whole class and standard model. Class definitions hold population criteria and selected participant IDs. Alternative models hold factor and clustering settings. Scenario snapshots preserve both, along with inclusion and exclusion reasons at calculation time. **Certification Analysis** estimates, for each Rule 23 requirement, how far the records of the applied definition support it, lists the statistics behind the estimate and the participants who may weaken it, and recalculates as participants are pruned ([below](#certification-analysis)). The engine does not estimate legal outcomes, review the contents of linked evidence, or assess elements that the case records cannot establish.

Use `npm run test:data-workspace` to verify the application flows in Chromium. This test uses the existing synthetic case and parity fixtures as inputs to the production analytical engine.

## Architecture

```
 screens (Data Studio · Explore · Class Cohesion)
        │  createAnalysisEngine()  createAnalysisStore()  toEChartsOption()
        ▼
 runtime/client.js ──── worker backend ──► runtime/worker.js ─┐
        │          ├─── inline backend ───────────────────────┤──► runtime/executor.js
        │          └─── native backend ──► localhost service ─┘     (same executor or a
        │                                   (native-engine.md)       conforming native engine)
        ▼
 persistence/store.js (IndexedDB "classact-analysis")
```

The executor dispatches each request to the shared analytical modules and keeps loaded datasets and reusable intermediate results (itemisations, analysis variables, Gower features, distance matrices, frequent itemsets, cohesion state) in an LRU cache keyed by data version and parameters, so the three environments reuse each other's work.

| Path | Contents |
| --- | --- |
| `index.js` | Public interface (everything the frontend needs). |
| `version.js` | Engine, protocol and per-algorithm versions recorded in every result. |
| `core/` | Seeded RNG (`random.js`), canonical hashing (`hash.js`), execution context with progress, cancellation and budgets (`context.js`, `budget.js`), bit sets, errors. |
| `data/` | Value parsing (`values.js`), type inference (`infer.js`), the dataset model and derived characteristics (`dataset.js`), ClassAct adapter (`case-dataset.js`), population filters (`filter.js`), user directives (`directives.js`), itemisation (`itemize.js`), data quality (`quality.js`), narrative keywords (`text.js`). |
| `stats/` | Descriptive statistics (simple-statistics), distributions (jStat), hypothesis tests and effect sizes, mutual and interaction information, log-linear models fitted by iterative proportional fitting (`loglinear.js`), FDR control, bootstrap and permutation tools. |
| `patterns/` | FP-Growth, FP-Max, closed itemsets, Apriori, association rules. |
| `subgroups/` | Subgroup discovery (beam and exhaustive search, WRAcc and mean-shift qualities). |
| `interactions/` | Analysis variables, pairwise association screening, interaction screening, interaction-path decision trees. |
| `temporal/` | Time series, Mann–Kendall trend, change points, unusual periods, event windows, harm-period overlap. |
| `distance/` | Gower mixed-type distance with explanations; condensed distance matrices. |
| `clustering/` | HDBSCAN, DBSCAN, K-Means, K-Modes/K-Prototypes, hierarchical (NN-chain), validation (silhouette, ARI, cluster Jaccard), cluster profiling. |
| `outliers/` | Isolation Forest, Local Outlier Factor, frequent-pattern outlier factor. |
| `projection/` | PCA, PCoA, UMAP (umap-js), t-SNE, trustworthiness. |
| `cohesion/` | Cohesion profile (`cohesion.js`), higher-order relationships (`higher-order.js`), bridging analysis (`bridging.js`), recorded case evidence (`case-evidence.js`) and Rule 23 certification indicators (`certification.js`). |
| `discovery/` | Finding model and evidence tiers (`finding.js`), simple one-characteristic summaries (`summaries.js`), the other candidate generators (`generators.js`), the discovery pipeline with ranking, novelty and the simple/connection balance (`discover.js`), shared plain-language phrasing (`language.js`). |
| `studio/` | Data Studio runner (`run.js`), aggregation semantics with JS and SQL backends (`query.js`), DuckDB backend (`duckdb.js`). |
| `viz/` | Renderer-neutral visualisation specs and the ECharts adapter. |
| `operations/prepare.js` | Shared preparation and the intermediate-result cache. |
| `runtime/` | Protocol, executor, worker entry, client and backends, DuckDB-Wasm browser loader. |
| `persistence/store.js` | Saved analyses, snapshots, collections/dashboards, discovery history. |

## Using the engine

```js
import {
  buildCaseDataset, createAnalysisEngine, createAnalysisStore, toEChartsOption,
} from './lib/analysis/index.js';

const engine = createAnalysisEngine();          // Web Worker in browsers, inline elsewhere
const store = createAnalysisStore();            // IndexedDB "classact-analysis"

// 1. Build and load the campaign's dataset (from app state).
const dataset = buildCaseDataset({
  campaign, participantFilings, joinFormResponses, assets, deadlines, submissions,
});
await engine.loadDataset(dataset);

// 2. Explore: a feed of findings; pass history so refreshes vary what is shown.
const history = await store.historyForRequest(dataset.id);
const feed = await engine.discover(
  { dataset: dataset.id, params: { history }, budget: 'quick' },
  { onProgress: ({ fraction, message }) => {}, signal: abortController.signal },
);
await store.recordDiscovery(dataset.id, feed);
chart.setOption(toEChartsOption(feed.result.findings[0].visualization));

// 3. Class Cohesion and bridging for one participant.
const cohesion = await engine.cohesion({ dataset: dataset.id, directives: { require: ['selected_policies_or_practices'] } });
const bridge = await engine.bridge({ dataset: dataset.id, params: { rowId: cohesion.result.outliers[0].rowId } });

// 4. Data Studio.
const request = {
  kind: 'studio.run',
  dataset: dataset.id,
  population: { filter: { field: 'protected_classes', op: 'contains', value: 'age' } },
  params: { analysis: { type: 'aggregate', groupBy: ['occupation'], measures: [{ agg: 'count' }, { agg: 'median', field: 'claimed_damages' }] } },
};
const table = await engine.run(request);

// 5. Save (live or frozen), then recalculate when the case data changes.
const saved = await store.saveAnalysis({ title: 'Damages by occupation', request, result: table, origin: 'studio' });
await store.markStale(dataset.id, newDataset.version);
await store.recalculate(saved.id, engine);
```

Engine methods: `capabilities()`, `loadDataset(dataset)`, `unloadDataset(id)`, `clearCache()`, `run(request, options)`, and the shortcuts `profile`, `discover`, `recomputeFinding`, `cohesion`, `bridge`, `studio`. Every method returns a promise of a result envelope. `options` takes `onProgress` (called with `{ fraction, stage, message, elapsedMs }`) and an `AbortSignal`.

Backends: `createAnalysisEngine({ backend: 'auto' | 'worker' | 'inline' | 'native', nativeUrl })`. `auto` uses the worker when `Worker` exists. Cancellation is cooperative (checked inside loops and between stages); if the worker has not stopped within 400 ms it is terminated and restarted, and datasets are re-sent automatically on the next request. When the page is cross-origin isolated a `SharedArrayBuffer` flag makes cancellation immediate.

## Requests and results

Requests and results are plain JSON (`runtime/protocol.js`) and identical across backends.

```js
{
  apiVersion: 1,
  kind: 'dataset.profile' | 'explore.discover' | 'explore.recompute'
      | 'cohesion.analyze' | 'cohesion.bridge' | 'studio.run',
  dataset: 'campaign:<id>:participants',
  population: { filter, rowIds, excludeRowIds },          // optional
  directives: { include, exclude, require, prioritise, targets, roles },
  params: { ... },                                        // per kind, below
  budget: 'quick' | 'deep' | { mode, timeLimitMs, ... },
  seed: 'any string or number',
}
```

| Kind | `params` |
| --- | --- |
| `dataset.profile` | — |
| `explore.discover` | `history` `{ round, seen, saved, dismissed }`, `maxFindings`, `generators`, `includeSeen`, `simpleShare` (share of the feed for simple findings, default 0.6) |
| `explore.recompute` | `findingId`, `generator` or `generators`, `history` — re-evaluates one saved finding on the current data |
| `cohesion.analyze` | `options`: `minSupport`, `maxPatterns`, `minClusterSize`, `minClusterShare`, `clusterSelectionMethod`, `linkage`, `compositeWeights`, `sharedThreshold`, `maxOutliers`, `targets`, `higherOrder` (`false` to skip), `higherOrderMaxOrder`, `higherOrderTargetOrder`, `higherOrderMaxTests`, `higherOrderMaxLevels`, `maxHigherOrderRelationships` |
| `cohesion.bridge` | `rowId`, `options` (as above; reuses the matching cohesion run) |
| `studio.run` | `analysis` (see [Data Studio](#data-studio)), `visualization`, `queryBackend: 'js' \| 'duckdb' \| 'auto'` |

Result envelope:

```js
{
  apiVersion, kind, requestId, fingerprint,
  status: 'complete' | 'partial',      // partial: budget-truncated or approximate
  result: { ... },
  provenance: {
    engine: { name, version }, backend, algorithms: { 'clustering.hdbscan': '1.0.0', ... },
    seed, budget, parameters, directives, population,
    dataset: { id, version, rowCount, name, campaignId }, computedAt, durationMs,
  },
  completeness: { complete, approximate, sampled, truncated: [...], notes: [...] },
  warnings: [...],
  limitations: [...],                  // methodological limitations in plain language
}
```

Errors carry a stable `code`: `invalid_request`, `cancelled`, `dataset_not_loaded`, `backend_unavailable`, `worker_restarted`, `worker_failed`.

**Reproducibility.** The same request (including `seed`) on the same data version gives the same result: every random step draws from a seeded stream (`core/random.js`, with independent forks per consumer), ties are broken deterministically, and caching does not change results (only speed). The exception is a run cut short by `timeLimitMs`, which is reported in `completeness.truncated`.

## Datasets

`buildCaseDataset()` turns a campaign's records into the analytical dataset; `buildDataset(records, options)` does the same for any records. The dataset is a JSON column store with a schema; its `version` is a content hash that changes whenever any value changes.

Every field is examined and given a **type** — numeric, categorical, ordinal, binary, multi (lists such as protected classes), temporal, interval (date ranges such as “March 2023 – Present”), text, identifier — and a **role**: attribute (a participant characteristic), process (how the record was collected, e.g. intake date), identifier or PII. Join-form responses are flattened (`response.<key>`) and attached to participants; evidence files contribute `evidence_count` and `evidence_types`; deadlines and submissions become dated events.

Participant columns beyond the core intake fields are read with the campaign's stored field definitions ([participant fields](../participant-fields.md)), so a custom field has the same type in Data as in participant records; such fields carry `origin: 'custom'`, `valueType` and display metadata (`unit`, `format`: currency, percent, duration or datetime, `currency`, `symbol`). Core fields keep the inference described here.

Temporal and interval fields carry `datePrecision` (`day`, `month` or `year`), the coarsest precision of their values: a value recorded as “2024-02” is stored as the start of February but is never grouped, filtered or shown as a particular day. Grouping intervals finer than the precision are coarsened (`clampInterval`), filters compare at the precision (both backends), itemisation uses years for year-precision dates, and `formatValue` shows “15 Feb 2024”, “Feb 2024” or “2024”.

Derived characteristics, with lineage (`derivedFrom`, `derivation`) and reliability:

- Addresses → state, city and 3-digit postal area. The full address, names and emails are never analysed. Location fields from one address are a *family* and never combine in one pattern.
- Date ranges → start, end, duration, ongoing (for open-ended ranges).
- Free-text narratives → “mentions *term*” indicators for terms recurring across 5–70% of participants (marked low reliability; near-duplicate terms collapsed).

Eligibility is automatic (identifiers, PII, raw text and almost-empty fields are excluded with a reason) and can be overridden with `fieldOverrides` or **directives**:

| Directive | Effect |
| --- | --- |
| `include: [field]` | Only these fields take part (plus required ones). |
| `exclude: [field]` | Never used. |
| `require: [field \| {field, value}]` | Patterns, rules and cohesion patterns must involve these; Explore ranks other findings down. |
| `prioritise: {field: weight}` | Boosts ranking and the field's weight in distances. |
| `targets: [field]` | Outcomes for subgroup discovery and rule consequents (otherwise chosen automatically). |
| `roles` | Which roles take part (Explore: attribute + process; Cohesion: attribute). |

Population filters (`data/filter.js`) use `{ all: [...] }`, `{ any: [...] }`, `{ not: ... }` and `{ field, op, value }` with `eq neq in nin gt gte lt lte between contains missing present overlaps`; dates are ISO strings.

## Explore: automatic discovery

Explore is the fast, broad survey: simple statistics first, then correlations, trends, patterns and pairwise interactions, refreshed on demand. The deepest multifactorial analysis — higher-order relationships, subgroup structure and outlier bridging — belongs to [Class Cohesion](#class-cohesion); Explore does not run it, so its cost is unaffected.

`explore.discover` runs every generator over all eligible characteristics within the budget:

| Generator | Finds |
| --- | --- |
| summaries | one characteristic at a time: the share holding its most common value (“44% of participants are located in Phoenix”), how participants divide across its values (“Participants by city”, a pie chart when the values are disjoint and few, with “Other” and “Not recorded” slices), the median of a numeric value and the total of a claim amount, counts by month or year for dates, and the same counts split by a characteristic with a few values (one line per value, “Participants by intake date (month), split by shift”) |
| distributions | dominant values (held by 70% or more: “100% of participants seek “Back pay””), skewed or extreme numeric values, heavy missingness |
| associations | Spearman correlations, χ²/Fisher associations with Cramér's V, Mann–Whitney/Kruskal–Wallis group differences |
| patterns | maximal frequent combinations (FP-Growth + FP-Max), tested against independence (Class Cohesion additionally tests whether a combination exceeds its lower-order relationships) |
| rules | association rules with support, confidence, lift, leverage, conviction, Zhang's metric; redundant rules pruned |
| subgroups | beam-search subgroups that are distinctive on automatically chosen or user targets (binary: WRAcc; numeric: mean shift) |
| interactions | factor pairs that inform an outcome only jointly (interaction information) |
| temporal | trends, change points, unusual periods, before/after event windows (rate and composition), shared harm periods |
| clusters | HDBSCAN groups with their distinguishing characteristics and stability |
| similarity | close participants in otherwise different groups, and what they share |
| anomalies | participants unusual on two independent measures (LOF and pattern coverage) |

Each finding has a `title`, plain-language `summary`, `fields`, `coverage`, `measures`, `test` (p, effect, effect kind), `evidence` (tier and reasons), `scores`, `visualization` (spec), `spec` (to open it in Data Studio), `population` filter or `rowIds` (links to participants), `caveats` and `method`.

**Whole population.** Summaries are computed over every participant in scope (`g.scopeRows`), even when the relationship search uses an exploration sample, so counts, breakdowns and claim totals describe the population rather than the sample.

**Simple findings first.** Findings about one characteristic (`share`, `breakdown`, `average` and `distribution` kinds) are plain descriptions without a test, so they would rank below tested relationships. `selectFeed` therefore reserves `simpleShare` (60%) of the feed for them and the rest for connections and groupings, divides each part among display groups (`FEED_MIX`: key figures 40%, breakdowns 30%, timelines 20% and distributions 10% of the simple part; connections 70%, trends 15% and groups 15% of the rest), fills a short group or part from the others, and interleaves them so the feed opens with simple statistics (simple, simple, connection, …) and never shows two cards of one display group in a row while others remain. Characteristics derived from one address are summarised once when they divide participants identically (city is preferred), and statements use the same phrasing as Certification Analysis (`factPhrase` in `language.js`). Simple findings show the tag “Descriptive” instead of an evidence tier.

**Ranking** uses several independent dimensions — coverage, distinctiveness (−log₁₀ q), effect size, stability (replication), complexity (number of factors), usefulness by kind, data quality and reliability, novelty against history, relevance to directives — combined transparently in `discover.js` into `scores.total`. Each display group is then filled by seeded weighted draws (`drawFindings`): first a kind, weighted by its strongest finding, so a kind with hundreds of candidates (pairwise associations) is not drawn more often for that alone, and every kind is drawn once before any is drawn twice; then a finding of that kind in proportion to `scores.total³`, lowered for findings like those already chosen (except in the characteristics a directive prioritises). A very common pattern can rank highly for coverage; a rare subgroup for distinctiveness and effect.

**Refresh** is seeded: `params.history.round` selects a parameter variant (support thresholds, numeric binning, outcome targets, clustering settings, time intervals), interaction screening advances through factor pairs block by block, less-explored fields are preferred as targets, and the feed is drawn from the round’s own random stream, `<seed>/feed/<round>` (reported as `feed.seed`), so the same seed, round and history always give the same feed and each refresh gives a different one. Findings are not excluded for having been shown: the store records the round each was shown in, and a finding shown `age` rounds ago counts 0.6^(age−1) against itself (and, by its squared similarity, against findings like it) for six rounds, holding simple statistics back less than connections. Only dismissed findings are excluded by id, and findings like a dismissed one are penalised. `feed.repeated` counts findings shown in recent rounds, and `feed.exhausted` signals when few findings not shown in recent rounds remain. The store keeps this history (`recordDiscovery`, `markFinding`).

## Class Cohesion

`cohesion.analyze` discovers what unites and divides participants from all eligible characteristics (participant attributes only), without predefined cohesion factors:

- **Shared characteristics** (held by ≥ 50%) and **common combinations** (maximal frequent patterns, de-duplicated, with lift over independence, information content, Wilson intervals and split-half robustness). Each pattern also carries `lowerOrder`: whether it occurs more often than the lower-order relationships among its characteristics predict (`explainedByLowerOrder` is `true` when it merely restates pairwise structure). With `require`, patterns are mined around the required characteristics.
- **Higher-order relationships** among three or more characteristics, including relationships with no individual or pairwise signal, and outcome-linked combinations — see [below](#higher-order-relationships-class-cohesion).
- **Groups**: HDBSCAN on Gower distances (priority weights applied), profiled by their shared and distinguishing characteristics (Fisher tests with FDR); nested levels from average-linkage hierarchical clustering; K-Prototypes agreement as an algorithmic cross-check.
- **Overlapping groups** defined by different patterns, **small cohesive subgroups**, **characteristics shared across groups**, and the **factors driving fragmentation** (normalised mutual information with group membership).
- **Outliers** by consensus of GLOSH, LOF, Isolation Forest and pattern coverage (at least two methods).
- **Stability**: re-clustering on 80% subsamples, smaller and larger minimum group sizes, and without text-derived characteristics; cluster-wise Jaccard and pattern robustness.

Metrics (`result.metrics`, each with a plain-language description): pattern coverage, pattern strength, cluster structure (silhouette), fragmentation (modularity of the groups on the nearest-neighbour graph), cross-group commonality, outlier prevalence, stability, data completeness, and higher-order structure (share of participants holding an over-represented combination of a supported or robust higher-order relationship; descriptive, not part of the composite). The **composite** indicator is a disclosed weighted sum (`result.composite.parts`, `formula`, adjustable with `options.compositeWeights`) and is labelled as a navigational summary, not a legally validated measure.

`cohesion.bridge` explains one participant: rare characteristics, common characteristics they lack (and whether because of missing data), extreme values, patterns they hold and narrowly miss, the five most similar participants with what they share and where they differ, a possible small subgroup, the combinations that connect them to the wider class, higher-order combinations they share with others beyond what lower-order relationships predict (`higherOrder.connections`) and combinations they hold that are rarer than expected (`higherOrder.differences`), how missing information affects the comparison, and their classification under each alternative setting. Differences are always reported alongside connections.

## Higher-order relationships (Class Cohesion)

A *higher-order relationship* is a combination of three or more characteristics whose joint distribution cannot be explained by any of their lower-order relationships. The extreme case has no individual or pairwise signal at all: for example, shift, contract type and site are each balanced and pairwise unrelated, yet 90% of participants hold one of four specific combinations — or an injury is reported almost only by participants with particular combinations of three factors, none of which predicts injury alone. Pairwise screening, beam search and frequent-pattern lift cannot find or characterise such structure, and frequent-pattern lift also over-states combinations that merely restate one correlated pair.

**Test.** For a set of k characteristics, `stats/loglinear.js` fits the hierarchical log-linear model containing every (k−1)-way margin by iterative proportional fitting and tests the k-way term with the likelihood-ratio statistic G² (χ², Π(levels − 1) degrees of freedom). A significant result cannot be produced by any combination of lower-order structure; a set that only contains a correlated pair is not significant. Validated against statsmodels (Poisson GLM deviance of the model without the k-way term).

**Search** (`cohesion/higher-order.js`), two complementary routes:

| Route | Covers | Cost control |
| --- | --- | --- |
| Field level | every set of 3 characteristics (4 in deep mode) with ≤ 4 levels (5 deep), numeric ones in tertiles, on their full contingency table — independent of support thresholds | `higherOrderMaxTests` (15,000 quick, 80,000 deep); sets with fewer than 5 participants per cell skipped as untestable; tests on up to `higherOrderRows` participants (4,000 quick, 20,000 deep) |
| Value level | every frequent combination of 3+ values from the cohesion FP-Growth run (up to `maxPatternLength`: 4 quick, 6 deep), tested on its 2^k presence table built from the itemset supports by inclusion–exclusion — no extra pass over the data | the FP-Growth budget |
| Outcome-linked | with `directives.targets` (or `options.targets`): every set of the outcome plus 2–3 characteristics | `higherOrderTargetOrder` |

**Safeguards.**
- One p-value per set of characteristics (tests of one set through several value combinations are combined conservatively), then Benjamini–Hochberg across sets, so false-discovery control applies to the relationships reported.
- Fields restating one another (city, state and postal area of one address; start, end and duration of one period) never form a set together, and relationships describing the same participants through different fields are merged (`alsoExpressedAs`).
- Each reported relationship is re-tested in both halves of a random split (`replication`); when many expected counts are small, a Monte-Carlo check (999 tables simulated from the fitted lower-order model) must confirm it, otherwise it is only a lead.
- **Emergent** (`emergent: true`) means no lower-order relationship among the members is significant (Holm-adjusted across those tests, listed in `lowerOrder.tests`).

**Each relationship reports** its order, kind (`co-occurrence` or `outcome-linked`), test statistics (G², df, p, q, Cohen's w, the excess share of participants the lower-order model misplaces), the over- and under-represented combinations with observed and expected counts, the participants holding over-represented combinations (`members.rowIds`), outcome rates by combination for outcome-linked relationships, whether distance-based clustering already captures those participants (`clusterAlignment.crossCutting`), evidence tier with reasons, a plain-language summary and a visualisation of observed ÷ expected.

**Verification** (`scripts/analysis/higher-order.test.mjs`, scenarios in `scripts/analysis/fixtures/higher-order-case.mjs`): pure three-way and four-way parity structures, a three-way structure over three-level fields below the pattern support threshold, and an outcome depending on a three-way combination are each found — as emergent, robust relationships of the right order with the right members — while a pairwise-only control and an independent control produce none. Across 15 independent seeds per scenario every planted relationship was found and robust each time; the G² test is calibrated under independence (5.4% of tests below 0.05, 0.09% below 0.001). False-discovery control means that, as for any FDR procedure, about one in twenty *supported* relationships may be coincidental; *robust* and *emergent* ones are listed first.

## Certification Analysis

`cohesion/certification.js` (`certificationIndicators(dataset, rows, { route, representatives, outliers })`) computes the indicators directly from the dataset for any set of rows. It is pure and fast (about 20 ms for 360 participants, all criteria), so the Certification Analysis screen runs it on the page for the applied definition and again whenever a participant is ticked for pruning. It uses eligible, reliably recorded participant attributes (not process fields or text-derived terms) and assigns each a theme — conduct, harm, relief, time, location, people or records — from its name and derivation (`fieldTheme` in `language.js`). Missing values never count against a participant; shares are of participants with a recorded value, with the number not recorded shown.

| Criterion | Estimate | Supporting statistics |
| --- | --- | --- |
| Numerosity, 23(a)(1) | participants in the definition (strong ≥ 40, moderate ≥ 21) | states and cities represented, records with linked files |
| Commonality, 23(a)(2) | average share of the class’s *common facts* each participant holds; a common fact is a value held by at least half (one per characteristic family; for an address, the city if common, then the state) | each common fact (“92% of participants are located in Reno”), the reported conduct first; a note when the conduct divides the class |
| Typicality, 23(a)(3) | average share of the *typical claim* each participant’s claim matches: the most common conduct, harm and relief, and numeric harm between half and double the median | each element of the typical claim, the share holding the most common claim profile exactly, and the match for each proposed representative |
| Adequacy, 23(a)(4) | share of participants with no potential conflict: different relief from the most common, a different relationship to the harm, or a claim amount more than three interquartile ranges outside the quartiles | relief and relationship shares, extreme claim amounts, the mix of monetary and non-monetary relief, the representative’s alignment |
| Predominance, 23(b)(3) | average over issues (liability, injury, timing, damages) of the share with the common answer | each issue, the number of distinct issue combinations, divisions |
| Superiority, 23(b)(3) | average of the measurable factors: (C) share in the most common state, (D) completeness of conduct, harm and relief | (A) median and 90th-percentile claim, (B) not recorded, (C), (D) |
| 23(b)(2) | share reporting the common conduct; share seeking injunctive, declaratory or other non-monetary relief | conduct, equitable remedies, money-only share |
| 23(b)(1) | (A) share reporting the common conduct and seeking non-monetary relief, among participants with both recorded — not measured unless both conduct and relief characteristics are recorded; (B) not measured | total claimed amount for comparison with available funds |

Strength labels use fixed thresholds (75% strong, 50% moderate) and are not calibrated against court decisions.

**Outliers.** A participant fails a criterion when they hold less than half of its elements (any element, for adequacy and (b)(1)(A)). A failure is a *serious outlier* when at least one differing value is rare: held by fewer than 10% of participants, or a number more than three interquartile ranges outside the quartiles. Each criterion also reports what its estimate could be without its serious outliers (recalculated on the remaining participants), and numerosity reports the count without every serious outlier on the page. Whether a participant belongs in the class is a judgement for counsel, so removing outliers is presented as a possibility, not as a stronger claim. Failures that only reflect a larger alternative group (such as a second policy reported by 40%) are listed separately, as they may indicate a division of the class: a characteristic whose values split the class into groups of at least 15% is reported with a suggestion to consider subclasses under Rule 23(c)(5).

**Pruning.** Ticking a participant (or “Prune all serious outliers”) recalculates every criterion without them and shows the change against the unpruned estimate and statistics. Pruning changes neither the campaign nor the applied definition; “Exclude pruned records from the class definition” stages them as temporary exclusions in Class Definition, to be applied there.

## Data Studio

`studio.run` executes `params.analysis`:

| `type` | Parameters |
| --- | --- |
| `summary` | `fields` |
| `distribution` | `field`, `bins`, `share` |
| `aggregate` | `groupBy: [field \| {field, interval, binWidth}]`, `measures: [{agg, field, as}]` (`count share distinct sum mean median min max`), `filter`, `sort`, `limit`, `includeMissing` |
| `crosstab` | `rows`, `columns`, `normalize: none \| row \| column \| all` (χ² or Fisher test) |
| `correlation` | `fields`, `method: spearman \| pearson` (q-values across pairs) |
| `compare` | `field`, `groupBy` (Mann–Whitney/Kruskal–Wallis or χ²) |
| `timeseries` | `dateField`, `interval`, `measure`, `groupBy`, `cumulative` (counts), `changePoints`, `penalty`, `events` |
| `scatter` | `x`, `y`, `colorBy` (regression, Spearman, Pearson) |
| `patterns` | `algorithm: fpgrowth \| fpmax \| apriori \| closed`, `minSupport`, `maxLength`, `minLength`, `rules`, `minConfidence`, `minLift` |
| `subgroups` | `target: {field, value}`, `strategy: beam \| exhaustive`, `depth`, `beamWidth`, `direction`, `minCount` |
| `interactions` | `target`, `factors` |
| `clusters` | `algorithm: hdbscan \| dbscan \| hierarchical \| kmeans \| kmodes \| kprototypes`, `params` |
| `outliers` | `methods: lof, isolationForest, glosh, patterns` |
| `projection` | `method: pcoa \| pca \| umap \| tsne`, `colorBy: field \| 'clusters'` |
| `cohesion` | as `cohesion.analyze` |

Every result includes a `visualization` spec (`viz/spec.js`: bar, stackedBar, histogram, line, scatter, heatmap, box, table, patternBars, projection). `toEChartsOption(spec)` converts it to an Apache ECharts option; another renderer can be added without touching the engine.

Specs record how numeric values read (`encoding.xFormat`, `yFormat`, `valueFormat`, `edgeFormat`; `viz/format.js`): `{ kind: 'date', precision }`, `{ kind: 'currency', currency, symbol }`, `{ kind: 'percent' }` or `{ kind: 'number', unit }`. Dates on a scatter plot become a UTC time axis with calendar ticks; elsewhere axis labels, tooltips and table cells are formatted, so epoch days never appear. Scatter plots accept date fields, `min`/`max`/`median` accept date fields (earliest, latest and middle dates), and group comparisons by a date run in calendar order.

**Query backends.** Aggregation semantics are defined once (`studio/query.js`) with two backends: pure JavaScript (default, always available) and DuckDB-Wasm (`queryBackend: 'duckdb'`, or `'auto'` above 20,000 rows). DuckDB's synchronous browser build runs inside the analysis worker and is fetched only on first use (~34 MB, cached by the service worker for offline use). Multi-valued groupings count a participant once per value; temporal groupings bucket by day, ISO week, month, quarter or year. Tests check the two backends give identical results.

## Saving, reproducibility and live analyses

`createAnalysisStore()` keeps, per saved analysis: the complete request (dataset id and population, characteristics and directives, filters, methods and parameters, budget, seed), visualisation settings, the finding it came from, the latest result with provenance (data version, engine and algorithm versions, calculation date, backend), limitations, and links to the campaign.

- **Live** analyses are recalculated when the data changes: `markStale(datasetId, version)` flags them, `recalculate(id, engine)` re-runs the saved request and returns a comparison with the previous result.
- **Frozen** analyses keep their result; each recalculation adds an immutable **snapshot**, so earlier results are never overwritten.
- `updateAnalysis(id, { request })` changes assumptions (marking the analysis stale) so alternatives can be compared; `compareResults(a, b)` reports what moved.
- **Collections and dashboards** (`saveCollection`) are ordered references to saved analyses with layout hints.
- Findings saved from Explore are re-evaluated with `explore.recompute`, which reports when a finding no longer holds on the current data.
- A finding saved from Explore keeps the ids of the participant filings it was about (`finding.linkedRowIds`), resolved from the finding's rows or population within the explored records when it is saved. Data Studio lists them under **Linked participant filings**: each filing's link to Search, the participant's saved name beside it, and the finding's fields. While the saved result matches the current records the list is resolved afresh; otherwise the filings kept at saving are shown, marked *as saved*. Everywhere in Data that links a participant filing (Explore's Investigate, Class Cohesion's members, outliers and comparisons, Certification Analysis), the participant's saved name is shown beside the link (`recordLink`, `recordList` and `linkedRecordsTable` in `screens/data/components.js`).
- Deleting a campaign in ClassAct also deletes its saved analyses, snapshots and discovery history.

Data stays in this browser's IndexedDB (`classact-analysis`), separate from the case database. Results reference participants by record id only.

## Statistical safeguards

- **Multiple comparisons.** Explore applies Benjamini–Hochberg FDR control across every hypothesis tested in the run, including pairs screened but not shown. Class Cohesion's higher-order search controls FDR across every set of characteristics tested. Data Studio reports q-values across the pairs or subgroups it shows.
- **Evidence tiers.** *Limited* (fewer than 10 participants, a group under 5, or more than half the involved values missing), *lead* (not significant after correction, or descriptive only), *supported* (q < 0.05 with a non-negligible effect), *robust* (supported and significant in the same direction in both halves of a random split — or, for sampled exploration, in the held-out participants). Each tier carries its reasons.
- **Uncertainty.** Wilson intervals for shares, Fisher-z intervals for correlations, bootstrap and permutation tools, split-half pattern robustness, cluster stability under resampling and alternative settings.
- **Data quality** lowers confidence and ranking: field completeness, low-reliability (text-derived) characteristics, and missing values skipped (never counted as differences) in distances, with a pessimistic bound shown in bridging.
- **No causal language.** Findings carry causation caveats; cohesion results state that statistical similarity is distinct from the legal requirements of class certification, and that legally significant common questions may exist among statistically different participants (and vice versa).
- **Projections** (PCA, PCoA, UMAP, t-SNE) report trustworthiness and a caveat that 2-D layouts distort distances; they never decide that a group exists.

## Budgets, performance and local execution

Budgets bound the depth and cost of searches — minimum support, maximum pattern length and itemset count, beam width and depth, pair tests, stability runs, rows used for pairwise methods, and a time limit — without restricting which kinds of characteristics take part. Presets: `quick` (default, 8 s) and `deep` (60 s); any field can be overridden. Anything cut short or sampled is reported in `completeness` and `limitations`, and the envelope status becomes `partial`.

O(n²) methods (distances, clustering, LOF, projections) use a seeded sample above `maxPairwiseRows` (1,500 quick, 4,000 deep). Exploration above `explorationSampleRows` runs on a sample and validates findings on the remaining participants.

Measured inline on synthetic cases with 32 analysable characteristics (quick budget, one CPU core): 1,000 participants — discovery ≈ 3 s, cohesion ≈ 2.5 s (of which higher-order screening ≈ 0.4 s, 13,000 tests); 5,000 — ≈ 7.5 s and ≈ 4 s; 20,000 — ≈ 8 s (time-limited) and ≈ 4.5 s (higher-order ≈ 0.6 s). In deep mode every three- and four-way set is screened (≈ 55,000 tests, 3.5–5.5 s). Aggregation queries take milliseconds. In the browser the work runs in the worker; the browser check measures the page's main thread staying responsive (worst stall about 50 ms).

## Libraries and validation

| Need | Library | Notes |
| --- | --- | --- |
| Descriptive statistics, regression | simple-statistics 8.0.0 | |
| Distribution functions | jStat 1.9.6 | χ², t, F, normal, gamma |
| Matrix decompositions (PCA) | ml-matrix 6.15.1 | |
| UMAP | umap-js 1.4.0 | seeded, precomputed neighbours |
| SQL analytics | @duckdb/duckdb-wasm 1.32.0 | lazy, optional |
| Charts | Apache ECharts 6.1.0 | via `toEChartsOption` |

No maintained browser implementations exist for FP-Growth/FP-Max, subgroup discovery, HDBSCAN with GLOSH, K-Modes/K-Prototypes, Gower distance or interaction information, and the scikit-learn family is Python-only, so these are implemented in `lib/analysis` and **validated against the reference Python libraries** named in the specification. `scripts/analysis/reference/make_fixtures.py` runs SciPy, scikit-learn, mlxtend, pysubgroup, kmodes, ruptures, pymannkendall and statsmodels on fixed-seed inputs and writes `scripts/analysis/fixtures/reference-*.json`; the JavaScript tests compare against them:

- exact agreement: Pearson/Spearman, Mann–Whitney, Kruskal–Wallis, Welch t, ANOVA, χ², Fisher exact, BH q-values, distribution tails; FP-Growth, FP-Max, Apriori and every association-rule metric; exhaustive subgroup discovery (WRAcc and numeric quality); change points; Mann–Kendall and Sen's slope; HDBSCAN labels and probabilities (sklearn's pipeline with stable tie order — the public estimator differs only for points whose MST edges tie with a split); DBSCAN; LOF; K-Means from a fixed start; all five SciPy linkages; silhouette; ARI; PCA; log-linear highest-order tests (G², df, p and fitted tables against statsmodels).
- statistical agreement: Isolation Forest scores (rank correlation with scikit-learn), K-Modes/K-Prototypes recovery, UMAP/t-SNE/PCoA neighbourhood preservation.

Perspective was evaluated and not added: its pivoting overlaps the aggregation backend and ECharts, and it adds a large WebAssembly runtime. Network visualisation libraries are not required.

## Testing

| Command | Covers |
| --- | --- |
| `npm run test:analysis` | All engine tests (Node; part of `npm test`), including DuckDB-Wasm parity (also for month-precision date filters) and the planted higher-order scenarios. |
| `npm run test:fields` | Custom participant fields in datasets, date precision in grouping, filters and ordering, and formatted chart axes, tooltips and tables. |
| `npm run test:analysis-browser` | Real Chromium against the Vite dev server: worker backend, progress, cancellation and recovery, IndexedDB persistence, DuckDB-Wasm, ECharts rendering, main-thread responsiveness. |
| `npm run test:analysis-build` | The same against a production build (worker bundling, DuckDB asset emission). |
| `npm run fixtures:analysis` | Regenerates the reference fixtures (needs Python with the packages listed in the script). |
| `npm run analysis:native-reference` | Starts the reference native engine on `127.0.0.1:8765`. |

Set `CHROMIUM_PATH` for the browser checks when Playwright's own browser does not match the installed Playwright version (in the cloud sandbox: `/opt/pw-browsers/chromium`).

`scripts/analysis/fixtures/synthetic-case.mjs` generates a fictional case with planted structure (four groups, a small cohesive subgroup, bridge participants, outliers, a pure two-factor interaction, a damages correlation and an intake surge after a dated event); tests check that the engine recovers each.

## Limitations

- Pairwise methods on very large populations use samples; results are flagged approximate.
- Text analysis is limited to recurring-term indicators; it does not interpret meaning.
- HDBSCAN on many tied distances (typical of categorical data) can differ from scikit-learn's public estimator in how tied points are split, as both are valid orderings.
- Ward linkage on Gower distances is a heuristic (reported as a warning).
- UMAP and t-SNE layouts are seeded and reproducible but sensitive to their parameters.
- Explore's split-half replication uses the same participants the finding was found in; it is a consistency check, not independent confirmation (sampled exploration validates on held-out participants). The same applies to higher-order replication in Class Cohesion.
- Higher-order screening at the level of whole characteristics covers characteristics with up to 4 levels (5 in deep mode; others collapsed to their most common levels plus “Other”, numeric ones in tertiles) and sets of up to 3 characteristics (4 in deep mode, or 3 plus an outcome). Larger combinations are reached through frequent value combinations, so a hidden five-way relationship among rare values may be missed. Relationships in very sparse tables are reported as leads unless a Monte-Carlo check confirms them.
- Higher-order relationships describe how characteristics occur together; like every association they do not show causation, and a mixture of distinct groups can itself produce genuine higher-order structure (such relationships are not marked emergent when lower-order signal exists).
