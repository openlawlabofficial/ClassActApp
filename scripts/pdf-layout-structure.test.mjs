import assert from 'node:assert/strict';
import { alignmentOf, layoutPagesToTiptapDocument, splitIntoColumns } from '../lib/pdf-layout-structure.js';
// Grouped fields (one value printed over several lines) read as one value,
// exactly as the structure view shows them.
import { fieldValues } from '../lib/document-fields.js';

const PAGE_WIDTH = 612;
const nodeText = (node) => node?.type === 'text' ? (node.text || '') : (node?.type === 'hardBreak' ? '\n' : (node?.content || []).map(nodeText).join(''));

// Real pleading-paper geometry, taken from the coordinates pdf.js actually
// reports for a filing laid out this way: a centred court heading, a genuine
// two-column caption with a ')' rule between the columns, indented body
// paragraphs separated by a real vertical gap, and a right-side signature.
function line(text, left, top, { width = null, fontSize = 12, bold = false, italic = false, runs = null } = {}) {
  const resolvedRuns = runs || [{ text, left, right: left + (width ?? text.length * 6) }];
  return {
    text,
    left,
    right: Math.max(...resolvedRuns.map((run) => run.right)),
    top,
    fontSize,
    bold,
    italic,
    runs: resolvedRuns,
  };
}

function captionRow(leftText, rightText, top) {
  const runs = [{ text: leftText, left: 90, right: 90 + leftText.length * 7 }, { text: ')', left: 300, right: 304 }];
  if (rightText) runs.push({ text: rightText, left: 320, right: 320 + rightText.length * 6 });
  return {
    text: [leftText, ')', rightText].filter(Boolean).join(' '),
    left: 90,
    right: Math.max(...runs.map((r) => r.right)),
    top,
    fontSize: 12,
    bold: false,
    italic: false,
    runs,
  };
}

// alignmentOf: a line centred on the page is centred; an indented first line
// of body text is NOT, even though its midpoint also lands near the middle.
// That false positive is real and measured — an indent of 36pt puts a body
// line within 0.044 of centre — which is why the tolerance is tight.
{
  assert.equal(alignmentOf(line('UNITED STATES DISTRICT COURT', 196, 700, { width: 199 }), PAGE_WIDTH), 'center');
  assert.equal(alignmentOf(line('Comes now the United States and pursuant to', 126, 540, { width: 306 }), PAGE_WIDTH), null);
  assert.equal(alignmentOf(line('Respectfully submitted,', 330, 400, { width: 124 }), PAGE_WIDTH), 'right');
  assert.equal(alignmentOf(line('Rule 48(a) of the Federal Rules,', 90, 524, { width: 290 }), PAGE_WIDTH), null);
}

// splitIntoColumns: a caption row splits at its real column boundaries, from
// the coordinates — not by splitting the flattened string on a ')' that may
// appear once, twice, or not at all. The narrow rule-to-column gap (16pt at
// 12pt type) is why the threshold can't be set at a comfortable 1.8x.
{
  assert.deepEqual(
    splitIntoColumns(captionRow('UNITED STATES OF AMERICA', 'Case No. CR 05-00022', 650)),
    ['UNITED STATES OF AMERICA', ')', 'Case No. CR 05-00022'],
  );
  // An ordinary sentence is one column, however many words it has.
  const sentence = line('The motion should be granted for the reasons stated.', 90, 500, {
    runs: [
      { text: 'The motion should be', left: 90, right: 200 },
      { text: 'granted for the reasons stated.', left: 204, right: 380 },
    ],
  });
  assert.deepEqual(splitIntoColumns(sentence), ['The motion should be granted for the reasons stated.']);
}

