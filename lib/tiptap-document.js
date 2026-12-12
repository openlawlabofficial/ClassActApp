import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { REDACTION_CHARACTER, readRedactionBox, redactionBoxHtml } from './editor-redaction.js';

export const CLASSACT_DOCUMENT_VERSION = 2;

export const LEGAL_STRUCTURE_TYPES = Object.freeze({
  motion: { label: 'Motion', required: ['case-caption', 'motion-title', 'argument', 'prayer-for-relief', 'signature-block'] },
  'case-caption': { label: 'Case caption' },
  'motion-title': { label: 'Motion title' },
  'preliminary-statement': { label: 'Preliminary statement' },
  'statement-of-facts': { label: 'Statement of facts' },
  argument: { label: 'Argument' },
  'prayer-for-relief': { label: 'Prayer for relief' },
  'signature-block': { label: 'Signature block' },
  'certificate-of-service': { label: 'Certificate of service' },
  // Not part of the required `motion` structure -- purely a styling wrapper
  // around a RECAP import's body paragraphs so they get the numbered-margin
  // pleading-paper look (see styles.css and lib/pleading-structure.js), not
  // a semantic legal section like the kinds above.
  'pleading-body': { label: 'Body' },
  // The attorney/firm name, title, address and phone/fax stack heading a
  // Superseded by the real attorneyBlock node type below for anything
  // converted going forward -- kept only so a document already saved with
  // this kind still round-trips and renders correctly.
  letterhead: { label: 'Letterhead' },
});

// The RECAP structural nodes (below, and their Node.create() definitions
// further down this file) -- each its own real node type, not a `kind` of
// legalStructure, per this feature's design discussion: a filing's actual
// wording varies too much line to line to force into a fixed set of named
// sub-fields, so each node holds ordinary editable children and adds only
// the handful of scalar fields a single line can be read reliably (a
// caption's case number, an attorney's own name, a signer's name and
// title). LEGACY_STRUCTURED_SECTION_TYPES maps the legacy AST's own type
// string (used by astNodeToTiptap/tiptapNodeToAst below) to the tiptap
// node name; STRUCTURED_SECTION_EXTRA_FIELDS lists each node's own extra
// scalar attributes, read/written the same way splitLineSegment's `gap`
// already is; STRUCTURED_SECTION_LABELS is each node's default title.
export const LEGACY_STRUCTURED_SECTION_TYPES = Object.freeze({
  'court-heading': 'courtHeading',
  'caption-block': 'captionBlock',
  'attorney-block': 'attorneyBlock',
  'representation-line': 'representationLine',
  'closing-block': 'closingBlock',
  // Deliberately not 'signature-block' -- that legacy type string is
  // already claimed by the older legalStructure kind of the same name
  // (LEGAL_STRUCTURE_TYPES above), still round-tripped for documents
  // saved before this node type existed.
  'signature-block-section': 'signatureBlock',
  'approval-block': 'approvalBlock',
  'title-block': 'titleBlock',
  'certificate-block': 'certificateBlock',
  'order-block': 'orderBlock',
});

const STRUCTURED_SECTION_EXTRA_FIELDS = Object.freeze({
  captionBlock: ['caseNumber', 'documentTitle'],
  attorneyBlock: ['attorneyName'],
  representationLine: ['party'],
  signatureBlock: ['signerName', 'signerTitle'],
  approvalBlock: ['signerName', 'signerTitle'],
});

const STRUCTURED_SECTION_LEGACY_TYPE_BY_NODE = Object.freeze(
  Object.fromEntries(Object.entries(LEGACY_STRUCTURED_SECTION_TYPES).map(([legacyType, nodeType]) => [nodeType, legacyType])),
);

const STRUCTURED_SECTION_LABELS = Object.freeze({
  courtHeading: 'Court',
  captionBlock: 'Caption',
  attorneyBlock: 'Attorney',
  representationLine: 'Representation',
  closingBlock: 'Closing',
  signatureBlock: 'Signature',
  approvalBlock: 'Approval',
  titleBlock: 'Title',
  certificateBlock: 'Certificate',
  orderBlock: 'Order',
});

// Structured nodes that hold ordinary document content (a certificate's
// own body text and signature) rather than a handful of fields. The
// structure view shows their children as blocks instead of a field form.
export const STRUCTURED_CONTAINER_TYPES = Object.freeze(['certificateBlock', 'orderBlock']);

/** Pure document linter. ProseMirror positions are one-based and include each
 * node's opening token, so descendants are walked with nodeSize rather than
 * inferred from array indexes. */
export function lintLegalDocument(documentJson) {
  const issues = [];
  const walk = (node, position = 0) => {
    const legalKinds = new Set();
    if (node?.type === 'legalStructure') legalKinds.add(node.attrs?.kind);
    if (node?.type === 'legalCitation' && !node.attrs?.verified) {
      issues.push({ severity: 'warning', code: 'unverified-citation', position, message: `Verify citation: ${node.attrs?.text || 'untitled citation'}.` });
    }
    if (node?.type === 'classActBlock' && node.attrs?.classActType === 'placeholder') {
      issues.push({ severity: 'warning', code: 'placeholder', position, message: 'Resolve this placeholder before filing.' });
    }
    let offset = position + (node?.type === 'doc' ? 0 : 1);
    (node?.content || []).forEach((child) => {
      walk(child, offset).forEach((kind) => legalKinds.add(kind));
      offset += nodeJsonSize(child);
    });
    if (node?.type === 'legalStructure' && node.attrs?.kind === 'motion') {
      LEGAL_STRUCTURE_TYPES.motion.required.forEach((kind) => {
        if (!legalKinds.has(kind)) issues.push({ severity: 'error', code: 'missing-motion-section', position, message: `Motion is missing ${LEGAL_STRUCTURE_TYPES[kind].label}.` });
      });
    }
    return legalKinds;
  };
  walk(documentJson);
  return issues;
}

function nodeJsonSize(node) {
  if (node?.type === 'text') return (node.text || '').length;
  if (node?.type === 'doc') return (node.content || []).reduce((total, child) => total + nodeJsonSize(child), 0);
  if (['hardBreak', 'horizontalRule', 'classActBlock', 'legalCitation', 'legalFootnote', 'structuralElement'].includes(node?.type)) return 1;
  return 2 + (node?.content || []).reduce((total, child) => total + nodeJsonSize(child), 0);
}

/** Resolve the formatting inherited by every block node. Manual values become
 * the inheritance context for all descendants; auto nodes retain that context.
 * Inline marks remain separate and therefore override these block-level styles. */
export function collectInheritedNodeStyles(documentJson, defaults = {}) {
  const styles = [];
  const base = safeObject(defaults?.textStyle);
  if (typeof documentJson?.descendants === 'function') {
    const contexts = new Map([[documentJson, base]]);
    documentJson.descendants((node, position, parent) => {
      const inherited = contexts.get(parent) || base;
      const config = node.attrs.classActData?.config;
      const ownValues = config?.mode === 'manual' ? config.values?.textStyle : null;
      const effective = ownValues ? { ...inherited, ...ownValues } : inherited;
      contexts.set(node, effective);
      if (!node.isText && node.type.name !== 'hardBreak') {
        styles.push({ position, nodeSize: node.nodeSize, type: node.type.name,
          mode: ownValues ? 'manual' : 'auto', textStyle: { ...effective } });
      }
    });
    return styles;
  }
  const walk = (node, position, inherited) => {
    const config = safeObject(node?.attrs?.classActData)?.config;
    const ownValues = config?.mode === 'manual' ? safeObject(config.values)?.textStyle : null;
    const effective = ownValues ? { ...inherited, ...ownValues } : inherited;
    if (node?.type !== 'doc' && node?.type !== 'text' && node?.type !== 'hardBreak') {
      styles.push({ position, nodeSize: nodeJsonSize(node), type: node.type, mode: ownValues ? 'manual' : 'auto', textStyle: { ...effective } });
    }
    let offset = position + (node?.type === 'doc' ? 0 : 1);
    (node?.content || []).forEach((child) => {
      walk(child, offset, effective);
      offset += nodeJsonSize(child);
    });
  };
  walk(documentJson, 0, base);
  return styles;
}

export function shouldInvalidateTiptapDocument(updates) {
  return Object.hasOwn(updates, 'draftAst') && !Object.hasOwn(updates, 'document');
}

