// Cross-matches CourtListener's plain_text (the trusted character source
// for a scanned RECAP filing) against RapidOCR/RapidLayout's page geometry
// (api/recap/layout-ocr.py) to recover structural roles -- case-caption
// content, centered headings, ordinary body text -- without trusting
// RapidOCR's own transcription as the document's actual text. Two
// independent OCR passes over the same page will disagree on individual
// characters, so this only ever borrows a detected line's *region*
// (RapidLayout's classification: header/footer/title/table/text), never
// its text, and only when a plain_text line's own wording confidently
// matches something the layout call actually found on that page.
//
// This is the same token-overlap matching already used for
// stripLayoutConfirmedEdgeLines (lib/recap-client.js), which only ever
// applied it to a document's first/last line. Extending it to every line
// is safe for the same reason that one was: a match is still gated on
// real text similarity, not proximity or a guess -- a line with no
// confident match is always treated as ordinary body text, never forced
// into a structural role it might not belong to.

import { normalizeLineForComparison, tokenOverlapRatio } from './recap-client.js';

const MATCH_OVERLAP_THRESHOLD = 0.6;

// RapidLayout's region classes that map onto a structural role a
// RECAP-imported template's document model actually has a place for (see
// lib/document-template-converter.js's pleadingLinesToTiptapDocument).
// header-band/footer-band aren't listed here -- those lines are margin
// noise, dropped outright, same as stripLayoutConfirmedEdgeLines already
// does for a document's edges.
const REGION_TO_ROLE = {
  title: 'title',
  table: 'table',
};

// Splits CourtListener's plain_text into pages using the standard PDF-text
// page-break marker (form feed, \x0c) when present. Not every plain_text
// value has these -- OCR'd text especially often doesn't -- so treating the
// whole string as a single page is a valid, common result, not a failure.
// Exported so app.js's caller can walk the same per-page split when merging
// geometry-reconstructed pages (buildGeometryPages, below) with the plain
// paragraph fallback used for any page geometry couldn't be built for.
export function splitPlainTextIntoPages(text) {
  const pages = String(text || '').split('\x0c');
  return pages.length > 1 ? pages : [String(text || '')];
}
const splitIntoPages = splitPlainTextIntoPages;

// The best-matching detected line, by token overlap, for a given plain_text
// line -- mirrors stripLayoutConfirmedEdgeLines's matching exactly, just
// searching every detected line on the page instead of only the header/
// footer bands.
// tokenOverlapRatio divides by the LONGER line's token count, which is right
// for stripLayoutConfirmedEdgeLines (comparing one line against one line) but
// systematically fails here. pdf.js clusters text by y-position, so it merges
// a pleading caption's left and right columns onto a single text line
// ("UNITED STATES OF AMERICA ) Case No. CR 05-00022 ) Plaintiff,"), while
// RapidOCR detects each column separately ("UNITED STATES OF AMERICA"). The
// symmetric ratio scores that real match at 0.40 -- under the 0.60 threshold
// -- so every merged caption line went unmatched, measured against the actual
// filing this was built from.
//
// Containment (how much of the *detected* line appears in the text line) is
// the right question for that shape: a detected line fully contained in a
// merged text line scores 1.0. It's only trusted for detected lines with
// enough tokens to be meaningful -- a 1-2 token detection ("V.") is contained
// in half the document and would match almost anything.
const MIN_CONTAINMENT_TOKENS = 3;

function containmentRatio(textLine, detectedLine) {
  const detectedTokens = new Set(detectedLine.split(' ').filter(Boolean));
  if (detectedTokens.size < MIN_CONTAINMENT_TOKENS) return 0;
  const textTokens = new Set(textLine.split(' ').filter(Boolean));
  let shared = 0;
  for (const token of detectedTokens) if (textTokens.has(token)) shared += 1;
  return shared / detectedTokens.size;
}

function bestMatchingRegion(plainTextLine, layoutLines) {
  const normalized = normalizeLineForComparison(plainTextLine);
  if (!normalized || !layoutLines?.length) return null;
  let bestRegion = null;
  let bestScore = 0;
  for (const layoutLine of layoutLines) {
    const detected = normalizeLineForComparison(layoutLine.text);
    const score = Math.max(tokenOverlapRatio(normalized, detected), containmentRatio(normalized, detected));
    if (score > bestScore) {
      bestScore = score;
      bestRegion = layoutLine.region;
    }
  }
  return bestScore >= MATCH_OVERLAP_THRESHOLD ? bestRegion : null;
}

