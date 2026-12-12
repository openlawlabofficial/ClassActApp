# ClassAct

ClassAct is an offline-first app for planning class actions, as a web app and as an installed desktop app for Windows, macOS and Linux ([Desktop app](docs/desktop.md)). Import campaigns and participants from CSV files, track evidence and deadlines, search everything you have imported, draft court documents, and prepare, file and track court submissions. Local records use IndexedDB and localStorage. Exporting a case bundle or sharing a campaign with [workspace members](docs/collaboration.md) transfers the selected data. CourtListener searches and citation lookups send queries through the app's proxy. Layout analysis on supported deployments sends rendered filing pages to the OCR endpoint.

## Documentation

- [Installing ClassAct](docs/install/README.md) — which file to download for Windows, macOS or Linux, how to check it, what the system's security messages mean, and a short checklist for each system.
- [Desktop app](docs/desktop.md) — the downloads and installers, where data is kept and how updates leave it alone, profiles for several identities on one computer, development with hot reloading, packaging, tests of the packaged app, publishing releases, and known limitations.
- [Workspaces: decentralised collaboration](docs/collaboration.md) — sharing chosen campaigns peer to peer (Hyperswarm, Autobase, Hyperbee, Hyperdrive, Yjs): the connectivity icon, creating and joining, merging and conflict rules, identities, permissions and the security model, its limitations and tests.
- [Ink & Copper design system](docs/design-system.md) — colour tokens, light/dark themes, type, geometry and motion.
- [Documents and Submissions](docs/submissions/README.md) — how document authoring (Documents) and court filings (Submissions) fit together: courts and cases, party roles, the requirement checks, status tracking, the filing package and the court-ready PDFs it holds (text-searchable PDF/A-2b with embedded fonts).
- [Analytical engine](docs/analysis/README.md) — the local statistics, discovery, clustering, cohesion and persistence engine behind Data Studio, Explore and Class Cohesion, and the [native local engine protocol](docs/analysis/native-engine.md).
- [Participant fields](docs/participant-fields.md) — automatic typing of additional participant columns, campaign-level field definitions, relevance-ordered profiles and date handling in Data.

## Licence and acknowledgements

ClassAct’s own software is licensed under the [Apache License 2.0](public/classact-license.txt). Third-party software, fonts, icons, linguistic resources and models retain their own licences.

We thank the maintainers and contributors of Tiptap, ProseMirror and Yjs for the editing tools, and the Holepunch community for Hypercore, Hyperbee, Hyperdrive, Autobase and Hyperswarm. Electron makes the desktop app possible. DuckDB-Wasm, Apache ECharts, jStat, simple-statistics, ml-matrix, UMAP-JS and jsRealB support analysis and reporting. PDF.js, pdf-lib, Fontkit and Mammoth support document workflows. The OCR service builds on PaddleOCR, RapidOCR, RapidLayout and ONNX Runtime.

These credits recognise upstream work. They imply neither direct contributions to ClassAct nor endorsement. See the [software and asset inventory](docs/third-party.md) and [third-party notices](public/third-party-notices.txt) for versions, sources and licence texts. Web builds serve `/classact-license.txt` and `/third-party-notices.txt`. Desktop installations include both files in the application’s resources folder (`Contents/Resources` on macOS).

## Running the app
This is a static, offline-first web app packaged with Vite for local development and build.

```bash
npm ci
npm run dev
```

