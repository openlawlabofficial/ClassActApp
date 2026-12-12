import { createDraftBlockId } from './utils.js';
import { hasNumberingPrefix, headingLevelFor } from './legal-numbering.js';
import {
  PARTY_ROLE_OPTIONS,
  attorneyLineContent,
  captionPartyContent,
  closingContent,
  courtHeadingContent,
  fieldNode as structuredFieldNode,
  isCourtArtifactText,
  representationContent,
  signerLineContent,
} from './recap-structured-content.js';

export { headingLevelFor };

function textNode(text) {
  return text ? [{ type: 'text', text }] : undefined;
}

export function looksLikeHeading(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 120 || /[.!?]$/.test(text)) return false;
  const words = text.split(/\s+/);
  return hasNumberingPrefix(text)
    || text.endsWith(':')
    || (words.length <= 12 && text === text.toUpperCase() && /[A-Z]/.test(text));
}

// A case caption's OCR'd text tends to keep its right-column content (case
// number, document title) trailing a ')' character even when the actual
// bracket-drawn column rule doesn't survive OCR -- confirmed on a real
// RECAP filing during this feature's development ("UNITED STATES OF
// AMERICA ) Case No. CR 05-00022", "V. ) GOVERNMENT'S MOTION TO"). Splitting
// each caption line on its first ')' is a simple, text-only heuristic that
// doesn't need per-line x-position data plumbed through the OCR pipeline --
// text with no ')' at all (most party-name/procedural lines) is treated as
// left-column content, which is also usually correct.
function splitCaptionLine(text) {
  const bracketIndex = text.indexOf(')');
  if (bracketIndex === -1) return { left: text, right: '', hasBrace: false };
  return { left: text.slice(0, bracketIndex).trim(), right: text.slice(bracketIndex + 1).trim(), hasBrace: true };
}

function tableCell(lines) {
  return {
    type: 'tableCell',
    content: (lines.length ? lines : ['']).map((line) => ({
      type: 'paragraph',
      attrs: { id: createDraftBlockId() },
      content: textNode(line),
    })),
  };
}

// The case caption has no real per-line position data in this fallback --
// no PDF text-layer geometry, no OCR layout call available -- only the
// characters themselves, via splitCaptionLine's ')' heuristic above. Each
// line still becomes its own line, though: a left segment and a right
// segment (when both are present), the right one pushed flush to the end
// via a 'auto' gap -- the ordinary CSS flex trick for "the rest of this
// line is blank space" -- NOT a ProseMirror `table`, which would claim
// grid/border/cell-selection semantics a pleading caption's page never
// actually had. A line with only one side present is an ordinary
// paragraph; there is nothing on it to split.
// The party roles a caption line can carry. Doubles as the option list the
// structure view offers for a `party-role` field, so the set a reader sees
// in the dropdown is exactly the set the importer recognises.
export { PARTY_ROLE_OPTIONS };

const CASE_NUMBER_LABEL_PATTERN = /^((?:case|civil action|civil|docket)\s*no\.?\s*[:.]?\s*)(\S.*)$/i;

function structuralElementNode(structuralRole, extraAttrs = {}) {
  return { type: 'structuralElement', attrs: { id: createDraftBlockId(), structuralRole, ...extraAttrs } };
}

// A caption's left column is a party name, a party role, or the "v."
// separator between the two sides. Only the first two are variable.
function captionLeftContent(text) {
  return captionPartyContent(text);
}

function textSegment(content, gap) {
  return { type: 'splitLineSegment', attrs: { id: createDraftBlockId(), gap }, content };
}

function captionRow(leftContent, rightContent, hasBrace = false) {
  if (!rightContent && !hasBrace) {
    return { type: 'paragraph', attrs: { id: createDraftBlockId() }, content: leftContent };
  }
  const content = [textSegment(leftContent, 0)];
  if (hasBrace) content.push(structuralElementNode('caption-brace', { gap: 'auto' }));
  if (rightContent) content.push(textSegment(rightContent, hasBrace ? 2 : 'auto'));
  return {
    type: 'splitLine',
    attrs: { id: createDraftBlockId() },
    content,
  };
}

