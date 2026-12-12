/**
 * Courts a submission can be filed in: every U.S. district court (with its
 * CM/ECF address and, where well known, its divisions), a few state court
 * systems with a single e-filing portal, and "another court" for anything
 * else. Divisions are suggestions; any division can be typed.
 *
 * Formatting rules here are a starting point that Compliance checks
 * documents against. They are not a substitute for the court's local
 * rules, which the Compliance step always asks a person to confirm.
 *
 * Pure data and lookups, no DOM: shared by the Submissions screens, the
 * campaign dialog and the tests.
 */

/** The fee to open a civil case in a U.S. district court (28 U.S.C. § 1914 and the $55 administrative fee). */
export const FEDERAL_CIVIL_FILING_FEE = 405;

/** Official federal court forms: JS 44 (civil cover sheet), AO 440 (summons), AO 240 (fee waiver). */
export const FEDERAL_FORMS_URL = 'https://www.uscourts.gov/forms';

/** Finds any court's CM/ECF site when the court is not in the list. */
export const CMECF_LOOKUP_URL = 'https://pacer.uscourts.gov/file-case/court-cmecf-lookup';

const FEDERAL_FORMATTING = Object.freeze({ pageSize: 'letter', minFontPt: 12, lineNumbers: false });
// California's district courts file on numbered pleading paper; the Central
// District also asks for 14-point type (L.R. 11-3.1.1).
const CALIFORNIA_FORMATTING = Object.freeze({ pageSize: 'letter', minFontPt: 12, lineNumbers: true });

const STATE_ABBREVIATIONS = {
  Alabama: 'Ala.', Alaska: 'Alaska', Arizona: 'Ariz.', Arkansas: 'Ark.', California: 'Cal.', Colorado: 'Colo.',
  Connecticut: 'Conn.', Delaware: 'Del.', 'District of Columbia': 'D.C.', Florida: 'Fla.', Georgia: 'Ga.', Guam: 'Guam',
  Hawaii: 'Haw.', Idaho: 'Idaho', Illinois: 'Ill.', Indiana: 'Ind.', Iowa: 'Iowa', Kansas: 'Kan.', Kentucky: 'Ky.',
  Louisiana: 'La.', Maine: 'Me.', Maryland: 'Md.', Massachusetts: 'Mass.', Michigan: 'Mich.', Minnesota: 'Minn.',
  Mississippi: 'Miss.', Missouri: 'Mo.', Montana: 'Mont.', Nebraska: 'Neb.', Nevada: 'Nev.', 'New Hampshire': 'N.H.',
  'New Jersey': 'N.J.', 'New Mexico': 'N.M.', 'New York': 'N.Y.', 'North Carolina': 'N.C.', 'North Dakota': 'N.D.',
  'Northern Mariana Islands': 'N. Mar. I.', Ohio: 'Ohio', Oklahoma: 'Okla.', Oregon: 'Or.', Pennsylvania: 'Pa.',
  'Puerto Rico': 'P.R.', 'Rhode Island': 'R.I.', 'South Carolina': 'S.C.', 'South Dakota': 'S.D.', Tennessee: 'Tenn.',
  Texas: 'Tex.', Utah: 'Utah', Vermont: 'Vt.', 'Virgin Islands': 'V.I.', Virginia: 'Va.', Washington: 'Wash.',
  'West Virginia': 'W. Va.', Wisconsin: 'Wis.', Wyoming: 'Wyo.',
};

const DISTRICT_PREFIX = { n: 'Northern', s: 'Southern', e: 'Eastern', w: 'Western', m: 'Middle', c: 'Central' };

