// Paragraph formatting for the Home toolbar. Line spacing, alignment and
// indents are attributes of the paragraph or heading itself (the same ones
// the PDF importer records), so they save with the document, survive the
// Structure view round trip and print in the review render.

export const INDENT_STEP_PT = 36; // half an inch
const MAX_INDENT_PT = 288;
const ALIGNMENTS = new Set(['left', 'center', 'right', 'justify']);

// The textblocks the selection touches (the caret's own when collapsed).
export function selectedTextblocks(state) {
  const { from, to, $from } = state.selection;
  const blocks = [];
  state.doc.nodesBetween(from, Math.max(to, from + 1), (node, pos) => {
    if (node.isTextblock) {
      blocks.push({ node, pos });
      return false;
    }
    return true;
  });
  if (!blocks.length && $from.parent.isTextblock) blocks.push({ node: $from.parent, pos: $from.before() });
  return blocks.filter(({ node }) => node.type.spec.attrs || node.attrs);
}

function updateBlocks(editor, change) {
  const { state, view } = editor;
  const tr = state.tr;
  selectedTextblocks(state).forEach(({ node, pos }) => {
    const attrs = change(node);
    if (attrs) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  });
  if (!tr.docChanged) return false;
  view.dispatch(tr);
  view.focus();
  return true;
}

const hasAttr = (node, name) => Object.prototype.hasOwnProperty.call(node.type.spec.attrs || {}, name) || name in (node.attrs || {});

export function setLineSpacing(editor, value) {
  const number = Number(value);
  const spacing = Number.isFinite(number) && number > 0.5 && number < 5 ? number : null;
  return updateBlocks(editor, (node) => (hasAttr(node, 'lineSpacing') ? { lineSpacing: spacing } : null));
}

export function setAlignment(editor, value) {
  const align = ALIGNMENTS.has(value) && value !== 'left' ? value : null;
  return updateBlocks(editor, (node) => (hasAttr(node, 'textAlign') ? { textAlign: align } : null));
}

export function changeIndent(editor, direction) {
  return updateBlocks(editor, (node) => {
    if (!hasAttr(node, 'indent')) return null;
    const current = Number(node.attrs.indent) || 0;
    const next = Math.max(0, Math.min(MAX_INDENT_PT, current + direction * INDENT_STEP_PT));
    return next === current ? null : { indent: next || null };
  });
}

export function setFirstLineIndent(editor, points) {
  return updateBlocks(editor, (node) => (hasAttr(node, 'firstLineIndent') ? { firstLineIndent: points || null } : null));
}

const PX_PER_PT = 96 / 72;

// What the toolbar shows for the caret: the formatting as rendered (so an
// imported filing's Times 12pt reads as such even without marks), and the
// paragraph attributes and marks set on it.
export function readSelectionFormatting(editor) {
  const { state, view } = editor;
  const { $from } = state.selection;
  const parent = $from.parent;
  let element = null;
  try {
    // A selection that starts a line reads its first character, not the
    // paragraph around it (the paragraph has the default size).
    const probe = !state.selection.empty && $from.nodeAfter?.isText ? $from.pos + 1 : $from.pos;
    const domAt = view.domAtPos(probe);
    element = domAt.node.nodeType === 1 ? domAt.node : domAt.node.parentElement;
  } catch {
    element = null;
  }
  const style = element && typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
  const fontSizePx = style ? parseFloat(style.fontSize) : NaN;
  const lineHeightPx = style ? parseFloat(style.lineHeight) : NaN;
  let blockStyle = 'p';
  if (parent.type.name === 'heading') blockStyle = `h${parent.attrs.level}`;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'blockquote') blockStyle = 'blockquote';
  }
  const marks = {};
  ['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'link'].forEach((name) => { marks[name] = editor.isActive(name); });
  const ownSpacing = Number(parent.attrs?.lineSpacing);
  // A size set on the text (or waiting to be typed) wins over the measured one.
  const markedSize = String(editor.getAttributes('textStyle').fontSize || '');
  const markedPt = /pt$/.test(markedSize) ? parseFloat(markedSize) : /px$/.test(markedSize) ? parseFloat(markedSize) / PX_PER_PT : NaN;
  return {
    fontFamily: editor.getAttributes('textStyle').fontFamily || style?.fontFamily || '',
    fontSizePt: Number.isFinite(markedPt)
      ? Math.round(markedPt * 2) / 2
      : (Number.isFinite(fontSizePx) ? Math.round((fontSizePx / PX_PER_PT) * 2) / 2 : null),
    lineSpacing: Number.isFinite(ownSpacing) && ownSpacing > 0
      ? ownSpacing
      : (Number.isFinite(lineHeightPx) && Number.isFinite(fontSizePx) && fontSizePx ? Math.round((lineHeightPx / fontSizePx) * 100) / 100 : null),
    textAlign: parent.attrs?.textAlign || 'left',
    indent: Number(parent.attrs?.indent) || 0,
    blockStyle,
    marks,
  };
}

// Chooses the option closest to a measured value, e.g. line spacing 2.15
// shows as "Double".
export function nearestOption(options, value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return options.reduce((best, option) => (Math.abs(Number(option) - number) < Math.abs(Number(best) - number) ? option : best), options[0]);
}

// The first family in a CSS font-family list, unquoted.
export function primaryFontFamily(value) {
  return String(value || '').split(',')[0].replace(/["']/g, '').trim();
}