// End to end over one page of real pleading geometry.
{
  const page = {
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('UNITED STATES DISTRICT COURT', 196, 700, { width: 199 }),
      line('FOR THE NORTHERN MARIANA ISLANDS', 178, 684, { width: 237 }),
      captionRow('UNITED STATES OF AMERICA', 'Case No. CR 05-00022', 650),
      captionRow('Plaintiff,', '', 634),
      captionRow('v.', "GOVERNMENT'S MOTION TO", 618),
      captionRow('DAI, XIAOJUN,', 'DISMISS INDICTMENT', 602),
      captionRow('Defendant.', '', 586),
      line('Comes now the United States of America and pursuant to', 126, 540, { width: 306 }),
      line('Rule 48(a) of the Federal Rules of Criminal Procedure,', 90, 524, { width: 290 }),
      line('respectfully seeks leave of this Court.', 90, 508, { width: 199 }),
      line('The available evidence is no longer sufficient to proceed', 126, 468, { width: 299 }),
      line('to trial in this matter.', 90, 452, { width: 108 }),
      line('Respectfully submitted,', 330, 400, { width: 124 }),
      line('LEONARDO M. RAPADAS', 330, 368, { width: 148, bold: true }),
      line('United States Attorney', 330, 352, { width: 120 }),
    ],
  };

  const doc = layoutPagesToTiptapDocument([page]);
  // Six real top-level blocks: the court heading and caption grouped into
  // their own structural nodes (lib/tiptap-document.js's courtHeading/
  // captionBlock), the body's two paragraphs, and the closing/signature
  // split into their own nodes too -- not one flat list of twelve
  // independently-margined lines.
  assert.deepEqual(doc.content.map((node) => node.type), [
    'courtHeading', 'captionBlock', 'paragraph', 'paragraph', 'closingBlock', 'signatureBlock',
  ]);

  // The court heading keeps its two lines as two centred lines, not one
  // run-on paragraph.
  const [courtHeading, captionBlock, body1, body2, closingBlock, signatureBlock] = doc.content;
  assert.equal(nodeText(courtHeading.content[0]), 'UNITED STATES DISTRICT COURT');
  assert.equal(nodeText(courtHeading.content[1]), 'FOR THE NORTHERN MARIANA ISLANDS');
  assert.equal(courtHeading.content[0].attrs.textAlign, 'center');

  // The caption is five real split lines -- one per row, each keeping its
  // own left/rule/right segments at their real positions -- NOT a table:
  // the source page has no grid, no header row and no cell borders, so this
  // must not claim table semantics (borders, cell selection, row/column
  // resize) it never actually had.
  const segmentText = (splitLineNode) => splitLineNode.content.map((segment) => segment.type === 'structuralElement' ? ')' : nodeText(segment));
  assert.ok(captionBlock.content.slice(0, -1).every((node) => node.type === 'splitLine'));
  assert.equal(captionBlock.content.at(-1).attrs.structuralRole, 'caption-rule');
  assert.deepEqual(segmentText(captionBlock.content[0]), ['UNITED STATES OF AMERICA', ')', 'Case No. CR 05-00022']);
  assert.deepEqual(segmentText(captionBlock.content[1]), ['Plaintiff,', ')']);
  // Each title line stays on its own row, as printed; the lines form one
  // documentTitle field group (see fieldValues below).
  assert.deepEqual(segmentText(captionBlock.content[2]), ['v.', ')', "GOVERNMENT'S MOTION TO"]);
  assert.deepEqual(segmentText(captionBlock.content[3]), ['DAI, XIAOJUN,', ')', 'DISMISS INDICTMENT']);
  assert.deepEqual(segmentText(captionBlock.content[4]), ['Defendant.', ')']);
  // Every segment after the first carries a real positional gap, measured
  // from the segment before it, so it lands close to its original x -- not
  // flattened onto array index the way a table's cells would be. The first
  // segment's gap is measured from the page's own body margin (not the raw
  // page edge), which here is the same x the caption's left column already
  // starts at, so it comes out flush (0) rather than double-indented.
  assert.equal(captionBlock.content[0].content[0].attrs.gap, 0);
  assert.ok(captionBlock.content[0].content[1].attrs.gap > 0);
  assert.ok(captionBlock.content[0].content[2].attrs.gap > 0);
  // The case number and document title are read straight off the caption's
  // own rows, not duplicated as separately maintained text.
  assert.equal(captionBlock.attrs.caseNumber, 'Case No. CR 05-00022');
  assert.equal(captionBlock.attrs.documentTitle, "GOVERNMENT'S MOTION TO DISMISS INDICTMENT");

  // Body wraps into two paragraphs, split at the real vertical gap (40pt
  // against a prevailing 16pt line spacing) rather than at a blank line that
  // never existed in the source.
  assert.match(body1.content[0].text, /^Comes now the United States.*this Court\.$/);
  assert.match(body2.content[0].text, /^The available evidence.*this matter\.$/);

  // "Respectfully submitted," becomes its own closing block, separate from
  // the signature that follows it.
  assert.equal(nodeText(closingBlock.content[0]), 'Respectfully submitted,');

  // The signature block keeps the signer's name bold, reads it and the
  // title into the node's own fields, and doesn't lose the plain line's
  // own (unbolded) formatting underneath it.
  assert.equal(nodeText(signatureBlock.content[0]), 'LEONARDO M. RAPADAS');
  assert.deepEqual(signatureBlock.content[0].content[0].content[0].marks, [{ type: 'bold' }]);
  assert.equal(signatureBlock.content[1].content[0].content[0].marks, undefined);
  assert.equal(signatureBlock.attrs.signerName, 'LEONARDO M. RAPADAS');
  assert.equal(signatureBlock.attrs.signerTitle, 'United States Attorney');
  assert.deepEqual(fieldValues(courtHeading), [
    ['courtName', 'UNITED STATES DISTRICT COURT'],
    ['courtDivision', 'FOR THE NORTHERN MARIANA ISLANDS'],
  ]);
  assert.deepEqual(fieldValues(captionBlock), [
    ['partyName', 'UNITED STATES OF AMERICA'],
    ['caseNumber', 'CR 05-00022'],
    ['partyRole', 'Plaintiff'],
    ['documentTitle', "GOVERNMENT'S MOTION TO\nDISMISS INDICTMENT"],
    ['partyName', 'DAI, XIAOJUN'],
    ['partyRole', 'Defendant'],
  ]);
  assert.deepEqual(fieldValues(signatureBlock), [
    ['signerName', 'LEONARDO M. RAPADAS'],
    ['signerTitle', 'United States Attorney'],
  ]);
}