The dev server runs at `http://localhost:5173`. To serve a production build, run `npm run build` followed by `npm start`.

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with the `/api/recap/*` proxy. |
| `npm run dev:collab` | The same with the collaboration runtime in the dev server's process, so workspaces can be created and joined (data in `.classact-native/`, or `CLASSACT_DATA_DIR`). `CLASSACT_NATIVE=1 npm start` does the same for a build. |
| `npm run build` | Production build in `dist/`, including the service worker. |
| `npm start` | Serves `dist/` with the RECAP proxy (production). |
| `npm test` | Unit tests for the submission (filing), document, template and proxy code, including the PDF import corpus (golden outlines in `scripts/fixtures/golden`; regenerate with `node scripts/pdf-import-corpus.test.mjs --update`). |
| `npm run test:filings` | Courts, the Submissions requirement engine, privacy scan, statuses, deadlines, the filing package and routes (part of `npm test`). |
| `npm run test:filing-pdf` | The filing PDF writer: font matching, the sRGB profile, searchable text, embedded fonts, PDF/A-2b metadata, identical output for the same version (part of `npm test`). |
| `npm run test:filing-pdf-browser` | Browser check of a pleading (numbered lines, footnote, list, table, picture, redaction) written as a PDF from its submission, page by page against Review (dev server first). |
| `npm run test:submissions-browser` | Browser check of Documents and Submissions: a document drafted in the editor and redacted in Review, a submission taken from court and case to a confirmed filing, party roles, the package download, schedule, search, old addresses and archiving (dev server first). |
| `node scripts/dump-pdf-import.mjs <file.pdf> [lines\|outline]` | Prints the positioned lines or the converted document outline the PDF importer builds. |
| `npm run test:stokes-browser`, `npm run test:sections-browser` | Browser checks of the import, Structure view, sections and paginated review (start `npm run dev -- --host 127.0.0.1` first). |
| `npm run test:ribbon-review-browser` | Browser check of the editor bar, the ribbon in both views, its table and picture tools, and Review with comments and tracked changes through Redraft (dev server first). |
| `npm run test:redaction-browser` | Browser check of blank lines, Redaction mode in Review with both settings (marks kept on the pages and in the draft, grey boxes, no trace of the words in the exported print or XML, or in the draft and pages after leaving redaction, Undo), Mark as ready and the sheet in dark mode (dev server first). |
| `npm run fixtures:filings` | Regenerates the synthetic filings in `scripts/fixtures/filings` (requires Python, ReportLab and Pillow). |
| `npm run test:document-archive` | Documents' groups (In progress, Ready, History, Archive), the archive settings and Submissions grouped by case (part of `npm test`). |
| `npm run test:archive-cases-browser` | Browser check of the same, and of a stat saved from Explore listing its linked participant filings with names; starts its own server. |
| `npm run test:fields` | Participant field typing, campaign field definitions, typed editing, relevance ordering and date handling in Data (part of `npm test`). |
| `npm run test:fields-browser` | The same in Chromium against the real app with the sample data; starts its own server. |
| `npm run test:analysis` | Analytical engine tests (part of `npm test`), validated against SciPy, scikit-learn, mlxtend and pysubgroup reference fixtures. |
| `npm run test:analysis-browser`, `npm run test:analysis-build` | The analytical engine in Chromium (Web Worker, DuckDB-Wasm, IndexedDB, ECharts) against the dev server or a production build; each starts its own server. |
| `npm run test:collab` | Workspace merge and conflict rules, permissions, collaborative documents and the page engine reconnecting to its runtime (part of `npm test`). |
| `npm run test:collab-native` | The collaboration runtime: cryptography, the join handshake, and several runtimes on a private network (join, sync, offline edits, conflicts, relaying, files, removal, restarts). |
| `npm run test:collab-browser` | Two app instances in Chromium sharing a workspace; starts its own servers. |
| `npm run desktop:dev` | The desktop app with hot reloading (page from Vite; Electron restarts when `desktop/`, `native/` or `lib/collab/` change). `npm run desktop:dev:pair` opens two isolated profiles on a private Hyperswarm testnet. See [docs/desktop.md](docs/desktop.md). |
| `npm run desktop:start`, `desktop:pack`, `desktop:dist` | The desktop app from a production build; an unpacked package; installers for this operating system, in `release/`. |
| `npm run test:desktop` | Unit tests of the desktop main process code (part of `npm test`); `npm run test:desktop-packaged -- --app <path>` tests a packaged app end to end. |
| `npm run lint:css` | Stylelint; colours must come from `styles/tokens.css`. |
| `npm run icons` | Regenerates the favicon and PWA icons in `public/`, and the desktop icons in `build/` (`icon.png`, `icons/` for Linux, `icon.icns`, `icon.ico`), from `lib/ui/brand.js`. `npm run installer-art` redraws the disk image backgrounds and the Windows installer's pictures. |

