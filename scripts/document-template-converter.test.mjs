import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { looksLikeHeading, plainTextToTiptapDocument, pleadingLinesToTiptapDocument } from '../lib/document-template-converter.js';
import { formatPageRanges, getRecapDocumentDownloadUrl, normalizeRecapResults, snippetLooksOcrDerived, splitOcrTextIntoPages, searchRecap, summarizeDocketText, stripEcfStampLines, stripLayoutConfirmedEdgeLines, stripPleadingLineNumbers, stripRepeatedBoilerplateLines } from '../lib/recap-client.js';
import { identifyTextArtifacts } from '../lib/recap-structured-content.js';

const nodeText = (node) => {
  if (node?.type === 'text') return node.text || '';
  if (node?.type === 'hardBreak') return '\n';
  return (node?.content || []).map(nodeText).join('');
};
const fieldValues = (node) => {
  const result = [];
  const visit = (current) => {
    if (current?.type === 'documentField') result.push([current.attrs.fieldName, nodeText(current)]);
    else (current?.content || []).forEach(visit);
  };
  visit(node);
  return result;
};

assert.equal(looksLikeHeading('I. INTRODUCTION'), true);
assert.equal(looksLikeHeading('This is an ordinary sentence.'), false);

// The CM/ECF stamp is a clean computer-rendered overlay added at filing time,
// never part of the original document — real examples pulled from actual
// RECAP filings, including OCR's tendency to drop the space before a page
// number ("Page1 of 2").
assert.equal(
  stripEcfStampLines('Case 4:22-cv-02180 Document 1 Filed 07/01/22 in TXSD Page 1 of 10\n\nCOMPLAINT FOR EMPLOYMENT DISCRIMINATION'),
  'COMPLAINT FOR EMPLOYMENT DISCRIMINATION',
);
assert.equal(
  stripEcfStampLines('Case 3:03-cv-00632-SRU Document 20 Filed 07/13/2004 Page1 of 2\n\nMOTION TO COMPEL'),
  'MOTION TO COMPEL',
);
// Ordinary body text mentioning similar words is left alone.
assert.equal(
  stripEcfStampLines('Defendant filed a Motion to Compel and the Case is now before the Court.'),
  'Defendant filed a Motion to Compel and the Case is now before the Court.',
);
assert.equal(stripEcfStampLines(''), '');
assert.equal(stripEcfStampLines(null), '');

// stripPleadingLineNumbers: numbered pleading paper's margin line count
// bleeds into extracted text as literal leading digits -- real text from
// the same filing used to build and verify this feature (a scanned
// Government's Motion to Dismiss Indictment, reaching line 28 on its one
// page), including the messier cases: a number ending up mid-line rather
// than cleanly leading (pdf.js's line-clustering merged "...Third Floor"
// with the "4" from the line above it), and a bare gutter number alone on
// its own line ("9"), neither of which the leading-number pattern alone
// can catch.
{
  const real = [
    '1 LEONARDO M. RAPADAS',
    'United States Attorney',
    '2  JAMIE   D. BOWERS',
    'Assistant United States Attorney For The Northern Manana Islands',
    '3 DISTRICT   OF   THE NORTHERN',
    'MARIANA ISLANDS B Y (Deputy Clerk) 4 Horiguchi Building, Third Floor',
    '5 Saipan, M P 96950-0377 Telephone: (670) 236-2986 6 Fax: (670) 236-2985 7',
    'Attorneys for United States of America 8',
    'UNITED STATES DISTRICT COURT',
    '9',
    'NORTHERN MARIANA ISLANDS',
    '10 UNITED STATES OF AMERICA ) Case No. CR 05-00022 11 ) Plaintiff, 1',
    "12 V.   ) GOVERNMENT'S MOTION TO",
    ') DISMISS INDICTMENT',
    '13  DAI,XIAOJUN,   )',
    '1 14 Defendant. 1 15 16 Comes, now the United States of America and pursuant to Rule 48(a) of the Federal',
    '17 Rules of Criminal Procedure, respectfully seeks leave of this court and hereby moves to dismiss 18',
    'the indictment in this case, for the reason that the available evidence and investigative results are 19',
    'no longer sufficient to proceed to trial. 20 Respectfully submitted, this day of January, 2006.',
    '22 LEONARDO M. RAPADAS',
    'United States Attorney 25 26 27 Approved 28',
  ].join('\n');
  const cleaned = stripPleadingLineNumbers(real);
  assert.ok(cleaned.startsWith('LEONARDO M. RAPADAS'));
  assert.ok(cleaned.includes('JAMIE   D. BOWERS'));
  assert.ok(cleaned.includes('DISTRICT   OF   THE NORTHERN'));
  assert.ok(cleaned.includes("V.   ) GOVERNMENT'S MOTION TO"));
  assert.ok(cleaned.includes('DAI,XIAOJUN,   )'));
  // The standalone "9" line is dropped entirely, not left behind as a
  // one-line "paragraph" of just a number.
  assert.ok(!cleaned.split('\n').includes('9'));
  // Content that happens to still contain a mid-line number this heuristic
  // doesn't try to reach (only ever strips a clean leading match) survives
  // unmodified -- this is deliberately conservative, not a perfect fix.
  assert.ok(cleaned.includes('4 Horiguchi Building'));

  // Scattered, non-sequential leading numbers (a real numbered list read
  // out of order, or citations) are left alone entirely.
  const legit = [
    '1. First requirement.',
    'Some unrelated paragraph in between that is long enough to matter.',
    '7. A much later numbered item, not sequential.',
    'More text in between here.',
    '3. Another one out of order.',
    '99. Way out of range for a line count.',
    '2. Also out of order relative to the others.',
  ].join('\n');
  assert.equal(stripPleadingLineNumbers(legit), legit.trim());

  // Five or more genuinely numbered paragraphs, sequential and
  // unpunctuated (plausible for OCR'd text where periods get dropped) --
  // monotonic alone isn't enough evidence this is a margin count, since
  // real numbered paragraphs are just as monotonic. With no reset and a
  // max nowhere near a full page's line count, this must be left alone.
  const numberedParagraphs = [
    '1 Plaintiff realleges and incorporates by reference the allegations above.',
    '2 Defendant is a corporation organized under the laws of the State of Delaware.',
    '3 Venue is proper in this District under 28 U.S.C. 1391.',
    '4 On or about January 1, 2024, Plaintiff was employed by Defendant.',
    '5 Defendant terminated Plaintiff\'s employment without cause.',
  ].join('\n');
  assert.equal(stripPleadingLineNumbers(numberedParagraphs), numberedParagraphs.trim());

  assert.equal(stripPleadingLineNumbers(''), '');
  assert.equal(stripPleadingLineNumbers(null), '');
  // Too few leading numbers to draw any conclusion from -- left alone.
  assert.equal(stripPleadingLineNumbers('1 One.\n2 Two.\nSome text.'), '1 One.\n2 Two.\nSome text.');
}

