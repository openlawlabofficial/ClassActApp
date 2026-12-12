/**
 * A document's print-ready pages (Review's sheets, as app.js builds them for
 * printing) as a court-ready PDF, in the browser.
 *
 * The pages are rendered in a hidden frame with the editor's CSS, read by
 * lib/pdf/capture.js and written by lib/pdf/writer.js. Loaded on demand,
 * when a package or a PDF is downloaded.
 */
import { capturePages } from './capture.js';
import { pdfFontFile } from './fonts.js';
import { writePdf } from './writer.js';

const FONT_URLS = import.meta.glob('./fonts/*.ttf', { query: '?url', import: 'default', eager: true });
const fontBytes = new Map();

function loadFont(key) {
  const file = pdfFontFile(key);
  if (!fontBytes.has(file)) {
    const url = FONT_URLS[`./fonts/${file}`];
    fontBytes.set(file, (async () => {
      if (!url) throw new Error(`The PDF font ${file} is missing from this build.`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The PDF font ${file} could not be loaded (${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    })().catch((error) => {
      fontBytes.delete(file);
      throw error;
    }));
  }
  return fontBytes.get(file);
}

function frameFor(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // Off screen but laid out at full size; the sheets set their own width.
  frame.style.cssText = 'position:fixed;left:-30000px;top:0;width:1400px;height:1100px;border:0;visibility:hidden;pointer-events:none;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  // The sheet is always paper: light colours whatever the app's theme.
  doc.documentElement.setAttribute('data-theme', 'light');
  doc.documentElement.style.colorScheme = 'light';
  return frame;
}

/**
 * @param {string} html  a standalone print page (app.js documentPrintHtml)
 * @returns {Promise<{ bytes: Uint8Array, pageCount: number, problems: object }>}
 */
export async function htmlToPdf(html, {
  title = '', author = '', subject = '', keywords = '', size = 'letter', orientation = 'portrait', createdAt = new Date(), fileId,
} = {}) {
  const frame = frameFor(html);
  try {
    const doc = frame.contentDocument;
    // Layout first, so the fonts the pages use start loading.
    void doc.body?.offsetHeight;
    await doc.fonts?.ready;
    const root = doc.querySelector('.review-document') || doc.body;
    const { pages, problems } = await capturePages(root, { size, orientation });
    if (!pages.length) throw new Error('The document has no pages to print.');
    const result = await writePdf(pages, { loadFont, title, author, subject, keywords, createdAt, fileId });
    return { bytes: result.bytes, pageCount: result.pageCount, problems: { ...problems, missingCharacters: result.missingCharacters } };
  } finally {
    frame.remove();
  }
}
