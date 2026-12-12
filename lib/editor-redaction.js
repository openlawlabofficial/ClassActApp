// Review marks pending redactions in the draft and on the reviewed pages.
// Outputs replace the selected content with empty, opaque rectangles.
import { Mark, Node } from '@tiptap/core';

export const REDACTION_CHARACTER = '█';
export const ENHANCED_REDACTION_WIDTH = 48;

export const redactionMode = (mode) => mode === 'enhanced' ? 'enhanced' : 'layout';

function boxWidths(value) {
  return (Array.isArray(value) ? value : []).filter((width) => Number.isFinite(width) && width > 0 && width <= 2000);
}

function boxSpec(mode, widths) {
  const enhanced = mode === 'enhanced';
  const lines = enhanced ? [ENHANCED_REDACTION_WIDTH] : boxWidths(widths);
  const bars = (lines.length ? lines : [ENHANCED_REDACTION_WIDTH]).flatMap((width, index) => [
    ...(index ? [['br']] : []),
    ['span', { class: 'redaction__rectangle', style: `width:${width}px` }],
  ]);
  return ['span', {
    'data-redaction': 'applied',
    'data-redaction-box': redactionMode(mode),
    role: 'img',
    'aria-label': 'Redacted',
  }, ...bars];
}

export function readRedactionBox(element) {
  const mode = redactionMode(element.dataset.redactionBox);
  return {
    mode,
    widths: mode === 'layout' ? boxWidths(Array.from(element.querySelectorAll('.redaction__rectangle'), (bar) => parseFloat(bar.style.width))) : null,
  };
}

export function redactionBoxHtml({ mode, widths } = {}) {
  const [, attrs, ...children] = boxSpec(mode, widths);
  return `<span data-redaction="applied" data-redaction-box="${attrs['data-redaction-box']}" role="img" aria-label="Redacted">${children.map(([tag, props]) => tag === 'br' ? '<br>' : `<span class="redaction__rectangle" style="${props.style}"></span>`).join('')}</span>`;
}

export const RedactionBox = Node.create({
  name: 'redactionBox',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { mode: { default: 'layout' }, widths: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'span[data-redaction-box]', getAttrs: readRedactionBox, priority: 60 }];
  },
  renderHTML({ node }) {
    return boxSpec(node.attrs.mode, node.attrs.widths);
  },
  renderText() { return REDACTION_CHARACTER; },
});

export const Redaction = Mark.create({
  name: 'redaction',
  // Typing at either edge of a redaction is ordinary text.
  inclusive: false,
  addAttributes() {
    return {
      state: {
        default: 'marked',
        parseHTML: (element) => (element.getAttribute('data-redaction') === 'applied' ? 'applied' : 'marked'),
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-redaction]:not([data-redaction-box])' }];
  },
  renderHTML({ mark }) {
    const state = mark.attrs.state === 'applied' ? 'applied' : 'marked';
    return ['span', {
      'data-redaction': state,
      class: `redaction redaction--${state}`,
      title: state === 'applied' ? 'Redacted' : 'Redacted in Review: taken out of every export and filed copy',
    }, 0];
  },
});

const isRedaction = (mark) => (typeof mark.type === 'string' ? mark.type : mark.type?.name) === 'redaction';

// ---- copies of the words outside the text --------------------------------
//
// A block's words are also kept outside its text: Structure view stores a
// title taken from them, a section stores its heading as its title, an
// outline entry has a title of its own. Each redacted phrase is replaced
// wherever it appears in a node's attributes, and a block holding a
// redaction loses its stored title (it is taken from the redacted words
// again when it is next needed).

// Attributes that name or configure a node rather than hold its words.
const IDENTIFYING_KEYS = new Set(['id', 'classActType', 'fieldName', 'fieldType', 'fieldOptions', 'citationType', 'role', 'lineRole', 'tag',
  'textAlign', 'sectionKind', 'titleSource', 'kind', 'state', 'src', 'assetId', 'group', 'mode']);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A phrase must have three characters besides spaces to be looked for: a
// one-letter redaction would otherwise hit every title with that letter.
function phrasePattern(phrases) {
  const usable = [...new Set(phrases.map((phrase) => phrase.trim()).filter((phrase) => phrase.replace(/\s/gu, '').length >= 3))]
    .sort((a, b) => b.length - a.length);
  if (!usable.length) return null;
  return new RegExp(usable.map((phrase) => escapeRegExp(phrase).replace(/\s+/g, '\\s+')).join('|'), 'giu');
}

/** Attributes with every redacted phrase replaced by a fixed label, or null when none
 * of them held one. */
export function scrubAttributes(attrs, pattern) {
  if (!pattern || !attrs || typeof attrs !== 'object') return null;
  let changed = false;
  const visit = (value, key) => {
    if (typeof value === 'string') {
      if (IDENTIFYING_KEYS.has(key)) return value;
      pattern.lastIndex = 0;
      if (!pattern.test(value)) return value;
      changed = true;
      return value.replace(pattern, '[Redacted]');
    }
    if (Array.isArray(value)) return value.map((item) => visit(item, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, visit(item, name)]));
    return value;
  };
  const next = visit(attrs, '');
  return changed ? next : null;
}