// stripRepeatedBoilerplateLines: a running case caption repeated on every
// page (simulating a multi-page scanned filing's OCR text) is dropped
// everywhere it occurs; a line that only appears once or twice is left
// alone, and normalization tolerates OCR whitespace/case drift between
// occurrences.
{
  const runningHeader = 'Smith v. Acme Corp., No. 1:23-cv-00456';
  const pages = [
    `${runningHeader}\n\nCOMPLAINT\n\nPlaintiff alleges as follows.`,
    `${runningHeader.toUpperCase()}\n\nCount one arises under federal law.`,
    `${runningHeader.replace(/\s+/g, '  ')}\n\nWHEREFORE plaintiff demands judgment.`,
  ];
  const { text, removedLines } = stripRepeatedBoilerplateLines(pages.join('\n'));
  assert.equal(text.toLowerCase().includes(runningHeader.toLowerCase()), false);
  assert.equal(removedLines.length, 3);
  assert.ok(text.includes('COMPLAINT'));
  assert.ok(text.includes('WHEREFORE plaintiff demands judgment.'));

  const twiceOnly = stripRepeatedBoilerplateLines(`${runningHeader}\n\nBody one.\n\n${runningHeader}\n\nBody two.`);
  assert.equal(twiceOnly.removedLines.length, 0);
  assert.ok(twiceOnly.text.includes(runningHeader));
}
assert.deepEqual(stripRepeatedBoilerplateLines(''), { text: '', removedLines: [] });

// stripLayoutConfirmedEdgeLines: only the first/last line is a candidate,
// and only when it substantially overlaps a header-band/footer-band line
// RapidOCR detected on the rendered page-1 image -- a fuzzy match (OCR
// misreads a character) still counts, but unrelated body text at the edges
// of the document is left alone even if the layout call found *something*
// in the margins.
{
  const layout = {
    lines: [
      { text: 'Case 1:24-cv-00001 Document 1 Filed 01/01/24', region: 'header-band' },
      { text: 'MOTION TO COMPEL', region: 'content' },
      { text: 'Page 1 of 1', region: 'footer-band' },
    ],
  };
  const text = 'Case 1:24-cv-OOOO1 Document 1 Filed O1/01/24\n\nMOTION TO COMPEL DISCOVERY\n\nThe body of the motion.\n\nPage 1 of 1';
  const result = stripLayoutConfirmedEdgeLines(text, layout);
  assert.equal(result.removedLines.length, 2);
  assert.ok(!result.text.includes('Case 1:24-cv-OOOO1'));
  assert.ok(!result.text.endsWith('Page 1 of 1'));
  assert.ok(result.text.includes('MOTION TO COMPEL DISCOVERY'));
  assert.ok(result.text.includes('The body of the motion.'));

  // A layout with nothing in the margin bands changes nothing.
  const noMargins = stripLayoutConfirmedEdgeLines(text, { lines: [{ text: 'MOTION TO COMPEL', region: 'content' }] });
  assert.equal(noMargins.removedLines.length, 0);
  assert.equal(noMargins.text, text);

  assert.deepEqual(stripLayoutConfirmedEdgeLines('', layout), { text: '', removedLines: [] });
}

const converted = plainTextToTiptapDocument('INTRODUCTION\n\nThis is the opening.\n\nII. ARGUMENT\n\nThe argument follows.');
assert.equal(converted.type, 'doc');
assert.deepEqual(converted.content.map((node) => node.type), ['heading', 'paragraph', 'heading', 'paragraph']);

