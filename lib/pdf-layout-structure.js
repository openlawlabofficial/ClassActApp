// Reconstructs a filing's structure from the coordinates the PDF states
// exactly, rather than inferring it from a flattened string.
//
// pdf.js's getTextContent() returns each text run's exact position and
// width (lib/pdf-text-layout.js turns those into positioned lines). That is
// enough to recover alignment, real caption columns, paragraphs, indents
// and line spacing without a network call or a trained model. The same
// engine also runs on OCR geometry (lib/pleading-structure.js's
// buildGeometryPages) for scanned filings.
//
// Conversion runs in two passes:
//
//   1. Clean and describe every line of the whole document: drop the CM/ECF
//      header, a clerk's FILED stamp, margin line numbers, footer page
//      numbers and running headers/footers; split a caption brace fused
//      into its text; measure the text column's margins; and tag each line
//      with its alignment, columns and position.
//   2. Read the lines in the fixed order a filing follows: an optional
//      attorney letterhead, the court heading, the caption, the title, then
//      the body, in which closings, signature blocks, certificates and a
//      proposed order are recognised wherever they occur.
//
// Lines are read as one stream across pages, so a paragraph that continues
// onto the next page stays one paragraph, and a signature block that
// starts at the top of a later page is never mistaken for a letterhead.

import { createDraftBlockId } from './utils.js';
import {
  ECF_STAMP_LINE_PATTERN,
  LEADING_NUMBER_PATTERN,
  STANDALONE_NUMBER_PATTERN,
  looksLikeNumberedPleadingPaper,
} from './recap-client.js';
import { looksLikeHeading } from './document-template-converter.js';
import { hasNumberingPrefix, headingLevelFor } from './legal-numbering.js';
import {
  ADDRESS_PATTERN,
  BAR_NUMBER_PATTERN,
  EMAIL_PATTERN,
  FIRM_PATTERN,
  PHONE_PATTERN,
  REPRESENTATION_PATTERN,
  SIGNER_TITLE_PATTERN,
  attorneyLineContent,
  captionNameContent,
  caseNumberContent,
  closingContent as buildClosingContent,
  courtHeadingContent,
  createFieldGroupId,
  fieldNode,
  hearingLineContent,
  isPartyRoleText,
  isPartySeparatorText,
  representationContent,
  signatureLineContent,
  captionPartyContent,
} from './recap-structured-content.js';

// A line starting right of this fraction of page width is positioned on the
// right-hand side (a signature block, a date line), not merely indented.
const RIGHT_BLOCK_MIN_LEFT = 0.5;
// The signature column starts this far across the text column.
const SIGNATURE_COLUMN_FRACTION = 0.4;
// A horizontal gap this many times the font size marks a column boundary
// rather than an ordinary inter-word space (a word space is about 0.28x).
const COLUMN_GAP_RATIO = 1.2;
// A run made only of bracket/pipe characters is a caption's drawn column
// rule, not content. It always bounds a column, however tight its spacing.
const COLUMN_RULE_PATTERN = /^[)(|]+$/;
// Paragraph-break thresholds, as multiples of the expected line spacing. A
// modest gap needs corroboration (the previous line finished a sentence or
// fell short of the margin); a large one is decisive on its own.
const PARAGRAPH_GAP_RATIO = 1.5;
const STRONG_PARAGRAPH_GAP_RATIO = 2.4;
// Within a paragraph whose own spacing is already known, smaller ratios
// suffice: the reference is exact rather than a page-wide estimate.
const BUFFER_GAP_RATIO = 1.3;
const BUFFER_STRONG_GAP_RATIO = 1.75;
const SENTENCE_END_PATTERN = /[.!?:;"'’”)\]]\s*$/;
const SHORT_LINE_RATIO = 2.5;
// Pleading paper's margin line count (see stripGutterNumbers).
const GUTTER_NUMBER_PATTERN = /^\d{1,2}$/;
const GUTTER_MIN_SHARE = 0.4;
const GUTTER_MIN_LINES = 3;
// Page furniture lives in these bands, as fractions of the page height
// measured from the bottom (footer) and top (header) edges.
const FOOTER_BAND = 0.11;
const HEADER_BAND = 0.09;
const PAGE_NUMBER_PATTERN = /^(?:[-–—]\s*)?(?:page\s+)?\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?(?:\s*[-–—])?$/i;
// A letterhead entry is short: a name, a title, a street address.
const LETTERHEAD_MAX_WORDS = 12;
// Fewer rows than this is a split line, not a table.
const MIN_TABLE_ROWS = 3;

const COURT_NAME_PATTERN = /\b(?:court|tribunal)\b/i;
const NAMED_COURT_PATTERN = /\b(?:(?:district|bankruptcy|supreme|superior|circuit|county|claims|tax|appellate)\s+court|court\s+of\s+(?:appeals|claims|federal claims|international trade)|judicial\s+panel)\b/i;
const COURT_DIVISION_PATTERN = /\b(?:district|division|circuit|county|parish|state|commonwealth|islands?|territory|of\s+[A-Z])\b/i;
const CLOSING_CUE_PATTERN = /^(?:respectfully\s+submitted|dated\s+this|respectfully,?$|sincerely,?$)/i;
const APPROVAL_CUE_PATTERN = /^approved\s+(?:by|as\s+to\s+form)/i;
const SIGNATURE_CUE_PATTERN = /^(?:by\s*:|\/s\/|s\/\s*\S)|(?:attorneys?|counsel)\s+for\s+\S|^_{5,}|\b(?:judge|magistrate|esq\.?|pro\s+se)\b/i;
const DATED_PATTERN = /^(?:dated|date|executed(?:\s+on)?|signed(?:\s+on)?)\b\s*:?/i;
const CERTIFICATE_HEADING_PATTERN = /\bcertificat(?:e|ion)\b/i;
const ORDER_HEADING_PATTERN = /^\[?\s*(?:proposed\s*\]?\s*)?order\b(?!\s+to\s+show)|^\[proposed\]\s+order\b/i;
const NUMBER_MARKER_PATTERN = /^(?:[IVXLCDM]{1,7}|[A-Z]|\d{1,3}|[a-z])[.)]$|^\((?:[a-z]|\d{1,3}|[ivx]{1,5})\)$/;
const VENUE_PATTERN = /\bss\.?$/i;

// ---------------------------------------------------------------------------
// Node builders

function marksFor({ bold, italic } = {}) {
  const marks = [];
  if (bold) marks.push({ type: 'bold' });
  if (italic) marks.push({ type: 'italic' });
  return marks;
}

function textNode(text, style = {}) {
  if (!text) return undefined;
  const marks = marksFor(style);
  return [{ type: 'text', text, ...(marks.length ? { marks } : {}) }];
}

function cleanAttrs(attrs) {
  return Object.fromEntries(Object.entries(attrs).filter(([, value]) => value !== null && value !== undefined && value !== ''));
}

function layoutAttrs({ align, indent, firstLineIndent, lineSpacing, sourcePage, lineRole } = {}) {
  return cleanAttrs({
    textAlign: align === 'center' ? 'center' : null,
    indent: indent > 1 ? round1(indent) : null,
    firstLineIndent: Math.abs(firstLineIndent || 0) > 1 ? round1(firstLineIndent) : null,
    lineSpacing: lineSpacing || null,
    sourcePage: sourcePage || null,
    lineRole: lineRole || null,
  });
}

function paragraph(text, options = {}) {
  return {
    type: 'paragraph',
    attrs: { id: createDraftBlockId(), ...layoutAttrs(options) },
    content: options.content || textNode(text, options),
  };
}

function heading(text, options = {}) {
  return {
    type: 'heading',
    attrs: { id: createDraftBlockId(), level: options.level || headingLevelFor(text), ...layoutAttrs(options) },
    content: options.content || textNode(text, options),
  };
}

function structuredSection(type, content, extraAttrs = {}) {
  return {
    type,
    attrs: { id: createDraftBlockId(), ...cleanAttrs(extraAttrs) },
    content: content.length ? content : [{ type: 'paragraph' }],
  };
}

function structuralElement(structuralRole, gap = 0) {
  return { type: 'structuralElement', attrs: { id: createDraftBlockId(), structuralRole, gap } };
}

function splitLineSegment(content, gap) {
  return { type: 'splitLineSegment', attrs: { id: createDraftBlockId(), gap }, content };
}

function tableCell(text) {
  return { type: 'tableCell', content: [paragraph(text || '')] };
}

// ---------------------------------------------------------------------------
// Numeric helpers

function round1(value) {
  return Math.round(value * 10) / 10;
}