function buildCaptionLines(captionLines) {
  const rows = captionLines.map((text) => splitCaptionLine(text));
  // The document title routinely wraps across two caption rows
  // ("GOVERNMENT'S MOTION TO" / "DISMISS INDICTMENT"). It is one title, so
  // it becomes one field carrying the line break, emitted on the first row
  // it appears on -- rather than one truncated field per visual line.
  const titleRowIndexes = rows
    .map((row, index) => (row.right && !CASE_NUMBER_LABEL_PATTERN.test(row.right) ? index : -1))
    .filter((index) => index !== -1);
  const firstTitleRow = titleRowIndexes.length ? titleRowIndexes[0] : -1;
  const titleContent = titleRowIndexes.flatMap((index, position) => (position === 0
    ? textNode(rows[index].right)
    : [{ type: 'hardBreak' }, ...textNode(rows[index].right)]));

  return rows.map((row, index) => {
    const leftContent = captionLeftContent(row.left);
    if (index === firstTitleRow) {
      return captionRow(leftContent, [
        structuredFieldNode('documentTitle', 'Document title', 'multiline', ''),
      ].map((field) => ({ ...field, content: titleContent })), row.hasBrace);
    }
    if (titleRowIndexes.includes(index)) return captionRow(leftContent, null, row.hasBrace);
    const caseNumber = row.right ? CASE_NUMBER_LABEL_PATTERN.exec(row.right) : null;
    if (caseNumber) {
      return captionRow(leftContent, [
        { type: 'text', text: caseNumber[1] },
        structuredFieldNode('caseNumber', 'Case number', 'case-number', caseNumber[2]),
      ], row.hasBrace);
    }
    return captionRow(leftContent, row.right ? textNode(row.right) : null, row.hasBrace);
  });
}

// A caption's case number always trails a "Case No." / "Civil Action No." /
// "Docket No." label; the document's title fills the right side of the
// rows after it -- the same convention (and the same pattern)
// lib/pdf-layout-structure.js's deriveCaptionFields reads from real
// coordinates. Read from the caption's own right-side text here instead,
// via splitCaptionLine -- duplicated rather than imported from
// pdf-layout-structure.js, which already imports FROM this file
// (looksLikeHeading), to avoid a circular module dependency between the
// two reconstruction paths.
const CASE_NUMBER_PATTERN = /\b(?:case|civil action|civil|docket)\s*no\.?\s*[:.]?\s*\S+/i;

function deriveCaptionFieldsFromText(captionLines) {
  let caseNumber = null;
  const titleParts = [];
  captionLines.forEach((text) => {
    const { right } = splitCaptionLine(text);
    if (!right) return;
    if (!caseNumber) {
      if (CASE_NUMBER_PATTERN.test(right)) caseNumber = right;
      return;
    }
    titleParts.push(right);
  });
  return { caseNumber, documentTitle: titleParts.length ? titleParts.join(' ') : null };
}

// A later table-role run (an exhibit list, a table of authorities -- not
// the caption, which is handled separately by buildCaptionLines) has no
// per-column x-position data available (RapidOCR/pleading-structure.js
// carry a detected line's text and region, never its column boundaries),
// so it can't be reconstructed into real multiple columns. A single-column
// bordered table -- one row per line -- is still a genuine improvement over
// letting it fall into ordinary body paragraphs: it survives as real,
// distinguishable, re-editable table structure instead of disappearing
// into flat text, even though it isn't full column fidelity.
function buildSingleColumnTable(lines) {
  return {
    type: 'table',
    content: lines.map((text) => ({ type: 'tableRow', content: [tableCell([text])] })),
  };
}

function paragraphsFrom(lines, contentForLine) {
  return lines.map((text, index) => ({
    type: 'paragraph',
    attrs: { id: createDraftBlockId() },
    content: contentForLine ? contentForLine(text, index) : textNode(text),
  }));
}

