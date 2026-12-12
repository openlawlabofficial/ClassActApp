/**
 * Factual indicators for the Rule 23 certification criteria.
 *
 * For every criterion this module estimates how far the recorded facts
 * support it, lists the statistics behind the estimate, and identifies the
 * participants who may weaken it. Everything is recomputed from the dataset for
 * any set of rows, so a screen can show how the estimates change when
 * participants are pruned.
 *
 *   Numerosity     number of participants (courts commonly presume > 40 suffices, < 21 does not)
 *   Commonality    how much of the class's common facts (values held by at least half) each participant shares
 *   Typicality     how closely claims match the typical claim (most common conduct, harm, relief and damages range)
 *   Adequacy       share of participants with no identified conflict on relief, standing or claim size
 *   Predominance   share of liability, injury, timing and damages issues answered in common   (23(b)(3))
 *   Superiority    forum concentration and manageability, with individual-control and litigation factors (23(b)(3))
 *   (b)(2)         conduct generally applicable to the class; classwide injunctive or declaratory relief
 *   (b)(1)         shared conduct with equitable relief (incompatible standards); limited fund
 *
 * Outliers: a participant fails a criterion when they hold less than half of
 * its elements (any element, for conflict-based criteria). A failure is a
 * *serious outlier* when at least one of the differing values is rare (held
 * by fewer than 10% of participants, or a numeric value more than three
 * interquartile ranges outside the quartiles). Failures that only reflect a
 * larger alternative group are reported separately: they point to a division
 * of the class (a possible subclass), not to a few unusual participants.
 *
 * Missing values never count against a participant. The estimates describe
 * the case records; they are not legal conclusions and are not calibrated
 * against court decisions.
 */
import { epochDayToDate } from '../data/values.js';
import { countLabel, countStatement, factPhrase, fieldTheme, joined } from '../discovery/language.js';

export const COMMON_SHARE = 0.5;
export const RARE_SHARE = 0.1;
export const MIN_RECORDED = 0.5;
export const DIVISION_SHARE = 0.15;
export const NUMEROSITY_THRESHOLDS = { strong: 40, moderate: 21 };
export const SHARE_THRESHOLDS = { strong: 0.75, moderate: 0.5 };

const NOMINAL = new Set(['categorical', 'binary', 'ordinal', 'multi']);
const EQUITABLE = /injunct|declarat|chang|stop|cease|correct|reform|reinstat|training|polic|practice|monitor|notice|accommodat|access/i;
const MONEY = /damag|wage|loss|amount|owed|usd|\bpay|compens|refund|dollar/i;
const STANDING = /relationship|employment status|current|former|affected/i;
const THEME_ORDER = ['conduct', 'harm', 'relief', 'time', 'location', 'people', 'records'];

const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const fmt = (value) => numbers.format(Math.abs(value) >= 100 ? Math.round(value) : value);
const pct = (value) => `${Math.round(value * 100)}%`;
const lowerFirst = (text) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** The broad subject of a characteristic, used to decide which criteria it informs. */
export const themeOf = fieldTheme;

export function strengthOf(estimate) {
  if (!estimate || !Number.isFinite(estimate.value)) return 'unmeasured';
  const t = estimate.kind === 'count' ? NUMEROSITY_THRESHOLDS : SHARE_THRESHOLDS;
  return estimate.value >= t.strong ? 'strong' : estimate.value >= t.moderate ? 'moderate' : 'weak';
}

function keysOf(field, value) {
  if (value === null || value === undefined) return null;
  if (field.type === 'multi') return value.length ? [...new Set(value.map(String))] : null;
  if (field.type === 'binary') return [value ? 'Yes' : 'No'];
  if (field.type === 'temporal') return [String(epochDayToDate(value).getUTCFullYear())];
  return [String(value)];
}

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * p;
  const lo = Math.floor(position);
  const hi = Math.ceil(position);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (position - lo);
}

function describeField(dataset, field, rows) {
  const column = dataset.columns[field.key];
  if (field.type === 'numeric') {
    const values = [];
    for (const r of rows) if (Number.isFinite(column[r])) values.push(column[r]);
    values.sort((a, b) => a - b);
    const q1 = quantile(values, 0.25);
    const q3 = quantile(values, 0.75);
    return {
      field, numeric: true, n: rows.length, recorded: values.length,
      median: quantile(values, 0.5), q1, q3, p90: quantile(values, 0.9),
      sum: values.reduce((a, b) => a + b, 0), fences: values.length ? [q1 - 3 * (q3 - q1), q3 + 3 * (q3 - q1)] : null,
    };
  }
  const counts = new Map();
  let recorded = 0;
  for (const r of rows) {
    const keys = keysOf(field, column[r]);
    if (!keys) continue;
    recorded += 1;
    for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  }
  const levels = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([value, count]) => ({ value, count, share: recorded ? count / recorded : 0 }));
  return { field, numeric: false, n: rows.length, recorded, levels, top: levels[0] || null, shares: new Map(levels.map((l) => [l.value, l.share])) };
}

