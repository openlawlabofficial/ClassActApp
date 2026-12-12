// Everything "\" can jump to, read from the document itself: sections (in
// outline order, with their nesting), filing parts, headings, citations,
// footnotes, pictures, tables, fields and manual page breaks, each with the
// page it is on when pagination has measured the document.

import { Selection, NodeSelection, TextSelection } from '@tiptap/pm/state';

export const NAVIGATION_GROUPS = Object.freeze([
  'Go to',
  'Sections',
  'Filing parts',
  'Headings',
  'Citations',
  'Footnotes',
  'Pictures',
  'Tables',
  'Fields',
  'Pages',
]);

const PART_LABELS = Object.freeze({
  courtHeading: 'Court heading',
  captionBlock: 'Caption',
  titleBlock: 'Title',
  attorneyBlock: 'Attorney block',
  representationLine: 'Representation',
  closingBlock: 'Closing',
  signatureBlock: 'Signature',
  approvalBlock: 'Approval',
  certificateBlock: 'Certificate',
  orderBlock: 'Proposed order',
});

const snippet = (value, length = 70) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
};

function sectionTitle(node) {
  if (node.attrs.titleSource === 'heading') {
    const first = node.firstChild;
    if (['heading', 'paragraph'].includes(first?.type.name) && first.textContent.trim()) return first.textContent;
  }
  return node.attrs.title || 'Section';
}

function fieldValueText(node) {
  return node.textContent.replace(/\s+/g, ' ').trim();
}

// [{ id, group, label, detail, pos, depth, page, atom }] in document order
// within each group. pageAt(pos) gives the page a position is on, or null.
export function collectNavigationItems(doc, { pageAt = () => null } = {}) {
  const items = [];
  const push = (item) => items.push({ ...item, page: pageAt(item.pos) });
  doc.descendants((node, pos, parent) => {
    const type = node.type.name;
    if (type === 'classActSection' || type === 'legalStructure') {
      let depth = 0;
      const $pos = doc.resolve(pos);
      for (let level = $pos.depth; level > 0; level -= 1) {
        if (['classActSection', 'legalStructure'].includes($pos.node(level).type.name)) depth += 1;
      }
      push({ id: `section:${pos}`, group: 'Sections', label: snippet(type === 'legalStructure' ? node.attrs.title : sectionTitle(node)), detail: node.attrs.sectionKind ? node.attrs.sectionKind.replace(/-/g, ' ') : 'Section', pos, depth });
      return true;
    }
    if (PART_LABELS[type]) {
      const text = snippet(node.textContent, 60);
      push({ id: `part:${pos}`, group: 'Filing parts', label: PART_LABELS[type], detail: text, pos, depth: 0 });
      return true;
    }
    if (type === 'heading') {
      // A heading that titles its section is already listed as the section.
      const titlesSection = parent?.type.name === 'classActSection' && parent.attrs.titleSource === 'heading' && parent.firstChild === node;
      if (!titlesSection && node.textContent.trim()) {
        push({ id: `heading:${pos}`, group: 'Headings', label: snippet(node.textContent), detail: `Heading ${node.attrs.level}`, pos, depth: Math.max(0, (node.attrs.level || 1) - 1) });
      }
      return false;
    }
    if (type === 'legalCitation') {
      push({ id: `citation:${pos}`, group: 'Citations', label: snippet(node.attrs.text), detail: node.attrs.verified ? 'Verified' : 'Not verified', pos, depth: 0, atom: true });
      return false;
    }
    if (type === 'legalFootnote') {
      push({ id: `footnote:${pos}`, group: 'Footnotes', label: `Footnote ${node.attrs.number}`, detail: snippet(node.attrs.note) || 'Empty note', pos, depth: 0, atom: true });
      return false;
    }
    if (type === 'documentImage') {
      push({ id: `image:${pos}`, group: 'Pictures', label: snippet(node.attrs.alt) || 'Picture', detail: `${node.attrs.width || 100}% wide`, pos, depth: 0, atom: true });
      return false;
    }
    if (type === 'table') {
      push({ id: `table:${pos}`, group: 'Tables', label: snippet(node.firstChild?.textContent) || 'Table', detail: `${node.childCount} row${node.childCount === 1 ? '' : 's'}`, pos, depth: 0 });
      return false;
    }
    if (type === 'documentField') {
      const label = node.attrs.fieldLabel || node.attrs.fieldName || 'Field';
      push({ id: `field:${pos}`, group: 'Fields', label, detail: snippet(fieldValueText(node), 50) || 'Empty', pos, depth: 0 });
      return false;
    }
    if (type === 'classActBlock' && node.attrs.classActType === 'page-break') {
      push({ id: `break:${pos}`, group: 'Pages', label: 'Page break', detail: '', pos, depth: 0, atom: true });
      return false;
    }
    return true;
  });
  return items;
}

// Moves to the next or previous section or heading after the caret.
export function adjacentHeadingItem(items, from, direction) {
  const candidates = items.filter((item) => item.group === 'Sections' || item.group === 'Headings').sort((a, b) => a.pos - b.pos);
  if (direction > 0) return candidates.find((item) => item.pos > from) || null;
  return candidates.filter((item) => item.pos < from - 1).pop() || null;
}

// Fills the palette for a query: with nothing typed, the "Go to" actions
// and the outline; otherwise every item whose label or detail has each word.
export function filterNavigationItems(items, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((item) => {
    const haystack = `${item.label} ${item.detail || ''} ${item.group} ${item.page ? `page ${item.page} p${item.page}` : ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

// Puts the caret on an item: inside it for text, or the whole node for an
// atom (a citation, a picture).
export function selectionForItem(doc, item) {
  const pos = Math.max(0, Math.min(item.pos, doc.content.size));
  const node = doc.nodeAt(pos);
  if (item.atom && node && NodeSelection.isSelectable(node)) return NodeSelection.create(doc, pos);
  const inside = Math.min(pos + 1, doc.content.size);
  const selection = Selection.near(doc.resolve(inside), 1);
  return selection instanceof TextSelection || selection instanceof NodeSelection ? selection : Selection.near(doc.resolve(pos));
}