function signerParagraphs(lines, approval = false) {
  const cueOnlyPattern = approval ? /^approved\s+by\s*[:,]?\s*$/i : /^by\s*:\s*$/i;
  const cueOnly = cueOnlyPattern.test(String(lines[0] || '').trim());
  return paragraphsFrom(lines, (text, index) => {
    if (cueOnly && index === 0) return textNode(text);
    return signerLineContent(text, cueOnly ? index - 1 : index, { approval });
  });
}

// A filing's signature block is recognizable by convention (Rule 11's
// signature requirement, "Respectfully submitted," etc.) regardless of
// layout geometry -- this needs no position data, just content. Everything
// from the first cue line onward, to the end of the body text, becomes the
// signature block; everything before it is ordinary pleading body. No cue
// found means no signature block is built at all (the body just runs to
// the end) rather than guessing at where one might start.
//
// "attorney(s) for" alone is too loose -- it also matches job-title
// phrasing like "Assistant United States Attorney For The Northern Mariana
// Islands" (real letterhead text, not a signature block, confirmed on the
// filing this was built against). A real party designation essentially
// never follows "for" with "the" ("Attorney for the Plaintiff" isn't
// standard phrasing -- it's "Attorney for Plaintiff", "Attorneys for
// Defendant XYZ Corp.", "Attorney for Movant/Trustee/Creditor/..."), while
// a jurisdiction or office description almost always does ("For The
// Northern Mariana Islands", "for the Eastern District"). Excluding "for
// the" catches the job-title case without limiting real signatures to a
// fixed list of party-designation words -- known tradeoff: a genuine
// "Attorney for the Estate of ..." signature would also be excluded by
// this, which is judged the safer direction (missing a rare phrasing is
// far cheaper than misfiling letterhead as a signature block).
const SIGNATURE_CUE_PATTERN = /^respectfully submitted|^by:|attorneys?\s+for\s+(?!the\b)\S|^\/s\/|^approved by/i;

// Exported so the text-only role inference (lib/pleading-structure.js) can
// stop treating all-caps lines as section headings once the signature starts
// -- past that point an all-caps line is the signer's name, not a heading.
export function matchesSignatureCue(text) {
  return SIGNATURE_CUE_PATTERN.test(String(text || ''));
}

function splitSignatureBlock(bodyLines) {
  const cueIndex = bodyLines.findIndex((text) => SIGNATURE_CUE_PATTERN.test(text));
  if (cueIndex === -1) return { body: bodyLines, signature: [] };
  return { body: bodyLines.slice(0, cueIndex), signature: bodyLines.slice(cueIndex) };
}

// A RECAP structural node (courtHeading, captionBlock, attorneyBlock,
// representationLine, closingBlock, signatureBlock, approvalBlock -- see
// lib/tiptap-document.js) wrapping already-built child blocks.
function structuredSection(type, content, extraAttrs = {}) {
  return { type, attrs: { id: createDraftBlockId(), ...extraAttrs }, content: content.length ? content : [{ type: 'paragraph' }] };
}

// splitSignatureBlock above finds where the WHOLE signature region starts
// (any of several cues -- "Respectfully submitted", "By:", "Attorneys
// for", "/s/", "Approved by" -- see SIGNATURE_CUE_PATTERN's own reasoning),
// a boundary already proven and reused elsewhere; this decomposes that one
// region further into its real, separate parts -- the closing language,
// the primary signer, and a distinct "Approved by" concurrence -- the same
// decomposition lib/pdf-layout-structure.js's splitClosingSignatureApproval
// applies once real position data is available. Only ever called on a
// region SIGNATURE_CUE_PATTERN already matched, so "no closing text found"
// just means the region started on a different cue (a bare "By:", most
// commonly), not that detection failed.
const CLOSING_CUE_PATTERN = /^respectfully submitted/i;
const APPROVAL_CUE_PATTERN = /^approved\s+by/i;