// plainTextToTiptapDocument also accepts the richer per-line shape
// extractPdfText's `pageLines` produces for a genuine local PDF import
// (app.js) -- confirmed end-to-end against a real multi-font PDF and pdf.js
// itself while building this (getOperatorList()/commonObjs is what actually
// exposes bold/italic; getTextContent() alone doesn't). Lines with no blank
// line between them still merge into one paragraph, but each contiguous
// bold/italic/plain run becomes its own marked text node within it, rather
// than losing the formatting or spreading it across the whole paragraph.
{
  const doc = plainTextToTiptapDocument([
    { text: 'Plaintiff moves for', bold: false, italic: false, fontSize: 12 },
    { text: 'summary judgment', bold: true, italic: false, fontSize: 12 },
    { text: 'on all claims.', bold: false, italic: false, fontSize: 12 },
  ]);
  assert.equal(doc.content.length, 1);
  const [para] = doc.content;
  assert.equal(para.type, 'paragraph');
  assert.deepEqual(para.content.map((run) => run.text), ['Plaintiff moves for', ' summary judgment', ' on all claims.']);
  assert.deepEqual(para.content.map((run) => run.marks?.[0]?.type), [undefined, 'bold', undefined]);

  // A blank-line entry (extractPdfText's own page-boundary separator, see
  // app.js's convertDocumentFile) still splits paragraphs the same way an
  // empty string line does for the plain-text overload.
  const twoParagraphs = plainTextToTiptapDocument([
    { text: 'Page one text.', bold: false, italic: false, fontSize: 12 },
    { text: '' },
    { text: 'Page two text.', bold: true, italic: false, fontSize: 12 },
  ]);
  assert.deepEqual(twoParagraphs.content.map((node) => node.type), ['paragraph', 'paragraph']);
  assert.deepEqual(twoParagraphs.content[1].content[0].marks, [{ type: 'bold' }]);

  // A line whose font size is meaningfully larger than the document's own
  // most common size is treated as an additional heading signal, even
  // though it doesn't match looksLikeHeading's text-pattern check at all.
  const withLargeHeading = plainTextToTiptapDocument([
    { text: 'Notice of Motion', bold: false, italic: false, fontSize: 24 },
    { text: 'This paragraph is ordinary body text.', bold: false, italic: false, fontSize: 12 },
    { text: 'So is this one, at the same body size.', bold: false, italic: false, fontSize: 12 },
  ]);
  assert.deepEqual(withLargeHeading.content.map((node) => node.type), ['heading', 'paragraph']);
  assert.equal(withLargeHeading.content[0].content[0].text, 'Notice of Motion');

  // A plain array of bare strings (no typography fields at all) behaves
  // exactly like the plain-string overload -- no marks, no font-size
  // heading detection.
  const plainArray = plainTextToTiptapDocument(['Just a line.', 'Another line.']);
  assert.equal(plainArray.content.length, 1);
  assert.equal(plainArray.content[0].content.length, 1);
  assert.equal(plainArray.content[0].content[0].text, 'Just a line. Another line.');
  assert.equal(plainArray.content[0].content[0].marks, undefined);
}