// Pleading paper's margin line count arrives as the first RUN of each line
// (extraction clusters everything on the same baseline together), set left of
// the body text and repeating down the page. It is dropped by position and
// repetition, not by a regex over the flattened text.
function gutterLine(number, text, top) {
  const runs = [
    { text: String(number), left: 60, right: 66 },
    { text, left: 90, right: 90 + text.length * 6 },
  ];
  return {
    text: `${number} ${text}`,
    left: 60,
    right: runs[1].right,
    top,
    fontSize: 12,
    bold: false,
    italic: false,
    runs,
  };
}
{
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      gutterLine(1, 'The first line of the motion body text.', 700),
      gutterLine(2, 'The second line of the motion body text.', 684),
      gutterLine(3, 'The third line of the motion body text.', 668),
      gutterLine(4, 'The fourth line of the motion body text.', 652),
    ],
  }]);
  const text = doc.content.map((node) => node.content?.[0]?.text || '').join(' ');
  assert.doesNotMatch(text, /\d/, 'gutter line numbers should be gone entirely');
  assert.match(text, /first line of the motion body text/);
  assert.match(text, /fourth line of the motion body text/);
}

// Real text-layer pleading paper (C.D. Cal. declaration): most margin numbers
// arrive as their own one-run lines because the body text sits on a slightly
// different baseline, and only a few lead a line of text. All of them share
// one right-aligned column and must go; a centred page number must stay.
{
  const gutterOnly = (number, top) => {
    const left = number > 9 ? 54 : 60;
    return line(String(number), left, top, { runs: [{ text: String(number), left, right: 66 }] });
  };
  const bodyLine = (text, top) => line(text, 90, top, { width: 300, runs: [{ text, left: 90, right: 390 }] });
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      bodyLine('I am counsel of record for the plaintiffs here.', 700),
      gutterOnly(7, 690),
      bodyLine('I submit this declaration in support of approval.', 676),
      gutterOnly(8, 666),
      gutterLine(9, 'The settlement was reached after mediation.', 652),
      gutterOnly(10, 640),
      bodyLine('No class member has objected to the fee request.', 628),
      line('3', 300, 40, { runs: [{ text: '3', left: 300, right: 306 }] }),
    ],
  }]);
  const blocks = doc.content.map((node) => nodeText(node));
  assert.ok(blocks.every((text) => !/^(?:7|8|9|10)\b/.test(text) && !/\b(?:7|8|10)$/.test(text)), `margin numbers survived: ${JSON.stringify(blocks)}`);
  assert.match(blocks.join(' '), /settlement was reached after mediation/);
  // The centred page number is not part of the gutter column. It is page
  // furniture: recorded for the template's page numbering, not kept as text.
  assert.ok(!blocks.includes('3'));
  assert.deepEqual(doc.sourceLayout.pageNumbers, [{ page: 1, text: '3' }]);
  assert.equal(doc.sourceLayout.pageNumberPosition, 'bottom-center');
}

// A genuinely numbered paragraph must survive: it is not a bare number set
// left of the body, and the shape does not repeat down the page.
{
  const numbered = (text, top) => line(text, 90, top, { width: 300, runs: [{ text, left: 90, right: 390 }] });
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      numbered('1. Plaintiff realleges each allegation above.', 700),
      numbered('2. Defendant is a Delaware corporation.', 660),
      numbered('3. Venue is proper in this District.', 620),
    ],
  }]);
  const text = doc.content.map((node) => node.content?.[0]?.text || '').join(' ');
  assert.match(text, /1\. Plaintiff realleges/);
  assert.match(text, /3\. Venue is proper/);
}

