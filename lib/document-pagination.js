// Page layout for the document editor and the review render.
//
// Pages are computed from the rendered height of each top-level block, not
// estimated from character counts, and nothing is inserted into the
// document: the editor draws page gaps as decorations, and the review render
// groups the same blocks into the same pages. Both call paginateBlocks with
// measurements taken under the same CSS, so the preview always agrees with
// the editor.
//
// Breaks fall between top-level blocks. A block taller than a page runs on
// across the page boundary and is counted as the pages it covers; splitting
// inside a paragraph is not attempted.

export const CSS_PIXELS_PER_INCH = 96;

const PAGE_SIZES_IN = Object.freeze({
  letter: [8.5, 11],
  legal: [8.5, 14],
  a4: [8.27, 11.69],
});

export const DEFAULT_PAGE_MARGIN_IN = 1;
// The grey band drawn between two sheets in the editor.
export const PAGE_GAP_PX = 28;

export function pageGeometry({ size = 'letter', orientation = 'portrait', marginIn = DEFAULT_PAGE_MARGIN_IN } = {}) {
  const [shortSide, longSide] = PAGE_SIZES_IN[size] || PAGE_SIZES_IN.letter;
  const landscape = orientation === 'landscape';
  const widthIn = landscape ? longSide : shortSide;
  const heightIn = landscape ? shortSide : longSide;
  const margin = Number.isFinite(marginIn) && marginIn >= 0 ? marginIn : DEFAULT_PAGE_MARGIN_IN;
  return {
    size: PAGE_SIZES_IN[size] ? size : 'letter',
    orientation: landscape ? 'landscape' : 'portrait',
    widthIn,
    heightIn,
    marginIn: margin,
    contentHeightPx: Math.max(1, (heightIn - margin * 2) * CSS_PIXELS_PER_INCH),
    marginPx: margin * CSS_PIXELS_PER_INCH,
  };
}

// Space taken at the foot of a page by its footnotes: the notes
// themselves plus the separator rule above them, or nothing.
export const FOOTNOTE_SEPARATOR_PX = 18;

export function footnoteReserve(notesHeight) {
  return notesHeight > 0 ? notesHeight + FOOTNOTE_SEPARATOR_PX : 0;
}

// blocks: [{ height, marginTop, marginBottom, keepWithNext, breakAfter,
// notesHeight }] in CSS pixels, in document order. Sibling margins collapse
// to the larger of the two, as CSS does. A block marked keepWithNext (a
// heading) moves to the next page with the block it introduces rather than
// ending a page alone. A block marked breakAfter (a manual page break) ends
// its page. notesHeight is the height of the footnotes the block refers to:
// they are set at the foot of the page the block starts on, so that page has
// that much less room for text.
//
// Returns:
//   pageOfBlock  the page number each block starts on
//   breaks       [{ index, pageNumber, fill, notesHeight }]: a new page
//                starts at block `index`; `fill` is the blank space left at
//                the bottom of the page that ends there (after the previous
//                block's margin, above its footnotes); `notesHeight` is the
//                space its footnotes take, separator included
//   pageCount    total pages
//   lastFill     blank space left at the bottom of the last page
//   lastNotesHeight  the last page's footnote space
export function paginateBlocks(blocks, contentHeight) {
  const pageOfBlock = [];
  const breaks = [];
  let pageNumber = 1;
  let pageStart = 0;
  let used = 0;
  let notes = 0;
  let previousBottom = 0;
  const placed = [];
  (blocks || []).forEach((block, index) => {
    const height = Math.max(0, Number(block?.height) || 0);
    const marginTop = Math.max(0, Number(block?.marginTop) || 0);
    const blockNotes = Math.max(0, Number(block?.notesHeight) || 0);
    let spacing = index === pageStart ? 0 : Math.max(previousBottom, marginTop);
    const previous = blocks[index - 1];
    const forced = index > pageStart && Boolean(previous?.breakAfter);
    const overflows = used + spacing + height + footnoteReserve(notes + blockNotes) > contentHeight + 0.5;
    if (index > pageStart && (forced || overflows)) {
      pageNumber += 1;
      if (!forced && previous?.keepWithNext && index - 1 > pageStart && placed.length) {
        // Carry the heading over: the page now ends before it.
        const before = placed[placed.length - 2];
        const endedNotes = footnoteReserve(before.notesAfter);
        pageOfBlock[index - 1] = pageNumber;
        breaks.push({ index: index - 1, pageNumber, fill: Math.max(0, contentHeight - before.usedAfter - before.marginBottom - endedNotes), notesHeight: endedNotes });
        pageStart = index - 1;
        const headingHeight = Math.max(0, Number(previous.height) || 0);
        used = headingHeight;
        notes = Math.max(0, Number(previous.notesHeight) || 0);
        spacing = Math.max(Number(previous.marginBottom) || 0, marginTop);
      } else {
        const endedNotes = footnoteReserve(notes);
        breaks.push({ index, pageNumber, fill: Math.max(0, contentHeight - used - previousBottom - endedNotes), notesHeight: endedNotes });
        pageStart = index;
        used = 0;
        notes = 0;
        spacing = 0;
      }
    }
    pageOfBlock.push(pageNumber);
    used += spacing + height;
    notes += blockNotes;
    if (used > contentHeight + 0.5) {
      // Runs over: the block covers whole pages and ends part way down
      // another one.
      const covered = Math.ceil(used / contentHeight) - 1;
      pageNumber += covered;
      used -= covered * contentHeight;
    }
    previousBottom = Math.max(0, Number(block?.marginBottom) || 0);
    placed.push({ usedAfter: used, marginBottom: previousBottom, notesAfter: notes });
  });
  const lastNotesHeight = footnoteReserve(notes);
  return {
    pageOfBlock,
    breaks,
    pageCount: pageNumber,
    lastFill: Math.max(0, contentHeight - used - previousBottom - lastNotesHeight),
    lastNotesHeight,
  };
}

export function isPageBreakElement(element) {
  return Boolean(element?.matches?.('[data-classact-type="page-break"]'));
}

export function measureBlockElement(element) {
  if (!element || typeof element.getBoundingClientRect !== 'function') return { height: 0, marginTop: 0, marginBottom: 0 };
  const style = getComputedStyle(element);
  return {
    height: element.getBoundingClientRect().height,
    marginTop: parseFloat(style.marginTop) || 0,
    marginBottom: parseFloat(style.marginBottom) || 0,
    keepWithNext: /^H[1-6]$/.test(element.tagName),
    breakAfter: isPageBreakElement(element),
  };
}

export function pageNumberText(pageNumber, pageCount) {
  return `Page ${pageNumber} of ${pageCount}`;
}

// Where a page's furniture goes: the running header and footer text, and
// the page number in the slot the template chose.
export function pageFurniture({ pageNumbering, header, footer } = {}, pageNumber, pageCount) {
  const numbering = pageNumbering?.enabled ? (pageNumbering.position || 'bottom-center') : null;
  const number = numbering ? pageNumberText(pageNumber, pageCount) : '';
  return {
    headerLeft: String(header || ''),
    headerRight: numbering === 'top-right' ? number : '',
    footerLeft: String(footer || ''),
    footerCenter: numbering === 'bottom-center' ? number : '',
    footerRight: numbering === 'bottom-right' ? number : '',
  };
}