/** Characteristics that can inform the criteria: eligible, participant attributes, reliably recorded. */
export function certificationFields(dataset) {
  return dataset.fields
    .filter((f) => f.eligible && f.role === 'attribute' && f.reliability !== 'low'
      && (NOMINAL.has(f.type) || f.type === 'numeric' || f.type === 'temporal'))
    .map((field) => ({ field, theme: themeOf(field), family: field.family || field.key }));
}

function profileOf(dataset, fields, rows) {
  const described = new Map(fields.map(({ field, theme, family }) => [field.key, { ...describeField(dataset, field, rows), theme, family }]));
  return { dataset, fields, rows, n: rows.length, described, of: (theme) => [...described.values()].filter((d) => d.theme === theme) };
}

// ---------------------------------------------------------------------------
// Statements of fact.
// ---------------------------------------------------------------------------
const factText = (desc, value) => factPhrase(desc.field, value);

const valueStat = (desc, value, label) => {
  const level = desc.levels.find((l) => l.value === value);
  return {
    key: `fact:${desc.field.key}=${value}`, label, share: level?.share ?? 0, count: level?.count ?? 0, of: desc.recorded,
    missing: desc.n - desc.recorded, text: `of participants ${factText(desc, value)}`, theme: desc.theme,
  };
};
const rangeStat = (el, label) => ({
  key: `range:${el.desc.field.key}`, label, share: el.share, count: Math.round(el.share * el.desc.recorded), of: el.desc.recorded,
  missing: el.desc.n - el.desc.recorded, text: `of participants ${rangeText(el.desc, el)}`, theme: el.desc.theme,
});

const rangeText = (desc, el) => `have ${lowerFirst(desc.field.label)} between ${fmt(el.lo)} and ${fmt(el.hi)} (half to double the median of ${fmt(desc.median)})`;

// ---------------------------------------------------------------------------
// Elements: the facts a participant either holds or does not.
// ---------------------------------------------------------------------------
function valueElement(desc, value) {
  return { kind: 'value', desc, value, holds: (keys) => keys.includes(value), expected: `“${value}”`, share: desc.shares.get(value) ?? 0 };
}

function predicateElement(P, desc, test, expected) {
  let held = 0;
  for (const r of P.rows) {
    const keys = keysOf(desc.field, P.dataset.columns[desc.field.key][r]);
    if (keys && keys.some(test)) held += 1;
  }
  return { kind: 'value', desc, holds: (keys) => keys.some(test), expected, share: desc.recorded ? held / desc.recorded : 0 };
}

function rangeElement(P, desc, lo, hi, expected) {
  let held = 0;
  for (const r of P.rows) {
    const v = P.dataset.columns[desc.field.key][r];
    if (Number.isFinite(v) && v >= lo && v <= hi) held += 1;
  }
  return { kind: 'range', desc, lo, hi, expected, share: desc.recorded ? held / desc.recorded : 0 };
}

const typicalRange = (P, desc) => (desc.median > 0 ? rangeElement(P, desc, desc.median / 2, desc.median * 2, `${fmt(desc.median / 2)}–${fmt(desc.median * 2)}`) : null);

const LOCATION_PREFERENCE = ['address.city', 'address.state', 'address.postal_prefix'];

/**
 * One element per family of characteristics (city, state and postal area of
 * one address restate each other). For an address the most familiar specific
 * place is kept (city, then state, then postal area); otherwise the element
 * held by the most participants.
 */
function onePerFamily(elements) {
  const best = new Map();
  const place = (el) => LOCATION_PREFERENCE.indexOf(el.desc.field.derivation);
  for (const el of elements) {
    const current = best.get(el.desc.family);
    const better = !current || (place(el) >= 0 && place(current) >= 0 ? place(el) < place(current)
      : el.share > current.share || (el.share === current.share && (el.desc.levels?.length ?? 0) > (current.desc.levels?.length ?? 0)));
    if (better) best.set(el.desc.family, el);
  }
  return [...best.values()].sort((a, b) => THEME_ORDER.indexOf(a.desc.theme) - THEME_ORDER.indexOf(b.desc.theme) || b.share - a.share);
}

