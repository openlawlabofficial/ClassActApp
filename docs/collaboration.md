# Workspaces: decentralised collaboration

ClassAct teams can share chosen campaigns and work on them together, from
their own devices, with no server, hosted database, accounts or paid
infrastructure. Collaboration sits **beneath** the app: every screen still
reads and writes the same IndexedDB and localStorage data it always did, and
with no workspace active nothing changes at all.

> **Status: not production-ready for confidential legal information.** The
> design below aims at strong confidentiality, but its authentication,
> encryption, permissions and replication security have not been
> independently reviewed or penetration-tested. Do not rely on it for
> privileged material until they have.

## Using it

- The **network icon** in the right-hand corner of the app bar (on its own,
  apart from Help and Settings) opens the workspace panel from any screen.
  Its colour says how collaboration is doing:

  | Colour | Meaning |
  | --- | --- |
  | Grey | Nothing is being exchanged and nothing needs attention: no workspace is active, or one is but this device is offline (by choice or not) or no other member is online. |
  | Green | Connected to at least one other member. |
  | Amber | Your changes need a permission, a clash needs a decision, another member's changes or a permission request wait for you, or changes are waiting for other members (after a few seconds). |
  | Red | A technical failure: the collaboration service on this device stopped, the workspace could not be opened, or changes could not be handed to it (they are kept and tried again). |

