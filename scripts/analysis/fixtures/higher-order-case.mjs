/**
 * Synthetic cases with planted higher-order structure that no single
 * characteristic or pair of characteristics reveals, plus controls that must
 * NOT be reported as higher-order. Used to verify Class Cohesion.
 *
 * Scenarios
 *   parity3    shift, contract and site are each balanced and pairwise
 *              independent, but 90% of participants hold one of the four
 *              "even" combinations — a pure three-way relationship.
 *   parity4    shift, contract, site and team: every set of three is
 *              independent, but 90% hold an even four-way combination.
 *   multilevel department (3 levels), grade (3) and region (3): pairwise
 *              independent, but (department + grade + region) mod 3 = 0
 *              for 85% — a three-way relationship over multi-level fields
 *              whose cells (≈ 11%) sit near the support threshold.
 *   outcome3   shift, contract and site are independent; injury_reported
 *              is "yes" for 90% of participants with an odd combination
 *              and 10% otherwise: no factor or pair predicts injury.
 *   pairwise   control: shift and contract strongly associated, site
 *              independent — pairwise structure only.
 *   null       control: everything independent.
 * Every scenario adds noise characteristics (categorical and numeric) so
 * the planted fields are a small part of the data.
 */
import { createRng } from '../../../lib/analysis/core/random.js';

export const HIGHER_ORDER_SCENARIOS = ['parity3', 'parity4', 'multilevel', 'outcome3', 'pairwise', 'null'];

const pick = (rng, list) => list[rng.int(list.length)];

export function generateHigherOrderCase(scenario, { n = 600, seed = `higher-order-${scenario}`, noise = 8 } = {}) {
  if (!HIGHER_ORDER_SCENARIOS.includes(scenario)) throw new Error(`Unknown scenario ${scenario}`);
  const rng = createRng(seed);
  const participants = [];
  const truth = { fields: [], order: 0, membersOfPlanted: [] };
  for (let i = 0; i < n; i += 1) {
    const id = `ho-${String(i + 1).padStart(4, '0')}`;
    const record = { id, campaign_id: 'higher-order' };
    const bit = () => rng.int(2);
    let a = bit();
    let b = bit();
    let c = bit();
    let d = bit();
    let planted = false;
    switch (scenario) {
      case 'parity3': {
        // Draw (a, b) uniformly, then c from the parity rule with 90% probability.
        const keep = rng.next() < 0.9;
        c = keep ? (a ^ b) : 1 - (a ^ b);
        planted = keep;
        truth.fields = ['shift', 'contract', 'site'];
        truth.order = 3;
        break;
      }
      case 'parity4': {
        const keep = rng.next() < 0.9;
        d = keep ? (a ^ b ^ c) : 1 - (a ^ b ^ c);
        planted = keep;
        truth.fields = ['shift', 'contract', 'site', 'team'];
        truth.order = 4;
        break;
      }
      case 'multilevel': {
        const x = rng.int(3);
        const y = rng.int(3);
        const keep = rng.next() < 0.85;
        const z = keep ? (6 - x - y) % 3 : (7 - x - y + rng.int(2)) % 3;
        record.department = ['Logistics', 'Retail', 'Finance'][x];
        record.grade = ['Junior', 'Mid', 'Senior'][y];
        record.region = ['East', 'West', 'Central'][z];
        planted = (x + y + z) % 3 === 0;
        truth.fields = ['department', 'grade', 'region'];
        truth.order = 3;
        break;
      }
      case 'outcome3': {
        const odd = (a ^ b ^ c) === 1;
        record.injury_reported = rng.next() < (odd ? 0.9 : 0.1) ? 'yes' : 'no';
        planted = odd && record.injury_reported === 'yes';
        truth.fields = ['shift', 'contract', 'site', 'injury_reported'];
        truth.order = 4;
        truth.target = 'injury_reported';
        break;
      }
      case 'pairwise': {
        b = rng.next() < 0.85 ? a : 1 - a;
        truth.fields = [];
        truth.order = 0;
        break;
      }
      default:
        break;
    }
    if (scenario !== 'multilevel') {
      record.shift = a ? 'Night' : 'Day';
      record.contract = b ? 'Agency' : 'Direct';
      record.site = c ? 'North' : 'South';
      if (scenario === 'parity4') record.team = d ? 'Blue' : 'Green';
    }
    for (let k = 0; k < noise; k += 1) record[`attribute_${k + 1}`] = pick(rng, ['p', 'q', 'r']);
    record.tenure_years = String(Math.round(Math.abs(5 + rng.normal() * 3) * 10) / 10);
    record.hours_per_week = String(Math.round(38 + rng.normal() * 6));
    participants.push(record);
    if (planted) truth.membersOfPlanted.push(id);
  }
  return { campaign: { id: 'higher-order', title: `Higher-order scenario: ${scenario}` }, participantFilings: participants, truth };
}