const enoughRecorded = (desc) => desc.n > 0 && desc.recorded / desc.n >= MIN_RECORDED;
const modalElements = (P, themes) => onePerFamily(P.fields
  .map(({ field }) => P.described.get(field.key))
  .filter((d) => themes.includes(d.theme) && !d.numeric && d.top && enoughRecorded(d))
  .map((d) => valueElement(d, d.top.value)));
const rangeElements = (P, themes) => P.fields
  .map(({ field }) => P.described.get(field.key))
  .filter((d) => themes.includes(d.theme) && d.numeric && enoughRecorded(d))
  .map((d) => typicalRange(P, d)).filter(Boolean);
const moneyFields = (P) => [...P.described.values()].filter((d) => d.numeric && d.recorded && d.theme === 'harm' && MONEY.test(`${d.field.key} ${d.field.label}`));

function assess(P, elements, row) {
  let matched = 0;
  let recorded = 0;
  const differences = [];
  for (const el of elements) {
    const value = P.dataset.columns[el.desc.field.key][row];
    if (el.kind === 'range') {
      if (!Number.isFinite(value)) continue;
      recorded += 1;
      if (value >= el.lo && value <= el.hi) matched += 1;
      else {
        const [lo, hi] = el.desc.fences;
        differences.push({ element: el, theirs: fmt(value), rare: value < lo || value > hi });
      }
      continue;
    }
    const keys = keysOf(el.desc.field, value);
    if (!keys) continue;
    recorded += 1;
    if (el.holds(keys)) matched += 1;
    else {
      const share = Math.max(...keys.map((k) => el.desc.shares.get(k) ?? 0));
      differences.push({ element: el, theirs: keys.join('; '), theirShare: share, rare: share < RARE_SHARE });
    }
  }
  return { row, matched, recorded, score: recorded ? matched / recorded : null, differences };
}

const assessAll = (P, elements) => (elements.length ? P.rows.map((row) => assess(P, elements, row)).filter((a) => a.recorded) : []);
const meanScore = (assessments) => mean(assessments.map((a) => a.score));

function describeDifference(d) {
  const { desc } = d.element;
  const held = Number.isFinite(d.theirShare) ? `, held by ${pct(d.theirShare)}` : '';
  return `${desc.field.label}: ${d.theirs}${held} (class: ${d.element.expected})`;
}

/** Fields whose values split the class into several substantial groups. */
function divisions(P, themes) {
  return [...P.described.values()]
    .filter((d) => themes.includes(d.theme) && !d.numeric && enoughRecorded(d) && d.top && d.top.share < 0.7)
    .map((d) => ({ d, groups: d.levels.filter((l) => l.share >= DIVISION_SHARE) }))
    .filter(({ groups }) => groups.length >= 2)
    .map(({ d, groups }) => ({
      key: `division:${d.field.key}`, tone: 'division', field: d.field.key,
      text: `${d.field.label} divides the class: ${joined(groups.slice(0, 4).map((g) => `“${g.value}” (${pct(g.share)})`))}. Consider subclasses under Rule 23(c)(5).`,
    }));
}

function claimProfiles(P, elements) {
  const nominal = elements.filter((el) => el.kind === 'value');
  if (nominal.length < 2) return null;
  const counts = new Map();
  let total = 0;
  for (const row of P.rows) {
    const parts = nominal.map((el) => keysOf(el.desc.field, P.dataset.columns[el.desc.field.key][row])?.join('+') ?? '');
    if (parts.some((p) => p === '')) continue;
    const key = parts.join(' | ');
    counts.set(key, (counts.get(key) || 0) + 1);
    total += 1;
  }
  if (!total) return null;
  const largest = Math.max(...counts.values());
  return { distinct: counts.size, share: largest / total, total };
}

function representativeStats(P, elements, representatives, noun) {
  return representatives.map(({ rowId, row }) => {
    if (row === undefined || !P.rows.includes(row)) {
      return { key: `rep:${rowId}`, tone: 'gap', text: `Proposed representative ${rowId} is not in this population.` };
    }
    const a = assess(P, elements, row);
    if (!a.recorded) return { key: `rep:${rowId}`, tone: 'gap', text: `Proposed representative ${rowId} has no recorded ${noun} details to compare.` };
    const differs = a.differences.map(describeDifference).join(' · ');
    return {
      key: `rep:${rowId}`, share: a.score, rowId,
      text: `of the ${noun} elements are matched by proposed representative ${rowId} (${a.matched} of ${a.recorded})${differs ? `. Differs on ${differs}` : ''}.`,
      tone: a.score >= 0.75 ? undefined : 'gap',
    };
  });
}