// [CM/ECF code, state, district letter ('' for a single-district state), divisions?, formatting?]
const DISTRICTS = [
  ['almd', 'Alabama', 'm'], ['alnd', 'Alabama', 'n'], ['alsd', 'Alabama', 's'],
  ['akd', 'Alaska', ''],
  ['azd', 'Arizona', '', ['Phoenix', 'Tucson', 'Prescott']],
  ['ared', 'Arkansas', 'e'], ['arwd', 'Arkansas', 'w'],
  ['cacd', 'California', 'c', ['Western Division (Los Angeles)', 'Southern Division (Santa Ana)', 'Eastern Division (Riverside)'], { ...CALIFORNIA_FORMATTING, minFontPt: 14 }],
  ['caed', 'California', 'e', ['Sacramento', 'Fresno'], CALIFORNIA_FORMATTING],
  ['cand', 'California', 'n', ['San Francisco', 'Oakland', 'San Jose', 'Eureka'], CALIFORNIA_FORMATTING],
  ['casd', 'California', 's', [], CALIFORNIA_FORMATTING],
  ['cod', 'Colorado', ''],
  ['ctd', 'Connecticut', '', ['Hartford', 'New Haven', 'Bridgeport']],
  ['ded', 'Delaware', ''],
  ['dcd', 'District of Columbia', ''],
  ['flmd', 'Florida', 'm', ['Fort Myers', 'Jacksonville', 'Ocala', 'Orlando', 'Tampa']],
  ['flnd', 'Florida', 'n', ['Gainesville', 'Panama City', 'Pensacola', 'Tallahassee']],
  ['flsd', 'Florida', 's', ['Miami', 'Fort Lauderdale', 'West Palm Beach', 'Fort Pierce', 'Key West']],
  ['gamd', 'Georgia', 'm'], ['gand', 'Georgia', 'n', ['Atlanta', 'Gainesville', 'Newnan', 'Rome']], ['gasd', 'Georgia', 's'],
  ['gud', 'Guam', ''],
  ['hid', 'Hawaii', ''],
  ['idd', 'Idaho', ''],
  ['ilcd', 'Illinois', 'c'], ['ilnd', 'Illinois', 'n', ['Eastern Division (Chicago)', 'Western Division (Rockford)']], ['ilsd', 'Illinois', 's'],
  ['innd', 'Indiana', 'n'], ['insd', 'Indiana', 's'],
  ['iand', 'Iowa', 'n'], ['iasd', 'Iowa', 's'],
  ['ksd', 'Kansas', ''],
  ['kyed', 'Kentucky', 'e'], ['kywd', 'Kentucky', 'w'],
  ['laed', 'Louisiana', 'e'], ['lamd', 'Louisiana', 'm'], ['lawd', 'Louisiana', 'w'],
  ['med', 'Maine', ''],
  ['mdd', 'Maryland', '', ['Northern Division (Baltimore)', 'Southern Division (Greenbelt)']],
  ['mad', 'Massachusetts', '', ['Eastern Division (Boston)', 'Central Division (Worcester)', 'Western Division (Springfield)']],
  ['mied', 'Michigan', 'e', ['Southern Division (Detroit)', 'Northern Division (Bay City)']], ['miwd', 'Michigan', 'w'],
  ['mnd', 'Minnesota', ''],
  ['msnd', 'Mississippi', 'n'], ['mssd', 'Mississippi', 's'],
  ['moed', 'Missouri', 'e'], ['mowd', 'Missouri', 'w'],
  ['mtd', 'Montana', ''],
  ['ned', 'Nebraska', ''],
  ['nvd', 'Nevada', '', ['Las Vegas', 'Reno']],
  ['nhd', 'New Hampshire', ''],
  ['njd', 'New Jersey', '', ['Newark', 'Trenton', 'Camden']],
  ['nmd', 'New Mexico', ''],
  ['nyed', 'New York', 'e', ['Brooklyn', 'Central Islip']], ['nynd', 'New York', 'n'],
  ['nysd', 'New York', 's', ['Manhattan', 'White Plains']], ['nywd', 'New York', 'w'],
  ['nced', 'North Carolina', 'e'], ['ncmd', 'North Carolina', 'm'], ['ncwd', 'North Carolina', 'w'],
  ['ndd', 'North Dakota', ''],
  ['nmid', 'Northern Mariana Islands', ''],
  ['ohnd', 'Ohio', 'n', ['Eastern Division (Cleveland)', 'Eastern Division (Akron)', 'Eastern Division (Youngstown)', 'Western Division (Toledo)']],
  ['ohsd', 'Ohio', 's', ['Eastern Division (Columbus)', 'Western Division (Cincinnati)', 'Western Division (Dayton)']],
  ['oked', 'Oklahoma', 'e'], ['oknd', 'Oklahoma', 'n'], ['okwd', 'Oklahoma', 'w'],
  ['ord', 'Oregon', '', ['Portland', 'Eugene', 'Medford', 'Pendleton']],
  ['paed', 'Pennsylvania', 'e'], ['pamd', 'Pennsylvania', 'm', ['Harrisburg', 'Scranton', 'Williamsport']],
  ['pawd', 'Pennsylvania', 'w', ['Pittsburgh', 'Erie', 'Johnstown']],
  ['prd', 'Puerto Rico', ''],
  ['rid', 'Rhode Island', ''],
  ['scd', 'South Carolina', ''],
  ['sdd', 'South Dakota', ''],
  ['tned', 'Tennessee', 'e'], ['tnmd', 'Tennessee', 'm'], ['tnwd', 'Tennessee', 'w'],
  ['txed', 'Texas', 'e', ['Beaumont', 'Lufkin', 'Marshall', 'Sherman', 'Texarkana', 'Tyler']],
  ['txnd', 'Texas', 'n', ['Abilene', 'Amarillo', 'Dallas', 'Fort Worth', 'Lubbock', 'San Angelo', 'Wichita Falls']],
  ['txsd', 'Texas', 's', ['Brownsville', 'Corpus Christi', 'Galveston', 'Houston', 'Laredo', 'McAllen', 'Victoria']],
  ['txwd', 'Texas', 'w', ['Austin', 'Del Rio', 'El Paso', 'Midland-Odessa', 'Pecos', 'San Antonio', 'Waco']],
  ['utd', 'Utah', ''],
  ['vtd', 'Vermont', ''],
  ['vid', 'Virgin Islands', ''],
  ['vaed', 'Virginia', 'e', ['Alexandria', 'Richmond', 'Norfolk', 'Newport News']], ['vawd', 'Virginia', 'w'],
  ['waed', 'Washington', 'e', ['Spokane', 'Yakima', 'Richland']], ['wawd', 'Washington', 'w', ['Seattle', 'Tacoma']],
  ['wvnd', 'West Virginia', 'n'], ['wvsd', 'West Virginia', 's'],
  ['wied', 'Wisconsin', 'e'], ['wiwd', 'Wisconsin', 'w'],
  ['wyd', 'Wyoming', ''],
];