function withoutStoredTitle(attrs) {
  const data = attrs?.classActData;
  if (!data || typeof data !== 'object' || !data.title) return attrs;
  return { ...attrs, classActData: { ...data, title: '' } };
}

// ---- the draft --------------------------------------------------------

/** The marked redactions in a ProseMirror document, as ranges; adjacent
 * pieces (a bold word inside a redaction) count once. */
export function redactionRanges(doc) {
  const ranges = [];
  doc.descendants((node, pos) => {
    if (!node.isInline) return true;
    const mark = node.marks.find(isRedaction);
    const box = node.type.name === 'redactionBox';
    if (!mark && !box) return node.type.name === 'documentField';
    const applied = box || mark.attrs.state === 'applied';
    const last = ranges[ranges.length - 1];
    if (!box && last && !last.box && last.to === pos && last.applied === applied) last.to = pos + node.nodeSize;
    else ranges.push({ from: pos, to: pos + node.nodeSize, applied, box });
    return node.type.name === 'documentField';
  });
  return ranges;
}

// One replacement transaction keeps the existing Review undo flow.
export function applyRedactionsTransaction(state, options) {
  const { document, changed } = redactDocumentJson(state.doc.toJSON(), options);
  if (!changed) return null;
  const replacement = state.schema.nodeFromJSON(document);
  replacement.check();
  return state.tr.replaceWith(0, state.doc.content.size, replacement.content);
}

// ---- redacting on the Review pages ---------------------------------------
//
// The Review render is a copy of the draft's pages, and every paragraph on
// it carries its draft node's id (data-id). A paragraph is read as a row of
// places: each character, and each citation, footnote mark or line break
// as one place with no text of its own (OBJECT). Read so, a paragraph on
// the pages and the same paragraph in the draft line up place for place,
// so a passage chosen on the pages is found in the draft by its
// paragraph's id and its first and last place.
//
// Words added with Track changes are not places: they are not in the draft
// until Redraft makes them. Words a tracked change deletes still are. Text
// already taken out reads as one object per replacement in both copies.

const OBJECT = '\uFFFC';
const OBJECT_ELEMENTS = 'cite, sup[data-legal-footnote], br, [data-redaction-box]';
// Drawn around the text by the render, or not text at all.
const NOT_TEXT = 'ins.track-change, .review-document__header, .review-document__footer, .review-document__gutter, .document-footnotes, .document-line-gutter, .document-image__controls, figure, img, [data-structural-element]';

/** A draft paragraph's text, read place by place as the Review pages show
 * it, with the document position of each place. */
export function textblockPlaces(node, pos) {
  let text = '';
  const positions = [];
  node.descendants((child, offset) => {
    const at = pos + 1 + offset;
    if (child.isText) {
      for (let index = 0; index < child.text.length; index += 1) positions.push(at + index);
      text += child.text;
      return false;
    }
    if (child.isInline && child.isLeaf) {
      positions.push(at);
      text += OBJECT;
      return false;
    }
    // A field: its text is the paragraph's.
    return true;
  });
  return { text, positions };
}

// The same paragraph on the pages: its places, each a text node and offset
// or an element. `owns(element)` says whether an element is a paragraph of
// its own (a paragraph in a table cell inside this block), read separately.
function pagePlaces(block, owns) {
  let text = '';
  const places = [];
  const visit = (parent) => {
    parent.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        for (let offset = 0; offset < child.length; offset += 1) places.push({ node: child, offset });
        text += child.data;
        return;
      }
      if (child.nodeType !== 1 || child.matches(NOT_TEXT) || owns(child)) return;
      if (child.matches(OBJECT_ELEMENTS)) {
        places.push({ element: child });
        text += OBJECT;
        return;
      }
      visit(child);
    });
  };
  visit(block);
  return { text, places };
}