// Regression (real filing: a declaration with a centred all-caps running
// footer on every page). A later page's footer is not the court heading, and
// when it trails a signature cue it must not have inline fields written
// straight into a block-only node -- that produced "Invalid content for node
// courtHeading" and failed the whole RECAP import.
{
  const centred = (text, top) => {
    const width = text.length * 6;
    const left = (PAGE_WIDTH - width) / 2;
    return line(text, left, top, { width, runs: [{ text, left, right: left + width }] });
  };
  const body = (text, top) => line(text, 90, top, { width: 420, runs: [{ text, left: 90, right: 510 }] });
  const footer = 'SUPP. DECL. OF JANE DOE ISO PLAINTIFFS RESPONSE';
  const doc = layoutPagesToTiptapDocument([
    { width: PAGE_WIDTH, height: 792, lines: [
      centred('UNITED STATES DISTRICT COURT', 720),
      body('I, Jane Doe, declare as follows under penalty of perjury.', 600),
      centred(footer, 60),
    ] },
    { width: PAGE_WIDTH, height: 792, lines: [
      body('I declare the foregoing is true and correct.', 700),
      body('/s/ Jane Doe', 600),
      centred(footer, 60),
    ] },
  ]);
  const courtHeadings = [];
  const inlineTypes = new Set(['text', 'hardBreak', 'documentField']);
  const visit = (node) => {
    if (node.type === 'courtHeading') courtHeadings.push(node);
    if (['courtHeading', 'signatureBlock', 'closingBlock', 'approvalBlock'].includes(node.type)) {
      (node.content || []).forEach((child) => assert.ok(!inlineTypes.has(child.type), `${node.type} must hold blocks, found inline ${child.type}`));
    }
    (node.content || []).forEach(visit);
  };
  visit(doc);
  assert.equal(courtHeadings.length, 1, 'only the first page names the court');
  assert.equal(nodeText(courtHeadings[0]), 'UNITED STATES DISTRICT COURT');
  // The running footer repeats on every page: it becomes the template's own
  // footer rather than body text repeated mid-document.
  assert.doesNotMatch(nodeText(doc), /SUPP\. DECL\. OF JANE DOE/);
  assert.equal(doc.sourceLayout.footerText, footer);
}

// A page with no text layer at all (a pure image scan) yields nothing, so the
// caller can fall back to a text-based path rather than getting an empty doc.
assert.equal(layoutPagesToTiptapDocument([{ width: PAGE_WIDTH, height: 792, lines: [] }]), null);
assert.equal(layoutPagesToTiptapDocument([]), null);
assert.equal(layoutPagesToTiptapDocument(undefined), null);

// Regression: OCR geometry can put two pieces of one attorney-title line in
// separate x-positioned runs and can merge a clerk-stamp fragment onto an
// address line.  Neither condition ends the letterhead.  In particular, the
// terminating "Attorneys for ..." line must become Representation rather
// than triggering a bogus Signature that consumes the entire filing.
{
  const splitLetterheadLine = (leftText, rightText, top) => line(`${leftText} ${rightText}`, 72, top, {
    runs: [
      { text: leftText, left: 72, right: 72 + leftText.length * 5 },
      { text: rightText, left: 350, right: 350 + rightText.length * 5 },
    ],
  });
  const page = {
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('LEONARDO M. RAPADAS', 72, 750),
      line('United States Attorney', 72, 734),
      line('JAMIE D. BOWERS', 72, 718),
      splitLetterheadLine('Assistant United States Attorney', 'For The Northern Mariana Islands', 702),
      line('DISTRICT OF THE NORTHERN', 72, 686),
      splitLetterheadLine('MARIANA ISLANDS', 'B Y (Deputy Clerk)', 670),
      line('Horiguchi Building, Third Floor', 72, 654),
      line('P. O. Box 500377', 72, 638),
      line('Saipan, M P 96950-0377', 72, 622),
      line('Telephone: (670) 236-2986', 72, 606),
      line('Fax: (670) 236-2985', 72, 590),
      line('Attorneys for United States of America', 72, 574),
      line('UNITED STATES DISTRICT COURT', 196, 542, { width: 199 }),
      line('NORTHERN MARIANA ISLANDS', 210, 526, { width: 192 }),
      captionRow('UNITED STATES OF AMERICA', 'Case No. CR 05-00022', 494),
      captionRow('Plaintiff,', '', 478),
      captionRow('v.', "GOVERNMENT'S MOTION TO", 462),
      captionRow('DAI, XIAOJUN,', 'DISMISS INDICTMENT', 446),
      captionRow('Defendant.', '', 430),
      line('Comes now the United States and moves to dismiss.', 90, 390, { width: 300 }),
      line('Respectfully submitted, this day of January, 2006.', 300, 350, { width: 260 }),
      line('LEONARDO M. RAPADAS', 330, 318, { width: 148, bold: true }),
      line('United States Attorney', 330, 302, { width: 120 }),
      line('Approved', 72, 270),
    ],
  };

  const doc = layoutPagesToTiptapDocument([page]);
  // The signature block ends where text returns to the left margin, so the
  // stray "Approved" below it is no longer swallowed into the signature.
  assert.deepEqual(doc.content.map((node) => node.type), [
    'attorneyBlock', 'representationLine', 'courtHeading', 'captionBlock',
    'paragraph', 'closingBlock', 'signatureBlock', 'paragraph',
  ]);
  const [attorney, representation, court, , , closing, signature] = doc.content;
  assert.equal(nodeText(doc.content.at(-1)), 'Approved');
  assert.equal(attorney.content.length, 11);
  assert.match(nodeText(attorney), /Assistant United States Attorney For The Northern Mariana Islands/);
  assert.doesNotMatch(nodeText(attorney), /Deputy Clerk/i);
  assert.equal(nodeText(representation), 'Attorneys for United States of America');
  assert.equal(nodeText(court), 'UNITED STATES DISTRICT COURTNORTHERN MARIANA ISLANDS');
  assert.match(nodeText(closing), /^Respectfully submitted/);
  assert.equal(signature.attrs.signerName, 'LEONARDO M. RAPADAS');
  assert.equal(signature.attrs.signerTitle, 'United States Attorney');
  assert.doesNotMatch(nodeText(signature), /UNITED STATES DISTRICT COURT/);
}