function splitClosingSignatureApprovalLines(signatureLines) {
  if (!signatureLines.length) return { closing: [], signature: [], approval: [] };
  const approvalIndex = signatureLines.findIndex((text) => APPROVAL_CUE_PATTERN.test(text.trim()));
  const closing = CLOSING_CUE_PATTERN.test(signatureLines[0].trim()) ? signatureLines.slice(0, 1) : [];
  const signatureEnd = approvalIndex === -1 ? signatureLines.length : approvalIndex;
  return {
    closing,
    signature: signatureLines.slice(closing.length, signatureEnd).map(stripElectronicSignatureMarker),
    approval: approvalIndex === -1 ? [] : signatureLines.slice(approvalIndex),
  };
}

// An electronic signature authenticates the imported filing, but is not
// reusable template wording. Keep the signer's name while dropping only the
// filing-specific `/s/` marker that caused this region to be recognised.
function stripElectronicSignatureMarker(text) {
  return String(text || '').replace(/^\s*\/s\/\s*/i, '').trim();
}

// A signer's own name (an ALL-CAPS line -- the universal convention for a
// typed signature) and, when the line right after it is itself present,
// their title -- the text-only counterpart of
// lib/pdf-layout-structure.js's deriveSignerFields, operating on plain
// line strings instead of already-built blocks.
function deriveSignerFieldsFromText(textLines) {
  const nameIndex = textLines.findIndex((text) => {
    const trimmed = text.trim();
    return !/^(?:by\s*:|approved\s+by)/i.test(trimmed)
      && trimmed.length > 1 && /[A-Z]/.test(trimmed) && trimmed === trimmed.toUpperCase();
  });
  if (nameIndex === -1) return {};
  return {
    signerName: textLines[nameIndex]?.trim() || null,
    signerTitle: textLines[nameIndex + 1]?.trim() || null,
  };
}

// A short line -- no more than this many words, and not ending in
// sentence-terminal punctuation -- is the kind of fragment a letterhead is
// made of (a name, a title, a street address); the text-only counterpart
// of lib/pdf-layout-structure.js's detectLetterheadRun/LETTERHEAD_MAX_WORDS,
// with no position data available here to also require a single column or
// non-centered placement -- gated instead on running before ANY real
// structure (a caption or heading) has been found at all, the same
// "definitionally letterhead territory" reasoning flushBodyChunk already
// used for skipping signature-cue detection on a document's opening lines.
const LETTERHEAD_MAX_WORDS = 12;
const LETTERHEAD_SENTENCE_END_PATTERN = /[.!?:;"'’”)\]]\s*$/;
const REPRESENTATION_LINE_PATTERN = /^attorneys?\s+for\s+(.+)$/i;

function looksLikeLetterheadLines(textLines) {
  return textLines.length >= 2 && textLines.every((text) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    return wordCount <= LETTERHEAD_MAX_WORDS && !LETTERHEAD_SENTENCE_END_PATTERN.test(trimmed);
  });
}

// Builds the attorneyBlock (+ a split-out representationLine, when the
// block's own last line is the "Attorneys for ..." convention that closes
// a real letterhead) for one qualifying body chunk.
function buildLetterheadBlocks(textLines) {
  const lastLine = textLines[textLines.length - 1].trim();
  const representationMatch = lastLine.match(REPRESENTATION_LINE_PATTERN);
  const attorneyLines = representationMatch ? textLines.slice(0, -1) : textLines;
  const blocks = [];
  if (attorneyLines.length) {
    blocks.push(structuredSection('attorneyBlock', paragraphsFrom(attorneyLines, attorneyLineContent), { attorneyName: attorneyLines[0].trim() || null }));
  }
  if (representationMatch) {
    blocks.push(structuredSection('representationLine', paragraphsFrom([lastLine], representationContent), { party: representationMatch[1]?.trim() || null }));
  }
  return blocks;
}