For a production deployment with CourtListener RECAP search and PDF downloads enabled, build and run the included same-origin server:

```bash
npm run build
npm start
```

The server uses `PORT` when provided and otherwise listens on `4173`. Both RECAP search and PDF import require the `/api/recap/*` proxy in `server.mjs` to actually run, because browser-only calls to CourtListener can be blocked by cross-origin policy. Two deployment shapes are supported:

- **Node web service** (Render, etc.) — build and run `npm start`, which runs `server.mjs` as a persistent server. A `render.yaml` Blueprint is included; do not deploy `dist` as a Render Static Site, since that never runs `server.mjs` and `/api/recap/*` will 404.
- **Vercel** — the `api/recap/search.mjs` and `api/recap/document.mjs` serverless functions wrap the same `server.mjs` proxy logic, since Vercel never executes `server.mjs`'s own `http.createServer` — it only runs files under `/api/*` as standalone functions. Vercel's zero-config Vite preset picks these up automatically; no `vercel.json` is needed. Set `COURTLISTENER_API_TOKEN` under the project's Environment Variables in the Vercel dashboard.

A platform-generated 404 on a RECAP route can indicate that the proxy was not deployed. Check the response body and the host’s routing configuration.

Configure a server-side `COURTLISTENER_API_TOKEN` if the deployment needs an account quota. Anonymous queries share the public deployment's quota. Search runs on submission or a filter change, and the proxy caches identical anonymous searches for ten minutes. See CourtListener’s [Search API](https://www.courtlistener.com/help/api/rest/v4/search/) and [authentication documentation](https://www.courtlistener.com/help/api/rest/).

To serve a build without the RECAP proxy (search and PDF import then fail), run `npm run build` and then:

```bash
./scripts/serve-static.sh
```

That script serves `dist/` from `http://localhost:4173`.

### Offline use and updates

The build includes a service worker (vite-plugin-pwa, Workbox) that precaches the app, so it opens without a network connection and can be installed from the browser. When a new version is deployed, open copies show a “new version available” notice with a **Reload** button rather than switching under the user mid-edit. `npm start` serves fingerprinted files under `assets/` as immutable and everything else with `no-cache`, so updates are picked up on the next visit; static hosts should do the same. The service worker is not registered by `npm run dev`.

## Using the app

Navigation is in the top bar (a bottom tab bar on phones). Every screen has its own URL, so the browser Back button, bookmarks and reloads work, and the last screen reopens on the next visit.

- **Campaigns** (`#/campaigns`) lists campaigns with participant counts and the next deadline. Create, edit, export or delete a campaign from here, or load the sample data.
- **Import** (`#/import`) takes CSV files and case bundles by drag-and-drop or file picker. The data type is detected from the header row, and each import can be undone from the history table. Extra participant columns are recognised as campaign fields with their types (numbers, amounts, dates, categories …) and kept for later imports.
- **Settings** (`#/settings`) holds the appearance, organisation details, the CourtListener token and sample data. Templates are managed in Documents.
- Inside a campaign (`#/c/<id>`), the tabs are **Overview** (key figures and what's due next), **Documents** (drafting in Document and Structure view, Review, and the shared templates; listed In progress, Ready, History and Archive, with archive settings), **Submissions** (court filings grouped by case: court and case, documents, court rules, privacy, approval and payment, filing and tracking, plus the campaign's cases and plaintiffs), **Schedule** (agenda, timeline and calendar views of deadlines, document due dates and submission deadlines), **Search** (participants, join responses, evidence, documents, submissions, deadlines and saved analyses, with a detail panel for editing) and **Data** (Data Studio, Explore and Class Cohesion). Participant profiles show core and campaign-specific fields together, ordered by relevance to the campaign; **Arrange fields** sets which lead every profile, and **Role in the case** marks a proposed plaintiff or plaintiff.

The **?** button opens help for the current screen.

## Code layout

