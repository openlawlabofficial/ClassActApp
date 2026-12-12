import { TableMap } from '@tiptap/pm/tables';
import { NodeSelection } from '@tiptap/pm/state';
import { positionPopover } from './ui/popover.js';
import { CSS_PIXELS_PER_INCH } from './document-pagination.js';
import { changeIndent, selectedTextblocks, setAlignment, setLineSpacing } from './editor-formatting.js';
import { NODE_CATALOG, buildTable } from './node-catalog.js';
import { hydrateIcons } from './ribbon-icons.js';

const TITLE_SIZES = { title: '26pt', subtitle: '16pt' };
const TABLE_STYLES = {
  plain: () => false,
  header: ({ top }) => top === 0,
  column: ({ left }) => left === 0,
  both: ({ top, left }) => top === 0 || left === 0,
};
const WORDS = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
const LIMITS = { min: 25, max: 200 };

// Colours a filing can reasonably use. The first of each list is what the
// split button applies until another is chosen.
export const HIGHLIGHT_COLOURS = Object.freeze([
  ['#fff100', 'Yellow'], ['#b1ef99', 'Green'], ['#a6e3ff', 'Turquoise'], ['#ffc0dc', 'Pink'], ['#d9c2ff', 'Violet'], ['#d0d0d0', 'Grey'],
]);
export const FONT_COLOURS = Object.freeze([
  ['#b10e1c', 'Red'], ['#242424', 'Black'], ['#185abd', 'Blue'], ['#107c41', 'Green'], ['#8a4b08', 'Brown'], ['#6b6b6b', 'Grey'],
]);
// Characters legal writing needs that a keyboard does not offer.
export const RIBBON_SYMBOLS = Object.freeze([
  ['§', 'Section'], ['§§', 'Sections'], ['¶', 'Paragraph'], ['¶¶', 'Paragraphs'], ['—', 'Em dash'], ['–', 'En dash'], ['…', 'Ellipsis'], ['•', 'Bullet'],
  ['“', 'Left double quote'], ['”', 'Right double quote'], ['‘', 'Left single quote'], ['’', 'Right single quote / apostrophe'], ['©', 'Copyright'], ['®', 'Registered'], ['™', 'Trade mark'], ['°', 'Degree'],
  ['±', 'Plus or minus'], ['×', 'Multiplication'], ['÷', 'Division'], ['≈', 'Approximately'], ['≠', 'Not equal'], ['≤', 'Less or equal'], ['≥', 'Greater or equal'], ['½', 'One half'],
  ['¼', 'One quarter'], ['¾', 'Three quarters'], ['†', 'Dagger'], ['‡', 'Double dagger'], ['€', 'Euro'], ['£', 'Pound'], ['¢', 'Cent'], [' ', 'Non-breaking space'],
]);
const TABLE_GRID = { rows: 8, cols: 8 };
// Character formatting the format painter copies; links and citations stay put.
const PAINTED_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'textStyle', 'code']);

function presetSize(node, marks = []) {
  const size = (items) => items.find((mark) => mark.type.name === 'textStyle')?.attrs.fontSize;
  if (!node.content.size) return size(marks);
  const sizes = new Set();
  node.forEach((child) => { if (child.isText) sizes.add(size(child.marks)); });
  return sizes.size === 1 ? sizes.values().next().value : null;
}

export function ribbonParagraphStyle(editor, blockStyle) {
  const { selection, storedMarks } = editor.state;
  if (blockStyle !== 'p' || selection.$from.parent.type.name !== 'paragraph') return blockStyle;
  const size = presetSize(selection.$from.parent, selection.empty ? (storedMarks || selection.$from.marks()) : []);
  return Object.keys(TITLE_SIZES).find((style) => size === TITLE_SIZES[style]) || blockStyle;
}

export function applyDocumentParagraphStyle(editor, style) {
  const inQuote = editor.isActive('blockquote');
  const chain = editor.chain().focus();
  if (style === 'blockquote') return inQuote || chain.setParagraph().wrapIn('blockquote').run();

  const size = TITLE_SIZES[style];
  if (!size && style !== 'p' && !/^h[1-6]$/.test(style)) return false;

  // Keep the existing paragraph and heading commands. Presets use the
  // textStyle mark, so they also survive export and the Structure round trip.
  if (style === 'p' || size) {
    chain.setParagraph();
    if (inQuote) chain.lift('blockquote');
  } else {
    chain.setHeading({ level: Number(style.slice(1)) });
  }

  chain.command(({ state, tr }) => {
    const markType = state.schema.marks.textStyle;
    for (const { node, pos } of selectedTextblocks(state)) {
      if (!['heading', 'paragraph'].includes(node.type.name)) continue;
      const { selection, storedMarks } = state;
      const currentMarks = selection.empty ? (storedMarks || selection.$from.marks()) : [];
      if (!size && !Object.values(TITLE_SIZES).includes(presetSize(node, currentMarks))) continue;

      const update = (marks, from, to) => {
        const current = markType.isInSet(marks);
        const attrs = { ...current?.attrs, fontSize: size || null };
        const next = Object.values(attrs).some(Boolean) ? markType.create(attrs) : null;
        if (from === to) {
          if (current) tr.removeStoredMark(current);
          if (next) tr.addStoredMark(next);
        } else {
          if (current) tr.removeMark(from, to, current);
          if (next) tr.addMark(from, to, next);
        }
      };
      if (node.content.size) {
        node.forEach((child, offset) => {
          if (child.isText) update(child.marks, pos + offset + 1, pos + offset + child.nodeSize + 1);
        });
      } else if (selection.empty && selection.from === pos + 1) {
        update(currentMarks, selection.from, selection.to);
      }
    }
    return true;
  });
  return chain.run();
}