// Layout measured from a source PDF (lib/pdf-layout-structure.js), in PDF
// points, so an imported filing keeps the look of the original page: the
// signature column's indent, a paragraph's first-line indent, the extra
// space above a block and the filing's own line spacing. Points map 1:1 onto
// CSS pt on the 8.5in editor sheet. Values are validated so only finite
// numbers ever reach a style attribute.
export const SOURCE_LAYOUT_ATTRIBUTES = Object.freeze(['indent', 'firstLineIndent', 'spaceBefore', 'lineSpacing', 'sourcePage', 'lineRole']);
// Layout the block carries through the block (Structure view) projection:
// the source layout above, and blank lines typed above the block, which are
// kept as spacing rather than as empty paragraphs (lib/editor-blank-lines.js).
const BLOCK_LAYOUT_ATTRIBUTES = Object.freeze([...SOURCE_LAYOUT_ATTRIBUTES, 'blankLinesBefore']);

// A split-line segment's width, as a percentage of the line (see
// SplitLineSegment). Only finite values in range reach the style attribute.
function segmentStyle(gap, width) {
  const parts = [];
  if (gap === 'auto') parts.push('margin-left:auto');
  else if (Number(gap) > 0) parts.push(`margin-left:${Number(gap)}%`);
  const columnWidth = Number(width);
  if (Number.isFinite(columnWidth) && columnWidth > 0 && columnWidth <= 100) parts.push(`width:${columnWidth}%`);
  return parts.join(';');
}

function legacySegmentWidth(node) {
  const width = Number(node?.attrs?.width);
  return Number.isFinite(width) && width > 0 ? width : null;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function pointStyle(property, value, { allowNegative = false } = {}) {
  const number = finiteNumber(value);
  if (number === null || (!allowNegative && number < 0) || Math.abs(number) > 1000) return {};
  return { style: `${property}:${Math.round(number * 10) / 10}pt` };
}

const COMMON_ATTRIBUTES = {
  id: { default: null },
  role: { default: null },
  classActType: { default: null },
  classActData: { default: null },
  // Horizontal alignment recovered from a source PDF's actual text
  // coordinates (see lib/pdf-layout-structure.js) -- a centered court
  // heading and a right-side signature block are part of a filing's real
  // look, and the geometry that proves it is already in the PDF. Rendered as
  // a data attribute rather than ARIA `role` (which must stay a valid ARIA
  // token) or inline styles (which the editor's own formatting would fight).
  textAlign: {
    default: null,
    renderHTML: (attributes) => (attributes.textAlign ? { 'data-text-align': attributes.textAlign } : {}),
    parseHTML: (element) => element.getAttribute('data-text-align'),
  },
  // Left indent of the whole block, e.g. a signature block set in the right
  // half of the page. A signature column is left-aligned text with an
  // indent, not right-aligned text.
  indent: {
    default: null,
    renderHTML: (attributes) => pointStyle('margin-left', attributes.indent),
    parseHTML: (element) => finiteNumber(element.getAttribute('data-indent')),
  },
  // First-line indent (negative for a hanging indent).
  firstLineIndent: {
    default: null,
    renderHTML: (attributes) => pointStyle('text-indent', attributes.firstLineIndent, { allowNegative: true }),
    parseHTML: () => null,
  },
  // Space above the block beyond ordinary line spacing. A block with a
  // measured space also drops its own bottom margin, so the gap between two
  // imported blocks is exactly what the source page had rather than the
  // larger of two margins.
  spaceBefore: {
    default: null,
    renderHTML: (attributes) => {
      const style = pointStyle('margin-top', attributes.spaceBefore).style;
      return style ? { style: `${style};margin-bottom:0` } : {};
    },
    parseHTML: () => null,
  },
  // Baseline-to-baseline spacing as a multiple of the font size (2.15 for a
  // filing typed double-spaced). Applied by the editor's formatting
  // decorations (see app.js HierarchicalNodeFormatting), which otherwise
  // impose the template's line height on every block.
  lineSpacing: {
    default: null,
    renderHTML: (attributes) => {
      const number = finiteNumber(attributes.lineSpacing);
      return number && number > 0.5 && number < 5 ? { 'data-line-spacing': String(number) } : {};
    },
    parseHTML: (element) => finiteNumber(element.getAttribute('data-line-spacing')),
  },
  // The page of the source PDF the block starts on. Used to compare a
  // template with its original page by page; never turned into a hard page
  // break, which would be wrong after the first edit.
  sourcePage: {
    default: null,
    renderHTML: (attributes) => {
      const number = finiteNumber(attributes.sourcePage);
      return number && number > 0 ? { 'data-source-page': String(Math.round(number)) } : {};
    },
    parseHTML: (element) => finiteNumber(element.getAttribute('data-source-page')),
  },
  // What a structural line is for ('signature-line', 'date-line',
  // 'venue-line', 'caption-row'), so the structure view can label it.
  lineRole: {
    default: null,
    renderHTML: (attributes) => (attributes.lineRole ? { 'data-line-role': String(attributes.lineRole) } : {}),
    parseHTML: (element) => element.getAttribute('data-line-role'),
  },
  // Blank lines above the block: what used to be empty paragraphs (see
  // lib/editor-blank-lines.js). One line each, in the block's own line
  // height, which is exactly the height an empty paragraph had. Not copied
  // to the new block when the block is split.
  blankLinesBefore: {
    default: null,
    keepOnSplit: false,
    renderHTML: (attributes) => {
      const lines = Number(attributes.blankLinesBefore);
      if (!Number.isInteger(lines) || lines <= 0) return {};
      const count = Math.min(lines, 40);
      return { 'data-blank-lines': String(count), style: `padding-top:${count}lh` };
    },
    parseHTML: (element) => {
      const lines = Number.parseInt(element.getAttribute('data-blank-lines'), 10);
      return Number.isInteger(lines) && lines > 0 ? Math.min(lines, 40) : null;
    },
  },
};

function safeObject(value, fallback = {}) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}

function legacyData(node) {
  return {
    attrs: safeObject(node?.attrs),
    config: safeObject(node?.config, { mode: 'auto' }),
    meta: safeObject(node?.meta),
    title: typeof node?.title === 'string' ? node.title : '',
    tag: typeof node?.tag === 'string' ? node.tag : '',
    locked: node?.locked === true,
    lockPosition: node?.lockPosition === true,
    nonDeletable: node?.nonDeletable === true,
  };
}

// Alignment recovered from a source PDF's geometry has to survive this
// round-trip, not just the initial import: the draft AST is rebuilt on every
// edit, so an attribute the legacy shape drops is an attribute the user
// watches disappear the moment they touch the document.
const ALIGNMENT_VALUES = new Set(['left', 'center', 'right', 'justify']);

function legacyTextAlign(node) {
  const value = safeObject(node?.attrs).textAlign;
  return ALIGNMENT_VALUES.has(value) ? value : null;
}

function legacySourceLayout(node) {
  const attrs = safeObject(node?.attrs);
  return Object.fromEntries(BLOCK_LAYOUT_ATTRIBUTES.map((key) => {
    const value = attrs[key];
    if (key === 'lineRole') return [key, typeof value === 'string' && value ? value : null];
    const number = finiteNumber(value);
    return [key, value === null || value === undefined || value === '' ? null : number];
  }));
}

function commonAttrs(node, type = node?.type || 'text') {
  return {
    id: node?.id || null,
    role: node?.role || null,
    classActType: type,
    classActData: legacyData(node),
    textAlign: legacyTextAlign(node),
    ...legacySourceLayout(node),
  };
}

function tableNodeAttrs(node, attrs) {
  const stored = safeObject(node?.attrs);
  const parsePositiveInteger = (value, fallback = 1) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  const colwidth = Array.isArray(stored.colwidth)
    ? stored.colwidth
    : typeof stored.colwidth === 'string' && stored.colwidth
      ? stored.colwidth.split(',').map((value) => Number.parseInt(value, 10)).filter(Number.isFinite)
      : null;
  return {
    ...attrs,
    colspan: parsePositiveInteger(stored.colspan),
    rowspan: parsePositiveInteger(stored.rowspan),
    colwidth: colwidth?.length ? colwidth : null,
    backgroundColor: stored.backgroundColor || null,
  };
}

function inlineText(text) {
  return text ? [{ type: 'text', text }] : undefined;
}

