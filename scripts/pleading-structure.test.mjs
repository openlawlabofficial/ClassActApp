import assert from 'node:assert/strict';
import { buildGeometryPages, inferRolesFromText, matchTextToLayout } from '../lib/pleading-structure.js';
import { looksLikeHeading, matchesSignatureCue } from '../lib/document-template-converter.js';
import { layoutPagesToTiptapDocument } from '../lib/pdf-layout-structure.js';
import { fieldValues } from '../lib/document-fields.js';
const nodeText = (node) => node?.type === 'text' ? (node.text || '') : (node?.type === 'hardBreak' ? '\n' : (node?.content || []).map(nodeText).join(''));

// Two-page plain_text (form-feed-separated, as CourtListener's OCR text
// sometimes is) cross-matched against a Map keyed by 1-indexed page number,
// mirroring what app.js's buildPleadingStructureDocument builds from a
// bounded set of api/recap/layout-ocr.py responses.
{
  const plainText = [
    'Case 1:24-cv-1 Document 1 Filed 1/1/24 Page 1 of 2',
    '',
    'UNITED STATES DISTRICT COURT',
    '',
    'Smith v. Jones Case No. 1:24-cv-1',
    '',
    'MOTION TO COMPEL',
    '',
    'This is the first page of body text.',
  ].join('\n') + '\x0c' + [
    'Case 1:24-cv-1 Document 1 Filed 1/1/24 Page 2 of 2',
    '',
    'This is the second page of body text.',
    '',
    'Respectfully submitted.',
  ].join('\n');

  const layoutByPageNumber = new Map([
    [1, { lines: [
      { text: 'Case 1:24-cv-1 Document 1 Filed 1/1/24 Page 1 of 2', region: 'header-band' },
      { text: 'UNITED STATES DISTRICT COURT', region: 'title' },
      { text: 'Smith v. Jones Case No. 1:24-cv-1', region: 'table' },
      { text: 'MOTION TO COMPEL', region: 'title' },
      { text: 'This is the first page of body text', region: 'text' },
    ] }],
    [2, { lines: [
      { text: 'Case 1:24-cv-1 Document 1 Filed 1/1/24 Page 2 of 2', region: 'footer-band' },
      { text: 'This is the second page of body text', region: 'text' },
    ] }],
  ]);

  const result = matchTextToLayout(plainText, layoutByPageNumber);

  // header-band/footer-band lines are dropped outright, not returned as body.
  assert.ok(!result.lines.some((line) => line.text.includes('Document 1 Filed')));

  assert.deepEqual(
    result.lines.map((line) => [line.text, line.role, line.pageIndex]),
    [
      ['UNITED STATES DISTRICT COURT', 'title', 0],
      ['Smith v. Jones Case No. 1:24-cv-1', 'table', 0],
      ['MOTION TO COMPEL', 'title', 0],
      ['This is the first page of body text.', 'body', 0],
      ['This is the second page of body text.', 'body', 1],
      ['Respectfully submitted.', 'body', 1],
    ],
  );
  assert.equal(result.hasTitle, true);
  assert.equal(result.hasTable, true);
  // 8 non-empty lines total across both pages (including the header/footer
  // stamp lines, which are dropped from `lines` but still counted here).
  assert.equal(result.totalLineCount, 8);
  // Matched: page 1's header, title x2, table, and body line (5) + page 2's
  // footer and body line (2) = 7. "Respectfully submitted." has no
  // corresponding layout line in this fixture, so it stays unmatched body text.
  assert.equal(result.matchedLineCount, 7);
}

// A plain object (not a Map) works the same way -- app.js never guarantees
// which one it builds.
{
  const result = matchTextToLayout('MOTION TO COMPEL', {
    1: { lines: [{ text: 'MOTION TO COMPEL', region: 'title' }] },
  });
  assert.equal(result.lines[0].role, 'title');
}

// No form-feed at all -- the whole string is treated as a single page 1,
// not a failure.
{
  const result = matchTextToLayout('MOTION TO COMPEL\n\nBody text.', new Map([
    [1, { lines: [{ text: 'MOTION TO COMPEL', region: 'title' }] }],
  ]));
  assert.deepEqual(result.lines.map((l) => l.pageIndex), [0, 0]);
  assert.equal(result.lines[0].role, 'title');
  assert.equal(result.lines[1].role, 'body');
}

