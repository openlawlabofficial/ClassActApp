/**
 * Help, shown in a side drawer so people keep their place. The CSV column
 * tables are generated from DATA_TYPES, so they always match the importer.
 */
import { html, nothing } from 'lit-html';
import { DATA_TYPES } from '../lib/state.js';
import { openDialog, dialogHeader } from '../lib/ui/dialog.js';

const TEMPLATES = { campaigns: 'templates/campaigns.csv', participantFilings: 'templates/participants.csv' };

const EXAMPLES = {
  title: 'Overtime Denial Investigation',
  description: 'Investigation into unpaid overtime at regional warehouses.',
  policy_or_practice: 'Automatic clock-out at 40 hours',
  ideal_harm_summary: 'Employees worked unpaid hours after clock-out.',
  ideal_legal_status: 'Preliminary investigation',
  ideal_harm_timeframe: 'January 2023 – December 2024',
  ideal_relief: 'Back pay and accurate timekeeping',
  ideal_protected_classes: 'age; national_origin',
  important_harm_summary: 'Forced to work off the clock in peak season.',
  case_type: 'Wage and hour',
  full_legal_name: 'Jane Doe',
  age: '35',
  occupation: 'Warehouse associate',
  national_origin: 'United States',
  full_address: '123 Main St, City, ST 12345',
  email: 'jane@example.com',
  protected_classes: 'age; sex',
  selected_policies_or_practices: 'Overtime policy',
  relationship_to_harm: 'Directly affected',
  relief_sought: 'Back pay',
  date_or_timeframe_of_harm: 'January 2024',
  what_happened: 'Required to work unpaid overtime.',
  responses: 'I was also clocked out early…',
  created_at: '2026-01-15T10:00:00Z',
  updated_at: '2026-01-16T09:30:00Z',
  submission_type_id: 'motion',
  status: 'draft',
  source: 'join-form',
  parent_submission_id: '(blank)',
  id: '(blank to generate)',
  campaign_id: '(chosen when importing)',
};