function htmlToInlineContent(html) {
  if (typeof DOMParser === 'undefined' || !html || !/<[a-z][\s\S]*>/i.test(html)) return null;
  const root = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
  const content = [];
  const walk = (node, marks = []) => {
    if (node.nodeType === 3) {
      if (node.nodeValue) content.push({ type: 'text', text: node.nodeValue, ...(marks.length ? { marks } : {}) });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (node.hasAttribute('data-redaction-box')) {
      content.push({ type: 'redactionBox', attrs: readRedactionBox(node) });
      return;
    }
    if (tag === 'br') {
      const redaction = marks.filter((mark) => mark.type === 'redaction');
      content.push({ type: 'hardBreak', ...(redaction.length ? { marks: redaction } : {}) });
      return;
    }
    // A field's wrapper is a real inline node, not a mark, so it is rebuilt
    // here rather than folded into `marks`. Without this the legacy AST's
    // html round-trip would flatten every field back to plain text on the
    // first save and the structure view would lose its inputs.
    // Citations and footnotes are real nodes, not formatted text; rebuilt
    // here so the block tree's html round-trip keeps them.
    // A citation or field inside a redaction carries the redaction.
    const redaction = marks.filter((mark) => mark.type === 'redaction');
    const atomMarks = redaction.length ? { marks: redaction } : {};
    if (tag === 'cite' && node.hasAttribute('data-legal-citation')) {
      const type = node.getAttribute('data-legal-citation');
      content.push({
        ...atomMarks,
        type: 'legalCitation',
        attrs: {
          text: node.textContent || 'Citation',
          citationType: CITATION_TYPES[type] ? type : 'case',
          verified: node.getAttribute('data-verified') === 'true',
          url: safeUrl(node.getAttribute('data-url')),
          source: node.getAttribute('data-source') || null,
        },
      });
      return;
    }
    if (tag === 'sup' && node.hasAttribute('data-legal-footnote')) {
      content.push({
        ...atomMarks,
        type: 'legalFootnote',
        attrs: {
          id: node.getAttribute('data-legal-footnote') || null,
          number: Number(node.textContent) || 1,
          note: node.getAttribute('data-note') || '',
        },
      });
      return;
    }
    if (tag === 'span' && node.hasAttribute('data-document-field')) {
      const inner = htmlToInlineContent(node.innerHTML) || inlineText(node.textContent || '');
      content.push({
        ...atomMarks,
        type: 'documentField',
        attrs: {
          id: node.getAttribute('data-field-id') || null,
          fieldName: node.getAttribute('data-document-field') || null,
          fieldLabel: node.getAttribute('data-field-label') || null,
          fieldType: node.getAttribute('data-field-type') || 'text',
          fieldOptions: node.getAttribute('data-field-options') || null,
          group: node.getAttribute('data-field-group') || null,
        },
        ...(inner ? { content: inner } : {}),
      });
      return;
    }
    const nextMarks = [...marks];
    if (tag === 'strong' || tag === 'b') nextMarks.push({ type: 'bold' });
    if (tag === 'em' || tag === 'i') nextMarks.push({ type: 'italic' });
    if (tag === 'u') nextMarks.push({ type: 'underline' });
    if (tag === 's' || tag === 'strike' || tag === 'del') nextMarks.push({ type: 'strike' });
    if (tag === 'code') nextMarks.push({ type: 'code' });
    if (tag === 'span' && node.hasAttribute('data-redaction') && !redaction.length) {
      nextMarks.push({ type: 'redaction', attrs: { state: node.getAttribute('data-redaction') === 'applied' ? 'applied' : 'marked' } });
    }
    if (tag === 'span' && node.getAttribute('style')) {
      const style = node.style;
      const attrs = {};
      if (style.fontFamily) attrs.fontFamily = style.fontFamily;
      if (style.fontSize) attrs.fontSize = style.fontSize;
      if (style.lineHeight) attrs.lineHeight = style.lineHeight;
      if (style.color) attrs.color = style.color;
      if (style.backgroundColor) attrs.backgroundColor = style.backgroundColor;
      if (Object.keys(attrs).length) nextMarks.push({ type: 'textStyle', attrs });
    }
    if (tag === 'a' && node.getAttribute('href')) {
      nextMarks.push({
        type: 'link',
        attrs: {
          href: node.getAttribute('href'),
          target: node.getAttribute('target') || '_blank',
          rel: node.getAttribute('rel') || 'noopener noreferrer nofollow',
          class: null,
        },
      });
    }
    node.childNodes.forEach((child) => walk(child, nextMarks));
  };
  root.childNodes.forEach((child) => walk(child));
  return content.length ? content : undefined;
}

function inlineContentFromLegacy(node) {
  return htmlToInlineContent(node?.html) || inlineText(legacyText(node));
}

function htmlListFromLegacy(node, attrs) {
  if (typeof DOMParser === 'undefined' || !/^\s*<(ul|ol)\b/i.test(node?.html || '')) return null;
  const root = new DOMParser().parseFromString(`<body>${node.html}</body>`, 'text/html').body.firstElementChild;
  if (!root || !['UL', 'OL'].includes(root.tagName)) return null;
  const items = [...root.children]
    .filter((child) => child.tagName === 'LI')
    .map((child) => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: htmlToInlineContent(child.innerHTML) }],
    }));
  if (!items.length) return null;
  return { type: root.tagName === 'OL' ? 'orderedList' : 'bulletList', attrs, content: items };
}