// `layoutByPageNumber` is keyed by 1-indexed physical page number to that
// page's layout result ({ lines: [{ text, region }] }, as returned by
// api/recap/layout-ocr.py) -- a Map or a plain object. Only a bounded
// subset of pages is ever analyzed (see the caller in app.js, which fetches
// layout for a handful of pages, not every page of a long filing); a page
// with no entry here simply produces body-only lines for that page, which
// is the correct, honest behavior for content this pipeline never actually
// looked at, not a bug to work around.
//
// Returns `{ lines: [{ text, role: 'title' | 'table' | 'body', pageIndex }],
// matchedLineCount, totalLineCount, hasTitle, hasTable }`. Callers use
// hasTitle/hasTable (not matchedLineCount alone, which header/footer
// stripping can dominate on its own) to decide whether there's enough
// signal to attempt structural reconstruction at all, versus falling back
// to flat paragraphs.
export function matchTextToLayout(plainText, layoutByPageNumber) {
  const pages = splitIntoPages(plainText);
  const getLayout = (pageNumber) => (layoutByPageNumber instanceof Map
    ? layoutByPageNumber.get(pageNumber)
    : layoutByPageNumber?.[pageNumber]);

  const lines = [];
  let matchedLineCount = 0;
  let totalLineCount = 0;

  pages.forEach((pageText, pageIndex) => {
    const layoutLines = getLayout(pageIndex + 1)?.lines || [];
    pageText.split('\n').forEach((rawLine) => {
      const text = rawLine.trim();
      if (!text) return;
      totalLineCount += 1;
      const region = bestMatchingRegion(text, layoutLines);
      if (region) matchedLineCount += 1;
      if (region === 'header-band' || region === 'footer-band') return;
      lines.push({ text, role: REGION_TO_ROLE[region] || 'body', pageIndex });
    });
  });

  return {
    lines,
    matchedLineCount,
    totalLineCount,
    hasTitle: lines.some((line) => line.role === 'title'),
    hasTable: lines.some((line) => line.role === 'table'),
  };
}

// ---------------------------------------------------------------------------
// Text-only role inference (no network, no OCR, no layout model)
// ---------------------------------------------------------------------------
//
// Everything above depends on a remote layout call agreeing with the text
// about a document. When that call is unavailable, or its region model
// classifies a filing's caption as ordinary `text`, matchTextToLayout finds
// no title/table signal at all and the caller falls back to flat paragraphs
// -- which is what a real scanned filing actually produced in testing, after
// paying for the layout round-trip. The structure was recoverable from the
// characters the whole time.
//
// Pleading paper's caption uses a column of ')' characters as the rule
// between the party block and the case/title block, which survives text
// extraction intact ("UNITED STATES OF AMERICA ) Case No. CR 05-00022").
// That's the same convention splitCaptionLine already relies on to split the
// two columns, used one level earlier here to find the caption at all.

// A phone number ("(670) 236-2986") or a parenthetical ("(Deputy Clerk)")
// closes every bracket it opens. A caption's column rule does not -- its ')'
// has no matching '(' anywhere on the line. Counting the imbalance separates
// the two reliably, without a position or a model.
function hasUnbalancedCaptionBracket(text) {
  const closers = (text.match(/\)/g) || []).length;
  const openers = (text.match(/\(/g) || []).length;
  return closers > openers;
}

// A caption is several such lines running together, not one stray unbalanced
// bracket in prose.
const MIN_CAPTION_LINES = 2;
// Captions sit at the top of a filing; past this many lines in, an unbalanced
// bracket is far more likely to be body text than a caption rule.
const CAPTION_SCAN_LINES = 60;

function findCaptionRun(lines) {
  const indices = [];
  for (let i = 0; i < Math.min(lines.length, CAPTION_SCAN_LINES); i += 1) {
    if (hasUnbalancedCaptionBracket(lines[i].text)) indices.push(i);
  }
  if (indices.length < MIN_CAPTION_LINES) return null;
  return { start: indices[0], end: indices[indices.length - 1] };
}