// The CM/ECF filing stamp is real positioned text, so without filtering it
// would "reconstruct" successfully off a page that is actually just a
// scanned image with the stamp overlaid — silently hiding that nothing else
// on the page was real text. A page whose only content is the stamp must
// contribute nothing.
{
  const stampOnly = line('Case 1:24-cv-00001 Document 1 Filed 01/01/24 Page 1 of 1', 72, 760, { width: 380 });
  const doc = layoutPagesToTiptapDocument([{ width: PAGE_WIDTH, height: 792, lines: [stampOnly] }]);
  assert.equal(doc, null);
}

// A hybrid filing -- a real text layer on page 1 (the caption), a scanned
// image with only a stamp on page 2 -- must still recover page 1's exact
// structure. The stamp on page 2 must not survive into the document, and
// must not prevent page 1's real content from being used either.
{
  const page1 = {
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('Case 1:24-cv-00001 Document 1 Filed 01/01/24 Page 1 of 2', 72, 760, { width: 380 }),
      line('UNITED STATES DISTRICT COURT', 196, 700, { width: 199 }),
      captionRow('UNITED STATES OF AMERICA', 'Case No. CR 05-00022', 650),
      captionRow('Plaintiff,', '', 634),
    ],
  };
  const page2 = {
    width: PAGE_WIDTH,
    height: 792,
    lines: [line('Case 1:24-cv-00001 Document 1 Filed 01/01/24 Page 2 of 2', 72, 760, { width: 380 })],
  };
  const doc = layoutPagesToTiptapDocument([page1, page2]);
  assert.ok(doc, 'a hybrid document with one real text page must still reconstruct');
  const kinds = doc.content.map((node) => node.type);
  // The court name is real document structure, not a paragraph that
  // happens to sit in the middle of the page -- it becomes a courtHeading
  // node, and the caption rows a captionBlock.
  assert.deepEqual(kinds, ['courtHeading', 'captionBlock']);
  assert.equal(nodeText(doc.content[0].content[0]), 'UNITED STATES DISTRICT COURT');
  const text = JSON.stringify(doc);
  assert.doesNotMatch(text, /Document 1 Filed/, 'the ECF stamp must not appear anywhere in the reconstructed document');
}

