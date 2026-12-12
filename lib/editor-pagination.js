// Paginates the document editor's display. After each change the rendered
// top-level blocks are measured, lib/document-pagination.js decides where
// pages end, and page gaps (the end of one sheet, its footer, the grey band
// between sheets and the next sheet's top margin) are drawn as widget
// decorations. Nothing is inserted into the document itself, so a page
// break can never become stale content after an edit.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  CSS_PIXELS_PER_INCH,
  PAGE_GAP_PX,
  measureBlockElement,
  pageFurniture,
  pageGeometry,
  paginateBlocks,
} from './document-pagination.js';

export const paginationPluginKey = new PluginKey('classActPagination');

const EMPTY_LAYOUT = Object.freeze({ breaks: [], pageOfBlock: [], pageCount: 1, lastFill: 0, lastNotesHeight: 0, notesByPage: [], signature: '' });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// The furniture strip inside a page's top or bottom margin.
function furnitureStrip(className, slots) {
  const strip = element('div', className);
  slots.forEach(([slotClass, text]) => {
    const slot = element('span', `${className}-slot ${slotClass}`, text || '');
    if (/--number/.test(slotClass) && text) slot.classList.add('document-page-number');
    strip.appendChild(slot);
  });
  return strip;
}

function footerFor(settings, pageNumber, pageCount) {
  const furniture = pageFurniture(settings, pageNumber, pageCount);
  return furnitureStrip('document-page-footer', [
    ['document-page-footer-slot--left', furniture.footerLeft],
    ['document-page-footer-slot--center document-page-footer-slot--number', furniture.footerCenter],
    ['document-page-footer-slot--right document-page-footer-slot--number', furniture.footerRight],
  ]);
}

function headerFor(settings, pageNumber, pageCount) {
  const furniture = pageFurniture(settings, pageNumber, pageCount);
  return furnitureStrip('document-page-header', [
    ['document-page-header-slot--left', furniture.headerLeft],
    ['document-page-header-slot--right document-page-header-slot--number', furniture.headerRight],
  ]);
}

// The footnotes set at the foot of a page: a short rule, then each note
// with its number. The same markup is measured (see createNoteMeasurer) and
// drawn in Document view and the review render.
export function footnotesElement(notes, height = null) {
  const area = element('div', 'document-footnotes');
  if (height !== null) area.style.height = `${height}px`;
  notes.forEach((note) => {
    const item = element('div', 'document-footnote');
    item.dataset.footnoteId = note.id || '';
    const number = element('sup', 'document-footnote__number', String(note.number || ''));
    const text = element('span', 'document-footnote__text', note.note || '');
    item.append(number, text);
    area.appendChild(item);
  });
  return area;
}

export function footnotesHtml(notes, escape) {
  if (!notes?.length) return '';
  return `<div class="document-footnotes">${notes.map((note) => `<div class="document-footnote"><sup class="document-footnote__number">${escape(String(note.number || ''))}</sup><span class="document-footnote__text">${escape(note.note || '')}</span></div>`).join('')}</div>`;
}

// Pleading-paper line numbers (1-28) down the left margin of a page's text
// area, at fixed intervals whatever the text does, as courts that require
// numbered paper print them.
export const PLEADING_LINES = 28;

export function lineGutterElement(contentHeightPx) {
  const gutter = element('div', 'document-line-gutter');
  gutter.style.height = `${contentHeightPx}px`;
  for (let line = 1; line <= PLEADING_LINES; line += 1) {
    const number = element('span', 'document-line-gutter__number', String(line));
    number.style.top = `${((line - 0.5) / PLEADING_LINES) * 100}%`;
    gutter.appendChild(number);
  }
  return gutter;
}

