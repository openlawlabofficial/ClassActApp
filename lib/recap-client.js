import { getRecapAuthHeaders } from './recap-settings.js';
export const RECAP_SEARCH_ENDPOINT = 'https://www.courtlistener.com/api/rest/v4/search/';
export const RECAP_STORAGE_ORIGIN = 'https://storage.courtlistener.com/';

// CourtListener's e-filing system (CM/ECF) stamps this exact line onto every
// page of every RECAP document at filing time — it's never part of the
// original filing, so it's never useful content for a template. Unlike the
// rest of a scanned page, it's a clean computer-rendered overlay (not part
// of the original paper document), so both pdf.js's direct text-layer
// extraction and CourtListener's own OCR read it accurately even when the
// surrounding scanned content is garbled — matching on it by pattern is
// reliable in a way that pattern-matching the actual filing body isn't.
// Tolerant of minor OCR spacing quirks (e.g. "Page1 of 2"). Some districts (C.D. Cal.)
// append a running "Page ID #:1673" after the page count, and E.D. Wash.
// writes "ECF No. 24" where others write "Document 24".
// Matches both the "Filed 02/24/2006" form and the S.D. Fla. style "Entered on
// FLSD Docket 07/25/2008" form of the CM/ECF header.
export const ECF_STAMP_LINE_PATTERN = /^\s*Case\s+\S+.{0,120}?(?:Document|Doc\.|ECF\s+No\.?|Dkt\.?)\s*#?\s*\d+.{0,120}?(?:Filed|Entered)\s+\S+.{0,120}?Page\s*\d+\s+of\s+\d+(?:\s+Page\s*ID\s*#?\s*:?\s*\S+)?\s*$/im;