const ownsWith = (isTextblockId) => (element) => Boolean(element.dataset?.id) && isTextblockId(element.dataset.id);

function pageBlocks(root, owns) {
  return Array.from(root.querySelectorAll('[data-id]')).filter(owns);
}

/**
 * The passages a selection on the Review pages covers, one per paragraph:
 * [{ id, text, from, to }], `text` being the paragraph read place by place
 * and [from, to) the places chosen. A citation or footnote mark the
 * selection reaches into is chosen whole. Page furniture (headers,
 * footers, line numbers, the notes at the foot of a page) is never chosen.
 * `isTextblockId(id)` says whether a data-id names a draft paragraph.
 */
export function pageSelectionSpans(root, range, isTextblockId) {
  const owns = ownsWith(isTextblockId);
  const spans = [];
  pageBlocks(root, owns).forEach((block) => {
    if (!range.intersectsNode(block)) return;
    const { text, places } = pagePlaces(block, owns);
    let from = -1;
    let to = -1;
    let node = null;
    let touches = false;
    places.forEach((place, index) => {
      if (place.node && place.node !== node) {
        node = place.node;
        touches = range.intersectsNode(node);
      }
      const chosen = place.node
        ? touches && range.comparePoint(place.node, place.offset) >= 0 && range.comparePoint(place.node, place.offset + 1) <= 0
        : !place.element.matches('sup[data-legal-footnote]') && range.intersectsNode(place.element);
      if (!chosen) return;
      if (from < 0) from = index;
      to = index + 1;
    });
    if (from >= 0 && text.slice(from, to).trim()) spans.push({ id: block.dataset.id, text, from, to });
  });
  return spans;
}

// The pieces of the pages the spans choose, in document order: text split
// so each piece is wholly chosen, and citations, footnote marks and line
// breaks whole. Null for a span whose paragraph reads differently here (a
// copy of the pages made before a change), which is left alone.
function chosenPieces(root, spans, owns) {
  const blocks = new Map(pageBlocks(root, owns).map((block) => [block.dataset.id, block]));
  return spans.map((span) => {
    const block = blocks.get(span.id);
    if (!block) return null;
    const { text, places } = pagePlaces(block, owns);
    if (text !== span.text) return null;
    const ranges = new Map();
    const pieces = [];
    places.slice(span.from, span.to).forEach((place) => {
      if (place.element) {
        pieces.push(place.element);
        return;
      }
      const range = ranges.get(place.node);
      if (range) range.end = place.offset + 1;
      else {
        const entry = { node: place.node, start: place.offset, end: place.offset + 1 };
        ranges.set(place.node, entry);
        pieces.push(entry);
      }
    });
    return {
      block,
      pieces: pieces.map((piece) => {
        if (!piece.node) return piece;
        let target = piece.node;
        if (piece.end < target.length) target.splitText(piece.end);
        if (piece.start > 0) target = target.splitText(piece.start);
        return target;
      }),
    };
  });
}

const insideRedaction = (piece, state = '') => Boolean((piece.nodeType === 1 ? piece : piece.parentElement)?.closest(state ? `[data-redaction="${state}"]` : '[data-redaction]'));

/**
 * Whether every place the spans choose on the pages is redacted already
 * (`all`), and whether any of it is only marked, not yet taken out
 * (`marked`). Read on a copy: the text is split where the spans begin and
 * end.
 */
export function pageRedactionState(root, spans, isTextblockId) {
  const owns = ownsWith(isTextblockId);
  const copy = root.cloneNode(true);
  const pieces = chosenPieces(copy, spans, owns).filter(Boolean).flatMap((entry) => entry.pieces)
    .filter((piece) => piece.nodeType === 3 ? piece.data.trim() : !piece.matches('sup[data-legal-footnote]'));
  return {
    all: pieces.length > 0 && pieces.every((piece) => insideRedaction(piece)),
    marked: pieces.some((piece) => insideRedaction(piece, 'marked')),
  };
}

function redactionSpan(doc) {
  const span = doc.createElement('span');
  span.setAttribute('data-redaction', 'marked');
  span.className = 'redaction redaction--marked';
  span.title = 'Redacted: taken out of every export and filed copy';
  return span;
}