function legacyText(node) {
  if (typeof node?.text === 'string' && node.text) return node.text;
  if (typeof node?.html !== 'string' || !node.html) return '';
  return node.html
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function astNodeToTiptap(node) {
  const type = node?.type || 'text';
  const tag = String(node?.tag || '').toLowerCase();
  const children = Array.isArray(node?.children) ? node.children.map(astNodeToTiptap).filter(Boolean) : [];
  const attrs = commonAttrs(node, type);

  if (type === 'legal-structure' || LEGAL_STRUCTURE_TYPES[type]) {
    const kind = type === 'legal-structure' ? node?.attrs?.kind || 'argument' : type;
    return {
      type: 'legalStructure',
      attrs: { ...attrs, kind, title: node.title || LEGAL_STRUCTURE_TYPES[kind]?.label || 'Legal section' },
      content: children.length ? children : [{ type: 'paragraph', attrs: commonAttrs({}, 'text') }],
    };
  }
  if (type === 'legal-citation') {
    return { type: 'legalCitation', attrs: { ...attrs, text: legacyText(node), citationType: node?.attrs?.citationType || 'case', verified: node?.attrs?.verified === true || node?.attrs?.verified === 'true', url: safeUrl(node?.attrs?.url), source: node?.attrs?.source || null } };
  }
  if (type === 'image') {
    const imageAttrs = safeObject(node?.attrs);
    return {
      type: 'documentImage',
      attrs: {
        ...attrs,
        assetId: imageAttrs.assetId || null,
        src: /^data:image\//.test(String(imageAttrs.src || '')) ? imageAttrs.src : null,
        alt: String(imageAttrs.alt || ''),
        width: finiteNumber(imageAttrs.width) || 100,
        align: IMAGE_ALIGNMENTS.includes(imageAttrs.align) ? imageAttrs.align : 'center',
      },
    };
  }

  if (type === 'section') {
    const sectionAttrs = safeObject(node?.attrs);
    return {
      type: 'classActSection',
      attrs: {
        ...attrs,
        title: node.title || legacyText(node) || 'Untitled section',
        titleSource: sectionAttrs.titleSource === 'heading' ? 'heading' : null,
        sectionKind: typeof sectionAttrs.sectionKind === 'string' && sectionAttrs.sectionKind ? sectionAttrs.sectionKind : null,
        depth: finiteNumber(sectionAttrs.depth),
      },
      content: children.length ? children : [{ type: 'paragraph', attrs: commonAttrs({}, 'text') }],
    };
  }
  if (type === 'data') {
    return {
      type: 'classActDataContainer',
      attrs: { ...attrs, title: node.title || legacyText(node) || 'Data block' },
      content: children.length ? children : undefined,
    };
  }
  if (LEGACY_STRUCTURED_SECTION_TYPES[type]) {
    const tiptapType = LEGACY_STRUCTURED_SECTION_TYPES[type];
    const extraAttrs = (STRUCTURED_SECTION_EXTRA_FIELDS[tiptapType] || []).reduce((result, field) => {
      const value = node?.attrs?.[field];
      if (value !== undefined && value !== null && value !== '') result[field] = value;
      return result;
    }, {});
    return {
      type: tiptapType,
      attrs: { ...attrs, title: node.title || STRUCTURED_SECTION_LABELS[tiptapType], ...extraAttrs },
      content: children.length ? children : [{ type: 'paragraph', attrs: commonAttrs({}, 'text') }],
    };
  }
  if (type === 'document-field') {
    return {
      type: 'documentField',
      attrs: {
        id: attrs.id,
        fieldName: node?.attrs?.fieldName ?? null,
        fieldLabel: node?.attrs?.fieldLabel ?? null,
        fieldType: node?.attrs?.fieldType || 'text',
        fieldOptions: node?.attrs?.fieldOptions ?? null,
        group: node?.attrs?.group ?? null,
      },
      content: inlineContentFromLegacy(node),
    };
  }
  if (type === 'structural-element') {
    return {
      type: 'structuralElement',
      attrs: {
        id: attrs.id,
        structuralRole: node?.attrs?.structuralRole || 'caption-rule',
        gap: node?.attrs?.gap === 'auto' ? 'auto' : Number(node?.attrs?.gap) || 0,
        width: legacySegmentWidth(node),
      },
    };
  }
  if (type === 'split-line') {
    return { type: 'splitLine', attrs, content: children.length ? children : [{ type: 'splitLineSegment', attrs: { id: null, gap: 0 } }] };
  }
  if (type === 'split-line-segment') {
    return {
      type: 'splitLineSegment',
      attrs: { id: attrs.id, gap: node?.attrs?.gap === 'auto' ? 'auto' : Number(node?.attrs?.gap) || 0, width: legacySegmentWidth(node) },
      content: inlineContentFromLegacy(node),
    };
  }
  if (type === 'table') {
    return { type: 'table', attrs, content: children };
  }
  if (type === 'table-row') {
    return { type: 'tableRow', attrs, content: children };
  }
  if (type === 'table-header' || type === 'table-cell') {
    return {
      type: type === 'table-header' ? 'tableHeader' : 'tableCell',
      attrs: tableNodeAttrs(node, attrs),
      content: children.length ? children : [{ type: 'paragraph', attrs: commonAttrs({}, 'text'), content: inlineText(legacyText(node)) }],
    };
  }
  if (type === 'list') {
    const items = (Array.isArray(node?.children) ? node.children : []).map((item) => {
      const itemChildren = Array.isArray(item?.children) ? item.children.map(astNodeToTiptap).filter(Boolean) : [];
      return {
        type: 'listItem',
        attrs: commonAttrs(item, item?.type || 'item'),
        content: itemChildren.length
          ? itemChildren
          : [{ type: 'paragraph', attrs: commonAttrs({}, 'text'), content: inlineContentFromLegacy(item) }],
      };
    });
    return { type: tag === 'ol' ? 'orderedList' : 'bulletList', attrs, content: items };
  }
  if (['participant', 'filing', 'evidence', 'asset', 'placeholder', 'participant-list', 'line-break', 'page-break'].includes(type)) {
    return { type: 'classActBlock', attrs: { ...attrs, label: legacyText(node) || node.title || type } };
  }

  const htmlList = htmlListFromLegacy(node, attrs);
  if (htmlList) return htmlList;

  const content = inlineContentFromLegacy(node);
  if (/^h[1-6]$/.test(tag) || type === 'heading') {
    return { type: 'heading', attrs: { ...attrs, level: Number(tag.slice(1)) || 2 }, content };
  }
  if (tag === 'blockquote' || type === 'quote') {
    return {
      type: 'blockquote',
      attrs,
      content: [{ type: 'paragraph', attrs: commonAttrs({}, 'text'), content }],
    };
  }
  return { type: 'paragraph', attrs, content };
}

export function legacyAstToTiptap(ast) {
  const root = ast?.root || { children: ast?.blocks || ast?.children || [] };
  return {
    schemaVersion: CLASSACT_DOCUMENT_VERSION,
    type: 'doc',
    content: (root.children || []).map(astNodeToTiptap).filter(Boolean),
  };
}

function textFromNode(node) {
  if (node?.type === 'text') return node.text || '';
  if (node?.type === 'hardBreak') return '\n';
  if (node?.type === 'redactionBox') return REDACTION_CHARACTER;
  if (node?.type === 'legalCitation') return node.attrs?.text || '';
  if (node?.type === 'legalFootnote') return `[${node.attrs?.number || 1}]`;
  return (node?.content || []).map(textFromNode).join('');
}

function escapeInlineHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// A redaction (lib/editor-redaction.js) must survive the block projection:
// dropped here, the hidden words would come back into every output.
function redactionWrapper(node, html) {
  const mark = (node?.marks || []).find((item) => item.type === 'redaction');
  if (!mark) return html;
  return `<span data-redaction="${mark.attrs?.state === 'applied' ? 'applied' : 'marked'}">${html}</span>`;
}

function inlineHtmlFromNode(node) {
  if (!node) return '';
  if (node.type !== 'text' && node.type !== 'hardBreak') return redactionWrapper(node, inlineNodeHtml(node));
  return inlineNodeHtml(node);
}

function inlineNodeHtml(node) {
  if (node.type === 'hardBreak') return redactionWrapper(node, '<br>');
  if (node.type === 'redactionBox') return redactionBoxHtml(node.attrs);
  if (node.type === 'documentField') {
    const attrs = node.attrs || {};
    const inner = (node.content || []).map(inlineHtmlFromNode).join('');
    const attribute = (name, value) => (value ? ` ${name}="${escapeInlineHtml(String(value))}"` : '');
    return `<span data-document-field="${escapeInlineHtml(attrs.fieldName || '')}"`
      + ` data-field-type="${escapeInlineHtml(attrs.fieldType || 'text')}"`
      + attribute('data-field-label', attrs.fieldLabel)
      + attribute('data-field-options', attrs.fieldOptions)
      + attribute('data-field-group', attrs.group)
      + attribute('data-field-id', attrs.id)
      + `>${inner}</span>`;
  }
  if (node.type === 'legalCitation') {
    const attrs = node.attrs || {};
    return `<cite data-legal-citation="${escapeInlineHtml(attrs.citationType || 'case')}" data-verified="${attrs.verified === true}"`
      + (safeUrl(attrs.url) ? ` data-url="${escapeInlineHtml(safeUrl(attrs.url))}"` : '')
      + (attrs.source ? ` data-source="${escapeInlineHtml(attrs.source)}"` : '')
      + `>${escapeInlineHtml(attrs.text || '')}</cite>`;
  }
  if (node.type === 'legalFootnote') {
    const attrs = node.attrs || {};
    return `<sup data-legal-footnote="${escapeInlineHtml(attrs.id || '')}" data-note="${escapeInlineHtml(attrs.note || '')}">${escapeInlineHtml(String(attrs.number || 1))}</sup>`;
  }
  if (node.type !== 'text') return (node.content || []).map(inlineHtmlFromNode).join('');
  let html = escapeInlineHtml(node.text || '');
  [...(node.marks || [])].reverse().forEach((mark) => {
    if (mark.type === 'bold') html = `<strong>${html}</strong>`;
    else if (mark.type === 'italic') html = `<em>${html}</em>`;
    else if (mark.type === 'underline') html = `<u>${html}</u>`;
    else if (mark.type === 'strike') html = `<s>${html}</s>`;
    else if (mark.type === 'code') html = `<code>${html}</code>`;
    else if (mark.type === 'link') html = `<a href="${escapeInlineHtml(mark.attrs?.href || '')}">${html}</a>`;
    else if (mark.type === 'redaction') html = redactionWrapper(node, html);
    else if (mark.type === 'textStyle') {
      const styles = [
        mark.attrs?.fontFamily ? `font-family:${mark.attrs.fontFamily}` : '',
        mark.attrs?.fontSize ? `font-size:${mark.attrs.fontSize}` : '',
        mark.attrs?.lineHeight ? `line-height:${mark.attrs.lineHeight}` : '',
        mark.attrs?.color ? `color:${mark.attrs.color}` : '',
        mark.attrs?.backgroundColor ? `background-color:${mark.attrs.backgroundColor}` : '',
      ].filter(Boolean).join(';');
      if (styles) html = `<span style="${escapeInlineHtml(styles)}">${html}</span>`;
    }
  });
  return html;
}

function attrsToLegacy(node, fallbackType, tag) {
  const attrs = safeObject(node?.attrs);
  const saved = safeObject(attrs.classActData);
  const type = attrs.classActType || fallbackType;
  const text = textFromNode(node);
  const nodeSpecificAttrs = ['colspan', 'rowspan', 'colwidth', 'backgroundColor', 'textAlign', ...BLOCK_LAYOUT_ATTRIBUTES].reduce((result, key) => {
    const value = attrs[key];
    if (value !== null && value !== undefined && value !== '') {
      result[key] = Array.isArray(value) ? value.join(',') : value;
    }
    return result;
  }, {});
  return {
    id: attrs.id || null,
    type,
    role: attrs.role || (type === 'text' ? 'paragraph' : 'content'),
    attrs: { ...safeObject(saved.attrs), ...nodeSpecificAttrs },
    config: safeObject(saved.config, { mode: 'auto' }),
    meta: safeObject(saved.meta),
    title: saved.title || attrs.title || '',
    tag: saved.tag || tag,
    html: inlineHtmlFromNode(node),
    text,
    locked: saved.locked === true,
    lockPosition: saved.lockPosition === true,
    nonDeletable: saved.nonDeletable === true,
    children: [],
  };
}

function tiptapNodeToAst(node) {
  if (!node) return null;
  if (node.type === 'classActSection' || node.type === 'classActDataContainer') {
    const type = node.type === 'classActSection' ? 'section' : 'data';
    const result = attrsToLegacy(node, type, type === 'section' ? 'section' : 'div');
    result.title = node.attrs?.title || result.title;
    if (node.type === 'classActSection') {
      // A heading-titled section is named by its heading, which the user
      // edits as ordinary text; the stored title follows it.
      if (node.attrs?.titleSource === 'heading') {
        result.attrs.titleSource = 'heading';
        // Its first child: a heading, or a paragraph typed as one
        // (lib/document-sections.js isTypedHeading).
        const first = node.content?.[0];
        const heading = ['heading', 'paragraph'].includes(first?.type) ? first : (node.content || []).find((child) => child.type === 'heading');
        const headingText = textFromNode(heading).replace(/\s+/g, ' ').trim();
        if (headingText) result.title = headingText;
      }
      if (node.attrs?.sectionKind) result.attrs.sectionKind = node.attrs.sectionKind;
      if (finiteNumber(node.attrs?.depth) !== null) result.attrs.depth = finiteNumber(node.attrs.depth);
    }
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'legalStructure') {
    const result = attrsToLegacy(node, 'legal-structure', 'section');
    result.attrs.kind = node.attrs?.kind || 'argument';
    result.title = node.attrs?.title || LEGAL_STRUCTURE_TYPES[result.attrs.kind]?.label || 'Legal section';
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'legalCitation') {
    const result = attrsToLegacy(node, 'legal-citation', 'cite');
    result.text = node.attrs?.text || '';
    result.html = escapeInlineHtml(result.text);
    result.attrs.citationType = node.attrs?.citationType || 'case';
    result.attrs.verified = node.attrs?.verified === true;
    if (safeUrl(node.attrs?.url)) result.attrs.url = safeUrl(node.attrs.url);
    if (node.attrs?.source) result.attrs.source = node.attrs.source;
    return result;
  }
  if (node.type === 'documentImage') {
    const result = attrsToLegacy(node, 'image', 'figure');
    ['assetId', 'src', 'alt', 'width', 'align'].forEach((key) => {
      if (node.attrs?.[key] != null && node.attrs[key] !== '') result.attrs[key] = node.attrs[key];
    });
    result.text = node.attrs?.alt || '';
    result.html = '';
    return result;
  }
  if (node.type === 'classActBlock') {
    const result = attrsToLegacy(node, node.attrs?.classActType || 'content', 'div');
    result.text = node.attrs?.label || '';
    result.html = result.text;
    return result;
  }
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    const result = attrsToLegacy(node, 'list', node.type === 'bulletList' ? 'ul' : 'ol');
    result.role = 'list';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (STRUCTURED_SECTION_LEGACY_TYPE_BY_NODE[node.type]) {
    const result = attrsToLegacy(node, STRUCTURED_SECTION_LEGACY_TYPE_BY_NODE[node.type], 'section');
    (STRUCTURED_SECTION_EXTRA_FIELDS[node.type] || []).forEach((field) => {
      if (node.attrs?.[field] != null) result.attrs[field] = node.attrs[field];
    });
    result.title = node.attrs?.title || result.title;
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'splitLine') {
    const result = attrsToLegacy(node, 'split-line', 'div');
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'splitLineSegment') {
    const result = attrsToLegacy(node, 'split-line-segment', 'span');
    result.attrs.gap = node.attrs?.gap === 'auto' ? 'auto' : Number(node.attrs?.gap) || 0;
    result.attrs.width = legacySegmentWidth(node);
    return result;
  }
  if (node.type === 'documentField') {
    const result = attrsToLegacy(node, 'document-field', 'span');
    result.attrs.fieldName = node.attrs?.fieldName ?? null;
    result.attrs.fieldLabel = node.attrs?.fieldLabel ?? null;
    result.attrs.fieldType = node.attrs?.fieldType || 'text';
    result.attrs.fieldOptions = node.attrs?.fieldOptions ?? null;
    result.attrs.group = node.attrs?.group ?? null;
    return result;
  }
  if (node.type === 'structuralElement') {
    const result = attrsToLegacy(node, 'structural-element', 'div');
    result.attrs.structuralRole = node.attrs?.structuralRole || 'caption-rule';
    result.attrs.gap = node.attrs?.gap === 'auto' ? 'auto' : Number(node.attrs?.gap) || 0;
    result.attrs.width = legacySegmentWidth(node);
    result.text = '';
    result.html = '';
    result.children = [];
    return result;
  }
  if (['table', 'tableRow', 'tableHeader', 'tableCell'].includes(node.type)) {
    const typeMap = { table: 'table', tableRow: 'table-row', tableHeader: 'table-header', tableCell: 'table-cell' };
    const tagMap = { table: 'table', tableRow: 'tr', tableHeader: 'th', tableCell: 'td' };
    const result = attrsToLegacy(node, typeMap[node.type], tagMap[node.type]);
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'listItem') {
    const result = attrsToLegacy(node, 'item', 'li');
    result.role = 'item';
    result.text = '';
    result.html = '';
    result.children = (node.content || []).map(tiptapNodeToAst).filter(Boolean);
    return result;
  }
  if (node.type === 'blockquote') {
    const result = attrsToLegacy(node, node.attrs?.classActType || 'text', 'blockquote');
    result.text = textFromNode(node);
    result.html = inlineHtmlFromNode(node);
    return result;
  }
  if (node.type === 'horizontalRule') {
    return attrsToLegacy(node, 'line-break', 'hr');
  }
  const tag = node.type === 'heading' ? `h${node.attrs?.level || 2}` : 'p';
  return attrsToLegacy(node, node.attrs?.classActType || 'text', tag);
}

export function tiptapToLegacyAst(documentJson, defaults) {
  return {
    root: {
      id: 'draft-root',
      type: 'root',
      role: 'document',
      attrs: {},
      config: { mode: 'auto' },
      meta: {},
      title: '',
      tag: 'div',
      html: '',
      text: '',
      locked: false,
      lockPosition: false,
      nonDeletable: false,
      children: (documentJson?.content || []).map(tiptapNodeToAst).filter(Boolean),
    },
    defaults,
  };
}

export function getTiptapDocument(submission) {
  if (submission?.document?.schemaVersion === CLASSACT_DOCUMENT_VERSION && submission.document.type === 'doc') {
    return submission.document;
  }
  return legacyAstToTiptap(submission?.draftAst || { blocks: [] });
}

/**
 * Rebuild the block projection from the canonical Tiptap document. IDs and
 * ClassAct metadata travel with their nodes, so reconciliation is lossless
 * rather than a text/HTML comparison.
 */
export function reconcileDocumentToBlocks(documentJson, previousAst, defaults) {
  const nextAst = tiptapToLegacyAst(documentJson, defaults || previousAst?.defaults);
  const flatten = (root, result = new Map()) => {
    (root?.children || []).forEach((node, index) => {
      if (node.id) result.set(node.id, { type: node.type, index, text: node.text || '', html: node.html || '' });
      flatten(node, result);
    });
    return result;
  };
  const before = flatten(previousAst?.root);
  const after = flatten(nextAst.root);
  const added = [...after.keys()].filter((id) => !before.has(id));
  const removed = [...before.keys()].filter((id) => !after.has(id));
  const changed = [...after.keys()].filter((id) => {
    const old = before.get(id);
    const current = after.get(id);
    return old && (old.type !== current.type || old.index !== current.index || old.text !== current.text || old.html !== current.html);
  });
  return { ast: nextAst, discrepancies: { added, removed, changed } };
}

export const ClassActAttributes = Extension.create({
  name: 'classActAttributes',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'table', 'tableRow', 'tableHeader', 'tableCell'],
      attributes: COMMON_ATTRIBUTES,
    }];
  },
});