// pleadingLinesToTiptapDocument: a full synthetic classified-line set based
// on the real filing this feature was built and verified against (a
// scanned Government's Motion to Dismiss Indictment, D. N. Mar. I.) --
// a case-caption of real split lines (left/right split on the ')' each
// line's right-column content trails, per real OCR'd caption text; NOT a
// ProseMirror `table`, which would claim grid/border/cell-selection
// semantics a scanned caption's page never actually had), centered
// motion-title, numbered pleading-body, and a signature block split out
// from the tail of the body text by content cue, not position.
{
  const lines = [
    { text: 'UNITED STATES DISTRICT COURT', role: 'title', pageIndex: 0 },
    { text: 'UNITED STATES OF AMERICA ) Case No. CR 05-00022', role: 'table', pageIndex: 0 },
    { text: 'Plaintiff, )', role: 'table', pageIndex: 0 },
    { text: 'v. ) GOVERNMENT MOTION TO', role: 'table', pageIndex: 0 },
    { text: 'DAI, XIAO JUN, ) DISMISS INDICTMENT', role: 'table', pageIndex: 0 },
    { text: 'Defendant. )', role: 'table', pageIndex: 0 },
    { text: 'Comes now the United States and moves to dismiss the indictment.', role: 'body', pageIndex: 0 },
    { text: 'Respectfully submitted, this 12th day of January, 2006.', role: 'body', pageIndex: 0 },
    { text: 'LEONARDO M. RAPADAS', role: 'body', pageIndex: 0 },
    { text: 'United States Attorney', role: 'body', pageIndex: 0 },
  ];
  const doc = pleadingLinesToTiptapDocument(lines);
  assert.equal(doc.type, 'doc');
  assert.deepEqual(doc.content.map((node) => node.type), ['courtHeading', 'captionBlock', 'paragraph', 'closingBlock', 'signatureBlock']);

  const [courtHeading, caption, body, closing, signature] = doc.content;
  assert.equal(nodeText(courtHeading.content[0]), 'UNITED STATES DISTRICT COURT');

  // Five real caption lines, each its own block, then the rule that closes
  // the caption. A two-sided line becomes a splitLine (left segment, right
  // segment pushed flush to the end); a line with only a left side is an
  // ordinary paragraph, since there is nothing on it to split. The document
  // title wraps across two source rows but is ONE title, so it becomes one
  // field on the first of them and the second row loses its right side.
  assert.deepEqual(
    caption.content.map((node) => node.type),
    ['splitLine', 'splitLine', 'splitLine', 'splitLine', 'splitLine', 'structuralElement'],
  );
  assert.equal(caption.content[5].attrs.structuralRole, 'caption-rule');
  caption.content.slice(0, 5).forEach((row) => {
    assert.ok(row.content.some((node) => node.type === 'structuralElement' && node.attrs.structuralRole === 'caption-brace'));
  });

  // The variable parts of a caption are fields; the fixed wording around
  // them ("Case No. ", the trailing comma after a party) is not.
  const fieldsOf = (node) => {
    const found = [];
    const walk = (current) => {
      if (current?.type === 'documentField') {
        found.push([
          current.attrs.fieldName,
          (current.content || []).map((child) => (child.type === 'hardBreak' ? '\n' : child.text)).join(''),
        ]);
        return;
      }
      (current?.content || []).forEach(walk);
    };
    walk(node);
    return found;
  };
  assert.deepEqual(fieldsOf(caption), [
    ['partyName', 'UNITED STATES OF AMERICA'],
    ['caseNumber', 'CR 05-00022'],
    ['partyRole', 'Plaintiff'],
    ['documentTitle', 'GOVERNMENT MOTION TO\nDISMISS INDICTMENT'],
    ['partyName', 'DAI, XIAO JUN'],
    ['partyRole', 'Defendant'],
  ]);
  // "Case No. " stays fixed template text ahead of the number field.
  assert.equal(caption.content[0].content[2].content[0].text, 'Case No. ');
  assert.equal(caption.content[0].content[1].attrs.gap, 'auto');
  assert.equal(caption.content[0].content[2].attrs.gap, 2);
  assert.equal(caption.content[2].content[0].content[0].text, 'v.');
  // Read straight off the caption's own rows, not duplicated as separately
  // maintained text.
  assert.equal(caption.attrs.caseNumber, 'Case No. CR 05-00022');
  assert.equal(caption.attrs.documentTitle, 'GOVERNMENT MOTION TO DISMISS INDICTMENT');

  assert.equal(body.content.length, 1);
  assert.equal(body.content[0].text, 'Comes now the United States and moves to dismiss the indictment.');

  // "Respectfully submitted..." becomes its own closing block, separate
  // from the signer's own name and title.
  assert.equal(closing.content.length, 1);
  assert.equal(nodeText(closing.content[0]), 'Respectfully submitted, this 12th day of January, 2006.');
  assert.equal(signature.content.length, 2);
  assert.equal(nodeText(signature.content[0]), 'LEONARDO M. RAPADAS');
  assert.equal(nodeText(signature.content[1]), 'United States Attorney');
  assert.equal(signature.attrs.signerName, 'LEONARDO M. RAPADAS');
  assert.equal(signature.attrs.signerTitle, 'United States Attorney');
  assert.deepEqual(fieldValues(courtHeading), [['courtName', 'UNITED STATES DISTRICT COURT']]);
  assert.deepEqual(fieldValues(closing), [['closingDetails', 'this 12th day of January, 2006.']]);
  assert.deepEqual(fieldValues(signature), [
    ['signerName', 'LEONARDO M. RAPADAS'],
    ['signerTitle', 'United States Attorney'],
  ]);
}