// The caller checks for a recognised title or table before converting classified lines.
export function pleadingLinesToTiptapDocument(classifiedLines) {
  const sourceLines = Array.isArray(classifiedLines) ? classifiedLines : [];
  const lines = sourceLines.filter((line) => !isCourtArtifactText(line?.text));
  const blocks = [];

  // A caption is one contiguous run of table-role lines -- in practice this
  // is the first such run, at the top of the document. Later table-role
  // runs (a real table elsewhere in the filing -- an exhibit list, a table
  // of authorities) become their own standalone single-column table block,
  // via buildSingleColumnTable below, instead of being flattened into
  // ordinary body paragraphs.
  let captionBuilt = false;
  // The FIRST run of title-role lines is the court name and district/
  // division, grouped into one courtHeading node (see
  // lib/pdf-layout-structure.js's identical convention for the geometry
  // path). A later title-role run (a numbered mid-document heading, most
  // commonly) is real document structure too, but not the filing's own
  // court heading -- it becomes plain heading nodes directly, not wrapped.
  let courtHeadingBuilt = false;
  let bodyBuffer = [];
  // Signature-block detection is skipped only for the very first body
  // chunk, before any caption or heading has been established -- that's
  // definitionally letterhead (case number, court name, or a filing's
  // title haven't appeared yet), which can (and, on a real filing, does)
  // coincidentally contain phrasing the signature-cue check would
  // otherwise misfire on ("Assistant United States Attorney For The
  // Northern Mariana Islands" -- a job title, not a signature block,
  // confirmed on the filing this was built against). That same "before any
  // structure at all" chunk is also the ONLY one checked for a letterhead
  // shape (looksLikeLetterheadLines) -- a later body chunk is definitely
  // past the letterhead already. Once structure has started, every later
  // body chunk IS checked for a signature -- including ones flushed
  // mid-document, not just the final one -- because a real signature can
  // legitimately be followed by a further section (a Certificate of
  // Service, for instance): only checking the last chunk would silently
  // drop "Respectfully submitted" and the signer into plain body text the
  // moment anything else follows the signature.
  let structureStarted = false;
  const flushBodyChunk = (checkSignature) => {
    if (!bodyBuffer.length) return;
    const { body, signature } = checkSignature ? splitSignatureBlock(bodyBuffer) : { body: bodyBuffer, signature: [] };
    if (body.length) {
      if (!structureStarted && looksLikeLetterheadLines(body)) {
        blocks.push(...buildLetterheadBlocks(body));
      } else {
        blocks.push(...paragraphsFrom(body));
      }
    }
    if (signature.length) {
      const { closing, signature: signatureLines, approval } = splitClosingSignatureApprovalLines(signature);
      if (closing.length) blocks.push(structuredSection('closingBlock', paragraphsFrom(closing, closingContent)));
      if (signatureLines.length) blocks.push(structuredSection('signatureBlock', signerParagraphs(signatureLines), deriveSignerFieldsFromText(signatureLines)));
      if (approval.length) blocks.push(structuredSection('approvalBlock', signerParagraphs(approval, true), deriveSignerFieldsFromText(approval)));
    }
    bodyBuffer = [];
  };
  const flushBody = () => flushBodyChunk(structureStarted);

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.role === 'table') {
      const tableLines = [];
      while (index < lines.length && lines[index].role === 'table') {
        tableLines.push(lines[index].text);
        index += 1;
      }
      flushBody();
      // Only the first table-role run is the case caption (its ')'-column
      // convention only makes sense there, at the top of the document) --
      // any later run RapidLayout also classifies as `table` (an exhibit
      // list, a table of authorities) is a real, separate table elsewhere
      // in the filing, not a second caption.
      if (!captionBuilt) {
        blocks.push(structuredSection(
          'captionBlock',
          // The rule beneath a caption is drawn furniture, not text -- a
          // real node so it renders in document order and so deleting it is
          // an event the editor can intercept.
          [...buildCaptionLines(tableLines), structuralElementNode('caption-rule')],
          deriveCaptionFieldsFromText(tableLines),
        ));
        captionBuilt = true;
      } else {
        blocks.push(buildSingleColumnTable(tableLines));
      }
      structureStarted = true;
      continue;
    }
    if (line.role === 'title') {
      // Adjacent title lines (e.g. "UNITED STATES DISTRICT COURT" /
      // "NORTHERN MARIANA ISLANDS") are one visual heading block, not two --
      // grouping them avoids a stray gap between lines that belong together.
      // A later, non-adjacent title match (a mid-document section heading)
      // still gets its own separate block, since grouping is purely by
      // adjacency here.
      flushBody();
      const titleLines = [];
      while (index < lines.length && lines[index].role === 'title') {
        titleLines.push(lines[index].text);
        index += 1;
      }
      const headingNodes = titleLines.map((text, titleIndex) => ({
        type: 'heading',
        // A numbered mid-document heading ("II. ARGUMENT", "A. Jurisdiction")
        // nests at its real depth; a non-numbered one (the court name above
        // the caption, an ALL-CAPS title) keeps the flat default -- see
        // lib/legal-numbering.js.
        attrs: { level: headingLevelFor(text), id: createDraftBlockId() },
        content: !courtHeadingBuilt ? courtHeadingContent(text, titleIndex) : textNode(text),
      }));
      if (!courtHeadingBuilt) {
        blocks.push(structuredSection('courtHeading', headingNodes));
        courtHeadingBuilt = true;
      } else {
        blocks.push(...headingNodes);
      }
      structureStarted = true;
      continue;
    }
    bodyBuffer.push(line.text);
    index += 1;
  }
  // The final chunk is always eligible for signature detection, even if no
  // caption/title was ever found anywhere in the document (a short filing
  // can end with "Respectfully submitted" without RapidLayout ever having
  // classified anything else as title/table) -- there's no letterhead risk
  // at the true end of the document the way there is at its start.
  flushBodyChunk(true);

  return { schemaVersion: 2, type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

// plainTextToTiptapDocument accepts either a plain string (every source
// with no real typography of its own: HTML/TXT/Markdown import,
// CourtListener OCR text, a RECAP-resolved override string) or an array of
// { text, bold, italic, fontSize } line objects -- the shape
// extractPdfText's `pageLines` produces for a genuine local PDF import,
// where that signal actually exists (confirmed empirically: pdf.js only
// exposes real bold/italic per font resource via
// `page.commonObjs.get(item.fontName)` after `page.getOperatorList()`, see
// app.js's extractPdfText). A bare string is normalized into the same
// per-line shape with every signal defaulted off, so both callers share one
// paragraph/heading-grouping algorithm below instead of duplicating it.
function normalizeTextLines(input) {
  if (Array.isArray(input)) {
    return input.map((line) => (typeof line === 'string'
      ? { text: line, bold: false, italic: false, fontSize: 0 }
      : { text: String(line?.text || ''), bold: line?.bold === true, italic: line?.italic === true, fontSize: Number(line?.fontSize) || 0 }));
  }
  return String(input || '').replace(/\r\n?/g, '\n').split('\n').map((text) => ({ text, bold: false, italic: false, fontSize: 0 }));
}

// The font size a line needs to clear, relative to the document's own most
// common font size, to count as an *additional* heading signal on top of
// looksLikeHeading's text-pattern check -- a real filing's heading is
// usually meaningfully larger than its body text, not just a point or two.
const HEADING_FONT_SIZE_RATIO = 1.3;

// The single most common value in a list of font sizes, used as a proxy for
// a document's body-text size -- more robust than an average, which a
// handful of large heading lines would skew upward.
function modeFontSize(sizes) {
  const counts = new Map();
  let bestSize = 0;
  let bestCount = 0;
  sizes.forEach((size) => {
    const count = (counts.get(size) || 0) + 1;
    counts.set(size, count);
    if (count > bestCount) {
      bestCount = count;
      bestSize = size;
    }
  });
  return bestSize;
}

// A merged paragraph's lines don't all necessarily share the same
// bold/italic state (a single inline emphasis inside an otherwise plain
// paragraph is common and legitimate) -- collapsing the whole paragraph to
// one text node would either lose that formatting or wrongly spread it
// across the whole paragraph. Adjacent lines with the same bold/italic
// state merge into one run; a change in state starts a new one, each
// becoming its own marked text node -- the same multi-run-per-paragraph
// shape htmlToTiptapDocument/lib/tiptap-document.js's HTML mark handling
// already produces from <strong>/<em> spans.
function buildParagraphContent(bufferLines) {
  const runs = [];
  bufferLines.forEach((line) => {
    const text = line.text.trim();
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.bold === line.bold && last.italic === line.italic) {
      last.text += ` ${text}`;
    } else {
      runs.push({ text: (runs.length ? ' ' : '') + text, bold: line.bold, italic: line.italic });
    }
  });
  return runs.map((run) => {
    const marks = [];
    if (run.bold) marks.push({ type: 'bold' });
    if (run.italic) marks.push({ type: 'italic' });
    return { type: 'text', text: run.text, ...(marks.length ? { marks } : {}) };
  });
}

