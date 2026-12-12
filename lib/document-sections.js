// Finds a filing's sections and nests the content each one governs.
//
// A section is a heading together with everything up to the next heading
// of the same or a higher rank. Rank comes from the heading itself, using
// the legal-numbering convention (lib/legal-numbering.js): an unnumbered
// centred or all-caps part heading ("ARGUMENT") outranks Roman numerals,
// which outrank capital letters, then arabic numbers, then lower-case
// letters, then lower-case Roman numerals. An unnumbered heading in ordinary title case ("Standard of
// Review") sits one level below whatever is open, alongside any such
// heading already there.
//
// Each section is a classActSection whose title comes from its heading
// (titleSource 'heading'): the heading stays ordinary editable text as the
// section's first child, the section draws nothing of its own in Document
// view, and Structure view and the tree show the hierarchy. A section also
// records what kind of section it is when the heading names a standard
// part of a filing (Introduction, Background, Argument, Conclusion...).
//
// A closing, signature, approval, certificate or proposed order ends every
// open section: it belongs to the document, not to the last section.
// Certificates and orders are sectioned inside, after their own heading.
// Running the detection again first unwraps heading-titled sections, so it
// is idempotent and picks up headings added since.

import { createDraftBlockId } from './utils.js';
import { numberingDepth } from './legal-numbering.js';

const SECTION_CLOSERS = new Set(['closingBlock', 'signatureBlock', 'approvalBlock', 'certificateBlock', 'orderBlock']);
const SECTIONED_CONTAINERS = new Set(['certificateBlock', 'orderBlock']);

// Standard parts of a filing, recognised from the heading's words once its
// numbering is removed. Kinds shared with LEGAL_STRUCTURE_TYPES
// (lib/tiptap-document.js) use the same keys.
export const SECTION_KINDS = Object.freeze([
  ['notice-of-motion', 'Notice of motion', /^notice of (?:motion|hearing|application)\b/],
  ['memorandum', 'Memorandum', /^memorandum of (?:points|law)\b/],
  ['preliminary-statement', 'Introduction', /^(?:introduction|preliminary statement|summary of (?:the )?argument|overview|summary)\b/],
  ['issues-presented', 'Issues presented', /^(?:statement of (?:the )?issues?|issues? presented|questions? presented|issues? to be decided)\b/],
  ['jurisdiction', 'Jurisdiction and venue', /^(?:jurisdiction|venue|jurisdiction and venue)\b/],
  ['parties', 'Parties', /^(?:the )?parties\b/],
  ['statement-of-facts', 'Facts', /^(?:statement of (?:the )?(?:facts|case)|factual (?:background|allegations)|background|facts|relevant facts|statement of undisputed (?:material )?facts)\b/],
  ['procedural-history', 'Procedural history', /^(?:procedural (?:history|background|posture))\b/],
  ['legal-standard', 'Legal standard', /^(?:legal standards?|standards? of review|applicable (?:law|standards?)|governing (?:law|standards?))\b/],
  ['argument', 'Argument', /^(?:argument|discussion|analysis|legal argument|points? and authorities)\b/],
  ['claim', 'Claim for relief', /^(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+)?(?:claim|count|cause of action)\b|^(?:claims? for relief|causes? of action)\b/],
  ['prayer-for-relief', 'Relief requested', /^(?:prayer(?: for relief)?|relief requested|requested relief|request for relief)\b/],
  ['conclusion', 'Conclusion', /^conclusions?\b/],
  ['jury-demand', 'Jury demand', /^(?:jury (?:trial )?demand|demand for (?:a )?jury)\b/],
]);

const NUMBERING_PREFIX = /^\s*(?:\(?[IVXLCDM]{1,7}[.)]|\(?[A-Z][.)]|\(?\d+(?:\.\d+)*[.)]|\(?[a-z][.)]|[ivx]{1,6}[.)]|\([a-z0-9]{1,5}\))\s+/;

export function sectionKindLabel(kind) {
  return SECTION_KINDS.find(([key]) => key === kind)?.[1] || null;
}

function textOf(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content || []).map(textOf).join('');
}