// No layout data at all for any page -- everything is body, no false structure.
{
  const result = matchTextToLayout('MOTION TO COMPEL\n\nBody text.', new Map());
  assert.ok(result.lines.every((line) => line.role === 'body'));
  assert.equal(result.hasTitle, false);
  assert.equal(result.hasTable, false);
  assert.equal(result.matchedLineCount, 0);
}

// A plain_text line whose wording doesn't confidently match anything the
// layout call found (even though *something* was detected on that page)
// stays body text rather than being force-fit into the nearest region.
{
  const result = matchTextToLayout('Some unrelated sentence about the case.', new Map([
    [1, { lines: [{ text: 'MOTION TO COMPEL', region: 'title' }] }],
  ]));
  assert.equal(result.lines[0].role, 'body');
  assert.equal(result.matchedLineCount, 0);
}

// pdf.js clusters text by y-position, so it merges a caption's left and
// right columns onto one line while RapidOCR detects each column separately.
// The symmetric token-overlap ratio scores that real match at 0.40 — under
// the 0.60 threshold — which is why every merged caption line went unmatched
// against the actual filing. Containment (how much of the *detected* line
// appears in the text line) is what makes this shape match.
{
  const result = matchTextToLayout(
    'UNITED STATES OF AMERICA ) Case No. CR 05-00022 ) Plaintiff,',
    new Map([[1, { lines: [{ text: 'UNITED STATES OF AMERICA', region: 'table' }] }]]),
  );
  assert.equal(result.lines[0].role, 'table');
  assert.equal(result.hasTable, true);

  // Containment is only trusted for detections long enough to be meaningful:
  // a 1-2 token detection appears in half a document and would match anything.
  const tooShort = matchTextToLayout(
    'The court denied the motion for the reasons stated on the record.',
    new Map([[1, { lines: [{ text: 'The court', region: 'title' }] }]]),
  );
  assert.equal(tooShort.lines[0].role, 'body');
  assert.equal(tooShort.hasTitle, false);
}

// ---------------------------------------------------------------------------
// inferRolesFromText: structure from the characters alone, no layout call
// ---------------------------------------------------------------------------

// The real filing this feature was built from (a scanned Government's Motion
// to Dismiss Indictment, D. N. Mar. I.), as pdf.js extracts it once the
// pleading-paper gutter numbers are stripped. The deployed layout service
// produced nothing usable for this document, and the import fell all the way
// back to flat paragraphs — every structural cue it needed was in the text.
{
  const real = [
    'LEONARDO M. RAPADAS',
    'United States Attorney',
    'JAMIE D. BOWERS',
    'Assistant United States Attorney For The Northern Manana Islands',
    'MARIANA ISLANDS B Y (Deputy Clerk) Horiguchi Building, Third Floor',
    'Saipan, M P 96950-0377 Telephone: (670) 236-2986 Fax: (670) 236-2985',
    'Attorneys for United States of America',
    'UNITED STATES DISTRICT COURT',
    'NORTHERN MARIANA ISLANDS',
    'UNITED STATES OF AMERICA ) Case No. CR 05-00022 ) Plaintiff,',
    "V. ) GOVERNMENT'S MOTION TO",
    ') DISMISS INDICTMENT',
    'DAI,XIAOJUN, )',
    'Defendant.',
    'Comes, now the United States of America and pursuant to Rule 48(a).',
    'Respectfully submitted, this day of January, 2006.',
    'LEONARDO M. RAPADAS',
    'United States Attorney',
  ].join('\n');
  const { lines, hasTitle, hasTable } = inferRolesFromText(real, {
    isHeadingLike: looksLikeHeading,
    isSignatureCue: matchesSignatureCue,
  });
  assert.equal(hasTitle, true);
  assert.equal(hasTable, true);

  const roleOf = (text) => lines.find((line) => line.text === text)?.role;

  // The court name directly above the caption is the heading.
  assert.equal(roleOf('UNITED STATES DISTRICT COURT'), 'title');
  assert.equal(roleOf('NORTHERN MARIANA ISLANDS'), 'title');

  // The caption is the run of lines whose ')' column rule closes brackets it
  // never opened.
  assert.equal(roleOf('UNITED STATES OF AMERICA ) Case No. CR 05-00022 ) Plaintiff,'), 'table');
  assert.equal(roleOf("V. ) GOVERNMENT'S MOTION TO"), 'table');
  assert.equal(roleOf(') DISMISS INDICTMENT'), 'table');
  assert.equal(roleOf('DAI,XIAOJUN, )'), 'table');

  // Letterhead above the caption stays body — including the all-caps attorney
  // name, which is heading-shaped but isn't contiguous with the caption.
  assert.equal(roleOf('LEONARDO M. RAPADAS'), 'body');
  assert.equal(roleOf('Attorneys for United States of America'), 'body');

  // A phone number closes every bracket it opens, so it is never a caption
  // line — this is what separates the column rule from ordinary parentheses.
  assert.equal(roleOf('Saipan, M P 96950-0377 Telephone: (670) 236-2986 Fax: (670) 236-2985'), 'body');
  assert.equal(roleOf('MARIANA ISLANDS B Y (Deputy Clerk) Horiguchi Building, Third Floor'), 'body');

  assert.equal(roleOf('Comes, now the United States of America and pursuant to Rule 48(a).'), 'body');
}