/** "N.D. Cal.", "S.D.N.Y.", "D. Mass.", "S.D. W. Va." */
function districtAbbreviation(state, letter) {
  const stateAbbr = STATE_ABBREVIATIONS[state] || state;
  const district = letter ? `${letter.toUpperCase()}.D.` : 'D.';
  return /^([A-Z]\.)+$/.test(stateAbbr) ? `${district}${stateAbbr}` : `${district} ${stateAbbr}`;
}

function districtName(state, letter) {
  const district = letter ? `${DISTRICT_PREFIX[letter]} District of ${state}` : `District of ${state}`;
  return `U.S. District Court for the ${district}`;
}

const federalDistrictCourts = DISTRICTS.map(([code, state, letter, divisions = [], formatting = FEDERAL_FORMATTING]) => Object.freeze({
  id: `us-${code}`,
  system: 'federal',
  name: districtName(state, letter),
  shortName: districtAbbreviation(state, letter),
  state,
  divisions: Object.freeze([...divisions]),
  efilingUrl: `https://ecf.${code}.uscourts.gov/`,
  efilingLabel: 'CM/ECF',
  newCaseFee: FEDERAL_CIVIL_FILING_FEE,
  formatting: Object.freeze({ ...formatting }),
  headingLines: Object.freeze(['UNITED STATES DISTRICT COURT', `${letter ? `${DISTRICT_PREFIX[letter].toUpperCase()} ` : ''}DISTRICT OF ${state.toUpperCase()}`]),
}));

