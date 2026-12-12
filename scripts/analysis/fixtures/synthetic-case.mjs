/**
 * Deterministic synthetic class-action case with planted structure, used by
 * the analysis tests, the browser harness and the Python reference fixtures.
 * All names and addresses are fictional.
 *
 * Planted structure (ground truth returned in `truth`):
 *   overtime   ~40%  warehouse roles, AZ/NV, automatic clock-out policy, night shifts
 *   hiring     ~25%  older applicants, WA/IL, preference-for-younger policy, high damages
 *   tips       ~20%  servers, CA, tip-sharing policy, often ongoing
 *   safety     ~8%   small cohesive group: machine operators, MI, injuries, very high damages
 *   bridge     ~3%   overtime policy but tips-like location/role (connects groups)
 *   outlier    ~4%   unusual combinations
 * Interaction: complaint_escalated = (night shift) XOR (Supervisor A), within
 *   the overtime group — neither factor alone is associated with it.
 * Correlation: claimed damages rise with unpaid hours (overtime group).
 * Temporal: intake (created_at) rate jumps after 2024-06-15 ("press coverage").
 * Missingness: unpaid hours not applicable to hiring; ~8% random missing age.
 */
import { createRng } from '../../../lib/analysis/core/random.js';

const FIRST = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Jamie', 'Avery', 'Quinn', 'Drew', 'Reese', 'Skyler', 'Rowan', 'Emerson', 'Harper'];
const LAST = ['Rivera', 'Nguyen', 'Okafor', 'Silva', 'Kowalski', 'Haddad', 'Moreau', 'Tanaka', 'Mensah', 'Novak', 'Iyer', 'Brennan', 'Castillo', 'Lindqvist'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const GROUPS = [
  { key: 'overtime', share: 0.4 },
  { key: 'hiring', share: 0.25 },
  { key: 'tips', share: 0.2 },
  { key: 'safety', share: 0.08 },
  { key: 'bridge', share: 0.03 },
  { key: 'outlier', share: 0.04 },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (rng, list) => list[rng.int(list.length)];
const monthYear = (y, m) => `${MONTHS[m]} ${y}`;

export function generateSyntheticCase({ n = 360, seed = 'synthetic-case', campaignId = 'synthetic-campaign' } = {}) {
  const rng = createRng(seed);
  const groupOf = [];
  for (const group of GROUPS) {
    const count = Math.round(group.share * n);
    for (let i = 0; i < count; i += 1) groupOf.push(group.key);
  }
  while (groupOf.length < n) groupOf.push('overtime');
  groupOf.length = n;
  const order = rng.shuffle(groupOf);

  const participants = [];
  const truth = { groupById: {}, escalationById: {} };
  const intakeStart = Date.UTC(2024, 0, 1);
  const surgeDay = Date.UTC(2024, 5, 15);
  const intakeEnd = Date.UTC(2024, 11, 31);

  order.forEach((group, index) => {
    const id = `syn-${String(index + 1).padStart(4, '0')}`;
    const name = `${pick(rng, FIRST)} ${pick(rng, LAST)}`;
    let occupation; let state; let city; let zip; let policy; let relationship; let relief;
    let age; let unpaid = null; let damages; let start; let end; let ongoing = false;
    let protectedClasses = []; let shift; let manager; let injury = false; let origin;
    let story;

    switch (group) {
      case 'overtime':
      case 'bridge': {
        occupation = group === 'bridge' ? pick(rng, ['Server', 'Bartender']) : pick(rng, ['Warehouse associate', 'Forklift operator', 'Order picker']);
        [city, state, zip] = group === 'bridge' ? ['Los Angeles', 'CA', '900'] : pick(rng, [['Phoenix', 'AZ', '850'], ['Phoenix', 'AZ', '850'], ['Las Vegas', 'NV', '891']]);
        policy = 'Automatic clock-out at 40 hours';
        relationship = 'Employee directly affected';
        relief = 'Back pay';
        age = clamp(Math.round(34 + rng.normal() * 7), 19, 64);
        unpaid = clamp(Math.round((12 + rng.normal() * 3) * 10) / 10, 2, 25);
        const weeks = 20 + rng.int(30);
        damages = Math.round(25 * unpaid * weeks + rng.normal() * 800);
        const startMonth = rng.int(12);
        start = [2023, startMonth];
        end = [2023 + (startMonth + 6 > 11 ? 1 : 0), (startMonth + 6) % 12];
        shift = rng.next() < 0.6 ? 'Night' : pick(rng, ['Day', 'Rotating']);
        manager = rng.next() < 0.5 ? 'Supervisor A' : pick(rng, ['Supervisor B', 'Supervisor C']);
        protectedClasses = [rng.next() < 0.5 ? 'national_origin' : null, rng.next() < 0.2 ? 'age' : null].filter(Boolean);
        origin = pick(rng, ['Mexico', 'United States', 'United States', 'Guatemala', 'Philippines']);
        story = `I was clocked out automatically at 40 hours every week but required to keep working ${rng.next() < 0.5 ? 'on the night shift' : 'through shipments'}. The overtime was never paid.`;
        injury = rng.next() < 0.12;
        break;
      }
      case 'hiring': {
        occupation = pick(rng, ['Software engineer', 'Marketing manager', 'Financial analyst']);
        [city, state, zip] = pick(rng, [['Seattle', 'WA', '981'], ['Chicago', 'IL', '606']]);
        policy = 'Preference for younger candidates';
        relationship = 'Applicant denied position';
        relief = 'Compensatory damages';
        age = clamp(Math.round(56 + rng.normal() * 5), 41, 72);
        damages = Math.round(40000 + rng.normal() * 8000);
        const sy = 2022 + rng.int(2);
        const sm = rng.int(12);
        start = [sy, sm];
        end = [sy, Math.min(11, sm + rng.int(4))];
        shift = 'Day';
        manager = pick(rng, ['Recruiter D', 'Recruiter E']);
        protectedClasses = ['age', rng.next() < 0.2 ? 'disability' : null].filter(Boolean);
        origin = pick(rng, ['United States', 'United States', 'China', 'India', 'Canada']);
        story = `I applied for a senior position and was told the role needed someone who could grow with the company. The position went to a much younger candidate.`;
        break;
      }
      case 'tips': {
        occupation = pick(rng, ['Server', 'Bartender', 'Host']);
        [city, state, zip] = ['Los Angeles', 'CA', '900'];
        policy = 'Mandatory tip sharing with management';
        relationship = 'Employee wage theft victim';
        relief = 'Return of tips';
        age = clamp(Math.round(30 + rng.normal() * 8), 18, 66);
        damages = Math.round(6000 + rng.normal() * 1500);
        start = [2023, 8 + rng.int(4)];
        ongoing = rng.next() < 0.6;
        end = ongoing ? null : [2024, rng.int(5)];
        shift = pick(rng, ['Day', 'Night', 'Rotating']);
        manager = pick(rng, ['Manager F', 'Manager G']);
        protectedClasses = [rng.next() < 0.4 ? 'sex' : null, rng.next() < 0.3 ? 'national_origin' : null].filter(Boolean);
        origin = pick(rng, ['United States', 'South Korea', 'Mexico', 'El Salvador']);
        story = `We were required to put a share of our tips into a pool that goes to salaried managers every shift.`;
        break;
      }
      case 'safety': {
        occupation = 'Machine operator';
        [city, state, zip] = ['Detroit', 'MI', '482'];
        policy = 'Failure to provide safety equipment';
        relationship = 'Employee injured on job';
        relief = 'Medical expenses';
        age = clamp(Math.round(38 + rng.normal() * 9), 20, 64);
        damages = Math.round(60000 + rng.normal() * 15000);
        start = [2023, 5 + rng.int(6)];
        end = [start[0], start[1]];
        shift = pick(rng, ['Night', 'Rotating']);
        manager = 'Supervisor H';
        protectedClasses = [rng.next() < 0.5 ? 'disability' : null].filter(Boolean);
        origin = pick(rng, ['United States', 'Brazil', 'Poland']);
        story = `The safety guard was removed from the press machine to speed up production and I was injured.`;
        injury = true;
        break;
      }
      default: {
        occupation = pick(rng, ['Delivery driver', 'Nurse', 'Teacher', 'Warehouse associate', 'Software engineer']);
        [city, state, zip] = pick(rng, [['Miami', 'FL', '331'], ['Boston', 'MA', '021'], ['Seattle', 'WA', '981'], ['Phoenix', 'AZ', '850']]);
        policy = pick(rng, ['Mandatory tip sharing with management', 'Denial of pregnancy accommodations', 'Automatic clock-out at 40 hours']);
        relationship = pick(rng, ['Employee terminated', 'Witness', 'Employee demoted after leave']);
        relief = pick(rng, ['Reinstatement', 'Policy change']);
        age = clamp(Math.round(45 + rng.normal() * 18), 18, 80);
        damages = Math.round(Math.abs(rng.normal()) * 90000);
        unpaid = rng.next() < 0.5 ? Math.round(rng.uniform(20, 40)) : null;
        start = [2021 + rng.int(4), rng.int(12)];
        end = [start[0], start[1]];
        shift = pick(rng, ['Day', 'Night']);
        manager = pick(rng, ['Supervisor A', 'Manager G', 'Recruiter D']);
        protectedClasses = [pick(rng, ['race', 'religion', 'sex'])];
        origin = pick(rng, ['Nigeria', 'Ukraine', 'Vietnam', 'France']);
        story = 'My situation was different from most others; I raised concerns and was treated unfairly afterwards.';
        injury = rng.next() < 0.3;
      }
    }

    // Pure interaction: escalation iff exactly one of (night shift, Supervisor A).
    let escalated = null;
    if (group === 'overtime' || group === 'bridge') {
      const xor = (shift === 'Night') !== (manager === 'Supervisor A');
      escalated = rng.next() < 0.9 ? xor : !xor;
      truth.escalationById[id] = xor;
    } else {
      escalated = rng.next() < 0.3;
    }

    // Intake date: lower rate before the surge day, higher after.
    const beforeShare = 0.3;
    const intake = rng.next() < beforeShare
      ? intakeStart + rng.next() * (surgeDay - intakeStart)
      : surgeDay + rng.next() * (intakeEnd - surgeDay);

    const timeframe = ongoing
      ? `${monthYear(start[0], start[1])} - Present`
      : start[0] === end[0] && start[1] === end[1]
        ? monthYear(start[0], start[1])
        : `${monthYear(start[0], start[1])} - ${monthYear(end[0], end[1])}`;

    const detail = pick(rng, ['It happened repeatedly.', 'Coworkers saw the same thing.', 'I reported it to HR.', 'I kept records of my hours.', 'Nothing changed after I complained.', 'Several colleagues left.']);
    const record = {
      id,
      campaign_id: campaignId,
      full_legal_name: name,
      age: rng.next() < 0.08 ? '' : String(age),
      occupation,
      national_origin: origin,
      full_address: `${100 + rng.int(9800)} Example St, ${city}, ${state} ${zip}${String(rng.int(100)).padStart(2, '0')}`,
      email: `${id}@example.test`,
      protected_classes: protectedClasses.join('; '),
      selected_policies_or_practices: policy,
      relationship_to_harm: relationship,
      relief_sought: relief,
      date_or_timeframe_of_harm: timeframe,
      what_happened: `${story} ${detail}`,
      shift: rng.next() < 0.05 ? '' : shift,
      manager,
      unpaid_hours_per_week: unpaid === null ? '' : String(unpaid),
      claimed_damages: `$${Math.max(0, damages).toLocaleString('en-US')}`,
      injury_reported: injury ? 'yes' : 'no',
      complaint_escalated: escalated ? 'yes' : 'no',
      created_at: new Date(Math.floor(intake / 1000) * 1000).toISOString(),
    };
    participants.push(record);
    truth.groupById[id] = group;
  });

  const campaign = {
    id: campaignId,
    title: 'Synthetic warehouse, hiring and tips investigation',
    description: 'Fictional data with planted structure for testing.',
  };
  const deadlines = [
    { id: 'press', campaign_id: campaignId, title: 'Press coverage', date: '2024-06-15' },
  ];
  return { campaign, participantFilings: participants, deadlines, truth };
}