// A section heading after the caption is a real heading; an all-caps line
// after the signature cue is the signer's name and must not become one.
{
  const { lines } = inferRolesFromText([
    'UNITED STATES DISTRICT COURT',
    'PLAINTIFF ) Case No. 1',
    'DEFENDANT )',
    'ARGUMENT',
    'The motion should be granted.',
    'Respectfully submitted,',
    'JANE DOE',
  ].join('\n'), { isHeadingLike: looksLikeHeading, isSignatureCue: matchesSignatureCue });
  const roleOf = (text) => lines.find((line) => line.text === text)?.role;
  assert.equal(roleOf('ARGUMENT'), 'title');
  assert.equal(roleOf('JANE DOE'), 'body');
}

// Ordinary prose with a stray unbalanced bracket is not a caption: a caption
// is several such lines running together, never one.
{
  const { hasTable, hasTitle } = inferRolesFromText(
    'The court denied the motion.\nSee Smith v. Jones ) for the full history.\nIt is so ordered.',
    { isHeadingLike: looksLikeHeading, isSignatureCue: matchesSignatureCue },
  );
  assert.equal(hasTable, false);
  assert.equal(hasTitle, false);
}

// No heuristics supplied at all still returns a valid, body-only result
// rather than throwing.
{
  const { lines, hasTitle, hasTable } = inferRolesFromText('A ) B\nC ) D');
  assert.equal(lines.length, 2);
  assert.equal(hasTitle, false);
  assert.equal(hasTable, true);
}
assert.deepEqual(inferRolesFromText(''), { lines: [], hasTitle: false, hasTable: false });