// Court-generated and page-layout artifacts are identified independently of
// authored nodes. Text-only artifacts with unambiguous signatures are also
// excluded before reusable content is constructed.
{
  const source = [
    { text: 'Case 1:24-cv-1 Document 7 Filed 09/04/26 Page 1 of 2', role: 'body' },
    { text: 'FILED', role: 'body' },
    { text: "Clerk's Office", role: 'body' },
    { text: '1 First pleading line', role: 'body' },
    { text: '2 Second pleading line', role: 'body' },
    { text: '3 Third pleading line', role: 'body' },
    { text: '/s/ Jane Doe', role: 'body' },
  ];
  assert.deepEqual(identifyTextArtifacts(source), {
    ecfHeader: true,
    clerkStamp: true,
    electronicSignature: true,
    lineNumbering: true,
    lineNumberSeparator: true,
    pageNumbering: true,
    handwrittenSignature: null,
    scanArtifacts: null,
  });
  const doc = pleadingLinesToTiptapDocument(source);
  assert.doesNotMatch(nodeText(doc), /Document 7 Filed|FILED|Clerk's Office/);
}

// Adjacent title-role lines (a court name split across two lines, as it
// commonly is) group into ONE courtHeading block with two heading lines,
// not two separate boxed blocks with a stray gap between them.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'UNITED STATES DISTRICT COURT', role: 'title', pageIndex: 0 },
    { text: 'NORTHERN MARIANA ISLANDS', role: 'title', pageIndex: 0 },
    { text: 'Body text.', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(doc.content.map((node) => node.type), ['courtHeading', 'paragraph']);
  assert.deepEqual(doc.content[0].content.map(nodeText), ['UNITED STATES DISTRICT COURT', 'NORTHERN MARIANA ISLANDS']);
}

// Letterhead text (the body chunk before ANY caption/heading has appeared)
// is never checked for a signature cue, even when it coincidentally
// contains phrasing the cue pattern would otherwise match -- "Assistant
// United States Attorney For The Northern Mariana Islands" is a real job
// title from the actual filing this feature was built against, not a
// signature block. Every body chunk AFTER structure has started (a caption
// or heading has appeared) is checked, not just the final one -- see the
// trailing-section case below for why that distinction matters.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'LEONARDO M. RAPADAS', role: 'body', pageIndex: 0 },
    { text: 'Assistant United States Attorney For The Northern Mariana Islands', role: 'body', pageIndex: 0 },
    { text: 'UNITED STATES DISTRICT COURT', role: 'title', pageIndex: 0 },
    { text: 'Case No. CR 05-00022', role: 'table', pageIndex: 0 },
    { text: 'This is the body of the motion.', role: 'body', pageIndex: 0 },
    { text: 'Respectfully submitted, this 12th day of January, 2006.', role: 'body', pageIndex: 0 },
  ]);
  // The two-line opening reads as a real letterhead (short, no terminal
  // punctuation) and becomes an attorneyBlock; the rest of the document's
  // own structure follows -- courtHeading, captionBlock (a single line
  // with no ')' at all stays an ordinary paragraph -- nothing on it to
  // split), the body, and "Respectfully submitted..." as its own
  // closingBlock (with nothing after it, no signatureBlock is built at
  // all -- there's no signer content left once the closing line is taken).
  assert.deepEqual(doc.content.map((node) => node.type), ['attorneyBlock', 'courtHeading', 'captionBlock', 'paragraph', 'closingBlock']);
  // The letterhead survived as ordinary content, not a signature block.
  assert.equal(nodeText(doc.content[0].content[1]), 'Assistant United States Attorney For The Northern Mariana Islands');
  assert.equal(nodeText(doc.content[4].content[0]), 'Respectfully submitted, this 12th day of January, 2006.');

  // "Attorney for Plaintiff" -- the real signature-block convention this
  // cue is meant to catch -- still works, in the final chunk. The opening
  // sentence ends in a period, so it's never mistaken for a letterhead.
  const withRealCue = pleadingLinesToTiptapDocument([
    { text: 'This is the body of the motion.', role: 'body', pageIndex: 0 },
    { text: 'Jane Doe, Attorney for Plaintiff', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(withRealCue.content.map((node) => node.type), ['paragraph', 'signatureBlock']);
  assert.equal(nodeText(withRealCue.content[1].content[0]), 'Jane Doe, Attorney for Plaintiff');
}

// A genuine signature followed by a further trailing section (a
// Certificate of Service, common on real filings) must still be
// recognized as a signature block -- the section heading after it forces
// a mid-document flush, but that flush happens AFTER structure has
// already started (the caption/heading earlier in the document), so it's
// not letterhead and must still be signature-checked. Only checking the
// very last chunk would silently swallow "Respectfully submitted" and the
// signer into ordinary body text the moment anything follows them.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'UNITED STATES DISTRICT COURT', role: 'title', pageIndex: 0 },
    { text: 'This is the body of the motion.', role: 'body', pageIndex: 0 },
    { text: 'Respectfully submitted,', role: 'body', pageIndex: 0 },
    { text: 'Jane Doe, Attorney for Plaintiff', role: 'body', pageIndex: 0 },
    { text: 'CERTIFICATE OF SERVICE', role: 'title', pageIndex: 1 },
    { text: 'I hereby certify that a copy was served on all parties.', role: 'body', pageIndex: 1 },
  ]);
  // The court heading is the only title-role run that becomes a courtHeading
  // block; the later "CERTIFICATE OF SERVICE" is real structure too, but
  // not the filing's own court heading -- it stays a plain heading node.
  assert.deepEqual(doc.content.map((node) => node.type), ['courtHeading', 'paragraph', 'closingBlock', 'signatureBlock', 'heading', 'paragraph']);
  assert.equal(nodeText(doc.content[2].content[0]), 'Respectfully submitted,');
  assert.equal(nodeText(doc.content[3].content[0]), 'Jane Doe, Attorney for Plaintiff');
}

