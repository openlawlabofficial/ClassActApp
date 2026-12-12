import { readFile, writeFile } from 'node:fs/promises';
import { parseCSV } from '../lib/utils.js';

const campaignId = 'sample-campaign-006';
const campaign = [
  campaignId,
  'Distribution Center Pay Practices',
  'Fictional wage-and-hour campaign with 50 participant filings for testing Data Studio, Explore and Class Cohesion.',
  'Automatic meal deductions; Unpaid pre-shift checks; Unpaid post-shift work',
  'Workers at three distribution centers report time worked without pay.',
  'Preliminary investigation.',
  'January 2024 - December 2024',
  'Back pay; Corrected time records; Timekeeping policy changes',
  'age; disability; national_origin',
  'Reported hours and policies vary by role and shift.',
  'Wage and hour',
  '2025-01-08T09:00:00Z',
];

const cohorts = [
  {
    size: 22, city: 'Phoenix, AZ 85001', shift: 'Day', startMonth: 0, baseHours: 2,
    roles: ['Order picker', 'Packer', 'Inventory clerk'],
    policy: 'Automatic meal deductions', relationship: 'Employee directly affected',
    account: 'The system deducted meal breaks even when workflow kept me on the floor.',
  },
  {
    size: 17, city: 'Reno, NV 89501', shift: 'Evening', startMonth: 3, baseHours: 4,
    roles: ['Forklift operator', 'Order picker', 'Shipping clerk'],
    policy: 'Unpaid pre-shift checks', relationship: 'Employee directly affected',
    account: 'I was expected to perform equipment and safety checks before clocking in.',
  },
  {
    size: 11, city: 'Stockton, CA 95202', shift: 'Night', startMonth: 6, baseHours: 6,
    roles: ['Shipping clerk', 'Packer', 'Forklift operator'],
    policy: 'Unpaid post-shift work', relationship: 'Former employee',
    account: 'I stayed after clocking out to finish the handoff and reconcile outbound loads.',
  },
];

const participantRows = [];
const origins = ['United States', 'Mexico', 'Philippines', 'Vietnam', 'Canada'];
const classes = ['', 'age', 'national_origin', 'age; national_origin', 'disability', 'sex'];
const remedies = ['Back pay', 'Back pay; Corrected time records', 'Back pay; Timekeeping policy changes'];
const details = [
  'I kept copies of several weekly schedules.',
  'My report to the shift supervisor was made in person.',
  'The practice became more frequent during peak weeks.',
  'Coworkers on the same assignment described similar instructions.',
];
const month = (index) => `2024-${String(index + 1).padStart(2, '0')}`;

for (const [group, cohort] of cohorts.entries()) {
  const secondaryPolicy = cohorts[(group + 1) % cohorts.length].policy;
  for (let index = 0; index < cohort.size; index += 1) {
    const number = participantRows.length + 1;
    const suffix = String(number).padStart(2, '0');
    const harmMonth = cohort.startMonth + (index % 5);
    const harmPeriod = index % 3 === 0 ? `${month(harmMonth)} - ${month(harmMonth + 1)}` : `${month(harmMonth)}-12`;
    const roleIndex = (Math.floor(index / 2) + group) % cohort.roles.length;
    const hours = number === 50 ? 18.5 : cohort.baseHours + ((index * 7) % 12) / 2;
    const wages = Math.round(hours * (12 + (index * 5) % 13) * (19 + roleIndex * 3));
    const created = new Date(Date.UTC(2025, group, 4 + index, 10)).toISOString();

    participantRows.push([
      `sample-pay-practices-participant-${suffix}`,
      campaignId,
      `Fictional Worker ${suffix}`,
      number % 17 === 0 ? '' : 20 + ((number * 7 + group * 3) % 46),
      cohort.roles[roleIndex],
      origins[(index * 3 + group) % origins.length],
      `${100 + number} Example Way, ${cohort.city}`,
      `pay-practices-${suffix}@example.com`,
      classes[(index + group) % classes.length],
      index % 4 === 0 ? `${cohort.policy}; ${secondaryPolicy}` : cohort.policy,
      index % 7 === 0 ? 'Coworker witness' : cohort.relationship,
      remedies[(Math.floor(index / 3) + group) % remedies.length],
      harmPeriod,
      `${cohort.account} ${details[(index * 3 + group) % details.length]}`,
      created,
      index % 8 === 0 ? cohorts[(group + 1) % cohorts.length].shift : cohort.shift,
      index % 11 === 0 ? '' : hours,
      index % 9 === 0 ? '' : wages,
    ]);
  }
}

function toCsv(rows) {
  return rows.map((row) => row.map((value) => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(',')).join('\n') + '\n';
}

// Preserve the original examples and replace only the generated campaign and its filings.
async function updateSampleFile(name, key, generatedRows, newColumns = []) {
  const path = new URL(`../public/templates/${name}`, import.meta.url);
  const { headers, rows } = parseCSV(await readFile(path, 'utf8'));
  const keyIndex = headers.indexOf(key);
  const kept = rows.filter((row) => row[keyIndex] !== campaignId);
  const columns = [...headers, ...newColumns.filter((column) => !headers.includes(column))];
  await writeFile(path, toCsv([columns, ...kept.map((row) => columns.map((_, i) => row[i])), ...generatedRows]));
}

await updateSampleFile('sample-campaigns.csv', 'id', [campaign]);
await updateSampleFile('sample-participants.csv', 'campaign_id', participantRows,
  ['work_shift', 'weekly_unpaid_hours', 'estimated_lost_wages_usd']);