// Ends page `pageNumber` and starts the next one. The next block's own top
// margin is absorbed so it begins exactly at the next page's text area.
function pageGap({ fill, notes, notesHeight, nextMarginTop, pageNumber, pageCount, geometry, settings }) {
  const gap = element('div', 'document-page-gap');
  gap.contentEditable = 'false';
  gap.setAttribute('aria-hidden', 'true');
  gap.dataset.pageEnds = String(pageNumber);
  const fillArea = element('div', 'document-page-gap__fill');
  fillArea.style.height = `${fill}px`;
  const bottom = element('div', 'document-page-gap__margin document-page-gap__margin--bottom');
  bottom.style.height = `${geometry.marginPx}px`;
  bottom.appendChild(footerFor(settings, pageNumber, pageCount));
  const band = element('div', 'document-page-gap__band');
  band.style.height = `${PAGE_GAP_PX}px`;
  const top = element('div', 'document-page-gap__margin document-page-gap__margin--top');
  top.style.height = `${Math.max(0, geometry.marginPx - nextMarginTop)}px`;
  top.appendChild(headerFor(settings, pageNumber + 1, pageCount));
  if (settings.lineNumbering?.enabled) top.appendChild(lineGutterElement(geometry.contentHeightPx));
  gap.append(fillArea);
  if (notes?.length) gap.append(footnotesElement(notes, notesHeight));
  gap.append(bottom, band, top);
  return gap;
}

// Fills the last page to its full height and draws its footer in the
// sheet's own bottom margin.
function pageEnd({ fill, notes, notesHeight, pageCount, settings }) {
  const end = element('div', 'document-page-end');
  end.contentEditable = 'false';
  end.setAttribute('aria-hidden', 'true');
  end.style.height = `${fill + (notes?.length ? notesHeight : 0)}px`;
  if (notes?.length) {
    const area = footnotesElement(notes, notesHeight);
    area.classList.add('document-page-end__notes');
    end.appendChild(area);
  }
  const footer = footerFor(settings, pageCount, pageCount);
  footer.classList.add('document-page-end__footer');
  end.appendChild(footer);
  return end;
}

function pageStart({ pageCount, settings, geometry }) {
  const start = element('div', 'document-page-start');
  start.contentEditable = 'false';
  start.setAttribute('aria-hidden', 'true');
  start.appendChild(headerFor(settings, 1, pageCount));
  if (settings.lineNumbering?.enabled) start.appendChild(lineGutterElement(geometry.contentHeightPx));
  return start;
}

// Pages break between the blocks that flow down the page. Sections found in
// a filing (classActSection titled by its heading), certificates and orders
// are containers the flow passes through: a page can end inside them, so
// their children are the flow blocks, not the container as a whole.
const FLOW_CONTAINER_TYPES = new Set(['certificateBlock', 'orderBlock']);

export function isFlowContainerNode(node) {
  return FLOW_CONTAINER_TYPES.has(node?.type?.name)
    || (node?.type?.name === 'classActSection' && node.attrs?.titleSource === 'heading');
}

const FLOW_CONTAINER_SELECTOR = 'section[data-certificate-block], section[data-order-block], section[data-classact-section][data-title-source="heading"]';
const FLOW_CONTENT_SELECTOR = ':scope > .certificate-block-content, :scope > .order-block-content, :scope > .classact-section-content';
const PAGE_FURNITURE_CLASSES = ['document-page-gap', 'document-page-end', 'document-page-start'];

// Flow blocks of the live editor, in document order: each block's
// position, its DOM, and the containers it opens (is the first block of)
// and closes (is the last block of). A page break before a block that
// opens containers goes before the outermost of them, so their own top
// margins fall on the new page.
export function collectFlowFromDoc(doc, nodeDOM = null) {
  const entries = [];
  const visit = (node, pos) => {
    if (isFlowContainerNode(node)) {
      const start = entries.length;
      node.forEach((child, offset) => visit(child, pos + 1 + offset));
      if (entries.length > start) {
        const container = { pos, element: nodeDOM?.(pos) || null };
        entries[start].openers.unshift(container);
        entries[entries.length - 1].closers.push(container);
      }
      return;
    }
    const footnotes = [];
    node.descendants((child) => {
      if (child.type.name === 'legalFootnote') footnotes.push({ id: child.attrs.id, number: child.attrs.number, note: child.attrs.note || '' });
    });
    entries.push({ pos, element: nodeDOM?.(pos) || null, openers: [], closers: [], footnotes });
  };
  doc.forEach((node, offset) => visit(node, offset));
  return entries.map((entry) => ({ ...entry, breakPos: entry.openers[0]?.pos ?? entry.pos }));
}

