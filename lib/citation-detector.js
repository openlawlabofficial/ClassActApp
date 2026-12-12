// Finds legal citations in plain text: case reporters (federal, regional
// and the commonest state reporters), Westlaw and Lexis cites, statutes and
// regulations, court rules, and short forms ("Id. at 5", "Roe, 410 U.S. at
// 120", "Smith, supra"). A case cite extends back over its case name
// ("Roe v. Wade, ") and forward over its parenthetical ("(9th Cir. 2001)").
//
// Each match is { start, end, raw, normalized, kind, components }:
//   kind        'reporter' | 'wl' | 'lexis' | 'statute' | 'regulation' |
//               'rule' | 'short'
//   normalized  whitespace collapsed, dashes made plain, reporter
//               abbreviations in their standard spacing
//   components  the parts read from the cite (volume, reporter, page, pin,
//               caseName, court, year, title, section, ...)
//
// Detection runs locally and needs no network; lib/citation-search.js adds
// CourtListener lookup on top for verification.

// Reporter abbreviations, written with \s* where spacing varies in practice.
// Longer forms come first so "F. Supp. 2d" wins over "F.".
const REPORTERS = [
  ['U.S.', 'U\\.\\s?S\\.'],
  ['S. Ct.', 'S\\.\\s?Ct\\.'],
  ['L. Ed. 2d', 'L\\.\\s?Ed\\.\\s?2d'],
  ['L. Ed.', 'L\\.\\s?Ed\\.'],
  ['F. Supp. 3d', 'F\\.\\s?Supp\\.?\\s?3d'],
  ['F. Supp. 2d', 'F\\.\\s?Supp\\.?\\s?2d'],
  ['F. Supp.', 'F\\.\\s?Supp\\.'],
  ["F. App'x", "F\\.\\s?App['’]x"],
  ['F.4th', 'F\\.\\s?4th'],
  ['F.3d', 'F\\.\\s?3d'],
  ['F.2d', 'F\\.\\s?2d'],
  ['F.', 'F\\.'],
  ['B.R.', 'B\\.\\s?R\\.'],
  ['Fed. Cl.', 'Fed\\.\\s?Cl\\.'],
  ['A.3d', 'A\\.\\s?3d'],
  ['A.2d', 'A\\.\\s?2d'],
  ['P.3d', 'P\\.\\s?3d'],
  ['P.2d', 'P\\.\\s?2d'],
  ['N.E.3d', 'N\\.\\s?E\\.\\s?3d'],
  ['N.E.2d', 'N\\.\\s?E\\.\\s?2d'],
  ['N.E.', 'N\\.\\s?E\\.'],
  ['N.W.2d', 'N\\.\\s?W\\.\\s?2d'],
  ['N.W.', 'N\\.\\s?W\\.'],
  ['S.E.2d', 'S\\.\\s?E\\.\\s?2d'],
  ['S.E.', 'S\\.\\s?E\\.'],
  ['S.W.3d', 'S\\.\\s?W\\.\\s?3d'],
  ['S.W.2d', 'S\\.\\s?W\\.\\s?2d'],
  ['S.W.', 'S\\.\\s?W\\.'],
  ['So. 3d', 'So\\.\\s?3d'],
  ['So. 2d', 'So\\.\\s?2d'],
  ['So.', 'So\\.'],
  ['Cal. Rptr. 3d', 'Cal\\.\\s?Rptr\\.\\s?3d'],
  ['Cal. Rptr. 2d', 'Cal\\.\\s?Rptr\\.\\s?2d'],
  ['Cal. App. 5th', 'Cal\\.\\s?App\\.\\s?5th'],
  ['Cal. App. 4th', 'Cal\\.\\s?App\\.\\s?4th'],
  ['Cal. 5th', 'Cal\\.\\s?5th'],
  ['Cal. 4th', 'Cal\\.\\s?4th'],
  ['N.Y.S.3d', 'N\\.\\s?Y\\.\\s?S\\.\\s?3d'],
  ['N.Y.S.2d', 'N\\.\\s?Y\\.\\s?S\\.\\s?2d'],
  ['N.Y.3d', 'N\\.\\s?Y\\.\\s?3d'],
  ['N.Y.2d', 'N\\.\\s?Y\\.\\s?2d'],
  ['A.D.3d', 'A\\.\\s?D\\.\\s?3d'],
  ['Ill. Dec.', 'Ill\\.\\s?Dec\\.'],
  ['Ill. 2d', 'Ill\\.\\s?2d'],
  ['Mass.', 'Mass\\.'],
  ['Wash. 2d', 'Wash\\.\\s?2d'],
];

const LEARNED = { reporters: [] };

