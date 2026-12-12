// Unit tests of the PDFs ClassAct writes for court filings (lib/pdf): font
// matching, the sRGB profile, and the writer's output — text-searchable,
// fonts embedded and subset, PDF/A-2b metadata that agrees with the
// document information, no missing-glyph shapes, words fitted to their
// measured widths, and the same file for the same input.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PDF_FONT_KEYS, fallbackFontKeys, fontFamilyList, pdfFontFile, resolvePdfFont } from '../lib/pdf/fonts.js';
import { srgbIccProfile } from '../lib/pdf/srgb-icc.js';
import { pdfaXmp, writePdf } from '../lib/pdf/writer.js';
import { listMarkerText, pageSizeInches, paginateSheet, resolveContent } from '../lib/pdf/capture.js';

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'pdf', 'fonts');
const loadFont = async (key) => new Uint8Array(fs.readFileSync(path.join(FONT_DIR, pdfFontFile(key))));
const CREATED = new Date('2026-11-25T13:30:00Z');

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, isEvalSupported: false }).promise;
  const pages = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    // eslint-disable-next-line no-await-in-loop
    const page = await pdf.getPage(number);
    // eslint-disable-next-line no-await-in-loop
    const content = await page.getTextContent();
    pages.push({ view: page.view, items: content.items, text: content.items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('') });
  }
  return pages;
}

/** Words laid out at their natural widths, as a browser would place them. */
async function layoutWords(text, { key = 'serif-regular', size = 12, x = 72, gap = 3 } = {}) {
  const face = fontkit.create(await loadFont(key));
  const width = (word) => (face.layout(word, { kern: true, liga: false }).positions.reduce((total, position) => total + position.xAdvance, 0) * size) / face.unitsPerEm;
  const words = text.split(' ');
  let left = x;
  return words.map((word, index) => {
    const segment = { text: `${word}${index < words.length - 1 ? ' ' : ''}`, x: left, width: width(word) };
    left += segment.width + gap;
    return segment;
  });
}

test('CSS fonts map to the bundled families, and a different design is reported', () => {
  assert.deepEqual(fontFamilyList('"Times New Roman", Times, serif'), ['times new roman', 'times', 'serif']);
  assert.deepEqual(fontFamilyList("'Book Antiqua', Palatino,serif"), ['book antiqua', 'palatino', 'serif']);
  const times = resolvePdfFont({ fontFamily: '"Times New Roman", Georgia, serif', fontWeight: '400', fontStyle: 'normal' });
  assert.deepEqual([times.key, times.substituted], ['serif-regular', false]);
  const georgia = resolvePdfFont({ fontFamily: 'Georgia, serif', fontWeight: '700', fontStyle: 'italic' });
  assert.deepEqual([georgia.key, georgia.substituted, georgia.requested], ['serif-bolditalic', true, 'georgia']);
  assert.equal(resolvePdfFont({ fontFamily: '"Inter Variable", Inter, sans-serif' }).key, 'sans-regular');
  assert.equal(resolvePdfFont({ fontFamily: '"Courier New", Courier, monospace', fontWeight: 'bold' }).key, 'mono-bold');
  assert.equal(resolvePdfFont({ fontFamily: 'Arial, Helvetica, sans-serif', fontWeight: '500' }).substituted, false);
  assert.equal(resolvePdfFont({ fontFamily: 'serif' }).substituted, false, 'a generic family is not a substitution');
  assert.equal(resolvePdfFont({ fontFamily: 'Unknown Face' }).key, 'serif-regular');
  assert.equal(PDF_FONT_KEYS.length, 12);
  PDF_FONT_KEYS.forEach((key) => assert.ok(fs.existsSync(path.join(FONT_DIR, pdfFontFile(key))), pdfFontFile(key)));
  assert.deepEqual(fallbackFontKeys('serif-bold'), ['sans-bold', 'mono-bold', 'serif-regular', 'sans-regular', 'mono-regular']);
});