// ---------------------------------------------------------------------------
// Criteria.
// ---------------------------------------------------------------------------
function numerosity(P) {
  const stats = [{ key: 'count', value: fmt(P.n), text: `participant records meet the definition (of ${fmt(P.dataset.rowCount)} in the campaign).` }];
  const locations = P.of('location').filter((d) => !d.numeric && d.levels.length);
  const state = locations.find((d) => d.field.derivation === 'address.state' || /state/i.test(d.field.key));
  const city = locations.find((d) => d.field.derivation === 'address.city' || /\bcity/i.test(d.field.key));
  if (state) stats.push({ key: 'states', value: fmt(state.levels.length), text: `${state.levels.length === 1 ? 'state or region is' : 'states or regions are'} represented. Geographic dispersion may make joinder harder.` });
  if (city) stats.push({ key: 'cities', value: fmt(city.levels.length), text: `${city.levels.length === 1 ? 'city is' : 'cities are'} represented.` });
  const evidence = P.described.get('evidence_count');
  if (evidence?.recorded) {
    let withFiles = 0;
    for (const r of P.rows) if (P.dataset.columns.evidence_count[r] > 0) withFiles += 1;
    stats.push({ key: 'evidence', share: withFiles / P.n, count: withFiles, of: P.n, text: 'of participants have linked supporting files that can help identify class members.' });
  }
  return {
    key: 'numerosity', rule: 'Rule 23(a)(1)', title: 'Numerosity',
    estimate: { kind: 'count', value: P.n, label: 'participants in the proposed class' },
    basis: `Participant records meeting the applied definition. Courts commonly presume that more than ${NUMEROSITY_THRESHOLDS.strong - 1} members suffice and that fewer than ${NUMEROSITY_THRESHOLDS.moderate} do not; between these, class size is weighed with dispersion and other circumstances.`,
    question: 'Is joinder of all members impracticable in light of class size and circumstances?',
    limits: 'The case records may cover only part of the proposed class. The size of the unobserved population and the practicality of joinder are not measured.',
    stats,
  };
}

function commonality(P) {
  const elements = onePerFamily(P.fields
    .map(({ field }) => P.described.get(field.key))
    .filter((d) => d.theme !== 'records' && !d.numeric && d.top && enoughRecorded(d) && d.top.share >= COMMON_SHARE)
    .map((d) => valueElement(d, d.top.value)));
  const assessments = assessAll(P, elements);
  const stats = [
    ...elements.map((el) => ({ ...valueStat(el.desc, el.value), tone: el.desc.theme === 'conduct' ? 'anchor' : undefined })),
    ...divisions(P, ['conduct']),
  ];
  if (!elements.length) stats.unshift({ key: 'none', tone: 'gap', text: 'No recorded characteristic is shared by at least half of the participants.' });
  return {
    key: 'commonality', rule: 'Rule 23(a)(2)', title: 'Commonality',
    estimate: { kind: 'share', value: elements.length ? meanScore(assessments) : (P.n ? 0 : null), label: 'estimated commonality' },
    basis: `Common facts are the recorded values held by at least half of the participants (one per characteristic, e.g. city or state of one address). The estimate is the average share of those facts each participant holds; missing entries are not counted against anyone. ${countStatement(elements.length, 'common fact', 'be', 'found', { tense: 'ps' })}`,
    question: 'Is there a question of law or fact, such as a shared policy or practice, whose answer can be proved for the whole class with common evidence?',
    limits: 'A shared reported policy, practice or harm suggests a line of inquiry. Whether it is legally significant, and whether common proof exists, requires review of the source records.',
    stats, elements, assessments, outlierRule: 'Shares fewer than half of the common facts.',
  };
}

