/**
 * Lightweight text features for free-text narratives ("what happened").
 * Narratives are never analysed as raw strings; instead the engine derives
 * transparent "mentions <term>" indicators for terms that recur across a
 * meaningful share of participants. These are flagged as lower-reliability
 * derived characteristics, because wording varies between people.
 */

const STOPWORDS = new Set(`a about above after again against all am an and any are as at be because been before being below between both but by
can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its
itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the
their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will
with would you your yours yourself yourselves also told said get got go went one two three would us every per even still within without another may might
must shall like make made many much via etc ever never always lot lots really since around across upon onto them`.split(/\s+/));

/** Light suffix stripping so "shifts"/"shift", "managers"/"manager" match. */
export function stem(token) {
  if (token.length <= 4) return token;
  if (token.endsWith('ies') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('sses')) return token.slice(0, -2);
  if (token.endsWith('ss') || token.endsWith('us') || token.endsWith('is')) return token;
  if (token.endsWith('s')) return token.slice(0, -1);
  return token;
}

/** Distinct content terms in a text. */
export function contentTerms(text) {
  if (typeof text !== 'string') return [];
  const tokens = text.toLowerCase().replace(/[’']/g, '').match(/[a-z][a-z0-9-]{2,}/g) || [];
  const out = new Set();
  for (const raw of tokens) {
    const token = raw.replace(/^-+|-+$/g, '');
    if (token.length < 3 || STOPWORDS.has(token)) continue;
    out.add(stem(token));
  }
  return [...out];
}

/**
 * Picks recurring terms: present in at least `minCount` texts and between
 * `minShare` and `maxShare` of the non-empty texts. Ties break alphabetically
 * so selection is deterministic.
 * @param {(string|null)[]} texts
 */
export function selectKeywords(texts, { minCount = 3, minShare = 0.05, maxShare = 0.7, maxTerms = 15 } = {}) {
  const df = new Map();
  let nonEmpty = 0;
  const termsPerRow = texts.map((text) => {
    const terms = contentTerms(text);
    if (terms.length) nonEmpty += 1;
    for (const term of terms) df.set(term, (df.get(term) || 0) + 1);
    return terms;
  });
  if (nonEmpty === 0) return { keywords: [], termsPerRow };
  const keywords = [...df.entries()]
    .filter(([, count]) => count >= minCount && count / nonEmpty >= minShare && count / nonEmpty <= maxShare)
    // Prefer terms near 50% document frequency (most informative), then frequent ones.
    .sort((a, b) => Math.abs(a[1] / nonEmpty - 0.35) - Math.abs(b[1] / nonEmpty - 0.35) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, maxTerms)
    .map(([term, count]) => ({ term, count, share: count / nonEmpty }))
    .sort((a, b) => b.count - a.count || (a.term < b.term ? -1 : 1));
  return { keywords, termsPerRow };
}