// Reporter abbreviations learned from citations the user marked by hand
// (see app.js, "Use citations to improve detector"); kept in this browser.
export function setLearnedReporters(reporters) {
  LEARNED.reporters = (Array.isArray(reporters) ? reporters : [])
    .map((value) => String(value || '').trim())
    .filter((value) => value && value.length <= 24 && /[A-Za-z]/.test(value) && /^[A-Za-z0-9.' ]+$/.test(value));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function reporterAlternation() {
  const learned = LEARNED.reporters
    .filter((value) => !REPORTERS.some(([canonical]) => canonical === value))
    .map((value) => [value, escapeRegExp(value).replace(/\\\.\s+/g, '\\.\\s?').replace(/ /g, '\\s?')]);
  return [...REPORTERS, ...learned].sort((a, b) => b[1].length - a[1].length).map(([, pattern]) => pattern).join('|');
}

function canonicalReporter(raw) {
  const compact = raw.replace(/\s+/g, '').replace(/’/g, "'").toLowerCase();
  const known = REPORTERS.find(([canonical]) => canonical.replace(/\s+/g, '').toLowerCase() === compact);
  if (known) return known[0];
  const learned = LEARNED.reporters.find((value) => value.replace(/\s+/g, '').toLowerCase() === compact);
  return learned || raw.replace(/\s+/g, ' ').trim();
}

const PIN = '(?:\\s*,\\s*(\\d{1,5})(?:\\s*[-–—]\\s*(\\d{1,5}))?)?';
const STATE_CODE_NAMES = '(?:Cal|N\\.Y|Tex|Fla|Ill|Mass|Pa|Ohio|Mich|Ga|N\\.J|Va|Wash|Ariz|Colo|Md|Minn|Mo|Or|Wis|Conn|Ind|La|Nev|Tenn|Ala|Ky|Okla|S\\.C|N\\.C|Utah|Iowa|Kan|Ark|Miss|Neb|Haw|Idaho|Me|N\\.H|N\\.M|R\\.I|Vt|W\\.Va|Wyo|Del|D\\.C|Alaska|Mont|N\\.D|S\\.D)\\.';

function buildPatterns() {
  const reporters = reporterAlternation();
  return {
    reporter: new RegExp(`\\b(\\d{1,4})\\s+(${reporters})\\s+(\\d{1,5})${PIN}`, 'g'),
    reporterAt: new RegExp(`\\b(\\d{1,4})\\s+(${reporters})\\s+at\\s+(\\d{1,5})(?:\\s*[-–—]\\s*(\\d{1,5}))?`, 'g'),
    wl: /\b(\d{4})\s+WL\s+(\d{4,})(?:\s*,\s*at\s+\*(\d+))?/gi,
    lexis: /\b(\d{4})\s+(U\.S\.\s?(?:Dist\.|App\.)\s?)?LEXIS\s+(\d{2,})(?:\s*,\s*at\s+\*(\d+))?/g,
    usc: /\b(\d{1,2})\s+U\.\s?S\.\s?C\.(?:\s?A\.)?\s+(§§?)\s*(\d+[a-z]?(?:-\d+[a-z]?)?)((?:\([a-zA-Z0-9]{1,4}\))*)(?:\s*(?:[-–—]|to|and|,)\s*(\d+[a-z]?(?:\([a-zA-Z0-9]{1,4}\))*))?/g,
    cfr: /\b(\d{1,2})\s+C\.\s?F\.\s?R\.\s+(?:§§?\s*)?(\d+(?:\.\d+)?)((?:\([a-zA-Z0-9]{1,4}\))*)/g,
    stateCode: new RegExp(`\\b(${STATE_CODE_NAMES}(?:\\s+(?:[A-Z][A-Za-z]*\\.?|&)){0,5}\\s+Code(?:\\s+Ann\\.)?)\\s+(§§?)\\s*(\\d+(?:[.:-]\\d+)*[a-z]?)((?:\\([a-zA-Z0-9]{1,4}\\))*)`, 'g'),
    federalRule: /\bFed\.\s?R\.\s?(Civ|Crim|Evid|App|Bankr)\.(?:\s?P\.)?\s+(\d+(?:\.\d+)?)((?:\([a-zA-Z0-9]{1,4}\))*)/g,
    localRule: /\b((?:(?:Civil|Civ\.|Criminal|Crim\.)\s+)?(?:L\.\s?R\.|Local\s+(?:Civil\s+)?Rule|LR|L\.\s?Civ\.\s?R\.))\s+(\d+(?:[.-]\d+)*[a-z]?)((?:\([a-zA-Z0-9]{1,4}\))*)/g,
    id: /\b(Id\.|Ibid\.)(?:\s+at\s+(\d{1,5})(?:\s*[-–—]\s*(\d{1,5}))?)?/g,
    supra: /\b([A-Z][A-Za-z'’.&-]{1,40}),\s+supra(?:,\s+(?:at\s+)?(\d{1,5})(?:\s*[-–—]\s*(\d{1,5}))?)?/g,
  };
}

function collapse(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function plainDashes(value) {
  return value.replace(/[–—]/g, '-');
}

function collect(text, pattern, build) {
  pattern.lastIndex = 0;
  const matches = [];
  let match = pattern.exec(text);
  while (match) {
    const built = build(match);
    if (built) matches.push(built);
    match = pattern.exec(text);
  }
  return matches;
}

function make(match, kind, normalized, components) {
  return { start: match.index, end: match.index + match[0].length, raw: match[0], normalized, kind, components };
}

// "Roe v. Wade, " or "In re Apple Inc. Sec. Litig., " directly before a
// reporter cite: walks back over the case name to a sentence or signal
// boundary.
const SIGNALS = /(?:^|[.;:!?]\s+|\(\s*)(?:(?:see|see also|see, e\.g\.,|e\.g\.,|cf\.|but see|but cf\.|accord|compare|contra|citing|quoting)\s+)?$/i;
function caseNameBefore(text, start) {
  const window = text.slice(Math.max(0, start - 160), start);
  // An inline object (U+FFFC: a citation or footnote node) or a line break
  // ends a case name.
  const match = /((?:In re|Ex parte|In the Matter of)\s+[^,;()\ufffc\n]{2,100}?|[A-Z][^,;()\ufffc\n]{0,80}?\s+v\.\s+[^;()\ufffc\n]{1,80}?),\s*$/.exec(window);
  if (!match) return null;
  let name = match[1];
  // Drop leading signal words and sentence fragments.
  const prefix = window.slice(0, match.index);
  name = name.replace(/^(?:see also|see, e\.g\.,|see|e\.g\.,|cf\.|but see|accord|compare|citing|quoting)\s+/i, '');
  const words = name.split(/\s+/);
  if (words.length > 16) return null;
  if (!/(?:^|\s)v\.\s/.test(name) && !/^(?:In re|Ex parte|In the Matter of)\s/.test(name)) return null;
  // The name must start a sentence, follow a signal or open a parenthesis;
  // otherwise it is ordinary prose that happens to contain "v.".
  if (prefix && !SIGNALS.test(prefix) && !/[\s(]$/.test(prefix)) return null;
  const nameStart = start - window.length + match.index + match[0].indexOf(name);
  // A parallel cite before this one ("State v. Kelly, 97 N.J. 178, 478
  // A.2d 364") is part of the citation's span but not of the name.
  return { name: collapse(name.replace(/,\s*\d{1,4}\s+[A-Z][^,]*\d.*$/, '')), start: nameStart };
}

// "(9th Cir. 2001)", "(1973)", "(N.D. Cal. Mar. 3, 2020)" directly after.
function parentheticalAfter(text, end) {
  const match = /^\s*\(([^()]{0,60}?\b(1[789]\d{2}|20\d{2}))\)/.exec(text.slice(end, end + 80));
  if (!match) return null;
  const inner = collapse(match[1]);
  const court = collapse(inner.replace(/\b(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)\.?\s+\d{1,2},?\s+/, '').replace(/\s*\d{4}$/, ''));
  return { end: end + match[0].length, court: court || null, year: match[2] };
}

function withCaseContext(text, match) {
  const name = caseNameBefore(text, match.start);
  const paren = parentheticalAfter(text, match.end);
  if (!name && !paren) return match;
  const start = name ? name.start : match.start;
  const end = paren ? paren.end : match.end;
  const raw = text.slice(start, end);
  return {
    ...match,
    start,
    end,
    raw,
    normalized: collapse(plainDashes(`${name ? `${name.name}, ` : ''}${match.normalized}${paren ? ` (${collapse(text.slice(match.end, paren.end)).replace(/^\(|\)$/g, '')})` : ''}`)),
    components: { ...match.components, caseName: name?.name || null, court: paren?.court || null, year: paren?.year || null },
  };
}

function resolveOverlaps(matches) {
  const priority = { reporter: 0, wl: 1, lexis: 1, statute: 2, regulation: 2, rule: 3, short: 4 };
  const sorted = [...matches].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || priority[a.kind] - priority[b.kind]);
  const resolved = [];
  for (const match of sorted) {
    const last = resolved[resolved.length - 1];
    if (!last || match.start >= last.end) {
      resolved.push(match);
      continue;
    }
    if (match.end - match.start > last.end - last.start) resolved[resolved.length - 1] = match;
  }
  return resolved;
}

export function detectCitations(text, { context = true } = {}) {
  if (!text) return [];
  const patterns = buildPatterns();
  const matches = [
    ...collect(text, patterns.reporter, (m) => {
      const reporter = canonicalReporter(m[2]);
      const pin = m[4] ? `, ${m[4]}${m[5] ? `-${m[5]}` : ''}` : '';
      return make(m, 'reporter', `${m[1]} ${reporter} ${m[3]}${pin}`, { volume: m[1], reporter, page: m[3], pinStart: m[4] || null, pinEnd: m[5] || null });
    }),
    ...collect(text, patterns.reporterAt, (m) => {
      const reporter = canonicalReporter(m[2]);
      return make(m, 'short', `${m[1]} ${reporter} at ${m[3]}${m[4] ? `-${m[4]}` : ''}`, { volume: m[1], reporter, pinStart: m[3], pinEnd: m[4] || null, form: 'at' });
    }),
    ...collect(text, patterns.wl, (m) => make(m, 'wl', `${m[1]} WL ${m[2]}${m[3] ? `, at *${m[3]}` : ''}`, { year: m[1], reporter: 'WL', number: m[2], pinpoint: m[3] ? `*${m[3]}` : null })),
    ...collect(text, patterns.lexis, (m) => make(m, 'lexis', collapse(m[0]), { year: m[1], reporter: 'LEXIS', number: m[3], pinpoint: m[4] ? `*${m[4]}` : null })),
    ...collect(text, patterns.usc, (m) => make(m, 'statute', collapse(plainDashes(m[0])).replace(/U\.\s?S\.\s?C\.(\s?A\.)?/, (code, annotated) => (annotated ? 'U.S.C.A.' : 'U.S.C.')), { title: m[1], code: 'U.S.C.', section: `${m[3]}${m[4] || ''}` })),
    ...collect(text, patterns.cfr, (m) => make(m, 'regulation', `${m[1]} C.F.R. § ${m[2]}${m[3] || ''}`, { title: m[1], code: 'C.F.R.', section: `${m[2]}${m[3] || ''}` })),
    ...collect(text, patterns.stateCode, (m) => make(m, 'statute', collapse(`${m[1]} ${m[2]} ${m[3]}${m[4] || ''}`), { code: collapse(m[1]), section: `${m[3]}${m[4] || ''}` })),
    ...collect(text, patterns.federalRule, (m) => {
      const kind = m[1].toLowerCase();
      const body = kind === 'evid' ? 'Fed. R. Evid.' : `Fed. R. ${m[1]}. P.`;
      return make(m, 'rule', `${body} ${m[2]}${m[3] || ''}`, { rules: body, rule: `${m[2]}${m[3] || ''}` });
    }),
    ...collect(text, patterns.localRule, (m) => make(m, 'rule', collapse(`${m[1]} ${m[2]}${m[3] || ''}`), { rules: collapse(m[1]), rule: `${m[2]}${m[3] || ''}` })),
    ...collect(text, patterns.id, (m) => make(m, 'short', plainDashes(collapse(m[0])), { form: 'id', pinStart: m[2] || null, pinEnd: m[3] || null })),
    ...collect(text, patterns.supra, (m) => (/^(?:See|Cf|But|Id|And|The|In)$/.test(m[1]) ? null
      : make(m, 'short', plainDashes(collapse(m[0])), { form: 'supra', caseName: m[1], pinStart: m[2] || null, pinEnd: m[3] || null }))),
  ];
  const contextual = context
    ? matches.map((match) => (match.kind === 'reporter' || match.kind === 'wl' || match.kind === 'lexis' ? withCaseContext(text, match) : match))
    : matches;
  return resolveOverlaps(contextual);
}

// The node type a detected citation becomes (lib/tiptap-document.js
// CITATION_TYPES).
export function citationTypeFor(match) {
  if (!match) return 'other';
  if (match.kind === 'reporter' || match.kind === 'wl' || match.kind === 'lexis') return 'case';
  if (match.kind === 'statute') return 'statute';
  if (match.kind === 'regulation') return 'regulation';
  if (match.kind === 'rule') return 'rule';
  if (match.kind === 'short') return 'short';
  return 'other';
}

// The reporter part of a cite the user marked by hand, when the detector
// did not know it ("12 Haw. App. 345" -> "Haw. App."), for learning.
export function reporterFromCitationText(text) {
  const match = /\b\d{1,4}\s+([A-Z][A-Za-z.' ]{0,22}?[A-Za-z.'])\s+\d{1,5}\b/.exec(String(text || ''));
  if (!match || !/\./.test(match[1])) return null;
  return match[1].replace(/\s+/g, ' ').trim();
}

export const __private__ = {
  normalizeReporterToken: canonicalReporter,
  resolveOverlaps,
  caseNameBefore,
};
