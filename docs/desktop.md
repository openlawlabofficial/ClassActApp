# ClassAct desktop app

ClassAct also ships as an installed desktop app for Windows, macOS and Linux,
built with Electron and electron-builder. It is the same app as the web
version (the same `index.html`, `app.js`, screens, styles and Vite build),
wrapped so that it:

- opens and works with **no internet connection and no server**: every file
  it needs is inside the application, and all data stays on the computer;
- runs the **workspace collaboration runtime** (Hyperswarm, Autobase,
  Corestore) in a local background process, so teams can share campaigns peer
  to peer (see [Workspaces](collaboration.md));
- keeps the **CourtListener token in the operating system's credential
  store** instead of browser storage;
- keeps user data in the platform's application-data folder, which
  installing, updating and uninstalling never touch.

Network access is used only for optional things: workspaces (Hyperswarm),
CourtListener searches and imports, and the update check.

## Installing

**[Installation guides](install/README.md)** for people installing ClassAct:
which file to download, how to check it, what Windows and macOS say about
it, and a checklist for [Windows](install/windows.md), [macOS](install/macos.md)
and [Linux](install/linux.md). Each release's notes on the
[Releases page](https://github.com/openlawlabofficial/ClassActApp/releases)
carry the same checklists, the SHA-256 of every file, and whether that
release is code-signed and notarised.

Each kind of computer gets one file:

| System | File |
| --- | --- |
| Windows 10/11, x64 or ARM64 | `ClassAct-<version>-Windows-Setup.exe` (both architectures; it installs the right one) |
| macOS 12+ on Apple Silicon / Intel | `ClassAct-<version>-macOS-Apple-Silicon.dmg` / `ClassAct-<version>-macOS-Intel.dmg` |
| Debian, Ubuntu and relatives, x64 / ARM64 | `classact_<version>_amd64.deb` / `classact_<version>_arm64.deb` |
| Other Linux distributions, x64 / ARM64 | `ClassAct-<version>-Linux-x86_64.AppImage` / `ClassAct-<version>-Linux-arm64.AppImage` |

The rest of a release is for automatic updates only: `latest.yml`,
`latest-mac.yml`, `latest-linux.yml`, `latest-linux-arm64.yml` (the update
feeds), `ClassAct-<version>-mac-<arch>.zip` (macOS updates are zips; the
Apple Silicon one needs `arm64` in its name), the `.blockmap` files (smaller
update downloads) and `SHA256SUMS.txt`. `scripts/desktop/release-files.mjs`
is the list; the workflow checks every build against it.

### The installers

- **Windows** (`build/nsis/`): an assisted NSIS installer in the Ink &
  Copper colours: Welcome, Shortcuts (a desktop shortcut or not), Installing,
  Finished (with **Open ClassAct now**). It asks no "who is this for" or
  folder question: it installs for the current account without
  administrator rights in `%LOCALAPPDATA%\Programs\ClassAct`, and updates an
  existing installation where it is (`installer.nsh`, `customInstallMode`).
  Updates that ClassAct downloads install silently and reopen it. The
  uninstaller says where the data stays.
- **macOS** (`build/dmg/`): a disk image window with ClassAct, an
  Applications shortcut, a drag arrow and a three-step checklist. Builds
  that are not notarised get the background whose third step explains
  macOS's "could not verify" message and Apple's **Open Anyway**; notarised
  builds get `background-notarized.png`. Icon positions are in
  `build/dmg/layout.json`. The image is LZFSE-compressed (`ULFO`).
- **Linux**: the .deb installs ClassAct in `/opt/ClassAct`, a launcher in
  the Office menu with search keywords, icons at every hicolor size
  (`build/icons/`), the `classact` command, and on Ubuntu 24.04+ an AppArmor
  profile so Chromium's sandbox works. The AppImage is one file to run.
- `npm run installer-art` redraws the disk image backgrounds and the
  installer bitmaps from `lib/ui/brand.js`, the design tokens and Geist
  (`scripts/desktop/installer-art.mjs`; `-- --preview <folder>` also writes
  pictures of the disk image window). The files are committed, so packaging
  never draws anything.

**Signing.** Until certificates are added (see
[Signing](#signing-optional)), Windows builds are unsigned and macOS builds
are signed ad hoc, so Windows SmartScreen and macOS Gatekeeper warn about
them. The guides and each release's notes explain the warnings, say they
mean "unrecognised", not "harmful", and use only the systems' own supported
steps (SmartScreen's **Run anyway**, Apple's **Open Anyway**); nothing
disables a protection. The notes are written from how the release's files
are actually signed, which the workflow reads from them (`codesign`/`spctl`,
`Get-AuthenticodeSignature`). On Linux, an AppImage on Ubuntu 24.04+ cannot
start its sandbox (no AppArmor profile); the .deb is recommended there.

## Your data

| System | Data folder |
| --- | --- |
| Windows | `%APPDATA%\ClassAct` |
| macOS | `~/Library/Application Support/ClassAct` |
| Linux | `~/.config/ClassAct` (or `$XDG_CONFIG_HOME/ClassAct`) |

**File → Show Data Folder** opens it. It holds the page's own data (campaigns,
documents, settings: Chromium's `IndexedDB/` and `Local Storage/`), the
collaboration runtime's encrypted stores and sealed keys (`collaboration/`),
saved credentials (`credentials/`), window and tray preferences
(`desktop.json`), logs (`logs/main.log`) and `Backups/`.

- **Updates and reinstalls** replace only the application. Before a different
  version first opens the folder, ClassAct copies the page's databases, the
  collaboration keys and the credentials to `Backups/<time> before
  <version> from <version>/` (the newest three are kept; databases over 1 GB
  are left out of the copy) and then runs any data-layout migrations. To roll
  back, quit ClassAct, install the earlier version, and copy a snapshot's
  folders back over the data folder.
- **A newer data layout** (written by a later version that changed how data
  is stored) is never opened by an older version: ClassAct says which version
  to install and leaves the folder untouched.
- **Uninstalling** leaves the data folder in place. Delete it by hand to
  remove everything.
- **Moving to another computer**: export a case bundle (Campaigns → Export),
  or share the campaigns through a workspace. Copying the whole folder also
  works between computers of the same operating system, except saved
  credentials and the collaboration identity, which are sealed by this
  computer's credential store.
- The page's data is the same IndexedDB data as the web version, but under
  the app's own origin (`classact://app`), so the desktop app and a browser
  copy do not see each other's data; move it with a case bundle.

### Credentials

The CourtListener token (Settings → CourtListener) and the collaboration
runtime's device key are encrypted with Electron's `safeStorage`, which uses
the macOS Keychain, Windows DPAPI, or the Linux Secret Service (GNOME
Keyring, KWallet). The page can save, replace and remove the token but never
read it back: the main process adds it to CourtListener requests itself. A
token saved earlier in browser storage is moved into the credential store
the first time Settings opens.

On Linux without a Secret Service, Chromium's fallback ("basic_text") offers
no real protection, so ClassAct instead keeps these secrets in files only
your user account can read (mode 0600) and Settings says so. If a credential
store later becomes available, the device key is moved under it. If a key
that was protected by the credential store cannot be unlocked (a locked or
reset keyring), ClassAct does not replace it: workspaces stay unavailable,
with an explanation, until the keyring is unlocked, and everything else keeps
working.

### Profiles: several identities on one computer

Each **profile** is a fully separate copy of the app's data and identity,
with its own single-instance lock, so several can run at once (for testing
collaboration, or for separate roles):

```bash
ClassAct --profile alice                     # Windows/Linux (classact on Linux)
open -n -a ClassAct --args --profile alice   # macOS
```

Profiles live in `ClassAct Profiles/<name>` beside the data folder; the
window title shows the profile. `--data-dir <folder>` uses any folder
instead. Other options: `--dht-bootstrap host:port[,…]` (a private discovery
network, below), `--no-update-check`, `--devtools`, and `--smoke-test[=report.json]`
(checks the installed app and quits; see Testing).

## Updates

The app checks the project's GitHub Releases for a newer version a little
after starting and then every six hours (**Help → Check for Updates
Automatically** turns this off; **Check for Updates…** checks now). Offline,
nothing happens.

- Windows (installer) and Linux AppImage: it offers to download the update,
  then installs it when ClassAct restarts (on Windows silently, without the
  installer's pages, reopening ClassAct afterwards).
- macOS: installing updates in place requires a Developer ID signature, so
  unsigned builds show the new version and open its download page. Signed
  builds update in place.
- Linux .deb: shows the new version and its download page (install it with
  `apt install ./classact_….deb`).

While the repository is private, its releases (and so the update feed) are
only reachable by people signed in to GitHub with access to it: the in-app
check then fails quietly. Publish releases to a public repository (see
`RELEASE_REPOSITORY` below) or make the repository public to give users
downloads and updates.

## Developing

Requirements: Node.js 22 and npm. `npm install` also downloads Electron.

| Command | What it does |
| --- | --- |
| `npm run desktop:dev` | The desktop app with hot reloading: the page comes from the Vite dev server (edits to `app.js`, `screens/`, `lib/`, `styles/` reload in place); edits to `desktop/`, `native/`, `lib/collab/` or `server.mjs` restart Electron. Data in "ClassAct Dev", never the installed app's. |
| `npm run desktop:dev -- --profile alice` | The same with a named, isolated profile. |
| `npm run desktop:dev:pair` | Two windows, profiles *alice* and *bob*, on a private Hyperswarm testnet on this computer (works offline): create a workspace in one and join it from the other. Add more `--profile` options for more people. Arguments after a second `--` go to Electron (e.g. `-- --devtools`). |
| `npm run desktop:start` | Builds the page and runs the production app (classact:// origin) without packaging. |
| `npm run desktop:pack` | Builds an unpacked app in `release/` (e.g. `release/linux-unpacked/classact`, `release/mac-arm64/ClassAct.app`, `release/win-unpacked/ClassAct.exe`). |
| `npm run desktop:dist` | Builds the installers for this computer's operating system into `release/`: on Windows the one installer for both architectures, elsewhere this computer's architecture (add `-- --x64 --arm64` for both; macOS and Linux can package the other architecture). |
| `npm run installer-art` | Redraws the disk image backgrounds (`build/dmg/`) and the Windows installer's bitmaps (`build/nsis/`); `npm run icons` redraws the icons, including the Linux set in `build/icons/`. |
| `node scripts/desktop/check-release.mjs --platform linux\|mac\|windows` | Checks `release/` against the release contract: the expected files and nothing else installer-like, update feeds that match their files, only the app's own files and native modules in the package, the .deb's launcher and icons, both architectures in the Windows installer. The workflow runs it after packaging. |
| `npm run desktop:testnet` | A private Hyperswarm discovery network for installed copies: start each with the printed `--dht-bootstrap` address. `-- --host 0.0.0.0` makes it reachable from other computers on the network. |
| `npm run test:desktop` | Unit tests of the desktop code: launch options, the classact:// handler and path safety, data-folder snapshots and migrations, credentials, the device key under a changing credential store, the page's bridge (part of `npm test`). |
| `npm run test:desktop-packaged -- --app <path>` | End-to-end test of a packaged app (below). |

The browser version is unchanged: `npm run dev`, `npm run dev:collab`,
`npm run build`, `npm start` and the Vercel/Render deployments work as
before.

### Testing the packaged app

For a private development build, run `npm ci` and then `npm run release:local`
on macOS with Node 22 and Docker Desktop running. The seven installers and their
update files go into `release-local/{mac,linux,windows}`. Pass `-- mac`,
`-- linux`, or `-- windows` to retry one stage. Verified stages are reused when
the inputs and output checksums match. The script packages without publishing.

From GitHub on desktop or mobile, choose **Actions → Desktop app (local Mac) →
Run workflow** on `main`. The repository-only Mac runner checks out the run's
commit in its own workspace. Keep the runner account logged in and Docker
Desktop running. The Mac must be awake to pick up a job. An active build
prevents idle sleep until it finishes. The optional native Mac smoke test can
prompt for Keychain access. The run summary gives the local output folder.
Enable **Upload installers to GitHub** if you need run artifacts and have
available Actions artifact storage. Remove the runner before changing repository
visibility or granting write access to anyone who should not be able to run code on the Mac.
**Desktop app** is the hosted alternative and still publishes
on version tags. Use the hosted workflow for platform runtime coverage.

- `<app> --smoke-test=report.json --data-dir <empty folder>` starts the
  installed or packaged app, checks it and quits with status 0 or 1: the page
  loads from the bundled files, with the bridge and without Node.js; the app
  renders; IndexedDB and localStorage work; the page cannot reach the network;
  WebAssembly is served correctly; the collaboration runtime started in its
  own process with its native modules and answers through the bridge; and a
  credential round-trips through the credential store without the page seeing
  it. The release workflow runs it on every platform and architecture.
- `scripts/desktop/packaged-e2e.mjs` (Linux and macOS) drives two packaged copies (separate
  data and identities) through the DevTools protocol on a private testnet:
  persistence across restarts (including an edit made just before quitting),
  the CourtListener token and proxy, creating and joining a workspace,
  sharing only the chosen campaign, live editing of a document both ways, a
  record edit, the runtime crashing and restarting by itself, both apps
  restarting and reconnecting, permissions between the copies (an editor's
  online filing blocked with nothing changed; an approval recorded offline,
  kept across a restart while offline, held for review on reconnecting and
  allowed once; conflict permissions set to None; attorney status letting an
  editor approve as themselves without changing their role), and that no
  page requested anything from the network. `--next-app <newer build>` adds
  an upgrade over the same data. In a container without a display, run it
  under `xvfb-run -a`.
- `sudo scripts/desktop/offline.sh node scripts/desktop/packaged-e2e.mjs --app …`
  runs the same test in a Linux network namespace with no network but
  loopback. There, Chromium reports `navigator.onLine` as false, so the
  workspace icon shows "working offline" while members still sync over the
  private network. Restricted actions do not follow the icon: a member
  connected to another member is online for permissions, whatever
  `navigator.onLine` says, so their restricted action is refused before
  anything changes rather than kept for review
  (`lib/collab-client/engine.js`, `isOffline`).

## How it works

```
 page (renderer)       sandboxed, context isolation, no Node.js, CSP; classact://app/
   │                   window.classactNative  window.classactDesktop   (desktop/preload.cjs)
   │ IPC: allowlisted, sender-checked (desktop/ipc.mjs)
   ▼
 main process          windows, menus, tray, updates (desktop/main.mjs)
   │                   classact:// = bundled dist/ + CourtListener proxy (desktop/protocol.mjs, server.mjs)
   │                   credentials (safeStorage), data folder and migrations (desktop/credentials.mjs, data-layout.mjs)
   │ MessagePort
   ▼
 local backend         Electron utility process: the collaboration runtime (desktop/backend.mjs → native/host.js)
                       Hyperswarm / UDP, Corestore on disk, cryptography; restarted if it stops
```

- **The page** is the unchanged web app. It loads from `classact://app/`, a
  privileged scheme (standard, secure, fetch, streaming) served by the main
  process from the `dist/` folder inside the app, with the right content types
  (WebAssembly included). The origin is fixed: browser storage belongs to it.
  The service worker is not registered in the desktop app (its files never
  change between updates). `lib/collab-client/bridge.js` talks to the runtime
  through `window.classactNative` instead of the development WebSocket, and
  `lib/recap-settings.js` keeps the token through `window.classactDesktop`.
- **The preload** exposes only those two objects, and only to the app's own
  top-level pages (not print windows). Every request is checked again in the
  main process: it must come from the main frame of one of the app's windows
  showing `classact://app`, and name a method the runtime offers
  (`native/rpc.js`). Credentials can be saved, removed and checked, never read.
- **Hardening**: `contextIsolation`, `sandbox` (and `app.enableSandbox()` for
  every renderer), `nodeIntegration: false`, no `<webview>`, no navigation away
  from the app (links open in the default browser; print windows open
  sandboxed without the bridge), permissions limited to the clipboard, and
  every http(s)/WebSocket request from a page cancelled — the page's own CSP
  (`connect-src 'self'`) is kept as well. CourtListener requests leave from a
  separate in-memory session in the main process, using the system's proxy
  settings and certificates. Packaged builds set Electron's fuses: no
  `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no `--inspect`, ASAR integrity
  validation (macOS, Windows), load only from the ASAR, encrypted cookies, no
  extra file:// privileges.
- **The local backend** is an Electron utility process (a Node.js process
  without a window) running `native/host.js`, so Hyperswarm's sockets,
  RocksDB and the cryptography never block the window, and a crash only
  costs a restart: the page shows the red icon, the main process starts the
  runtime again (1 s, 2 s, 5 s … 30 s), and the page catches up without a
  reload. Closing the window can keep it running in the tray (**Keep Syncing
  When the Window Is Closed**, on by default on Windows and macOS, off on
  Linux where not every desktop shows tray icons).
- **Native modules** (sodium-native, udx-native, rocksdb-native,
  quickbit-native, simdle-native, rabin-native, fs-native-extensions) are
  Holepunch's prebuilt N-API binaries, which load unchanged in Electron; no
  compiler or `electron-rebuild` is involved. Packaging keeps only the
  binaries for the target platform and architecture (named per platform in
  `electron-builder.config.cjs`, so cross-building from another operating
  system packages the right ones too) and unpacks them from the ASAR so they
  can be loaded.
- **Icons** are committed in each platform's own format: `build/icon.icns`
  (macOS, 16–1024 px with Retina variants), `build/icon.ico` (Windows,
  16–256 px) and `build/icons/<size>x<size>.png` (Linux, 16–1024 px, each at
  the mark's detail for its size), drawn from the ClassAct
  mark by `npm run icons` (`scripts/generate-icons.mjs`; the containers are
  written by `scripts/icon-formats.mjs`). electron-builder uses them as they
  are, so packaging never runs its downloaded icon converter.
- **Build caches**: leave `ELECTRON_BUILDER_CACHE` unset (or outside the
  project). electron-builder downloads CommonJS helper scripts into it, and
  inside this project Node would load them as ES modules (`package.json` has
  `"type": "module"`) and fail with "require is not defined".
- **What is packaged**: `dist/` (without source maps), `desktop/`, `native/`,
  `lib/collab/`, `server.mjs` and the npm `dependencies` the main process and
  backend use (`undici`, `yjs`, `electron-updater`, the Holepunch stack), with
  only the target platform's native modules. The renderer's libraries are
  bundled by Vite, so they are `devDependencies`. Each platform's `files` in
  `electron-builder.config.cjs` repeats the whole list: a platform `files`
  holding only an exclusion makes electron-builder package the entire
  project (as earlier builds did, packing `api/`, `docs/`, `scripts/`
  and every platform's native modules; the release check now fails on
  that).

### Adding a data migration

When a version changes where or how the desktop app stores data, raise
`DATA_LAYOUT` in `desktop/data-layout.mjs` and add `MIGRATIONS[<new layout>]`:
an idempotent function of the data folder. It runs once, after the snapshot,
before any window opens. Older versions then refuse the folder instead of
misreading it. Changes inside the page's IndexedDB schema stay in `lib/db.js`
as before (they also run after the snapshot).

## Releasing

The **Desktop app** workflow (`.github/workflows/desktop.yml`):

- On manual runs and version tags, the workflow runs unit tests. It packages
  each platform and checks it against the release contract
  (`check-release.mjs`); Linux: smoke tests of the unpacked app, the AppImage
  and the installed .deb (its launcher validated), and the packaged
  end-to-end test online and with no network; macOS: both architectures
  built on Apple Silicon, the Apple Silicon disk image opened, its app
  verified, smoke-tested and run through the packaged end-to-end test, the
  Intel one smoke-tested on an Intel runner; Windows: the one installer
  checked to hold both architectures, installed silently (choosing x64 on
  the x64 runner, with Start menu and desktop shortcuts), smoke-tested,
  uninstalled, and checked to have left the user data. Pictures of the disk
  image window and the installer's pages are taken where the runner allows
  (`mac-screenshots`, `windows-screenshots`). Each download is kept for 14
  days as its own artifact, as the plain file (not a zip); the update files
  and signing reports are in `internal-update-files-*`, and the release notes
  and `SHA256SUMS.txt` as they would be published in `internal-release-notes`.
  The run's summary lists every download with its size, checksum and signing
  status. Run it by hand from *Actions → Desktop app → Run workflow* on any
  branch;
- on a `v*.*.*` tag: all of that, then a GitHub Release named after the
  version: the release notes (`release-notes.mjs`: a table of the one file
  for each computer, whether this release is code-signed and notarised as
  read from its files, an installation checklist per system, the SHA-256 of
  each download, GitHub's generated change list), the downloads, the update
  files and `SHA256SUMS.txt`, and, for a public repository, build provenance
  attestations (`gh attestation verify`). The notes call ClassAct
  open-source, with public source, only when the repository is public and
  has a licence file. Versions with a hyphen (`1.2.0-beta.1`) are marked as
  pre-releases.

A ClassAct maintainer approves the source snapshot and version tag through the publication workflow. After the tagged build passes, the workflow verifies the uploaded draft against the build outputs. The maintainer verifies and publishes the draft with GitHub CLI. A tag must match `package.json`. Live updates require separate testing.

### Signing (optional)

Without certificates the builds are unsigned (Windows) or signed ad hoc
(macOS), which works but triggers the warnings described under Installing,
and macOS cannot update in place. To sign, add these repository secrets:

| Secret | For |
| --- | --- |
| `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | A "Developer ID Application" certificate exported as .p12, base64-encoded, and its password. |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarization (an app-specific password from appleid.apple.com). |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | An Authenticode code-signing certificate (.pfx, base64) and its password. Certificates kept in cloud HSMs (Azure Trusted Signing and similar) need electron-builder's `win.azureSignOptions` or a custom sign hook instead. |

## Limitations and what has not been tested

- **Tested by hand** (Linux x64): the smoke test on the unpacked build, the
  AppImage and the installed .deb; the full two-instance end-to-end test on
  the unpacked build (online, and with no network at all, including an
  upgrade to a newer build over the same data) and on the installed .deb
  (with no network); installing a newer .deb over an older one (same data
  folder and identity, snapshot taken); uninstalling (data kept); and the
  Windows installer built on Linux and clicked through under Wine. The macOS
  (Intel and Apple Silicon) and Windows builds are tested by the workflow on
  GitHub's runners, but have not been run by hand on those systems. The
  Linux and Windows ARM64 builds are packaged by cross-building: their
  contents are checked (the right native modules; an ARM64 `ClassAct.exe` in
  the Windows installer), but they do not run anywhere in CI, so the Windows
  installer's choice of the ARM64 version has not been seen on an ARM PC.
- Code signing, notarization and in-place updates on macOS need an Apple
  Developer ID; Windows SmartScreen reputation needs a code-signing
  certificate. Neither is configured.
- In-app updates have not been exercised against a real published release.
  They download over HTTPS from GitHub Releases and are checked against the
  SHA-512 in the release's feed; without code signing, their authenticity
  rests on the security of the GitHub account that publishes them.
- The page's own data (IndexedDB, localStorage) is ordinary Chromium storage
  in the data folder, as in the browser; only the collaboration runtime's data
  and the credentials are encrypted.
- On Linux without a Secret Service, secrets are protected only by file
  permissions. On macOS, an ad-hoc-signed app's Keychain access may be asked
  for again after each update (the signature changes).
- AppImages on Ubuntu 24.04+ may need `--no-sandbox` (see Installing).
- Spell checking on Linux would download dictionaries from Google; the app
  blocks that request, so spell checking there uses only what is installed
  locally (macOS and Windows use the system spell checker).
- The workspace icon follows Chromium's idea of being online
  (`navigator.onLine`): on a computer with no network interface at all it
  shows "working offline" even while members sync over a private network.
  (Permission decisions do not: see Testing the packaged app.)
- Finder draws the disk image's icon labels white in Dark Mode, which reads
  poorly on the light background; the background's own text and arrow carry
  the instructions.