// Legal-numbering section markers (I./A.) become real, depth-nested heading
// nodes -- not flat centered paragraphs -- regardless of alignment (a
// subsection header is very often flush-left, not centered). And a modest
// vertical gap only breaks a paragraph when corroborated by the line before
// it having actually finished (sentence-terminal punctuation, or falling
// short of the block's usual right margin) -- not from gap size alone,
// which is what was over-splitting ordinary wrapped sentences into separate
// blocks.
{
  const bodyLine = (text, left, top, width) => line(text, left, top, { width, runs: [{ text, left, right: left + width }] });
  const page = {
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      // Gap to the next heading is deliberately distinct from the body's
      // own 16pt spacing below, so the page's prevailing-gap mode isn't
      // muddied by a near-tie between heading gaps and body gaps.
      bodyLine('I. ARGUMENT', 90, 760, 90),
      bodyLine('A. Personal Jurisdiction', 90, 716, 180),
      // Paragraph 1 -- four wrapped lines at the body's real 16pt spacing,
      // last one short and sentence-final.
      bodyLine('The court has personal jurisdiction over the defendant because the', 90, 700, 380),
      bodyLine('defendant regularly transacts business within this judicial', 90, 684, 370),
      bodyLine('district and has done so on numerous prior occasions before', 90, 668, 365),
      bodyLine('this specific action arose in this particular case.', 90, 652, 250),
      // A modest (not decisive-on-its-own) gap, corroborated by the previous
      // line ending mid-paragraph and falling well short of the margin --
      // this must still break into a new paragraph.
      bodyLine('Specific jurisdiction exists because the claims arise directly out of', 90, 622, 380),
      // Another modest gap, this time with NO corroboration at all (the line
      // before it ends without punctuation and reaches the usual right
      // margin) -- this must NOT break; it is an ordinary wrapped line.
      bodyLine('the defendant’s own contacts with the forum state in this matter.', 90, 596, 280),
    ],
  };
  const doc = layoutPagesToTiptapDocument([page]);
  const kinds = doc.content.map((node) => node.type);
  assert.deepEqual(kinds, ['heading', 'heading', 'paragraph', 'paragraph']);

  assert.equal(doc.content[0].content[0].text, 'I. ARGUMENT');
  assert.equal(doc.content[0].attrs.level, 2, 'a Roman-numeral section is depth 1 -> heading level 2');
  assert.equal(doc.content[1].content[0].text, 'A. Personal Jurisdiction');
  assert.equal(doc.content[1].attrs.level, 3, 'a lettered subsection is depth 2 -> heading level 3');

  // All four lines of the first paragraph merged into one block -- the
  // internal 16pt gaps never exceeded the paragraph threshold at all.
  assert.match(doc.content[2].content[0].text, /^The court has personal jurisdiction.*this particular case\.$/);

  // The second paragraph's two lines ALSO merged into one block, despite a
  // 1.6x gap between them -- because the line before that gap didn't
  // actually finish a paragraph (paragraphEndsHere below), so the modest
  // gap alone wasn't enough to split it.
  assert.match(doc.content[3].content[0].text, /^Specific jurisdiction exists.*this matter\.$/);
}

// A genuine multi-row grid -- an exhibit list, no drawn rule anywhere in
// it -- still becomes a real `table` node. splitLine exists for a
// caption's rule-separated lines specifically; it must not swallow actual
// tabular data too.
{
  const exhibitRow = (label, description, top) => {
    const runs = [{ text: label, left: 90, right: 90 + label.length * 7 }, { text: description, left: 220, right: 220 + description.length * 6 }];
    return { text: `${label} ${description}`, left: 90, right: Math.max(...runs.map((r) => r.right)), top, fontSize: 12, bold: false, italic: false, runs };
  };
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      exhibitRow('Exhibit A', 'Purchase Agreement', 700),
      exhibitRow('Exhibit B', 'Invoice', 684),
      exhibitRow('Exhibit C', 'Email correspondence', 668),
    ],
  }]);
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'table');
  const cellText = (row, column) => row.content[column].content[0].content?.[0]?.text || '';
  assert.deepEqual(doc.content[0].content.map((row) => cellText(row, 0)), ['Exhibit A', 'Exhibit B', 'Exhibit C']);
  assert.deepEqual(doc.content[0].content.map((row) => cellText(row, 1)), ['Purchase Agreement', 'Invoice', 'Email correspondence']);
}