// A court name sits directly above the caption ("UNITED STATES DISTRICT
// COURT" / "NORTHERN MARIANA ISLANDS"). Walking backwards from the caption
// and taking the contiguous run of heading-like lines finds it without
// needing to recognize court names by name -- and stops at the first
// mixed-case letterhead line ("Attorneys for United States of America"),
// which is what keeps an all-caps attorney name higher up the page from being
// swept in as a heading.
function titleRunAbove(lines, captionStart, isHeadingLike) {
  const titles = new Set();
  for (let i = captionStart - 1; i >= 0; i -= 1) {
    if (!isHeadingLike(lines[i].text)) break;
    titles.add(i);
  }
  return titles;
}

// Assigns the same { text, role, pageIndex } shape matchTextToLayout produces,
// so pleadingLinesToTiptapDocument consumes either identically. `isHeadingLike`
// is injected (looksLikeHeading, from the converter) rather than imported, to
// keep this module's dependency pointing one way: the converter consumes this
// module's output, not the other way round.
export function inferRolesFromText(plainText, { isHeadingLike, isSignatureCue } = {}) {
  const headingLike = isHeadingLike || (() => false);
  const signatureCue = isSignatureCue || (() => false);

  const lines = [];
  splitIntoPages(plainText).forEach((pageText, pageIndex) => {
    pageText.split('\n').forEach((rawLine) => {
      const text = rawLine.trim();
      if (text) lines.push({ text, role: 'body', pageIndex });
    });
  });

  const caption = findCaptionRun(lines);
  // Past the signature cue, an all-caps line is the signer's name, not a
  // section heading -- so title detection stops there and the converter's own
  // signature handling takes over.
  const signatureIndex = lines.findIndex((line) => signatureCue(line.text));
  const titleIndices = caption ? titleRunAbove(lines, caption.start, headingLike) : new Set();

  lines.forEach((line, index) => {
    if (caption && index >= caption.start && index <= caption.end) {
      line.role = 'table';
      return;
    }
    if (titleIndices.has(index)) {
      line.role = 'title';
      return;
    }
    // Section headings after the caption ("ARGUMENT", "CERTIFICATE OF
    // SERVICE") are real headings too, but only before the signature.
    const beforeSignature = signatureIndex === -1 || index < signatureIndex;
    if (caption && index > caption.end && beforeSignature && headingLike(line.text)) line.role = 'title';
  });

  return {
    lines,
    hasTitle: lines.some((line) => line.role === 'title'),
    hasTable: lines.some((line) => line.role === 'table'),
  };
}

// ---------------------------------------------------------------------------
// Geometry reconstruction: recovering real x/y positions, not just a role
// ---------------------------------------------------------------------------
//
// Everything above reduces a matched RapidOCR line down to one of three
// category labels (title/table/body) -- a real regression from what
// api/recap/layout-ocr.py actually reports. Each detected line's `poly` is a
// genuine bounding polygon, the same kind of geometry pdf.js hands over for
// free for a local, embedded-text PDF (see lib/pdf-layout-structure.js,
// which reconstructs columns, alignment and paragraph breaks straight from
// those coordinates rather than guessing at them from a flattened string).
// The functions below build that SAME { text, left, right, top, fontSize,
// bold, italic, runs } line shape from RapidOCR's coordinates instead of
// pdf.js's, so a scanned filing can be run through the identical geometry
// engine a local PDF already gets -- one reconstruction path, two coordinate
// sources -- instead of a second, weaker, text-only approximation (splitting
// a caption on a literal ')' character, an ALL-CAPS regex standing in for a
// heading) that was only ever built because this geometry was never
// plumbed through.
//
// CourtListener's plain_text stays the only trusted source of characters
// throughout: a RapidOCR line is used purely for ITS COORDINATES here, via
// groupIntoRows/alignRowsToLines below, never for its own transcription --
// the same trust boundary bestMatchingRegion already enforces for role
// matching.