// Party designations beyond the original small allowlist -- Movant,
// Trustee, Creditor -- are all recognized without needing to be
// individually enumerated, since the cue now excludes the specific
// job-title phrasing ("... Attorney For The ...") rather than requiring
// an exact party-role match.
{
  for (const role of ['Movant', 'Trustee', 'Creditor', 'Debtor', 'Intervenor']) {
    const doc = pleadingLinesToTiptapDocument([
      { text: 'This is the body of the motion.', role: 'body', pageIndex: 0 },
      { text: `John Smith, Attorney for ${role}`, role: 'body', pageIndex: 0 },
    ]);
    assert.deepEqual(doc.content.map((node) => node.type), ['paragraph', 'signatureBlock'], `Attorney for ${role} should be recognized as a signature cue`);
  }
  // The original false positive stays fixed regardless of where it appears.
  // A single line is never letterhead-shaped (looksLikeLetterheadLines
  // requires at least two), so this stays an ordinary paragraph.
  const jobTitleOnly = pleadingLinesToTiptapDocument([
    { text: 'Assistant United States Attorney For The Northern Mariana Islands', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(jobTitleOnly.content.map((node) => node.type), ['paragraph']);
}

// A second, later table-role run (an exhibit list, a table of authorities
// -- something RapidLayout also classifies as `table` elsewhere in the
// filing, not the caption) becomes its own standalone single-column table
// block instead of being flattened into ordinary body paragraphs.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'UNITED STATES OF AMERICA ) Case No. CR 05-00022', role: 'table', pageIndex: 0 },
    { text: 'Plaintiff, )', role: 'table', pageIndex: 0 },
    { text: 'This is the body of the motion.', role: 'body', pageIndex: 0 },
    { text: 'Exhibit A - Purchase Agreement', role: 'table', pageIndex: 0 },
    { text: 'Exhibit B - Invoice', role: 'table', pageIndex: 0 },
    { text: 'More body text after the exhibit list.', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(doc.content.map((node) => node.type), ['captionBlock', 'paragraph', 'table', 'paragraph']);

  const exhibitTable = doc.content[2];
  const rowText = (row) => row.content[0].content[0]?.content?.[0]?.text;
  assert.deepEqual(exhibitTable.content.map(rowText), ['Exhibit A - Purchase Agreement', 'Exhibit B - Invoice']);

  assert.equal(doc.content[1].content[0].text, 'This is the body of the motion.');
  assert.equal(doc.content[3].content[0].text, 'More body text after the exhibit list.');
}

// No table/title lines at all -- and specifically no signature cue, and not
// letterhead-shaped (both lines end in terminal punctuation) -- means no
// caption, no heading, no signature block; everything just becomes ordinary
// body paragraphs.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'Ordinary line one.', role: 'body', pageIndex: 0 },
    { text: 'Ordinary line two.', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(doc.content.map((node) => node.type), ['paragraph', 'paragraph']);
}

// Empty input still produces a valid, minimal document rather than throwing.
assert.deepEqual(pleadingLinesToTiptapDocument([]), { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph' }] });
assert.deepEqual(pleadingLinesToTiptapDocument(undefined), { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph' }] });

// Electronic signing proves where a signature region starts, but the `/s/`
// is filing-specific authentication rather than reusable template content.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'Body text.', role: 'body', pageIndex: 0 },
    { text: '/s/ Jane Doe', role: 'body', pageIndex: 0 },
    { text: 'Attorney for Plaintiff', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(doc.content.map((node) => node.type), ['paragraph', 'signatureBlock']);
  assert.equal(nodeText(doc.content[1].content[0]), 'Jane Doe');
  assert.doesNotMatch(JSON.stringify(doc), /\/s\//i);
}

// A standalone approval is its own node even without a primary signature or
// "Respectfully submitted" preface; its cue is fixed and its values are fields.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'Body text.', role: 'body', pageIndex: 0 },
    { text: 'Approved by: Jane Supervisor', role: 'body', pageIndex: 0 },
    { text: 'Branch Chief', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(doc.content.map((node) => node.type), ['paragraph', 'approvalBlock']);
  assert.deepEqual(fieldValues(doc.content[1]), [
    ['signerName', 'Jane Supervisor'],
    ['signerTitle', 'Branch Chief'],
  ]);
  assert.equal(nodeText(doc.content[1]), 'Approved by: Jane SupervisorBranch Chief');
}

// A cue-only "By:" line is predetermined content, not the signer-name field;
// field indexing starts on the following line.
{
  const doc = pleadingLinesToTiptapDocument([
    { text: 'Body text.', role: 'body', pageIndex: 0 },
    { text: 'By:', role: 'body', pageIndex: 0 },
    { text: 'JANE DOE', role: 'body', pageIndex: 0 },
    { text: 'Counsel for Plaintiff', role: 'body', pageIndex: 0 },
  ]);
  assert.deepEqual(fieldValues(doc.content[1]), [
    ['signerName', 'JANE DOE'],
    ['signerTitle', 'Counsel for Plaintiff'],
  ]);
  assert.equal(nodeText(doc.content[1].content[0]), 'By:');
}

// CourtListener v4 `type=r` search always returns docket-shaped results with
// matching filings nested under `recap_documents` — see
// RECAPESResultSerializer / DocketDocument in courtlistener's search API.
const normalized = normalizeRecapResults({ results: [{
  caseName: 'Example v. Sample',
  docketNumber: '1:26-cv-1',
  court: 'D. Example',
  dateFiled: '2026-08-01',
  docket_absolute_url: '/docket/1/example/',
  meta: { more_docs: false },
  recap_documents: [{
    id: 7,
    description: 'Complaint',
    short_description: 'Complaint',
    is_available: true,
    filepath_local: 'recap/example.pdf',
    absolute_url: '/docket/1/1/example/',
  }, {
    id: 8,
    description: 'MOTION to Certify Class filed by Jimmy Ellison, William Doland. (Attachments: # 1 Exhibit A)(ade) (Entered: 10/06/2009)',
    short_description: '',
    snippet: ' \n\n \n\nlase 8:07-ml-01807 Document 11\n\noRlemAL',
    attachment_number: 2,
    is_available: true,
    filepath_local: 'recap/example-2.pdf',
  }],
}] });
assert.equal(normalized.length, 2);
assert.equal(normalized[0].title, 'Complaint');
assert.equal(normalized[0].likelyScanned, false, 'no snippet is no evidence of a scan');
assert.equal(normalized[1].title, 'Attachment 2: MOTION to Certify Class');
assert.match(normalized[1].description, /^MOTION to Certify Class filed by Jimmy Ellison/, 'the full docket text is kept for the expanded view');
assert.equal(normalized[1].likelyScanned, true);

// Docket titles: cut where the clerk starts naming the filer, drop the
// trailing entry stamp, and shorten anything still long at a word boundary.
assert.equal(summarizeDocketText("Consolidated Class and Collective Action COMPLAINT. Filed by Plaintiff's. (ade) (Entered: 10/06/2009)"), 'Consolidated Class and Collective Action COMPLAINT');
assert.equal(summarizeDocketText('FIRST MOTION to Certify Class . Document filed by Emmanuel Agropong.'), 'FIRST MOTION to Certify Class');
assert.equal(summarizeDocketText('ORDER'), 'ORDER');
{
  const long = summarizeDocketText(`DECLARATION of ${'Jeffrey G. Smith in Support of Response '.repeat(6)}`);
  assert.ok(long.length <= 111 && long.endsWith('\u2026') && !/\s\u2026$/.test(long), long);
}
// Snippets as CourtListener actually returns them: a text layer keeps layout
// padding; OCR output does not and has whitespace-only lines.
assert.equal(snippetLooksOcrDerived('Case 8:07-ml-01807-DOC-RNB Document 88        Filed 09/30/09 Page 1 of 4\n\n\n\n        JeffreyG.'), false);
assert.equal(snippetLooksOcrDerived(' \n\nCase 1:06-md-Ol794-PAC Document 214 Filed 05/31/12 Page 1 of 7\n\n,aCtRONtCALLY FlLED'), true);
assert.equal(snippetLooksOcrDerived('OO\\]O\\Ul-I>L)Jl\\)\n\n\\O\n\n10\n11\n12'), true);

assert.equal(normalized[0].caseName, 'Example v. Sample');
assert.equal(normalized[0].description, 'Complaint');
assert.equal(normalized[0].available, true);
assert.equal(normalized[0].pdfUrl, 'https://storage.courtlistener.com/recap/example.pdf');
assert.equal(normalized[0].courtListenerUrl, 'https://www.courtlistener.com/docket/1/1/example/');
assert.match(getRecapDocumentDownloadUrl(normalized[0]), /id=7&path=recap%2Fexample.pdf/);

let requestedUrl;
const firstPage = await searchRecap('Example case', { fetchImpl: async (url) => {
  requestedUrl = url;
  return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ results: [], next: 'https://www.courtlistener.com/api/rest/v4/search/?cursor=abc123%3D&q=Example+case&type=r' }) };
} });
assert.deepEqual(firstPage, { filings: [], nextCursor: 'abc123=' });
assert.equal(requestedUrl.searchParams.has('cursor'), false);
const lastPage = await searchRecap('Example case', { cursor: firstPage.nextCursor, fetchImpl: async (url) => {
  requestedUrl = url;
  return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ results: [], next: null }) };
} });
assert.equal(requestedUrl.searchParams.get('cursor'), 'abc123=');
assert.equal(lastPage.nextCursor, null);
assert.equal(requestedUrl.pathname, '/api/recap/search');
assert.equal(requestedUrl.searchParams.get('q'), 'Example case');
assert.equal(requestedUrl.searchParams.has('nature_of_suit'), false);
assert.equal(requestedUrl.searchParams.has('document_type'), false);
assert.equal(requestedUrl.searchParams.has('filing_text_only'), false);
assert.equal(requestedUrl.searchParams.has('available_only'), false);

let filteredUrl;
await searchRecap('Example case', {
  natureOfSuit: '710',
  documentType: 'Complaint',
  filingTextOnly: true,
  availableOnly: true,
  fetchImpl: async (url) => {
    filteredUrl = url;
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ results: [] }) };
  },
});
assert.equal(filteredUrl.searchParams.get('nature_of_suit'), '710');
assert.equal(filteredUrl.searchParams.get('document_type'), 'Complaint');
assert.equal(filteredUrl.searchParams.get('filing_text_only'), '1');
assert.equal(filteredUrl.searchParams.get('available_only'), '1');

