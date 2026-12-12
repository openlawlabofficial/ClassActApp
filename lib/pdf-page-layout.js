// Layout analysis for scanned RECAP pages, backed by RapidOCR
// (github.com/RapidAI/RapidOCR) running server-side in api/recap/layout-ocr.py.
//
// This is deliberately NOT a second full-text transcription competing with
// CourtListener's OCR. Reconciling two independent, imperfect transcriptions
// of the same page is a genuinely hard alignment problem on its own. Instead,
// the detector is used purely for geometry: each detected line's bounding
// polygon tells us WHERE content sits on the page, which is exactly the
// signal needed to recognize filing-stamp bands, footer bands, and other
// non-content regions -- independent of whether the detector's own character
// recognition is trustworthy. CourtListener's plain_text (or local pdf.js
// extraction) remains the sole source of truth for actual characters.
//
// An earlier version of this ran a browser-WASM OCR SDK client-side. That hit
// two real blockers: the strict CSP this app needs for a legal-document tool
// can't allow the 'unsafe-eval' WebAssembly needed, and the SDK's default
// model CDN isn't reliably reachable from every network. Running RapidOCR
// natively server-side sidesteps both at once, and uses the real RapidOCR
// project instead of a same-technique browser substitute.

const LAYOUT_OCR_ENDPOINT = '/api/recap/layout-ocr';

// Header/footer band thresholds as a fraction of page height, mirrored on
// the server (api/recap/layout-ocr.py) for the fallback path below. RECAP
// filing stamps and page-number footers sit close to the physical edge of
// the page; ordinary document content essentially never starts or ends
// within this margin on a standard US Letter page.
const HEADER_BAND_FRACTION = 0.09;
const FOOTER_BAND_FRACTION = 0.93;

export function classifyLineByPosition(poly, pageHeight) {
  if (!Array.isArray(poly) || !poly.length || !pageHeight) return 'content';
  const yValues = poly.map(([, y]) => y);
  const yCenter = (Math.min(...yValues) + Math.max(...yValues)) / 2;
  const relativeY = yCenter / pageHeight;
  if (relativeY < HEADER_BAND_FRACTION) return 'header-band';
  if (relativeY > FOOTER_BAND_FRACTION) return 'footer-band';
  return 'content';
}

function canvasToDataUrl(source) {
  if (typeof source === 'string') return Promise.resolve(source);
  if (source && typeof source.toDataURL === 'function') {
    return Promise.resolve(source.toDataURL('image/png'));
  }
  throw new TypeError('detectPageLayout: unsupported source -- expected a canvas or a data URL string.');
}

// Runs detection on a single rendered page image (a canvas, as produced by
// renderPdfPageToCanvas, or a data URL string) and classifies each detected
// line by position. `fetchImpl` is injectable for tests.
export async function detectPageLayout(source, { fetchImpl = fetch } = {}) {
  const image = await canvasToDataUrl(source);
  const response = await fetchImpl(LAYOUT_OCR_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `Layout OCR request failed with status ${response.status}.`);
  }
  const { width, height, lines, metrics } = await response.json();
  return {
    width,
    height,
    // The server already classifies each line's region; re-deriving it here
    // from the same poly/height data is cheap and keeps this module correct
    // even if a caller hands it a differently-shaped payload (e.g. in tests).
    lines: (lines || []).map((line) => ({ ...line, region: line.region || classifyLineByPosition(line.poly, height) })),
    metrics,
  };
}

export function summarizeLayout(layout) {
  const counts = { 'header-band': 0, 'footer-band': 0, content: 0 };
  for (const line of layout.lines) counts[line.region] = (counts[line.region] || 0) + 1;
  return counts;
}