- **Create a workspace** with a name and password (and up to four more
  passwords, or a required organisation key: see [Security
  settings](#security-settings)), and tick the campaigns to share. **Join a
  workspace** with its exact name and password(s) (case and spacing are
  ignored; several passwords in any order). There is no directory or search:
  like a private room, you need the right name and password. By default a
  newcomer then **waits to be let in**: they see a code (such as
  `D9EA-F8F6-A60D`), an owner or administrator sees the same code beside
  their request under **Decisions needed**, checks it with them, and lets
  them in with a role or declines. Until then the newcomer holds none of the
  workspace's data; their app keeps asking (every 30 seconds while open)
  and says when they are in. Otherwise they are told why not: *the password
  is not right*, *no workspace with that name and password could be reached*
  (nobody who belongs is online, the name is wrong, joining is closed, or
  the workspace is hidden and a secret is wrong), *the workspace needs an
  organisation key*, *your request was declined*, *you were removed*, or
  *too many attempts*.
- The panel drops down from the icon. Beside the workspace's name, a pill
  says whether this device is online and how many *other* members are
  connected to it right now: **Online · 2 others**, **Online · only you**,
  **Offline** or **No network**; hovering over it, or
  focusing it, names them and gives the full explanation. Below it, when
  anything is other than "all shared", the panel lists where this device's
  changes stand, one line each: saved here and waiting to be shared, needing
  a permission, clashing with someone else's, or not handed over because of
  a technical problem (with **Retry**). Shared campaigns and members sit
  together in a box; below them, **Conflicts** (open while there is at most
  one; with more it folds to *Conflicts (n)*) and **Recent activity** (folded
  until opened), then the workspace's actions.
- **Disconnect** returns to the workspace list. **Connect** resumes sharing
  with the same membership and reconciles changes made on this device.
- **Leave workspace** ends your membership. You can keep the workspace in
  your list for later, forget it, or delete its local campaigns and files.
  Rejoining follows the workspace’s usual admission rules with a new role.
  The sole owner can assign another owner before leaving, or use **Dissolve
  Workspace** in Workspace settings → General. Dissolving ends everyone’s
  membership and removes the workspace from their lists as their devices
  receive the update. Each device keeps the data it already has.
- Shared campaigns carry a small tag with the workspace name (campaign list,
  campaign switcher, Overview), as wide as its words. New campaigns are never
  shared until someone adds them. **Remove** stops sharing a campaign; it is
  not deleted anywhere.
- **Settings → Workspaces → Your name in workspaces** sets the name others
  see. Changing it keeps your identity, role and history.
- **Decisions needed** lists, in the ink surface: changes waiting for
  authorisation (one card per member, with the changes listed on request),
  permission requests, and clashes side by side (who, when, which value or
  passage) with a button for each version. Buttons you may not use are
  disabled and say why.
- While conflicts that came from **your own** changes are unresolved, a red
  banner sits directly under the navigation bar, worded by whether you can
  resolve them yourself: *"Your offline changes have introduced conflicts.
  Review and resolve them in Workspaces."*, *"Some of your offline changes
  require authorisation. Review their status in Workspaces."* or *"Some of
  your offline changes require review. Open Workspaces to resolve or request
  approval."* ("offline" only when they were made while this device was
  offline). Its button opens the decisions. It updates and disappears by
  itself as they are resolved, and is the only notice: no repeated toasts.

To try it locally: `npm run desktop:dev:pair` (two desktop windows with
separate identities on a private network on this computer), or
`npm run dev:collab` (the Vite dev server with the collaboration runtime in
its process; data in `.classact-native/`, or `CLASSACT_DATA_DIR`). `CLASSACT_NATIVE=1 npm start` does the same for a
build. In a plain browser deployment such as the Vercel test site there is no
runtime: the icon stays grey and explains that sharing needs the desktop app,
and everything else works as before.

## Architecture

```
 ┌──────────────── page (renderer) ────────────────┐      ┌──────────── native runtime (desktop main process / local Node) ───────────┐
 │ screens, editor, IndexedDB, localStorage         │      │ CollabHost (native/host.js): identity, saved workspaces, active one     │
 │        │ lib/sync-hooks.js (writes noticed)       │      │   Workspace (native/workspace.js), one per workspace:                    │
 │ lib/collab-client/engine.js                      │ JSON │     Corestore (own directory)                                           │
 │   capture: record → paths → rec.put/rec.del      │ RPC  │     Autobase  ← signed, encrypted operations from every member device   │
 │   apply: shared state → same local stores        │◄────►│       apply = lib/collab/reducer.js → Hyperbee view                    │
 │   documents: Yjs per document (doc-session.js),  │  WS  │     Hyperdrive per member (evidence, pictures, filed copies)            │
 │   editor bound via TipTap Collaboration + caret  │      │     Hyperswarm: member topic + name topic, Protomux auth/join channels  │
 └──────────────────────────────────────────────────┘      └──────────────────────────────────────────────────────────────────────────┘
```

- **Runtime placement.** Hyperswarm needs UDP, so the runtime runs natively:
  in the desktop app, in a local background process (an Electron utility
  process, `desktop/backend.mjs`) that the page reaches through the preload
  bridge (`window.classactNative`, checked by the main process; see
  [Desktop app](desktop.md)); for development in a browser, in the
  Vite/`server.mjs` process, which the page reaches on a same-origin
  WebSocket (`/__classact/native`, `native/endpoint.js`) that refuses other
  origins. No remote backend is involved.
- **Shared records.** Each record is flattened into *paths*
  (`lib/collab/model.js`): one per field; one per item for lists of items with
  ids (a filing's tasks, a campaign's cases); one per entry for append-only
  histories; fields that are only a "last changed" time merge by keeping the
  latest. Device-only fields (file bytes, values derived from a document,
  import bookkeeping) are never shared. Collections: campaigns, participants,
  join responses, campaign submissions, evidence, document pictures, filed
  copies, documents, deadlines and submissions (filings). Templates, saved
  analyses, settings and import history stay per device.
- **Documents** are Yjs documents of the editor's own ProseMirror structure
  (`@tiptap/y-tiptap`), so nodes, nesting, attributes and marks travel as
  incremental changes, never as JSON snapshots. An open document is bound to
  its Yjs copy (TipTap Collaboration, with collaborators' cursors and an undo
  that only undoes your own changes). Anything else that rewrites a document
  (Structure view, Review, redaction, templates) is merged in as a structural
  diff. The record's JSON and derived fields are still written as before, so
  Review, pagination, export and filing are unchanged.
  `lib/document-schema.js` gives the editor's schema without an editor; the
  browser check asserts the two match.
- **Incremental exchange.** Hypercore replication sends only missing blocks;
  operations carry only changed paths or Yjs updates; on reconnect, the page
  compares record revisions and fetches only what changed. That includes the
  page's own connection to the runtime dropping and returning while the same
  workspace stays active: the page then sends what waited in its outbox and
  catches up, keeping its open documents, cursors and editor as they are. Document updates
  are stored individually in the view and compacted every 100.
- **Offline first.** Every change is saved locally first. Operations wait in
  an outbox (`classact-collab` IndexedDB) and in the device's own Autobase log
  until a member is reachable; any member that has them passes them on, so
  changes travel through members in between. There is no host device.
  Closing the window does not stop the runtime (desktop tray, or the local
  process), and it reopens the last active workspace when restarted.

## Roles, attorney status and conflict permissions

Each member has three independent settings (`lib/collab/permissions.js`).
The role selector stays in front in **Members**; **Is attorney** and
**Conflict permissions** sit in a *More settings* fold under each member,
closed by default. Changing one never changes the others.

| Role | What it allows |
| --- | --- |
| Owner | Manages the workspace, members and campaigns; edits everything; records approval and filing. Only owners make owners. |
| Administrator | Manages members (except owners), campaigns and settings; edits everything; records approval and filing. |
| Editor | Edits campaigns, participants, documents, submissions, schedules, tasks and evidence, and does all ordinary submission preparation (documents, checks, fee, tasks, statuses up to ready). |
| Viewer | Reads. Changes a viewer makes are held for review, not shared. |

| Setting | Values |
| --- | --- |
| Is attorney | For members who can edit: give their own attorney approval, sign as the filing attorney, and record approval and filing. An attorney who is a viewer still cannot edit. |
| Conflict permissions | **Default** (the standard): decide conflicts about changes they could make themselves. **Full**: decide any conflict, choosing between versions others made, including approvals and filings; it lets them choose, never write a new approval or edit beyond their role. **None**: decide no conflicts. |

Legally significant parts of a submission and what they need:

| Change | Needs |
| --- | --- |
| Give one's own attorney approval (`approval.kind = 'personal'`, `approverId`) | Attorney status with editing access, and the approver must be the author. No setting lets anyone approve or sign in someone else's name. |
| Sign as the filing attorney (the Signatures check, `kind = 'personal'`, `signerId`) | The same, for signing. |
| Record an attorney's approval or signatures given elsewhere (`kind = 'recorded'`), or withdraw one | Owner, administrator, or an attorney who can edit. Recording is shown as such ("Recorded by …"), distinct from the attorney's own approval. |
| Record the submission to the court, its confirmation or its return; mark a submission submitted, confirmed or returned, or reopen a filed one | Owner, administrator, or an attorney who can edit. |
| Delete a submission that holds an approval or a record of filing | The authority to clear those. |

Members recorded with the old **Attorney** role keep their identity, history
and permissions: they read as editors who are attorneys (and become exactly
that the first time someone changes their settings). A workspace whose new
members joined as attorneys now admits them as editors.

### Restricted actions while online

The app checks an action against the same rules before it changes anything
(`screens/permission-dialogs.js`, used by Submissions' actions in
`screens/filing-actions.js`). A member who is not allowed is stopped with a
dialog that says nothing was changed, what the action needs, who has it and
what their own role is, and offers to **request** a permission (attorney
status, a role, or full conflict permissions) from those who manage members.
The submission does not move to the next step, nothing is saved and no
success message appears. Requests appear in **Decisions needed** for owners
and administrators, who **Grant** (changing only what was asked) or
**Decline**; the requester sees the answer and can withdraw an open request.

### Restricted changes made offline

Offline (by choice or not), the member may go ahead; a notice says the change
is kept and will wait for authorisation. "Offline" here means gone offline in
the panel, or no network and no other member connected: while this device is
connected to another member, it counts as online whatever the browser's
network guess (`navigator.onLine`) says, because the change would reach the
workspace at once, so a restricted action is refused before anything changes. The workspace never throws such a
change away. When its author's permissions do not allow it, wherever it
arrives (on the author's device or another), the reducer **holds** it: the
signed operation is kept in the view (`held/…`) and grouped with the author's
other held changes as **one permission conflict**, with a summary and the
individual changes listed. Members entitled to decide see three choices:

- **Grant necessary permissions**: someone who manages members changes the
  author's role, attorney status or conflict permissions (pre-filled with the
  smallest change that would do), and the held changes are applied.
- **Allow changes this once**: the listed changes are applied, attributed to
  their author; the author's permissions do not change, and their next
  restricted change is held again. Allowed by members whose conflict
  permissions cover what the changes need (Default: they could make them
  themselves; Full: any), never by the author.
- **Deny changes**: the listed changes are dropped. The author can also
  withdraw their own this way.

A decision covers exactly the changes the decider reviewed (their ids are in
the decision), never ones that arrived afterwards. Until a decision, the
author's own device keeps showing their held changes as they made them, and
everything else they did, and everyone else's work, keeps synchronising: a
later permitted change of theirs to the same record builds on what the held
one had seen, so it neither clashes with it nor is undone by it later.
Viewers' edits are handled the same way: they are held and explained, not
silently kept back.

## Merging and conflicts

`lib/collab/reducer.js` runs inside Autobase's `apply`, in the same order on
every device, and is deterministic (it reads only the view and the
operation). Autobase orders operations causally; the reducer adds ClassAct's
semantics on top rather than relying on any last-writer-wins default:

- Every path is a **multi-value register**. An operation says which earlier
  writes its author had seen (`base`); it replaces those and leaves unseen
  ones beside it. One remaining value (or several equal ones) merges; two
  different values are a **conflict**. Each device keeps showing its own value
  until someone chooses; choosing is an ordinary write that has seen both, so
  it is shared and ordered like any other, and two people choosing
  differently at once simply reopen the conflict.
- Different records, different fields, and equal values merge automatically.
  Items added to the same list by different people merge.
- A deletion that had seen every change to the record applies. One that
  missed an edit keeps the edited record and asks: delete, or keep it.
- Document changes carry the author's Yjs state vector and a block summary
  (`lib/collab/doc-summary.js`). Concurrent changes (neither author had seen
  the other's) **collide** when they deleted the same original content
  (rewrote the same words, moved the same block), set the same attribute to
  different values, formatted the same words differently, or when one removed
  or moved a block the other was editing (`lib/collab/doc-merge.js`).
  Collisions become decisions showing each version; edits elsewhere, and
  concurrent insertions, merge.
- Unresolved conflicts never hold up anything else, and neither do changes
  held for permission.
- Workspace ownership gives no one's data precedence: an owner's change and
  an editor's change merge or clash by the same rules.

## Security settings

**Workspace settings › Security** (owners and administrators). Changing
these never affects members already in the workspace.

| Setting | What it does |
| --- | --- |
| **New members** | **Wait for approval (Provisional)**, the default for new workspaces: someone with the right name and password(s) is recorded as asking to join and receives **no keys** (none of the workspace's data, not even campaign names) until an owner or administrator lets them in, choosing their role, or declines. A declined device stays declined. Or **join straight away** as viewers, editors or administrators, for small teams where that is simpler (administrators only where everyone trusts each other). Workspaces created before this setting keep joining straight away until changed. |
| **Who answers people asking to join** | Whose devices answer join attempts: any member who can edit, or owners and administrators only. With approval, they only pass requests on. |
| **Accept requests to join** | Unticked, members stop listening for newcomers altogether ("block join attempts"): even the right name and password reach nobody. Members already in the workspace keep connecting through its own key. People waiting for approval can only be let in while requests are accepted. |
| **Give no sign the workspace exists** | Members wait for newcomers only on a topic derived from the name, every password and any organisation key, instead of the name alone. Without all of them, nobody can find a member or tell a wrong guess from a workspace that does not exist; members of a hidden workspace also hang up without a reason on a failed password check. (Without it, anyone who guesses the name can find members' network addresses, and is told when only the password is wrong.) |
| **Members must have the same organisation name and key as me** | The joiner's organisation name and key become part of the password check, so a missing or different key fails exactly as a wrong password does, and the key is never sent. Organisations are kept in **Settings › Organisation › Organisation keys for workspaces**: add your firm's name and key (or create a key to give colleagues), compare the fingerprint (such as `6414-2CC5`) to check you hold the same key, and select it. Changing this requirement needs the current password(s). |

**Additional passwords** (up to four, set when creating or under General):
joining needs every password, typed in any order. This is equivalent to one
longer password, but lets you split knowledge: for example, a partner holds
one and IT another, so neither alone can let anyone in. Order is not
enforced: it would add only a few bits of strength, and a joiner would have
to learn the setting before the password check, which would reveal it.

Changing anything the join secret depends on (the name, the passwords, the
organisation requirement, or hiding a workspace created before hidden
topics existed) needs the current password(s), checked on the device making
the change. Changing the password now needs the current one too (earlier
versions did not check it when a new password was given).

**Not provided: "restricted" members** who could see a campaign only while
online, without downloading, copying or screenshots. In a workspace with no
server, every member's device holds the data it shows, and anything on a
screen can be photographed; an app that claimed to prevent copying would
give false assurance. What limits exposure is who gets in at all (approval,
organisation keys, closed or hidden joining) and what they receive: a
workspace shares only the campaigns added to it, so a separate workspace
with only the one campaign suits a collaborator who should see nothing else.

## Identity, access and security

| Concern | How |
| --- | --- |
| Personal identity | Ed25519 signing key and X25519 box key generated on the device (`native/crypto.js`); the member id is the public key. Display names are labels on that identity. |
| Secrets at rest | Identity, saved workspaces and epoch keys are sealed with a device key (XChaCha20-Poly1305); in the desktop app the device key is protected by the OS credential store (Electron `safeStorage`), otherwise it is a 0600 file. A key kept in a file moves under the credential store once one is available; a protected key is never replaced if the store is locked or missing (workspaces then stay unavailable until it is back). |
| Workspace data at rest and in replication | All cores (operation logs, view, drives) use hypercore block encryption with the workspace's storage key. The tests check that no name, password or case content appears on disk. |
| Transport | Hyperswarm's Noise-encrypted, mutually authenticated streams. |
| Discovery | Members announce a 32-byte topic derived from the workspace **name** with Argon2id (newcomers), or for a hidden workspace from the name, every password and any organisation key, and one derived from the workspace key (members). Names, passwords and contents never reach the DHT. No topic is announced while joining is closed. |
| Joining | The passwords and any organisation key never leave the device. Both sides hold a secret derived with Argon2id from the name, the passwords (as a set) and the organisation's name and key when required (workspaces from before keep their original Argon2id(name, password) secret; a `params` message says which), and run a ClassAct implementation of a CPace-style balanced password exchange over Ed25519, bound to the Noise handshake hash and both keys. Its intended protection against offline password guessing depends on the protocol construction. An independent cryptographic review of this implementation remains outstanding. Members limit failures per peer (lock-out after 5) and overall. The newcomer proves its identity and writer key with a signature bound to the connection. With admission on approval, the member records a signed **join request** (`join.request`: identity, writer key, sealing key) and sends no keys; an owner or administrator admits it (`member.add`, which on every device must name the requesting device, by someone who manages members) or declines it (`join.decline`). The newcomer's device asks again until then; once admitted, any member gives it the keys. The identity code both sides see is a hash of the newcomer's public key. Otherwise a member admits it straight away with the default role. |
| Membership and replication | A connection replicates only after the other side proves (by signature over the connection's handshake hash) that it holds the identity of a current member. Removed members are disconnected and refused. Workspaces have separate stores and swarm keys, so they never share data or reveal each other. |
| Authenticated changes | Every operation is signed by its author's identity and appended by a writer the workspace links to that identity; the reducer rejects anything else, and duplicates (replays) are ignored by id. |
| Permissions | Roles, attorney status and conflict permissions (above), enforced twice: by the app before an action changes anything, and by the reducer on every device, not only in the interface. A change that is not allowed is held for a decision rather than applied or discarded; one that can never be allowed (approving or signing in someone else's name) is refused. Only managers change members, campaigns and settings. A new submission carries its legal fields empty, which is not a legal change, so editors share the submissions they create; an editor can delete a submission until something is recorded on it. Each recorded approval or filing is also logged as an approval entry with its package fingerprint and whether it was the attorney's own or recorded, and the existing filing checks already flag an approval whose package changed afterwards. |
| Removal and key rotation | Removing a member (or someone leaving) records it, removes their writer, and replaces the epoch key that encrypts operations, sealed only for remaining members; a manager's runtime re-keys automatically if a change left anyone out. Removing someone cannot erase what is already on their device, and the interface says so. Change the password after removing someone: a removed person could otherwise join again as a new identity. |
| Password and name changes | Require the current password; the workspace id, members and history are unchanged. |
| Audit and retention | Activity history of who changed what; owners can limit how long it is kept. |
| Local endpoint | Same-origin only (browsers always send Origin on WebSocket handshakes). |

### Synchronisation status

The indicator and the panel keep the reasons apart, so a member never sees
only "22 changes waiting" when the real reason is something else: changes
saved here and waiting to be shared, changes needing a permission (named),
changes waiting for a decision, technical trouble handing changes to the
runtime (red, with Retry; the changes stay in the outbox), and all changes
shared. The page's outbox is only cleared once the runtime has taken a
change; it is never cleared to remove a warning.

While investigating "changes waiting" that never cleared, two causes turned
up and are fixed: (1) a member's runtime that restarted did not load the log
of a writer it had nothing new from, and the runtime replicated without
Autobase's wakeup protocol, so changes another member made offline *before
restarting* were never fetched and stayed "waiting" indefinitely. Runtimes
now replicate through Autobase and also tell connected members how long their
own log is until someone has it (`native/workspace.js`, the `log` message on
the member channel, accepted only for the sender's own writer). (2) The page
dropped changes from its outbox on unexpected runtime errors (for example a
missing epoch key); they are now kept and retried.

Changes refused under earlier versions are not recoverable through the app:
the page removed them from its outbox and put the shared version back, and
the reducer kept no record. The signed operations are still in the author's
own log on disk, but the view is not rebuilt from them.

### Known limitations

- Every member should run the same version. Devices compute the shared view
  independently, so a device without these rules ignores attorney settings,
  conflict permissions, requests and decisions, and treats held changes as
  refused: its view would differ from everyone else's.
- Outside Submissions, restricted actions are not stopped in every screen
  before they happen: a viewer can still type in a shared document or edit a
  record, and the change is then held for review and explained (once), not
  shared or lost. Approval, signing, filing and deleting are stopped first.
- A held document edit applies its text only when allowed; until then, a
  later edit of the same author's that builds on it is not visible to others.

- The page's own data (IndexedDB, localStorage) is ordinary browser storage,
  as it was before this feature; only the runtime's data is encrypted.
- Someone who guesses the name of a workspace that is not hidden can find
  its members' network addresses and make rate-limited online password
  guesses. Use distinctive names and long passwords, or hide the workspace.
- Approval protects against someone who learns the password; it relies on
  the person admitting checking the code with the newcomer. A declined or
  removed person can still try again from a new device, as a new identity,
  and will again need approval (or the password changed).
- The storage key shared at joining is not rotated on removal (that would
  mean a new workspace); confidentiality of later changes rests on the epoch
  keys and on replication refusing removed members.
- Document collision detection uses summaries computed by the author's
  device; a modified client could hide a collision (never corrupt data).
- A device left without the newest epoch key (rare races) cannot read
  changes written with it until a manager's runtime re-keys.
- The desktop app's packaging, updates and their limitations (signing in
  particular) are described in [Desktop app](desktop.md).

## Code

| Path | Contents |
| --- | --- |
| `lib/collab/` | Shared, deterministic core: canonical encoding, model (paths), permissions, reducer, Yjs collision helpers, document summaries. |
| `lib/collab-client/` | Page side: bridge, sync engine, document sessions, status wording, metadata store. |
| `lib/sync-hooks.js`, `lib/document-schema.js` | Write notifications from the app; the editor schema without an editor. |
| `native/` | Runtime: crypto, keystore, host, workspace, join, peer protocol, RPC, local endpoint. |
| `screens/workspace.js`, `styles/workspace.css` | Icon, panel, member settings, decisions (clashes, held changes, requests), the banner under the app bar, tags; the fixed ink surface. |
| `screens/permission-dialogs.js` | Checking an action before it changes anything; the restricted-action dialog, permission requests and the notice for held changes. |
| `desktop/` | The desktop app: main process, preload bridge, the backend process that runs the runtime (see [Desktop app](desktop.md)). |

## Tests

| Command | Covers |
| --- | --- |
| `npm run test:collab` (part of `npm test`) | Reducer rules and permissions: roles, attorney status independent of the role, recorded versus personal approval and signing, no approving in someone else's name, conflict permissions (None, Default, Full choosing only between versions), held changes grouped per member, grant, allow once (no lasting change), deny and withdraw, decisions limited to the reviewed changes, later permitted changes building on held ones, requests, the old Attorney role, determinism; documents with the editor's real schema; the indicator, the sync summary and the banner's wording; the page engine reconnecting, keeping held changes, never dropping its outbox, sending viewers' changes for review, checking actions, and going offline. |
| `npm run test:collab-native` | Cryptography and the PAKE; the local endpoint's origin check; several runtimes on a private testnet: create, wrong password vs unreachable, join, sharing only chosen campaigns, offline edits merging and clashing, resolution, propagation through a member in between, files, display names, removal and re-keying, rename and password change, nothing readable on disk, restart; and permissions across devices: separate attorney and conflict settings, going offline while staying in the workspace, a restricted change held and kept across a restart while offline (with the other member restarting too), reaching the other member as one permission conflict on reconnecting while permitted changes merge, allowed once, and a request granted from another device. `security.test.mjs`: admission on approval (waiting with no keys, the same code on both sides, admitted with a role, declined for good, editors unable to admit, switching to open), hidden workspaces (a wrong password indistinguishable from an unknown name), closing and reopening joining, organisation keys (missing, different, right) and extra passwords in any order, and credentials from before these settings. |
| `npm run test:collab-browser` | Two full app instances in Chromium: icon states, create/join, tags, live editing with cursors, undo/redo and Structure view, evidence files, going offline and online, a conflict decided in the interface with the banner on both sides, display names, member settings folded under the role, an editor's online filing blocked with nothing changed and a permission request granted from the other instance, an approval recorded offline held, banner, allowed once, the app bar at narrow widths, light/dark styling, the page's connection to the runtime dropping and returning without a reload, failure and restart. |
| `npm run test:desktop-packaged -- --app <path>` | Two packaged desktop copies, including the permission scenarios (see [Desktop app](desktop.md)). |