await assert.rejects(
  searchRecap('Missing proxy', { fetchImpl: async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'text/html' },
  }) }),
  /not configured on this deployment/,
);

// A 404 on /api/recap/search can never come from ClassAct's own handler (it
// only ever answers 400/401/403/429/502/200 or a passthrough CourtListener
// status), so it must be the hosting platform's own "not found" page for an
// unmatched route — e.g. a static-site deploy that never runs server.mjs.
await assert.rejects(
  searchRecap('Static deploy', { fetchImpl: async () => ({
    ok: false,
    status: 404,
    headers: { get: () => 'application/json' },
    json: async () => ({ error: { code: 'NOT_FOUND', message: 'This page could not be found' } }),
  }) }),
  /must be deployed as a persistent Node web service/,
);

await assert.rejects(
  searchRecap('Bad query', { fetchImpl: async () => ({
    ok: false,
    status: 400,
    headers: { get: () => 'application/json' },
    json: async () => ({ error: { q: ['Invalid query.'] } }),
  }) }),
  /q: Invalid query/,
);
const [appSource, indexSource] = await Promise.all([
  readFile(new URL('../app.js', import.meta.url), 'utf8'),
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
]);
assert.match(appSource, /extension === 'rtf'.*application\/rtf.*text\/rtf/s);
assert.doesNotMatch(indexSource.match(/id="template-document-import-input"[^>]+/)?.[0] || '', /rtf|text\/\*/i);

