# Documents and Submissions

Status: **product and architecture contract for court filings**

Last updated: 2026-11-25

ClassAct separates writing a filing from filing it:

| Tab | What it is for | Where it lives |
| --- | --- | --- |
| **Documents** | Creating, editing, reviewing and managing documents, and the templates they start from. | `#/c/:campaign/documents`, `screens/documents.js`; the editor in `app.js` and `index.html` |
| **Submissions** | Assembling documents into a filing package and taking it through court and case, documents, court rules, privacy, approval and payment, filing and tracking. | `#/c/:campaign/submissions[/:id[/:step]]`, `screens/submissions.js`, `screens/filing-actions.js`, `lib/filings.js`, `lib/courts.js` |

A submission never edits a document. It refers to documents by id, reads them through the bridge in `app.js` (`documentBridge`), and files each one as its **Review render**: the immutable, revision-bound snapshot Review already produces. To change what is filed, the document is redrafted and moved to Review again in Documents.

## Transition

- Document records keep their storage key (`localStorage.submissions`), shape and ids. Nothing was migrated; every existing document, draft, template and Review render appears in Documents.
- The editor's views (`#submission-draft`, `#submission-review`, `#submission-packet`) and their code are unchanged. Only the navigation around them changed: they are reached from Documents at `#/c/:campaign/documents/:id[/packet]`, and their Back button returns to Documents, or to the submission a document was opened from.
- Old document addresses (`#/c/:campaign/submissions/:document[/packet]`, including the remembered last route) redirect to the same document in Documents.
- Templates are managed in Documents. Settings keeps a pointer.
- A document's own **Mark as ready** in Review sets its `completedAt`, shown as *Ready* in Documents: final and ready to file. Recording an actual filing is done in Submissions.
- Text redacted in a document (Redact, in the document's Review) is taken out of everything Submissions files, whichever redaction setting the document has.

## Documents: In progress, Ready, History and Archive

Documents lists each campaign's documents in four groups, worked out by `documentStage` in `lib/document-archive.js`:

| Group | Holds | Notes |
| --- | --- | --- |
| **In progress** | Documents being drafted or reviewed | Overdue documents first, marked *Overdue*; then by due date. |
| **Ready** | Documents marked as ready in Review (`completedAt`) and not yet filed | |
| **History** | Documents used in a filed submission: one recorded as *Submitted* or *Confirmed* that includes the document | A submission still being prepared, or returned by the court, has not used it yet. A document redrafted (or marked ready again) after it was filed goes back to In progress (or Ready). |
| **Archive** | Documents with `archivedAt` set, by hand (*Move to archive* in a document's menu) or by the archive settings | Collapsed behind *Show archive (n)*. *Restore* clears `archivedAt` and sets `restoredAt`; the document returns to the group it would otherwise be in. Archived documents leave the schedule. |

**Archive settings** (beside History and Archive) are kept on this device in `localStorage['classact.documentArchive']` and apply to every campaign:

- *Move documents in History to the archive*: as soon as they are filed, 30 days, 90 days (the default), 6 months or 1 year after filing, or never. The time is counted from the first filing that used the document, or from when it was last restored from the archive.
- *Delete archived documents*: never (the default), or 30 days, 90 days, 1, 3 or 7 years after archiving. Deleting removes the document, its drafts and its Review renders; each submission keeps the copy it filed (IndexedDB `filedDocuments`), so filing records are not affected. A document in a submission still being prepared is never deleted.

The settings are applied (`applyArchivePolicy`) when the app starts, when Documents is opened and when the settings are saved. Before saving, the dialog says how many of the campaign's documents will move to the archive and names any that will be deleted, and the save button becomes *Save and delete*. Each automatic move or deletion is announced.

## Data

| Record | Storage | Notes |
| --- | --- | --- |
| Submission | `localStorage['classact.filings']`, normalised by `normalizeFiling` | Court, case mode, case, parties, package items, confirmations, waivers, approval, fee, package, status, submission and confirmation records, filed versions, tasks, archive flag, history. |
| Filed copy | IndexedDB `filedDocuments` (database version 4) | The PDF of each document version recorded with a submission (the same file the package held), and its print-ready HTML, redactions taken out, so the record survives later edits or deletion of the document. Copies kept before ClassAct wrote PDFs hold only the HTML. |
| Case (proceeding) | `campaign.proceedings[]` | Case number, court and division, judge, named plaintiffs and defendants, open/closed. A campaign can hold several related cases without being split. |
| Campaign court | `campaign.court_id`, `court_division` (and `court_name`, `court_efiling_url` for another court) | New submissions start with it. Set in the campaign dialog or from a submission. |
| Party role | `participant.party_role`: `proposed_plaintiff` or `plaintiff` | A system key (`lib/fields/schema.js`), not an intake field. Set in Submissions or on a profile in Search. |
| Uploaded attachment | IndexedDB `assets`, with `filingId` | Also listed with the campaign's evidence. |

Case bundles export submissions (option *Submissions*); the campaign's court and cases travel on the campaign record. Deleting a campaign deletes its submissions and their filed copies.

## Courts

`lib/courts.js` lists all 94 U.S. district courts (Bluebook abbreviation, CM/ECF address `https://ecf.<court>.uscourts.gov/`, suggested divisions for many districts, the $405 civil filing fee) and five state systems with a statewide e-filing portal (New York NYSCEF, Texas eFileTexas, Florida Courts E-Filing Portal, Illinois eFileIL; California superior courts use approved providers and have no single link). *Another court* takes a name and an optional http(s) e-filing address.

Each court carries starting formatting rules (Letter paper, at least 12-point type; numbered pleading lines in California; 14-point in the Central District of California). They are checked automatically, and a person always confirms the court's local rules and the judge's standing orders.

## The Submissions list

The list is titled **All Submissions** and groups submissions by case (`groupFilingsByCase` in `lib/filings.js`): one group per case in the campaign's order, headed by its short title (the case's own short title, else "Doe et al. v. Acme", else its number), then **New cases** (filings that open a case, until the case they opened is added to Cases) and **No case chosen**. A submission belongs to a case by its `proceedingId`, as the filing that opened it (`sourceFilingId`), or by its case number (`proceedingForFiling`). Within a group, submissions still being prepared come first, then submitted, then confirmed.

Selecting a case under **Cases** (or *Show only this case* on its group) shows only that case's submissions, titled **Submissions for** its short title and grouped Preparing, Submitted and Confirmed; selecting the case again, or *All Submissions*, shows them all. All Submissions is the default. The selection (`state.submissionsCaseFilter`) lasts while the app is open. *New submission* while a case is selected starts a filing in that case. Archived submissions stay behind *Show archived*, filtered to the selected case.

## The steps

Requirements are built by `buildRequirements(filing, context)` from the filing type, the court system and whether the filing opens a new case. Each requirement is:

- **Automatic** (`kind: 'auto'`): checked by ClassAct from the documents and the submission, or
- **Confirm** (`kind: 'manual'`): confirmed by a person, recorded with their name, the time and an optional note;

and **required** or **recommended**. Its status is `met`, `open`, `attention` (an automatic check found a problem, or a confirmation went out of date) or `waived` (marked not needed, with a reason, by someone, at a time). Some requirements cannot be waived (the court, the main document, attorney approval, the privacy review).

| Step | Automatic | Confirmed by a person |
| --- | --- | --- |
| Court and case | Court chosen; division (recommended where the court has divisions); case number for an existing case; plaintiffs and defendants named | Parties checked against the complaint or the case caption (goes stale if the parties change) |
| Documents | Main document chosen; each document has a version to file (a Review render, with no unresolved tracked changes); each attached file is on this device and is a PDF (one that is not, such as a recording lodged with the clerk, can be marked not needed); new case: civil cover sheet (required in federal court), a proposed summons per defendant; motions and stipulations: proposed order (recommended); fee waiver: the application | — |
| Court rules | Per authored document: page size and orientation, body type size, page numbers, numbered lines where required, court heading or caption, case number in the document, signature block | Local rules and standing orders checked |
| Privacy and redaction | Per authored document: a scan for Social Security and taxpayer numbers, financial-account and card numbers, and full dates of birth (Fed. R. Civ. P. 5.2), on the text with its redactions taken out | Every document and attachment reviewed for personal identifiers; sealed or confidential material handled (recommended) |
| Approval and payment | — | Attorney approval, bound to the package fingerprint (goes stale if any document's version changes); signatures; filing fee arranged (or no fee due, or a fee waiver) |
| File | Package prepared for the current versions | — |
| Track | — | Status updates, confirmation, follow-up actions |

New cases opened in federal court suggest the 90-day service deadline of Fed. R. Civ. P. 4(m) once the filing is confirmed. Proposed summonses are drafted as documents in Documents (following form AO 440 in federal court) for each defendant without one.

Plaintiffs: a new case suggests the campaign's proposed plaintiffs; a filing in an existing case uses that case's actual named parties, and editing them updates the case (and other submissions still being prepared in it).

## Status

| Stored status | Shown as | How it changes |
| --- | --- | --- |
| `preparing` | *Preparing*, or *Ready to file* when every required item before filing is done (derived, never stored) | New submission; *Reopen preparation*. |
| `submitted` | *Submitted* | Only by **Record submission**: date and time, method, who, note. Freezes a copy of each document version. Downloading the package or opening the court's site never sets it. |
| `confirmed` | *Confirmed* | Only by **Record confirmation**: filed date, case number, docket entry (ECF No.), receipt or NEF number. For a new case it can add the case to the campaign and mark the named plaintiffs as Plaintiffs. |
| `rejected` | *Returned by court* | **Returned by court**, with what the court said; the submission goes back into preparation. |

Archiving (`archivedAt`) is separate from status: archived submissions leave the active list and the schedule, and keep their records, filed copies and history. While submitted or confirmed, the package and checklist are fixed; tracking stays editable. Every change worth knowing is appended to the submission's history.

## The filing package

The package holds what the person filing uploads, and nothing the court does not need. **Download package** builds a ZIP (`lib/zip.js`, stored entries) containing:

- `NN-<name>.pdf` for each authored document, numbered in filing order (main document first): its Review render written as a PDF by ClassAct (see [Filing PDFs](#filing-pdfs)), with every redaction taken out;
- `NN-<name>.<ext>` for each attached file, byte for byte. Attachments should be PDFs: the Documents step flags any that are not;
- `00-filing-instructions-not-for-filing.html`: a sheet for the person filing, which is **not filed**. It is a web page rather than a PDF so it cannot be mistaken for, or uploaded as, a court document. It gives the court, division and e-filing link; the case (or that the filing opens one) and judge; the filing type; the signing attorney (from the approval); the filing fee and how it is paid; the due date; for a new case, the plaintiffs and defendants to enter when opening it; then each file in upload order with how to upload it (*Main document*, or *Attachment* with a CM/ECF-style category such as Exhibit, Civil Cover Sheet, Summons or Proposed Order), a description, pages and size, and notes on anything to fix (a file that is not a PDF, one over 10 MB, characters or pictures that could not be included, a typeface shown in a substitute). If required items are still open, or parts are missing, it says so at the top. It ends with what to do after filing.

ClassAct's own records stay in the submission and are not in the package: the readiness count, the reasons items were marked not needed, approval timestamps and history. The earlier `manifest.json` (a machine-readable copy of the index) was removed: no court accepts it, nothing read it, and the submission record already holds the same information.

Each document also has a **PDF** button in the File step that downloads the same file on its own.

## Filing PDFs

`lib/pdf` writes the documents' PDFs in the browser, from the pages Review shows:

1. `app.js` (`documentPdf`) builds the version's print page (Review's sheets with redactions taken out and pictures embedded, as Review's Export prints it) and renders it in a hidden frame with the editor's CSS (`lib/pdf/render.js`), light theme, at 100%.
2. `lib/pdf/capture.js` reads the laid-out sheets: every word where the browser placed it, with its font, size, colour and letter-spacing; backgrounds and borders as rectangles (redaction bars, table rules, the pleading-line rule, signature lines); pictures as JPEGs; underlines and strike-throughs; list numbers and bullets; and text the CSS generates (`::before`/`::after`, such as a caption's “)”), turned into real text first. Text inside a redaction is never read. Nothing is laid out again, so line and page breaks are those of the reviewed pages. A sheet Review made taller than a page (a paragraph, table or quotation longer than a page) is split as the editor counts pages: inside the page margins, between lines rather than through one, with the running header, footer, page number and numbered lines on every page and its footnotes at the foot of the last (`paginateSheet`). Review and its print output show such a sheet as one long sheet without those margins. If the split needs more pages than the page numbers allow for (Review cannot start the next block on the same page as the end of a long one, so it begins a new page), or a sheet's text ran over, the PDF is still complete and the problem is reported.
3. `lib/pdf/writer.js` writes the PDF with [pdf-lib](https://pdf-lib.js.org/): each line's words start where they were laid out, with the font's kerning, and the line is scaled to its measured width.

What courts ask of an e-filed PDF, and what these files are:

| Requirement | These PDFs |
| --- | --- |
| PDF, converted from the word processor rather than scanned, text-searchable (federal CM/ECF procedures; required by NYSCEF, eFileTexas, Florida's Portal, the Ninth Circuit and many districts) | Real text with a Unicode map, so it can be searched and copied with its spaces |
| Fonts embedded | Every font is embedded as a subset: ClassAct Print Serif, Sans and Mono (`lib/pdf/fonts`), renamed subsets of the Liberation fonts under the SIL Open Font License, metric-compatible with Times New Roman, Arial and Courier New |
| PDF/A (required by NYSCEF and Florida; accepted elsewhere) | PDF/A-2b: XMP metadata matching the document information, an sRGB output intent (`lib/pdf/srgb-icc.js`), a file identifier, no transparency |
| No passwords, security restrictions, JavaScript, embedded files, form fields or links | None are written |
| 8½ × 11 in pages | The document's page size (Letter unless it was drafted on Legal or A4) |
| Under the court's size limit (10–75 MB, per court) | A text page is a few kilobytes; pictures are JPEGs at up to 300 dpi; the instruction sheet warns over 10 MB |

The same document version always gives the same file: its dates come from the Review render and its identifier from the render's id. The filed copy kept when a submission is recorded is therefore the file that was uploaded.

Limitations: typefaces other than Times New Roman, Arial and Courier New are shown in the metric-compatible substitute (the same breaks, a different letterform) and reported; characters outside Latin, Greek, Cyrillic and common symbols are left out and reported; the PDFs are not tagged for accessibility (PDF/UA); and PDF/A conformance is checked by the tests' own assertions, not yet by a PDF/A validator such as veraPDF.

## Schedule, search and overview

- Schedule (agenda, calendar and timeline) shows a submission's filing deadline until it is submitted, and its dated follow-up actions. Document due dates remain as before, labelled *Document*.
- Search lists documents and submissions as separate types. A participant's profile shows and sets their role in the case.
- Overview counts submissions by status (before the first, the campaign's documents and how many are *Ready*); Campaigns counts active submissions.

## Limitations and pending decisions

- Formatting rules are a starting set, not each court's local rules. Court and form web addresses were not reachable from the environment this was built in and should be confirmed.
- Automatic checks read the canonical document content and root settings; they cannot judge legal sufficiency, and the privacy scan cannot recognise names of minors or other identifiers that are not numbers or dates.
- No electronic filing or docket retrieval. Filing stays external until a filing integration is chosen.
- Attorney approval and confirmations record a typed name; ClassAct has no user accounts or signature authority.
- Pending: whether to import confirmations from CourtListener/RECAP dockets; whether courts' local rules should be maintained as data; whether filed copies should include attachments' bytes rather than references; whether to offer proposed orders in Word format as well, which some judges ask to be emailed to chambers.

## Tests

- `npm run test:filings`: courts, the requirement engine, privacy scan, statuses, deadlines, the package's files and instruction sheet, routes and the ZIP writer (part of `npm test`).
- `npm run test:filing-pdf`: font matching, the sRGB profile, and the PDF writer: searchable text, embedded subset fonts, PDF/A-2b metadata, characters no font has, fitted widths and identical output for the same version (part of `npm test`).
- `npm run test:filing-pdf-browser`: a pleading with numbered lines, a footnote, a list, a table, a picture and a redaction, written as a PDF from its submission and checked page by page against Review (dev server first).
- `npm run test:submissions-browser`: the whole journey in Chromium against the dev server (`npm run dev -- --host 127.0.0.1` first).
- `npm run test:document-archive`: Documents' groups, the archive settings and policy, and Submissions grouped by case (part of `npm test`).
- `npm run test:archive-cases-browser`: Documents' groups, moving to and restoring from the archive, the archive settings dialog, Submissions by case with a case selected and unselected, and a stat saved from Explore listing its linked participant filings with names (starts its own server).
- The existing editor browser checks (`test:ribbon-review-browser`, `test:editor-tools-browser`, `test:sections-browser`, `test:stokes-browser`, `test:recap-browser`) run the unchanged editor from Documents.
