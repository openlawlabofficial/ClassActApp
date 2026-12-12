/**
 * Orders a campaign's participant fields by how relevant they are to that
 * campaign, without regard to whether a field is core or custom.
 *
 * Relevance is deterministic and comes from the campaign's own information:
 *   - how often the field is recorded across the campaign's participants,
 *   - whether its values differ between participants (a value everyone
 *     shares says little about one person),
 *   - whether the campaign's description, policy, harm, relief or case type
 *     mention the field (a defective-product case that talks about purchase
 *     dates and models ranks those fields above age or occupation),
 *   - whether it records a measurement or a date (amounts, hours, dates are
 *     specific to each participant's claim; free text is read in full below).
 * Fields a person marks as prominent come first, in the order chosen;
 * fields marked hidden are left out of profiles (they stay editable).
 */
import { nameTokens } from './infer.js';
import { readValue } from './schema.js';
import { isMissing } from './values.js';

const STOP = new Set('a an and are as at be by for from i in is it its my no not of on or our per that the their this to was we were with yes other details detail total estimated number amount date value type'.split(' '));
// The campaign's own account of the case. (Its protected-class list names
// grounds of discrimination, not participant fields, so it is not used.)
const CAMPAIGN_TEXT_FIELDS = ['title', 'description', 'policy_or_practice', 'ideal_harm_summary', 'important_harm_summary', 'ideal_relief', 'ideal_harm_timeframe', 'case_type'];
const SPECIFICITY = {
  number: 1, currency: 1, percentage: 1, duration: 1, date: 1, datetime: 1, dateRange: 1,
  category: 0.6, boolean: 0.6, multiCategory: 0.5, text: 0.4, longText: 0.4, identifier: 0.2,
};

const stem = (word) => {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
};
const contentWords = (text) => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
const related = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));

/** Share of a field's words that the campaign's own description uses. */
export function campaignMention(def, campaign) {
  const words = [...new Set([...contentWords(def.label), ...nameTokens(def.key).filter((t) => !STOP.has(t)).map(stem)])];
  if (!words.length || !campaign) return 0;
  const text = new Set(CAMPAIGN_TEXT_FIELDS.flatMap((key) => contentWords(campaign[key])));
  if (!text.size) return 0;
  const hits = words.filter((w) => [...text].some((t) => related(w, t))).length;
  return Math.min(1, hits / Math.min(words.length, 3));
}

function variation(def, values) {
  const present = values.filter((value) => !isMissing(value) && String(value).trim());
  if (present.length < 2) return present.length ? 0.5 : 0;
  if (def.type === 'longText' || def.type === 'text' || def.type === 'identifier') return 1;
  const counts = new Map();
  for (const value of present) {
    const read = readValue(def, value);
    const keys = Array.isArray(read.value) ? read.value : [read.valid ? JSON.stringify(read.value) : String(value)];
    for (const key of keys) counts.set(String(key).toLowerCase(), (counts.get(String(key).toLowerCase()) || 0) + 1);
  }
  if (counts.size <= 1) return 0;
  const top = Math.max(...counts.values()) / present.length;
  return Math.min(1, (1 - top) * 2 + 0.2);
}

/**
 * @param {{fields:object[], featured?:string[], hidden?:string[]}} schema - resolveFieldSchema() result
 * @param {object[]} participants - the campaign's participant records
 * @param {object} campaign
 * @param {{exclude?:Set<string>}} [options] - keys shown elsewhere (name, email)
 * @returns {{def:object, score:number, featured:boolean, hidden:boolean, completeness:number}[]} most relevant first
 */
export function rankFields(schema, participants, campaign, { exclude = new Set() } = {}) {
  const featured = schema.featured || [];
  const hidden = new Set(campaign?.participantFieldSchema?.hidden || []);
  const total = participants.length || 1;
  const ranked = schema.fields.filter((def) => !exclude.has(def.key)).map((def, index) => {
    const values = participants.map((record) => record?.[def.key]);
    const present = values.filter((value) => !isMissing(value) && String(value).trim()).length;
    const completeness = present / total;
    const weight = def.type === 'identifier' ? 0.25 : def.personal ? 0.4 : 1;
    const score = weight * (0.3 * completeness + 0.2 * variation(def, values) + 0.35 * campaignMention(def, campaign) + 0.15 * (SPECIFICITY[def.type] ?? 0.4));
    const pin = featured.indexOf(def.key);
    return { def, score: pin >= 0 ? 100 - pin : score, featured: pin >= 0, hidden: hidden.has(def.key), completeness, index };
  });
  return ranked.sort((a, b) => b.score - a.score || a.index - b.index);
}