// Browser PDF.js requires an explicit worker URL.
assert.doesNotMatch(appSource, /disableWorker:/);
assert.match(appSource, /GlobalWorkerOptions\.workerSrc/);

// Font metadata is available after PDF.js resolves the operator list.
assert.match(appSource, /if \(includeTypography\) await page\.getOperatorList\(\)/);
assert.match(appSource, /page\.commonObjs\.get\(item\.fontName\)/);

// Text-only callers can skip the cost of building the operator list.
assert.match(appSource, /async function extractPdfText\(file, \{ includeTypography = false[,\s]/);

// Coordinates, by contrast, are free — getTextContent() returns them — so
// pageLayouts is always captured, never gated behind the flag. Everything a
// filing's real look depends on (alignment, true caption columns, paragraph
// breaks) lives in those coordinates, and flattening to a string first is
// what left every earlier reconstruction attempt guessing.
{
  const extractSource = appSource.match(/async function extractPdfText[\s\S]*?\n\}/)?.[0] || '';
  assert.match(extractSource, /pageLayouts\.push\(/);
  // Lines and their runs are built by lib/pdf-text-layout.js, shared with
  // the Node regression harness.
  assert.match(extractSource, /buildPageLayout\(\{[^}]*viewport/);
  // The geometry push must NOT sit behind the typography opt-out.
  const gateIndex = extractSource.indexOf('if (!includeTypography) continue;');
  const geometryIndex = extractSource.indexOf('pageLayouts.push(');
  assert.ok(gateIndex === -1 || geometryIndex < gateIndex, 'geometry must be captured before the typography gate');
}

// resolveRecapDocumentText's completeness check (pdfExtractionLooksIncomplete)
// averages character count across the WHOLE document, so a hybrid filing --
// a real text layer on page 1 (the caption), scanned images after -- trips it
// even though page 1's geometry is exact and complete. That average deciding
// whether to ALSO fetch CourtListener's OCR text for the pages with none is
// fine; it must never be the reason geometry is skipped for pages that do
// have real positioned text. Guard both branches that build overrideDocument
// call buildGeometryDocument() -- not just the one reached when extraction
// looks complete.
{
  const resolveSource = appSource.match(/async function resolveRecapDocumentText[\s\S]*?\n\}\n\n\/\/ Renders one page/)?.[0]
    || appSource.match(/async function resolveRecapDocumentText[\s\S]*?\n\}/)?.[0] || '';
  const calls = resolveSource.match(/await buildGeometryDocument\(\)/g) || [];
  assert.ok(calls.length >= 2, `expected buildGeometryDocument() to be tried in both the local and CourtListener-OCR branches, found ${calls.length} call(s)`);
}

// CourtListener's stored OCR text has no form feeds (verified against live
// documents), so page accounting for a scanned filing reads the CM/ECF
// "Page X of Y" stamp every page carries -- including when OCR garbles the
// stamp's leading "Case".
{
  const stamp = (page, total, lead = 'Case') => `${lead} 1:06-md-01794-PAC Document 214 Filed 05/31/12 Page ${page} of ${total}`;
  const text = ['10', '11', stamp(1, 3, 'lase'), 'first page body', stamp(2, 3), 'second page body', stamp(3, 3), 'third page body'].join('\n');
  assert.deepEqual(splitOcrTextIntoPages(text, 3), ['10\n11\nfirst page body', 'second page body', 'third page body']);
  // Stamps exactly as OCR rendered them on a real 16-page scan: the front
  // half lost or garbled, stray marks after the count, "Of" capitalised.
  assert.deepEqual(splitOcrTextIntoPages([
    ']aSe 8:07-m|-01807-DOC-RNB Document 11 Filed 12/01/2008 Page 1 of 3.', 'one',
    'Filed 12/01/2008 Page 2 Of 3', 'two',
    'Z)ase 8:07-m|-01807-DOC-RNB Document 11 Filed 12/01/2008 Page 3 of 3l', 'three',
  ].join('\n'), 3), ['one', 'two', 'three']);
  // A page whose stamp was unreadable is left empty, never guessed at.
  assert.deepEqual(splitOcrTextIntoPages([stamp(1, 3), 'a', stamp(3, 3), 'c'].join('\n'), 3), ['a', '', 'c']);
  // Stamps that disagree with the PDF, run backwards, or are absent give no boundaries.
  assert.equal(splitOcrTextIntoPages(text, 4), null);
  assert.equal(splitOcrTextIntoPages([stamp(2, 2), 'b', stamp(1, 2), 'a'].join('\n'), 2), null);
  assert.equal(splitOcrTextIntoPages('no stamps here', 2), null);
  // Form feeds keep working exactly as before.
  assert.deepEqual(splitOcrTextIntoPages('a\fb\f', 2), ['a', 'b']);
  assert.equal(splitOcrTextIntoPages('a\fb', 3), null);
  assert.equal(formatPageRanges([1, 2, 3, 7, 9, 10]), '1\u20133, 7, 9\u201310');
  // C.D. Cal. stamps carry a trailing running Page ID.
  assert.equal(stripEcfStampLines('Case 8:07-ml-01807-DOC-RNB   Document 88   Filed 09/30/09   Page 1 of 4   Page ID #:1673\nBody text'), 'Body text');
}

console.log('Document conversion and RECAP client tests passed.');