export function plainTextToTiptapDocument(rawInput) {
  const lines = normalizeTextLines(rawInput);
  const modalFontSize = modeFontSize(lines.map((line) => line.fontSize).filter((size) => size > 0));
  // A line meaningfully larger than the document's own most common font
  // size is treated as an *additional* heading signal, checked per-line
  // (not deferred to a merged paragraph's max) so a single large-font line
  // surrounded by ordinary body text is still pulled out on its own --
  // additive to looksLikeHeading's text-pattern check, not a replacement,
  // since pattern-matching still catches numbered/lettered headings that
  // aren't visually larger.
  const isLargeFont = (line) => modalFontSize > 0 && line.fontSize >= modalFontSize * HEADING_FONT_SIZE_RATIO;

  const parts = [];
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    const content = buildParagraphContent(buffer);
    if (content.length) parts.push({ type: 'paragraph', content });
    buffer = [];
  };
  lines.forEach((line) => {
    const text = line.text.trim();
    if (!text) return flush();
    if (looksLikeHeading(text) || isLargeFont(line)) {
      flush();
      parts.push({ type: 'heading', text: text.replace(/:$/, '') });
      return;
    }
    buffer.push({ ...line, text });
  });
  flush();
  const blocks = parts.map((part) => (part.type === 'heading'
    ? { type: 'heading', attrs: { level: headingLevelFor(part.text), id: createDraftBlockId() }, content: textNode(part.text) }
    : { type: 'paragraph', attrs: { id: createDraftBlockId() }, content: part.content }));
  return { schemaVersion: 2, type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

function inlineContent(element) {
  const text = String(element?.textContent || '').replace(/\s+/g, ' ').trim();
  return textNode(text);
}

function blockText(element) {
  if (element.tagName !== 'LI') return String(element.textContent || '').replace(/\s+/g, ' ').trim();

  // A list item's textContent includes all of its nested list items. Remove
  // those descendants from a clone so each nested item becomes its own block.
  const clone = element.cloneNode(true);
  clone.querySelectorAll('li').forEach((nestedItem) => nestedItem.remove());
  return String(clone.textContent || '').replace(/\s+/g, ' ').trim();
}

const SUPPORTED_HTML_BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,table';

export function htmlToTiptapDocument(html, parser = globalThis.DOMParser) {
  if (!parser) throw new Error('HTML conversion requires DOMParser support.');
  const doc = new parser().parseFromString(String(html || ''), 'text/html');
  const content = [];
  doc.body.querySelectorAll(SUPPORTED_HTML_BLOCKS).forEach((element) => {
    if (element.closest('table') && element.tagName !== 'TABLE') return;
    const owningBlock = element.parentElement?.closest(SUPPORTED_HTML_BLOCKS);
    if (owningBlock && !(element.tagName === 'LI' && owningBlock.tagName === 'LI')) return;
    const text = blockText(element);
    if (!text) return;
    const tag = element.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      content.push({ type: 'heading', attrs: { level: Math.min(3, Number(tag[1])), id: createDraftBlockId() }, content: inlineContent(element) });
    } else {
      content.push({ type: 'paragraph', attrs: { id: createDraftBlockId() }, content: textNode(tag === 'li' ? `• ${text}` : text) });
    }
  });
  return { schemaVersion: 2, type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

export function createConvertedTemplate({ name, document, source = 'local', description = '' }) {
  return {
    id: crypto.randomUUID(),
    name: String(name || 'Imported document').trim(),
    description,
    document,
    source,
    schemaVersion: 2,
    createdAt: new Date().toISOString(),
  };
}