function selectedTable(selection) {
  if (selection.node?.type.name === 'table') return { node: selection.node, pos: selection.from };
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'table') return { node, pos: $from.before(depth) };
  }
  return null;
}

function tableCells({ node, pos }) {
  const { map, width } = TableMap.get(node);
  const cells = new Map();
  map.forEach((offset, index) => {
    if (!offset || cells.has(offset)) return;
    cells.set(offset, {
      top: Math.floor(index / width),
      left: index % width,
      pos: pos + offset + 1,
      node: node.nodeAt(offset),
    });
  });
  return Array.from(cells.values());
}

function applyTableStyle(editor, style) {
  const table = selectedTable(editor.state.selection);
  if (!table) return;
  const { schema, tr } = editor.state;
  for (const cell of tableCells(table)) {
    const type = TABLE_STYLES[style](cell) ? schema.nodes.tableHeader : schema.nodes.tableCell;
    if (cell.node.type !== type) tr.setNodeMarkup(cell.pos, type, cell.node.attrs);
  }
  if (tr.docChanged) editor.view.dispatch(tr);
  editor.commands.focus();
}

const CASES = {
  lower: (text) => text.toLocaleLowerCase(),
  upper: (text) => text.toLocaleUpperCase(),
  title: (text) => text.toLocaleLowerCase().replace(/(^|[\s(“"‘'\-/])(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase()),
  sentence: (text) => text.toLocaleLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, before, letter) => before + letter.toLocaleUpperCase()),
  toggle: (text) => Array.from(text, (character) => {
    const upper = character.toLocaleUpperCase();
    return character === upper ? character.toLocaleLowerCase() : upper;
  }).join(''),
};

/**
 * Changes the case of the selected text, keeping its formatting. The
 * selection is read as one run of text, so Sentence case and Capitalise
 * Each Word see words that cross formatting.
 */
export function changeCase(state, dispatch, mode) {
  const transform = CASES[mode];
  const { from, to, empty } = state.selection;
  if (!transform || empty) return false;
  const pieces = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    if (end > start) pieces.push({ start, end, marks: node.marks, text: node.text.slice(start - pos, end - pos) });
    return false;
  });
  if (!pieces.length) return false;
  const joined = pieces.map((piece) => piece.text).join('');
  const changed = transform(joined);
  // Split back by the pieces' lengths; a letter whose case changes its
  // length (ß) means changing piece by piece instead.
  let cursor = 0;
  const results = changed.length === joined.length
    ? pieces.map((piece) => changed.slice(cursor, (cursor += piece.text.length)))
    : pieces.map((piece) => transform(piece.text));
  const tr = state.tr;
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index];
    if (results[index] !== piece.text) tr.replaceWith(piece.start, piece.end, state.schema.text(results[index], piece.marks));
  }
  if (!tr.docChanged) return false;
  dispatch?.(tr);
  return true;
}

/** Words, characters and paragraphs of a document, as Word counts them. */
export function countDocument(doc) {
  const text = doc.textBetween(0, doc.content.size, '\n', (node) => node.attrs.text || node.attrs.note || ' ');
  let paragraphs = 0;
  doc.descendants((node) => {
    if (node.isTextblock && node.textContent.trim()) paragraphs += 1;
  });
  return {
    words: (text.match(WORDS) || []).length,
    characters: text.replace(/\n/g, '').length,
    charactersNoSpaces: text.replace(/\s/g, '').length,
    paragraphs,
  };
}

// Groups of the catalog the other tabs already offer.
const STANDARD_GROUPS = new Set(['Text', 'Lists and tables', 'Notes, citations and pictures', 'Page']);
const CATALOG_ICONS = {
  section: 'section', 'section-introduction': 'section', 'section-facts': 'section', 'section-standard': 'section',
  'section-argument': 'section', 'section-relief': 'section', 'section-conclusion': 'section', motion: 'outline',
  'court-heading': 'court', caption: 'caption', title: 'docTitle', attorney: 'attorney', representation: 'people',
  closing: 'closing', signature: 'signature', approval: 'approval', 'certificate-service': 'certificate',
  'certificate-conference': 'certificate', 'proposed-order': 'order', 'participant-list': 'people',
  'data-block': 'database', placeholder: 'placeholder',
};