| Path | Contents |
| --- | --- |
| `app.js` | Data loading, persistence, imports and exports, the document editor workflow, the bridge Submissions uses to read and create documents, and the UI layer that renders the screens. |
| `screens/` | One module per screen or dialog, written as [lit-html](https://lit.dev/docs/libraries/standalone-templates/) templates. `documents.js` lists documents; `submissions.js` renders Submissions and `filing-actions.js` holds its actions and dialogs; `court-fields.js` is the shared court picker. |
| `lib/filings.js`, `lib/courts.js`, `lib/zip.js` | Submissions' rules (requirements, statuses, deadlines, the package and its instruction sheet), the court catalogue, and the ZIP writer for filing packages. |
| `lib/pdf/` | Court-ready PDFs of documents: `capture.js` reads Review's laid-out sheets, `writer.js` writes PDF/A-2b with pdf-lib, `fonts.js` and `fonts/` hold the embedded fonts (OFL), `render.js` runs it in the browser. |
| `lib/ui/` | Shared UI helpers: router, dialogs, popover menus, date formatting, icons. |
| `lib/schedule.js` | Deadline and schedule logic shared by Overview and Schedule. |
| `lib/analysis/` | The analytical engine (runs on the device in a Web Worker); see [docs/analysis](docs/analysis/README.md). `dev/analysis-harness.html` is its developer test page. |
| `lib/fields/` | Participant field typing, campaign field definitions, typed display and editing, relevance ordering; see [docs/participant-fields.md](docs/participant-fields.md). |
| `lib/notify.js` | Toast notifications with screen reader announcements. |
| `lib/collab/`, `lib/collab-client/`, `native/` | Workspaces: the shared merge rules, the page-side sync engine and the native collaboration runtime; see [docs/collaboration.md](docs/collaboration.md). `screens/workspace.js` and `styles/workspace.css` are its interface. |
| `desktop/`, `electron-builder.config.cjs`, `build/`, `scripts/desktop/` | The desktop app: Electron main process, preload bridge, local backend process, the `classact://` origin, credentials, data-folder migrations, packaging, and its development and test scripts; see [docs/desktop.md](docs/desktop.md). |
| `styles/` | `tokens.css` (colour ramps and semantic tokens, spacing, type), `base.css`, `components.css`, `shell.css`, `screens.css`, `filings.css` (Documents list and Submissions), `timeline.css` and `submissions.css` (the document editor), imported in that order by `styles.css`. |

Screens re-render through `invalidate()`, which batches changes into one render per microtask. Dialogs use the native `<dialog>` element and menus use the Popover API, so focus trapping, Escape and stacking come from the browser. Use the semantic tokens (`--surface`, `--fg-muted`, `--accent`, `--danger` …) rather than raw colours; `npm run lint:css` enforces this.

## Supported interfaces

ClassAct runs in a browser and in its packaged desktop app. Smaller screens use the file picker, responsive layouts and bottom navigation. Use case bundles for backups and transfers between installations.

### CourtListener rejects a request

Check the personal token in Settings or the deployment token on the server. Keep deployment tokens out of client code and `VITE_*` variables. If a token works directly with CourtListener but the deployment receives a 405, contact CourtListener about traffic from that host.

### Personal CourtListener tokens

Users can open **Settings → CourtListener**, follow the registration/token links, paste their API token and select **Save token**. The masked input clears after saving; in a browser, the saved token remains in this browser's localStorage until removed (the desktop app uses OS-protected storage when available and identifies a user-only file fallback in Settings; see [docs/desktop.md](docs/desktop.md#credentials)). It is not included in document or campaign exports. Browser data access exposes the token, so use **Remove token** on shared devices.

Search and document-text (OCR) requests send the personal token in a request header to ClassAct's same-origin proxy, which forwards it as CourtListener token authentication. Tokens never go in query strings or to PDF storage. A personal token takes precedence over `COURTLISTENER_API_TOKEN`; removing it restores the deployment fallback. The server does not persist personal tokens, and authenticated search requests bypass shared caches. No Vercel redeployment is needed when saving a personal token. This does not guarantee removal of CourtListener's upstream CAPTCHA restrictions.

Browser settings verification: start `npm run dev -- --host 127.0.0.1`, then run `npm run test:recap-settings-browser` with Playwright Chromium installed.
