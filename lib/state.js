/**
 * Application state management for the ClassAct application.
 * Contains the centralized state object and persistence functions.
 */

import { notifyLocalWrite } from './sync-hooks.js';

/**
 * Data type definitions for CSV imports.
 * Specifies required and optional columns for each data type.
 *
 * Rules:
 * - IDs (id, campaign_id) are MANDATORY internally but OPTIONAL in user-facing CSVs.
 * - If an ID is missing or empty, the system MUST generate one.
 * - If an ID is provided and collides, the system MUST NOT silently overwrite.
 * - created_at is auto-filled if missing.
 * - campaign_id for participants is selected in UI and injected by importer.
 */
export const DATA_TYPES = {
  campaigns: {
    label: 'Campaigns (case context)',
    required: [
      'title',
      'description',
      'policy_or_practice',
      'ideal_harm_summary',
      'ideal_harm_timeframe',
      'case_type',
    ],
    optional: [
      'ideal_legal_status',
      'ideal_relief',
      'ideal_protected_classes',
      'important_harm_summary',
      'id',
      'created_at',
    ],
  },
  participantFilings: {
    label: 'Participant filings',
    required: [
      'full_legal_name',
      'email',
      'age',
      'full_address',
      'relationship_to_harm',
      'date_or_timeframe_of_harm',
      'what_happened',
    ],
    optional: [
      'occupation',
      'national_origin',
      'protected_classes',
      'selected_policies_or_practices',
      'relief_sought',
      'id',
      'created_at',
    ],
  },
  joinFormResponses: {
    label: 'Join form responses',
    required: ['responses', 'created_at', 'updated_at'],
    optional: ['id', 'campaign_id'],
  },
  campaignSubmissions: {
    label: 'Campaign submissions',
    required: ['submission_type_id', 'status', 'source', 'parent_submission_id', 'created_at'],
    optional: ['id', 'campaign_id'],
  },
};

/**
 * Pagination settings.
 */
export const PAGE_SIZE = 15;
export const PARTICIPANT_ASSETS_PAGE_SIZE = 7;

/**
 * Virtual scrolling settings.
 */
export const VIRTUAL_ROW_GAP = 12;
export const VIRTUAL_ROW_HEIGHT = 118;
export const VIRTUAL_ROW_BUFFER = 6;

/**
 * LocalStorage keys.
 */
export const STORAGE_KEYS = {
  SUBMISSIONS: 'submissions',
  TIMELINE_DEADLINES: 'timelineDeadlines',
  CITATION_SETTINGS: 'draftCitationSettings',
};

/**
 * Central application state object.
 * This is the single source of truth for all application data.
 */
export const state = {
  // File imports
  files: [],
  assetUploads: [],
  imports: [],

  // Database records
  campaigns: [],
  participantFilings: [],
  joinFormResponses: [],
  campaignSubmissions: [],
  assets: [],

  // Selection state
  selectedCampaignId: null,
  selectedParticipantId: null,
  selectedSubmissionId: null,

  // Pagination state
  searchPage: 1,
  participantAssetsPage: 1,

  // Timeline and documents (stored in localStorage). Document records are
  // kept under the editor's original name, `submissions`; court filings
  // (the Submissions tab) are `filings` (lib/filings.js).
  deadlines: [],
  submissions: [],
  filings: [],
  selectedFilingId: null,
  filingStep: null,
  showArchivedFilings: false,
  showArchivedDocuments: false,
  // Submissions list: the case whose submissions are shown (null: all).
  submissionsCaseFilter: null,

  // UI state
  submissionSidebarMode: 'all',
  submissionPacketDraft: [],
  submissionDraftView: 'document',
  submissionTreeSidebarEnabled: false,
  submissionInsertionTab: 'data',
  submissionReviewDocId: 'main',
  submissionDraftSidebarsHidden: false,
  submissionDraftBlocksLocked: false,

  // Schedule/calendar state
  scheduleView: 'agenda',
  calendarMonth: new Date().getMonth(),
  calendarYear: new Date().getFullYear(),
  calendarSelectedDate: null,
  agendaShowCompleted: false,

  // Overview participant table
  participantQuery: '',
  participantSort: 'name',

  // Search state
  searchQuery: '',
  searchType: 'all',
  searchTimeframe: '',
  searchSort: 'relevance',
  selectedRecord: null,
  // Saved analyses of the open campaign, listed for Search ({ campaignId, records }).
  savedAnalyses: null,
};

/**
 * Loads submissions from localStorage.
 * @returns {object[]} - Array of submission objects
 */
export function loadSubmissions() {
  const raw = localStorage.getItem(STORAGE_KEYS.SUBMISSIONS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

/**
 * Saves submissions to localStorage.
 */
export function saveSubmissions() {
  localStorage.setItem(STORAGE_KEYS.SUBMISSIONS, JSON.stringify(state.submissions));
}

/**
 * Loads timeline deadlines from localStorage.
 * @returns {object[]} - Array of deadline objects
 */
export function loadTimelineDeadlines() {
  const raw = localStorage.getItem(STORAGE_KEYS.TIMELINE_DEADLINES);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

/**
 * Saves timeline deadlines to localStorage.
 */
export function saveTimelineDeadlines() {
  localStorage.setItem(STORAGE_KEYS.TIMELINE_DEADLINES, JSON.stringify(state.deadlines));
  notifyLocalWrite('deadlines');
}

/**
 * Loads citation settings from localStorage.
 * @returns {{ autoDetect: boolean, improve: boolean }}
 */
export function loadCitationSettings() {
  const raw = localStorage.getItem(STORAGE_KEYS.CITATION_SETTINGS);
  if (!raw) return { autoDetect: false, improve: false };
  try {
    return JSON.parse(raw);
  } catch (error) {
    return { autoDetect: false, improve: false };
  }
}

/**
 * Saves citation settings to localStorage.
 * @param {{ autoDetect: boolean, improve: boolean }} settings
 */
export function saveCitationSettings(settings) {
  localStorage.setItem(STORAGE_KEYS.CITATION_SETTINGS, JSON.stringify(settings));
}

/**
 * Gets the currently selected submission.
 * @returns {object|null} - The selected submission or null
 */
export function getSelectedSubmission() {
  return state.submissions.find((s) => s.id === state.selectedSubmissionId) || null;
}

/**
 * Gets the currently selected campaign.
 * @returns {object|null} - The selected campaign or null
 */
export function getSelectedCampaign() {
  return state.campaigns.find((c) => c.id === state.selectedCampaignId) || null;
}

/**
 * Gets the currently selected participant.
 * @returns {object|null} - The selected participant or null
 */
export function getSelectedParticipant() {
  return state.participantFilings.find((p) => p.id === state.selectedParticipantId) || null;
}