// The same flow, read from rendered markup (an off-screen copy of the
// editor for the review render). `ancestors` lists the containers around
// each block, outermost first.
export function collectFlowFromDom(root) {
  const entries = [];
  const visit = (container, ancestors) => {
    Array.from(container.children).forEach((child) => {
      if (PAGE_FURNITURE_CLASSES.some((name) => child.classList.contains(name))) return;
      const content = child.matches(FLOW_CONTAINER_SELECTOR) ? child.querySelector(FLOW_CONTENT_SELECTOR) : null;
      if (content) {
        const start = entries.length;
        visit(content, [...ancestors, child]);
        if (entries.length > start) {
          entries[start].openers.unshift({ element: child });
          entries[entries.length - 1].closers.push({ element: child });
        }
        return;
      }
      const footnotes = Array.from(child.querySelectorAll('sup[data-legal-footnote]')).map((note) => ({
        id: note.getAttribute('data-legal-footnote') || '',
        number: note.textContent.trim(),
        note: note.getAttribute('data-note') || '',
      }));
      entries.push({ element: child, ancestors, openers: [], closers: [], footnotes });
    });
  };
  visit(root, []);
  return entries;
}

function buildDecorations(state, layout, settings) {
  if (!layout?.signature) return DecorationSet.empty;
  const geometry = pageGeometry(settings.page);
  const flow = collectFlowFromDoc(state.doc);
  const decorations = [];
  const furnitureKey = JSON.stringify([settings.pageNumbering, settings.header, settings.footer]);
  const lineNumbers = settings.lineNumbering?.enabled ? 1 : 0;
  decorations.push(Decoration.widget(0, () => pageStart({ pageCount: layout.pageCount, settings, geometry }), {
    side: -1,
    key: `page-start:${layout.pageCount}:${furnitureKey}:${lineNumbers}:${geometry.contentHeightPx}`,
    ignoreSelection: true,
  }));
  layout.breaks.forEach((entry, breakIndex) => {
    const position = flow[entry.index]?.breakPos;
    if (position === undefined) return;
    const fill = Math.round(entry.fill);
    const notes = layout.notesByPage?.[breakIndex] || [];
    const notesHeight = Math.round(entry.notesHeight || 0);
    decorations.push(Decoration.widget(position, () => pageGap({
      fill,
      notes,
      notesHeight,
      nextMarginTop: entry.nextMarginTop || 0,
      pageNumber: entry.pageNumber - 1,
      pageCount: layout.pageCount,
      geometry,
      settings,
    }), {
      side: -1,
      key: `page-gap:${entry.index}:${fill}:${entry.pageNumber}:${layout.pageCount}:${geometry.marginPx}:${furnitureKey}:${lineNumbers}:${notesHeight}:${JSON.stringify(notes)}`,
      ignoreSelection: true,
    }));
  });
  const lastFill = Math.round(layout.lastFill);
  const lastNotes = layout.notesByPage?.[layout.breaks.length] || [];
  const lastNotesHeight = Math.round(layout.lastNotesHeight || 0);
  decorations.push(Decoration.widget(state.doc.content.size, () => pageEnd({ fill: lastFill, notes: lastNotes, notesHeight: lastNotesHeight, pageCount: layout.pageCount, settings }), {
    side: 1,
    key: `page-end:${lastFill}:${layout.pageCount}:${furnitureKey}:${lastNotesHeight}:${JSON.stringify(lastNotes)}`,
    ignoreSelection: true,
  }));
  return DecorationSet.create(state.doc, decorations);
}

// Measures flow blocks and paginates them. Used for the live editor and for
// an off-screen copy of it (see app.js captureEditorPagesHtml), so the two
// can never disagree. A container's own margins collapse with those of its
// first and last block, as CSS collapses them.
export function measurePages(entries, geometry, { measureNotes = null, scale = 1 } = {}) {
  const measures = entries.map((entry) => {
    const element = entry?.element || entry;
    const own = measureBlockElement(element);
    const notesHeight = measureNotes && entry?.footnotes?.length ? measureNotes(entry.footnotes) : 0;
    const margin = (side) => (container) => {
      const style = container.element ? getComputedStyle(container.element) : null;
      return style ? parseFloat(style[side]) || 0 : 0;
    };
    return {
      ...own,
      height: own.height / scale,
      notesHeight,
      marginTop: Math.max(own.marginTop, ...(entry?.openers || []).map(margin('marginTop'))),
      marginBottom: Math.max(own.marginBottom, ...(entry?.closers || []).map(margin('marginBottom'))),
    };
  });
  const result = paginateBlocks(measures, geometry.contentHeightPx);
  result.breaks = result.breaks.map((entry) => ({ ...entry, nextMarginTop: measures[entry.index]?.marginTop || 0 }));
  result.notesByPage = notesBySegment(entries, result.breaks);
  return result;
}