export const ClassActSection = Node.create({
  name: 'classActSection',
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: true,
  isolating: true,
  addAttributes() {
    return {
      ...COMMON_ATTRIBUTES,
      title: { default: 'Untitled section' },
      // 'heading': the section is named by its first child heading (a
      // section found in an imported filing, lib/document-sections.js). It
      // then draws no title of its own -- the heading is the title, edited
      // as ordinary text -- and adds nothing to the printed page.
      titleSource: {
        default: null,
        renderHTML: (attributes) => (attributes.titleSource === 'heading' ? { 'data-title-source': 'heading' } : {}),
        parseHTML: (element) => (element.getAttribute('data-title-source') === 'heading' ? 'heading' : null),
      },
      // The standard part of a filing the section is, when recognised
      // ('argument', 'statement-of-facts', ...).
      sectionKind: {
        default: null,
        renderHTML: (attributes) => (attributes.sectionKind ? { 'data-section-kind': String(attributes.sectionKind) } : {}),
        parseHTML: (element) => element.getAttribute('data-section-kind'),
      },
      // Nesting rank from the heading's numbering (1 = a part heading).
      depth: {
        default: null,
        renderHTML: (attributes) => (finiteNumber(attributes.depth) !== null ? { 'data-section-depth': String(finiteNumber(attributes.depth)) } : {}),
        parseHTML: (element) => finiteNumber(element.getAttribute('data-section-depth')),
      },
    };
  },
  parseHTML() { return [{ tag: 'section[data-classact-section]' }]; },
  renderHTML({ HTMLAttributes, node }) {
    if (node.attrs.titleSource === 'heading') {
      return ['section', mergeAttributes(HTMLAttributes, { 'data-classact-section': '' }),
        ['div', { class: 'classact-section-content' }, 0]];
    }
    return ['section', mergeAttributes(HTMLAttributes, { 'data-classact-section': '' }),
      ['h2', { class: 'classact-section-title', contenteditable: 'false' }, HTMLAttributes.title || 'Untitled section'],
      ['div', { class: 'classact-section-content' }, 0]];
  },
});

