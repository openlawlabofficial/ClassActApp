// Standard US legal-drafting section numbering: Roman numerals for
// top-level sections, capital letters for subsections, arabic numbers for
// sub-subsections, and lowercase letters for the level below that -- the
// same depth-keyed convention codified in the US Code's own markup (USLM)
// and in Akoma Ntoso, the OASIS standard XML schema for legislative and
// judicial documents, and the multilevel "legal" numbering style built
// into word processors. A motion's ARGUMENT section reads "I. ... A. ...
// 1. ... a. ..." precisely because this convention is what legal drafting
// is taught to use, not an arbitrary pattern this file invented.
//
// Shared between lib/document-template-converter.js (the text-only
// reconstruction path) and lib/pdf-layout-structure.js (the geometry
// path) so both recognize exactly the same numbering as a section
// boundary, at exactly the same depth, instead of two independently
// drifting definitions of "is this a heading."

const ROMAN_NUMERAL = /^([IVXLCDM]{1,7})[.)]\s+(?=\S)/;
const CAPITAL_LETTER = /^([A-Z])[.)]\s+(?=\S)/;
const ARABIC_NUMBER = /^(\d+(?:\.\d+)*)[.)]\s+(?=\S)/;
// Both delimiters can't be optional at once -- "a" followed by a space is
// just the start of ordinary prose ("a motion should be granted"), not a
// depth-4 marker. Require either the parenthesized form ("(a)") or a
// trailing "." / ")" ("a." / "a)").
const LOWER_LETTER = /^(?:\(([a-z])\)|([a-z])[.)])\s+(?=\S)/;
// The level below lower-case letters: lower-case Roman numerals, "i." /
// "(ii)" / "iv)". Only numerals written with i, v and x (up to xxxix)
// count, so the ordinary letters "c." and "d." stay letters. A lone "i.",
// "v." or "x." is read as a numeral, as a lone "I." is: a list of lettered
// subsections rarely runs to the ninth letter.
const LOWER_ROMAN = /^(?:\((x{0,3}(?:ix|iv|v?i{0,3}))\)|(x{0,3}(?:ix|iv|v?i{0,3}))[.)])\s+(?=\S)/;
const isLowerRoman = (text) => {
  const match = LOWER_ROMAN.exec(text);
  return Boolean(match && (match[1] || match[2]));
};

// A line's legal-numbering depth -- 1 for "I.", 2 for "A.", 3 for "1.",
// 4 for "a." / "(a)", 5 for "i." / "(ii)" -- or null when it doesn't open with a recognized
// prefix at all. Checked in that order: a bare capital letter that also
// happens to be a valid Roman numeral (I, V, X, L, C, D, M) resolves to
// depth 1, since a lone top-level section marker is far more common in a
// real filing than a subsection landing nine-or-more letters deep on
// exactly one of those seven.
export function numberingDepth(text) {
  const value = String(text || '');
  if (ROMAN_NUMERAL.test(value)) return 1;
  if (CAPITAL_LETTER.test(value)) return 2;
  if (ARABIC_NUMBER.test(value)) return 3;
  if (isLowerRoman(value)) return 5;
  if (LOWER_LETTER.test(value)) return 4;
  return null;
}

// Whether a line opens with ANY recognized legal-numbering prefix, when
// only "is this a section marker at all" matters, not which depth.
export function hasNumberingPrefix(text) {
  return numberingDepth(text) !== null;
}

// Maps a heading's legal-numbering depth onto a ProseMirror heading level,
// so "I." / "A." / "1." / "a." / "i." nest as real, distinguishable levels
// (2/3/4/5/6) instead of every detected heading flattening to the same one.
// A heading with no numbering prefix at all (an ALL-CAPS court name, a
// line ending in ':') keeps the previous flat default of 2 -- there is no
// depth signal available to nest it by.
export function headingLevelFor(text) {
  const depth = numberingDepth(text);
  return depth ? Math.min(6, depth + 1) : 2;
}