test('the bundled fonts are renamed subsets that may be embedded', async () => {
  for (const key of PDF_FONT_KEYS) {
    // eslint-disable-next-line no-await-in-loop
    const face = fontkit.create(await loadFont(key));
    assert.match(face.postscriptName, /^ClassActPrint(Serif|Sans|Mono)-(Regular|Bold|Italic|BoldItalic)$/);
    assert.doesNotMatch(face.familyName, /Liberation|Tinos|Arimo|Cousine/, 'reserved font names are not used');
    assert.equal(face['OS/2'].fsType & 0x0002, 0, 'not restricted from embedding');
    for (const char of 'Aa§¶“”—…½éñ█•') assert.ok(face.hasGlyphForCodePoint(char.codePointAt(0)), `${key} has ${char}`);
  }
  assert.ok(fs.readFileSync(path.join(FONT_DIR, 'OFL.txt'), 'utf8').includes('SIL OPEN FONT LICENSE Version 1.1'));
});

test('the sRGB profile is a well-formed ICC display profile', () => {
  const profile = srgbIccProfile();
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const ascii = (at) => String.fromCharCode(...profile.slice(at, at + 4));
  assert.equal(view.getUint32(0), profile.length);
  assert.equal(view.getUint32(8), 0x02100000);
  assert.deepEqual([ascii(12), ascii(16), ascii(20), ascii(36)], ['mntr', 'RGB ', 'XYZ ', 'acsp']);
  const count = view.getUint32(128);
  const tags = Array.from({ length: count }, (_, index) => {
    const at = 132 + index * 12;
    return { signature: ascii(at), offset: view.getUint32(at + 4), size: view.getUint32(at + 8) };
  });
  assert.deepEqual(tags.map((tag) => tag.signature).sort(), ['bTRC', 'bXYZ', 'cprt', 'desc', 'gTRC', 'gXYZ', 'rTRC', 'rXYZ', 'wtpt']);
  tags.forEach((tag) => {
    assert.equal(tag.offset % 4, 0);
    assert.ok(tag.offset + tag.size <= profile.length);
  });
  const trc = tags.find((tag) => tag.signature === 'rTRC');
  assert.equal(ascii(trc.offset), 'curv');
  const points = view.getUint32(trc.offset + 8);
  assert.equal(view.getUint16(trc.offset + 12), 0);
  assert.equal(view.getUint16(trc.offset + 12 + (points - 1) * 2), 65535);
});

test('generated content and list markers read as text', () => {
  const counters = { value: (name) => (name === 'pleading-line' ? 7 : 0), values: () => [2, 3] };
  const element = { getAttribute: (name) => (name === 'data-label' ? 'Exhibit' : null) };
  assert.equal(resolveContent('")"', element, counters), ')');
  assert.equal(resolveContent('counter(pleading-line)', element, counters), '7');
  assert.equal(resolveContent('counter(pleading-line, upper-roman) ". "', element, counters), 'VII. ');
  assert.equal(resolveContent('counters(x, ".")', element, counters), '2.3');
  assert.equal(resolveContent('attr(data-label) ":"', element, counters), 'Exhibit:');
  assert.equal(resolveContent('""', element, counters), '');
  assert.equal(resolveContent('none', element, counters), null);
  const list = { children: [], getAttribute: (name) => (name === 'start' ? '3' : null), hasAttribute: () => false };
  const items = [0, 1, 2].map(() => ({ localName: 'li', parentElement: list, getAttribute: () => null }));
  list.children = items;
  assert.equal(listMarkerText(items[1], 'decimal'), '4. ');
  assert.equal(listMarkerText(items[2], 'lower-alpha'), 'e. ');
  assert.equal(listMarkerText(items[0], 'upper-roman'), 'III. ');
  assert.equal(listMarkerText(items[0], 'disc'), '\u2022 ');
  assert.deepEqual(pageSizeInches('letter', 'landscape'), [11, 8.5]);
});