function csvTable(key, type) {
  const columns = [
    ...type.required.map((name) => ({ name, required: true })),
    ...type.optional.map((name) => ({ name, required: false })),
  ];
  return html`
    <section class="help__subsection" aria-labelledby=${`help-csv-${key}`}>
      <h4 id=${`help-csv-${key}`}>${type.label}</h4>
      ${TEMPLATES[key] ? html`<p><a href=${TEMPLATES[key]} download>Download the ${TEMPLATES[key].split('/').pop()} template</a></p>` : nothing}
      <div class="table-scroll">
        <table class="table help__table">
          <thead><tr><th scope="col">Column</th><th scope="col">Required</th><th scope="col">Example</th></tr></thead>
          <tbody>
            ${columns.map((column) => html`
              <tr>
                <td><code>${column.name}</code></td>
                <td>${column.required ? 'Yes' : 'No'}</td>
                <td>${EXAMPLES[column.name] || ''}</td>
              </tr>
            `)}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

const SECTIONS = [
  {
    id: 'getting-started',
    title: 'Getting started',
    body: () => html`
      <ol class="help__steps">
        <li><strong>Create or import a campaign.</strong> A campaign holds its participants, evidence, documents, submissions and deadlines, and the cases it involves.</li>
        <li><strong>Import participants</strong> from a CSV file using <em>Import</em> in the top bar.</li>
        <li><strong>Upload evidence</strong> on the campaign overview. Files named after a participant are filed with them automatically.</li>
        <li><strong>Add deadlines</strong> on the Schedule so nothing is missed.</li>
        <li><strong>Draft documents</strong> in <em>Documents</em> from a template, a filed precedent or a blank page.</li>
        <li><strong>Prepare submissions</strong> in <em>Submissions</em>: assemble documents into a filing package, check it, file it with the court and track it.</li>
      </ol>
      <p>Everything is stored in this browser. Export a case bundle to back up a campaign or move it to another device.</p>
    `,
  },
  {
    id: 'csv-formats',
    title: 'CSV formats',
    body: () => html`
      <p>Keep the header row and column names exactly as shown; columns can be in any order.
        Each row is one record. Leave <code>id</code> empty and ClassAct creates one; an ID that already exists is rejected
        rather than overwritten. The campaign for participants and responses is chosen when you import, so no
        <code>campaign_id</code> column is needed.</p>
      <p>Columns marked <strong>Required</strong> must be present and filled in on every row. Every other listed column is
        optional: include it if you have it, or leave it out or blank.</p>
      <p>You can also add your own columns beyond those listed, as long as every required column is completed. ClassAct
        incorporates them automatically as fields of the campaign: their type — number, amount, percentage, duration,
        category, yes/no, date, date range or text — is recognised from the column name and values, kept for later
        imports into the same campaign, and used in participant profiles, Search and Data. Partial dates such as
        <code>2024-02</code> stay partial. Change a type or choose which fields lead each profile with
        <strong>Arrange fields</strong> on any participant.</p>
      ${Object.entries(DATA_TYPES).map(([key, type]) => csvTable(key, type))}
    `,
  },
  {
    id: 'evidence',
    title: 'Evidence files',
    body: () => html`
      <p>Upload evidence on a campaign’s overview, or drop files onto the participants list. Name each file
        <code>participant__title.ext</code> to file it automatically:</p>
      <ul>
        <li><code>Sample Participant 01__pay stub.pdf</code> is filed with Sample Participant 01 as “Pay stub”.</li>
        <li>A participant ID works too: <code>sample-participant-001__contract.pdf</code>.</li>
        <li>Names match without regard to case, spaces, hyphens or underscores.</li>
        <li>Start with <code>general__</code>, <code>unassigned__</code> or <code>0__</code> for files that belong to the whole campaign.</li>
      </ul>
    `,
  },
  {
    id: 'documents',
    title: 'Documents',
    body: () => html`
      <p>Documents is where filings are written. Start one with <em>New document</em>, then begin from a template, a filing
        found on RECAP or a blank page. Write in Document view, arrange fields and blocks in Structure view, and move the
        document to <em>Review</em> to comment, track changes and export.</p>
      <ul>
        <li>The <strong>Review render</strong> is the version a submission files. Redraft to change it, then move it to Review again.</li>
        <li>Documents are listed <strong>In progress</strong> (being drafted or reviewed, overdue first), <strong>Ready</strong>,
          <strong>History</strong> and <strong>Archive</strong>.</li>
        <li><strong>Mark as ready</strong>, in Review, records that a document is final and ready to file. It shows as <em>Ready</em>;
          filing it is recorded in Submissions.</li>
        <li><strong>History</strong> holds documents used in a filed submission (one recorded as submitted or confirmed). A document
          redrafted after it was filed goes back to In progress.</li>
        <li><strong>Archive settings</strong>, beside History, say when documents in History move to the archive (as soon as they are
          filed, after 30 days to a year, or never) and whether archived documents are deleted, and when. Any document can also be
          moved to the archive from its menu, and restored. A submission keeps the copy it filed, so deleting a document never
          loses a filing record, and a document in a submission still being prepared is never deleted.</li>
        <li><strong>Redact</strong>, in Review, marks text on the pages that will be filed. <strong>Layout-preserving</strong> uses a
          black rectangle the width of the selected text on each line. <strong>Enhanced privacy</strong> uses a fixed-size rectangle
          and lets the text reflow. Choose it only where changes to layout are permitted. You can remove marked text at export
          or filing, or from the draft when you leave Redaction. Redacted PDF and XML exports are rebuilt and checked before
          download.</li>
        <li><strong>Templates</strong> are listed under the documents and shared by every campaign.</li>
        <li><strong>Start a submission with it</strong>, in a document’s menu, opens a submission with that document as its main document.</li>
      </ul>
    `,
  },
  {
    id: 'submissions',
    title: 'Submissions',
    body: () => html`
      <p>A submission prepares one court filing from your documents and tracks it once filed. Its steps are:</p>
      <ol class="help__steps">
        <li><strong>Court and case:</strong> the court and division (the campaign’s court by default), the filing type, whether it
          opens a new case or is filed in one of the campaign’s cases, and the parties. A new case suggests the campaign’s
          proposed plaintiffs; an existing case keeps its named parties.</li>
        <li><strong>Documents:</strong> the main document and anything filed with it: cover sheet, proposed summonses, declarations,
          exhibits, proposed orders and a fee-waiver application where needed.</li>
        <li><strong>Court rules:</strong> automatic checks of page size, type size, page and line numbering, caption and signature,
          and a confirmation that the local rules were checked.</li>
        <li><strong>Privacy and redaction:</strong> a scan for Social Security, account and card numbers and full birth dates, and a
          review by a person. Text redacted in a document is left out of the scan and taken out of the package.</li>
        <li><strong>Approval and payment:</strong> attorney approval (bound to the versions approved), signatures and the filing fee.</li>
        <li><strong>File:</strong> download the package (each document as a text-searchable PDF in filing order, the attached files, and
          instructions for the person filing, which are not filed), open the court’s e-filing site and upload the PDFs there, then
          record the submission.</li>
        <li><strong>Track:</strong> record the court’s confirmation, docket entry and case number, follow-up deadlines and history.</li>
      </ol>
      <p><span aria-hidden="true">⚡</span> <em>Automatic</em> items are checked by ClassAct; <em>Confirm</em> items are confirmed by a
        person, with their name and the time. Anything can be marked not needed, with a reason. Opening the court’s site never
        records a filing: a submission is <em>Submitted</em> only when you record it, and <em>Confirmed</em> only when the court’s
        confirmation is recorded. Archive finished submissions to keep them out of the way; their records are kept.</p>
      <p><em>All Submissions</em> groups submissions by case, then new cases and filings with no case. Select a case under
        <em>Cases</em> to see only its submissions (<em>Submissions for</em> its short title); select it again, or <em>All
        Submissions</em>, to see them all. <em>New submission</em> while a case is selected starts a filing in that case.</p>
      <p>Participants’ roles (<em>Proposed plaintiff</em>, <em>Plaintiff</em>) are set in Submissions or on a participant’s profile in Search.</p>
    `,
  },
  {
    id: 'schedule',
    title: 'Schedule and deadlines',
    body: () => html`
      <p>The schedule lists deadlines, documents with a due date, and submissions’ filing deadlines and dated follow-up actions. Use <em>Agenda</em> for a list, <em>Timeline</em>
        for a visual overview and <em>Calendar</em> for a month view.</p>
      <ul>
        <li><strong>Due soon</strong> highlights a deadline from the warning window you choose, one week before by default.</li>
        <li><strong>Hard deadline</strong> marks dates that can’t move, such as court-ordered filings.</li>
        <li>In the calendar, arrow keys move between days, Page Up and Page Down change month, and Home and End jump within a week.</li>
      </ul>
    `,
  },
  {
    id: 'bundles',
    title: 'Case bundles',
    body: () => html`
      <p>A case bundle is a JSON file holding one campaign and, if you choose, its participants, join responses, evidence
        file list, documents, review renders, submissions and deadlines. The campaign’s court and cases are always included.
        Export one from a campaign’s menu (<em>Export bundle…</em>) and restore it with <em>Import</em>. Evidence files
        themselves are not included, only their names and assignments. Records whose IDs already exist are updated;
        duplicate documents, submissions and deadlines are skipped.</p>
    `,
  },
  {
    id: 'courtlistener',
    title: 'CourtListener',
    body: () => html`
      <p>Searching CourtListener’s RECAP archive for precedent filings needs a free CourtListener account.
        <a href="https://www.courtlistener.com/register/" target="_blank" rel="noopener noreferrer">Register</a>, then copy your
        <a href="https://www.courtlistener.com/profile/api-token/" target="_blank" rel="noopener noreferrer">API token</a>
        into <a href="#/settings">Settings</a>. A token allows about five searches a minute.</p>
    `,
  },
];

/** Opens the help drawer, optionally scrolled to a section. */
export function openHelpDrawer(sectionId) {
  const dialog = openDialog({
    size: 'md',
    className: 'drawer help',
    content: (dialogRef) => html`
      ${dialogHeader(dialogRef, { title: 'Help', closeLabel: 'Close help' })}
      <div class="dialog__body help__body">
        <nav class="help__toc" aria-label="Help topics">
          ${SECTIONS.map((section) => html`<a href=${`#help-${section.id}`} @click=${(event) => {
            event.preventDefault();
            dialogRef.element.querySelector(`#help-${section.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}>${section.title}</a>`)}
        </nav>
        ${SECTIONS.map((section) => html`
          <section class="help__section" id=${`help-${section.id}`} aria-labelledby=${`help-${section.id}-title`}>
            <h3 id=${`help-${section.id}-title`}>${section.title}</h3>
            ${section.body()}
          </section>
        `)}
      </div>
    `,
  });
  dialog.element.addEventListener('click', (event) => {
    if (event.target.closest('a[href^="#/"]')) dialog.close();
  });
  if (sectionId) {
    requestAnimationFrame(() => dialog.element.querySelector(`#help-${sectionId}`)?.scrollIntoView({ block: 'start' }));
  }
  return dialog;
}