// The footnotes each page carries: those of the blocks between one break
// and the next (the last list is the last page's), matching where
// paginateBlocks reserved their space.
export function notesBySegment(entries, breaks) {
  const starts = [0, ...breaks.map((entry) => entry.index), entries.length];
  return starts.slice(0, -1).map((start, index) => entries
    .slice(start, starts[index + 1])
    .flatMap((entry) => entry?.footnotes || []));
}

// Measures footnotes as they will be drawn: each list is laid out at the
// page's text width inside `host` (an element under the editor's CSS), and
// its height cached by content.
export function createNoteMeasurer(host, geometry) {
  const widthPx = (geometry.widthIn - geometry.marginIn * 2) * CSS_PIXELS_PER_INCH;
  const cache = new Map();
  return (notes) => {
    const key = `${widthPx}|${JSON.stringify(notes.map((note) => [note.number, note.note]))}`;
    if (cache.has(key)) return cache.get(key);
    const probe = footnotesElement(notes);
    probe.style.cssText = `position:absolute;left:-100000px;top:0;visibility:hidden;width:${widthPx}px;`;
    host.appendChild(probe);
    const height = probe.getBoundingClientRect().height;
    probe.remove();
    cache.set(key, height);
    return height;
  };
}

function isRendered(view) {
  return view.dom.isConnected && view.dom.getClientRects().length > 0;
}

function computeLayout(view, settings) {
  if (!isRendered(view)) return null;
  const geometry = pageGeometry(settings.page);
  const entries = collectFlowFromDoc(view.state.doc, (pos) => view.nodeDOM(pos));
  // Measured outside the editable element, whose DOM ProseMirror owns.
  const measureNotes = createNoteMeasurer(view.dom.parentElement || document.body, geometry);
  const scale = view.dom.getBoundingClientRect().width / view.dom.offsetWidth || 1;
  const result = measurePages(entries, geometry, { measureNotes, scale });
  const signature = JSON.stringify([
    result.pageCount,
    Math.round(result.lastFill),
    Math.round(result.lastNotesHeight),
    result.breaks.map((entry) => [entry.index, Math.round(entry.fill), Math.round(entry.nextMarginTop), Math.round(entry.notesHeight)]),
    result.notesByPage,
    settings,
  ]);
  return { ...result, signature, geometry };
}

export const DocumentPagination = Extension.create({
  name: 'documentPagination',
  addOptions() {
    return {
      // () => ({ page: { size, orientation, marginIn }, pageNumbering, lineNumbering, header, footer })
      getSettings: () => ({ page: {}, pageNumbering: { enabled: true, position: 'bottom-center' }, header: '', footer: '' }),
      onLayout: null,
    };
  },
  addProseMirrorPlugins() {
    const { options } = this;
    return [new Plugin({
      key: paginationPluginKey,
      state: {
        init: () => EMPTY_LAYOUT,
        apply: (transaction, value) => transaction.getMeta(paginationPluginKey) || value,
      },
      props: {
        decorations: (state) => buildDecorations(state, paginationPluginKey.getState(state), options.getSettings()),
      },
      view: (view) => {
        let frame = 0;
        const measure = () => {
          frame = 0;
          if (view.isDestroyed) return;
          const settings = options.getSettings();
          const layout = computeLayout(view, settings);
          if (!layout) return;
          const current = paginationPluginKey.getState(view.state);
          if (current.signature !== layout.signature) {
            view.dispatch(view.state.tr.setMeta(paginationPluginKey, layout).setMeta('addToHistory', false));
          }
          options.onLayout?.(layout);
        };
        const schedule = () => {
          if (frame || typeof requestAnimationFrame !== 'function') return;
          frame = requestAnimationFrame(measure);
        };
        // Fonts finishing loading, the panel being shown, or the window
        // resizing all change block heights without a document change.
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
        observer?.observe(view.dom);
        schedule();
        return {
          update: schedule,
          destroy: () => {
            if (frame) cancelAnimationFrame(frame);
            observer?.disconnect();
          },
        };
      },
    })];
  },
});

// Forces a fresh measurement, e.g. after the page settings changed.
export function remeasurePagination(view) {
  if (!view || view.isDestroyed) return;
  view.dispatch(view.state.tr.setMeta(paginationPluginKey, { ...EMPTY_LAYOUT }).setMeta('addToHistory', false));
}