// State systems with one statewide e-filing portal. Fees vary by county and
// claim, so none is suggested.
const stateCourts = [
  {
    id: 'ny-supreme', state: 'New York', name: 'New York State Supreme Court', shortName: 'N.Y. Sup. Ct.',
    divisions: ['New York County', 'Kings County', 'Queens County', 'Bronx County', 'Richmond County', 'Nassau County', 'Suffolk County', 'Westchester County'],
    efilingUrl: 'https://iapps.courts.state.ny.us/nyscef/HomePage', efilingLabel: 'NYSCEF',
    headingLines: ['SUPREME COURT OF THE STATE OF NEW YORK', 'COUNTY OF'],
  },
  {
    id: 'ca-superior', state: 'California', name: 'Superior Court of California', shortName: 'Cal. Super. Ct.',
    divisions: ['Los Angeles County', 'San Francisco County', 'Alameda County', 'San Diego County', 'Orange County', 'Santa Clara County', 'Sacramento County'],
    efilingUrl: '', efilingLabel: 'the court’s approved e-filing service providers',
    formatting: CALIFORNIA_FORMATTING,
    headingLines: ['SUPERIOR COURT OF THE STATE OF CALIFORNIA', 'COUNTY OF'],
  },
  {
    id: 'tx-district', state: 'Texas', name: 'Texas District Court', shortName: 'Tex. Dist. Ct.',
    divisions: ['Harris County', 'Dallas County', 'Travis County', 'Bexar County', 'Tarrant County'],
    efilingUrl: 'https://www.efiletexas.gov/', efilingLabel: 'eFileTexas',
    headingLines: ['IN THE DISTRICT COURT OF', 'COUNTY, TEXAS'],
  },
  {
    id: 'fl-circuit', state: 'Florida', name: 'Florida Circuit Court', shortName: 'Fla. Cir. Ct.',
    divisions: ['Miami-Dade County', 'Broward County', 'Palm Beach County', 'Hillsborough County', 'Orange County'],
    efilingUrl: 'https://www.myflcourtaccess.com/', efilingLabel: 'Florida Courts E-Filing Portal',
    headingLines: ['IN THE CIRCUIT COURT OF THE JUDICIAL CIRCUIT', 'IN AND FOR COUNTY, FLORIDA'],
  },
  {
    id: 'il-circuit', state: 'Illinois', name: 'Circuit Court of Illinois', shortName: 'Ill. Cir. Ct.',
    divisions: ['Cook County', 'DuPage County', 'Lake County', 'Will County'],
    efilingUrl: 'https://efile.illinoiscourts.gov/', efilingLabel: 'eFileIL',
    headingLines: ['IN THE CIRCUIT COURT OF', 'COUNTY, ILLINOIS'],
  },
].map((court) => Object.freeze({
  system: 'state',
  newCaseFee: null,
  formatting: Object.freeze({ ...FEDERAL_FORMATTING, ...(court.formatting || {}) }),
  ...court,
  divisions: Object.freeze([...(court.divisions || [])]),
  headingLines: Object.freeze([...(court.headingLines || [])]),
}));

export const OTHER_COURT_ID = 'other';

export const COURTS = Object.freeze([...federalDistrictCourts, ...stateCourts]);
const COURTS_BY_ID = new Map(COURTS.map((court) => [court.id, court]));

/** Courts grouped for a <select>: federal by state, then state systems. */
export const COURT_GROUPS = Object.freeze([
  { label: 'U.S. district courts', courts: federalDistrictCourts },
  { label: 'State courts', courts: stateCourts },
]);

export function findCourt(courtId) {
  return COURTS_BY_ID.get(courtId) || null;
}

/**
 * The court a filing names: a known court, or "another court" with the
 * name and e-filing address the user typed. Always returns an object so
 * screens can read its fields without checks.
 */
export function resolveCourt(selection = {}) {
  const known = findCourt(selection?.id);
  if (known) {
    return { ...known, known: true, division: String(selection.division || '').trim() };
  }
  const name = String(selection?.name || '').trim();
  return {
    id: selection?.id === OTHER_COURT_ID ? OTHER_COURT_ID : '',
    system: selection?.system === 'federal' ? 'federal' : 'other',
    name,
    shortName: name,
    state: '',
    divisions: [],
    efilingUrl: safeHttpUrl(selection?.efilingUrl),
    efilingLabel: 'the court’s e-filing site',
    newCaseFee: null,
    formatting: { ...FEDERAL_FORMATTING },
    headingLines: name ? [name.toUpperCase()] : [],
    known: false,
    division: String(selection?.division || '').trim(),
  };
}

/** A court has been chosen (a listed court, or another court with a name). */
export function hasCourt(selection) {
  return Boolean(findCourt(selection?.id) || (selection?.id === OTHER_COURT_ID && String(selection?.name || '').trim()));
}

/** "N.D. Cal. · San Jose" */
export function courtLabel(selection, { short = true } = {}) {
  if (!hasCourt(selection)) return '';
  const court = resolveCourt(selection);
  const name = short ? court.shortName || court.name : court.name;
  return court.division ? `${name} · ${court.division}` : name;
}

/** Only http(s) addresses are ever linked. */
export function safeHttpUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}