function buildSpecialPanel(panel) {
  const groups = new Map();
  for (const entry of NODE_CATALOG) {
    if (STANDARD_GROUPS.has(entry.group)) continue;
    if (!groups.has(entry.group)) groups.set(entry.group, []);
    groups.get(entry.group).push(entry);
  }
  for (const [name, entries] of groups) {
    const group = document.createElement('div');
    group.className = 'document-ribbon__group document-ribbon__group--catalog';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    const stack = document.createElement('div');
    stack.className = 'document-ribbon__stack';
    for (const entry of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rb';
      button.dataset.insertNode = entry.id;
      button.title = entry.description;
      button.innerHTML = `<i data-icon="${CATALOG_ICONS[entry.id] || 'placeholder'}"></i><span class="rb__label"></span>`;
      button.querySelector('.rb__label').textContent = entry.label;
      stack.append(button);
    }
    const label = document.createElement('span');
    label.className = 'document-ribbon__group-label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = name;
    group.append(stack, label);
    panel.append(group);
  }
}

function fillRuler(ruler, inches, axis) {
  const ticks = [];
  for (let inch = 1; inch < inches; inch += 1) {
    const label = document.createElement('span');
    label.style[axis] = `${(inch / inches) * 100}%`;
    label.textContent = inch;
    ticks.push(label);
  }
  ruler.replaceChildren(...ticks);
}

const VIEW_NAMES = { document: 'Document view', structure: 'Structure view' };

/**
 * The ribbon over both editor views.
 *
 * getEditor() returns the Tiptap editor while Document view is showing, or
 * null; actions[name](editor) runs app commands (editor is null in
 * Structure view for actions that work there).
 */
