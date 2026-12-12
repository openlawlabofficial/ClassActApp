/**
 * Writes court-ready PDFs from laid-out pages (lib/pdf/capture.js builds
 * them from Review's sheets in the browser).
 *
 * What the files are:
 * - Text is real text in embedded, subsetted TrueType fonts (lib/pdf/fonts.js),
 *   with a ToUnicode map, so the file is text-searchable and copies cleanly.
 *   Every word is placed where the page laid it out; each line is fitted to
 *   its measured width, so line breaks and justification match Review.
 * - PDF/A-2b (ISO 19005-2, level B): XMP metadata that agrees with the
 *   document information, an sRGB output intent, a file identifier, no
 *   transparency, encryption, JavaScript, links, attachments or form fields,
 *   and no reference to a font's missing-glyph shape. New York (NYSCEF) and
 *   Florida require PDF/A; federal CM/ECF and other systems accept it.
 *
 * Page model (points, origin at the page's top left, y downwards):
 *   { width, height, items: [
 *     { type: 'rect', x, y, width, height, color: [r, g, b] },
 *     { type: 'line', x1, y1, x2, y2, width, color, dash: [on, off] | null },
 *     { type: 'ellipse', cx, cy, r, color, stroke },  (a list bullet; stroke 0 fills it)
 *     { type: 'image', x, y, width, height, data: Uint8Array (JPEG), key },
 *     { type: 'text', y (baseline), size, font: { key }, color, letterSpacing,
 *       segments: [{ text, x, width }] },
 *   ] }
 * A text segment is one word as laid out: `x` where it starts, `width` its
 * measured width, `text` the word with a trailing space when one follows.
 *
 * Works in the browser and in Node (tests).
 */