export function sectionKindFor(headingText) {
  const words = String(headingText || '')
    .replace(NUMBERING_PREFIX, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return SECTION_KINDS.find(([, , pattern]) => pattern.test(words))?.[0] || null;
}

function isUpperText(text) {
  return /[A-Z]/.test(text) && text === text.toUpperCase();
}

// Rank 1 is a part heading; deeper numbering ranks lower. Unnumbered title-
// case headings are ranked against what is open (see headingRank below).
const TITLE_CASE_RANK = 'title-case';

function intrinsicRank(heading) {
  const text = textOf(heading).trim();
  const depth = numberingDepth(text);
  if (depth) return depth + 1;
  if (heading.attrs?.textAlign === 'center' || isUpperText(text)) return 1;
  return TITLE_CASE_RANK;
}

function headingRank(heading, stack) {
  const rank = intrinsicRank(heading);
  if (rank !== TITLE_CASE_RANK) return { rank, titleCase: false };
  const open = stack[stack.length - 1];
  if (!open) return { rank: 1, titleCase: true };
  // A run of title-case headings are siblings; the first nests below the
  // numbered or part heading that is open.
  if (open.titleCase) return { rank: open.rank, titleCase: true };
  return { rank: open.rank + 1, titleCase: true };
}

// A paragraph typed to be a heading -- "B. Defendant's Defenses Fail" or
// "ARGUMENT" in ordinary body text, never made a heading -- also opens a
// section, and stays a paragraph (its look is the writer's). It must be a
// short single line of plain text that reads as a heading: numbered and
// not an ordinary sentence (bold throughout, in capitals, or not ending in
// sentence punctuation), or unnumbered, in capitals, and centred, bold or
// naming a standard part of a filing. Numbered sentences such as a
// complaint's "1. Plaintiff filed its Amended Complaint on December 1." stay
// paragraphs, whatever their capitals; so does a line of form fields.
const SENTENCE_END = /[.;:,]["'”’)]*$/;

function allText(node, test) {
  const texts = [];
  const walk = (item) => {
    if (item?.type === 'text') texts.push(item);
    (item?.content || []).forEach(walk);
  };
  walk(node);
  return texts.length > 0 && texts.every(test);
}

export function isTypedHeading(node) {
  if (node?.type !== 'paragraph') return false;
  if (!(node.content || []).length || node.content.some((child) => child.type !== 'text')) return false;
  const text = textOf(node).replace(/\s+/g, ' ').trim();
  if (text.length < 3 || text.length > 160) return false;
  const bold = allText(node, (item) => (item.marks || []).some((mark) => mark.type === 'bold'));
  const upper = isUpperText(text);
  if (numberingDepth(text)) {
    if (text.replace(NUMBERING_PREFIX, '').trim().length < 2) return false;
    return bold || upper || !SENTENCE_END.test(text);
  }
  if (!upper || text.length > 80 || SENTENCE_END.test(text)) return false;
  return node.attrs?.textAlign === 'center' || bold || Boolean(sectionKindFor(text));
}

const opensSection = (block) => (block?.type === 'heading' && textOf(block).trim()) || isTypedHeading(block);

function isHeadingSection(node) {
  return node?.type === 'classActSection' && node.attrs?.titleSource === 'heading';
}

// Unwraps sections this module created, so detection can run again.
function unwrapSections(blocks) {
  return (blocks || []).flatMap((block) => {
    if (isHeadingSection(block)) return unwrapSections(block.content);
    if (SECTIONED_CONTAINERS.has(block?.type)) return [{ ...block, content: unwrapSections(block.content) }];
    return [block];
  });
}

function makeSection(heading, rank) {
  const title = textOf(heading).replace(/\s+/g, ' ').trim();
  const kind = sectionKindFor(title);
  return {
    type: 'classActSection',
    attrs: {
      id: createDraftBlockId(),
      title: title || 'Untitled section',
      titleSource: 'heading',
      sectionKind: kind,
      depth: rank,
      ...(heading.attrs?.sourcePage ? { sourcePage: heading.attrs.sourcePage } : {}),
    },
    content: [heading],
  };
}

function nestBlocks(blocks) {
  const output = [];
  const stack = [];
  const append = (block) => (stack.length ? stack[stack.length - 1].section.content : output).push(block);
  blocks.forEach((block) => {
    if (opensSection(block)) {
      const { rank, titleCase } = headingRank(block, stack);
      while (stack.length && stack[stack.length - 1].rank >= rank) stack.pop();
      const section = makeSection(block, rank);
      append(section);
      stack.push({ rank, titleCase, section });
      return;
    }
    if (SECTION_CLOSERS.has(block?.type)) {
      stack.length = 0;
      output.push(sectionContainer(block));
      return;
    }
    append(block);
  });
  return output;
}

// A certificate or order keeps its own heading(s) first and is sectioned
// after them.
function sectionContainer(block) {
  if (!SECTIONED_CONTAINERS.has(block.type)) return block;
  const content = block.content || [];
  let lead = 0;
  while (lead < content.length && content[lead]?.type === 'heading') lead += 1;
  return { ...block, content: [...content.slice(0, lead), ...nestBlocks(content.slice(lead))] };
}

// Returns a new document with sections nested; the input is not modified.
// Heading-titled sections are rebuilt from scratch on every call.
export function nestDocumentSections(documentJson) {
  if (documentJson?.type !== 'doc') return documentJson;
  const content = nestBlocks(unwrapSections(structuredClone(documentJson.content || [])));
  return { ...documentJson, content: content.length ? content : [{ type: 'paragraph' }] };
}

// The section outline of a document: [{ title, kind, depth, children }].
export function sectionOutline(documentJson) {
  const walk = (nodes) => (nodes || []).flatMap((node) => {
    if (node?.type === 'classActSection') {
      return [{
        title: node.attrs?.titleSource === 'heading' ? textOf(node.content?.[0]).trim() : node.attrs?.title,
        kind: node.attrs?.sectionKind || null,
        depth: node.attrs?.depth || null,
        children: walk(node.content),
      }];
    }
    if (SECTIONED_CONTAINERS.has(node?.type)) return walk(node.content);
    return [];
  });
  return walk(documentJson?.content);
}