export const ClassActDataContainer = Node.create({
  name: 'classActDataContainer',
  group: 'block',
  content: 'block*',
  defining: true,
  draggable: true,
  isolating: true,
  addAttributes() { return { ...COMMON_ATTRIBUTES, title: { default: 'Data block' } }; },
  parseHTML() { return [{ tag: 'section[data-classact-data]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ['section', mergeAttributes(HTMLAttributes, { 'data-classact-data': '' }),
      ['div', { class: 'classact-data-title', contenteditable: 'false' }, HTMLAttributes.title || 'Data block'],
      ['div', { class: 'classact-data-content' }, 0]];
  },
});

export const ClassActBlock = Node.create({
  name: 'classActBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { ...COMMON_ATTRIBUTES, label: { default: '' } }; },
  parseHTML() { return [{ tag: 'div[data-classact-block]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-classact-block': '',
      'data-classact-type': HTMLAttributes.classActType || '',
      contenteditable: 'false',
    }), HTMLAttributes.label || 'Block'];
  },
});

export const LegalStructure = Node.create({
  name: 'legalStructure',
  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,
  draggable: true,
  addAttributes() {
    return { ...COMMON_ATTRIBUTES, kind: { default: 'argument' }, title: { default: 'Legal section' } };
  },
  parseHTML() { return [{ tag: 'section[data-legal-structure]' }]; },
  renderHTML({ HTMLAttributes }) {
    const kind = HTMLAttributes.kind || 'argument';
    return ['section', mergeAttributes(HTMLAttributes, { 'data-legal-structure': kind }),
      ['div', { class: 'legal-structure-label', contenteditable: 'false' }, HTMLAttributes.title || LEGAL_STRUCTURE_TYPES[kind]?.label || 'Legal section'],
      ['div', { class: 'legal-structure-content' }, 0]];
  },
});

// Represents ONE visual line whose content actually sits at several
// independent horizontal positions on the source page -- a pleading
// caption's party block / rule / case title, most concretely -- without
// claiming it is tabular data. A ProseMirror `table` carries real table
// semantics (bordered cells, row/column resize handles, cell selection)
// that a scanned filing's caption never has: the source page has no grid
// lines, no header row, no data relationship between "rows". It is
// ordinary paragraph text whose pieces simply sit at different x
// positions on the same printed line. splitLine keeps that as one
// block-level line containing an ordered list of splitLineSegment
// children (see lib/pdf-layout-structure.js's buildSplitLine, and
// lib/document-template-converter.js's text-only fallback), each carrying
// the real horizontal gap that separated it from the segment before it --
// close to the original page position -- without a table's grid semantics
// to get there.
export const SplitLine = Node.create({
  name: 'splitLine',
  group: 'block',
  content: '(splitLineSegment | structuralElement)+',
  defining: true,
  draggable: true,
  addAttributes() { return { ...COMMON_ATTRIBUTES }; },
  parseHTML() { return [{ tag: 'div[data-split-line]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-split-line': '' }), 0];
  },
});

export const SplitLineSegment = Node.create({
  name: 'splitLineSegment',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      id: { default: null },
      // The horizontal gap before this segment, relative to the segment
      // before it (or the line's own left margin, for the first one), as a
      // percentage of the source page's width -- so it scales with however
      // wide the editor happens to render the page rather than a fixed
      // pixel count. The literal string 'auto' (used when no real
      // coordinate is known at all -- lib/document-template-converter.js's
      // text-only fallback) pushes the segment flush to the end of the line
      // instead, the ordinary CSS flex trick for "ends this line."
      gap: { default: 0 },
      // The width of the source column this segment sits in, as a
      // percentage of the line. With it, the next segment starts exactly
      // where its own column starts on the page (a caption's brace column
      // stays one straight line whatever each party name's length), and
      // edited text wraps inside its column instead of pushing the rest of
      // the line along. Null for the last segment, which takes what is left.
      width: { default: null },
    };
  },
  parseHTML() { return [{ tag: 'span[data-split-line-segment]' }]; },
  renderHTML({ HTMLAttributes, node }) {
    const style = segmentStyle(node.attrs.gap, node.attrs.width);
    return ['span', mergeAttributes(HTMLAttributes, { 'data-split-line-segment': '', ...(style ? { style } : {}) }), 0];
  },
});

// ---------------------------------------------------------------------------
// RECAP structural nodes: the standard, recognizable parts of a filing --
// a court heading, a case caption, an attorney block, a closing, a
// signature block, an approval/concurrence block -- each recognized during
// RECAP template conversion (lib/pdf-layout-structure.js,
// lib/document-template-converter.js) and represented here as its own real
// node type, not a shared generic wrapper distinguished only by a `kind`
// attribute (the way the older legalStructure/LEGAL_STRUCTURE_TYPES kinds
// still work, kept for backward compatibility with documents already
// converted that way).
//
// Every one of these holds ORDINARY, directly editable children --
// paragraphs, headings, splitLine rows -- exactly like legalStructure
// does; a filing's actual wording varies too much line to line (an
// attorney's letterhead might be five lines or nine; a signature block's
// contact details might span one line or three) to force it into a fixed
// set of named sub-fields without losing or misplacing real content the
// moment a filing doesn't match the assumed shape. What each node type
// DOES add on top of that, where a single line can be picked out reliably
// (an attorney's own name always leads their letterhead entry; a
// caption's case number always trails its first row's rule), is a small
// derived attribute for that one field -- addressable data for future
// tooling, not a replacement for the editable text itself, which always
// stays in place, in its real reading-order position, exactly as it does
// for every other block in the document.
function createStructuredSectionNode({ name, dataAttr, defaultLabel, content = 'block+', extraAttributes = {} }) {
  const className = dataAttr.replace(/^data-/, '');
  return Node.create({
    name,
    group: 'block',
    content,
    defining: true,
    isolating: true,
    draggable: true,
    addAttributes() { return { ...COMMON_ATTRIBUTES, title: { default: defaultLabel }, ...extraAttributes }; },
    parseHTML() { return [{ tag: `section[${dataAttr}]` }]; },
    renderHTML({ HTMLAttributes }) {
      return ['section', mergeAttributes(HTMLAttributes, { [dataAttr]: '' }),
        ['div', { class: `${className}-label`, contenteditable: 'false' }, HTMLAttributes.title || defaultLabel],
        ['div', { class: `${className}-content` }, 0]];
    },
  });
}