// ---------------------------------------------------------------------------
// buildGeometryPages: real column/heading positions from RapidOCR coordinates
// ---------------------------------------------------------------------------
//
// Modeled on the actual scanned filing this feature targets (United States
// v. Dai, Xiaojun, D. N. Mar. I. CR 05-00022, Document 48) -- a centered
// court heading over a genuine two-column caption whose ')' rule repeats on
// its own row with no left-side content at all, exactly as the real page
// prints it. RapidOCR reports each visually distinct region as its own box
// (poly, in image-pixel space, y increasing downward) rather than merging a
// caption row into one string the way pdf.js's baseline clustering does --
// this is what buildGeometryPages recovers real column positions from.
{
  const box = (text, left, top, right, bottom) => ({
    text,
    poly: [[left, top], [right, top], [right, bottom], [left, bottom]],
    score: 0.92,
    region: 'text',
  });

  const PAGE_WIDTH = 1700;
  const PAGE_HEIGHT = 2200;
  const layout = {
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    lines: [
      // Centered court heading, two lines.
      box('UNITED STATES DISTRICT COURT', 600, 200, 1100, 240),
      box('NORTHERN MARIANA ISLANDS', 650, 250, 1050, 290),
      // Caption: left column, rule column, right column, each its own box.
      box('UNITED STATES OF AMERICA', 150, 340, 550, 380),
      box(')', 570, 340, 590, 380),
      box('Case No. CR 05-00022', 650, 340, 1050, 380),
      box(')', 570, 400, 590, 440), // a blank spacer row: only the rule survives
      box('Plaintiff,', 150, 460, 350, 500),
      box(')', 570, 460, 590, 500),
      box('V.', 150, 520, 200, 560),
      box(')', 570, 520, 590, 560),
      box("GOVERNMENT'S MOTION TO", 650, 520, 1150, 560),
      box(')', 570, 580, 590, 620),
      box('DISMISS INDICTMENT', 650, 580, 1050, 620),
      box('DAI, XIAOJUN,', 150, 640, 450, 680),
      box(')', 570, 640, 590, 680),
    ],
  };

  const plainText = [
    'UNITED STATES DISTRICT COURT',
    'NORTHERN MARIANA ISLANDS',
    'UNITED STATES OF AMERICA ) Case No. CR 05-00022',
    ')',
    'Plaintiff, )',
    'V. ) GOVERNMENT\'S MOTION TO',
    ') DISMISS INDICTMENT',
    'DAI, XIAOJUN, )',
    'Comes, now the United States of America and pursuant to Rule 48(a) of the Federal Rules of Criminal Procedure, respectfully seeks leave of this Court.',
  ].join('\n');

  const geometryPages = buildGeometryPages(plainText, new Map([[1, layout]]));
  assert.equal(geometryPages.length, 1);
  assert.equal(geometryPages[0].pageIndex, 0);
  // Every plain_text line survives, including the pure-rule spacer row and
  // the trailing body paragraph this layout has no boxes for at all.
  assert.equal(geometryPages[0].lines.length, 9);

  const doc = layoutPagesToTiptapDocument(geometryPages);
  assert.ok(doc, 'geometry-anchored OCR lines must reconstruct into a real document');

  // The two heading lines become real heading nodes inside one courtHeading
  // block, keeping their real centering -- not flattened into ordinary body
  // paragraphs, and not force-fit into a table.
  assert.equal(doc.content[0].type, 'courtHeading');
  assert.equal(doc.content[0].content[0].attrs?.textAlign, 'center');
  assert.equal(nodeText(doc.content[0].content[0]), 'UNITED STATES DISTRICT COURT');
  assert.equal(doc.content[0].content[1].attrs?.textAlign, 'center');
  assert.equal(nodeText(doc.content[0].content[1]), 'NORTHERN MARIANA ISLANDS');

  // The caption reconstructs as one captionBlock of six real, individually
  // positioned lines -- not a single table row cramming every line together
  // (the old text-heuristic behavior), and NOT a ProseMirror `table` either:
  // the source page has no grid, no header row, no cell borders, just text
  // sitting at real x positions on each line, which is exactly what
  // splitLine is for. The pure-rule spacer row survives as an atomic drawn
  // brace rather than editable text, and the final node is the boundary rule.
  assert.equal(doc.content[1].type, 'captionBlock');
  assert.equal(doc.content[1].attrs.caseNumber, 'Case No. CR 05-00022');
  assert.equal(doc.content[1].attrs.documentTitle, "GOVERNMENT'S MOTION TO DISMISS INDICTMENT");
  const captionRows = doc.content[1].content;
  const segmentText = (splitLineNode) => splitLineNode.content.map((segment) => segment.type === 'structuralElement' ? ')' : nodeText(segment));
  assert.equal(captionRows[0].type, 'splitLine');
  assert.deepEqual(segmentText(captionRows[0]), ['UNITED STATES OF AMERICA', ')', 'Case No. CR 05-00022']);
  assert.equal(captionRows[1].type, 'splitLine');
  assert.deepEqual(segmentText(captionRows[1]), [')']);
  assert.equal(captionRows[2].type, 'splitLine');
  assert.deepEqual(segmentText(captionRows[2]), ['Plaintiff,', ')']);
  assert.equal(captionRows[3].type, 'splitLine');
  // Each title line stays on its own source row; the two lines are one
  // field group, so the structure view edits them as one title.
  assert.deepEqual(segmentText(captionRows[3]), ['V.', ')', "GOVERNMENT'S MOTION TO"]);
  assert.equal(captionRows[4].type, 'splitLine');
  assert.deepEqual(segmentText(captionRows[4]), [')', 'DISMISS INDICTMENT']);
  assert.deepEqual(fieldValues(doc.content[1]), [
    ['partyName', 'UNITED STATES OF AMERICA'],
    ['caseNumber', 'CR 05-00022'],
    ['partyRole', 'Plaintiff'],
    ['documentTitle', "GOVERNMENT'S MOTION TO\nDISMISS INDICTMENT"],
    ['partyName', 'DAI, XIAOJUN'],
  ]);
  assert.equal(captionRows[5].type, 'splitLine');
  assert.deepEqual(segmentText(captionRows[5]), ['DAI, XIAOJUN,', ')']);
  assert.equal(captionRows.at(-1).attrs.structuralRole, 'caption-rule');

  // The trailing body paragraph -- no RapidOCR box at all -- still comes
  // through whole, as ordinary flowing text, rather than being dropped.
  const bodyText = doc.content[doc.content.length - 1].content[0].text;
  assert.match(bodyText, /^Comes, now the United States.*this Court\.$/);
}

console.log('Pleading structure matching tests passed.');