import {
  PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, PDFString,
  beginText, endText, popGraphicsState, pushGraphicsState, rgb, setCharacterSpacing, setCharacterSqueeze, setFillingRgbColor,
  setFontAndSize, setTextMatrix,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { fallbackFontKeys, pdfFontKey } from './fonts.js';
import { SRGB_PROFILE_NAME, srgbIccProfile } from './srgb-icc.js';

export const PDF_PRODUCER = 'ClassAct';

// Characters that take no space and show nothing.
const INVISIBLE = /[\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/gu;

const round = (value, places = 3) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function xmlEscape(value) {
  return String(value ?? '').replace(/[<>&"']/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char])
    // Characters XML 1.0 cannot hold.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
}

const isoSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** XMP metadata for PDF/A-2b that agrees with the document information dictionary. */
export function pdfaXmp({ title, author, subject, keywords, creator, producer, createdAt, modifiedAt }) {
  const created = isoSeconds(createdAt);
  const modified = isoSeconds(modifiedAt || createdAt);
  const alt = (value) => `<rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(value)}</rdf:li></rdf:Alt>`;
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
   <dc:format>application/pdf</dc:format>
   ${title ? `<dc:title>${alt(title)}</dc:title>` : ''}
   ${author ? `<dc:creator><rdf:Seq><rdf:li>${xmlEscape(author)}</rdf:li></rdf:Seq></dc:creator>` : ''}
   ${subject ? `<dc:description>${alt(subject)}</dc:description>` : ''}
   <xmp:CreateDate>${created}</xmp:CreateDate>
   <xmp:ModifyDate>${modified}</xmp:ModifyDate>
   <xmp:MetadataDate>${modified}</xmp:MetadataDate>
   ${creator ? `<xmp:CreatorTool>${xmlEscape(creator)}</xmp:CreatorTool>` : ''}
   <pdf:Producer>${xmlEscape(producer)}</pdf:Producer>
   ${keywords ? `<pdf:Keywords>${xmlEscape(keywords)}</pdf:Keywords>` : ''}
   <pdfaid:part>2</pdfaid:part>
   <pdfaid:conformance>B</pdfaid:conformance>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

function randomHex(bytes = 16) {
  const values = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(values);
  else for (let index = 0; index < bytes; index += 1) values[index] = Math.floor(Math.random() * 256);
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Writes the pages as one PDF.
 *
 * @param {object[]} pages  the page model above
 * @param {object} options
 * @param {(key: string) => Promise<Uint8Array>} options.loadFont  bytes of a bundled font (lib/pdf/fonts.js keys)
 * @returns {Promise<{ bytes: Uint8Array, pageCount: number, missingCharacters: string[], fontsUsed: string[] }>}
 */
export async function writePdf(pages, {
  loadFont, title = '', author = '', subject = '', keywords = '', creator = PDF_PRODUCER, producer = PDF_PRODUCER,
  language = 'en-US', createdAt = new Date(), fileId = randomHex(),
} = {}) {
  if (typeof loadFont !== 'function') throw new TypeError('writePdf needs loadFont');
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  const created = new Date(Math.floor(createdAt.getTime() / 1000) * 1000);

  // A bundled font is read when a character needs looking up in it, and
  // embedded only once something is drawn with it.
  const faces = new Map(); // key -> Promise<{ key, face, bytes }>
  const face = (key) => {
    if (!faces.has(key)) {
      faces.set(key, (async () => {
        const bytes = await loadFont(key);
        return { key, face: fontkit.create(bytes), bytes };
      })());
    }
    return faces.get(key);
  };
  const embedded = new Map(); // key -> Promise<{ key, face, pdf }>
  const font = (key) => {
    if (!embedded.has(key)) {
      embedded.set(key, (async () => {
        const entry = await face(key);
        // A subset's name starts with a six-letter tag (PDF 32000-1, 9.6.4).
        const tag = Array.from({ length: 6 }, (_, index) => String.fromCharCode(65 + ((parseInt(fileId.slice(index * 2, index * 2 + 2), 16) || 0) + embedded.size + index) % 26)).join('');
        const pdf = await doc.embedFont(entry.bytes, { subset: true, customName: `${tag}+${entry.face.postscriptName}`, features: { liga: false, kern: false } });
        return { key, face: entry.face, pdf };
      })());
    }
    return embedded.get(key);
  };
  const missing = new Set();
  const used = new Set();

  // Splits a word into pieces by the first bundled font that has each
  // character; a character none has is left out (and reported), since
  // PDF/A forbids showing the missing-glyph shape.
  async function piecesFor(text, primaryKey) {
    const pieces = [];
    const keys = [primaryKey, ...fallbackFontKeys(primaryKey)];
    for (const char of text.replace(INVISIBLE, '')) {
      const codePoint = char.codePointAt(0);
      let chosen = null;
      if (/\s/u.test(char)) chosen = primaryKey;
      else {
        for (const key of keys) {
          // eslint-disable-next-line no-await-in-loop
          const entry = await face(key);
          if (entry.face.hasGlyphForCodePoint(codePoint)) {
            chosen = key;
            break;
          }
        }
      }
      if (!chosen) {
        missing.add(char);
        continue;
      }
      const output = /\s/u.test(char) ? ' ' : char;
      const last = pieces[pieces.length - 1];
      if (last && last.key === chosen) last.text += output;
      else pieces.push({ key: chosen, text: output });
    }
    return pieces;
  }

  const images = new Map();
  async function image(item) {
    const key = item.key || item.data;
    if (!images.has(key)) images.set(key, doc.embedJpg(item.data));
    return images.get(key);
  }

  for (const model of pages) {
    const page = doc.addPage([model.width, model.height]);
    const height = model.height;
    const fontNames = new Map();
    const fontName = (entry) => {
      if (!fontNames.has(entry.key)) fontNames.set(entry.key, page.node.newFontDictionary(entry.pdf.name, entry.pdf.ref));
      return fontNames.get(entry.key);
    };

    for (const item of model.items || []) {
      if (item.type === 'rect') {
        if (!(item.width > 0 && item.height > 0)) continue;
        page.drawRectangle({ x: round(item.x), y: round(height - item.y - item.height), width: round(item.width), height: round(item.height), color: rgb(...item.color), borderWidth: 0 });
      } else if (item.type === 'line') {
        page.drawLine({
          start: { x: round(item.x1), y: round(height - item.y1) },
          end: { x: round(item.x2), y: round(height - item.y2) },
          thickness: round(item.width), color: rgb(...item.color),
          ...(item.dash ? { dashArray: item.dash.map((value) => round(value)) } : {}),
        });
      } else if (item.type === 'ellipse') {
        if (!(item.r > 0)) continue;
        const color = rgb(...item.color);
        page.drawEllipse({
          x: round(item.cx), y: round(height - item.cy), xScale: round(item.r), yScale: round(item.r),
          ...(item.stroke > 0 ? { borderColor: color, borderWidth: round(item.stroke) } : { color }),
        });
      } else if (item.type === 'image') {
        // eslint-disable-next-line no-await-in-loop
        const embedded = await image(item);
        page.drawImage(embedded, { x: round(item.x), y: round(height - item.y - item.height), width: round(item.width), height: round(item.height) });
      } else if (item.type === 'text') {
        // eslint-disable-next-line no-await-in-loop
        await drawTextRun(page, item, height, { font, fontName, piecesFor, used });
      }
    }
  }

  // Document information and the matching XMP metadata.
  const info = { title: String(title || ''), author: String(author || ''), subject: String(subject || ''), keywords: String(keywords || ''), creator, producer, createdAt: created, modifiedAt: created };
  if (info.title) doc.setTitle(info.title, { showInWindowTitleBar: true });
  if (info.author) doc.setAuthor(info.author);
  if (info.subject) doc.setSubject(info.subject);
  if (info.keywords) doc.setKeywords([info.keywords]);
  doc.setCreator(info.creator);
  doc.setProducer(info.producer);
  doc.setCreationDate(created);
  doc.setModificationDate(created);
  if (language) doc.setLanguage(language);
  const context = doc.context;
  const xmp = context.stream(new TextEncoder().encode(pdfaXmp(info)), { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), context.register(xmp));
  const profile = context.flateStream(srgbIccProfile(), { N: 3 });
  const outputIntent = context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFA1',
    OutputConditionIdentifier: PDFString.of(SRGB_PROFILE_NAME),
    Info: PDFString.of(SRGB_PROFILE_NAME),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: context.register(profile),
  });
  doc.catalog.set(PDFName.of('OutputIntents'), context.obj([outputIntent]));
  const id = PDFHexString.of(String(fileId).replace(/[^0-9a-f]/gi, '').padEnd(32, '0').slice(0, 32));
  context.trailerInfo.ID = context.obj([id, id]);

  const bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  return { bytes, pageCount: pages.length, missingCharacters: [...missing], fontsUsed: [...used].sort() };
}

/**
 * Glyph advances for a piece of text in one font, with the font's kerning:
 * `chunks` split the text where a kerning adjustment falls, each with the
 * adjustment before it in TJ units (thousandths of the font size).
 */
function shapePiece(entry, text, size) {
  const run = entry.face.layout(text, { kern: true, liga: false, clig: false, calt: false, dlig: false, rlig: false });
  const unitsPerEm = entry.face.unitsPerEm || 1000;
  const chunks = [];
  let advance = 0;
  let current = null;
  run.glyphs.forEach((glyph, index) => {
    const position = run.positions[index];
    const chars = String.fromCodePoint(...(glyph.codePoints?.length ? glyph.codePoints : [0xfffd]));
    const previous = index > 0 ? run.positions[index - 1].xAdvance - run.glyphs[index - 1].advanceWidth : 0;
    if (!current || Math.abs(previous) > 0.5) {
      current = { text: '', adjust: index > 0 ? round((-previous * 1000) / unitsPerEm, 2) : 0 };
      chunks.push(current);
    }
    current.text += chars;
    advance += position.xAdvance;
  });
  const lastIsSpace = /\s$/u.test(text);
  const spaceAdvance = lastIsSpace && run.positions.length ? run.positions[run.positions.length - 1].xAdvance : 0;
  return { chunks, glyphs: run.glyphs.length, width: (advance * size) / unitsPerEm, trailing: (spaceAdvance * size) / unitsPerEm, trailingGlyphs: lastIsSpace ? 1 : 0 };
}

/**
 * One line of a text node: each word starts where the layout put it, with
 * the font's kerning and the CSS letter-spacing, and the line is
 * horizontally scaled so the words keep their measured widths.
 */
async function drawTextRun(page, item, height, { font, fontName, piecesFor, used }) {
  const size = Number(item.size);
  if (!(size > 0) || !Array.isArray(item.segments) || !item.segments.length) return;
  const primaryKey = item.font?.key || pdfFontKey('serif', false, false);
  const spacing = Number(item.letterSpacing) || 0;
  const segments = [];
  for (const segment of item.segments) {
    // eslint-disable-next-line no-await-in-loop
    const pieces = await piecesFor(String(segment.text || ''), primaryKey);
    if (!pieces.some((piece) => /\S/u.test(piece.text))) continue;
    let natural = 0;
    for (const piece of pieces) {
      // eslint-disable-next-line no-await-in-loop
      piece.entry = await font(piece.key);
      piece.shape = shapePiece(piece.entry, piece.text, size);
      piece.width = piece.shape.width + spacing * piece.shape.glyphs;
      natural += piece.width;
    }
    // The visible width leaves out the trailing space.
    const last = pieces[pieces.length - 1].shape;
    const visible = natural - last.trailing - spacing * last.trailingGlyphs;
    segments.push({ x: Number(segment.x), width: Number(segment.width), pieces, natural, visible });
  }
  if (!segments.length) return;
  const measured = segments.reduce((total, segment) => total + (segment.width > 0 ? segment.width : segment.visible), 0);
  const naturalVisible = segments.reduce((total, segment) => total + segment.visible, 0);
  const squeeze = naturalVisible > 0 ? clamp((measured / naturalVisible) * 100, 50, 200) : 100;
  const scale = squeeze / 100;
  const baseline = height - Number(item.y);
  const color = Array.isArray(item.color) ? item.color : [0, 0, 0];
  const operators = [pushGraphicsState(), setFillingRgbColor(...color.map((value) => round(value, 4))), beginText()];
  operators.push(setCharacterSqueeze(round(squeeze, 3)));
  if (spacing) operators.push(setCharacterSpacing(round(spacing, 4)));
  operators.push(setTextMatrix(1, 0, 0, 1, round(segments[0].x), round(baseline)));
  let currentKey = null;
  let array = [];
  let pen = segments[0].x;
  const flush = () => {
    if (!array.length) return;
    operators.push(PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [page.doc.context.obj(array)]));
    array = [];
  };
  segments.forEach((segment, index) => {
    if (index > 0) {
      const gap = segment.x - pen;
      if (Math.abs(gap) > 0.005) array.push(PDFNumber.of(round((-gap * 1000) / (size * scale), 2)));
      pen = segment.x;
    }
    segment.pieces.forEach((piece) => {
      if (piece.entry.key !== currentKey) {
        flush();
        operators.push(setFontAndSize(fontName(piece.entry), round(size, 3)));
        currentKey = piece.entry.key;
        used.add(currentKey);
      }
      piece.shape.chunks.forEach((chunk) => {
        if (chunk.adjust) array.push(PDFNumber.of(chunk.adjust));
        array.push(piece.entry.pdf.encodeText(chunk.text));
      });
      pen += piece.width * scale;
    });
  });
  flush();
  operators.push(endText(), popGraphicsState());
  page.pushOperators(...operators);
}