function polyBounds(poly) {
  if (!Array.isArray(poly) || !poly.length) return null;
  const xs = poly.map((point) => point[0]);
  const ys = poly.map((point) => point[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

// How close two detected lines' vertical centers must sit, as a multiple of
// their own height, to count as sharing a physical row. Loose enough to
// tolerate ordinary OCR jitter between two boxes on the same printed line,
// tight enough that adjacent lines of body text (a full line-height apart)
// never merge into one row.
const ROW_Y_TOLERANCE_RATIO = 0.6;

// Groups a page's detected lines into physical rows by vertical proximity,
// each row's boxes sorted left-to-right. RapidOCR (unlike pdf.js, which
// clusters text by shared baseline into one merged string) reports each
// visually distinct text region as its own separate box, so a pleading
// caption's left/right columns already arrive as separate boxes here -- this
// only groups boxes that share a row; it never merges their text. Processed
// in a single top-to-bottom sweep (boxed is sorted by y first), so each box
// only ever needs to compare against the row most recently opened, never
// the whole running list.
function groupIntoRows(layoutLines) {
  const boxed = (layoutLines || [])
    .map((layoutLine) => ({ text: layoutLine.text, bounds: polyBounds(layoutLine.poly) }))
    .filter((entry) => entry.bounds && entry.text && entry.text.trim())
    .sort((a, b) => (a.bounds.top + a.bounds.bottom) - (b.bounds.top + b.bounds.bottom));

  const rows = [];
  boxed.forEach((entry) => {
    const height = Math.max(entry.bounds.bottom - entry.bounds.top, 1);
    const yCenter = (entry.bounds.top + entry.bounds.bottom) / 2;
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.yCenter - yCenter) <= Math.max(height, last.height) * ROW_Y_TOLERANCE_RATIO) {
      last.entries.push(entry);
      last.yCenter = (last.yCenter * (last.entries.length - 1) + yCenter) / last.entries.length;
      last.height = Math.max(last.height, height);
    } else {
      rows.push({ entries: [entry], yCenter, height });
    }
  });
  return rows.map((row) => row.entries.sort((a, b) => a.bounds.left - b.bounds.left));
}

// Aligns plain_text lines to detected rows by walking both in reading order
// together, rather than searching the whole page's rows for whichever text
// matches best. That distinction matters concretely for a pleading caption:
// its ')' rule repeats, near-identically, on almost every row, so a global
// text search can't tell which occurrence belongs to which line -- every
// row would score a perfect match against every other. Consuming rows
// strictly in order, one at a time, removes the ambiguity: a row can only
// ever be matched to the next line still waiting for one. Returns a Map
// from line index to that line's row (array of {text, bounds}); a line with
// no confident row (or a page with no rows left) simply has no entry.
function alignRowsToLines(lines, rows) {
  const assigned = new Map();
  let rowIndex = 0;
  lines.forEach((lineText, lineIndex) => {
    if (rowIndex >= rows.length) return;
    const normalized = normalizeLineForComparison(lineText);
    if (!normalized) return;
    // Tries the next unconsumed row, then (once) the row after it -- so one
    // stray detection RapidOCR found with no plain_text counterpart doesn't
    // permanently stall every line after it from ever aligning again.
    for (let candidate = rowIndex; candidate < Math.min(rowIndex + 2, rows.length); candidate += 1) {
      const detected = normalizeLineForComparison(rows[candidate].map((entry) => entry.text).join(' '));
      const score = Math.max(tokenOverlapRatio(normalized, detected), containmentRatio(normalized, detected));
      if (score >= MATCH_OVERLAP_THRESHOLD) {
        assigned.set(lineIndex, rows[candidate]);
        rowIndex = candidate + 1;
        return;
      }
    }
  });
  return assigned;
}

// Splits plainTextLine into words, keeping each word's own text so runs can
// be rebuilt from trusted plain_text characters even though the region that
// located them came from RapidOCR's (untrusted) transcription.
function tokenizeWithText(text) {
  return String(text || '').split(/\s+/).filter(Boolean);
}

// The minimum window-overlap score for locating a matched region's own
// token span inside plainTextLine's tokens. Looser than MATCH_OVERLAP_
// THRESHOLD (which gates whether a region counts as matching the LINE at
// all) because this is now searching for the region's span specifically,
// where RapidOCR's own transcription of just that fragment is more likely
// to disagree with plain_text on a character or two.
const SPAN_MATCH_MIN_SCORE = 0.5;

// Finds region's own text as a contiguous run of tokens within
// plainTokens, searched only from fromIndex onward -- regions are consumed
// in left-to-right reading order (matchedRegionsForLine already sorted
// them), so a later region can never resolve to an earlier span. Uses the
// same token-overlap scoring as the rest of this module rather than
// requiring an exact substring match.
function locateRegionSpan(plainTokens, fromIndex, regionText) {
  const regionTokens = normalizeLineForComparison(regionText).split(' ').filter(Boolean);
  if (!regionTokens.length) return null;
  for (let start = fromIndex; start < plainTokens.length; start += 1) {
    const maxLen = Math.min(regionTokens.length + 2, plainTokens.length - start);
    let best = null;
    for (let len = Math.max(1, regionTokens.length - 1); len <= maxLen; len += 1) {
      const window = plainTokens.slice(start, start + len).join(' ');
      const score = Math.max(
        tokenOverlapRatio(normalizeLineForComparison(window), regionTokens.join(' ')),
        containmentRatio(normalizeLineForComparison(window), regionTokens.join(' ')),
      );
      if (score >= SPAN_MATCH_MIN_SCORE && (!best || score > best.score)) best = { start, end: start + len, score };
    }
    if (best) return best;
  }
  return null;
}

// Splits one plain_text line into positioned runs -- the same shape
// lib/pdf-layout-structure.js's splitIntoColumns already knows how to turn
// into real columns -- by locating each matched RapidOCR region's own text
// within the line and carrying its bounding box over as that run's
// position. A run whose position couldn't be pinned down (no confident
// region matched at all, or a stray connector token like a caption's bare
// ')' rule between two located regions) is merged into the run beside it
// rather than left dangling with no coordinates.
function buildRunsForLine(plainTextLine, matchedRegions) {
  const tokens = tokenizeWithText(plainTextLine);
  if (!tokens.length) return [];
  if (!matchedRegions.length) return [{ text: plainTextLine.trim(), left: null, right: null }];

  const runs = [];
  let cursor = 0;
  matchedRegions.forEach((region) => {
    const span = locateRegionSpan(tokens, cursor, region.text);
    if (!span) return; // couldn't confidently place this region's text -- skip it, don't guess
    const leading = tokens.slice(cursor, span.start).join(' ');
    if (leading) {
      if (runs.length) runs[runs.length - 1].text += ` ${leading}`;
      else runs.push({ text: leading, left: null, right: region.bounds.left });
    }
    const text = tokens.slice(span.start, span.end).join(' ');
    runs.push({ text, left: region.bounds.left, right: region.bounds.right });
    cursor = span.end;
  });
  const trailing = tokens.slice(cursor).join(' ');
  if (trailing) {
    if (runs.length) runs[runs.length - 1].text += ` ${trailing}`;
    else runs.push({ text: trailing, left: null, right: null });
  }
  return runs.filter((run) => run.text.trim());
}

// The typical vertical spacing to use for a line whose position could not
// be grounded in any matched region at all, so its synthetic top still
// keeps reading-order lines in sequence rather than colliding.
const DEFAULT_LINE_GAP = 14;

// Fills every null entry in `tops` (one per line, in reading order) by
// linear interpolation between its nearest positioned neighbours, or by
// extrapolating the nearest real gap at either end of the page. Keeps
// lib/pdf-layout-structure.js's paragraph-gap math (which needs every
// line's `top` to be a real, monotonically-ordered number) working even for
// the lines this module found no RapidOCR match for at all.
function interpolateTops(tops) {
  const known = tops.map((value, index) => (value == null ? null : index)).filter((index) => index !== null);
  if (!known.length) return tops.map((_, index) => -index * DEFAULT_LINE_GAP);
  const gaps = [];
  for (let i = 1; i < known.length; i += 1) {
    gaps.push((tops[known[i - 1]] - tops[known[i]]) / (known[i] - known[i - 1]));
  }
  const typicalGap = gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length || DEFAULT_LINE_GAP : DEFAULT_LINE_GAP;
  const filled = tops.slice();
  for (let k = 0; k < known.length - 1; k += 1) {
    const [from, to] = [known[k], known[k + 1]];
    const step = (tops[from] - tops[to]) / (to - from);
    for (let i = from + 1; i < to; i += 1) filled[i] = tops[from] - step * (i - from);
  }
  for (let i = known[0] - 1; i >= 0; i -= 1) filled[i] = filled[i + 1] + typicalGap;
  for (let i = known[known.length - 1] + 1; i < filled.length; i += 1) filled[i] = filled[i - 1] - typicalGap;
  return filled;
}

// Builds the page(s) lib/pdf-layout-structure.js's layoutPagesToTiptapDocument
// can turn into a real, positioned reconstruction -- from RapidOCR geometry
// instead of a local PDF's own text layer. Only pages present in
// layoutByPageNumber are returned (each tagged with its own pageIndex so the
// caller can merge them, in page order, with whatever it falls back to for
// pages this has no geometry for at all -- see app.js's
// buildPleadingStructureDocument): there is nothing to ground a position in
// for a page nobody fetched layout for, and fabricating one would be a
// guess, not a reconstruction.
export function buildGeometryPages(plainText, layoutByPageNumber) {
  const pages = splitIntoPages(plainText);
  const getLayout = (pageNumber) => (layoutByPageNumber instanceof Map
    ? layoutByPageNumber.get(pageNumber)
    : layoutByPageNumber?.[pageNumber]);

  const result = [];
  pages.forEach((pageText, pageIndex) => {
    const layout = getLayout(pageIndex + 1);
    const layoutLines = layout?.lines || [];
    if (!layoutLines.length) return;

    const rawLines = pageText.split('\n').map((raw) => raw.trim()).filter(Boolean);
    if (!rawLines.length) return;

    // Rows are grouped and aligned once per page, in reading order -- not
    // per line -- so a repeating detection (a caption's ')' rule, most
    // concretely) is only ever matched to the one line actually waiting
    // for it, never reused across every line it happens to also resemble.
    const rows = groupIntoRows(layoutLines);
    const alignment = alignRowsToLines(rawLines, rows);

    const lineData = rawLines.map((text, lineIndex) => {
      const matched = alignment.get(lineIndex) || [];
      const runs = buildRunsForLine(text, matched);
      const positioned = runs.filter((run) => run.left != null && run.right != null);
      // RapidOCR's poly is in image-pixel space, where y increases downward
      // (top-of-page = smallest y). lib/pdf-layout-structure.js's paragraph-gap
      // math assumes the opposite convention pdf.js uses (top decreases going
      // down the page), so `top` is negated here -- a page-local sign flip,
      // safe because it's only ever compared against other lines' `top` on
      // the same page, never across pages or against an absolute value.
      const top = matched.length ? -Math.min(...matched.map((region) => region.bounds.top)) : null;
      const height = matched.length ? Math.max(...matched.map((region) => region.bounds.bottom - region.bounds.top)) : 0;
      return {
        text,
        runs,
        left: positioned.length ? Math.min(...positioned.map((run) => run.left)) : null,
        right: positioned.length ? Math.max(...positioned.map((run) => run.right)) : null,
        top,
        fontSize: height,
      };
    });
    if (!lineData.length) return;
    // If not one line on this page matched any RapidOCR region, every `top`
    // here is null and interpolateTops falls back to pure uniform spacing --
    // a fabricated layout with no grounding in the actual scan, not a
    // reconstruction. Skip the page so the caller's text-only fallback (which
    // is exactly what runs for a page with no layout at all) handles it
    // instead of a confidently-wrong geometry page winning by default.
    if (!lineData.some((line) => line.top != null)) return;

    const positiveSizes = lineData.map((line) => line.fontSize).filter((size) => size > 0);
    const modalFontSize = positiveSizes.length
      ? positiveSizes.slice().sort((a, b) => a - b)[Math.floor(positiveSizes.length / 2)]
      : DEFAULT_LINE_GAP;
    const tops = interpolateTops(lineData.map((line) => line.top));

    result.push({
      pageIndex,
      // Tops are negated image rows (see above); lib/pdf-layout-structure.js
      // rebases them onto the page so footer and header bands line up.
      coordinateSpace: 'image',
      width: layout.width || 0,
      height: layout.height || 0,
      lines: lineData.map((line, index) => ({
        text: line.text,
        left: line.left,
        right: line.right,
        top: tops[index],
        fontSize: line.fontSize || modalFontSize,
        bold: false,
        italic: false,
        runs: line.runs,
      })),
    });
  });

  return result;
}