// The court's name and district/division -- "UNITED STATES DISTRICT
// COURT" / "NORTHERN MARIANA ISLANDS" -- nearly universal across filings,
// and semantically distinct from any other centered heading that might
// appear later in the document's own body (an ARGUMENT section's own
// numbered headings, for instance).
export const CourtHeading = createStructuredSectionNode({
  name: 'courtHeading',
  dataAttr: 'data-court-heading',
  defaultLabel: 'Court',
});

// The case caption: party names, the "v.", the drawn column rule, the case
// number, and the document's own title -- kept as ONE node specifically
// because, per this feature's own design discussion, the layout
// relationship between those pieces (which party sits on which side of the
// rule, which line the case number trails) is real content, not
// incidental formatting. Holds the caption's own splitLine rows (see
// lib/pdf-layout-structure.js's buildAlignedSplitLine) as ordinary,
// directly editable children -- caseNumber/documentTitle below are a
// best-effort READ of those rows' own text, taken once at conversion time,
// not a second copy the editable text could drift out of sync with.
export const CaptionBlock = createStructuredSectionNode({
  name: 'captionBlock',
  dataAttr: 'data-caption-block',
  defaultLabel: 'Caption',
  content: '(splitLine | paragraph | structuralElement)+',
  extraAttributes: {
    caseNumber: { default: null },
    documentTitle: { default: null },
  },
});

// The attorney/firm/office identification block heading a filing's first
// page -- name, title, address, phone, fax -- see
// lib/pdf-layout-structure.js's detectLetterheadRun. attorneyName is a
// best-effort read of the block's own first line (a letterhead's name
// always leads it), not a separately maintained copy.
export const AttorneyBlock = createStructuredSectionNode({
  name: 'attorneyBlock',
  dataAttr: 'data-attorney-block',
  defaultLabel: 'Attorney',
  extraAttributes: {
    attorneyName: { default: null },
  },
});

// The short "Attorneys for United States of America" line identifying who
// counsel represents. Kept as its own small node (one paragraph) rather
// than folded into the attorney block or left as unlabeled body text,
// since it names a specific, addressable fact (which party this filer
// represents) distinct from the attorney's own identity.
export const RepresentationLine = createStructuredSectionNode({
  name: 'representationLine',
  dataAttr: 'data-representation-line',
  defaultLabel: 'Representation',
  content: 'paragraph',
  extraAttributes: {
    party: { default: null },
  },
});

// "Respectfully submitted, this ___ day of ..." -- the closing language
// that precedes a signature, kept separate from the signature block itself
// (below) since it's prose the filer wrote, not identifying information
// about who signed.
export const ClosingBlock = createStructuredSectionNode({
  name: 'closingBlock',
  dataAttr: 'data-closing-block',
  defaultLabel: 'Closing',
});

// The signer's own identification -- name, title, contact details --
// WITHOUT any remnant of an actual handwritten or graphical signature mark
// (this feature's whole premise: recreating the page as drafted, before it
// was signed). The block/area survives; the mark itself is dropped at
// conversion time, never carried into this node's content at all.
export const SignatureBlock = createStructuredSectionNode({
  name: 'signatureBlock',
  dataAttr: 'data-signature-block',
  defaultLabel: 'Signature',
  extraAttributes: {
    signerName: { default: null },
    signerTitle: { default: null },
  },
});

// An optional "Approved by," concurrence or additional sign-off, distinct
// from the primary signature block -- present on some filings, absent from
// most, so conversion only ever creates one when its own cue is actually
// found.
export const ApprovalBlock = createStructuredSectionNode({
  name: 'approvalBlock',
  dataAttr: 'data-approval-block',
  defaultLabel: 'Approval',
  extraAttributes: {
    signerName: { default: null },
    signerTitle: { default: null },
  },
});

// The document's own title when it is printed below the caption ("UNITED
// STATES'S CROSS-MOTION TO DISMISS, OR, / IN THE ALTERNATIVE ..."): one
// heading whose lines are a single multi-line documentTitle field, so the
// title reads and edits as one value instead of three unrelated headings.
export const TitleBlock = createStructuredSectionNode({
  name: 'titleBlock',
  dataAttr: 'data-title-block',
  defaultLabel: 'Title',
});

// A certificate (of service, of compliance, a Local Rule conference
// certification): its heading, its own body, date and signature. Each
// certificate is its own section, so a signature block above it can no
// longer swallow it.
export const CertificateBlock = createStructuredSectionNode({
  name: 'certificateBlock',
  dataAttr: 'data-certificate-block',
  defaultLabel: 'Certificate',
});

// A proposed order appended to a motion or stipulation, with the judge's
// signature lines. Same reasoning as CertificateBlock.
export const OrderBlock = createStructuredSectionNode({
  name: 'orderBlock',
  dataAttr: 'data-order-block',
  defaultLabel: 'Order',
});

// The variable data inside a structured node -- an attorney's name, a case
// number, a party's role. Deliberately invisible in the document view: a
// field is just its text there, edited like any other text, with no slot
// chrome of its own. The slot is a structure-view concept, which is where
// the field is presented as a labelled input and where the whole point of
// the model pays off -- read the generated fields off an imported filing
// and retype only those to make the template your own.
//
// Because the wrapper carries no visible weight, clearing a field's text in
// the document view empties the field rather than destroying it: the span
// survives with no content and still shows up in structure view as an empty
// input waiting to be filled.
export const DocumentField = Node.create({
  name: 'documentField',
  group: 'inline',
  inline: true,
  content: '(text | hardBreak)*',
  // Selectable, but never an atom: the text inside is ordinary editable
  // text, which is the whole "works mostly like formatted text" contract.
  selectable: false,
  addAttributes() {
    return {
      id: { default: null },
      // Machine key, unique within its node ('caseNumber', 'partyRole').
      fieldName: { default: null },
      // Human label, shown only in structure view ('Case number').
      fieldLabel: { default: null },
      // Drives the structure-view input: text | multiline | enum | date |
      // case-number | phone | party-role | title | org | address.
      fieldType: { default: 'text' },
      // Allowed values for fieldType 'enum'/'party-role', as a JSON array
      // string so it survives the HTML attribute round-trip.
      fieldOptions: { default: null },
      // Fields sharing a group are one logical value printed across several
      // source lines -- a party name wrapping over three caption rows, a
      // signer's address. Each line stays in its own row so the page keeps
      // its shape; the structure view shows the group as one input.
      group: { default: null },
    };
  },
  parseHTML() { return [{ tag: 'span[data-document-field]' }]; },
  renderHTML({ HTMLAttributes }) {
    const { group, ...attributes } = HTMLAttributes;
    return ['span', mergeAttributes(attributes, {
      'data-document-field': HTMLAttributes.fieldName || '',
      'data-field-type': HTMLAttributes.fieldType || 'text',
      ...(group ? { 'data-field-group': group } : {}),
    }), 0];
  },
});

// A filing's drawn furniture -- the caption's ')' brace column, the rule
// closing the caption, the signature line above a signatory's name. Real
// nodes rather than CSS on the parent so they render at their true place in
// document order AND so deleting one is an event the editor can intercept:
// an atom cannot be partially eaten, so a Backspace over it is unambiguous.
export const StructuralElement = Node.create({
  name: 'structuralElement',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      id: { default: null },
      // caption-brace | caption-rule | signature-rule
      structuralRole: { default: 'caption-rule' },
      // Used only when the element participates in a splitLine. It follows
      // the same positioning contract as splitLineSegment.gap and width.
      gap: { default: 0 },
      width: { default: null },
    };
  },
  parseHTML() { return [{ tag: 'div[data-structural-element]' }]; },
  renderHTML({ HTMLAttributes }) {
    const style = segmentStyle(HTMLAttributes.gap, HTMLAttributes.width);
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-structural-element': HTMLAttributes.structuralRole || 'caption-rule',
      contenteditable: 'false',
      ...(style ? { style } : {}),
    })];
  },
});