function typicality(P, { representatives }) {
  const elements = [...modalElements(P, ['conduct', 'harm', 'relief']), ...rangeElements(P, ['harm'])];
  const assessments = assessAll(P, elements);
  const profiles = claimProfiles(P, elements);
  const stats = [
    ...elements.map((el) => (el.kind === 'range' ? rangeStat(el) : valueStat(el.desc, el.value))),
    ...(profiles ? [{ key: 'profiles', share: profiles.share, text: `of participants share the most common claim profile exactly (${profiles.distinct} distinct combinations of ${elements.filter((el) => el.kind === 'value').map((el) => lowerFirst(el.desc.field.label)).join(', ')}).` }] : []),
    ...representativeStats(P, elements, representatives, 'typical claim'),
  ];
  if (!elements.length) stats.unshift({ key: 'none', tone: 'gap', text: 'No conduct, harm or relief characteristics are recorded for enough participants.' });
  return {
    key: 'typicality', rule: 'Rule 23(a)(3)', title: 'Typicality',
    estimate: { kind: 'share', value: elements.length ? meanScore(assessments) : null, label: 'estimated typicality' },
    basis: 'The typical claim is the most common reported conduct, harm and relief, and for numeric harm (such as damages or hours) a value between half and double the median. The estimate is the average share of the typical claim that each participant’s claim matches.',
    question: 'Do the proposed representatives’ claims arise from the same conduct and rest on the same legal theory as the class’s claims?',
    limits: 'Similarity of recorded facts is a factual lead. Claims, defences and unique defences against a representative are not recorded.',
    stats, elements, assessments, outlierRule: 'Matches less than half of the typical claim.',
  };
}

function adequacy(P, { representatives }) {
  const relief = modalElements(P, ['relief']);
  const standing = modalElements(P, ['harm']).filter((el) => STANDING.test(`${el.desc.field.key} ${el.desc.field.label}`));
  const scale = moneyFields(P).filter((d) => enoughRecorded(d) && d.q3 > d.q1)
    .map((d) => ({ ...rangeElement(P, d, d.fences[0], d.fences[1], `up to ${fmt(d.fences[1])}`), scale: true }));
  const elements = [...relief, ...standing, ...scale];
  const assessments = assessAll(P, elements);
  const aligned = assessments.filter((a) => !a.differences.length).length;
  const stats = [
    ...relief.map((el) => valueStat(el.desc, el.value)),
    ...standing.map((el) => valueStat(el.desc, el.value)),
    ...scale.map((el) => {
      const above = Math.round((1 - el.share) * el.desc.recorded);
      return { key: `scale:${el.desc.field.key}`, value: fmt(above), text: `${above === 1 ? 'participant has' : 'participants have'} ${lowerFirst(el.desc.field.label)} far outside the rest (beyond ${fmt(el.desc.fences[1])}; median ${fmt(el.desc.median)}).${above ? ' Very large claims may create an interest in separate litigation.' : ''}`, tone: above ? 'gap' : undefined };
    }),
  ];
  for (const el of relief) {
    const monetaryOnly = predicateElement(P, el.desc, (k) => !EQUITABLE.test(k), 'monetary relief only');
    const both = predicateElement(P, el.desc, (k) => EQUITABLE.test(k), 'equitable relief');
    if (both.share > 0 && both.share < 1) stats.push({ key: `mix:${el.desc.field.key}`, share: both.share, text: 'of participants also seek injunctive, declaratory or other non-monetary relief; the rest seek money only. Review whether the remedies pull in different directions.' });
    else if (monetaryOnly.share === 0) stats.push({ key: `mix:${el.desc.field.key}`, share: 1, text: 'of participants seek non-monetary relief.' });
  }
  stats.push(...representativeStats(P, elements, representatives, 'interest-alignment'));
  if (!elements.length) stats.unshift({ key: 'none', tone: 'gap', text: 'Relief sought, relationship to the harm and claim amounts are not recorded for enough participants.' });
  return {
    key: 'adequacy', rule: 'Rule 23(a)(4)', title: 'Adequacy',
    estimate: { kind: 'share', value: elements.length && assessments.length ? aligned / assessments.length : null, label: 'without an identified conflict' },
    basis: 'A potential conflict is a participant who seeks different relief from most of the class, stands in a different relationship to the harm, or claims an amount far outside the rest (more than three interquartile ranges beyond the quartiles). The estimate is the share of participants with none of these.',
    question: 'Will the representatives and counsel fairly and adequately protect the interests of the class, without conflicts with absent members?',
    limits: 'Counsel’s qualifications, the representatives’ involvement and conflicts not visible in the recorded facts are outside these measures.',
    stats, elements, assessments, failWhen: (a) => a.differences.length > 0, outlierRule: 'Differs from the class on relief, relationship to the harm or claim size.',
  };
}