// An element whose every piece is chosen is redacted whole (a bold word
// becomes one redaction, not a redaction inside the bold), up to the
// paragraph, another paragraph or a redaction.
function lift(pieces, block) {
  const chosen = new Set(pieces);
  let grew = true;
  while (grew) {
    grew = false;
    for (const piece of [...chosen]) {
      const parent = piece.parentElement;
      if (!parent || parent === block || !block.contains(parent) || chosen.has(parent)) continue;
      if (parent.matches('[data-id], [data-redaction], ins, del') || parent.querySelector('[data-redaction]')) continue;
      const children = Array.from(parent.childNodes).filter((child) => child.nodeType !== 3 || child.length);
      if (!children.every((child) => chosen.has(child))) continue;
      children.forEach((child) => chosen.delete(child));
      chosen.add(parent);
      grew = true;
    }
  }
  return [...chosen].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
}

// Wraps each piece in a redaction; neighbours share one.
function wrapPieces(pieces) {
  let changed = 0;
  let last = null;
  pieces.forEach((piece) => {
    if (insideRedaction(piece)) {
      last = null;
      return;
    }
    changed += 1;
    if (last && last.nextSibling === piece) {
      last.appendChild(piece);
      return;
    }
    const span = redactionSpan(piece.ownerDocument);
    piece.replaceWith(span);
    span.appendChild(piece);
    last = span;
  });
  return changed;
}

// The text and objects inside an element, as pieces.
function leaves(element) {
  const found = [];
  const visit = (parent) => parent.childNodes.forEach((child) => {
    if (child.nodeType === 3) {
      if (child.length) found.push(child);
    } else if (child.nodeType === 1) {
      if (child.matches(OBJECT_ELEMENTS)) found.push(child);
      else visit(child);
    }
  });
  visit(element);
  return found;
}

// Takes the redaction off each piece that is only marked; the rest of each
// redaction stays.
function unwrapPieces(pieces) {
  const freed = new Map();
  pieces.forEach((piece) => {
    const span = piece.parentElement?.closest('[data-redaction="marked"]');
    if (!span) return;
    if (!freed.has(span)) freed.set(span, new Set());
    freed.get(span).add(piece);
  });
  let changed = 0;
  freed.forEach((chosen, span) => {
    const kept = leaves(span).filter((leaf) => !chosen.has(leaf));
    changed += chosen.size;
    span.replaceWith(...span.childNodes);
    wrapPieces(kept);
  });
  return changed;
}

/**
 * Marks the places the spans choose on rendered pages for redaction (`on`),
 * or takes the mark off them; text already taken out stays as it is.
 * Works on the live Review pages and on stored copies of them alike.
 * Returns how many pieces changed.
 */
export function setPageRedaction(root, spans, on, isTextblockId) {
  const owns = ownsWith(isTextblockId);
  let changed = 0;
  chosenPieces(root, spans, owns).forEach((entry) => {
    if (!entry) return;
    const pieces = entry.pieces.filter((piece) => piece.nodeType === 3
      ? piece.length : !piece.matches('sup[data-legal-footnote]'));
    changed += on ? wrapPieces(lift(pieces, entry.block)) : unwrapPieces(pieces);
  });
  if (changed) {
    // Redactions side by side are one.
    root.querySelectorAll('[data-redaction="marked"]').forEach((span) => {
      while (root.contains(span) && span.nextSibling?.nodeType === 1 && span.nextSibling.matches('[data-redaction="marked"]')) {
        const next = span.nextSibling;
        span.append(...next.childNodes);
        next.remove();
      }
    });
    root.normalize();
  }
  return changed;
}

/** A tracked change inside a redaction about to be taken out goes with its
 * words: an insertion is dropped, a deletion is no longer a change. */
export function dropChangesInRedactions(root) {
  root.querySelectorAll('[data-redaction="marked"] ins.track-change').forEach((element) => element.remove());
  root.querySelectorAll('[data-redaction="marked"] del.track-change').forEach((element) => element.replaceWith(...element.childNodes));
  root.normalize();
}

// Where the paragraph has changed since the pages were made, the passage is
// found again by the words around it, only when that match is unique.
function locateSpan(span, current) {
  if (current === span.text) return span.from;
  const before = span.text.slice(Math.max(0, span.from - 24), span.from);
  const needle = before + span.text.slice(span.from, span.to) + span.text.slice(span.to, span.to + 24);
  const first = current.indexOf(needle);
  if (first === -1 || current.indexOf(needle, first + 1) !== -1) return -1;
  return first + before.length;
}

/**
 * The draft ranges of passages chosen on the Review pages. Returns
 * { ranges: [{ from, to }], missed: [paragraph ids] }: a passage is missed
 * when its paragraph is gone from the draft, or has changed so that the
 * passage cannot be found again.
 */