function modalValue(values, bucketSize = 1) {
  const counts = new Map();
  let best = 0;
  let bestCount = 0;
  values.forEach((value) => {
    const bucket = Math.round(value / bucketSize) * bucketSize;
    const count = (counts.get(bucket) || 0) + 1;
    counts.set(bucket, count);
    if (count > bestCount) {
      bestCount = count;
      best = bucket;
    }
  });
  return best;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

function isPositioned(line) {
  return Number.isFinite(line?.left) && Number.isFinite(line?.right);
}

function fontSizeOf(line) {
  return line?.fontSize > 0 ? line.fontSize : 12;
}

function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function isUpperText(text) {
  const value = String(text || '');
  return /[A-Z]/.test(value) && value === value.toUpperCase();
}

// Rounds a measured line spacing (baseline gap / font size) to the nearest
// 0.05: precise enough to reproduce the page, coarse enough that jitter in
// the source does not produce a different value for every paragraph.
function spacingRatio(gap, fontSize) {
  if (!(gap > 0) || !(fontSize > 0)) return null;
  const ratio = gap / fontSize;
  if (ratio < 0.8 || ratio > 4) return null;
  return Math.round(ratio * 20) / 20;
}

// ---------------------------------------------------------------------------
// Pass 1a: page cleanup

// Drops pleading paper's margin line count using position: the number is a
// bare run set clearly left of the text it precedes, every such number sits
// in one narrow column, and the shape repeats down the page.
function stripGutterNumbers(lines) {
  const startsWithBareNumber = (line) => GUTTER_NUMBER_PATTERN.test((line.runs?.[0]?.text || '').trim());
  const standsApart = (line) => startsWithBareNumber(line)
    && (line.runs.length === 1 || line.runs[1].left - line.runs[0].right > fontSizeOf(line));
  const apart = lines.filter(standsApart);
  if (apart.length < GUTTER_MIN_LINES) return lines;
  const columnRight = median(apart.map((line) => line.runs[0].right));
  const inColumn = (line) => Math.abs(line.runs[0].right - columnRight) <= fontSizeOf(line) / 2;
  const candidates = apart.filter(inColumn);
  if (candidates.length < GUTTER_MIN_LINES || candidates.length < lines.length * GUTTER_MIN_SHARE) return lines;
  const inGutter = (line) => startsWithBareNumber(line) && inColumn(line);
  return lines.flatMap((line) => {
    if (!inGutter(line)) return [line];
    const runs = line.runs.slice(1);
    if (!runs.length) return [];
    return [{
      ...line,
      runs,
      text: runs.map((run) => run.text).join(' ').trim(),
      left: Math.min(...runs.map((run) => run.left)),
      right: Math.max(...runs.map((run) => run.right)),
    }];
  });
}

// Catches a gutter number fused into the same run as the word after it,
// using the same running-count check the plain-text path relies on.
function stripSequencedGutterNumbers(lines) {
  const pageText = lines.map((line) => line.text).join('\n');
  if (!looksLikeNumberedPleadingPaper(pageText)) return lines;
  return lines
    .map((line) => {
      const text = line.text.trim();
      if (STANDALONE_NUMBER_PATTERN.test(text)) return { ...line, text: '', runs: [] };
      const match = text.match(LEADING_NUMBER_PATTERN);
      if (!match) return line;
      const runs = line.runs || [];
      const firstRunIsJustTheNumber = runs.length > 1 && STANDALONE_NUMBER_PATTERN.test((runs[0].text || '').trim());
      const nextRuns = firstRunIsJustTheNumber
        ? runs.slice(1)
        : runs.map((run, index) => (index === 0 ? { ...run, text: run.text.replace(LEADING_NUMBER_PATTERN, '') } : run));
      const positioned = nextRuns.filter((run) => Number.isFinite(run.left));
      return {
        ...line,
        text: text.slice(match[0].length),
        runs: nextRuns,
        left: positioned.length ? Math.min(...positioned.map((run) => run.left)) : line.left,
        right: positioned.length ? Math.max(...positioned.map((run) => run.right)) : line.right,
      };
    })
    .filter((line) => line.text.trim());
}

// Position alone is not stamp evidence: later pages often start with
// counsel's signature in this corner. Remove only a compact first-page stamp
// with an explicit filing/receipt/clerk cue, and never a column of text that
// continues below the corner.
function stripTopCornerStamp(lines, pageWidth) {
  if (lines.length < 2) return lines;
  const positioned = lines.filter(isPositioned);
  if (!positioned.length) return lines;
  const height = modalValue(positioned.map(fontSizeOf)) || 12;
  const band = Math.max(...positioned.map((line) => line.top)) - height * 6;
  const candidates = positioned.filter((line) => line.top >= band
    && line.left >= pageWidth * 0.5 && wordCount(line.text) <= 8);
  if (!candidates.some((line) => /^(?:FILED|RECEIVED)\b|^CLERK\b/i.test(line.text.trim()))) return lines;
  const continues = candidates.some((line) => {
    const column = positioned.filter((other) => Math.abs(other.left - line.left) < height / 2);
    return column.length >= 3 && column.some((other) => other.top < band);
  });
  if (continues) return lines;
  const stamp = new Set(candidates.filter((line) => /^(?:FILED|RECEIVED|CLERK)\b/i.test(line.text.trim())
    || /^(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\.?\s+\d{1,2}[, ]+\d{4}$/i.test(line.text.trim())
    || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(line.text.trim())
    || /\b(?:U\.?S\.?|DISTRICT|BANKRUPTCY)\s+COURT\b/i.test(line.text.trim()) && /\bclerk\b/i.test(line.text)));
  return lines.filter((line) => !stamp.has(line));
}

function inFooterBand(line, page) {
  return page.height > 0 && line.top >= -1 && line.top < page.height * FOOTER_BAND;
}

function inHeaderBand(line, page) {
  return page.height > 0 && line.top <= page.height + 1 && line.top > page.height * (1 - HEADER_BAND);
}

function furnitureKey(text) {
  return String(text || '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

// A caption brace the PDF set inside the same text run as the party name
// ("STEPHONA STOKES, on behalf of )") is split back off once the page's
// brace column is known, so caption detection sees the row's real columns.
function splitFusedBraces(lines) {
  const braceRuns = lines.flatMap((line) => (line.runs || []).filter((run) => COLUMN_RULE_PATTERN.test(run.text) && Number.isFinite(run.left)));
  if (braceRuns.length < 2) return lines;
  const braceRight = median(braceRuns.map((run) => run.right));
  const braceWidth = Math.max(2, median(braceRuns.map((run) => run.right - run.left)));
  return lines.map((line) => {
    let changed = false;
    const runs = (line.runs || []).flatMap((run) => {
      const match = /^(.*\S)\s+([)|])$/.exec(run.text || '');
      if (!match || !Number.isFinite(run.right) || Math.abs(run.right - braceRight) > fontSizeOf(line) * 0.75) return [run];
      changed = true;
      return [
        { ...run, text: match[1], right: braceRight - braceWidth - fontSizeOf(line) * 0.3 },
        { text: match[2], left: braceRight - braceWidth, right: braceRight },
      ];
    });
    return changed ? { ...line, runs } : line;
  });
}

// pdf.js reports positions in PDF user space (y upward from the bottom);
// OCR geometry (lib/pleading-structure.js) reports negated image rows. Both
// become "distance from the page's bottom edge" here so footer and header
// bands mean the same thing for every source.
function normalizePage(page, pageIndex) {
  const width = page?.width || 612;
  const height = page?.height || 0;
  const image = page?.coordinateSpace === 'image';
  const lines = (page?.lines || [])
    .filter((line) => line && String(line.text || '').trim())
    .map((line) => ({
      ...line,
      text: String(line.text).replace(/\s+/g, ' ').trim(),
      runs: (line.runs?.length ? line.runs : [{ text: line.text, left: line.left, right: line.right }])
        .map((run) => ({ ...run, text: String(run.text || '').trim() }))
        .filter((run) => run.text),
      top: image && Number.isFinite(line.top) ? height + line.top : line.top,
      pageIndex,
    }));
  return { width, height, pageIndex, lines };
}

// Cleans every page and records what was removed as page furniture, so the
// template can show it as its own running footer and page numbers.
function cleanPages(rawPages, firstPageIndex = 0) {
  const pages = rawPages.map((page, offset) => {
    const pageIndex = firstPageIndex + offset;
    const normalized = normalizePage(page, pageIndex);
    let lines = normalized.lines.filter((line) => !ECF_STAMP_LINE_PATTERN.test(line.text));
    if (pageIndex === 0) lines = stripTopCornerStamp(lines, normalized.width);
    lines = stripSequencedGutterNumbers(lines).filter((line) => line.text.trim());
    lines = stripGutterNumbers(lines).filter((line) => line.text.trim());
    return { ...normalized, lines };
  });

  const pageNumbers = [];
  pages.forEach((page) => {
    page.lines = page.lines.filter((line) => {
      if (!PAGE_NUMBER_PATTERN.test(line.text)) return true;
      const footer = inFooterBand(line, page);
      if (!footer && !inHeaderBand(line, page)) return true;
      pageNumbers.push({ page: page.pageIndex + 1, text: line.text, position: footer ? 'bottom' : 'top', align: line });
      return false;
    });
  });

  // Running headers and footers repeat in the same band on most pages.
  const repeated = new Map();
  pages.forEach((page) => {
    const seen = new Set();
    page.lines.forEach((line) => {
      const band = inFooterBand(line, page) ? 'footer' : (inHeaderBand(line, page) ? 'header' : null);
      if (!band) return;
      const key = `${band}:${furnitureKey(line.text)}`;
      if (seen.has(key)) return;
      seen.add(key);
      repeated.set(key, [...(repeated.get(key) || []), line]);
    });
  });
  const running = new Set();
  let footerText = '';
  let headerText = '';
  repeated.forEach((lines, key) => {
    if (pages.length < 2 || lines.length < 2 || lines.length < pages.length * 0.5) return;
    lines.forEach((line) => running.add(line));
    if (key.startsWith('footer:') && !footerText && /[a-z]/i.test(lines[0].text)) footerText = lines[0].text;
    if (key.startsWith('header:') && !headerText && /[a-z]/i.test(lines[0].text)) headerText = lines[0].text;
  });
  // Later pages often repeat the case number as a running header that page
  // one carries in its caption instead.
  const firstPageText = new Set((pages[0]?.lines || []).map((line) => furnitureKey(line.text)));
  pages.forEach((page, offset) => {
    if (offset === 0) return;
    page.lines.forEach((line) => {
      if (inHeaderBand(line, page) && /\bno\.\s*\S*\d/i.test(line.text) && firstPageText.has(furnitureKey(line.text))) running.add(line);
    });
  });
  pages.forEach((page) => {
    page.lines = splitFusedBraces(page.lines.filter((line) => !running.has(line)));
  });

  const pageWidth = pages[0]?.width || 612;
  const numberPosition = (() => {
    if (!pageNumbers.length) return null;
    const sample = pageNumbers[0];
    const line = sample.align;
    const center = isPositioned(line) ? (line.left + line.right) / 2 : pageWidth / 2;
    const horizontal = center > pageWidth * 0.62 ? 'right' : (center < pageWidth * 0.38 ? 'left' : 'center');
    return `${sample.position}-${horizontal}`;
  })();
  return {
    pages,
    furniture: {
      footerText,
      headerText,
      pageNumbers: pageNumbers.map(({ page, text }) => ({ page, text })),
      pageNumberPosition: numberPosition,
    },
  };
}

// ---------------------------------------------------------------------------
// Pass 1b: columns, margins and alignment

// Splits a line into columns wherever its runs are separated by a gap far
// wider than a word space. Keeps each column's own x-bounds so a caption's
// columns can be aligned across rows by real position.
function splitIntoColumnRuns(line) {
  const runs = (line.runs || []).filter((run) => Number.isFinite(run.left) && Number.isFinite(run.right));
  if (runs.length < 2) return [{ text: line.text, left: line.left, right: line.right }];
  const threshold = Math.max(fontSizeOf(line), 1) * COLUMN_GAP_RATIO;
  const columns = [];
  let current = [runs[0]];
  for (let i = 1; i < runs.length; i += 1) {
    const previous = current[current.length - 1];
    const wideGap = runs[i].left - previous.right > threshold;
    const acrossRule = COLUMN_RULE_PATTERN.test(runs[i].text) || COLUMN_RULE_PATTERN.test(previous.text);
    if (wideGap || acrossRule) {
      columns.push(current);
      current = [runs[i]];
    } else current.push(runs[i]);
  }
  columns.push(current);
  return columns
    .map((group) => ({
      text: group.map((run) => run.text).join(' ').replace(/\s+/g, ' ').trim(),
      left: Math.min(...group.map((run) => run.left)),
      right: Math.max(...group.map((run) => run.right)),
    }))
    .filter((column) => column.text);
}

export function splitIntoColumns(line) {
  return splitIntoColumnRuns(line).map((column) => column.text);
}

// The text column's left and right edges. The left edge is the leftmost x
// that a fair share of lines start at -- counting caption and signature rows
// by their first column -- not the most common one: in a brief of short
// double-spaced paragraphs, indented first lines can outnumber the lines
// flush against the margin. The right edge comes from lines wide enough to
// be body text; a centred heading or a short last line says nothing about it.
function measureMargins(lines, pageWidth) {
  const positioned = lines.filter(isPositioned);
  if (!positioned.length) return null;
  const starts = positioned.map((line) => {
    const firstRun = (line.runs || []).find((run) => Number.isFinite(run.left) && !COLUMN_RULE_PATTERN.test(run.text));
    return firstRun ? Math.min(line.left, firstRun.left) : line.left;
  });
  const counts = new Map();
  starts.forEach((value) => {
    const bucket = Math.round(value / 2) * 2;
    counts.set(bucket, (counts.get(bucket) || 0) + 1);
  });
  const threshold = Math.max(2, Math.ceil(positioned.length * 0.08));
  const populated = [...counts.entries()].filter(([, count]) => count >= threshold).map(([bucket]) => bucket);
  const left = populated.length
    ? Math.min(...starts.filter((value) => Math.abs(Math.round(value / 2) * 2 - Math.min(...populated)) < 0.01))
    : Math.min(...starts);
  const wide = positioned.filter((line) => line.right - line.left >= pageWidth * 0.45 && splitIntoColumnRuns(line).length === 1);
  const symmetric = pageWidth - left;
  let right = symmetric;
  if (wide.length >= 4) {
    const measured = percentile(wide.map((line) => line.right), 0.9);
    right = Math.abs(measured - symmetric) < pageWidth * 0.08 ? Math.max(measured, symmetric) : measured;
  }
  return { left, right: Math.max(right, left + pageWidth * 0.3), wideLines: wide.length + (populated.length ? 1 : 0) };
}

// Centred only when indented from both measured margins by at least about
// two character widths, by roughly equal amounts. Midpoint-on-the-page alone
// called every full-width body line "centred".
export function alignmentOf(line, pageWidth, margins = { left: 72, right: pageWidth - 72 }) {
  if (!isPositioned(line)) return null;
  const size = fontSizeOf(line);
  const insetLeft = line.left - margins.left;
  const insetRight = margins.right - line.right;
  const tolerance = Math.max(size, pageWidth * 0.02);
  if (insetLeft >= size && insetRight >= size && Math.abs(insetLeft - insetRight) <= tolerance * 2) return 'center';
  if (line.left >= pageWidth * RIGHT_BLOCK_MIN_LEFT) return 'right';
  return null;
}

function reachesRightMargin(line, margins) {
  return isPositioned(line) && margins.right - line.right <= fontSizeOf(line) * SHORT_LINE_RATIO;
}

function paragraphEndsHere(previous, margins) {
  if (!previous) return false;
  if (SENTENCE_END_PATTERN.test(previous.text.trim())) return true;
  return isPositioned(previous) && !reachesRightMargin(previous, margins);
}

// A numbering marker set apart from its text by a tab ("I.      INTRODUCTION")
// is one line, not two columns.
function mergeMarkerColumns(line) {
  const columns = splitIntoColumnRuns(line);
  if (columns.length < 2 || !NUMBER_MARKER_PATTERN.test(columns[0].text)) return line;
  const rest = columns.slice(1);
  if (rest.some((column) => COLUMN_RULE_PATTERN.test(column.text))) return line;
  const text = `${columns[0].text} ${rest.map((column) => column.text).join(' ')}`;
  return { ...line, text, runs: [{ text, left: columns[0].left, right: columns.at(-1).right }] };
}

// A justified body line can space its words widely, but it is still one
// line of prose: it spans the text column and no gap approaches a column
// gutter.
function isJustifiedProse(line, margins) {
  const runs = (line.runs || []).filter((run) => Number.isFinite(run.left));
  if (runs.length < 3 || !isPositioned(line)) return false;
  if (runs.some((run) => COLUMN_RULE_PATTERN.test(run.text))) return false;
  if (Math.abs(line.left - margins.left) > fontSizeOf(line) * 4 || margins.right - line.right > fontSizeOf(line)) return false;
  const gaps = runs.slice(1).map((run, index) => run.left - runs[index].right);
  return Math.max(...gaps) < fontSizeOf(line) * 2.5;
}

// Describes every line: its columns, alignment and position relative to the
// text column. Block quotes and indented first lines can share the page's
// midpoint by accident; a run of lines sharing one left edge with any
// non-centred member is left-aligned text, not a stack of centred lines.
function describeLines(pages, documentMargins) {
  const stream = [];
  pages.forEach((page) => {
    const pageMargins = (() => {
      const measured = measureMargins(page.lines, page.width);
      if (measured && (measured.wideLines >= 4 || !documentMargins)) return measured;
      return documentMargins || measured || { left: 72, right: page.width - 72 };
    })();
    const lines = page.lines.map((raw) => {
      let line = mergeMarkerColumns(raw);
      if (isJustifiedProse(line, pageMargins)) line = { ...line, runs: [{ text: line.text, left: line.left, right: line.right }] };
      const columns = splitIntoColumnRuns(line);
      return {
        ...line,
        page: page.pageIndex + 1,
        pageWidth: page.width,
        pageHeight: page.height,
        margins: pageMargins,
        columns,
        align: columns.length > 1 ? null : alignmentOf(line, page.width, pageMargins),
      };
    });
    // Shared-left-edge runs: a block quote or same-width title lines.
    for (let start = 0; start < lines.length;) {
      let end = start + 1;
      while (end < lines.length && lines[end].columns.length === 1 && lines[start].columns.length === 1
        && isPositioned(lines[end]) && isPositioned(lines[start])
        && Math.abs(lines[end].left - lines[start].left) <= 1.5
        && lines[end - 1].top - lines[end].top <= fontSizeOf(lines[end]) * 3) end += 1;
      const run = lines.slice(start, end);
      if (run.length >= 2 && run.some((line) => line.align === 'center') && run.some((line) => line.align !== 'center')) {
        run.forEach((line) => { line.align = null; });
      }
      start = end;
    }
    // Block quotes: two or more wrapped lines sharing an indent on both
    // sides, spaced tighter than the text around them (or three or more
    // lines). Their lines continue one paragraph even though each one stops
    // short of the text column's right margin.
    for (let start = 0; start < lines.length;) {
      let end = start + 1;
      const first = lines[start];
      // A heading at the quote's indent is not part of it, nor is a line in a
      // different weight or slant.
      const indented = (line) => line.columns.length === 1 && isPositioned(line) && line.align !== 'center'
        && line.left - pageMargins.left > fontSizeOf(line) * 1.5 && line.left < signatureColumnStartFor(pageMargins)
        && !isNumberedHeading({ ...line, margins: pageMargins }) && line.bold === first.bold && line.italic === first.italic;
      if (!indented(first)) {
        start += 1;
        continue;
      }
      while (end < lines.length && indented(lines[end]) && Math.abs(lines[end].left - first.left) <= 1.5
        && lines[end].page === first.page
        && lines[end - 1].top - lines[end].top <= fontSizeOf(first) * 2.6
        && (end - start < 2 || lines[end - 1].top - lines[end].top <= (lines[start].top - lines[start + 1].top) * 1.35)) end += 1;
      const run = lines.slice(start, end);
      const wrapped = run.slice(0, -1);
      const short = wrapped.every((line) => pageMargins.right - line.right > fontSizeOf(line) * 1.5);
      const sentenceEnds = wrapped.filter((line) => SENTENCE_END_PATTERN.test(line.text)).length;
      const spacing = run.length > 1 ? median(run.slice(1).map((line, index) => run[index].top - line.top)) : 0;
      const before = lines[start - 1];
      const after = lines[end];
      const outer = [before && before.page === first.page ? before.top - first.top : null, after && after.page === first.page ? run.at(-1).top - after.top : null].filter((gap) => gap > 0);
      const tighter = outer.length && spacing < Math.min(...outer) * 0.85;
      if (run.length >= 2 && short && sentenceEnds <= wrapped.length / 2 && (tighter || run.length >= 3)) {
        const quoteId = `${page.pageIndex}:${start}`;
        run.forEach((line) => { line.quote = quoteId; });
      }
      start = end;
    }
    // A short indented first line followed by flush-left text is a paragraph
    // opening, not a centred line.
    lines.forEach((line, index) => {
      const next = lines[index + 1];
      if (line.align === 'center' && !looksLikeHeading(line.text) && next && isPositioned(next)
          && line.left - pageMargins.left <= fontSizeOf(line) * 4
          && Math.abs(next.left - pageMargins.left) < fontSizeOf(line)
          && line.top - next.top <= fontSizeOf(line) * 3) line.align = null;
    });
    stream.push(...lines);
  });
  return stream;
}

function textWidth(line) {
  return line.margins.right - line.margins.left;
}

function signatureColumnStartFor(margins) {
  return margins.left + (margins.right - margins.left) * SIGNATURE_COLUMN_FRACTION;
}

function signatureColumnStart(line) {
  return signatureColumnStartFor(line.margins);
}

function inRightColumn(line) {
  return isPositioned(line) && line.columns.length === 1 && line.align !== 'center' && line.left >= signatureColumnStart(line);
}

// A row with text at the left margin and text in the signature column:
// "Dated: February 24, 2006      (617) 748-3398".
function isMixedRow(line) {
  if (line.columns.length < 2 || line.columns.some((column) => COLUMN_RULE_PATTERN.test(column.text))) return false;
  const last = line.columns.at(-1);
  return last.left >= signatureColumnStart(line) && line.columns[0].left < signatureColumnStart(line);
}

function isCenteredHeading(line) {
  return line.align === 'center' && line.columns.length === 1 && looksLikeHeading(line.text);
}

function isContainerHeading(line) {
  if (line.columns.length > 1 || inRightColumn(line)) return null;
  const text = line.text.trim();
  if (!looksLikeHeading(text) && !(line.bold && wordCount(text) <= 10)) return null;
  if (line.align !== 'center' && !line.bold && !isUpperText(text)) return null;
  if (CERTIFICATE_HEADING_PATTERN.test(text) && wordCount(text) <= 10) return 'certificateBlock';
  if (ORDER_HEADING_PATTERN.test(text) && line.align === 'center') return 'orderBlock';
  return null;
}

// A legal-numbering marker opens a heading only when what follows reads as a
// heading: short, capitalised, not a sentence that wraps to the margin.
// "1. Plaintiff filed its Amended Complaint on December 1, 2026." is a
// numbered paragraph.
const TITLE_CASE_SMALL_WORDS = new Set(['with', 'from', 'into', 'onto', 'upon', 'that', 'than', 'over', 'under', 'about', 'after', 'before', 'between', 'through', 'when', 'where', 'while', 'whether', 'against', 'during', 'without', 'within', 'shall', 'should', 'must', 'were', 'have', 'been', 'does', 'their', 'this', 'there']);

function isNumberedHeading(line) {
  const text = line.text.trim();
  if (!hasNumberingPrefix(text)) return false;
  const rest = text.replace(/^(?:\(?[A-Za-z0-9]{1,7}[.)]|\([A-Za-z0-9]{1,5}\))\s+/, '');
  const words = rest.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 14) return false;
  if (reachesRightMargin(line, line.margins) && !isUpperText(rest)) return false;
  if (isUpperText(rest)) return true;
  // Title case capitalises every content word; a lowercase content word
  // ("filed", "agree") marks a sentence, however many proper nouns it has.
  const lowercaseContent = words.filter((word) => /^[a-z]/.test(word) && word.replace(/[^A-Za-z]/g, '').length > 3
    && !TITLE_CASE_SMALL_WORDS.has(word.toLowerCase().replace(/[^a-z]/g, '')));
  if (/[.;,]$/.test(rest)) return lowercaseContent.length === 0 && words.length <= 12;
  return lowercaseContent.length <= 1 && words.length <= 12;
}

// ---------------------------------------------------------------------------
// Pass 2: reading the document

function lineSpacingOf(lines) {
  const gaps = [];
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].page !== lines[i - 1].page) continue;
    const gap = lines[i - 1].top - lines[i].top;
    if (gap > 0) gaps.push(gap);
  }
  if (!gaps.length) return null;
  return spacingRatio(median(gaps), median(lines.map(fontSizeOf)));
}

