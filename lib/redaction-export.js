import { ENHANCED_REDACTION_WIDTH } from './editor-redaction.js';
import { exportLegalDocMlXml } from './legal-docml.js';
import { exportFontFamily } from './pdf/fonts.js';

const REMOVED_CONTENT = 'script, style, template, noscript, iframe, object, embed, [hidden], .hidden, ins.track-change, .document-image__controls, .document-image__missing';
const UNWRAPPED_CONTENT = 'del.track-change, mark.review-highlight';
const FAILURE = 'The redacted export failed validation. Review the redactions and try again.';

function removeComments(root) {
  const walker = root.ownerDocument.createTreeWalker(root, 128 /* SHOW_COMMENT */);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((comment) => comment.remove());
}

export function removeReviewArtifacts(root) {
  root.querySelectorAll(REMOVED_CONTENT).forEach((element) => element.remove());
  root.querySelectorAll('[style]').forEach((element) => {
    const { display, visibility, opacity, contentVisibility } = element.style;
    if (display === 'none' || visibility === 'hidden' || visibility === 'collapse' || opacity === '0' || contentVisibility === 'hidden') element.remove();
  });
  root.querySelectorAll(UNWRAPPED_CONTENT).forEach((element) => element.replaceWith(...element.childNodes));
  removeComments(root);
}

const PRESENCE_FLAGS = new Set([
  'data-approval-block', 'data-attorney-block', 'data-caption-block', 'data-certificate-block',
  'data-classact-block', 'data-classact-data', 'data-classact-section', 'data-closing-block',
  'data-court-heading', 'data-document-image', 'data-legal-citation', 'data-legal-footnote',
  'data-order-block', 'data-representation-line', 'data-signature-block', 'data-split-line',
  'data-split-line-segment', 'data-title-block',
]);
const FLAG_VALUES = {
  'data-align': ['left', 'center', 'right'],
  'data-classact-type': ['page-break'],
  'data-format-mode': ['auto', 'manual'],
  'data-legal-structure': ['motion', 'case-caption', 'motion-title', 'signature-block', 'pleading-body', 'letterhead'],
  'data-page-orientation': ['portrait', 'landscape'],
  'data-page-size': ['letter', 'legal', 'a4'],
  'data-redaction': ['applied'],
  'data-redaction-box': ['layout', 'enhanced'],
  'data-structural-element': ['caption-rule', 'caption-brace', 'signature-rule'],
  'data-text-align': ['left', 'center', 'right', 'justify'],
  'data-title-source': ['heading'],
  role: ['img'],
  'aria-label': ['Redacted'],
};
const NUMERIC_ATTRIBUTES = new Set(['colspan', 'rowspan', 'start', 'data-page', 'data-page-count', 'data-line-spacing', 'data-section-depth']);
const PRESENTATION_STYLE = /^(?:--page-(?:width|height|margin)|width|min-width|max-width|height|min-height|max-height|margin(?:-(?:top|right|bottom|left))?|padding(?:-(?:top|right|bottom|left))?|top|flex(?:-basis|-grow|-shrink)?|font(?:-family|-size|-weight|-style)|letter-spacing|line-height|color|background-color|text-align|text-indent|text-decoration(?:-line)?|vertical-align|white-space|border(?:-(?:top|right|bottom|left))?(?:-width|-style|-color)?)$/;
const SAFE_IMAGE = /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i;
const classesIn = (css) => new Set(Array.from(css.matchAll(/\.([a-z_][\w-]*)/gi), (match) => match[1]));

function exportAttribute(element, name, value, classes) {
  if (name === 'class') return value.split(/\s+/).filter((part) => classes.has(part)).join(' ') || null;
  if (name === 'style') {
    return Array.from(element.style).filter((property) => PRESENTATION_STYLE.test(property))
      .flatMap((property) => {
        let style = element.style.getPropertyValue(property).trim();
        if (property === 'font-family') style = exportFontFamily(style);
        if (!style || /(?:attr|var|url)\s*\(/i.test(style)
          && !(property === 'min-height' && /^calc\(var\(--page-height\) \* \d+\)$/.test(style))) return [];
        return [`${property}: ${style};`];
      }).join(' ') || null;
  }
  if (PRESENCE_FLAGS.has(name)) return '';
  if ((Object.hasOwn(FLAG_VALUES, name) && FLAG_VALUES[name].includes(value)) || (NUMERIC_ATTRIBUTES.has(name) && /^\d+(?:\.\d+)?$/.test(value))) return value;
  if (name === 'src' && element.tagName === 'IMG' && SAFE_IMAGE.test(value)) return value;
  return null;
}

// Re-encode photos so the standalone HTML, including the filed-copy
// fallback, carries pixels without image metadata or original asset URLs.
export async function sanitizeRedactedPages(root, css) {
  removeReviewArtifacts(root);
  await Promise.all([...root.querySelectorAll('img')].map(async (image) => {
    try {
      if (!/^(?:blob:|data:image\/)/i.test(image.src)) throw new Error();
      await image.decode();
      const canvas = root.ownerDocument.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0);
      image.src = canvas.toDataURL('image/jpeg', 0.92);
    } catch {
      image.removeAttribute('src');
    }
  }));
  const classes = classesIn(css);
  root.querySelectorAll('*').forEach((element) => {
    [...element.attributes].forEach(({ name, value }) => {
      const clean = exportAttribute(element, name, value, classes);
      if (clean === null) element.removeAttribute(name);
      else if (clean !== value) element.setAttribute(name, clean);
    });
  });
}