export function planPageRedaction(doc, spans) {
  const textblocks = new Map();
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.attrs?.id) textblocks.set(node.attrs.id, { node, pos });
    return true;
  });
  const ranges = [];
  const missed = [];
  spans.forEach((span) => {
    const target = textblocks.get(span.id);
    if (!target) {
      missed.push(span.id);
      return;
    }
    const { text, positions } = textblockPlaces(target.node, target.pos);
    const from = locateSpan(span, text);
    const length = span.to - span.from;
    if (from < 0 || from + length > positions.length) {
      missed.push(span.id);
      return;
    }
    ranges.push({ from: positions[from], to: positions[from + length - 1] + 1 });
  });
  return { ranges, missed };
}

/** A transaction marking the ranges of the draft for redaction (`on`), or
 * taking the mark off them, or null when nothing changes. Text already
 * taken out stays as it is, and a field is never marked as a whole, only
 * the words chosen inside it. */
export function setRedactionTransaction(state, ranges, on) {
  const type = state.schema.marks.redaction;
  const applied = (node) => node.type.name === 'redactionBox' || node.marks.some((mark) => mark.type === type && mark.attrs.state === 'applied');
  const pieces = [];
  ranges.forEach(({ from, to }) => {
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isInline || !(node.isText || node.isLeaf)) return true;
      if (applied(node) || node.type.name === 'legalFootnote') return false;
      const start = Math.max(pos, from);
      const end = Math.min(pos + node.nodeSize, to);
      if (start < end) pieces.push({ start, end });
      return false;
    });
  });
  if (!pieces.length) return null;
  const tr = state.tr;
  pieces.forEach(({ start, end }) => {
    if (on) tr.addMark(start, end, type.create({ state: 'marked' }));
    else tr.removeMark(start, end, type);
  });
  return tr.docChanged ? tr : null;
}

// ---- outputs ----------------------------------------------------------

const hasOwnRedaction = (node) => node?.marks?.some(isRedaction);
const draftText = (node) => node.type === 'text' ? node.text
  : node.type === 'legalCitation' ? node.attrs?.text || ''
    : node.type === 'hardBreak' ? ' ' : (node.content || []).map(draftText).join('');

// A field affected by redaction becomes ordinary inline content. Its
// name, options and other hidden attributes may duplicate its value.
function inlineChildren(node) {
  return (node.content || []).flatMap((child) => {
    if (child.type !== 'documentField') return [child];
    const mark = hasOwnRedaction(child) ? child.marks.find(isRedaction) : null;
    if (mark) return (child.content || []).map((part) => ({ ...part, marks: [mark] }));
    return child.content?.some(hasOwnRedaction) ? child.content : [child];
  });
}

export function redactDocumentJson(documentJson, { mode = 'layout', widthsByBlock = new Map() } = {}) {
  const phrases = [];
  let count = 0;
  let changed = false;
  const replace = (node) => {
    const next = { ...node };
    if (!node.content) return next;
    const widths = widthsByBlock.get(node.attrs?.id) || [];
    let run = [];
    let index = 0;
    const content = [];
    const flush = () => {
      if (!run.length) return;
      phrases.push(run.map(draftText).join(''));
      content.push({ type: 'redactionBox', attrs: { mode, widths: mode === 'layout' ? widths[index] || null : null } });
      index += 1;
      count += 1;
      changed = true;
      run = [];
    };
    inlineChildren(node).forEach((child) => {
      if (hasOwnRedaction(child) && child.type !== 'legalFootnote') {
        run.push(child);
        return;
      }
      flush();
      if (child.type === 'redactionBox') count += 1;
      if (hasOwnRedaction(child)) {
        changed = true;
        content.push({ ...child, marks: child.marks.filter((mark) => !isRedaction(mark)) });
      } else content.push(replace(child));
    });
    flush();
    next.content = content;
    if (index) next.attrs = withoutStoredTitle(next.attrs);
    return next;
  };
  const document = replace(documentJson);
  const pattern = phrasePattern(phrases);
  const scrub = (node) => {
    const attrs = scrubAttributes(node.attrs, pattern);
    if (attrs) node.attrs = attrs;
    if (node.marks) node.marks = node.marks.map((mark) => {
      const attrs = scrubAttributes(mark.attrs, pattern);
      return attrs ? { ...mark, attrs } : mark;
    });
    node.content?.forEach(scrub);
  };
  scrub(document);
  return { document, count, changed, phrases };
}