function predominance(P) {
  const issues = [
    ['Liability', modalElements(P, ['conduct'])],
    ['Injury', modalElements(P, ['harm'])],
    ['Timing', modalElements(P, ['time'])],
    ['Damages', rangeElements(P, ['harm'])],
  ].filter(([, list]) => list.length);
  const elements = issues.flatMap(([, list]) => list);
  const assessments = assessAll(P, elements);
  const shares = issues.map(([, list]) => mean(list.map((el) => el.share)));
  const profiles = claimProfiles(P, elements);
  const stats = [
    ...issues.flatMap(([issue, list]) => list.map((el) => (el.kind === 'range' ? rangeStat(el, issue) : valueStat(el.desc, el.value, issue)))),
    ...divisions(P, ['conduct', 'harm']),
    ...(profiles ? [{ key: 'profiles', value: fmt(profiles.distinct), text: `distinct combinations of the issues above; the largest covers ${pct(profiles.share)} of participants. Each further combination may need separate proof.` }] : []),
  ];
  if (!issues.length) stats.unshift({ key: 'none', tone: 'gap', text: 'No conduct, harm, timing or damages characteristics are recorded for enough participants.' });
  return {
    key: 'predominance', rule: 'Rule 23(b)(3)', title: 'Predominance',
    estimate: { kind: 'share', value: mean(shares), label: 'estimated predominance' },
    basis: `For each issue (${issues.map(([issue]) => issue.toLowerCase()).join(', ') || 'none recorded'}), the share of participants with the same answer: the most common conduct, harm and timing, and damages within half to double the median. The estimate is the average across issues, so each issue weighs equally.`,
    question: 'Do questions common to the class predominate over questions affecting only individual members, including whether damages can be measured classwide?',
    limits: 'The records do not show how liability, causation or damages would be proved at trial, or whether a classwide damages model exists.',
    stats, elements, assessments, outlierRule: 'Differs from the common answer on at least half of the issues.',
  };
}

function superiority(P) {
  const stats = [];
  const parts = [];
  const money = moneyFields(P)[0];
  if (money) {
    stats.push({ key: 'factor-a', label: '(A) Interest in individual control', value: fmt(money.median), text: `median ${lowerFirst(money.field.label)}; 90% of participants have ${fmt(money.p90)} or less. Small individual claims may weigh toward a class action.` });
  } else stats.push({ key: 'factor-a', label: '(A) Interest in individual control', tone: 'gap', text: 'No claim amounts are recorded.' });
  stats.push({ key: 'factor-b', label: '(B) Other litigation', tone: 'gap', text: 'Litigation already begun by class members is not recorded in the case data.' });
  const locations = P.of('location').filter((d) => !d.numeric && d.top);
  const forum = locations.find((d) => d.field.derivation === 'address.state') || locations.find((d) => /state/i.test(d.field.key)) || locations[0];
  if (forum) {
    parts.push(forum.top.share);
    stats.push({ ...valueStat(forum, forum.top.value, '(C) Concentration in one forum'), key: 'factor-c' });
  } else stats.push({ key: 'factor-c', label: '(C) Concentration in one forum', tone: 'gap', text: 'No location is recorded.' });
  const claimFields = [...P.described.values()].filter((d) => ['conduct', 'harm', 'relief'].includes(d.theme));
  if (claimFields.length && P.n) {
    const completeness = mean(claimFields.map((d) => d.recorded / P.n));
    parts.push(completeness);
    stats.push({ key: 'factor-d', label: '(D) Manageability', share: completeness, text: `of conduct, harm and relief details are recorded across ${countLabel(claimFields.length, 'characteristic')}.` });
  } else stats.push({ key: 'factor-d', label: '(D) Manageability', tone: 'gap', text: 'No conduct, harm or relief details are recorded.' });
  return {
    key: 'superiority', rule: 'Rule 23(b)(3)', title: 'Superiority',
    estimate: { kind: 'share', value: mean(parts), label: 'measured superiority factors' },
    basis: 'The average of the measurable factors: (C) the share of participants in the most common state or location, and (D) how completely conduct, harm and relief are recorded. Factor (A) is described from claim amounts; factor (B) is not in the case data.',
    question: 'Is a class action superior to other available methods for fairly and efficiently adjudicating the controversy, considering factors (A)–(D)?',
    limits: 'Parallel litigation, the forum’s suitability and the alternatives to a class action are not catalogued in the case data.',
    stats,
  };
}

function generalConduct(P) {
  const elements = modalElements(P, ['conduct']);
  const assessments = assessAll(P, elements);
  const stats = [...elements.map((el) => valueStat(el.desc, el.value)), ...divisions(P, ['conduct'])];
  if (!elements.length) stats.unshift({ key: 'none', tone: 'gap', text: 'No policy, practice or conduct is recorded for enough participants.' });
  return {
    key: 'b2-conduct', rule: 'Rule 23(b)(2)', title: 'Conduct generally applicable to the class',
    estimate: { kind: 'share', value: elements.length ? meanScore(assessments) : null, label: 'share the challenged conduct' },
    basis: 'The share of participants who report the most common policy, practice or conduct (averaged when several conduct characteristics are recorded).',
    question: 'Has the opposing party acted or refused to act on grounds that apply generally to the class?',
    limits: 'Reported conduct is self-reported. The actual scope of the conduct is not established by the records.',
    stats, elements, assessments, outlierRule: 'Does not report the common conduct.',
  };
}

