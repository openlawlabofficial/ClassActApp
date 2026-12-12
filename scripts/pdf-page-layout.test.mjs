import assert from 'node:assert/strict';
import { classifyLineByPosition, detectPageLayout, summarizeLayout } from '../lib/pdf-page-layout.js';

// classifyLineByPosition is pure geometry — no model needed to test it.
const PAGE_HEIGHT = 1000;
assert.equal(classifyLineByPosition([[50, 20], [200, 20], [200, 40], [50, 40]], PAGE_HEIGHT), 'header-band');
assert.equal(classifyLineByPosition([[50, 960], [200, 960], [200, 980], [50, 980]], PAGE_HEIGHT), 'footer-band');
assert.equal(classifyLineByPosition([[50, 400], [200, 400], [200, 420], [50, 420]], PAGE_HEIGHT), 'content');
assert.equal(classifyLineByPosition([], PAGE_HEIGHT), 'content');
assert.equal(classifyLineByPosition(null, PAGE_HEIGHT), 'content');

// detectPageLayout POSTs the page image to api/recap/layout-ocr.py (native
// RapidOCR, server-side) and trusts its region classification. Standing in
// for that endpoint with a fake fetch proves the request/response wiring is
// correct independent of live model inference, which needs verification in
// an environment that can actually run the Python function before results
// are trusted end-to-end.
let lastRequest = null;
const fakeFetch = async (url, init) => {
  lastRequest = { url, init };
  return {
    ok: true,
    json: async () => ({
      width: 800,
      height: 1000,
      lines: [
        { poly: [[100, 10], [400, 10], [400, 30], [100, 30]], text: 'Case 1:1-cv-1 Document 1 Filed 1/1/24 Page 1 of 2', score: 0.98, region: 'header-band' },
        { poly: [[100, 300], [400, 300], [400, 320], [100, 320]], text: 'MOTION TO COMPEL', score: 0.4, region: 'content' },
        { poly: [[100, 970], [200, 970], [200, 990], [100, 990]], text: '1', score: 0.6, region: 'footer-band' },
      ],
      metrics: { elapseMs: [5, 1, 3] },
    }),
  };
};

const layout = await detectPageLayout('data:image/png;base64,fake', { fetchImpl: fakeFetch });
assert.equal(lastRequest.url, '/api/recap/layout-ocr');
assert.equal(lastRequest.init.method, 'POST');
assert.equal(JSON.parse(lastRequest.init.body).image, 'data:image/png;base64,fake');
assert.equal(layout.width, 800);
assert.equal(layout.height, 1000);
assert.equal(layout.lines.length, 3);
assert.equal(layout.lines[0].region, 'header-band');
assert.equal(layout.lines[1].region, 'content');
assert.equal(layout.lines[2].region, 'footer-band');

const counts = summarizeLayout(layout);
assert.deepEqual(counts, { 'header-band': 1, 'footer-band': 1, content: 1 });

// A canvas-like source is converted via toDataURL before the request is sent.
const fakeCanvas = { toDataURL: (type) => `${type}-data` };
await detectPageLayout(fakeCanvas, { fetchImpl: fakeFetch });
assert.equal(JSON.parse(lastRequest.init.body).image, 'image/png-data');

// A non-ok response surfaces the server's error message rather than failing silently.
const failingFetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'Layout OCR failed: boom' }) });
await assert.rejects(
  () => detectPageLayout('data:image/png;base64,fake', { fetchImpl: failingFetch }),
  /Layout OCR failed: boom/,
);

console.log('PDF page layout tests passed.');