export function hasRedactions(node) {
  return Boolean(node && (node.type === 'redactionBox' || hasOwnRedaction(node) || node.content?.some(hasRedactions)));
}

// Read marked leaves in document order, grouping adjacent text across
// formatting wrappers. Paragraph boundaries and footnote references
// delimit runs. Explicit line breaks inside a run have no text payload.
function renderedRuns(root) {
  const runs = [];
  const blocks = 'p, h1, h2, h3, h4, h5, h6, pre, [data-split-line-segment]';
  let run = null;
  const visit = (node, block = root, redaction = false) => {
    if (node.nodeType === 3 && !node.length) return;
    if (node.nodeType === 3 || node.tagName === 'BR') {
      if (!redaction) {
        if (node.nodeType === 1 || node.length) run = null;
        return;
      }
      if (!run || run.block !== block) runs.push(run = { block, leaves: [] });
      run.leaves.push(node);
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.matches('sup[data-legal-footnote], [data-redaction-box], img, figure, ins.track-change')) {
      // A tracked insertion is absent from the Review snapshot.
      if (!node.matches('ins.track-change')) run = null;
      return;
    }
    if (node.matches(blocks)) {
      block = node;
      run = null;
    }
    if (node.hasAttribute('data-redaction')) redaction = true;
    node.childNodes.forEach((child) => visit(child, block, redaction));
    if (node === block) run = null;
  };
  visit(root);
  return runs;
}

function runWidths(range, leaves) {
  const lines = [];
  let line;
  leaves.forEach((leaf) => {
    if (leaf.nodeType === 1) {
      line = null;
      return;
    }
    range.selectNodeContents(leaf);
    const rects = leaf.parentElement.matches('.redaction__word')
      ? leaf.parentElement.getClientRects() : range.getClientRects();
    Array.from(rects).forEach((rect) => {
      if (!rect.width || !rect.height) return;
      if (!line || rect.top >= line.bottom - 2 || rect.bottom <= line.top + 2) {
        lines.push(line = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
      } else {
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
      }
    });
  });
  return lines.map((line) => Math.round((line.right - line.left) * 100) / 100);
}

function setBoundary(range, leaf, start) {
  if (leaf.nodeType === 3) {
    if (start) range.setStart(leaf, 0);
    else range.setEnd(leaf, leaf.length);
  } else if (start) range.setStartBefore(leaf);
  else range.setEndAfter(leaf);
}

// Measure before changing the DOM. A layout-preserving passage gets one
// rectangle per occupied line. Enhanced redaction uses a fixed rectangle
// and leaves no line fragments or measurement values.
export function redactRenderedPages(root, { mode = 'layout' } = {}) {
  const sourceWrappers = [...root.querySelectorAll('[data-redaction]:not([data-redaction-box])')];
  const phrases = [];
  const widthsByBlock = new Map();
  if (!sourceWrappers.length) return { count: 0, phrases, widthsByBlock };
  dropChangesInRedactions(root);
  const range = root.ownerDocument.createRange();
  const plans = renderedRuns(root).map(({ block, leaves }) => {
    const widths = mode === 'layout' ? runWidths(range, leaves) : null;
    const id = block.dataset.id;
    if (id) {
      if (!widthsByBlock.has(id)) widthsByBlock.set(id, []);
      widthsByBlock.get(id).push(widths);
    }
    phrases.push(leaves.map((leaf) => leaf.nodeType === 3 ? leaf.data : ' ').join(''));
    const replacement = root.ownerDocument.createElement('template');
    replacement.innerHTML = redactionBoxHtml({ mode, widths });
    return { block, leaves, fragment: replacement.content };
  });
  plans.reverse().forEach(({ block, leaves, fragment }) => {
    // Record surviving wrappers so empty styled spans/links from the
    // selected passage cannot contribute layout or carry a payload.
    const wrappers = new Set();
    leaves.forEach((leaf) => {
      for (let node = leaf.parentElement; node && node !== block; node = node.parentElement) wrappers.add(node);
    });
    setBoundary(range, leaves[0], true);
    setBoundary(range, leaves.at(-1), false);
    range.deleteContents();
    range.insertNode(fragment);
    [...wrappers].reverse().forEach((wrapper) => {
      if (wrapper.textContent || wrapper.querySelector('img, sup[data-legal-footnote]')) return;
      wrapper.replaceWith(...wrapper.childNodes);
    });
  });
  sourceWrappers.forEach((wrapper) => wrapper.replaceWith(...wrapper.childNodes));
  root.normalize();
  return { count: plans.length, phrases, widthsByBlock };
}