const normalizedText = (text) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();

export function verifyRedactedHtml(html, css, phrases) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const { body } = parsed;
  const classes = classesIn(css);
  const boxes = [...body.querySelectorAll('[data-redaction]')];
  if (!boxes.length || body.querySelector(`${REMOVED_CONTENT}, ${UNWRAPPED_CONTENT}`) || parsed.createTreeWalker(body, 128).nextNode()) throw new Error(FAILURE);
  for (const element of body.querySelectorAll('*')) {
    if ([...element.attributes].some(({ name, value }) => exportAttribute(element, name, value, classes) !== value)) throw new Error(FAILURE);
  }
  for (const box of boxes) {
    const contents = [...box.children];
    const enhanced = box.dataset.redactionBox === 'enhanced';
    if (!box.matches('[data-redaction="applied"][data-redaction-box]') || box.textContent || !contents.length
      || (enhanced && contents.length !== 1)
      || contents.some((child, index) => index % 2 ? child.tagName !== 'BR'
        : !child.matches('span.redaction__rectangle:empty') || child.style.length !== 1 || !/^\d+(?:\.\d+)?px$/.test(child.style.width)
          || (enhanced && child.style.width !== `${ENHANCED_REDACTION_WIDTH}px`))) throw new Error(FAILURE);
  }
  // Another visible occurrence of the same phrase may be intentional.
  // Check for these phrases in the PDF only when absent from the visible
  // export. The copy of the source phrases is transient.
  // PDF text extraction uses whitespace at a hard line break, while
  // textContent omits the break entirely. Exclude breaks within redaction boxes.
  for (const br of body.querySelectorAll('br')) {
    if (!br.closest('[data-redaction]')) br.replaceWith('\n');
  }
  const visible = normalizedText(body.textContent);
  return phrases.map(normalizedText).filter((phrase) => phrase.length >= 3 && !visible.includes(phrase));
}

const XML_ROLES = new Set(['document', 'section', 'heading', 'paragraph', 'content', 'list', 'item', 'data-container', 'data-item', 'party-list']);
const XML_TYPES = new Set(['root', 'section', 'heading', 'text', 'list', 'item', 'data', 'table', 'table-row', 'table-cell', 'table-header', 'image', 'container']);
export function exportRedactedXml(ast) {
  let index = 0;
  const clean = (node) => ({
    id: index++ === 0 ? 'draft-root' : `node-${index - 1}`,
    type: XML_TYPES.has(node.type) ? node.type : 'container',
    role: XML_ROLES.has(node.role) ? node.role : 'content',
    text: node.type === 'text' ? node.text : '',
    children: (node.children || []).map(clean),
  });
  const xml = exportLegalDocMlXml({ root: clean(ast.root) });
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.documentElement.tagName !== 'document' || parsed.querySelector('parsererror')
    || parsed.createTreeWalker(parsed, 128).nextNode()
    || [...parsed.querySelectorAll('*')].some((node) => node.attributes.length !== 3
      || !/^(?:draft-root|node-\d+)$/.test(node.getAttribute('id'))
      || !XML_TYPES.has(node.getAttribute('type')) || !XML_ROLES.has(node.getAttribute('role')))) throw new Error(FAILURE);
  const expected = [];
  const visit = (node) => {
    if (node.type === 'text') expected.push(node.text || '');
    else (node.children || []).forEach(visit);
  };
  visit(ast.root);
  const actual = [...parsed.querySelectorAll('p')].map((node) => node.textContent);
  if (expected.length !== actual.length || expected.some((text, at) => text.replace(/\r\n?/g, '\n') !== actual[at])) throw new Error(FAILURE);
  return xml;
}

export async function verifyRedactedPdf(pdf, pageCount, removedPhrases) {
  if (pdf.numPages !== pageCount) throw new Error(FAILURE);
  const [{ info, metadata }, attachments, actions] = await Promise.all([pdf.getMetadata(), pdf.getAttachments(), pdf.getJSActions()]);
  if (attachments || actions || info.Title !== 'Redacted document' || info.Author || info.Subject || info.Keywords
    || info.IsAcroFormPresent || info.IsXFAPresent || info.IsCollectionPresent
    || metadata?.get('dc:creator') || metadata?.get('dc:description') || metadata?.get('pdf:keywords')) throw new Error(FAILURE);
  const text = [];
  for (let index = 1; index <= pageCount; index += 1) {
    const page = await pdf.getPage(index);
    const [content, annotations] = await Promise.all([page.getTextContent(), page.getAnnotations()]);
    if (annotations.length) throw new Error(FAILURE);
    text.push(content.items.map((item) => (item.str || '') + (item.hasEOL ? '\n' : '')).join(''));
  }
  const extracted = normalizedText(text.join(' '));
  if (removedPhrases.some((phrase) => extracted.includes(phrase))) throw new Error(FAILURE);
}