test('a written PDF is a text-searchable PDF/A-2b file with its fonts embedded', async () => {
  const pages = [{
    width: 612,
    height: 792,
    items: [
      { type: 'rect', x: 72, y: 150, width: 60, height: 12, color: [0, 0, 0] },
      { type: 'line', x1: 72, y1: 200, x2: 540, y2: 200, width: 0.75, color: [0.2, 0.2, 0.2], dash: [3, 2] },
      { type: 'ellipse', cx: 80, cy: 230, r: 2, color: [0, 0, 0], stroke: 0 },
      { type: 'text', y: 90, size: 12, font: { key: 'serif-regular' }, color: [0, 0, 0], letterSpacing: 0, segments: await layoutWords('UNITED STATES DISTRICT COURT for the § 1983 “class” — café') },
      { type: 'text', y: 120, size: 12, font: { key: 'serif-bold' }, color: [0, 0, 0], segments: await layoutWords('Bold heading', { key: 'serif-bold' }) },
      { type: 'text', y: 160, size: 12, font: { key: 'serif-regular' }, color: [0, 0, 0], segments: [{ text: 'Name 日本 ok', x: 140, width: 60 }] },
    ],
  }, { width: 612, height: 792, items: [{ type: 'text', y: 90, size: 10, font: { key: 'mono-italic' }, color: [0.1, 0.2, 0.6], segments: await layoutWords('Page two', { key: 'mono-italic', size: 10 }) }] }];
  const result = await writePdf(pages, {
    loadFont, title: 'Complaint & Jury Demand <Draft>', author: 'Jordan Lee', subject: 'Class action complaint', keywords: 'complaint', createdAt: CREATED, fileId: '0123456789abcdef0123456789abcdef',
  });
  assert.equal(result.pageCount, 2);
  assert.deepEqual(result.missingCharacters, ['\u65e5', '\u672c'], 'characters no bundled font has are reported');
  assert.deepEqual(result.fontsUsed, ['mono-italic', 'serif-bold', 'serif-regular']);
  const { bytes } = result;
  assert.equal(new TextDecoder().decode(bytes.slice(0, 8)), '%PDF-1.7');
  assert.ok(bytes.slice(9, 14).every((byte, index) => index === 0 || byte > 127), 'binary comment line');

  const text = await pdfText(bytes);
  assert.deepEqual(text[0].view.map(Math.round), [0, 0, 612, 792]);
  const first = text[0].text.replace(/\s+/g, ' ');
  assert.match(first, /UNITED STATES DISTRICT COURT for the § 1983 “class” — café/, 'searchable, with its spaces');
  assert.match(first, /Name ok/, 'a character no font has is left out, not shown as a box');
  assert.match(text[1].text, /Page two/);

  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(doc.getTitle(), 'Complaint & Jury Demand <Draft>');
  assert.equal(doc.getAuthor(), 'Jordan Lee');
  assert.equal(doc.getProducer(), 'ClassAct');
  assert.equal(doc.getCreationDate().toISOString(), CREATED.toISOString());
  assert.equal(doc.catalog.lookup(PDFName.of('Lang')).decodeText(), 'en-US');
  const xmpStream = doc.catalog.lookup(PDFName.of('Metadata'));
  assert.ok(xmpStream instanceof PDFRawStream);
  assert.equal(xmpStream.dict.get(PDFName.of('Filter')), undefined, 'metadata is not compressed');
  const xmp = new TextDecoder().decode(xmpStream.contents);
  assert.match(xmp, /<pdfaid:part>2<\/pdfaid:part>/);
  assert.match(xmp, /<pdfaid:conformance>B<\/pdfaid:conformance>/);
  assert.match(xmp, /<rdf:li xml:lang="x-default">Complaint &amp; Jury Demand &lt;Draft&gt;<\/rdf:li>/, 'title agrees with the document information');
  assert.match(xmp, /<xmp:CreateDate>2026-11-25T13:30:00Z<\/xmp:CreateDate>/);
  assert.match(xmp, /<pdf:Producer>ClassAct<\/pdf:Producer>/);
  const intent = doc.catalog.lookup(PDFName.of('OutputIntents')).lookup(0);
  assert.equal(intent.get(PDFName.of('S')).toString(), '/GTS_PDFA1');
  assert.equal(intent.lookup(PDFName.of('DestOutputProfile')).dict.get(PDFName.of('N')).toString(), '3');
  const id = doc.context.trailerInfo.ID;
  assert.equal(id.size(), 2);
  assert.equal(id.get(0).asString().toLowerCase(), '0123456789abcdef0123456789abcdef');
  assert.equal(doc.context.trailerInfo.Encrypt, undefined);
  assert.equal(doc.catalog.get(PDFName.of('AcroForm')), undefined);
  assert.equal(doc.catalog.get(PDFName.of('Names')), undefined, 'no JavaScript or attached files');

  const objects = doc.context.enumerateIndirectObjects().map(([, object]) => object);
  const typed = (type) => objects.filter((object) => (object.dict || object).get?.(PDFName.of('Type'))?.toString() === type);
  const descriptors = typed('/FontDescriptor');
  assert.equal(descriptors.length, 3);
  descriptors.forEach((descriptor) => {
    assert.ok(descriptor.get(PDFName.of('FontFile2')), 'embedded');
    assert.match(descriptor.get(PDFName.of('FontName')).toString(), /^\/[A-Z]{6}\+ClassActPrint/, 'a subset, named as one');
  });
  typed('/Font').filter((font) => font.get(PDFName.of('Subtype'))?.toString() === '/Type0').forEach((font) => assert.ok(font.get(PDFName.of('ToUnicode')), 'copyable text'));
  assert.equal(typed('/ExtGState').length, 0, 'no transparency');
  assert.equal(objects.filter((object) => object.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image').length, 0);
  assert.equal(objects.filter((object) => object.get?.(PDFName.of('Subtype'))?.toString() === '/Link').length, 0, 'no links');
});

test('words keep their measured widths, and the same input gives the same file', async () => {
  const words = await layoutWords('AVAILABLE TAX WATER');
  const stretched = words.map((word) => ({ ...word, width: word.width * 1.1 }));
  const page = (segments) => [{ width: 612, height: 792, items: [{ type: 'text', y: 100, size: 12, font: { key: 'serif-regular' }, color: [0, 0, 0], segments }] }];
  const options = { loadFont, title: 'Widths', createdAt: CREATED, fileId: 'aa'.repeat(16) };
  const natural = await writePdf(page(words), options);
  const wider = await writePdf(page(stretched), options);
  const span = async (bytes) => {
    const [{ items }] = await pdfText(bytes);
    const words = items.filter((item) => item.str.trim());
    const last = words[words.length - 1];
    return last.transform[4] + last.width - words[0].transform[4];
  };
  const expected = words[words.length - 1].x + words[words.length - 1].width - words[0].x;
  assert.ok(Math.abs((await span(natural.bytes)) - expected) < 1, 'kerned natural widths are kept');
  const expectedWider = stretched[stretched.length - 1].x + stretched[stretched.length - 1].width - stretched[0].x;
  assert.ok(Math.abs((await span(wider.bytes)) - expectedWider) < 1.5, 'a wider measured line is fitted');
  const again = await writePdf(page(words), options);
  assert.deepEqual(Buffer.from(again.bytes), Buffer.from(natural.bytes), 'deterministic for the same version');
});

test('XMP metadata escapes what XML cannot hold', () => {
  const xmp = pdfaXmp({ title: 'A <b> & "c"\u0001', producer: 'ClassAct', createdAt: CREATED });
  assert.match(xmp, /A &lt;b&gt; &amp; &quot;c&quot;</);
  assert.doesNotMatch(xmp, /\u0001/);
});

test('a sheet longer than a page is split inside its margins, between lines, with its furniture on every page', () => {
  const pageHeight = 1056;
  const margin = 96;
  const lineHeight = 24;
  // 70 lines of 16px text in a sheet Review made three pages tall.
  const lines = Array.from({ length: 70 }, (_, index) => {
    const top = margin + index * lineHeight + 3;
    return { type: 'text', top, bottom: top + 18, y: top + 14.5, size: 16, segments: [{ text: `line${index}`, x: 96, width: 40 }] };
  });
  const sheetHeight = pageHeight * 3;
  const items = [
    ...lines,
    { type: 'rect', x: 90, y: margin, width: 1, height: 70 * lineHeight, color: [0, 0, 0] },
    { type: 'text', region: 'footer', top: sheetHeight - 80, bottom: sheetHeight - 62, y: sheetHeight - 66, size: 13, segments: [{ text: 'Page ', x: 380, width: 30 }, { text: '4 ', x: 412, width: 8 }, { text: 'of ', x: 422, width: 14 }, { text: '4', x: 438, width: 8 }] },
    { type: 'text', region: 'gutter', top: margin + 10, bottom: margin + 24, y: margin + 21, size: 13, segments: [{ text: '1', x: 60, width: 7 }] },
    { type: 'rect', region: 'gutter', x: 70, y: margin, width: 1, height: sheetHeight - 2 * margin, color: [0.5, 0.5, 0.5] },
    { type: 'text', region: 'notes', top: sheetHeight - 140, bottom: sheetHeight - 126, y: sheetHeight - 129, size: 13, segments: [{ text: 'Note.', x: 96, width: 30 }] },
  ];
  const pages = paginateSheet(items, { sheetHeight, pageHeight, marginTop: margin, marginBottom: margin, firstPage: 2 });
  assert.equal(pages.length, 2, '70 lines of 24px fit in two pages of 864px');
  const bodyText = pages.map((page) => page.filter((item) => item.type === 'text' && !item.region).map((item) => item.segments[0].text));
  assert.equal(bodyText.flat().length, 70, 'every line once');
  assert.deepEqual([bodyText[0][0], bodyText[1][0]], ['line0', 'line36']);
  pages.forEach((page) => page.filter((item) => item.type === 'text' && !item.region).forEach((item) => {
    assert.ok(item.top >= margin - 0.5 && item.bottom <= pageHeight - margin + 0.5, `${item.segments[0].text} inside the margins`);
  }));
  const footers = pages.map((page) => page.find((item) => item.region === 'footer'));
  assert.deepEqual(footers.map((footer) => footer.segments.map((segment) => segment.text).join('')), ['Page 2 of 4', 'Page 3 of 4'], 'each page numbered');
  footers.forEach((footer) => assert.ok(footer.y > pageHeight - margin && footer.y < pageHeight));
  pages.forEach((page) => {
    const rule = page.find((item) => item.region === 'gutter' && item.type === 'rect');
    assert.ok(Math.abs(rule.y - margin) < 0.01 && Math.abs(rule.height - (pageHeight - 2 * margin)) < 0.01, 'the gutter spans one page of text');
    assert.ok(page.some((item) => item.region === 'gutter' && item.type === 'text'));
  });
  assert.equal(pages[0].filter((item) => item.region === 'notes').length, 0);
  assert.equal(pages[1].filter((item) => item.region === 'notes').length, 1, 'footnotes end the last page');
  const rules = pages.map((page) => page.find((item) => item.type === 'rect' && !item.region));
  assert.ok(rules.every(Boolean), 'a rule across the break is split onto both pages');
  assert.ok(rules[0].y + rules[0].height <= pageHeight - margin + 0.5);
});