// Records which source lines produced each block, for the spacing pass.
const blockLines = new WeakMap();

function track(block, lines) {
  const list = (Array.isArray(lines) ? lines : [lines]).filter(Boolean);
  if (list.length) blockLines.set(block, { first: list[0], last: list[list.length - 1] });
  return block;
}

function indentOf(line) {
  return isPositioned(line) ? Math.max(0, line.left - line.margins.left) : 0;
}

// Positions a row's entries on one printed line. Each segment starts where
// its text starts on the page (its gap is measured from the previous
// segment's column edge) and, except the last, is as wide as its source
// column, so the next column starts at its real position however short this
// row's text is. Gaps and widths are percentages of the text column's width
// -- the box CSS resolves a percentage margin or width against.
function buildAlignedSplitLine(row, columns, line, contentFor = null) {
  const width = Math.max(1, textWidth(line));
  const percent = (value) => round1(Math.max(0, (value / width) * 100));
  const placed = row
    .map((entry) => ({ entry, columnIndex: bestColumnIndex(entry, columns) }))
    .sort((a, b) => a.columnIndex - b.columnIndex || a.entry.left - b.entry.left);
  let previousEnd = line.margins.left;
  const segments = placed.map(({ entry, columnIndex }, index) => {
    const start = Math.max(entry.left, previousEnd);
    const gap = percent(start - previousEnd);
    const last = index === placed.length - 1;
    const end = Math.max(columns[columnIndex].right, entry.right);
    const segmentWidth = last ? null : Math.max(0.5, percent(end - start));
    previousEnd = last ? previousEnd : end;
    const node = COLUMN_RULE_PATTERN.test(entry.text)
      ? structuralElement('caption-brace', gap)
      : splitLineSegment(contentFor?.(entry, index) ?? textNode(entry.text, line), gap);
    if (segmentWidth) node.attrs.width = segmentWidth;
    return node;
  });
  return { type: 'splitLine', attrs: { id: createDraftBlockId() }, content: segments };
}

