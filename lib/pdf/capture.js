/**
 * Reads laid-out pages from the DOM into the page model lib/pdf/writer.js
 * writes (browser only).
 *
 * The pages are Review's sheets (`.review-document__page`), rendered in a
 * document with the editor's CSS. Nothing is laid out again: every word is
 * read where the browser put it (a Range per word), with its computed font,
 * size and colour, so the PDF has the same line breaks, page breaks and
 * spacing as the pages that were reviewed and approved. Backgrounds and
 * borders become filled rectangles (redaction bars, table rules, the
 * pleading-line rule, signature lines), pictures are drawn as JPEGs, and
 * text the CSS generates (list numbers and bullets, ::before and ::after
 * content such as a caption's ")" or a line count) is turned into real
 * text first so it is captured too.
 *
 * Text inside a redaction never reaches the PDF: its words were already
 * replaced by blocks and are transparent, and anything else in a redaction
 * is skipped as well. Only its black bar is drawn.
 */
import { resolvePdfFont } from './fonts.js';

const PT_PER_PX = 72 / 96;
const PX_PER_IN = 96;

export const PAGE_SIZES_IN = Object.freeze({ letter: [8.5, 11], legal: [8.5, 14], a4: [210 / 25.4, 297 / 25.4] });

/** Page width and height in inches. */
export function pageSizeInches(size = 'letter', orientation = 'portrait') {
  const [width, height] = PAGE_SIZES_IN[size] || PAGE_SIZES_IN.letter;
  return orientation === 'landscape' ? [height, width] : [width, height];
}

const SKIPPED_TAGS = new Set(['script', 'style', 'template', 'noscript', 'head', 'title', 'meta', 'link', 'button', 'input', 'select', 'textarea']);
const NO_PSEUDO_TAGS = new Set(['img', 'br', 'hr', 'input', 'textarea', 'select', 'iframe', 'svg', 'video', 'canvas', 'audio', 'object', 'embed', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'col', 'ol', 'ul']);
const UNSUPPORTED_TAGS = new Set(['svg', 'canvas', 'video', 'iframe', 'object', 'embed', 'audio']);

// Properties copied from a ::before or ::after box to the span that
// replaces it, so it lays out exactly as the pseudo-element did.
const PSEUDO_PROPERTIES = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'float', 'clear', 'z-index', 'transform', 'transform-origin',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'box-sizing',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'background-color', 'color', 'opacity', 'visibility',
  'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'font-stretch', 'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'text-indent', 'text-transform', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style',
  'vertical-align', 'white-space', 'flex-grow', 'flex-shrink', 'flex-basis', 'order', 'align-self',
];

/* Colours ------------------------------------------------------------------ */

const RGB_PATTERN = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;
const SRGB_PATTERN = /^color\(\s*srgb\s+([\d.e+-]+%?)\s+([\d.e+-]+%?)\s+([\d.e+-]+%?)(?:\s*\/\s*([\d.e+-]+%?))?\s*\)$/i;
const unit = (value, scale = 1) => (/%$/.test(value) ? parseFloat(value) / 100 : parseFloat(value) / scale);

/** CSS colour → { r, g, b, a } in 0..1 (sRGB), or null. */
function colorParser(doc) {
  const canvas = doc.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (value) => {
    if (!value || value === 'transparent' || value === 'none') return null;
    if (cache.has(value)) return cache.get(value);
    let result = null;
    const rgb = RGB_PATTERN.exec(value);
    const srgb = !rgb && SRGB_PATTERN.exec(value);
    if (rgb) result = { r: Number(rgb[1]) / 255, g: Number(rgb[2]) / 255, b: Number(rgb[3]) / 255, a: rgb[4] === undefined ? 1 : unit(rgb[4]) };
    else if (srgb) result = { r: unit(srgb[1]), g: unit(srgb[2]), b: unit(srgb[3]), a: srgb[4] === undefined ? 1 : unit(srgb[4]) };
    else if (context) {
      // Any other colour (oklch, lab, display-p3, a name): paint one pixel
      // and read it back in sRGB.
      try {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = '#000';
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        result = a ? { r: r / 255, g: g / 255, b: b / 255, a: a / 255 } : { r: 0, g: 0, b: 0, a: 0 };
      } catch {
        result = null;
      }
    }
    if (result) result = { r: clamp01(result.r), g: clamp01(result.g), b: clamp01(result.b), a: clamp01(result.a) };
    cache.set(value, result);
    return result;
  };
}

// PDF/A-2b files here are written without transparency: a translucent
// colour is mixed with the white sheet instead.
const onWhite = (color, opacity = 1) => {
  const alpha = Math.max(0, Math.min(1, (color?.a ?? 1) * opacity));
  return [color.r, color.g, color.b].map((channel) => Math.round((channel * alpha + (1 - alpha)) * 10000) / 10000);
};