function equitableRelief(P) {
  const reliefFields = P.of('relief').filter((d) => !d.numeric && enoughRecorded(d));
  const elements = reliefFields.map((d) => predicateElement(P, d, (k) => EQUITABLE.test(k), 'injunctive or declaratory relief'));
  const assessments = assessAll(P, elements);
  const stats = [
    ...elements.map((el) => ({ key: `equitable:${el.desc.field.key}`, share: el.share, of: el.desc.recorded, text: 'of participants seek injunctive, declaratory or other non-monetary relief.' })),
    ...reliefFields.flatMap((d) => d.levels.filter((l) => EQUITABLE.test(l.value)).map((l) => valueStat(d, l.value))),
    ...elements.map((el) => ({ key: `money-only:${el.desc.field.key}`, share: 1 - el.share, text: 'of participants seek monetary relief only. Individualised money claims generally cannot be certified under (b)(2).', tone: el.share < 1 ? 'gap' : undefined })),
  ];
  if (!elements.length) stats.unshift({ key: 'none', tone: 'gap', text: 'Relief sought is not recorded for enough participants.' });
  return {
    key: 'b2-relief', rule: 'Rule 23(b)(2)', title: 'Final injunctive or declaratory relief for the class as a whole',
    estimate: { kind: 'share', value: elements.length ? meanScore(assessments) : null, label: 'seek classwide equitable relief' },
    basis: 'The share of participants whose relief sought includes an injunction, declaration, policy change, correction or similar non-monetary remedy.',
    question: 'Would a single injunction or declaration provide relief to each member of the class?',
    limits: 'Requested relief is self-reported. Whether one remedy is feasible for the whole class is not measured.',
    stats, elements, assessments, outlierRule: 'Seeks no non-monetary relief.',
  };
}

function incompatibleStandards(P) {
  const reliefFields = P.of('relief').filter((d) => !d.numeric && enoughRecorded(d));
  const conduct = modalElements(P, ['conduct']);
  const relief = reliefFields.map((d) => predicateElement(P, d, (k) => EQUITABLE.test(k), 'injunctive or declaratory relief'));
  // Both parts are needed: several conduct characteristics without any relief (or the reverse) measure nothing here.
  const measurable = conduct.length > 0 && relief.length > 0;
  const recorded = (list, row) => list.some((el) => keysOf(el.desc.field, P.dataset.columns[el.desc.field.key][row]) !== null);
  // Only participants with both a conduct and a relief entry can show both; a missing entry counts neither way.
  const assessments = measurable
    ? assessAll(P, [...conduct, ...relief]).filter((a) => recorded(conduct, a.row) && recorded(relief, a.row))
    : [];
  const both = assessments.filter((a) => !a.differences.length).length;
  const absent = [!conduct.length && 'reported conduct', !relief.length && 'relief sought'].filter(Boolean);
  return {
    key: 'b1-standards', rule: 'Rule 23(b)(1)(A)', title: 'Risk of incompatible standards of conduct',
    estimate: { kind: 'share', value: measurable && assessments.length ? both / assessments.length : null, label: measurable ? 'share the conduct and seek equitable relief' : 'not measured' },
    basis: 'Separate suits seeking different injunctions against the same conduct may risk incompatible standards. The estimate is the share of participants who report the most common conduct and also seek non-monetary relief, among participants with both the conduct and the relief recorded. It is not estimated unless both are recorded.',
    question: 'Would separate actions create a risk of inconsistent adjudications that establish incompatible standards of conduct for the opposing party?',
    limits: 'Other proceedings and the opposing party’s obligations are not recorded.',
    stats: [
      ...conduct.map((el) => valueStat(el.desc, el.value)),
      ...relief.map((el) => ({ key: `equitable:${el.desc.field.key}`, share: el.share, text: 'of participants seek injunctive, declaratory or other non-monetary relief.' })),
      ...(measurable ? [{ key: 'both-recorded', value: P.n ? `${Math.round((assessments.length / P.n) * 100)}%` : '—', text: `of participants have both the conduct and the relief recorded (${assessments.length} of ${P.n}).` }]
        : [{ key: 'none', tone: 'gap', text: `No ${absent.join(' or ')} is recorded for enough participants, so this risk is not estimated. Both the reported conduct and the relief sought are needed.` }]),
    ],
    elements: measurable ? [...conduct, ...relief] : [],
    assessments: measurable ? assessments : undefined,
    failWhen: (a) => a.differences.length > 0,
    outlierRule: 'Does not both report the common conduct and seek non-monetary relief.',
  };
}