function canonicalColumns(rowColumnGroups) {
  const sorted = rowColumnGroups.flat().slice().sort((a, b) => a.left - b.left);
  const columns = [];
  sorted.forEach((entry) => {
    const last = columns[columns.length - 1];
    if (last && entry.left < last.right) last.right = Math.max(last.right, entry.right);
    else columns.push({ left: entry.left, right: entry.right });
  });
  return columns;
}

function bestColumnIndex(entry, columns) {
  let bestIndex = 0;
  let bestOverlap = -Infinity;
  columns.forEach((column, index) => {
    const overlap = Math.min(entry.right, column.right) - Math.max(entry.left, column.left);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function buildTable(rowColumnGroups) {
  const columns = canonicalColumns(rowColumnGroups);
  const grid = rowColumnGroups.map((row) => {
    const cells = columns.map(() => '');
    row.forEach((entry) => { cells[bestColumnIndex(entry, columns)] = entry.text; });
    return cells;
  });
  return {
    type: 'table',
    content: grid.map((row) => ({ type: 'tableRow', content: columns.map((column, index) => tableCell(row[index])) })),
  };
}

// --- Letterhead -------------------------------------------------------------

function detectLetterheadEnd(lines) {
  const namedCourtIndex = lines.findIndex((line) => NAMED_COURT_PATTERN.test(line.text));
  if (namedCourtIndex > 0) {
    let representationIndex = -1;
    for (let index = namedCourtIndex - 1; index >= 0; index -= 1) {
      if (REPRESENTATION_PATTERN.test(lines[index].text.trim())) {
        representationIndex = index;
        break;
      }
    }
    if (representationIndex !== -1) {
      // A party name continuing the representation ("Attorneys for
      // Plaintiff" / "RIVERA HOLDINGS, INC.") belongs to it.
      let end = representationIndex + 1;
      while (end < namedCourtIndex && lines[end].align !== 'center' && lines[end].columns.length === 1
        && wordCount(lines[end].text) <= LETTERHEAD_MAX_WORDS && !SENTENCE_END_PATTERN.test(lines[end].text.replace(/\.$/, ''))) end += 1;
      return { end, representationIndex };
    }
  }
  let end = 0;
  while (end < lines.length) {
    const line = lines[end];
    const text = line.text.trim();
    if (!text || wordCount(text) > LETTERHEAD_MAX_WORDS) break;
    if (hasNumberingPrefix(text)) break;
    if (line.align === 'center') break;
    if (line.columns.length > 1) break;
    if (SENTENCE_END_PATTERN.test(text) && !/\b(?:inc|llc|llp|p\.?c|p\.?a|esq|ltd|co)\.$/i.test(text)) break;
    if (inRightColumn(line)) break;
    end += 1;
  }
  if (end < 2) return null;
  const representationIndex = lines.slice(0, end).findIndex((line) => REPRESENTATION_PATTERN.test(line.text.trim()));
  return { end, representationIndex };
}

function buildLetterhead(lines) {
  const found = detectLetterheadEnd(lines);
  if (!found) return null;
  const { end, representationIndex } = found;
  const attorneyLines = (representationIndex === -1 ? lines.slice(0, end) : lines.slice(0, representationIndex))
    .map((line) => ({ ...line, text: line.text.replace(/\s+B\s*Y\s+\(?\s*Deputy\s+Clerk\s*\)?.*$/i, '').trim() }));
  const blocks = [];
  if (attorneyLines.length) {
    blocks.push(track(structuredSection(
      'attorneyBlock',
      attorneyLines.map((line, index) => paragraph(line.text, { content: attorneyLineContent(line.text, index, marksFor(line)), sourcePage: line.page })),
      { attorneyName: attorneyLines[0].text.trim() || null, lineSpacing: lineSpacingOf(attorneyLines), sourcePage: attorneyLines[0].page },
    ), attorneyLines));
  }
  if (representationIndex !== -1) {
    const representation = lines.slice(representationIndex, end);
    const text = representation.map((line) => line.text.trim()).join('\n');
    const match = REPRESENTATION_PATTERN.exec(representation[0].text.trim());
    blocks.push(track(structuredSection(
      'representationLine',
      [paragraph(text, { content: representationContent(text, marksFor(representation[0])), sourcePage: representation[0].page })],
      { party: [match?.[2], ...representation.slice(1).map((line) => line.text)].filter(Boolean).join(' ').trim() || null, lineSpacing: lineSpacingOf(representation), sourcePage: representation[0].page },
    ), representation));
  }
  return { blocks, end };
}

// --- Court heading ----------------------------------------------------------

function buildCourtHeading(lines, start) {
  let index = start;
  const limit = Math.min(lines.length, start + 6);
  while (index < limit && !(isCenteredHeading(lines[index]) || (COURT_NAME_PATTERN.test(lines[index].text) && isUpperText(lines[index].text) && lines[index].columns.length === 1))) index += 1;
  if (index >= limit || lines[index].page > 2) return null;
  const first = lines[index];
  const align = first.align;
  const heading = [first];
  for (let next = index + 1; next < lines.length && heading.length < 4; next += 1) {
    const candidate = lines[next];
    const previous = heading.at(-1);
    if (candidate.page !== previous.page || previous.top - candidate.top > fontSizeOf(candidate) * 2.6) break;
    if (candidate.columns.length > 1 || candidate.align !== align) break;
    if (hasNumberingPrefix(candidate.text) || CAPTION_CASE_LINE.test(candidate.text)) break;
    if (!(looksLikeHeading(candidate.text) || COURT_DIVISION_PATTERN.test(candidate.text))) break;
    if (isPartySeparatorText(candidate.text) || isPartyRoleText(candidate.text)) break;
    heading.push(candidate);
  }
  if (!heading.some((line) => COURT_NAME_PATTERN.test(line.text))) return null;
  const block = structuredSection('courtHeading', heading.map((line, headingIndex) => heading_(line, {
    content: courtHeadingContent(line.text, headingIndex, marksFor(line)),
  })), { lineSpacing: lineSpacingOf(heading), sourcePage: first.page });
  return { skipped: lines.slice(start, index), block: track(block, heading), end: index + heading.length };
}

function heading_(line, options = {}) {
  return heading(line.text, {
    align: line.align === 'center' ? 'center' : null,
    indent: line.align === 'center' ? 0 : indentOf(line),
    bold: line.bold,
    italic: line.italic,
    sourcePage: line.page,
    ...options,
  });
}

// --- Caption ----------------------------------------------------------------

const CAPTION_CASE_LINE = /^(?:(?:case|civil action|civil|criminal|docket|cause|index|adversary|misc\.?|miscellaneous|mdl)\s+)?(?:no\.?|number|#)\s*[:.]?\s*(?:[A-Za-z.-]{1,6}\s+){0,2}\S*\d/i;

function hasBrace(line) {
  return line.columns.some((column) => COLUMN_RULE_PATTERN.test(column.text));
}

// Party lines in a caption: a run of name lines (one field group per party,
// so a three-line name is one value), its role line, and the "v." between
// the sides. Returns per-line content builders.
function classifyPartyLines(texts) {
  const result = texts.map(() => null);
  let groupStart = -1;
  const closeGroup = (end) => {
    if (groupStart === -1) return;
    const group = createFieldGroupId('party');
    for (let index = groupStart; index < end; index += 1) {
      if (texts[index] == null) continue;
      const lastInGroup = !texts.slice(index + 1, end).some((text) => text != null);
      result[index] = { kind: 'name', group, last: lastInGroup };
    }
    groupStart = -1;
  };
  texts.forEach((text, index) => {
    if (text == null) {
      closeGroup(index);
      return;
    }
    if (isPartyRoleText(text)) {
      closeGroup(index);
      result[index] = { kind: 'role' };
      return;
    }
    if (isPartySeparatorText(text)) {
      closeGroup(index);
      result[index] = { kind: 'separator' };
      return;
    }
    if (CAPTION_CASE_LINE.test(text)) {
      closeGroup(index);
      result[index] = { kind: 'case' };
      return;
    }
    if (groupStart === -1) groupStart = index;
  });
  closeGroup(texts.length);
  return result;
}

function partyContent(text, kind, style) {
  if (!kind) return textNode(text, style);
  if (kind.kind === 'name') return captionNameContent(text, { marks: marksFor(style), group: kind.group, last: kind.last });
  if (kind.kind === 'role') return captionPartyContent(text, marksFor(style));
  if (kind.kind === 'case') return caseNumberContent(text, marksFor(style)) || textNode(text, style);
  return textNode(text, style);
}

// The right column of a ruled caption: the case number, the title lines
// (one field group) and hearing details.
function classifyRightLines(texts) {
  const result = texts.map(() => null);
  let titleGroup = null;
  let previousWasTitle = false;
  texts.forEach((text, index) => {
    if (text == null) {
      previousWasTitle = false;
      return;
    }
    if (CAPTION_CASE_LINE.test(text)) {
      result[index] = { kind: 'case' };
      previousWasTitle = false;
      return;
    }
    if (hearingLineContent(text)) {
      result[index] = { kind: 'hearing' };
      previousWasTitle = false;
      return;
    }
    if (!titleGroup || previousWasTitle) {
      titleGroup = titleGroup && previousWasTitle ? titleGroup : (titleGroup ? null : createFieldGroupId('title'));
    }
    if (titleGroup) {
      result[index] = { kind: 'title', group: titleGroup };
      previousWasTitle = true;
    } else {
      result[index] = { kind: 'detail' };
    }
  });
  return result;
}

function rightContent(text, kind, style) {
  const marks = marksFor(style);
  if (!kind) return textNode(text, style);
  if (kind.kind === 'case') return caseNumberContent(text, marks) || textNode(text, style);
  if (kind.kind === 'hearing') return hearingLineContent(text, marks);
  if (kind.kind === 'title') return [fieldNode('documentTitle', 'Document title', 'multiline', text, { marks, group: kind.group })];
  return [fieldNode('captionDetail', 'Caption detail', 'text', text, { marks })];
}

function buildRuledCaption(lines, start) {
  const rows = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (line.columns.length < 2 && !COLUMN_RULE_PATTERN.test(line.columns[0]?.text || '')) break;
    if (rows.length && line.page !== rows.at(-1).page) break;
    rows.push(line);
    index += 1;
  }
  if (!rows.length || !rows.some(hasBrace)) return null;
  const columns = canonicalColumns(rows.map((row) => row.columns));
  const braceIndex = columns.findIndex((column) => rows.some((row) => row.columns.some((entry) => COLUMN_RULE_PATTERN.test(entry.text) && bestColumnIndex(entry, columns) === columns.indexOf(column))));
  const sideOf = (row) => {
    const brace = row.columns.findIndex((entry) => COLUMN_RULE_PATTERN.test(entry.text));
    const braceColumn = brace === -1 ? braceIndex : bestColumnIndex(row.columns[brace], columns);
    const left = row.columns.filter((entry) => !COLUMN_RULE_PATTERN.test(entry.text) && bestColumnIndex(entry, columns) < braceColumn);
    const right = row.columns.filter((entry) => !COLUMN_RULE_PATTERN.test(entry.text) && bestColumnIndex(entry, columns) > braceColumn);
    return { left: left.length ? left.map((entry) => entry.text).join(' ') : null, right: right.length ? right.map((entry) => entry.text).join(' ') : null };
  };
  const sides = rows.map(sideOf);
  const leftKinds = classifyPartyLines(sides.map((side) => side.left));
  const rightKinds = classifyRightLines(sides.map((side) => side.right));
  const rowBlocks = rows.map((row, rowIndex) => {
    const block = buildAlignedSplitLine(row.columns, columns, row, (entry) => {
      const column = bestColumnIndex(entry, columns);
      if (column < braceIndex) return partyContent(entry.text, leftKinds[rowIndex], row);
      if (column > braceIndex) return rightContent(entry.text, rightKinds[rowIndex], row);
      return null;
    });
    block.attrs.lineRole = 'caption-row';
    block.attrs.sourcePage = row.page;
    return track(block, row);
  });
  const caseRow = sides.findIndex((side, rowIndex) => rightKinds[rowIndex]?.kind === 'case' || leftKinds[rowIndex]?.kind === 'case');
  const titleTexts = sides.flatMap((side, rowIndex) => (rightKinds[rowIndex]?.kind === 'title' ? [side.right] : []));
  return {
    rows,
    blocks: rowBlocks,
    end: index,
    caseNumber: caseRow === -1 ? null : (rightKinds[caseRow]?.kind === 'case' ? sides[caseRow].right : sides[caseRow].left),
    documentTitle: titleTexts.length ? titleTexts.join(' ') : null,
  };
}

// A caption without a drawn brace (D. Colo., S.D.N.Y. and others): party
// lines, roles and "v." stacked down the left side.
function buildUnruledCaption(lines, start) {
  let separator = -1;
  let lastRole = -1;
  for (let index = start; index < Math.min(lines.length, start + 24); index += 1) {
    const line = lines[index];
    if (index > start && line.page !== lines[start].page) break;
    if (isCenteredHeading(line) && index > start && lastRole !== -1) break;
    if (line.columns.length > 1 || (isPositioned(line) && line.right - line.left > textWidth(line) * 0.85)) break;
    if (isPartySeparatorText(line.text)) separator = index;
    if (isPartyRoleText(line.text) && separator !== -1) lastRole = index;
  }
  if (separator === -1 || lastRole === -1) return null;
  const captionLines = lines.slice(start, lastRole + 1);
  const kinds = classifyPartyLines(captionLines.map((line, index) => {
    if (index && captionLines[index - 1].top - line.top > fontSizeOf(line) * 1.8) return line.text;
    return line.text;
  }));
  // Name lines separated by a blank line are different parties.
  const gapBreaks = captionLines.map((line, index) => index > 0 && captionLines[index - 1].top - line.top > fontSizeOf(line) * 1.8);
  let group = null;
  captionLines.forEach((line, index) => {
    if (kinds[index]?.kind !== 'name') {
      group = null;
      return;
    }
    if (!group || gapBreaks[index]) group = createFieldGroupId('party');
    kinds[index] = { ...kinds[index], group };
  });
  captionLines.forEach((line, index) => {
    if (kinds[index]?.kind !== 'name') return;
    const next = captionLines[index + 1];
    kinds[index].last = !(next && kinds[index + 1]?.kind === 'name' && kinds[index + 1].group === kinds[index].group);
  });
  const blocks = captionLines.map((line, index) => track(paragraph(line.text, {
    content: partyContent(line.text, kinds[index], line),
    align: line.align === 'center' ? 'center' : null,
    indent: line.align === 'center' ? 0 : indentOf(line),
    sourcePage: line.page,
  }), line));
  const caseLine = captionLines.find((line, index) => kinds[index]?.kind === 'case');
  return { rows: captionLines, blocks, end: lastRole + 1, caseNumber: caseLine?.text || null, documentTitle: null };
}

function buildCaption(lines, start) {
  // Case-number lines set just above the caption rows (S.D. Fla. centres
  // one between the court and the caption) belong to the caption.
  let index = start;
  const preface = [];
  while (index < lines.length && index < start + 3 && lines[index].columns.length === 1 && CAPTION_CASE_LINE.test(lines[index].text) && !hasBrace(lines[index])) {
    preface.push(lines[index]);
    index += 1;
  }
  let caption = null;
  for (let probe = index; probe < Math.min(lines.length, index + 3) && !caption; probe += 1) {
    if (lines[probe].columns.length > 1 && lines.slice(probe, probe + 6).some(hasBrace)) {
      if (probe !== index) break;
      caption = buildRuledCaption(lines, probe);
    }
  }
  if (!caption) caption = buildUnruledCaption(lines, index);
  if (!caption) return null;
  const prefaceBlocks = preface.map((line) => track(paragraph(line.text, {
    content: caseNumberContent(line.text, marksFor(line)),
    align: line.align,
    indent: line.align === 'center' ? 0 : indentOf(line),
    sourcePage: line.page,
  }), line));
  const allRows = [...preface, ...caption.rows];
  const block = structuredSection('captionBlock', [...prefaceBlocks, ...caption.blocks, ...(caption.rows.some(hasBrace) ? [structuralElement('caption-rule')] : [])], {
    caseNumber: caption.caseNumber || preface[0]?.text || null,
    documentTitle: caption.documentTitle,
    lineSpacing: lineSpacingOf(allRows),
    sourcePage: allRows[0].page,
  });
  return { block: track(block, allRows), end: caption.end, documentTitle: caption.documentTitle };
}

// --- Title ------------------------------------------------------------------

function buildTitle(lines, start) {
  const first = lines[start];
  if (!first || first.columns.length > 1 || first.align !== 'center') return null;
  if (!(looksLikeHeading(first.text) || first.bold) || isContainerHeading(first)) return null;
  const titleLines = [first];
  for (let index = start + 1; index < lines.length && titleLines.length < 6; index += 1) {
    const line = lines[index];
    const previous = titleLines.at(-1);
    if (line.page !== previous.page || previous.top - line.top > fontSizeOf(line) * 2.6) break;
    if (line.align !== 'center' || line.columns.length > 1 || isContainerHeading(line)) break;
    if (!(looksLikeHeading(line.text) || (line.bold && first.bold) || isUpperText(line.text.replace(/[.]$/, '')))) break;
    titleLines.push(line);
  }
  const text = titleLines.map((line) => line.text.trim()).join('\n');
  const bold = titleLines.every((line) => line.bold);
  const italic = titleLines.every((line) => line.italic);
  const titleHeading = heading(text, {
    level: 1,
    align: 'center',
    sourcePage: first.page,
    content: [fieldNode('documentTitle', 'Document title', 'multiline', text, { marks: marksFor({ bold, italic }) })],
  });
  const block = structuredSection('titleBlock', [titleHeading], { lineSpacing: lineSpacingOf(titleLines), sourcePage: first.page });
  return { block: track(block, titleLines), end: start + titleLines.length, text: titleLines.map((line) => line.text.trim()).join(' ') };
}

// --- Signatures -------------------------------------------------------------

function hasSignatureCue(line) {
  const texts = line.columns.length > 1 ? line.columns.map((column) => column.text) : [line.text];
  return texts.some((text) => SIGNATURE_CUE_PATTERN.test(text.trim()) || CLOSING_CUE_PATTERN.test(text.trim()) || APPROVAL_CUE_PATTERN.test(text.trim()));
}

function isSignatureLike(text) {
  const value = text.trim();
  return SIGNATURE_CUE_PATTERN.test(value) || EMAIL_PATTERN.test(value) || PHONE_PATTERN.test(value)
    || FIRM_PATTERN.test(value) || ADDRESS_PATTERN.test(value) || SIGNER_TITLE_PATTERN.test(value)
    || BAR_NUMBER_PATTERN.test(value) || REPRESENTATION_PATTERN.test(value) || DATED_PATTERN.test(value);
}

// Finds a signature region starting at `start`: a closing, or a run of lines
// in the signature column (or rows reaching into it) containing a
// signature cue. The region runs while lines stay in the column, so a
// certificate's heading or text returning to the left margin ends it.
function signatureRegionAt(lines, start) {
  const line = lines[start];
  if (!line || isCenteredHeading(line) || isContainerHeading(line)) return null;
  const closingAtStart = line.columns.length === 1 && CLOSING_CUE_PATTERN.test(line.text.trim()) && wordCount(line.text) <= 14;
  const datedLead = line.columns.length === 1 && DATED_PATTERN.test(line.text.trim()) && !inRightColumn(line)
    && lines[start + 1] && inRightColumn(lines[start + 1]) && lines[start + 1].page === line.page;
  const leftSignature = line.columns.length === 1 && /^\/?s\/\s*\S/i.test(line.text.trim()) && !inRightColumn(line);
  if (!(inRightColumn(line) || isMixedRow(line) || closingAtStart || datedLead || leftSignature)) return null;

  const region = [line];
  let column = inRightColumn(line) ? line.left : (isMixedRow(line) ? line.columns.at(-1).left : null);
  const leftMode = (closingAtStart || leftSignature) && !inRightColumn(line);
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = lines[index];
    const previous = region.at(-1);
    if (isCenteredHeading(candidate) || isContainerHeading(candidate)) break;
    const newPage = candidate.page !== previous.page;
    const gap = newPage ? 0 : previous.top - candidate.top;
    if (!newPage && gap > fontSizeOf(candidate) * 5) break;
    const inColumn = inRightColumn(candidate) && (column === null || candidate.left >= column - fontSizeOf(candidate) * 4);
    const reachesColumn = candidate.columns.length > 1 && candidate.columns.at(-1).left >= (column ?? signatureColumnStart(candidate)) - fontSizeOf(candidate);
    const hangingBy = candidate.columns.length > 1 && /^by\s*:?$/i.test(candidate.columns[0].text) && candidate.columns[0].left >= signatureColumnStart(candidate) - fontSizeOf(candidate) * 3;
    if (inColumn || reachesColumn || hangingBy) {
      if (column === null) column = inColumn ? candidate.left : candidate.columns.at(-1).left;
      region.push(candidate);
      continue;
    }
    if (leftMode && column === null && candidate.columns.length === 1 && !newPage
        && candidate.right - candidate.left < textWidth(candidate) * 0.6
        && Math.abs(candidate.left - candidate.margins.left) < fontSizeOf(candidate) * 2
        && (isSignatureLike(candidate.text) || wordCount(candidate.text) <= 6)) {
      region.push(candidate);
      continue;
    }
    break;
  }
  const cue = region.some(hasSignatureCue) || closingAtStart;
  if (!cue) return null;
  // A lone right-column line that merely says "Dated" is not a signature.
  if (region.length === 1 && !closingAtStart && !/^\/?s\//i.test(line.text.trim()) && !REPRESENTATION_PATTERN.test(line.text.trim())) return null;
  return { lines: region, end: start + region.length };
}

function signatureRoleOf(text, state) {
  const value = text.trim();
  if (/^by\s*:?(?:\s|$)/i.test(value)) return 'by';
  if (/^\/?s\/\s*\S/i.test(value)) return 'esig';
  if (/^_{4,}/.test(value)) return 'rule';
  if (DATED_PATTERN.test(value)) return 'date';
  if (REPRESENTATION_PATTERN.test(value)) return 'representation';
  if (state.previousRole === 'representation' && isUpperText(value) && !FIRM_PATTERN.test(value)) return 'representation';
  if (EMAIL_PATTERN.test(value)) return 'email';
  if (PHONE_PATTERN.test(value)) return 'phone';
  if (BAR_NUMBER_PATTERN.test(value) && !/[a-z]{3,}\s+[A-Z]/.test(value.replace(BAR_NUMBER_PATTERN, ''))) return 'bar';
  if (FIRM_PATTERN.test(value) && !SIGNER_TITLE_PATTERN.test(value.replace(FIRM_PATTERN, ''))) return 'firm';
  if (ADDRESS_PATTERN.test(value) && !SIGNER_TITLE_PATTERN.test(value)) return 'address';
  if (SIGNER_TITLE_PATTERN.test(value)) {
    if (!state.signed && state.byLater) return 'principal';
    return state.hasName ? 'title' : (state.signed ? 'title' : (/\b(?:attorney|counsel|judge|general)\b/i.test(value) && !state.hasName ? 'title' : 'title'));
  }
  if (!state.signed && state.byLater) return 'principal';
  if (!state.hasName) return 'name';
  return 'detail';
}

const SIGNATURE_GROUPED_ROLES = new Set(['address', 'principal', 'representation']);

// Builds one signature block's children: one line, one field.
function buildSignatureLines(regionLines) {
  const byIndex = regionLines.findIndex((line) => /^by\s*:?(?:\s|$)/i.test((line.columns[0]?.text || line.text).trim()));
  const state = { signed: false, hasName: false, byLater: byIndex !== -1, previousRole: null };
  const groups = {};
  const children = [];
  regionLines.forEach((line, index) => {
    if (index === byIndex) state.byLater = false;
    const roleFor = (text) => {
      const role = signatureRoleOf(text, state);
      if (role === 'by' || role === 'esig') state.signed = true;
      if (role === 'by' && /\S\s+\S/.test(text.replace(/^by\s*:?/i, '').trim()) && !/^\/?s\//i.test(text.replace(/^by\s*:?\s*/i, ''))) state.hasName = true;
      if (role === 'name') state.hasName = true;
      return role;
    };
    const groupFor = (role) => {
      if (!SIGNATURE_GROUPED_ROLES.has(role)) {
        Object.keys(groups).forEach((key) => { if (key !== role) delete groups[key]; });
        return null;
      }
      if (state.previousRole !== role || !groups[role]) groups[role] = createFieldGroupId(role);
      return groups[role];
    };
    // Only a row reaching back to the left margin ("Dated: ...   (617) ...")
    // keeps its columns; runs within the signature column are one line.
    if (isMixedRow(line)) {
      const columns = line.columns;
      const block = buildAlignedSplitLine(columns, canonicalColumns([columns]), line, (entry) => {
        const role = /^by\s*:?$/i.test(entry.text) ? 'rule' : roleFor(entry.text);
        const content = signatureLineContent(entry.text, role, { marks: marksFor(line), group: groupFor(role) });
        state.previousRole = role;
        return content;
      });
      block.attrs.lineRole = DATED_PATTERN.test(columns[0].text) ? 'date-line' : 'signature-line';
      block.attrs.sourcePage = line.page;
      children.push(track(block, line));
      return;
    }
    const text = line.columns.length > 1 ? line.columns.map((column) => column.text).join(' ') : line.text;
    const role = roleFor(text);
    const content = signatureLineContent(text, role, { marks: marksFor(line), group: groupFor(role) });
    state.previousRole = role;
    children.push(track(paragraph(text, { content, indent: indentOf(line), sourcePage: line.page }), line));
  });
  return children;
}

function fieldText(node, name) {
  let found = null;
  const visit = (current) => {
    if (found !== null || !current) return;
    if (current.type === 'documentField' && current.attrs?.fieldName === name) {
      found = (current.content || []).map((child) => (child.type === 'hardBreak' ? '\n' : child.text || '')).join('');
      return;
    }
    (current.content || []).forEach(visit);
  };
  visit(node);
  return found;
}

// Splits a signature region into closing, signature and approval blocks. A
// second signer (a new "Dated:" row, closing or firm after a completed
// signature) starts a new block, so stipulations keep one block per party.
function buildSignatureRegion(regionLines) {
  const blocks = [];
  let closing = [];
  let current = [];
  let currentType = 'signatureBlock';
  let signed = false;
  const flushBlock = () => {
    if (closing.length) {
      const content = closing.map((line) => {
        if (line.columns.length > 1) {
          const block = buildAlignedSplitLine(line.columns, canonicalColumns([line.columns]), line, (entry) => (
            CLOSING_CUE_PATTERN.test(entry.text) ? buildClosingContent(entry.text, marksFor(line)) : signatureLineContent(entry.text, DATED_PATTERN.test(entry.text) ? 'date' : 'detail', { marks: marksFor(line) })
          ));
          block.attrs.lineRole = 'date-line';
          block.attrs.sourcePage = line.page;
          return track(block, line);
        }
        return track(paragraph(line.text, { content: buildClosingContent(line.text, marksFor(line)), indent: indentOf(line), sourcePage: line.page }), line);
      });
      blocks.push(track(structuredSection('closingBlock', content, { lineSpacing: lineSpacingOf(closing), sourcePage: closing[0].page }), closing));
      closing = [];
    }
    if (current.length) {
      const content = buildSignatureLines(current);
      const section = structuredSection(currentType, content, {
        signerName: null,
        signerTitle: null,
        lineSpacing: lineSpacingOf(current),
        sourcePage: current[0].page,
      });
      section.attrs.signerName = fieldText(section, 'signerName') || null;
      section.attrs.signerTitle = fieldText(section, 'signerTitle') || null;
      if (!section.attrs.signerName) delete section.attrs.signerName;
      if (!section.attrs.signerTitle) delete section.attrs.signerTitle;
      blocks.push(track(section, current));
      current = [];
    }
    currentType = 'signatureBlock';
    signed = false;
  };
  regionLines.forEach((line) => {
    const texts = line.columns.length > 1 ? line.columns.map((column) => column.text) : [line.text];
    const isClosing = texts.some((text) => CLOSING_CUE_PATTERN.test(text.trim()));
    const isApproval = texts.some((text) => APPROVAL_CUE_PATTERN.test(text.trim()));
    // A "Dated:" row opens the next signer when its right side names one (a
    // firm, a closing); a row pairing the date with a phone number is
    // contact detail for the signer above it.
    const startsSigner = line.columns.length > 1 && DATED_PATTERN.test(texts[0].trim())
      && !texts.slice(1).every((text) => PHONE_PATTERN.test(text) || EMAIL_PATTERN.test(text) || ADDRESS_PATTERN.test(text));
    // A firm name opens the next signer only once the block above it is
    // complete (it named the party represented) or sits well apart; right
    // under a signer's name it is that signer's firm.
    const previousLine = current.at(-1);
    const apart = previousLine && previousLine.page === line.page && previousLine.top - line.top > fontSizeOf(line) * 2.2;
    const isFirm = texts.length === 1 && FIRM_PATTERN.test(texts[0]) && !SIGNER_TITLE_PATTERN.test(texts[0].replace(FIRM_PATTERN, ''))
      && (apart || current.some((entry) => REPRESENTATION_PATTERN.test(entry.text.trim())));
    if ((isClosing || isApproval || startsSigner || isFirm) && signed) flushBlock();
    if (isApproval) currentType = 'approvalBlock';
    if (isClosing && !current.length) {
      closing.push(line);
      return;
    }
    if (texts.some((text) => /^(?:by\s*:|\/?s\/\s*\S)/i.test(text.trim()) || /^_{4,}/.test(text.trim()))) signed = true;
    if (texts.some((text) => !SIGNATURE_CUE_PATTERN.test(text) && !isSignatureLike(text)) && current.some((entry) => /^(?:by\s*:|\/?s\/)/i.test(entry.text.trim()))) signed = true;
    current.push(line);
  });
  flushBlock();
  return blocks;
}

// --- Body -------------------------------------------------------------------

function localLineGap(lines, index) {
  const nearby = lines.slice(Math.max(0, index - 4), index + 4);
  const gaps = [];
  for (let i = 1; i < nearby.length; i += 1) {
    const a = nearby[i - 1];
    const b = nearby[i];
    if (a.page !== b.page || a.columns.length > 1 || b.columns.length > 1 || a.align || b.align) continue;
    const gap = a.top - b.top;
    if (gap > 0 && gap <= Math.max(fontSizeOf(a), fontSizeOf(b)) * 3) gaps.push(gap);
  }
  if (gaps.length) return modalValue(gaps.map(Math.round));
  const fallback = [];
  for (let i = 1; i < nearby.length; i += 1) {
    if (nearby[i].page === nearby[i - 1].page && nearby[i - 1].top > nearby[i].top) fallback.push(Math.round(nearby[i - 1].top - nearby[i].top));
  }
  return fallback.length ? modalValue(fallback) : fontSizeOf(lines[index]) * 1.2;
}

function bufferSpacing(buffer) {
  const gaps = [];
  for (let i = 1; i < buffer.length; i += 1) {
    if (buffer[i].page === buffer[i - 1].page) gaps.push(buffer[i - 1].top - buffer[i].top);
  }
  return gaps.length ? median(gaps) : null;
}

function isLastOnPage(lines, index) {
  return !lines[index + 1] || lines[index + 1].page !== lines[index].page;
}

function startsParagraphAt(lines, index, previous, buffer) {
  const line = lines[index];
  const size = fontSizeOf(line);
  if (line.page !== previous.page) {
    // Across a page break a paragraph continues when the next page resumes
    // at the margin and the previous page's last line did not end it.
    if (!isLastOnPage(lines, index - 1)) return true;
    const indented = indentOf(line) > size;
    if (indented || line.align !== (buffer[0].align || null)) return true;
    return !(reachesRightMargin(previous, previous.margins) || !SENTENCE_END_PATTERN.test(previous.text.trim()));
  }
  if ((line.align || null) !== (buffer[0].align || null)) return true;
  if (previous.bold !== line.bold || previous.italic !== line.italic) return true;
  if ((line.quote || null) !== (previous.quote || null)) return true;
  if (line.quote) return false;
  if (isPositioned(line) && isPositioned(previous)) {
    if (line.left - previous.left > size * 2) return true;
    if (buffer.length >= 2 && Math.abs(line.left - previous.left) > size) return true;
    // A first-line indent after a finished line opens a new paragraph even
    // when the spacing is uniform, as in double-spaced numbered paragraphs.
    const indent = indentOf(line);
    if (indent > size * 1.5 && indent < 110 && paragraphEndsHere(previous, previous.margins)
        && (buffer.length >= 2 || indentOf(buffer[0]) <= indent + 1)) return true;
  }
  const gap = previous.top - line.top;
  const known = bufferSpacing(buffer);
  if (known) {
    const ratio = gap / known;
    if (ratio > BUFFER_STRONG_GAP_RATIO) return true;
    if (ratio > BUFFER_GAP_RATIO && paragraphEndsHere(previous, previous.margins)) return true;
    return false;
  }
  const expected = localLineGap(lines, index);
  const ratio = expected > 0 ? gap / expected : 0;
  if (ratio > STRONG_PARAGRAPH_GAP_RATIO) return true;
  return ratio > PARAGRAPH_GAP_RATIO && paragraphEndsHere(previous, previous.margins);
}

function joinLines(buffer) {
  return buffer.reduce((text, line) => {
    const next = line.text.trim();
    if (!text) return next;
    return text + (/[A-Za-z]-$/.test(text) ? '' : ' ') + next;
  }, '').replace(/\s+/g, ' ').trim();
}

function buildParagraph(buffer) {
  const first = buffer[0];
  const rest = buffer.slice(1).filter((line) => line.page === first.page);
  const text = joinLines(buffer);
  const style = { bold: buffer.every((line) => line.bold), italic: buffer.every((line) => line.italic) };
  const lineSpacing = lineSpacingOf(buffer);
  const center = first.align === 'center';
  const bodyIndent = rest.length ? Math.min(...rest.map(indentOf)) : null;
  const firstIndent = indentOf(first);
  // An indented block of two or more lines that also stops short of the
  // right margin is a block quote.
  const quote = Boolean(first.quote) && buffer.every((line) => line.quote === first.quote);
  if (quote) {
    // Layout sits on the blockquote, which the draft's block tree keeps
    // (its inner paragraph is rebuilt on every edit); line height and text
    // indent inherit into the paragraph.
    const inner = paragraph(text, style);
    delete inner.attrs.sourcePage;
    return track({
      type: 'blockquote',
      attrs: { id: createDraftBlockId(), ...layoutAttrs({ indent: bodyIndent, firstLineIndent: firstIndent - bodyIndent, lineSpacing, sourcePage: first.page }) },
      content: [inner],
    }, buffer);
  }
  const indent = center ? 0 : (bodyIndent ?? (firstIndent > 110 || inRightColumn(first) ? firstIndent : 0));
  const firstLineIndent = center ? 0 : firstIndent - indent;
  return track(paragraph(text, {
    ...style,
    align: center ? 'center' : null,
    indent,
    firstLineIndent,
    lineSpacing,
    sourcePage: first.page,
  }), buffer);
}

function buildMultiColumnRows(rows) {
  const isRuled = rows.some(hasBrace);
  if (rows.length >= MIN_TABLE_ROWS && !isRuled) return [track(buildTable(rows.map((row) => row.columns)), rows)];
  const columns = canonicalColumns(rows.map((row) => row.columns));
  return rows.map((row) => {
    const block = buildAlignedSplitLine(row.columns, columns, row);
    block.attrs.sourcePage = row.page;
    const first = row.columns[0]?.text || '';
    if (VENUE_PATTERN.test(first)) block.attrs.lineRole = 'venue-line';
    else if (DATED_PATTERN.test(first)) block.attrs.lineRole = 'date-line';
    return track(block, row);
  });
}

function parseBody(lines, start, end, output) {
  let container = null;
  let target = output;
  let buffer = [];
  const emit = (block) => target.push(block);
  const flush = () => {
    if (buffer.length) emit(buildParagraph(buffer));
    buffer = [];
  };
  let index = start;
  while (index < end) {
    const line = lines[index];
    const containerType = isContainerHeading(line);
    if (containerType) {
      flush();
      // Several heading lines in a row ("CERTIFICATE OF SERVICE" over a
      // subtitle) stay together at the top of the container.
      const headingLines = [line];
      while (index + headingLines.length < end) {
        const next = lines[index + headingLines.length];
        if (!(isCenteredHeading(next) && next.page === line.page && headingLines.at(-1).top - next.top <= fontSizeOf(next) * 2.6) || isContainerHeading(next)) break;
        headingLines.push(next);
      }
      container = structuredSection(containerType, headingLines.map((headingLine) => track(heading_(headingLine), headingLine)), {
        title: line.text.trim(),
        sourcePage: line.page,
      });
      track(container, headingLines);
      output.push(container);
      target = container.content;
      index += headingLines.length;
      continue;
    }

    const region = signatureRegionAt(lines, index);
    if (region && region.end <= end) {
      flush();
      buildSignatureRegion(region.lines).forEach(emit);
      index = region.end;
      continue;
    }

    if (line.columns.length > 1) {
      flush();
      const rows = [];
      while (index < end && lines[index].columns.length > 1 && !signatureRegionAt(lines, index)) {
        if (rows.length && lines[index].page !== rows.at(-1).page) break;
        rows.push(lines[index]);
        index += 1;
      }
      if (!rows.length) {
        rows.push(line);
        index += 1;
      }
      buildMultiColumnRows(rows).forEach(emit);
      continue;
    }

    const numbered = isNumberedHeading(line);
    const centeredHeading = isCenteredHeading(line);
    const boldHeading = !numbered && !centeredHeading && line.bold && looksLikeHeading(line.text) && !inRightColumn(line) && wordCount(line.text) <= 10;
    if (numbered || centeredHeading || boldHeading) {
      flush();
      emit(track(heading_(line), line));
      index += 1;
      continue;
    }

    if (inRightColumn(line)) {
      // A standalone right-column line ("February 24, 2005") is its own
      // block, set at its real indent.
      flush();
      emit(track(paragraph(line.text, { bold: line.bold, italic: line.italic, indent: indentOf(line), sourcePage: line.page }), line));
      index += 1;
      continue;
    }

    const previous = buffer[buffer.length - 1];
    if (previous && startsParagraphAt(lines, index, previous, buffer)) flush();
    buffer.push(line);
    index += 1;
    if (line.align === 'center') flush();
  }
  flush();
  return output;
}

// ---------------------------------------------------------------------------
// Spacing

// The extra space above each block, beyond what line spacing already puts
// between two baselines, so the editor reproduces the page's vertical
// rhythm. A block that opens a page gets none: page position is the
// editor's pagination, not the source's.
function ownSpacing(block, defaultSpacing) {
  return block.attrs?.lineSpacing || block.content?.[0]?.attrs?.lineSpacing || defaultSpacing || 1.2;
}

// The source lines a block spans, and the line spacing of the block holding
// its last line (a certificate ends in its single-spaced signature).
function trackedLines(block, defaultSpacing) {
  const own = blockLines.get(block);
  if (!own) return null;
  if (!STRUCTURED_CONTAINERS.has(block.type)) return { ...own, lastSpacing: ownSpacing(block, defaultSpacing) };
  const children = (block.content || []).map((child) => trackedLines(child, defaultSpacing)).filter(Boolean);
  return children.length
    ? { first: own.first, last: children.at(-1).last, lastSpacing: children.at(-1).lastSpacing }
    : { ...own, lastSpacing: ownSpacing(block, defaultSpacing) };
}

function applySpacing(blocks, defaultSpacing) {
  let previous = null;
  blocks.forEach((block) => {
    const lines = trackedLines(block, defaultSpacing);
    if (!lines) return;
    const spacing = STRUCTURED_CONTAINERS.has(block.type) ? (block.content?.[0] ? ownSpacing(block.content[0], defaultSpacing) : defaultSpacing) : ownSpacing(block, defaultSpacing);
    if (previous && previous.last.page === lines.first.page) {
      const size = fontSizeOf(lines.first);
      const gap = previous.last.top - lines.first.top;
      const space = gap - size * ((previous.lastSpacing + spacing) / 2);
      block.attrs.spaceBefore = Math.max(0, Math.round(space));
    } else if (block.attrs) {
      block.attrs.spaceBefore = 0;
    }
    if (STRUCTURED_CONTAINERS.has(block.type)) applySpacing(block.content, defaultSpacing);
    previous = lines;
  });
}

const STRUCTURED_CONTAINERS = new Set(['certificateBlock', 'orderBlock']);

// The body's prevailing line spacing, weighted by line count: the value the
// template's own line height should take.
function bodyLineSpacing(blocks) {
  const weights = new Map();
  const visit = (node) => {
    if (node?.type === 'paragraph' && node.attrs?.lineSpacing) {
      const lines = blockLines.get(node);
      const weight = Math.max(1, Math.round(String(node.content?.[0]?.text || '').length / 60));
      if (lines) weights.set(node.attrs.lineSpacing, (weights.get(node.attrs.lineSpacing) || 0) + weight);
    }
    if (node?.type === 'blockquote') return;
    (node?.content || []).forEach(visit);
  };
  blocks.forEach(visit);
  let best = null;
  let bestWeight = 0;
  weights.forEach((weight, spacing) => {
    if (weight > bestWeight) {
      best = spacing;
      bestWeight = weight;
    }
  });
  return best;
}

// Drops line spacing equal to the template default, so only real
// exceptions (a single-spaced quote in a double-spaced brief) are recorded
// on individual blocks.
function pruneDefaultSpacing(blocks, defaultSpacing) {
  const visit = (node) => {
    if (node?.attrs?.lineSpacing && defaultSpacing && Math.abs(node.attrs.lineSpacing - defaultSpacing) < 0.06 && ['paragraph', 'heading'].includes(node.type)) {
      delete node.attrs.lineSpacing;
    }
    (node?.content || []).forEach(visit);
  };
  blocks.forEach(visit);
}

// ---------------------------------------------------------------------------
// Entry points

function readDocument(lines) {
  const output = [];
  let index = 0;

  if (lines[0]?.page === 1) {
    const letterhead = buildLetterhead(lines);
    if (letterhead) {
      output.push(...letterhead.blocks);
      index = letterhead.end;
    }
  }

  const court = buildCourtHeading(lines, index);
  let afterCourt = index;
  if (court) {
    if (court.skipped.length) parseBody(lines, index, index + court.skipped.length, output);
    output.push(court.block);
    afterCourt = court.end;
  }

  const caption = lines[afterCourt]?.page <= 2 ? buildCaption(lines, afterCourt) : null;
  let bodyStart = afterCourt;
  let title = null;
  if (caption) {
    output.push(caption.block);
    bodyStart = caption.end;
  }
  // A title printed in the caption's right column is the document's title;
  // a centred heading below such a caption opens the body (a memorandum's
  // "MEMORANDUM OF POINTS AND AUTHORITIES", for example).
  if ((court || caption) && !caption?.documentTitle) {
    title = buildTitle(lines, bodyStart);
    if (title) {
      output.push(title.block);
      bodyStart = title.end;
      if (caption && !caption.block.attrs.documentTitle) caption.block.attrs.documentTitle = title.text;
    }
  }
  parseBody(lines, bodyStart, lines.length, output);
  return output;
}

// Builds a document from the pages' real geometry. Returns null when there
// is nothing positioned to work with (a scanned page with no text layer), so
// the caller can fall back to a text-only path. The returned document also
// carries `sourceLayout` -- measurements for the template's own settings
// (line spacing, running footer, page numbers). It is not part of the
// editor schema and is removed before the document is stored.
//
// `firstPageNumber` is the source page number of the first layout passed,
// for callers that convert one page at a time: only page one can carry a
// letterhead or a clerk's stamp.
export function layoutPagesToTiptapDocument(pageLayouts, { firstPageNumber = 1 } = {}) {
  const rawPages = Array.isArray(pageLayouts) ? pageLayouts : [];
  const { pages, furniture } = cleanPages(rawPages, Math.max(0, firstPageNumber - 1));
  const allLines = pages.flatMap((page) => page.lines);
  if (!allLines.length) return null;
  const documentMargins = measureMargins(allLines, pages[0]?.width || 612);
  const lines = describeLines(pages, documentMargins);
  const content = readDocument(lines);
  if (!content.length) return null;
  const lineSpacing = bodyLineSpacing(content);
  applySpacing(content, lineSpacing);
  pruneDefaultSpacing(content, lineSpacing);
  return {
    schemaVersion: 2,
    type: 'doc',
    content,
    sourceLayout: {
      pageCount: rawPages.length,
      lineSpacing,
      footerText: furniture.footerText || null,
      headerText: furniture.headerText || null,
      pageNumbers: furniture.pageNumbers,
      pageNumberPosition: furniture.pageNumberPosition,
      margins: documentMargins ? { left: round1(documentMargins.left), right: round1(documentMargins.right) } : null,
      pageWidth: pages[0]?.width || null,
      pageHeight: pages[0]?.height || null,
    },
  };
}

// One page's blocks, for callers that convert page by page.
export function blocksForPage(page, { pageNumber = 1 } = {}) {
  return layoutPagesToTiptapDocument([page], { firstPageNumber: pageNumber })?.content || [];
}