export function createDocumentRibbon({ canvas, getEditor, getEditorUi, getPageInfo, onTabChange, actions, setStatus }) {
  const ribbon = document.getElementById('document-ribbon');
  const writingSpace = ribbon.closest('.draft-writing-space');
  const tabs = Array.from(ribbon.querySelectorAll('[data-ribbon-tab]'));
  const panels = Array.from(ribbon.querySelectorAll('[data-ribbon-panel]'));
  const panelContainer = document.getElementById('document-ribbon-panels');
  const collapse = document.getElementById('draft-ribbon-toggle');
  const viewNote = ribbon.querySelector('[data-ribbon-view-note]');
  const status = canvas.nextElementSibling;
  const pages = status.querySelector('[data-document-pages]');
  const words = status.querySelector('[data-document-words]');
  const mode = status.querySelector('[data-document-mode]');
  const zoomOutput = status.querySelector('[data-document-zoom]');
  const slider = status.querySelector('input[type="range"]');
  const rulers = Array.from(canvas.querySelectorAll('.document-ruler'));
  const styleSelect = document.getElementById('draft-paragraph-style');
  const spacing = ribbon.querySelector('[data-ribbon-value="spacing"]');
  const spelling = ribbon.querySelector('[data-ribbon-value="spelling"]');
  const contextTabs = tabs.filter((button) => button.dataset.ribbonContext);
  const presetOptions = Object.keys(TITLE_SIZES).map((style) => new Option(style === 'title' ? 'Title' : 'Subtitle', style));
  const menus = {
    highlight: document.getElementById('ribbon-menu-highlight'),
    color: document.getElementById('ribbon-menu-color'),
    table: document.getElementById('ribbon-menu-table'),
    symbol: document.getElementById('ribbon-menu-symbol'),
    words: document.getElementById('ribbon-menu-words'),
    case: document.getElementById('ribbon-menu-case'),
  };

  let activeTab = 'home';
  let view = 'document';
  let zoom = null; // Fit page width until the user selects a fixed zoom.
  let fitPercent = 100;
  let rulerGeometry;
  let countedDoc;
  let currentContext = '';
  let pendingContext = '';
  let painter = null; // { marks } while the format painter is loaded
  let pointerOpened = null; // the menu button last pressed with a pointer
  const lastColour = { highlight: HIGHLIGHT_COLOURS[0][0], color: FONT_COLOURS[0][0] };

  buildSpecialPanel(ribbon.querySelector('[data-ribbon-panel="special"]'));
  hydrateIcons(ribbon);

  // ---- availability per view -------------------------------------------

  const availableIn = (control) => (control.closest('[data-views]')?.dataset.views || 'document').split(/\s+/);
  const ribbonControls = () => ribbon.querySelectorAll(':is(#document-ribbon-panels, .document-ribbon__qat) :is(button, select, input)');

  // Disables what the view cannot use and re-enables only what this
  // function disabled, so states other code sets (a table command that
  // cannot run, a compare list with nothing in it) are left alone.
  function applyAvailability() {
    for (const control of ribbonControls()) {
      const views = availableIn(control);
      const usable = views.includes(view);
      if (!usable && !control.disabled) {
        control.disabled = true;
        control.dataset.viewDisabled = '';
        if (!('baseTitle' in control.dataset)) control.dataset.baseTitle = control.getAttribute('title') || '';
        const where = VIEW_NAMES[views[0]] || VIEW_NAMES.document;
        control.title = `${control.dataset.baseTitle ? `${control.dataset.baseTitle} — ` : ''}available in ${where}`;
      } else if (usable && 'viewDisabled' in control.dataset) {
        control.disabled = false;
        delete control.dataset.viewDisabled;
        if (control.dataset.baseTitle) control.title = control.dataset.baseTitle;
        else control.removeAttribute('title');
        delete control.dataset.baseTitle;
      }
    }
  }

  function setExpanded(expanded) {
    panelContainer.hidden = !expanded;
    writingSpace?.classList.toggle('is-compact', !expanded);
    collapse.setAttribute('aria-expanded', String(expanded));
    collapse.title = expanded ? 'Collapse ribbon' : 'Expand ribbon';
    collapse.setAttribute('aria-label', collapse.title);
  }

  function selectTab(tab, { expand = true } = {}) {
    activeTab = tab;
    if (expand) setExpanded(true);
    tabs.forEach((button) => {
      const selected = button.dataset.ribbonTab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((panel) => { panel.hidden = panel.dataset.ribbonPanel !== tab; });
    onTabChange?.(tab);
  }

  function showContext(context) {
    if (context === currentContext) return;
    currentContext = context;
    for (const tab of contextTabs) {
      const show = tab.dataset.ribbonContext === context;
      if (show && tab.hidden) {
        tab.classList.remove('is-new');
        void tab.offsetWidth; // restart the arrival flash
        tab.classList.add('is-new');
      }
      tab.hidden = !show;
      if (!show && activeTab === tab.dataset.ribbonTab) {
        const hadFocus = tab === document.activeElement || document.activeElement?.closest(`#document-ribbon-${activeTab}`);
        selectTab('home', { expand: false });
        if (hadFocus) tabs.find((item) => item.dataset.ribbonTab === 'home')?.focus();
      }
    }
    // A table or picture just inserted from the ribbon opens its tools.
    if (context && context === pendingContext) {
      pendingContext = '';
      selectTab(context === 'table' ? 'table-design' : 'picture-format');
    }
  }

  // ---- zoom and pagination ---------------------------------------------

  function fitPaper(width = canvas.querySelector('.tiptap')?.offsetWidth) {
    if (!width || !canvas.clientWidth) return;
    const style = getComputedStyle(canvas);
    const available = canvas.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    fitPercent = Math.max(1, Math.min(100, Math.floor(100 * available / width)));
    const percent = zoom ?? fitPercent;
    canvas.style.setProperty('--editor-paper-scale', String(percent / 100));
    canvas.style.setProperty('--ruler-paper-width', `${width * percent / 100}px`);
    slider.value = Math.max(LIMITS.min, percent);
    slider.setAttribute('aria-valuetext', `${percent}%${zoom === null ? ', fit page width' : ''}`);
    zoomOutput.textContent = `${percent}%`;
  }

  function setZoom(value) {
    zoom = value === null ? null : Math.min(LIMITS.max, Math.max(LIMITS.min, value));
    fitPaper();
  }

  function updatePagination(layout) {
    const editor = getEditor();
    if (view !== 'document' || !editor) return;
    const total = layout?.pageCount || 1;
    const page = Math.min(total, getPageInfo().pageAt(editor.state.selection.head) || 1);
    pages.textContent = `Page ${page} of ${total}`;
    const geometry = layout?.geometry;
    if (!geometry) return;
    const key = `${geometry.widthIn}/${geometry.heightIn}/${geometry.marginIn}`;
    if (key === rulerGeometry) return;
    rulerGeometry = key;
    canvas.style.setProperty('--ruler-margin-px', `${geometry.marginIn * CSS_PIXELS_PER_INCH}px`);
    canvas.style.setProperty('--ruler-height-px', `${geometry.heightIn * CSS_PIXELS_PER_INCH}px`);
    fillRuler(rulers[0].firstElementChild, geometry.widthIn, 'left');
    fillRuler(rulers[1].firstElementChild, geometry.heightIn, 'top');
  }

  // ---- following the selection -----------------------------------------

  const setPressed = (selector, isPressed) => {
    ribbon.querySelectorAll(selector).forEach((button) => button.setAttribute('aria-pressed', String(Boolean(isPressed(button.dataset)))));
  };

  function updateSelection(formatting, layout) {
    const editor = getEditor();
    if (view !== 'document' || !editor) return;
    const { doc, selection } = editor.state;
    const table = selectedTable(selection);
    const picture = selection.node?.type.name === 'documentImage' ? selection.node : null;
    showContext(table ? 'table' : picture ? 'picture' : '');
    setPressed('[data-ribbon-style]', ({ ribbonStyle }) => ribbonStyle === formatting.blockStyle);
    setPressed('[data-align]', ({ align }) => align === formatting.textAlign);
    setPressed('[data-picture-align]', ({ pictureAlign }) => picture?.attrs.align === pictureAlign);
    setPressed('[data-picture-width]', ({ pictureWidth }) => Number(picture?.attrs.width) === Number(pictureWidth));
    if (table) {
      const cells = tableCells(table);
      const header = (cell) => cell.node.type.name === 'tableHeader';
      const current = Object.keys(TABLE_STYLES).find((style) => cells.every((cell) => TABLE_STYLES[style](cell) === header(cell)));
      setPressed('[data-table-style]', ({ tableStyle }) => tableStyle === current);
      setPressed('[data-table-command^="toggleHeader"]', ({ tableCommand }) =>
        cells.filter((cell) => tableCommand === 'toggleHeaderRow' ? cell.top === 0 : cell.left === 0).every(header));
      const can = editor.can();
      ribbon.querySelectorAll('[data-table-command]').forEach((button) => {
        button.disabled = !can[button.dataset.tableCommand]();
      });
    }
    const lineSpacing = String(formatting.lineSpacing || 1);
    if (!Array.from(spacing.options).some((option) => option.value === lineSpacing)) {
      spacing.querySelector('[data-measured]')?.remove();
      const measured = new Option(lineSpacing, lineSpacing);
      measured.dataset.measured = '';
      spacing.add(measured);
    }
    spacing.value = lineSpacing;
    if (countedDoc !== doc) {
      countedDoc = doc;
      const count = countDocument(doc).words;
      words.textContent = `${count.toLocaleString()} ${count === 1 ? 'word' : 'words'}`;
    }
    spelling.checked = editor.options.editorProps.attributes.spellcheck !== 'false';
    mode.textContent = editor.isEditable ? 'Editing' : 'Viewing';
    updatePagination(layout);
  }

  // ---- menus --------------------------------------------------------------

  function setSwatch(kind, colour) {
    lastColour[kind] = colour;
    ribbon.querySelector(`[data-swatch="${kind}"]`)?.style.setProperty('--swatch', colour);
    const name = (kind === 'highlight' ? HIGHLIGHT_COLOURS : FONT_COLOURS).find(([value]) => value === colour)?.[1] || colour;
    const main = ribbon.querySelector(`[data-ribbon-action="${kind}"]`);
    if (main) {
      const label = kind === 'highlight' ? `Highlight ${name.toLowerCase()}` : `Font colour ${name.toLowerCase()}`;
      main.setAttribute('aria-label', label);
      main.dataset.baseTitle = label;
      if (!('viewDisabled' in main.dataset)) main.title = label;
    }
  }

  function applyColour(kind, colour) {
    const editor = getEditor();
    if (!editor) return;
    const chain = editor.chain().focus();
    if (kind === 'highlight') {
      if (colour === 'none') chain.unsetBackgroundColor().run();
      else chain.setBackgroundColor(colour).run();
    } else if (colour === 'none') {
      chain.unsetColor().run();
    } else {
      chain.setColor(colour).run();
    }
  }

  function buildMenus() {
    for (const [kind, list] of [['highlight', HIGHLIGHT_COLOURS], ['color', FONT_COLOURS]]) {
      const grid = menus[kind].querySelector('[data-swatches]');
      for (const [value, name] of list) {
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'ribbon-menu__swatch';
        swatch.dataset.swatchValue = value;
        swatch.style.setProperty('--swatch', value);
        swatch.title = name;
        swatch.setAttribute('aria-label', name);
        grid.append(swatch);
      }
      menus[kind].addEventListener('click', (event) => {
        const choice = event.target.closest('[data-swatch-value]');
        if (!choice) return;
        const value = choice.dataset.swatchValue;
        if (value !== 'none') setSwatch(kind, value);
        menus[kind].hidePopover();
        applyColour(kind, value);
      });
      setSwatch(kind, lastColour[kind]);
    }

    const grid = menus.table.querySelector('[data-table-grid]');
    const label = menus.table.querySelector('[data-table-grid-label]');
    for (let row = 1; row <= TABLE_GRID.rows; row += 1) {
      for (let col = 1; col <= TABLE_GRID.cols; col += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.rows = row;
        cell.dataset.cols = col;
        cell.setAttribute('aria-label', `${row} by ${col} table`);
        grid.append(cell);
      }
    }
    const light = (rows, cols) => {
      grid.querySelectorAll('button').forEach((cell) => cell.classList.toggle('is-lit', cell.dataset.rows <= rows && cell.dataset.cols <= cols));
      label.textContent = rows ? `${rows} × ${cols} table` : 'Insert table';
    };
    grid.addEventListener('pointerover', (event) => {
      const cell = event.target.closest('button');
      if (cell) light(Number(cell.dataset.rows), Number(cell.dataset.cols));
    });
    grid.addEventListener('focusin', (event) => {
      const cell = event.target.closest('button');
      if (cell) light(Number(cell.dataset.rows), Number(cell.dataset.cols));
    });
    grid.addEventListener('pointerleave', () => light(0, 0));
    grid.addEventListener('click', (event) => {
      const cell = event.target.closest('button');
      if (!cell) return;
      menus.table.hidePopover();
      const rows = Number(cell.dataset.rows);
      const cols = Number(cell.dataset.cols);
      insertTable(rows, cols);
    });

    const symbols = menus.symbol.querySelector('[data-symbols]');
    for (const [character, name] of RIBBON_SYMBOLS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.symbol = character;
      button.textContent = character === ' ' ? '⍽' : character;
      button.title = name;
      button.setAttribute('aria-label', name);
      symbols.append(button);
    }
    symbols.addEventListener('click', (event) => {
      const button = event.target.closest('[data-symbol]');
      const editor = getEditor();
      if (!button || !editor) return;
      menus.symbol.hidePopover();
      editor.chain().focus().insertContent(button.dataset.symbol).run();
    });

    menus.case.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-case]');
      const editor = getEditor();
      if (!choice || !editor) return;
      menus.case.hidePopover();
      if (!changeCase(editor.state, editor.view.dispatch, choice.dataset.case)) setStatus('Select the text to change first.');
      editor.view.focus();
    });

    for (const menu of Object.values(menus)) {
      menu.addEventListener('toggle', (event) => {
        const anchor = ribbon.querySelector(`[popovertarget="${menu.id}"]`);
        if (event.newState === 'open') {
          if (menu === menus.words) fillWordCount();
          positionPopover(menu, anchor);
          menu.dataset.openedBy = pointerOpened === anchor ? 'pointer' : 'keyboard';
          pointerOpened = null;
          // Focus moves to the first choice (the 1 × 1 cell of the table
          // grid), or the menu itself, so arrow keys and Esc work there.
          (menu.querySelector('button') || menu).focus({ preventScroll: true });
        } else if (menu.contains(document.activeElement) || document.activeElement === document.body) {
          // Back where the person was: the document after a click, the
          // button after the keyboard.
          const editor = getEditor();
          if (menu.dataset.openedBy === 'pointer' && editor) editor.view.focus();
          else if (anchor && !anchor.disabled) anchor.focus({ preventScroll: true });
        }
        anchor?.setAttribute('aria-expanded', String(event.newState === 'open'));
      });
      menu.addEventListener('keydown', (event) => {
        const items = Array.from(menu.querySelectorAll('button'));
        const index = items.indexOf(document.activeElement);
        if (index === -1) return;
        const grid = document.activeElement.parentElement;
        const columns = grid && grid !== menu ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1 : 1;
        const inGrid = items.filter((item) => item.parentElement === grid);
        const gridIndex = inGrid.indexOf(document.activeElement);
        const move = {
          ArrowRight: gridIndex + 1,
          ArrowLeft: gridIndex - 1,
          ArrowDown: gridIndex + columns,
          ArrowUp: gridIndex - columns,
          Home: 0,
          End: inGrid.length - 1,
        }[event.key];
        if (move === undefined) return;
        event.preventDefault();
        if (move >= 0 && move < inGrid.length) inGrid[move].focus();
        else if (event.key === 'ArrowDown') items[items.indexOf(inGrid.at(-1)) + 1]?.focus();
        else if (event.key === 'ArrowUp') items[items.indexOf(inGrid[0]) - 1]?.focus();
      });
      // Keep the document's selection while choosing.
      menu.addEventListener('mousedown', (event) => {
        if (event.target.closest('button')) event.preventDefault();
      });
    }
  }

  function fillWordCount() {
    const list = menus.words.querySelector('[data-word-count]');
    const editor = getEditor();
    const counts = editor ? countDocument(editor.state.doc) : null;
    const pageCount = Number(/of (\d+)/.exec(pages.textContent)?.[1]) || 1;
    const rows = counts
      ? [['Pages', pageCount], ['Words', counts.words], ['Characters (no spaces)', counts.charactersNoSpaces], ['Characters (with spaces)', counts.characters], ['Paragraphs', counts.paragraphs]]
      : [['Words', '—']];
    list.replaceChildren(...rows.flatMap(([name, value]) => {
      const term = document.createElement('dt');
      term.textContent = name;
      const detail = document.createElement('dd');
      detail.textContent = typeof value === 'number' ? value.toLocaleString() : value;
      return [term, detail];
    }));
  }

  function insertTable(rows, cols) {
    const editor = getEditor();
    if (!editor) return;
    editor.commands.focus();
    pendingContext = 'table';
    const inserted = getEditorUi()?.runCatalogEntry({ id: 'table', label: 'Table', build: () => buildTable(rows, cols) });
    if (!inserted) pendingContext = '';
  }

  // ---- format painter ----------------------------------------------------

  function setPainter(next) {
    painter = next;
    ribbon.querySelectorAll('[data-ribbon-action="format-painter"]').forEach((button) => button.setAttribute('aria-pressed', String(Boolean(next))));
    canvas.classList.toggle('is-format-painting', Boolean(next));
  }

  function loadPainter(editor) {
    if (painter) {
      setPainter(null);
      return;
    }
    const { selection, storedMarks } = editor.state;
    const marks = (selection.empty ? (storedMarks || selection.$from.marks()) : selection.$from.marks())
      .filter((mark) => PAINTED_MARKS.has(mark.type.name));
    setPainter({ marks });
    setStatus('Format painter: select the text to format. Esc cancels.');
  }

  function applyPainter() {
    const editor = getEditor();
    if (!painter || !editor) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const { tr, schema } = editor.state;
    for (const name of PAINTED_MARKS) {
      if (schema.marks[name]) tr.removeMark(from, to, schema.marks[name]);
    }
    for (const mark of painter.marks) tr.addMark(from, to, mark);
    editor.view.dispatch(tr);
    setPainter(null);
    setStatus('Formatting applied.');
  }

  canvas.addEventListener('mouseup', () => {
    if (painter) requestAnimationFrame(applyPainter);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (painter) setPainter(null);
    // Esc closes an open ribbon menu wherever the focus is (the document's
    // own Esc handling would otherwise keep it open).
    const open = Object.values(menus).find((menu) => menu?.matches(':popover-open'));
    if (open) {
      event.preventDefault();
      open.hidePopover();
    }
  }, true);

  // ---- commands -----------------------------------------------------------

  async function paste(editor) {
    if (!editor) {
      // Structure view: plain text into the focused block.
      try {
        const text = await navigator.clipboard.readText();
        if (text) document.execCommand('insertText', false, text);
      } catch {
        setStatus('Use your keyboard’s paste shortcut to paste from the clipboard.');
      }
      return;
    }
    const { doc, selection } = editor.state;
    try {
      const text = await navigator.clipboard.readText();
      if (text && getEditor() === editor && editor.state.doc === doc && editor.state.selection.eq(selection)) {
        editor.view.pasteText(text);
      }
    } catch {
      setStatus('Use your keyboard’s paste shortcut to paste from the clipboard.');
    }
  }

  function nextFootnote(editor) {
    const { doc, selection } = editor.state;
    const positions = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'legalFootnote') positions.push(pos);
    });
    if (!positions.length) {
      setStatus('This document has no footnotes.');
      return;
    }
    const target = positions.find((pos) => pos > selection.from) ?? positions[0];
    const tr = editor.state.tr.setSelection(NodeSelection.create(doc, target)).scrollIntoView();
    editor.view.dispatch(tr);
    editor.view.focus();
  }

  function toggleMarks() {
    const on = !canvas.classList.contains('show-marks');
    canvas.classList.toggle('show-marks', on);
    setPressed('[data-ribbon-action="marks"]', () => on);
  }

  const localActions = {
    copy: (editor) => { (editor ? editor.view : null)?.focus(); document.execCommand('copy'); },
    cut: (editor) => { (editor ? editor.view : null)?.focus(); document.execCommand('cut'); },
    paste,
    selectAll: (editor) => editor?.chain().focus().selectAll().run(),
    'indent-less': (editor) => editor && changeIndent(editor, -1),
    'indent-more': (editor) => editor && changeIndent(editor, 1),
    'format-painter': (editor) => editor && loadPainter(editor),
    highlight: () => applyColour('highlight', lastColour.highlight),
    color: () => applyColour('color', lastColour.color),
    marks: toggleMarks,
    'next-footnote': (editor) => editor && nextFootnote(editor),
    date: (editor) => {
      const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      editor?.chain().focus().insertContent(today).run();
    },
    'word-count': () => {},
    fit: () => setZoom(null),
    actual: () => setZoom(100),
    'zoom-in': () => setZoom((zoom ?? fitPercent) + 10),
    'zoom-out': () => setZoom((zoom ?? fitPercent) - 10),
    'picture-alt': (editor) => {
      const { node } = editor?.state.selection || {};
      if (node?.type.name !== 'documentImage') return;
      const alt = window.prompt('Describe this picture', node.attrs.alt || '');
      if (alt !== null) editor.chain().focus().updateAttributes('documentImage', { alt: alt.trim() }).run();
    },
    'picture-delete': (editor) => {
      if (editor?.state.selection.node?.type.name === 'documentImage') editor.chain().focus().deleteSelection().run();
    },
  };

  ribbon.addEventListener('pointerdown', (event) => {
    pointerOpened = event.target.closest('[popovertarget]');
  });
  ribbon.addEventListener('mousedown', (event) => {
    // Clicking a command or a tab keeps the document's focus and selection,
    // so typing carries on; fields and lists still take focus.
    if (event.target.closest('#document-ribbon-panels button, .document-ribbon__qat button, [data-ribbon-tab], #draft-ribbon-toggle')) event.preventDefault();
  });
  ribbon.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.disabled || !ribbon.contains(button)) return;
    if (button.closest('.ribbon-menu') || button.hasAttribute('data-ribbon-tab') || button === collapse) return;
    const editor = getEditor();
    // Commands act on the selection as it is now on the page.
    editor?.view.domObserver.flush();
    const { ribbonAction, insertNode, ribbonStyle, tableStyle, tableCommand, pictureWidth, pictureAlign, align } = button.dataset;
    if (ribbonAction) {
      (localActions[ribbonAction] || actions[ribbonAction])?.(editor);
      return;
    }
    if (ribbonStyle && !editor) {
      actions.paragraphStyle?.(ribbonStyle);
      return;
    }
    if (!editor) return;
    if (insertNode) {
      const entry = NODE_CATALOG.find((item) => item.id === insertNode);
      if (entry) {
        editor.commands.focus();
        if (entry.id === 'table') pendingContext = 'table';
        getEditorUi()?.runCatalogEntry(entry);
      }
    } else if (ribbonStyle) applyDocumentParagraphStyle(editor, ribbonStyle);
    else if (tableStyle) applyTableStyle(editor, tableStyle);
    else if (tableCommand) editor.chain().focus()[tableCommand]().run();
    else if (pictureWidth || pictureAlign) {
      if (editor.state.selection.node?.type.name !== 'documentImage') return;
      const attrs = pictureWidth ? { width: Number(pictureWidth) } : { align: pictureAlign };
      editor.chain().focus().updateAttributes('documentImage', attrs).run();
    } else if (align) setAlignment(editor, align);
  });
  ribbon.addEventListener('change', (event) => {
    const editor = getEditor();
    editor?.view.domObserver.flush();
    const control = event.target;
    if (!control.dataset.ribbonValue) return;
    switch (control.dataset.ribbonValue) {
      case 'ruler':
        rulers.forEach((ruler) => { ruler.hidden = !control.checked; });
        fitPaper();
        break;
      case 'spacing':
        if (editor) setLineSpacing(editor, control.value);
        break;
      case 'spelling':
        actions.spelling?.(control.checked);
        if (editor) {
          editor.setOptions({ editorProps: {
            ...editor.options.editorProps,
            attributes: { ...editor.options.editorProps.attributes, spellcheck: String(control.checked) },
          } });
        }
        break;
    }
  });

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.ribbonTab));
    tab.addEventListener('keydown', (event) => {
      const visible = tabs.filter((item) => !item.hidden);
      const index = visible.indexOf(tab);
      const adjacent = (offset) => visible[(index + offset + visible.length) % visible.length];
      const next = { ArrowLeft: adjacent(-1), ArrowRight: adjacent(1), Home: visible[0], End: visible.at(-1) }[event.key];
      if (next) {
        event.preventDefault();
        selectTab(next.dataset.ribbonTab);
        next.focus();
      }
    });
  });
  // Double-clicking a tab folds the ribbon away, as in a word processor.
  tabs.forEach((tab) => tab.addEventListener('dblclick', () => setExpanded(panelContainer.hidden)));
  collapse.addEventListener('click', () => setExpanded(panelContainer.hidden));
  slider.addEventListener('input', () => setZoom(Number(slider.value)));
  status.querySelectorAll('[data-zoom-step]').forEach((button) => {
    button.addEventListener('click', () => setZoom((zoom ?? fitPercent) + Number(button.dataset.zoomStep)));
  });
  status.querySelector('[data-ribbon-action="fit"]').addEventListener('click', () => setZoom(null));
  new ResizeObserver(() => fitPaper()).observe(canvas);
  buildMenus();
  presetOptions.forEach((option) => styleSelect.add(option));
  applyAvailability();

  return {
    /** 'document' or 'structure'. Greys out what the view cannot use. */
    setView(next) {
      const nextView = next === 'block' ? 'structure' : next;
      if (nextView === view) return;
      view = nextView;
      ribbon.dataset.view = view;
      if (view !== 'document') {
        showContext('');
        setPainter(null);
      }
      presetOptions.forEach((option) => { option.disabled = view !== 'document'; });
      viewNote.hidden = view === 'document';
      setPressed('[data-ribbon-action="view-document"]', () => view === 'document');
      setPressed('[data-ribbon-action="view-structure"]', () => view === 'structure');
      applyAvailability();
      // In Structure view the paragraph style follows the select only.
      if (view !== 'document') setPressed('[data-ribbon-style]', () => false);
    },
    selectTab,
    fitPaper,
    updatePagination,
    updateSelection,
    setPanels({ sources, outline, focus } = {}) {
      if (sources !== undefined) setPressed('[data-ribbon-action="sources"]', () => sources);
      if (outline !== undefined) setPressed('[data-ribbon-action="structure"]', () => outline);
      if (focus !== undefined) setPressed('[data-ribbon-action="focus"]', () => focus);
    },
    setStructureSidebar(enabled) {
      setPressed('[data-ribbon-action="structure"]', () => enabled);
    },
  };
}