const isWhite = (rgb) => rgb.every((channel) => channel > 0.995);

/* Generated content ------------------------------------------------------- */

const COUNTER_STYLES = {
  decimal: (n) => String(n),
  'decimal-leading-zero': (n) => (n < 10 && n >= 0 ? `0${n}` : String(n)),
  'lower-alpha': (n) => alphabetic(n, 'a'),
  'lower-latin': (n) => alphabetic(n, 'a'),
  'upper-alpha': (n) => alphabetic(n, 'A'),
  'upper-latin': (n) => alphabetic(n, 'A'),
  'lower-roman': (n) => roman(n).toLowerCase(),
  'upper-roman': (n) => roman(n),
  'lower-greek': (n) => (n >= 1 && n <= 24 ? String.fromCharCode(0x3b0 + n + (n > 17 ? 1 : 0)) : String(n)),
  disc: () => '•',
  circle: () => '◦',
  square: () => '▪',
  none: () => '',
};

function alphabetic(n, first) {
  if (n < 1) return String(n);
  let value = n;
  let out = '';
  while (value > 0) {
    value -= 1;
    out = String.fromCharCode(first.charCodeAt(0) + (value % 26)) + out;
    value = Math.floor(value / 26);
  }
  return out;
}

function roman(n) {
  if (n < 1 || n > 3999) return String(n);
  const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let value = n;
  let out = '';
  table.forEach(([amount, letters]) => {
    while (value >= amount) {
      out += letters;
      value -= amount;
    }
  });
  return out;
}

const counterText = (value, style = 'decimal') => (COUNTER_STYLES[String(style).trim()] || COUNTER_STYLES.decimal)(value);

/** CSS counters followed through the document, as the CSS Lists spec scopes them (simplified). */
function counterTracker() {
  const instances = new Map(); // name -> [{ value, owner }]
  const pairs = (value, fallback) => {
    if (!value || value === 'none') return [];
    const out = [];
    const tokens = String(value).trim().split(/\s+/);
    for (let index = 0; index < tokens.length; index += 1) {
      const name = tokens[index];
      const next = Number(tokens[index + 1]);
      if (Number.isFinite(next) && tokens[index + 1] !== '') {
        out.push([name, next]);
        index += 1;
      } else out.push([name, fallback]);
    }
    return out.filter(([name]) => name && name !== 'list-item');
  };
  const stack = (name) => {
    if (!instances.has(name)) instances.set(name, []);
    return instances.get(name);
  };
  return {
    enter(element, style) {
      pairs(style.counterReset, 0).forEach(([name, value]) => {
        const list = stack(name);
        const top = list[list.length - 1];
        // A reset on a sibling of the element that made the innermost
        // instance replaces it; otherwise it starts a nested one.
        if (top && top.owner === element.parentElement) top.value = value;
        else list.push({ value, owner: element.parentElement });
      });
      pairs(style.counterSet, 0).forEach(([name, value]) => {
        const list = stack(name);
        if (list.length) list[list.length - 1].value = value;
        else list.push({ value, owner: null });
      });
      pairs(style.counterIncrement, 1).forEach(([name, value]) => {
        const list = stack(name);
        if (!list.length) list.push({ value: 0, owner: null });
        list[list.length - 1].value += value;
      });
    },
    leave(element) {
      instances.forEach((list) => {
        while (list.length && list[list.length - 1].owner === element) list.pop();
      });
    },
    value(name) {
      const list = instances.get(name);
      return list?.length ? list[list.length - 1].value : 0;
    },
    values(name) {
      return (instances.get(name) || []).map((entry) => entry.value);
    },
  };
}

function unescapeCss(text) {
  return text.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (match, hex, char) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : char));
}

