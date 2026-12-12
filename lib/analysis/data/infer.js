/**
 * Field type inference. Every column in the case data is examined and given
 * an analytical type and role, so the engine can consider all eligible
 * information without anyone listing the fields in advance.
 *
 * Types: numeric | categorical | ordinal | binary | multi | temporal |
 *        interval | text | identifier | empty
 * Roles: attribute (participant characteristic) | process (how the record
 *        was collected, e.g. intake date) | identifier | pii | text
 */
import { isMissing, parseBoolean, parseDateOrRange, parseNumber, splitMulti, normaliseCategory } from './values.js';

const ID_NAME = /^(id|uuid|guid|key)$|(_id|_uuid|_guid|Id)$/;
const PII_NAME = /(^|_)(full_)?(legal_)?name$|^name$|first_name|last_name|surname|e-?mail|phone|mobile|ssn|social_security|passport|street|date_of_birth|^dob$|ip_address|^email_eq$/i;
const ADDRESS_NAME = /(^|_)address$/i;
const PROCESS_NAME = /^(created_at|updated_at|imported_at|submitted_at|uploadedAt|importedAt)$/i;
const CATEGORICAL_NAME = /zip|postal|postcode|code$|phone/i;

export const ORDINAL_SCALES = [
  ['very low', 'low', 'medium', 'high', 'very high'],
  ['low', 'medium', 'high'],
  ['low', 'moderate', 'high'],
  ['never', 'rarely', 'sometimes', 'often', 'always'],
  ['strongly disagree', 'disagree', 'neutral', 'agree', 'strongly agree'],
  ['none', 'mild', 'moderate', 'severe'],
  ['minor', 'moderate', 'severe'],
  ['small', 'medium', 'large'],
];

function matchOrdinal(distinctLower) {
  for (const scale of ORDINAL_SCALES) {
    if (distinctLower.length >= 2 && distinctLower.every((value) => scale.includes(value))) return scale;
  }
  return null;
}

/**
 * Infers the type and role of one field.
 * @param {string} key
 * @param {unknown[]} raw - raw values, one per row
 * @param {object} [options]
 * @param {number} [options.referenceDay]
 * @returns {{type:string, role:string, reason?:string, order?:string[], separator?:string|null, highCardinality?:boolean}}
 */
export function inferField(key, raw, options = {}) {
  const referenceDay = options.referenceDay ?? Math.floor(Date.now() / 86400000);
  const present = raw.filter((value) => !isMissing(value));
  const n = present.length;
  if (n === 0) return { type: 'empty', role: 'attribute', reason: 'No values recorded.' };

  if (PII_NAME.test(key) && !ADDRESS_NAME.test(key)) {
    return { type: 'identifier', role: 'pii', reason: 'Personal identifying information is excluded from analysis.' };
  }
  if (ADDRESS_NAME.test(key)) {
    return { type: 'text', role: 'pii', reason: 'Full addresses are excluded; coarse location (state, city) is derived instead.', address: true };
  }

  // Values supplied as lists are multi-valued by construction.
  if (present.every((value) => Array.isArray(value))) return { type: 'multi', role: 'attribute', separator: null };
  const strings = present.map((value) => (Array.isArray(value) ? value.join('; ') : String(value)));
  const distinct = new Set(strings.map((value) => normaliseCategory(value).toLowerCase()));
  const distinctRatio = distinct.size / n;

  if (ID_NAME.test(key) && (distinctRatio > 0.5 || key === 'id')) {
    return { type: 'identifier', role: 'identifier', reason: 'Record identifier.' };
  }

  if (present.every((value) => typeof value === 'boolean') || strings.every((value) => parseBoolean(value) !== null)) {
    return { type: 'binary', role: PROCESS_NAME.test(key) ? 'process' : 'attribute' };
  }

  if (!CATEGORICAL_NAME.test(key)) {
    const numericCount = strings.reduce((count, value) => count + (parseNumber(value) !== null ? 1 : 0), 0);
    if (numericCount / n >= 0.9) {
      const values = strings.map(parseNumber).filter((value) => value !== null);
      const uniq = new Set(values);
      if (uniq.size <= 2 && [...uniq].every((value) => value === 0 || value === 1)) {
        return { type: 'binary', role: 'attribute', numericBinary: true };
      }
      return { type: 'numeric', role: PROCESS_NAME.test(key) ? 'process' : 'attribute' };
    }
  }

  const dates = strings.map((value) => parseDateOrRange(value, referenceDay));
  const dateCount = dates.reduce((count, value) => count + (value ? 1 : 0), 0);
  if (dateCount / n >= 0.8 && !strings.every((value) => /^\d{1,3}$/.test(value.trim()))) {
    const ranges = dates.filter((value) => value && (value.isRange || value.precision !== 'day')).length;
    const role = PROCESS_NAME.test(key) ? 'process' : 'attribute';
    return { type: ranges / dateCount >= 0.2 ? 'interval' : 'temporal', role };
  }

  const multiCandidates = present.filter((value) => Array.isArray(value) || /[;|]/.test(String(value)) || /^\[.*\]$/.test(String(value).trim()));
  if (multiCandidates.length / n >= 0.15) {
    const tokenCounts = new Map();
    let tokens = 0;
    for (const value of present) {
      for (const token of splitMulti(value)) {
        const lower = token.toLowerCase();
        tokenCounts.set(lower, (tokenCounts.get(lower) || 0) + 1);
        tokens += 1;
      }
    }
    // Lists whose tokens recur across rows are sets of characteristics.
    if (tokenCounts.size < tokens) {
      return { type: 'multi', role: 'attribute', separator: null };
    }
  }

  const meanLength = strings.reduce((sum, value) => sum + value.length, 0) / n;
  const wordy = strings.filter((value) => value.trim().split(/\s+/).length >= 6).length / n;
  if (meanLength >= 80 || (meanLength >= 40 && distinctRatio >= 0.5) || (wordy >= 0.5 && distinctRatio >= 0.8)) {
    return { type: 'text', role: 'text', reason: 'Free text: recurring terms are derived as separate characteristics.' };
  }

  if (distinctRatio === 1 && n >= 20 && strings.every((value) => !/\s/.test(value.trim()))) {
    return { type: 'identifier', role: 'identifier', reason: 'Every value is unique, so it behaves like an identifier.' };
  }

  const ordinal = matchOrdinal([...distinct]);
  if (ordinal) {
    const order = ordinal.filter((value) => distinct.has(value));
    return { type: 'ordinal', role: 'attribute', order };
  }

  return {
    type: 'categorical',
    role: PROCESS_NAME.test(key) ? 'process' : 'attribute',
    highCardinality: distinct.size > Math.max(30, 0.5 * n),
  };
}
