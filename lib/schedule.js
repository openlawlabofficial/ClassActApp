/**
 * Deadline and schedule rules shared by the agenda, calendar, timeline,
 * campaign list, overview and search, so they all agree on dates and status.
 */
import { filterByCampaign } from './workflow.js';
import { filingScheduleEntries } from './filings.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Preset colours offered for deadlines. The first is the default. */
export const DEADLINE_COLORS = [
  { value: '#b47745', label: 'Copper' },
  { value: '#2a4fd4', label: 'Blue' },
  { value: '#0f766e', label: 'Teal' },
  { value: '#1f8a4c', label: 'Green' },
  { value: '#b45309', label: 'Amber' },
  { value: '#c9302c', label: 'Red' },
  { value: '#6d4fd8', label: 'Violet' },
  { value: '#525b6c', label: 'Grey' },
];
export const DEFAULT_DEADLINE_COLOR = DEADLINE_COLORS[0].value;

export const CRITICAL_WINDOWS = [
  { value: 3, label: '3 days before' },
  { value: 7, label: '1 week before' },
  { value: 14, label: '2 weeks before' },
  { value: 30, label: '1 month before' },
];

/** Deadlines created for a submission's due date are shown as the submission. */
export function isSubmissionLinkedDeadline(deadline) {
  return typeof deadline?.name === 'string' && deadline.name.startsWith('Submission: ');
}

/**
 * Due moment for a "YYYY-MM-DD" date and optional "HH:MM" time. A date
 * without a time is due at the end of that day.
 */
export function parseDueDate(dateValue, timeValue) {
  const [year, month, day] = String(dateValue || '').split('-').map(Number);
  if (!year || !month || !day) return null;
  const [hours, minutes] = timeValue ? String(timeValue).split(':').map(Number) : [23, 59];
  const date = new Date(year, month - 1, day, Number.isFinite(hours) ? hours : 23, Number.isFinite(minutes) ? minutes : 59);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getDeadlineDate(deadline) {
  return parseDueDate(deadline?.date, deadline?.time) || new Date();
}

export function isDeadlineCompleted(deadline) {
  return Boolean(deadline?.completedAt);
}

export function isDeadlineOverdue(deadline, now = new Date()) {
  return !isDeadlineCompleted(deadline) && getDeadlineDate(deadline) < now;
}

/** Within the deadline's own warning window (default one week). */
export function isDeadlineCritical(deadline, now = new Date()) {
  if (isDeadlineCompleted(deadline) || isDeadlineOverdue(deadline, now)) return false;
  const windowDays = Number(deadline?.critical) || 7;
  return now.getTime() >= getDeadlineDate(deadline).getTime() - windowDays * DAY_MS;
}

export function campaignDeadlines(deadlines, campaignId) {
  return (deadlines || []).filter((deadline) => deadline.campaign_id === campaignId && !isSubmissionLinkedDeadline(deadline));
}

/**
 * Every dated item for a campaign, oldest first: deadlines, document due
 * dates (kind `submission`, the editor's record name) and submissions'
 * filing deadlines and follow-up actions (kind `filing`), each with its
 * status worked out once.
 */
export function buildScheduleItems({ deadlines, submissions, filings = [], campaignId, now = new Date() }) {
  const items = [];
  campaignDeadlines(deadlines, campaignId).forEach((deadline) => {
    const due = parseDueDate(deadline.date, deadline.time);
    if (!due) return;
    const completed = isDeadlineCompleted(deadline);
    items.push({
      kind: 'deadline',
      id: deadline.id,
      title: deadline.name || 'Untitled deadline',
      description: deadline.description || '',
      dateKey: deadline.date,
      due,
      allDay: !deadline.time,
      hard: Boolean(deadline.hard),
      color: deadline.color || DEFAULT_DEADLINE_COLOR,
      completed,
      overdue: !completed && due < now,
      critical: isDeadlineCritical(deadline, now),
      source: deadline,
    });
  });
  filterByCampaign(submissions || [], campaignId, { includeUnscoped: true }).forEach((submission) => {
    // Archived documents have been filed and put away; they leave the schedule.
    if (submission.archivedAt) return;
    const due = parseDueDate(submission.date, submission.time);
    if (!due) return;
    const completed = Boolean(submission.completedAt);
    items.push({
      kind: 'submission',
      id: submission.id,
      title: submission.title || 'Untitled document',
      description: submission.description || '',
      dateKey: submission.date,
      due,
      allDay: !submission.time,
      hard: Boolean(submission.hard),
      status: submission.status || 'draft',
      completed,
      overdue: !completed && due < now,
      critical: false,
      source: submission,
    });
  });
  filingScheduleEntries(filings, campaignId).forEach((entry) => {
    const due = parseDueDate(entry.date, entry.time);
    if (!due) return;
    items.push({
      kind: 'filing',
      id: entry.id,
      filingId: entry.filingId,
      title: entry.title,
      description: '',
      dateKey: entry.date,
      due,
      allDay: !entry.time,
      hard: entry.hard,
      status: entry.status,
      completed: entry.completed,
      overdue: !entry.completed && due < now,
      critical: !entry.completed && due >= now && now.getTime() >= due.getTime() - 7 * DAY_MS,
      source: entry,
    });
  });
  return items.sort((a, b) => a.due - b.due);
}

/** The next open item due now or later, if any. */
export function nextScheduleItem(items, now = new Date()) {
  return items.find((item) => !item.completed && item.due >= now) || null;
}