/** The text a computed `content` value shows, or null for none. */
export function resolveContent(value, element, counters) {
  const source = String(value ?? '').trim();
  if (!source || source === 'none' || source === 'normal') return null;
  let out = '';
  const pattern = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(counters?)\(\s*([^)]*)\)|attr\(\s*([^)\s]+)[^)]*\)|(open-quote|close-quote|no-open-quote|no-close-quote)|url\([^)]*\)|\/.*$/gi;
  let match;
  while ((match = pattern.exec(source))) {
    if (match[1] !== undefined || match[2] !== undefined) out += unescapeCss(match[1] ?? match[2]);
    else if (match[3]) {
      const args = match[4].split(',').map((part) => part.trim().replace(/^["']|["']$/g, ''));
      if (match[3].toLowerCase() === 'counter') out += counterText(counters.value(args[0]), args[1]);
      else out += counters.values(args[0]).map((entry) => counterText(entry, args[2])).join(args[1] ?? '.');
    } else if (match[5]) out += element.getAttribute(match[5]) || '';
    else if (match[6] === 'open-quote') out += '“';
    else if (match[6] === 'close-quote') out += '”';
  }
  return out;
}

/**
 * Replaces each rendered ::before and ::after with a span holding its text
 * and copying its box, so the capture can read it like any other text.
 */
function materializeGeneratedContent(root) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const style = doc.createElement('style');
  style.textContent = '[data-pdf-before]::before{content:none!important}[data-pdf-after]::after{content:none!important}';
  (doc.head || doc.documentElement).appendChild(style);
  const counters = counterTracker();
  const plans = [];
  const visit = (element) => {
    const computed = win.getComputedStyle(element);
    if (computed.display === 'none') return;
    counters.enter(element, computed);
    const tag = element.localName;
    const pseudo = (which) => {
      if (NO_PSEUDO_TAGS.has(tag)) return null;
      const box = win.getComputedStyle(element, which);
      if (box.display === 'none') return null;
      const text = resolveContent(box.content, element, counters);
      if (text === null) return null;
      const painted = ['top', 'right', 'bottom', 'left'].some((side) => parseFloat(box[`border${side[0].toUpperCase()}${side.slice(1)}Width`]) > 0 && box[`border${side[0].toUpperCase()}${side.slice(1)}Style`] !== 'none')
        || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(box.backgroundColor);
      if (!text && !painted) return null;
      return { which, text, style: PSEUDO_PROPERTIES.map((name) => [name, box.getPropertyValue(name)]) };
    };
    const before = pseudo('::before');
    Array.from(element.children).forEach(visit);
    const after = pseudo('::after');
    counters.leave(element);
    if (before || after) plans.push({ element, before, after });
  };
  visit(root);
  // Inserted after the walk, so nothing moves while styles are read.
  plans.forEach(({ element, before, after }) => {
    [before, after].filter(Boolean).forEach((plan) => {
      const span = doc.createElement('span');
      span.setAttribute('data-pdf-generated', '');
      span.textContent = plan.text;
      plan.style.forEach(([name, value]) => { if (value) span.style.setProperty(name, value); });
      if (plan.which === '::before') {
        element.insertBefore(span, element.firstChild);
        element.setAttribute('data-pdf-before', '');
      } else {
        element.appendChild(span);
        element.setAttribute('data-pdf-after', '');
      }
    });
  });
  return plans.length;
}

/** A list item's marker text ("1. ", "a. ", "• "), or '' when it has none. */
export function listMarkerText(element, listStyleType) {
  const type = String(listStyleType || 'disc').trim();
  if (type === 'none' || /^["']/.test(type)) return type === 'none' ? '' : unescapeCss(type.slice(1, -1));
  const list = element.parentElement;
  const ordered = !['disc', 'circle', 'square'].includes(type);
  if (!ordered) return `${counterText(0, type)} `;
  const items = Array.from(list?.children || []).filter((child) => child.localName === 'li');
  const reversed = list?.hasAttribute?.('reversed');
  let value = Number.parseInt(list?.getAttribute?.('start'), 10);
  if (!Number.isFinite(value)) value = reversed ? items.length : 1;
  for (const item of items) {
    const own = Number.parseInt(item.getAttribute('value'), 10);
    if (Number.isFinite(own)) value = own;
    if (item === element) break;
    value += reversed ? -1 : 1;
  }
  return `${counterText(value, type)}. `;
}

/* Pages from a tall sheet ------------------------------------------------- */

const SHEET_REGIONS = [
  ['review-document__header', 'header'],
  ['review-document__footer', 'footer'],
  ['review-document__gutter', 'gutter'],
  ['document-footnotes', 'notes'],
];

/** An item's top and bottom on its sheet. */
export function itemExtent(item) {
  if (item.type === 'text') return [item.top ?? item.y - item.size, item.bottom ?? item.y + item.size * 0.25];
  if (item.type === 'line') return [Math.min(item.y1, item.y2), Math.max(item.y1, item.y2)];
  if (item.type === 'ellipse') return [item.cy - item.r, item.cy + item.r];
  return [item.y, item.y + item.height];
}

function moveItem(item, dy) {
  if (!dy) return { ...item };
  if (item.type === 'text') return { ...item, y: item.y + dy, top: (item.top ?? item.y) + dy, bottom: (item.bottom ?? item.y) + dy };
  if (item.type === 'line') return { ...item, y1: item.y1 + dy, y2: item.y2 + dy };
  if (item.type === 'ellipse') return { ...item, cy: item.cy + dy };
  return { ...item, y: item.y + dy };
}

// "Page 4 of 4" on a page continued from the same sheet: its own number.
function renumber(item, pageNumber) {
  if (item.type !== 'text' || !pageNumber) return item;
  const text = item.segments.map((segment) => segment.text).join('');
  if (!/^\s*Page\s+\d+\s+of\s+\d+\s*$/.test(text)) return item;
  const index = item.segments.findIndex((segment) => /^\d+\s?$/.test(segment.text));
  if (index < 0) return item;
  const segments = item.segments.map((segment, at) => (at === index
    ? { ...segment, text: segment.text.replace(/\d+/, String(pageNumber)), width: 0 }
    : segment));
  return { ...item, segments };
}

/**
 * Pages from a sheet taller than one (a block longer than a page, or text
 * that ran over), as the editor counts them: the body in slices of the
 * page's content height, inside the sheet's margins, broken between lines
 * and never through one; the running header, footer and numbered-line
 * gutter on every page, the page number counted on; footnotes at the foot
 * of the last page. Items are in sheet pixels, top left origin.
 */
export function paginateSheet(items, { sheetHeight, pageHeight, marginTop, marginBottom, firstPage = null }) {
  const contentHeight = Math.max(1, pageHeight - marginTop - marginBottom);
  const body = items.filter((item) => !item.region);
  const end = body.reduce((bottom, item) => Math.max(bottom, itemExtent(item)[1]), marginTop);
  // Lines of text, pictures and bullets are not cut by a page break.
  const solid = body
    .filter((item) => item.type === 'text' || item.type === 'image' || item.type === 'ellipse')
    .map(itemExtent)
    .filter(([top, bottom]) => bottom - top < contentHeight);
  const starts = [];
  let start = marginTop;
  while (start < end - 0.5 && starts.length < 1000) {
    starts.push(start);
    let limit = start + contentHeight;
    let moved = true;
    while (moved) {
      moved = false;
      for (const [top, bottom] of solid) {
        if (top > start + 0.5 && top < limit - 0.5 && bottom > limit + 0.5) {
          limit = top;
          moved = true;
        }
      }
    }
    // Break midway between the cut line and the one above it, where the
    // line boxes meet, so the next page's first line sits as a first line does.
    const above = solid.reduce((lowest, [top, bottom]) => (bottom <= limit + 0.5 && top > start + 0.5 ? Math.max(lowest, bottom) : lowest), -Infinity);
    if (above > start && above < limit) limit = (above + limit) / 2;
    start = limit;
  }
  if (!starts.length) starts.push(marginTop);
  const count = starts.length;
  const pageOf = (y) => {
    let index = 0;
    for (let page = 1; page < count; page += 1) if (y >= starts[page] - 0.5) index = page;
    return index;
  };
  const shift = (index) => marginTop - starts[index];
  const pages = Array.from({ length: count }, () => []);
  body.forEach((item) => {
    const [top, bottom] = itemExtent(item);
    const first = pageOf(top);
    const last = item.type === 'rect' || (item.type === 'line' && item.x1 === item.x2) ? pageOf(bottom - 0.01) : first;
    if (first === last) {
      pages[first].push(moveItem(item, shift(first)));
      return;
    }
    // A box or rule across a page break (a table's side) is split at it.
    for (let index = first; index <= last; index += 1) {
      const from = index === first ? top : starts[index];
      const to = index === last ? bottom : starts[index + 1];
      if (to <= from) continue;
      const part = item.type === 'rect' ? { ...item, y: from, height: to - from } : { ...item, y1: from, y2: to };
      pages[index].push(moveItem(part, shift(index)));
    }
  });
  const fromBottom = pageHeight - sheetHeight;
  const gutterScale = contentHeight / Math.max(1, sheetHeight - marginTop - marginBottom);
  items.filter((item) => item.region).forEach((item) => {
    if (item.region === 'notes') {
      pages[count - 1].push(moveItem(item, fromBottom));
      return;
    }
    for (let index = 0; index < count; index += 1) {
      const number = firstPage ? firstPage + index : null;
      if (item.region === 'header') pages[index].push(renumber(moveItem(item, 0), number));
      else if (item.region === 'footer') pages[index].push(renumber(moveItem(item, fromBottom), number));
      else if (item.region === 'gutter') {
        // The numbered lines span one page's text area, not the sheet's.
        if (item.type === 'rect') pages[index].push({ ...item, y: marginTop + (item.y - marginTop) * gutterScale, height: item.height * gutterScale });
        else {
          const [top, bottom] = itemExtent(item);
          const middle = (top + bottom) / 2;
          pages[index].push(moveItem(item, marginTop + (middle - marginTop) * gutterScale - middle));
        }
      }
    }
  });
  return pages;
}

/* Capture ------------------------------------------------------------------- */

async function waitForImages(root) {
  await Promise.all(Array.from(root.querySelectorAll('img')).map((image) => {
    if (image.complete && image.naturalWidth) return null;
    return (image.decode ? image.decode() : new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; })).catch(() => null);
  }));
}

/**
 * Captures each sheet under `root` as PDF pages.
 * @returns {Promise<{ pages: object[], problems: { substitutedFonts: string[], images: number, overflow: number[], unsupported: string[] } }>}
 */
export async function capturePages(root, { size = 'letter', orientation = 'portrait', imageDpi = 300 } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  await waitForImages(root);
  materializeGeneratedContent(root);
  await doc.fonts?.ready;

  const [widthIn, heightIn] = pageSizeInches(size, orientation);
  const pageWidth = widthIn * PX_PER_IN;
  const pageHeight = heightIn * PX_PER_IN;
  const parseColor = colorParser(doc);
  const styles = new Map();
  const computed = (element) => {
    if (!styles.has(element)) styles.set(element, win.getComputedStyle(element));
    return styles.get(element);
  };
  const measure = doc.createElement('canvas').getContext('2d');
  const metricsCache = new Map();
  const ascentRatio = (style) => {
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (!metricsCache.has(font)) {
      let ratio = 0.8;
      try {
        measure.font = font;
        const metrics = measure.measureText('Hg');
        const ascent = metrics.fontBoundingBoxAscent;
        const descent = metrics.fontBoundingBoxDescent;
        if (ascent > 0 && descent >= 0) ratio = ascent / (ascent + descent);
      } catch {
        // The default ratio fits Times New Roman closely.
      }
      metricsCache.set(font, ratio);
    }
    return metricsCache.get(font);
  };
  const fontAscent = (style) => {
    try {
      measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const ascent = measure.measureText('Hg').fontBoundingBoxAscent;
      if (ascent > 0) return ascent;
    } catch {
      // Estimated below.
    }
    return (parseFloat(style.fontSize) || 16) * 0.891;
  };
  const problems = { substitutedFonts: new Set(), images: 0, overflow: [], unsupported: new Set() };
  const range = doc.createRange();
  const imageCache = new Map();

  const decorationCache = new Map();
  // Underlines and strike-throughs reach text from the elements around it,
  // up to an inline-block, float or positioned box.
  const decorationsFor = (element, stop) => {
    if (decorationCache.has(element)) return decorationCache.get(element);
    const lines = [];
    for (let node = element; node; node = node.parentElement) {
      const style = computed(node);
      const line = style.textDecorationLine || '';
      if (line && line !== 'none') {
        const color = parseColor(style.textDecorationColor) || parseColor(style.color);
        ['underline', 'line-through', 'overline'].forEach((kind) => {
          if (line.includes(kind) && color && color.a > 0) lines.push({ kind, color: onWhite(color), style: style.textDecorationStyle });
        });
      }
      if (node === stop) break;
      if (node !== element && (/^inline-/.test(style.display) || style.float !== 'none' || style.position === 'absolute' || style.position === 'fixed')) break;
      if (node === element && (/^inline-/.test(style.display) && style.display !== 'inline')) break;
    }
    decorationCache.set(element, lines);
    return lines;
  };

  const rasterize = async (image, rect) => {
    const key = `${image.currentSrc || image.src}|${Math.round(rect.width)}x${Math.round(rect.height)}`;
    if (imageCache.has(key)) return imageCache.get(key);
    const promise = (async () => {
      const width = Math.max(1, Math.round(Math.min(image.naturalWidth, (rect.width * imageDpi) / PX_PER_IN)));
      const height = Math.max(1, Math.round(Math.min(image.naturalHeight, (rect.height * imageDpi) / PX_PER_IN)));
      const canvas = doc.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob) throw new Error('The picture could not be encoded.');
      return { data: new Uint8Array(await blob.arrayBuffer()), key };
    })();
    imageCache.set(key, promise);
    return promise;
  };

  async function captureSheet(sheet, { flow = false } = {}) {
    const origin = sheet.getBoundingClientRect();
    const items = [];
    // Which part of the sheet an item is in: its running header or footer,
    // the numbered-line gutter, or its footnotes (null for the body).
    let region = null;
    const add = (item) => items.push(region ? { ...item, region } : item);
    const local = (rect) => ({ left: rect.left - origin.left, top: rect.top - origin.top, right: rect.right - origin.left, bottom: rect.bottom - origin.top, width: rect.width, height: rect.height });

    const paintBox = (element, style, opacity) => {
      const inline = style.display === 'inline';
      const background = parseColor(style.backgroundColor);
      if (background && background.a > 0) {
        const color = onWhite(background, opacity);
        if (!(element === sheet && isWhite(color))) {
          const rects = inline ? Array.from(element.getClientRects()) : [element.getBoundingClientRect()];
          rects.filter((rect) => rect.width > 0 && rect.height > 0).forEach((rect) => {
            const box = local(rect);
            add({ type: 'rect', x: box.left, y: box.top, width: box.width, height: box.height, color });
          });
        }
      }
      if (inline) return;
      const box = local(element.getBoundingClientRect());
      if (!(box.width > 0 || box.height > 0)) return;
      const side = (name) => {
        const width = parseFloat(style[`border${name}Width`]) || 0;
        const kind = style[`border${name}Style`];
        const color = parseColor(style[`border${name}Color`]);
        return width > 0 && kind !== 'none' && kind !== 'hidden' && color && color.a > 0 ? { width, kind, color: onWhite(color, opacity) } : null;
      };
      const edges = {
        Top: [box.left, box.top, box.width, 'h'],
        Bottom: [box.left, box.bottom, box.width, 'h'],
        Left: [box.left, box.top, box.height, 'v'],
        Right: [box.right, box.top, box.height, 'v'],
      };
      Object.entries(edges).forEach(([name, [x, y, length, axis]]) => {
        const border = side(name);
        if (!border) return;
        const inset = name === 'Bottom' || name === 'Right' ? -border.width : 0;
        if (border.kind === 'dashed' || border.kind === 'dotted') {
          const center = (name === 'Bottom' || name === 'Right' ? -border.width / 2 : border.width / 2);
          const dash = border.kind === 'dotted' ? [border.width, border.width] : [border.width * 3, border.width * 3];
          if (axis === 'h') add({ type: 'line', x1: x, y1: y + center, x2: x + length, y2: y + center, width: border.width, color: border.color, dash });
          else add({ type: 'line', x1: x + center, y1: y, x2: x + center, y2: y + length, width: border.width, color: border.color, dash });
        } else if (border.kind === 'double' && border.width >= 3) {
          const third = border.width / 3;
          [0, 2 * third].forEach((offset) => {
            if (axis === 'h') add({ type: 'rect', x, y: y + inset + offset, width: length, height: third, color: border.color });
            else add({ type: 'rect', x: x + inset + offset, y, width: third, height: length, color: border.color });
          });
        } else if (axis === 'h') add({ type: 'rect', x, y: y + inset, width: length, height: border.width, color: border.color });
        else add({ type: 'rect', x: x + inset, y, width: border.width, height: length, color: border.color });
      });
    };

    const textItem = (style, words, color, font, sizePx) => {
      const first = words[0];
      const baseline = first.rect.top + first.rect.height * ascentRatio(style);
      add({
        type: 'text', y: baseline, top: first.rect.top, bottom: Math.max(...words.map((word) => word.rect.top + word.rect.height)), size: sizePx, font, color,
        letterSpacing: parseFloat(style.letterSpacing) || 0,
        segments: words.map((word) => ({ text: word.text, x: word.rect.left, width: word.rect.width })),
      });
    };

    const transformText = (text, transform) => {
      if (transform === 'uppercase') return text.toUpperCase();
      if (transform === 'lowercase') return text.toLowerCase();
      if (transform === 'capitalize') return text.replace(/(^|[\s\-–—"“(])(\p{L})/gu, (match, lead, letter) => lead + letter.toUpperCase());
      return text;
    };

    const captureText = (node, opacity) => {
      const parent = node.parentElement;
      const raw = node.nodeValue || '';
      if (!parent || !/\S/u.test(raw)) return;
      // Redacted text is never captured; its bar is the background.
      const redaction = parent.closest('[data-redaction]');
      if (redaction && !parent.closest('sup[data-legal-footnote]')) return;
      const style = computed(parent);
      if (style.visibility !== 'visible') return;
      const fill = parseColor(style.color);
      if (!fill || fill.a === 0) return;
      const color = onWhite(fill, opacity);
      const resolved = resolvePdfFont(style);
      if (resolved.substituted) problems.substitutedFonts.add(resolved.requested);
      const font = { key: resolved.key };
      const sizePx = parseFloat(style.fontSize) || 16;
      const words = [];
      const pattern = /\S+/gu;
      let match;
      while ((match = pattern.exec(raw))) {
        const start = match.index;
        const end = start + match[0].length;
        range.setStart(node, start);
        range.setEnd(node, end);
        const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
        if (!rects.length) continue;
        const spaced = end < raw.length;
        const text = transformText(match[0], style.textTransform);
        if (rects.length === 1) {
          words.push({ text: `${text}${spaced ? ' ' : ''}`, rect: local(rects[0]) });
          continue;
        }
        // A word broken over lines (a long address, a soft hyphen): one
        // piece per line, character by character.
        const pieces = [];
        let piece = null;
        let offset = start;
        Array.from(match[0]).forEach((char) => {
          range.setStart(node, offset);
          range.setEnd(node, offset + char.length);
          offset += char.length;
          const rect = Array.from(range.getClientRects()).find((entry) => entry.height > 0);
          if (!rect) {
            if (piece) piece.text += char;
            return;
          }
          const box = local(rect);
          if (piece && Math.abs(box.top - piece.rect.top) < box.height / 2) {
            piece.text += char;
            piece.rect.right = box.right;
            piece.rect.width = piece.rect.right - piece.rect.left;
          } else {
            piece = { text: char, rect: { ...box } };
            pieces.push(piece);
          }
        });
        pieces.forEach((entry, index) => {
          // A soft hyphen where the word broke shows as a hyphen.
          let value = transformText(entry.text, style.textTransform).replace(/\u00ad$/u, '-');
          if (index === pieces.length - 1 && spaced) value += ' ';
          words.push({ text: value, rect: entry.rect });
        });
      }
      if (!words.length) return;
      let line = [words[0]];
      for (let index = 1; index < words.length; index += 1) {
        const word = words[index];
        const previous = line[line.length - 1];
        if (Math.abs(word.rect.top - previous.rect.top) < Math.max(1, word.rect.height / 2) && word.rect.left >= previous.rect.left) line.push(word);
        else {
          textItem(style, line, color, font, sizePx);
          line = [word];
        }
      }
      textItem(style, line, color, font, sizePx);

      const decorations = decorationsFor(parent, sheet);
      if (decorations.length) {
        range.selectNodeContents(node);
        const ratio = ascentRatio(style);
        Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0).forEach((rect) => {
          const box = local(rect);
          const baseline = box.top + box.height * ratio;
          const thickness = Math.max(0.75, sizePx / 16);
          decorations.forEach((decoration) => {
            const y = decoration.kind === 'underline' ? baseline + sizePx * 0.09
              : decoration.kind === 'line-through' ? baseline - sizePx * 0.27
                : box.top;
            const dash = decoration.style === 'dashed' ? [thickness * 3, thickness * 2] : decoration.style === 'dotted' ? [thickness, thickness] : null;
            if (dash) add({ type: 'line', x1: box.left, y1: y + thickness / 2, x2: box.right, y2: y + thickness / 2, width: thickness, color: decoration.color, dash });
            else add({ type: 'rect', x: box.left, y, width: box.width, height: thickness, color: decoration.color });
          });
        });
      }
    };

    const captureMarker = (element, style, opacity) => {
      if (style.listStyleType === 'none' || (style.listStyleImage && style.listStyleImage !== 'none')) return;
      const text = listMarkerText(element, style.listStyleType).replace(/\s+$/u, '');
      if (!text) return;
      // The marker sits on the item's first line.
      const walker = doc.createTreeWalker(element, 4);
      let first = null;
      while (walker.nextNode()) {
        if (/\S/u.test(walker.currentNode.nodeValue) && !walker.currentNode.parentElement?.closest('[data-pdf-generated]')) {
          first = walker.currentNode;
          break;
        }
      }
      const itemBox = local(element.getBoundingClientRect());
      let baseline = null;
      if (first) {
        const at = first.nodeValue.search(/\S/u);
        range.setStart(first, at);
        range.setEnd(first, at + 1);
        const rect = range.getClientRects()[0];
        if (rect) baseline = local(rect).top + rect.height * ascentRatio(computed(first.parentElement));
      }
      const sizePx = parseFloat(style.fontSize) || 16;
      if (baseline === null) baseline = itemBox.top + sizePx;
      const fill = parseColor(style.color);
      if (!fill || fill.a === 0) return;
      const color = onWhite(fill, opacity);
      const inside = style.listStylePosition === 'inside';
      const contentLeft = itemBox.left + (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0);
      const type = String(style.listStyleType).trim();
      if (['disc', 'circle', 'square'].includes(type) && !inside) {
        // Drawn as a shape, where Chrome draws it: a third of the font's
        // ascent across, starting two thirds of the ascent plus 8px before
        // the text, centred a third of the ascent above the baseline.
        const ascent = Math.round(fontAscent(style));
        const diameter = ascent / 3;
        const left = contentLeft - Math.floor((ascent * 2) / 3) - 8 + 1;
        const top = baseline - ascent / 2;
        if (type === 'square') add({ type: 'rect', x: left, y: top, width: diameter, height: diameter, color });
        else add({ type: 'ellipse', cx: left + diameter / 2, cy: top + diameter / 2, r: diameter / 2, color, stroke: type === 'circle' ? 1 : 0 });
        return;
      }
      let width = text.length * sizePx * 0.5;
      let space = sizePx * 0.25;
      try {
        measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        width = measure.measureText(text).width;
        space = measure.measureText(' ').width;
      } catch {
        // Estimates above.
      }
      // A number ("1. ") ends where the item's text starts.
      const x = inside ? contentLeft : contentLeft - space - width;
      const resolved = resolvePdfFont(style);
      add({ type: 'text', y: baseline, top: baseline - sizePx, bottom: baseline + sizePx * 0.25, size: sizePx, font: { key: resolved.key }, color, letterSpacing: 0, segments: [{ text, x, width }] });
    };

    const pending = [];
    const walkElement = (element, opacity) => {
      const tag = element.localName;
      if (SKIPPED_TAGS.has(tag)) return;
      const style = computed(element);
      if (style.display === 'none') return;
      const ownOpacity = parseFloat(style.opacity);
      if (ownOpacity === 0) return;
      const nextOpacity = opacity * (Number.isFinite(ownOpacity) ? ownOpacity : 1);
      const visible = style.visibility === 'visible';
      if (visible) paintBox(element, style, nextOpacity);
      if (visible && style.display === 'list-item') captureMarker(element, style, nextOpacity);
      if (tag === 'img') {
        if (!visible) return;
        const rect = element.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        if (!element.naturalWidth) {
          problems.images += 1;
          return;
        }
        const box = local(rect);
        const index = items.length;
        const imageRegion = region;
        items.push(null); // keeps the picture's place in the painting order
        pending.push(rasterize(element, rect).then(
          (image) => { items[index] = { type: 'image', x: box.left, y: box.top, width: box.width, height: box.height, ...image, ...(imageRegion ? { region: imageRegion } : {}) }; },
          () => { problems.images += 1; },
        ));
        return;
      }
      if (UNSUPPORTED_TAGS.has(tag)) {
        if (visible) problems.unsupported.add(tag);
        return;
      }
      element.childNodes.forEach((child) => walk(child, nextOpacity));
    };
    const walk = (node, opacity) => {
      if (node.nodeType === 3) {
        captureText(node, opacity);
        return;
      }
      if (node.nodeType !== 1) return;
      const previous = region;
      if (!region && node !== sheet) region = SHEET_REGIONS.find(([name]) => node.classList?.contains(name))?.[1] || null;
      try {
        walkElement(node, opacity);
      } finally {
        region = previous;
      }
    };
    walk(sheet, 1);
    await Promise.all(pending);
    const captured = items.filter(Boolean);

    // One sheet is one page, unless it holds a block longer than a page
    // (Review gives it a taller min-height) or its content ran over.
    const height = origin.height;
    const style = computed(sheet);
    let pages;
    if (!flow && height <= pageHeight + 1) pages = [captured];
    else {
      const covers = Number(/\*\s*(\d+)/.exec(sheet.getAttribute('style') || '')?.[1]) || 1;
      pages = paginateSheet(captured, {
        sheetHeight: height,
        pageHeight,
        marginTop: flow ? PX_PER_IN : parseFloat(style.paddingTop) || PX_PER_IN,
        marginBottom: flow ? PX_PER_IN : parseFloat(style.paddingBottom) || PX_PER_IN,
        firstPage: flow ? null : Number(sheet.dataset.page) || null,
      });
      if (!flow && pages.length !== covers) problems.overflow.push(Number(sheet.dataset.page) || 1);
    }
    return pages.map((list) => ({
      width: pageWidth * PT_PER_PX,
      height: pageHeight * PT_PER_PX,
      items: list.filter((item) => {
        const [top] = itemExtent(item);
        return top < pageHeight + 1 && (item.type === 'text' ? item.y > 0 : true);
      }).map(toPoints),
    }));
  }

  const sheets = Array.from(root.querySelectorAll('.review-document__page'));
  const pages = [];
  if (sheets.length) {
    for (const sheet of sheets) {
      // eslint-disable-next-line no-await-in-loop
      pages.push(...await captureSheet(sheet));
    }
  } else {
    // A render without sheets (made before Review paginated with the
    // editor) flows onto pages with one-inch margins.
    const sheet = doc.createElement('div');
    sheet.style.cssText = `box-sizing:border-box;width:${pageWidth}px;padding:${PX_PER_IN}px;background:#fff;color:#000;`;
    while (root.firstChild) sheet.appendChild(root.firstChild);
    root.appendChild(sheet);
    pages.push(...await captureSheet(sheet, { flow: true }));
  }
  return {
    pages,
    problems: {
      substitutedFonts: [...problems.substitutedFonts],
      images: problems.images,
      overflow: problems.overflow,
      unsupported: [...problems.unsupported],
    },
  };
}

function toPoints(item) {
  const scale = (value) => Math.round(value * PT_PER_PX * 1000) / 1000;
  if (item.type === 'text') {
    return {
      type: 'text', y: scale(item.y), size: scale(item.size), font: item.font, color: item.color,
      letterSpacing: scale(item.letterSpacing || 0),
      segments: item.segments.map((segment) => ({ text: segment.text, x: scale(segment.x), width: scale(segment.width) })),
    };
  }
  if (item.type === 'ellipse') return { ...item, cx: scale(item.cx), cy: scale(item.cy), r: scale(item.r), stroke: scale(item.stroke || 0) };
  if (item.type === 'line') return { ...item, x1: scale(item.x1), y1: scale(item.y1), x2: scale(item.x2), y2: scale(item.y2), width: scale(item.width), dash: item.dash ? item.dash.map(scale) : null };
  return { ...item, x: scale(item.x), y: scale(item.y), width: scale(item.width), height: scale(item.height) };
}