function limitedFund(P) {
  const money = moneyFields(P)[0];
  return {
    key: 'b1-fund', rule: 'Rule 23(b)(1)(B)', title: 'Limited fund and impairment of absent members',
    estimate: { kind: 'share', value: null, label: 'not measured' },
    basis: 'Whether individual judgments would exhaust a fund depends on the opposing party’s assets, which the case data does not hold.',
    question: 'Would individual adjudications, as a practical matter, dispose of or impair the interests of absent members (for example, a limited fund)?',
    limits: 'The opposing party’s assets, insurance and other claims against them are not recorded.',
    stats: money ? [
      { key: 'total', value: fmt(money.sum), text: `total ${lowerFirst(money.field.label)} across ${fmt(money.recorded)} participants with a recorded amount. Compare with the funds available to satisfy the claims.` },
    ] : [{ key: 'none', tone: 'gap', text: 'No claim amounts are recorded.' }],
  };
}

export const ROUTE_CRITERIA = {
  b1: [incompatibleStandards, limitedFund],
  b2: [generalConduct, equitableRelief],
  b3: [predominance, superiority],
};

function outliersOf(P, criterion) {
  const fails = criterion.failWhen || ((a) => a.score < 0.5);
  return criterion.assessments
    .filter(fails)
    .map((a) => ({
      rowId: P.dataset.rowIds[a.row],
      score: a.score,
      serious: a.differences.some((d) => d.rare),
      differences: a.differences.map((d) => ({ field: d.element.desc.field.key, label: describeDifference(d), rare: d.rare })),
    }))
    .sort((a, b) => Number(b.serious) - Number(a.serious) || a.score - b.score || (a.rowId < b.rowId ? -1 : 1));
}

/**
 * @param {object} dataset - the participant dataset
 * @param {number[]} rows - row indices in scope
 * @param {object} [options]
 * @param {'b1'|'b2'|'b3'} [options.route='b3']
 * @param {string[]} [options.representatives] - proposed representative record ids
 * @param {boolean} [options.outliers=true] - identify outliers and the estimate without serious outliers
 */
export function certificationIndicators(dataset, rows, { route = 'b3', representatives = [], outliers = true } = {}) {
  const fields = certificationFields(dataset);
  const index = new Map(dataset.rowIds.map((id, i) => [id, i]));
  const reps = representatives.map((rowId) => ({ rowId, row: index.get(rowId) }));
  const builders = [numerosity, commonality, typicality, adequacy, ...(ROUTE_CRITERIA[route] || ROUTE_CRITERIA.b3)];
  const P = profileOf(dataset, fields, rows);
  const criteria = builders.map((build) => {
    const criterion = build(P, { representatives: reps });
    const { elements, assessments, failWhen, ...result } = criterion;
    result.strength = strengthOf(result.estimate);
    if (outliers && assessments) {
      result.outliers = outliersOf(P, criterion);
      const serious = new Set(result.outliers.filter((o) => o.serious).map((o) => index.get(o.rowId)));
      if (serious.size) {
        const again = build(profileOf(dataset, fields, rows.filter((r) => !serious.has(r))), { representatives: reps });
        result.withoutOutliers = { ...again.estimate, removed: serious.size, strength: strengthOf(again.estimate) };
      }
    }
    return result;
  });
  if (outliers) {
    const serious = new Set(criteria.flatMap((c) => (c.outliers || []).filter((o) => o.serious).map((o) => o.rowId)));
    const count = criteria.find((c) => c.key === 'numerosity');
    if (serious.size) {
      const value = rows.length - serious.size;
      count.withoutOutliers = { kind: 'count', value, removed: serious.size, strength: strengthOf({ kind: 'count', value }) };
    }
  }
  return {
    route,
    population: { count: rows.length, total: dataset.rowCount },
    criteria,
    thresholds: { common: COMMON_SHARE, rare: RARE_SHARE, numerosity: NUMEROSITY_THRESHOLDS, share: SHARE_THRESHOLDS },
    caveat: 'These are descriptive measures of the case records, not legal conclusions. Strength labels use fixed thresholds (75% strong, 50% moderate; for numerosity 40 and 21 participants) and are not calibrated against court decisions.',
  };
}