export const CITATION_TYPES = Object.freeze({
  case: 'Case',
  statute: 'Statute',
  regulation: 'Regulation',
  rule: 'Rule',
  short: 'Short form',
  secondary: 'Secondary source',
  other: 'Other',
});

function safeUrl(value) {
  const url = String(value || '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : null;
}

// A legal authority cited in the text. The citation reads and prints as its
// text; the node also records what kind of authority it is, whether it was
// confirmed against CourtListener (verified), and where (url).
export const LegalCitation = Node.create({
  name: 'legalCitation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      ...COMMON_ATTRIBUTES,
      text: { default: 'Citation' },
      citationType: { default: 'case' },
      verified: { default: false },
      url: { default: null, parseHTML: (element) => safeUrl(element.getAttribute('data-url')) },
      source: { default: null },
    };
  },
  parseHTML() {
    return [{
      tag: 'cite[data-legal-citation]',
      getAttrs: (element) => ({
        text: element.textContent || 'Citation',
        citationType: CITATION_TYPES[element.getAttribute('data-legal-citation')] ? element.getAttribute('data-legal-citation') : 'case',
        verified: element.getAttribute('data-verified') === 'true',
        url: safeUrl(element.getAttribute('data-url')),
        source: element.getAttribute('data-source') || null,
      }),
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { url, source, text, ...rest } = HTMLAttributes;
    return ['cite', mergeAttributes(rest, {
      'data-legal-citation': CITATION_TYPES[HTMLAttributes.citationType] ? HTMLAttributes.citationType : 'case',
      'data-verified': String(HTMLAttributes.verified === true),
      ...(safeUrl(url) ? { 'data-url': safeUrl(url) } : {}),
      ...(source ? { 'data-source': String(source) } : {}),
      contenteditable: 'false',
    }), text || 'Citation'];
  },
});

// A footnote: the reference mark in the text carries the note itself. Its
// number follows document order (lib/editor-footnotes.js renumbers after
// every change) and the note prints at the foot of the page the mark is on.
export const LegalFootnote = Node.create({
  name: 'legalFootnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { id: { default: null }, number: { default: 1 }, note: { default: '' } };
  },
  parseHTML() {
    return [{
      tag: 'sup[data-legal-footnote]',
      getAttrs: (element) => ({
        id: element.getAttribute('data-legal-footnote') || null,
        number: Number(element.textContent) || 1,
        note: element.getAttribute('data-note') || '',
      }),
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { note, number, ...rest } = HTMLAttributes;
    return ['sup', mergeAttributes(rest, {
      'data-legal-footnote': HTMLAttributes.id || '',
      'data-note': note || '',
      title: note || 'Footnote',
      contenteditable: 'false',
    }), String(number || 1)];
  },
});

// A picture in the document. The image itself is kept in this browser's
// IndexedDB (assetId) and resolved for display by the editor; `src` holds a
// data URL only for images small enough to carry inline (and for documents
// moved between devices). Width is a percentage of the text column.
export const IMAGE_ALIGNMENTS = Object.freeze(['left', 'center', 'right']);

export const DocumentImage = Node.create({
  name: 'documentImage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      ...COMMON_ATTRIBUTES,
      assetId: { default: null },
      src: { default: null },
      alt: { default: '' },
      width: { default: 100 },
      align: { default: 'center' },
    };
  },
  parseHTML() {
    return [{
      tag: 'figure[data-document-image]',
      getAttrs: (element) => {
        const image = element.querySelector('img');
        const src = image?.getAttribute('src') || '';
        return {
          assetId: element.getAttribute('data-asset-id') || null,
          src: /^data:image\//.test(src) ? src : null,
          alt: image?.getAttribute('alt') || '',
          width: finiteNumber(element.getAttribute('data-width')) || 100,
          align: IMAGE_ALIGNMENTS.includes(element.getAttribute('data-align')) ? element.getAttribute('data-align') : 'center',
        };
      },
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { assetId, src, alt, width, align, ...rest } = HTMLAttributes;
    const percent = Math.min(100, Math.max(5, finiteNumber(width) || 100));
    const safeSrc = /^(?:data:image\/(?:png|jpe?g|gif|webp);base64,|blob:)/.test(String(src || '')) ? src : '';
    return ['figure', mergeAttributes(rest, {
      'data-document-image': '',
      'data-align': IMAGE_ALIGNMENTS.includes(align) ? align : 'center',
      'data-width': String(percent),
      ...(assetId ? { 'data-asset-id': assetId } : {}),
    }), ['img', { src: safeSrc, alt: alt || '', style: `width:${percent}%` }]];
  },
});

// ------------------------------------------------------------------------
// Loading a Structure view edit back into the live document.
//
// Structure view edits the block projection (the legacy AST), which is then
// converted back into a document. Replacing the live document with that
// conversion wholesale would undo whatever changed in the live document in
// the meantime (another member's typing in a shared document) and would put
// every node through the projection, which does not keep everything a node
// carries. Instead the edit is merged, node by node, by id:
//
//   base   the document converted from the blocks before the edit,
//   target the document converted from the blocks after it,
//   live   the document the editor holds now.
//
// A node the edit did not change (the same in base and target) is taken
// from live; a node it changed or added is taken from target, in target's
// order; a node it removed stays removed. A node added to live since (not in
// base) keeps its place after the node it followed there; a node removed
// from live since, and not changed by the edit, stays removed. Containers
// whose children all carry ids are merged child by child; any other node
// is compared whole.

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const nodeId = (node) => node?.attrs?.id || null;
const hasIdentifiedChildren = (node) => Array.isArray(node?.content) && node.content.length > 0 && node.content.every((child) => nodeId(child));
const withoutContent = (node) => ({ ...node, content: undefined });

function mergeNodeLists(baseList = [], targetList = [], liveList = []) {
  const baseById = new Map(baseList.filter(nodeId).map((node) => [nodeId(node), node]));
  const liveById = new Map(liveList.filter(nodeId).map((node) => [nodeId(node), node]));
  const targetIds = new Set(targetList.map(nodeId).filter(Boolean));
  const result = [];
  targetList.forEach((target) => {
    const id = nodeId(target);
    const base = id ? baseById.get(id) : null;
    const live = id ? liveById.get(id) : null;
    if (!base) {
      // Added by the edit (or carries no id): as the edit made it.
      result.push(target);
      return;
    }
    if (stableJson(base) === stableJson(target)) {
      // Untouched by the edit: as it is now, or gone if removed since.
      if (live) result.push(live);
      return;
    }
    if (live && hasIdentifiedChildren(target) && hasIdentifiedChildren(base) && hasIdentifiedChildren(live)) {
      // Children changed: merge them; the node's own attributes come from
      // the edit if it changed them, otherwise from live.
      const own = stableJson(withoutContent(base)) === stableJson(withoutContent(target)) ? live : target;
      result.push({ ...own, content: mergeNodeLists(base.content, target.content, live.content) });
      return;
    }
    result.push(target);
  });
  // Nodes added to live since the edit began keep their place.
  liveList.forEach((live, index) => {
    const id = nodeId(live);
    if (!id || baseById.has(id) || targetIds.has(id)) return;
    let at = 0;
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      const found = result.findIndex((node) => nodeId(node) && nodeId(node) === nodeId(liveList[previous]));
      if (found !== -1) { at = found + 1; break; }
    }
    result.splice(at, 0, live);
  });
  return result;
}

export function mergeStructureEdit({ base, target, live }) {
  if (!live?.content || !base?.content) return target;
  return { ...target, content: mergeNodeLists(base.content, target.content, live.content) };
}

// Whether two documents hold the same content (ids, attributes, marks and
// text), whatever order their keys were written in.
export function sameDocument(left, right) {
  return stableJson({ ...left, schemaVersion: undefined }) === stableJson({ ...right, schemaVersion: undefined });
}