export function stripEcfStampLines(text) {
  return String(text || '')
    .split('\n')
    .filter((line) => !ECF_STAMP_LINE_PATTERN.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// OCR mangles most of a page stamp: the leading "Case" ("lase", "]aSe"), the
// docket number, sometimes the whole first half, and it often adds a stray
// mark after the page count ("Page 4 of 16l", "Page 2 of 16."). What survived
// on every stamp of the real scanned filings this was checked against is the
// tail, "Filed <date> Page X of Y", so page accounting keys on that alone.
const OCR_PAGE_STAMP_PATTERN = /\bFiled\s+\S+.{0,40}?Page\s*(\d+)\s+of\s+(\d+)(?:\s+Page\s*ID\s*#?\s*:?\s*\S+)?[^\d\s]{0,2}\s*$/i;

// Splits CourtListener's OCR text into one string per PDF page, or returns
// null when the text gives no accountable page boundaries. Form feeds are
// used when present. CourtListener's stored `plain_text` normally has none,
// but every page of a RECAP filing carries its own CM/ECF "Page X of Y"
// stamp, which states the page number outright -- so the stamps are the
// boundaries. A page whose stamp OCR could not read comes back empty rather
// than guessed at, and the caller decides whether that page was needed.
export function splitOcrTextIntoPages(text, pageCount) {
  const raw = String(text || '');
  if (!Number.isInteger(pageCount) || pageCount < 1) return null;
  if (raw.includes('\f')) {
    const pages = raw.split('\f');
    if (!pages[pages.length - 1]?.trim() && pages.length === pageCount + 1) pages.pop();
    return pages.length === pageCount ? pages : null;
  }
  const pages = Array.from({ length: pageCount }, () => []);
  let current = null;
  let previousPage = 0;
  const leading = [];
  for (const line of raw.split(/\r?\n/)) {
    const stamp = line.match(OCR_PAGE_STAMP_PATTERN);
    if (stamp) {
      const page = Number(stamp[1]);
      // A stamp that disagrees with the PDF's own page count, or runs
      // backwards, means the text cannot be trusted to line up with this file.
      if (Number(stamp[2]) !== pageCount || page < 1 || page > pageCount || page <= previousPage) return null;
      previousPage = page;
      current = pages[page - 1];
      continue;
    }
    (current || leading).push(line);
  }
  if (!previousPage) return null;
  // Text read before the first stamp (a margin line-count column is often
  // read first) belongs to the first stamped page.
  const firstStamped = pages.find((page, index) => page.length || index === previousPage - 1) || pages[0];
  firstStamped.unshift(...leading);
  return pages.map((lines) => lines.join('\n'));
}

// "1-51" reads better in an error than fifty-one comma-separated numbers.
export function formatPageRanges(pageNumbers) {
  const sorted = [...new Set(pageNumbers)].sort((x, y) => x - y);
  const ranges = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i += 1;
    ranges.push(start === sorted[i] ? String(start) : `${start}\u2013${sorted[i]}`);
  }
  return ranges.join(', ');
}

// Numbered pleading paper (a real, common federal-filing convention) prints
// a running line count down the left margin -- 1, 2, 3, ..., resetting each
// page. Both pdf.js's text-layer extraction and CourtListener's own OCR
// pick these up as literal leading text on each line ("1 LEONARDO M.
// RAPADAS", "2 JAMIE D. BOWERS", confirmed on a real filing during this
// feature's development) -- it's real page structure, genuinely printed
// there, not a text-extraction failure, so no amount of routing to a
// different text source fixes it on its own.
//
// The gutter number doesn't always end up leading its own rendered line --
// pdf.js's y-position line-clustering can merge a short line into its
// neighbor, leaving the number embedded mid-line instead ("...Third Floor"
// swallowing a "4" that belonged to the line above), also confirmed on a
// real filing. So detection can't require every number to be clean and
// leading; it only requires that whichever leading numbers ARE found look
// like a running count -- each consecutive pair either increases by a
// plausible margin (allowing for several undetected numbers in between) or
// drops back down near 1 (a new page's count restarting).
//
// Monotonic sequence alone isn't enough evidence, though: a filing with
// five or more genuinely numbered paragraphs ("1 Plaintiff alleges...", no
// period -- common in OCR'd text where punctuation gets dropped) is just as
// monotonic as a margin count, and blindly stripping those numbers would
// destroy real pleaded content, not clean noise. Two purely-textual signals
// (no page geometry is available at this point in the pipeline) distinguish
// the two: a real reset back down near 1 after climbing past single digits
// essentially never happens in genuine paragraph numbering, and federal
// pleading paper's line count conventionally runs well into the teens/20s
// per page (confirmed on the real filing this was built against, which
// reaches into the high 20s) -- a bare five-to-ten-paragraph numbered list
// doesn't reach that high. Requiring one or the other keeps this from
// firing on a numbered-paragraph filing while still catching a genuine
// single-page margin count with no reset to observe.
// Exported so lib/pdf-layout-structure.js can strip a leading gutter number
// from a line it already has real position data for, using this exact same
// pattern -- rather than re-deriving its own, weaker one.
export const LEADING_NUMBER_PATTERN = /^(\d{1,2})\s+(?=\S)/;
export const STANDALONE_NUMBER_PATTERN = /^(\d{1,2})$/;
const LINE_COUNT_RESET_FLOOR = 8;
const LINE_COUNT_PLAUSIBLE_MAX = 15;

function looksLikeLineCountStep(previous, value) {
  if (value >= previous && value - previous <= 10) return true;
  return value <= 3; // plausible page-count reset
}

// Exported so app.js can decide whether a local pdf.js extraction is worth
// running the (network-costly) structural-reconstruction pipeline on,
// without duplicating this detection logic. Deliberately returns a plain
// boolean, not the cleaned text -- callers that actually want the cleaned
// text should call stripPleadingLineNumbers itself, which reuses this.
export function looksLikeNumberedPleadingPaper(text) {
  const lines = String(text || '').split('\n');
  const leadingNumbers = lines.map((line) => {
    const match = line.match(LEADING_NUMBER_PATTERN);
    return match ? Number(match[1]) : null;
  });
  const numbered = leadingNumbers.filter((value) => value !== null);
  if (numbered.length < 5) return false;

  let consistentPairs = 0;
  let sawReset = false;
  for (let i = 1; i < numbered.length; i += 1) {
    if (looksLikeLineCountStep(numbered[i - 1], numbered[i])) consistentPairs += 1;
    if (numbered[i - 1] >= LINE_COUNT_RESET_FLOOR && numbered[i] <= 3) sawReset = true;
  }
  // Every consecutive pair needs to look like a running count for this to
  // act at all (one bad pair is tolerated; a document that's mostly
  // inconsistent is left alone) -- and on top of that, real evidence this
  // is a margin count specifically, not just any monotonic numbering.
  const consistent = consistentPairs / (numbered.length - 1) >= 0.8;
  const plausibleLineCount = sawReset || Math.max(...numbered) >= LINE_COUNT_PLAUSIBLE_MAX;
  return consistent && plausibleLineCount;
}

export function stripPleadingLineNumbers(text) {
  if (!looksLikeNumberedPleadingPaper(text)) return String(text || '').trim();

  return String(text || '').split('\n')
    .map((line) => (
      // A gutter number alone on its own line (no trailing content) never
      // matches LEADING_NUMBER_PATTERN, which requires something after it --
      // stripped as a whole line here instead, now that the checks above
      // already established this document has margin line numbers.
      STANDALONE_NUMBER_PATTERN.test(line.trim()) ? '' : line.replace(LEADING_NUMBER_PATTERN, '')
    ))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Exported for lib/pleading-structure.js, which extends this same
// token-overlap matching to every line in a document rather than just the
// two edges handled here.
export function normalizeLineForComparison(line) {
  return String(line || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Running case captions, court letterhead, and page-number footers that
// don't match the fixed ECF-stamp pattern above still share one reliable
// property: they repeat verbatim on (almost) every page, while a filing's
// actual body essentially never does. This needs no OCR or layout model --
// just counting identical lines in the text CourtListener already gave us --
// so it's the first, free pass at cleaning a scanned filing's OCR text.
// Deliberately conservative (>= 3 identical occurrences) to keep the risk of
// removing real, coincidentally-repeated content low.
const REPEATED_LINE_MIN_COUNT = 3;

export function stripRepeatedBoilerplateLines(text, { minCount = REPEATED_LINE_MIN_COUNT } = {}) {
  const rawLines = String(text || '').split('\n');
  const counts = new Map();
  for (const line of rawLines) {
    const normalized = normalizeLineForComparison(line);
    if (!normalized) continue;
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
  const boilerplate = new Set([...counts.entries()].filter(([, count]) => count >= minCount).map(([normalized]) => normalized));
  if (!boilerplate.size) return { text: String(text || '').trim(), removedLines: [] };

  const removedLines = [];
  const kept = rawLines.filter((line) => {
    const normalized = normalizeLineForComparison(line);
    if (normalized && boilerplate.has(normalized)) {
      removedLines.push(line.trim());
      return false;
    }
    return true;
  });
  return {
    text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    removedLines: [...new Set(removedLines)],
  };
}

export function tokenOverlapRatio(a, b) {
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  if (!tokensA.size || !tokensB.size) return 0;
  let shared = 0;
  for (const token of tokensA) if (tokensB.has(token)) shared += 1;
  return shared / Math.max(tokensA.size, tokensB.size);
}

// Repetition alone can't clean a 1- or 2-page filing (there's nothing for a
// running header to repeat against yet). For just the first and last line of
// the document -- the only positions we can trust correspond to the actual
// page-1 image RapidOCR looked at -- this corroborates against the page's
// own layout detection (see lib/pdf-page-layout.js) and drops a line only
// when it substantially overlaps something RapidOCR found sitting in the
// header or footer band. Deliberately scoped to just the two edge lines:
// matching layout text against a line from the middle of the document would
// be trusting an unverified correspondence between two independent OCR
// passes over content we have no position data for, which is exactly the
// alignment problem this design otherwise avoids.
export function stripLayoutConfirmedEdgeLines(text, layout, { overlapThreshold = 0.6 } = {}) {
  const lines = String(text || '').split('\n');
  const nonEmptyIndexes = lines.reduce((acc, line, index) => {
    if (line.trim()) acc.push(index);
    return acc;
  }, []);
  if (!nonEmptyIndexes.length) return { text: String(text || '').trim(), removedLines: [] };

  const bandTexts = (layout?.lines || [])
    .filter((line) => line.region === 'header-band' || line.region === 'footer-band')
    .map((line) => normalizeLineForComparison(line.text))
    .filter(Boolean);
  if (!bandTexts.length) return { text: String(text || '').trim(), removedLines: [] };

  const edgeIndexes = new Set([nonEmptyIndexes[0], nonEmptyIndexes[nonEmptyIndexes.length - 1]]);
  const removedLines = [];
  const kept = lines.slice();
  for (const index of edgeIndexes) {
    const normalized = normalizeLineForComparison(kept[index]);
    if (bandTexts.some((bandText) => tokenOverlapRatio(normalized, bandText) >= overlapThreshold)) {
      removedLines.push(kept[index].trim());
      kept[index] = '';
    }
  }
  return {
    text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    removedLines,
  };
}

export function getRecapErrorMessage(value, fallback = 'Unable to search CourtListener RECAP.') {
  if (!value) return fallback;
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message || fallback;
  if (Array.isArray(value)) {
    const messages = value.map((item) => getRecapErrorMessage(item, '')).filter(Boolean);
    return messages.join(' ') || fallback;
  }
  if (typeof value === 'object') {
    for (const key of ['message', 'detail', 'error', 'errors', 'non_field_errors']) {
      if (value[key]) return getRecapErrorMessage(value[key], fallback);
    }
    const fieldMessages = Object.entries(value).flatMap(([field, detail]) => {
      const message = getRecapErrorMessage(detail, '');
      return message ? [`${field}: ${message}`] : [];
    });
    if (fieldMessages.length) return fieldMessages.join(' ');
  }
  return fallback;
}

function getDocumentLocation(document) {
  // `filepath_local` is the only field CourtListener v4 populates for a RECAP
  // document's stored PDF; there is no `download_url` on this result type.
  if (!document.filepath_local) return { filepath: null, pdfUrl: null };
  return {
    filepath: document.filepath_local,
    pdfUrl: new URL(document.filepath_local, RECAP_STORAGE_ORIGIN).toString(),
  };
}

const DOCKET_TITLE_MAX_LENGTH = 110;

// A clerk's docket text runs the filing's title straight into who filed it,
// cross-references, and bookkeeping ("MOTION to Certify Class filed by Jimmy
// Ellison, ... (ade) (Entered: 10/06/2009)"). The title is what comes before
// "filed by", so that is where a short, scannable heading stops; anything
// still too long is cut at a word boundary.
export function summarizeDocketText(text) {
  const cleaned = String(text || '')
    .replace(/\s*\(Entered:[^)]*\)\s*$/i, '')
    .replace(/\s*\([a-z]{2,5}\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const title = cleaned.split(/\s*[.,;]?\s+(?:Document\s+)?filed by\b/i)[0].replace(/[\s.,;]+$/, '') || cleaned;
  if (title.length <= DOCKET_TITLE_MAX_LENGTH) return title;
  return `${title.slice(0, DOCKET_TITLE_MAX_LENGTH).replace(/\s+\S*$/, '')}\u2026`;
}

// Whether a filing's stored text came from OCR rather than a text layer,
// read from the search result's own `snippet` (the opening of that text) so
// it costs no extra request. The two extraction paths leave different
// whitespace: text taken from a PDF's text layer keeps the page's layout as
// runs of spaces, while OCR output has none and separates blocks with
// whitespace-only lines. Checked against 96 live filings, this agreed with
// the PDF's actual text layer on 95. It is a hint for the result list, not a
// gate: the import itself still inspects the real PDF.
export function snippetLooksOcrDerived(snippet) {
  const text = String(snippet || '');
  if (!text.trim()) return false;
  return /(?:^|\n) \n/.test(text) || !/ {3,}/.test(text);
}

export function normalizeRecapResults(payload) {
  // A `type=r` search always returns docket-shaped results with matching
  // filings nested under `recap_documents` (up to 3, plus a `more_docs` flag
  // on `meta`) — see RECAPESResultSerializer in CourtListener's search API.
  return (payload?.results || []).flatMap((docket) =>
    (docket.recap_documents || []).map((document) => {
      const { filepath, pdfUrl } = getDocumentLocation(document);
      const description = document.description || document.short_description || document.document_type || 'RECAP filing';
      return {
        id: document.id,
        caseName: docket.caseName || docket.case_name_full || 'Untitled case',
        court: docket.court_citation_string || docket.court || '',
        docketNumber: docket.docketNumber || '',
        dateFiled: document.entry_date_filed || docket.dateFiled || '',
        documentNumber: document.document_number ?? document.entry_number ?? '',
        // An attachment's own text is often just its label ("A"), which
        // means nothing in a list without saying what it is.
        title: `${document.attachment_number != null ? `Attachment ${document.attachment_number}: ` : ''}${document.short_description || summarizeDocketText(description)}`,
        description,
        pageCount: document.page_count,
        available: document.is_available === true && Boolean(pdfUrl),
        likelyScanned: snippetLooksOcrDerived(document.snippet),
        filepath,
        pdfUrl,
        courtListenerUrl: new URL(document.absolute_url || docket.docket_absolute_url || '/recap/', 'https://www.courtlistener.com').toString(),
      };
    }),
  );
}

// CourtListener pages search results with an opaque cursor carried in the
// `next` URL; only the cursor itself is passed back through the proxy.
function nextCursorOf(payload) {
  try { return payload?.next ? new URL(payload.next).searchParams.get('cursor') : null; } catch { return null; }
}

// Resolves to { filings, nextCursor }. Pass a previous call's `nextCursor`
// as `cursor`, with the same query and filters, to fetch the following page.
export async function searchRecap(query, { signal, fetchImpl = fetch, natureOfSuit, documentType, filingTextOnly, availableOnly, cursor } = {}) {
  const proxyUrl = new URL('/api/recap/search', globalThis.location?.origin || 'http://localhost');
  proxyUrl.searchParams.set('q', String(query || '').trim());
  if (natureOfSuit) proxyUrl.searchParams.set('nature_of_suit', natureOfSuit);
  if (documentType) proxyUrl.searchParams.set('document_type', documentType);
  if (filingTextOnly) proxyUrl.searchParams.set('filing_text_only', '1');
  if (availableOnly) proxyUrl.searchParams.set('available_only', '1');
  if (cursor) proxyUrl.searchParams.set('cursor', cursor);
  const response = await fetchImpl(proxyUrl, { headers: { Accept: 'application/json', ...getRecapAuthHeaders() }, signal, credentials: 'same-origin', cache: 'no-store' });
  const isJson = response.headers?.get?.('content-type')?.includes('application/json');
  if (!isJson) throw new Error('RECAP search is not configured on this deployment. Run ClassAct with npm start.');
  if (!response.ok) {
    // ClassAct's own /api/recap/search handler always answers this exact path
    // with 400/401/403/429/502/200 or a passthrough CourtListener status — it
    // never produces a 404 itself. A 404 here means the request never reached
    // that handler at all: the hosting platform is serving its own "not found"
    // page for the route, almost always because ClassAct was deployed as a
    // static site instead of the persistent Node web service `npm start` runs.
    if (response.status === 404) {
      throw new Error('The precedent-search backend is unreachable: /api/recap/search returned a generic 404 from the hosting platform rather than from ClassAct itself. ClassAct must be deployed as a persistent Node web service running `npm start` (see render.yaml) — a static-site or serverless build will not route this request.');
    }
    const payload = await response.json().catch(() => null);
    throw new Error(getRecapErrorMessage(payload, `RECAP search returned ${response.status}.`));
  }
  const payload = await response.json();
  return { filings: normalizeRecapResults(payload), nextCursor: nextCursorOf(payload) };
}

export function getRecapDocumentDownloadUrl(document) {
  const params = new URLSearchParams({ id: String(document.id), path: document.filepath || '' });
  return `/api/recap/document?${params}`;
}

export function getRecapDocumentTextUrl(document) {
  return `/api/recap/document-text?${new URLSearchParams({ id: String(document.id) })}`;
}
