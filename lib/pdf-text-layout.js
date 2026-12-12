// Turns pdf.js getTextContent() items into the positioned lines that
// lib/pdf-layout-structure.js reconstructs a filing from. Shared by the app
// (app.js extractPdfText) and the Node regression harness
// (scripts/lib/pdf-fixtures.mjs), so tests exercise exactly the geometry the
// browser import sees.
//
// pdf.js reports text as items, and an item boundary is not a word
// boundary: a PDF producer can break "Federal" into "Federa" + "l" or
// "9:08-cv" into "9:08" + "-" + "cv" for kerning, with no gap at all
// between them. Joining items with a space put those spaces into the
// imported text. A space is inserted only where the items are actually
// apart on the page, and touching items are merged into one run so a word
// split this way can never look like two columns either.

// Items closer than this fraction of the font size are one word. A word
// space in a typical serif face is about a quarter of the font size, so this
// separates kerning splits (gap ~0) from real spaces with room to spare.
const WORD_GAP_RATIO = 0.12;

function itemLeft(item) {
  return item.transform?.[4] || 0;
}

function itemRight(item) {
  return itemLeft(item) + (item.width || 0);
}

function itemFontSize(item) {
  return Math.abs(item.transform?.[0] || 0) || Math.abs(item.transform?.[3] || 0) || 0;
}

// Joins x-sorted items into text, inserting a space only across a real gap.
function joinItems(items, fontSize) {
  let text = '';
  let previousRight = null;
  items.forEach((item) => {
    const value = item.str || '';
    if (!value) return;
    if (previousRight !== null) {
      const gap = itemLeft(item) - previousRight;
      const needsSpace = gap > fontSize * WORD_GAP_RATIO && !/\s$/.test(text) && !/^\s/.test(value);
      if (needsSpace) text += ' ';
    }
    text += value;
    previousRight = Math.max(previousRight ?? -Infinity, itemRight(item));
  });
  return text.replace(/\s+/g, ' ').trim();
}

// Groups x-sorted items into runs: maximal stretches of items with no gap
// wider than a word space between them. Whitespace-only items separate runs
// only through the gap they leave, never by themselves.
function groupRuns(items, fontSize) {
  const runs = [];
  let current = null;
  items.forEach((item) => {
    const blank = !(item.str || '').trim();
    if (!current) {
      if (blank) return;
      current = { items: [item], left: itemLeft(item), right: itemRight(item) };
      return;
    }
    const gap = itemLeft(item) - current.right;
    if (blank) {
      // A space item inside a run is part of its text; a long blank stretch
      // (tab leaders rendered as spaces) still leaves its gap to the next
      // visible item, which is measured below.
      if (gap <= fontSize * WORD_GAP_RATIO) current.items.push(item);
      return;
    }
    const touching = gap <= fontSize * WORD_GAP_RATIO
      && current.items.at(-1) && (current.items.at(-1).str || '').trim();
    if (touching) {
      current.items.push(item);
      current.right = Math.max(current.right, itemRight(item));
    } else {
      runs.push(current);
      current = { items: [item], left: itemLeft(item), right: itemRight(item) };
    }
  });
  if (current) runs.push(current);
  return runs
    .map((run) => ({ text: joinItems(run.items, fontSize), left: run.left, right: run.right }))
    .filter((run) => run.text);
}

// pdf.js reports item positions in PDF user space, which some producers
// offset (a MediaBox starting at y=5800, for example). The page's viewport
// maps them onto the visible page; positions are rebased so `top` is always
// the baseline's distance from the page's bottom edge and `left` its
// distance from the left edge.
function rebaseItems(items, viewport, height) {
  if (!viewport?.convertToViewportPoint || (viewport.rotation || 0) % 360 !== 0) return items;
  const scale = viewport.scale || 1;
  return items.map((item) => {
    if (!item.transform) return item;
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const transform = item.transform.slice();
    transform[4] = x / scale;
    transform[5] = height - y / scale;
    return { ...item, transform };
  });
}

// `fontFor(item)` returns the item's resolved font ({ bold, italic }) or
// null; it is optional because resolving fonts costs an operator-list pass.
export function buildPageLayout({ items: rawItems, width, height, fontFor = null, viewport = null }) {
  const items = rebaseItems(rawItems || [], viewport, height);
  const lines = [];
  (items || []).forEach((item) => {
    const y = Math.round(item.transform?.[5] || 0);
    const line = lines.find((candidate) => Math.abs(candidate.y - y) <= 2);
    if (line) line.items.push(item);
    else lines.push({ y, items: [item] });
  });
  const sorted = lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.items.sort((a, b) => itemLeft(a) - itemLeft(b)));

  const text = sorted.map((lineItems) => joinItems(lineItems, Math.max(0, ...lineItems.map(itemFontSize)) || 12)).filter(Boolean).join('\n');
  const layoutLines = sorted.map((lineItems) => {
    const fontSize = Math.max(0, ...lineItems.map(itemFontSize));
    const lineText = joinItems(lineItems, fontSize || 12);
    if (!lineText) return null;
    const visible = lineItems.filter((item) => (item.str || '').trim());
    const fonts = fontFor ? visible.map((item) => fontFor(item)).filter(Boolean) : [];
    return {
      text: lineText,
      left: Math.min(...visible.map(itemLeft)),
      right: Math.max(...visible.map(itemRight)),
      top: visible[0]?.transform?.[5] || 0,
      fontSize,
      bold: fonts.length > 0 && fonts.every((font) => font.bold),
      italic: fonts.length > 0 && fonts.every((font) => font.italic),
      // Runs stay separate so a caption's columns are distinguishable: they
      // are runs at very different x positions, which is exactly the signal
      // that tells two columns from one sentence.
      runs: groupRuns(lineItems, fontSize || 12),
    };
  }).filter(Boolean);
  return { width, height, lines: layoutLines, text };
}