// Reproduces the reported bug directly: a letterhead whose gutter numbers
// never separated into a wide-enough-gap run for the position-based
// stripGutterNumbers to catch (each line is one fused run, number and name
// together, exactly as pdf.js can hand it back for a narrower margin) --
// left in, those numbers made "2 JAMIE D. BOWERS" look short and ALL-CAPS
// enough to misfire as a real heading, and every line got scattered apart
// as an independent block instead of reading as one tight letterhead.
{
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('1 LEONARDO M. RAPADAS', 90, 800, { width: 160 }),
      line('United States Attorney', 90, 784, { width: 150 }),
      line('2 JAMIE D. BOWERS', 90, 768, { width: 130 }),
      line('Assistant United States Attorney', 90, 752, { width: 210 }),
      line('3 DISTRICT OF THE NORTHERN MARIANA ISLANDS', 90, 736, { width: 270 }),
      line('4 Horiguchi Building, Third Floor', 90, 720, { width: 210 }),
      line('5 Saipan, MP 96950-0377', 90, 704, { width: 160 }),
      line('6 Telephone: (670) 236-2986', 90, 688, { width: 180 }),
      line('7 Attorneys for United States of America', 90, 672, { width: 250 }),
      line('UNITED STATES DISTRICT COURT', 206, 660, { width: 199 }),
      line('9 NORTHERN MARIANA ISLANDS', 196, 644, { width: 220 }),
      line('10 Comes, now the United States of America and pursuant to', 90, 616, { width: 380 }),
      line('11 Rule 48(a) of the Federal Rules of Criminal Procedure,', 90, 600, { width: 350 }),
      line('12 respectfully seeks leave of this court and hereby moves', 90, 584, { width: 350 }),
      line('13 to dismiss the indictment in this case, for the reason', 90, 568, { width: 340 }),
      line('14 that the available evidence and investigative results are', 90, 552, { width: 360 }),
      line('15 no longer sufficient to proceed to trial.', 90, 536, { width: 250 }),
      line('16 Respectfully submitted, this day of January, 2006.', 90, 520, { width: 300 }),
    ],
  }]);

  const text = JSON.stringify(doc);
  assert.doesNotMatch(
    text,
    /\b1 LEONARDO|\b2 JAMIE|\b3 DISTRICT OF|\b4 Horiguchi|\b5 Saipan|\b6 Telephone|\b7 Attorneys|\b9 NORTHERN|\b10 Comes|\b16 Respectfully/,
    'gutter numbers fused into their line must not survive into the reconstructed text',
  );

  // Everything before "Attorneys for..." became ONE attorneyBlock, tightly
  // grouped, not eight independently-margined blocks -- and the
  // representation line itself split out as its own node, not just
  // another attorneyBlock paragraph.
  assert.equal(doc.content[0].type, 'attorneyBlock');
  assert.equal(doc.content[0].attrs.attorneyName, 'LEONARDO M. RAPADAS');
  assert.deepEqual(doc.content[0].content.map(nodeText), [
    'LEONARDO M. RAPADAS',
    'United States Attorney',
    'JAMIE D. BOWERS',
    'Assistant United States Attorney',
    'DISTRICT OF THE NORTHERN MARIANA ISLANDS',
    'Horiguchi Building, Third Floor',
    'Saipan, MP 96950-0377',
    'Telephone: (670) 236-2986',
  ]);
  // None of the ALL-CAPS letterhead lines (flush-left) became a real
  // heading just because they're short and upper-case -- every one is an
  // ordinary paragraph inside the attorney block.
  assert.ok(doc.content[0].content.every((block) => block.type === 'paragraph'));
  assert.deepEqual(fieldValues(doc.content[0]), [
    ['attorneyName', 'LEONARDO M. RAPADAS'],
    ['attorneyDetail', 'United States Attorney'],
    ['attorneyDetail', 'JAMIE D. BOWERS'],
    ['attorneyDetail', 'Assistant United States Attorney'],
    ['attorneyDetail', 'DISTRICT OF THE NORTHERN MARIANA ISLANDS'],
    ['attorneyDetail', 'Horiguchi Building, Third Floor'],
    ['attorneyDetail', 'Saipan, MP 96950-0377'],
    ['attorneyContact', '(670) 236-2986'],
  ]);

  assert.equal(doc.content[1].type, 'representationLine');
  assert.equal(nodeText(doc.content[1].content[0]), 'Attorneys for United States of America');
  assert.equal(doc.content[1].attrs.party, 'United States of America');
  assert.deepEqual(fieldValues(doc.content[1]), [['representedParty', 'United States of America']]);

  // Only the ACTUALLY centered lines became headings, grouped into one
  // courtHeading.
  assert.equal(doc.content[2].type, 'courtHeading');
  assert.equal(nodeText(doc.content[2].content[0]), 'UNITED STATES DISTRICT COURT');
  assert.equal(nodeText(doc.content[2].content[1]), 'NORTHERN MARIANA ISLANDS');

  // The six numbered body lines merged into one ordinary paragraph, gutter
  // numbers gone; the closing line after them is the filing's closing, not
  // more body text.
  assert.equal(doc.content[3].type, 'paragraph');
  assert.match(
    doc.content[3].content[0].text,
    /^Comes, now the United States.*no longer sufficient to proceed to trial\.$/,
  );
  assert.equal(doc.content[4].type, 'closingBlock');
  assert.equal(nodeText(doc.content[4]), 'Respectfully submitted, this day of January, 2006.');
}

// A clerk's-office FILED stamp sitting in the page's own top-right corner
// -- never part of what was actually drafted -- must not appear as content,
// even though it carries no fixed text pattern the way the CM/ECF header
// stamp does.

