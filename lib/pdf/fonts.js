/**
 * The fonts ClassAct embeds in the PDFs it writes, and how a CSS font is
 * matched to one of them.
 *
 * Three families are bundled (lib/pdf/fonts, SIL Open Font License; see
 * OFL.txt): ClassAct Print Serif, Sans and Mono, renamed subsets of the
 * Liberation fonts. They are metric-compatible with Times New Roman, Arial
 * and Courier New, the typefaces courts name most often, so a document set
 * in one of those prints in the PDF with the same letter widths it was laid
 * out with. Any other typeface is set in the closest bundled family and
 * reported, because the PDF then looks different from the page in Review.
 *
 * Pure: no DOM, no font bytes.
 */

export const PDF_FONT_FAMILIES = Object.freeze(['serif', 'sans', 'mono']);

const FAMILY_LABELS = Object.freeze({ serif: 'a Times New Roman–compatible serif', sans: 'an Arial-compatible sans serif', mono: 'a Courier New–compatible monospace' });
export const pdfFamilyLabel = (family) => FAMILY_LABELS[family] || FAMILY_LABELS.serif;

// Typefaces whose letter widths the bundled fonts match exactly.
const METRIC_MATCHES = new Map([
  ['times new roman', 'serif'], ['times', 'serif'], ['liberation serif', 'serif'], ['tinos', 'serif'], ['classact print serif', 'serif'],
  ['arial', 'sans'], ['helvetica', 'sans'], ['liberation sans', 'sans'], ['arimo', 'sans'], ['classact print sans', 'sans'],
  ['courier new', 'mono'], ['courier', 'mono'], ['liberation mono', 'mono'], ['cousine', 'mono'], ['classact print mono', 'mono'],
]);

// Other typefaces, and the family they are closest to.
const KNOWN_FAMILIES = new Map([
  ['georgia', 'serif'], ['century schoolbook', 'serif'], ['new century schoolbook', 'serif'], ['century', 'serif'],
  ['garamond', 'serif'], ['eb garamond', 'serif'], ['book antiqua', 'serif'], ['palatino', 'serif'], ['palatino linotype', 'serif'],
  ['cambria', 'serif'], ['baskerville', 'serif'], ['constantia', 'serif'], ['bookman old style', 'serif'], ['equity', 'serif'],
  ['inter', 'sans'], ['inter variable', 'sans'], ['calibri', 'sans'], ['verdana', 'sans'], ['tahoma', 'sans'], ['segoe ui', 'sans'],
  ['ibm plex sans', 'sans'], ['geist', 'sans'], ['geist variable', 'sans'], ['roboto', 'sans'], ['open sans', 'sans'], ['aptos', 'sans'],
  ['system-ui', 'sans'], ['-apple-system', 'sans'], ['blinkmacsystemfont', 'sans'], ['ui-sans-serif', 'sans'],
  ['consolas', 'mono'], ['menlo', 'mono'], ['monaco', 'mono'], ['sfmono-regular', 'mono'], ['ui-monospace', 'mono'],
  ['ibm plex mono', 'mono'], ['geist mono', 'mono'], ['geist mono variable', 'mono'], ['lucida console', 'mono'],
]);

const GENERIC_FAMILIES = new Map([
  ['serif', 'serif'], ['ui-serif', 'serif'], ['sans-serif', 'sans'], ['monospace', 'mono'], ['cursive', 'serif'], ['fantasy', 'serif'],
]);

/** The families in a CSS font-family list, unquoted and lower-cased. */
export function fontFamilyList(value) {
  const out = [];
  const pattern = /\s*(?:"([^"]*)"|'([^']*)'|([^,]+))\s*(?:,|$)/gy;
  const source = String(value || '');
  let match;
  while (pattern.lastIndex < source.length && (match = pattern.exec(source))) {
    const name = (match[1] ?? match[2] ?? match[3] ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (name) out.push(name);
    if (!match[0]) break;
  }
  return out;
}

// Export HTML only carries the names of supported fonts.
export function exportFontFamily(value) {
  return fontFamilyList(value)
    .filter((name) => METRIC_MATCHES.has(name) || KNOWN_FAMILIES.has(name) || GENERIC_FAMILIES.has(name))
    .map((name) => name.includes(' ') ? `"${name}"` : name).join(', ');
}

/**
 * The bundled font for a computed CSS font: `{ family, bold, italic, key,
 * requested, substituted }`. `requested` is the first family the CSS
 * named; `substituted` says the PDF shows a different design.
 */
export function resolvePdfFont({ fontFamily = '', fontWeight = '400', fontStyle = 'normal' } = {}) {
  const families = fontFamilyList(fontFamily);
  const requested = families[0] || 'serif';
  let family = null;
  let substituted = true;
  for (const name of families) {
    if (METRIC_MATCHES.has(name)) {
      family = METRIC_MATCHES.get(name);
      // Only the first choice decides whether the design changed: a list
      // that falls back to Times after Georgia was shown in Georgia.
      substituted = name !== requested;
      break;
    }
    if (KNOWN_FAMILIES.has(name)) {
      family = KNOWN_FAMILIES.get(name);
      break;
    }
    if (GENERIC_FAMILIES.has(name)) {
      family = GENERIC_FAMILIES.get(name);
      break;
    }
  }
  family ||= families.map((name) => GENERIC_FAMILIES.get(name)).find(Boolean) || 'serif';
  if (GENERIC_FAMILIES.has(requested)) substituted = false;
  const weight = String(fontWeight).trim().toLowerCase();
  const bold = weight === 'bold' || weight === 'bolder' || (Number.parseInt(weight, 10) || 400) >= 600;
  const italic = /^(italic|oblique)/i.test(String(fontStyle).trim());
  return { family, bold, italic, key: pdfFontKey(family, bold, italic), requested, substituted };
}

export function pdfFontKey(family, bold, italic) {
  return `${PDF_FONT_FAMILIES.includes(family) ? family : 'serif'}-${bold ? (italic ? 'bolditalic' : 'bold') : (italic ? 'italic' : 'regular')}`;
}

const STYLE_FILE = { regular: 'Regular', bold: 'Bold', italic: 'Italic', bolditalic: 'BoldItalic' };
const FAMILY_FILE = { serif: 'Serif', sans: 'Sans', mono: 'Mono' };

/** The bundled file for a font key, e.g. `serif-bold` → `ClassActPrintSerif-Bold.ttf`. */
export function pdfFontFile(key) {
  const [family, style] = String(key).split('-');
  return `ClassActPrint${FAMILY_FILE[family] || 'Serif'}-${STYLE_FILE[style] || 'Regular'}.ttf`;
}

/** Every bundled font key. */
export const PDF_FONT_KEYS = Object.freeze(PDF_FONT_FAMILIES.flatMap((family) => ['regular', 'bold', 'italic', 'bolditalic'].map((style) => `${family}-${style}`)));

/** Other bundled fonts to try, in order, for a character the first lacks. */
export function fallbackFontKeys(key) {
  const [family, style] = String(key).split('-');
  return PDF_FONT_FAMILIES.filter((other) => other !== family).map((other) => `${other}-${style}`)
    .concat(style === 'regular' ? [] : PDF_FONT_FAMILIES.map((other) => `${other}-regular`));
}