// Geometry reconstruction recognises the same non-closing signature cues as
// the text-only fallback; it does not require a "Respectfully submitted" line.
{
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('Body text ends here.', 90, 500, { width: 150 }),
      line('Attorney for Plaintiff', 400, 424, { width: 120 }),
    ],
  }]);
  assert.deepEqual(doc.content.map((node) => node.type), ['paragraph', 'signatureBlock']);
  assert.equal(nodeText(doc.content[1].content[0]), 'Attorney for Plaintiff');
}
{
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      line('FILED', 480, 770, { width: 60 }),
      line('Clerk District Court', 440, 756, { width: 110 }),
      line('JAN 12 2006', 460, 742, { width: 90 }),
      line('LEONARDO M. RAPADAS', 90, 770, { width: 160 }),
      line('United States Attorney', 90, 754, { width: 150 }),
      line('The court has jurisdiction over this matter under the applicable statute.', 90, 700, { width: 400 }),
    ],
  }]);
  const text = JSON.stringify(doc);
  assert.doesNotMatch(text, /FILED|Clerk District Court|JAN 12 2006/, 'the FILED stamp must not appear anywhere in the reconstructed document');
  assert.match(text, /LEONARDO M\. RAPADAS/, 'real letterhead content at the same height, but flush left, must survive');
}

// A caption's rule column lines up at the SAME shared position across every
// row, even though each row's own left-column text is a different width --
// not recalculated independently per row, which let the rule visibly drift
// row to row (the exact discrepancy flagged against a real reconstruction).
{
  const captionLine = (leftText, rightText, top) => {
    const runs = [
      { text: leftText, left: 90, right: 90 + leftText.length * 7 },
      { text: ')', left: 340, right: 344 },
    ];
    if (rightText) runs.push({ text: rightText, left: 360, right: 360 + rightText.length * 6 });
    return {
      text: [leftText, ')', rightText].filter(Boolean).join(' '),
      left: 90,
      right: Math.max(...runs.map((r) => r.right)),
      top,
      fontSize: 12,
      bold: false,
      italic: false,
      runs,
    };
  };
  const doc = layoutPagesToTiptapDocument([{
    width: PAGE_WIDTH,
    height: 792,
    lines: [
      // A short left column ("v.") and a long one ("UNITED STATES OF
      // AMERICA") -- if the rule's gap were computed independently per
      // row from the row's own text width, these two rows would place the
      // ')' at two different x positions.
      captionLine('UNITED STATES OF AMERICA', 'Case No. CR 05-00022', 650),
      captionLine('v.', "GOVERNMENT'S MOTION TO", 618),
      captionLine('DAI, XIAOJUN,', 'DISMISS INDICTMENT', 602),
    ],
  }]);
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].type, 'captionBlock');
  const rows = doc.content[0].content.slice(0, -1);
  assert.ok(rows.every((row) => row.type === 'splitLine'));
  assert.equal(doc.content[0].content.at(-1).attrs.structuralRole, 'caption-rule');
  // Every row's rule segment (its second segment, the ')') carries the SAME
  // gap from the row before it -- one shared column position, not each
  // row's own independently measured one.
  const ruleGaps = rows.map((row) => row.content[1].attrs.gap);
  assert.equal(new Set(ruleGaps).size, 1, `every row's rule column should share one gap, got ${JSON.stringify(ruleGaps)}`);
  // Likewise the right column's own gap from the rule.
  const rightGaps = rows.map((row) => row.content[2].attrs.gap);
  assert.equal(new Set(rightGaps).size, 1, `every row's right column should share one gap, got ${JSON.stringify(rightGaps)}`);
}



// A later page's top-right closing is real content, including when it uses
// words that could also appear in a clerk's stamp.
{
  const opening = line('Body of the filing.', 72, 700, { width: 468 });
  const closing = [
    line('Respectfully submitted,', 330, 740),
    line('MORGAN Q. EXAMPLE', 330, 724),
    line('United States Attorney', 330, 708),
  ];
  const doc = layoutPagesToTiptapDocument([
    { width: 612, lines: [opening] }, { width: 612, lines: closing },
  ]);
  closing.forEach(entry => assert.ok(nodeText(doc).includes(entry.text)));
  const noStamp = layoutPagesToTiptapDocument([{ width: 612, lines: closing }]);
  closing.forEach(entry => assert.ok(nodeText(noStamp).includes(entry.text)));
  assert.equal(alignmentOf(line('Full width body', 72, 700, { width: 468 }), 612), null);
}

// Single-spaced caption/heading material must not dictate the spacing of
// the double-spaced body. Preserve a compound split at a PDF line ending.
{
  const doc = layoutPagesToTiptapDocument([{ width: 612, lines: [
    line('UNITED STATES DISTRICT COURT', 196, 750, { width: 220 }),
    line('DISTRICT OF MASSACHUSETTS', 206, 738, { width: 200 }),
    line('The plaintiff requests the following Cross-', 72, 650, { width: 468 }),
    line('Motion concerning the pending claims and', 72, 626, { width: 468 }),
    line('the applicable rules of procedure.', 72, 602, { width: 220 }),
  ] }]);
  assert.equal(doc.content.filter(node => node.type === 'paragraph').length, 1);
  assert.match(nodeText(doc), /Cross-Motion/);
}

console.log('PDF layout structure tests passed.');
