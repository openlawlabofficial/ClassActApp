import { getRecapAuthHeaders, setupRecapSettings } from './lib/recap-settings.js';
import { citationTypeFor, detectCitations, reporterFromCitationText, setLearnedReporters } from './lib/citation-detector.js';
import { createCitationSearch } from './lib/citation-search.js';
import { EditorTriggers, TRIGGERS, normalizeTriggerSettings } from './lib/editor-triggers.js';
import { CitationDetection, refreshCitationDetection, unwrapAllCitations, clearCitationMatchCache } from './lib/editor-citations.js';
import { FootnoteNumbering } from './lib/editor-footnotes.js';
import { BlankLines, foldBlankParagraphsJson, tidyBlankParagraphs } from './lib/editor-blank-lines.js';
import {
  Redaction, RedactionBox, applyRedactionsTransaction, hasRedactions, pageRedactionState, pageSelectionSpans, planPageRedaction,
  redactDocumentJson, redactRenderedPages, redactionMode, redactionRanges, setPageRedaction, setRedactionTransaction,
} from './lib/editor-redaction.js';
import { exportRedactedXml, removeReviewArtifacts, sanitizeRedactedPages, verifyRedactedHtml, verifyRedactedPdf } from './lib/redaction-export.js';
import { FindReplace, clearFind, findStep, getFindState, replaceAll, replaceCurrent, setFindQuery } from './lib/editor-find.js';
import { changeIndent, primaryFontFamily, readSelectionFormatting, setAlignment, setLineSpacing } from './lib/editor-formatting.js';
import { createDocumentImageView, createImageStore, hydrateDocumentImages } from './lib/editor-images.js';
import { createEditorUi } from './lib/editor-ui.js';
import { selectionForItem } from './lib/editor-navigation.js';
import { applyDocumentParagraphStyle, createDocumentRibbon, ribbonParagraphStyle } from './lib/document-ribbon.js';
import { NODE_CATALOG, NODE_GROUPS } from './lib/node-catalog.js';
import { hydrateIcons, iconSvg } from './lib/ribbon-icons.js';
import {
  applyTrackedEdits,
  collectTrackedBlocks,
  createReviewTracking,
  listChanges,
  originalTextOffset,
  rangeFromOriginalOffsets,
  serializeTracked,
} from './lib/review-tracking.js';
import { hasMeaningfulDraftContent } from './lib/draft-content.js';
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import UniqueID from '@tiptap/extension-unique-id';
import Underline from '@tiptap/extension-underline';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { EditorState, NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  ClassActAttributes,
  ClassActBlock,
  ClassActDataContainer,
  ClassActSection,
  LegalCitation,
  LegalFootnote,
  LegalStructure,
  SplitLine,
  SplitLineSegment,
  DocumentField,
  StructuralElement,
  CourtHeading,
  CaptionBlock,
  AttorneyBlock,
  RepresentationLine,
  ClosingBlock,
  SignatureBlock,
  ApprovalBlock,
  TitleBlock,
  CertificateBlock,
  OrderBlock,
  DocumentImage,
  LEGAL_STRUCTURE_TYPES,
  LEGACY_STRUCTURED_SECTION_TYPES,
  STRUCTURED_CONTAINER_TYPES,
  collectInheritedNodeStyles,
  getTiptapDocument,
  legacyAstToTiptap,
  mergeStructureEdit,
  sameDocument,
  lintLegalDocument,
  shouldInvalidateTiptapDocument,
  reconcileDocumentToBlocks,
  tiptapToLegacyAst,
} from './lib/tiptap-document.js';
import { openDatabase } from './lib/db.js';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { createBridge } from './lib/collab-client/bridge.js';
import { createCollaboration } from './lib/collab-client/engine.js';
import { createPermissions } from './screens/permission-dialogs.js';
import { openConflictsDialog } from './screens/workspace.js';
import { documentSchema, schemaSignature } from './lib/document-schema.js';
import { setLocalWriteListener, notifyLocalWrite } from './lib/sync-hooks.js';
import { recordLabel as collabRecordLabel } from './lib/collab/model.js';
import { notify, initNotifications } from './lib/notify.js';
import { sanitizeDraftHtml } from './lib/html-sanitizer.js';
import { filterByCampaign, findDuplicateIds } from './lib/workflow.js';
import { createConvertedTemplate, htmlToTiptapDocument, looksLikeHeading, matchesSignatureCue, plainTextToTiptapDocument, pleadingLinesToTiptapDocument } from './lib/document-template-converter.js';
import { identifyTextArtifacts, isCourtArtifactText } from './lib/recap-structured-content.js';
import { buildPageLayout } from './lib/pdf-text-layout.js';
import { collectFieldParts, distributeGroupValue } from './lib/document-fields.js';
import { DocumentPagination, PLEADING_LINES, collectFlowFromDoc, collectFlowFromDom, createNoteMeasurer, footnotesHtml, measurePages, remeasurePagination } from './lib/editor-pagination.js';
import { pageFurniture, pageGeometry } from './lib/document-pagination.js';
import { nestDocumentSections, sectionKindLabel, sectionOutline } from './lib/document-sections.js';
import { formatPageRanges, getRecapDocumentDownloadUrl, getRecapDocumentTextUrl, getRecapErrorMessage, looksLikeNumberedPleadingPaper, searchRecap, splitOcrTextIntoPages, stripEcfStampLines, stripLayoutConfirmedEdgeLines, stripPleadingLineNumbers, stripRepeatedBoilerplateLines } from './lib/recap-client.js';
import {
  escapeHtml,
  humanize,
  formatBytes,
  parseCSV,
  formatShortDate,
  yieldToMainThread,
  parseAssetFilename,
  normalizeAssetToken,
  isUnassignedPrefix,
  formatAssetTitle,
  createDraftBlockId,
  normalizeDraftText,
} from './lib/utils.js';
import {
  normalizeLegalDocMlAst,
  validateLegalDocMlAst,
  exportLegalDocMlXml,
  createTemplateExportPayload,
  validateTemplateImportPayload,
} from './lib/legal-docml.js';
import {
  DATA_TYPES,
  VIRTUAL_ROW_GAP,
  VIRTUAL_ROW_HEIGHT,
  VIRTUAL_ROW_BUFFER,
  state,
  getSelectedCampaign,
  getSelectedSubmission,
  loadTimelineDeadlines,
  saveTimelineDeadlines,
} from './lib/state.js';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/inter';
import { initTheme, setThemePreference } from './lib/ui/theme.js';
import { html, render } from 'lit-html';
import { registerSW } from 'virtual:pwa-register';
import { createRouter, parseRoute } from './lib/ui/router.js';
import { chooseDialog, confirmDialog } from './lib/ui/dialog.js';
import { pluralize } from './lib/ui/format.js';
import { buildScheduleItems, DEFAULT_DEADLINE_COLOR, getDeadlineDate, isDeadlineCompleted } from './lib/schedule.js';
import { appBarTemplate } from './screens/shell.js';
import { campaignsTemplate } from './screens/campaigns.js';
import { openCampaignDialog as showCampaignDialog, openExportDialog as showExportDialog } from './screens/campaign-dialogs.js';
import { importTemplate } from './screens/import.js';
import { openTemplateDialog as showTemplateDialog, settingsTemplate } from './screens/settings.js';
import { overviewTemplate } from './screens/overview.js';
import { agendaTemplate, calendarTemplate, openDeadlineDialog as showDeadlineDialog, scheduleSummary } from './screens/schedule.js';
import { resetSearchEditing, searchTemplate } from './screens/search.js';
import { syncFieldSchema, withFieldPreferences } from './lib/fields/schema.js';
import { FIELD_TYPES } from './lib/fields/infer.js';
import { createAnalysisStore } from './lib/analysis/persistence/store.js';
import { openHelpDrawer } from './screens/help.js';
import { documentsTemplate } from './screens/documents.js';
import {
  applyArchivePolicy, archiveDocument as archivedDocument, loadArchiveSettings, restoreDocument as restoredDocument, saveArchiveSettings,
} from './lib/document-archive.js';
import { setupFilingActions } from './screens/filing-actions.js';
import { submissionsListTemplate, filingWorkspaceTemplate } from './screens/submissions.js';
import { analyzeDocumentContent, filingScheduleEntries, loadFilings, scanPrivacy, FILINGS_STORAGE_KEY, normalizeFiling } from './lib/filings.js';

// Note: loadSubmissions, saveSubmissions, loadCitationSettings, saveCitationSettings
// are defined locally due to their dependencies on module-level state and normalization functions.

// Timeline V2 elements (Schedule → Timeline)
const timelineV2Today = document.getElementById('timeline-v2-today');
const timelineV2Range = document.getElementById('timeline-v2-range');
const timelineV2Viewport = document.getElementById('timeline-v2-viewport');
const timelineV2Content = document.getElementById('timeline-v2-content');
const timelineV2Progress = document.getElementById('timeline-v2-progress');
const timelineV2Nodes = document.getElementById('timeline-v2-nodes');
const timelineV2Empty = document.getElementById('timeline-v2-empty');
const timelineV2JumpStart = document.getElementById('timeline-v2-jump-start');
const timelineV2JumpEnd = document.getElementById('timeline-v2-jump-end');
const timelineV2LabelCard = document.getElementById('timeline-v2-label-card');
const timelineV2LabelClose = document.getElementById('timeline-v2-label-close');
const timelineV2LabelTitle = document.getElementById('timeline-v2-label-title');
const timelineV2LabelDate = document.getElementById('timeline-v2-label-date');
const timelineV2LabelMeta = document.getElementById('timeline-v2-label-meta');
const timelineV2ScrollbarThumb = document.getElementById('timeline-v2-scrollbar-thumb');
const submissionAddToggle = document.getElementById('submission-add-toggle');
const submissionModal = document.getElementById('submission-modal');
const submissionModalOverlay = document.getElementById('submission-modal-overlay');
const submissionModalClose = document.getElementById('submission-modal-close');
const submissionForm = document.getElementById('submission-form');
const submissionFormTypeInput = document.getElementById('submission-form-type');
const submissionFormTemplateInput = document.getElementById('submission-form-template');
const submissionFormCustomTypeLabel = document.getElementById('submission-form-custom-type-label');
const submissionDraftTitle = document.getElementById('submission-draft-title');
const submissionDraftMeta = document.getElementById('submission-draft-meta');
const submissionDraftDescription = document.getElementById('submission-draft-description');
const submissionDraftBack = document.getElementById('submission-draft-back');
const submissionSaveExit = document.getElementById('submission-save-exit');
const submissionMoveReview = document.getElementById('submission-move-review');
const submissionStatusBadge = document.getElementById('submission-status-badge');
const submissionStatusTitle = document.getElementById('submission-status-title');
const submissionStatusMeta = document.getElementById('submission-status-meta');
const submissionDeadlineBadge = document.getElementById('submission-deadline-badge');
const submissionNextActionText = document.getElementById('submission-next-action-text');
const submissionChecklistProgress = document.getElementById('submission-checklist-progress');
const submissionPrimaryAction = document.getElementById('submission-primary-action');
const submissionSecondaryAction = document.getElementById('submission-secondary-action');
const submissionExportAction = document.getElementById('submission-export-action');
const checkContent = document.getElementById('check-content');
const checkValidation = document.getElementById('check-validation');
const checkReview = document.getElementById('check-review');
const submissionBeginDraft = document.getElementById('submission-begin-draft');
const beginDraftDialog = document.getElementById('begin-draft-dialog');
const beginDraftTemplateSelect = document.getElementById('begin-draft-template');
const beginDraftTemplateFile = document.getElementById('begin-draft-template-file');
const submissionDraftClear = document.getElementById('submission-draft-clear');
const submissionDraftEditor = document.getElementById('submission-draft-editor');
const submissionDocumentEditor = document.getElementById('submission-document-editor');
// Redaction mode on the Review screen (Review → Redact) and its "Show
// redacted text".
const reviewRedactionBar = document.getElementById('review-redaction-bar');
let reviewRedactionActive = false;
let reviewRedactionKey = '';
let reviewShowRedacted = false;
// Redactions made in Review change the draft and the render together, so
// the render stays current: the draft's updated time is left as it was.
let draftEditFromReview = false;
const submissionDocumentLint = document.getElementById('submission-document-lint');
const submissionDraftError = document.getElementById('submission-draft-error');
const submissionDraftViewButtons = document.querySelectorAll('[data-draft-view]');
const submissionDraftPanels = document.querySelectorAll('[data-draft-panel]');
const submissionDraftTreeSidebarToggle = document.getElementById('submission-draft-tree-sidebar-toggle');
const submissionDraftFile = document.getElementById('submission-draft-file');
const submissionDraftStatus = document.getElementById('submission-draft-status');
const submissionDraftLayout = document.getElementById('submission-draft-layout');
const submissionDraftSidebar = document.getElementById('submission-draft-sidebar');
const submissionDraftSidebarToggle = document.getElementById('submission-draft-sidebar-toggle');
const submissionDraftSidebarFloatToggle = document.getElementById(
  'submission-draft-sidebar-float-toggle',
);
const submissionDraftSidebarsToggle = document.getElementById('submission-draft-sidebars-toggle');
const submissionDraftBlocksLockToggle = document.getElementById('submission-draft-blocks-lock-toggle');
const submissionDraftCitationsToggle = document.getElementById('submission-draft-citations-toggle');
const submissionDraftCitationsCount = document.getElementById('submission-draft-citations-count');
const submissionDraftCitationsManual = document.getElementById('submission-draft-citations-manual');
const submissionDraftClearFormatting = document.getElementById('submission-draft-clear-formatting');
const submissionDraftSettings = document.getElementById('submission-draft-settings');
const submissionDraftSettingsModal = document.getElementById('submission-draft-settings-modal');
const submissionDraftSettingsOverlay = document.getElementById('submission-draft-settings-overlay');
const submissionDraftSettingsClose = document.getElementById('submission-draft-settings-close');
const documentStructureModeSelect = document.getElementById('document-structure-mode');
const citationAutoDetectToggle = document.getElementById('citation-auto-detect-toggle');
const citationImproveToggle = document.getElementById('citation-improve-toggle');
const citationClearAllButton = document.getElementById('citation-clear-all');
const submissionDraftInfo = document.getElementById('submission-draft-info');
const submissionDraftInfoModal = document.getElementById('submission-draft-info-modal');
const submissionDraftInfoOverlay = document.getElementById('submission-draft-info-overlay');
const submissionDraftInfoClose = document.getElementById('submission-draft-info-close');
const submissionDraftConfig = document.getElementById('submission-draft-config');
const submissionDraftTreeSidebar = document.getElementById('submission-draft-tree-sidebar');
const submissionDraftTreeSidebarFloatToggle = document.getElementById('submission-draft-tree-sidebar-float-toggle');
const submissionDraftConfigTitle = document.getElementById('submission-draft-config-title');
const submissionDraftConfigSubtitle = document.getElementById('submission-draft-config-subtitle');
const submissionDraftConfigFloatToggle = document.getElementById('submission-draft-config-float-toggle');
const draftConfigModeButtons = document.querySelectorAll('[data-config-mode]');
const draftConfigTextSection = document.querySelector('[data-config-section="text"]');
const draftFontScope = document.getElementById('draft-font-scope');
const draftFontFamily = document.getElementById('draft-font-family');
const draftFontSize = document.getElementById('draft-font-size');
const draftFontSizeDown = document.getElementById('draft-font-size-down');
const draftFontSizeUp = document.getElementById('draft-font-size-up');
const draftParagraphStyle = document.getElementById('draft-paragraph-style');
const draftLineSpacing = document.getElementById('draft-line-spacing');
const draftFormatBold = document.getElementById('draft-format-bold');
const draftFormatItalic = document.getElementById('draft-format-italic');
const draftFormatUnderline = document.getElementById('draft-format-underline');
const draftFormatUnordered = document.getElementById('draft-format-unordered');
const draftFormatOrdered = document.getElementById('draft-format-ordered');
const draftHistoryUndo = document.getElementById('draft-history-undo');
const draftHistoryRedo = document.getElementById('draft-history-redo');
const draftConfigFontFamily = document.getElementById('draft-config-font-family');
const draftConfigFontSize = document.getElementById('draft-config-font-size');
const draftConfigFontWeight = document.getElementById('draft-config-font-weight');
const draftConfigFontStyle = document.getElementById('draft-config-font-style');
const draftConfigLineHeight = document.getElementById('draft-config-line-height');
const draftConfigIndent = document.getElementById('draft-config-indent');
const draftConfigRole = document.getElementById('draft-config-role');
const draftConfigRenderHint = document.getElementById('draft-config-render-hint');
const draftConfigMarginSides = document.getElementById('draft-config-margin-sides');
const draftConfigMarginTop = document.getElementById('draft-config-margin-top');
const draftConfigMarginBottom = document.getElementById('draft-config-margin-bottom');
const draftConfigMarginsSection = document.querySelector('[data-config-section="margins"]');
const draftConfigMarginsRootOnlyRow = document.querySelector('[data-config-margins="root-only"]');
const draftConfigMarginsNote = document.getElementById('draft-config-margins-note');
const draftConfigMarginsSectionNote = document.getElementById('draft-config-margins-section-note');
const draftConfigLineBreakSection = document.querySelector('[data-config-section="line-break"]');
const draftConfigDocumentSection = document.querySelector('[data-config-section="document"]');
const draftConfigPageSize = document.getElementById('draft-config-page-size');
const draftConfigPageOrientation = document.getElementById('draft-config-page-orientation');
const draftConfigPageNumberingEnabled = document.getElementById('draft-config-page-numbering-enabled');
const draftConfigPageNumberingPosition = document.getElementById('draft-config-page-numbering-position');
const draftConfigLineNumberingEnabled = document.getElementById('draft-config-line-numbering-enabled');
const draftConfigPageBorderEnabled = document.getElementById('draft-config-page-border-enabled');
const draftConfigHeaderText = document.getElementById('draft-config-header-text');
const draftConfigFooterText = document.getElementById('draft-config-footer-text');
const draftConfigNavTitle = document.getElementById('draft-config-nav-title');
const draftConfigLineWidthFraction = document.getElementById('draft-config-line-width-fraction');
const draftConfigLineJustify = document.getElementById('draft-config-line-justify');
const draftConfigLineStyle = document.getElementById('draft-config-line-style');
const draftConfigLineBold = document.getElementById('draft-config-line-bold');
const draftConfigLineCount = document.getElementById('draft-config-line-count');
const draftConfigDeleteBlock = document.getElementById('draft-config-delete-block');
const draftConfigMoveButtons = document.querySelectorAll('[data-move-block]');
const submissionReviewValidation = document.getElementById('submission-review-validation');
const submissionReviewValidationList = document.getElementById('submission-review-validation-list');
const submissionDraftComparePanel = document.getElementById('submission-draft-compare-panel');
const submissionDraftCompareToggle = document.getElementById('submission-draft-compare-toggle');
const submissionDraftCompareSelect = document.getElementById('submission-draft-compare-select');
const submissionDraftCompareTimestamp = document.getElementById('submission-draft-compare-timestamp');
const submissionDraftCompareFile = document.getElementById('submission-draft-compare-file');
const submissionReviewConfirmModal = document.getElementById('submission-review-confirm-modal');
const submissionReviewConfirmOverlay = document.getElementById('submission-review-confirm-overlay');
const submissionReviewConfirmCancel = document.getElementById('submission-review-confirm-cancel');
const submissionReviewConfirmProceed = document.getElementById('submission-review-confirm-proceed');
const submissionRedraftConfirmModal = document.getElementById('submission-redraft-confirm-modal');
const submissionRedraftConfirmOverlay = document.getElementById('submission-redraft-confirm-overlay');
const submissionRedraftConfirmCancel = document.getElementById('submission-redraft-confirm-cancel');
const submissionRedraftConfirmProceed = document.getElementById('submission-redraft-confirm-proceed');
const submissionDeleteConfirmModal = document.getElementById('submission-delete-confirm-modal');
const submissionDeleteConfirmOverlay = document.getElementById('submission-delete-confirm-overlay');
const submissionDeleteConfirmCancel = document.getElementById('submission-delete-confirm-cancel');
const submissionDeleteConfirmProceed = document.getElementById('submission-delete-confirm-proceed');
const submissionReviewTitle = document.getElementById('submission-review-title');
const submissionReviewMeta = document.getElementById('submission-review-meta');
const submissionReviewCreated = document.getElementById('submission-review-created');
const submissionReviewBadge = document.getElementById('submission-review-badge');
const submissionReviewDocTabs = document.getElementById('submission-review-doc-tabs');
const submissionReviewViewer = document.getElementById('submission-review-viewer');
const submissionReviewSnapshot = document.getElementById('submission-review-snapshot');
const submissionReviewValidationSummary = document.getElementById('submission-review-validation-summary');
const submissionReviewAnnotationList = document.getElementById('submission-review-annotation-list');
const submissionReviewRedraft = document.getElementById('submission-review-redraft');
const submissionReviewBack = document.getElementById('submission-review-back');
const reviewCommentPopover = document.getElementById('review-comment-popover');
const reviewCommentInput = document.getElementById('review-comment-input');
const reviewCommentSave = document.getElementById('review-comment-save');
const reviewCommentCancel = document.getElementById('review-comment-cancel');
const reviewCommentEditModal = document.getElementById('review-comment-edit-modal');
const reviewCommentEditInput = document.getElementById('review-comment-edit-input');
const reviewCommentEditSave = document.getElementById('review-comment-edit-save');
const reviewCommentEditCancel = document.getElementById('review-comment-edit-cancel');
const reviewCommentToggle = document.getElementById('review-comment-toggle');
const reviewCommentModeHint = document.getElementById('review-comment-mode-hint');
const reviewTrackToggle = document.getElementById('review-track-toggle');
const reviewMarkupSelect = document.getElementById('review-markup');
const reviewCanvas = document.getElementById('submission-review-canvas');
const submissionReviewChangeList = document.getElementById('submission-review-change-list');
const reviewCommentCount = document.getElementById('review-comment-count');
const reviewChangeCount = document.getElementById('review-change-count');
const submissionPacketEdit = document.getElementById('submission-packet-edit');
const submissionSearchInput = document.getElementById('submission-search-input');
const submissionSearchClear = document.getElementById('submission-search-clear');
const submissionFilterType = document.getElementById('submission-filter-type');
const submissionSidebarResults = document.getElementById('submission-sidebar-results');
const submissionSidebarCount = document.getElementById('submission-sidebar-count');
const submissionSidebarPacketResults = document.getElementById('submission-sidebar-packet-results');
const submissionSidebarPacketCount = document.getElementById('submission-sidebar-packet-count');
const submissionSidebarPacketTab = document.getElementById('submission-sidebar-tab-packet');
const submissionSidebarTabButtons = document.querySelectorAll('[data-sidebar-tab]');
const submissionSidebarPanels = document.querySelectorAll('[data-sidebar-panel]');
const submissionDraftTree = document.getElementById('submission-draft-tree-editor');
const submissionDraftTreeSidebarList = document.getElementById('submission-draft-tree-sidebar-list');
const submissionPacketSearchInput = document.getElementById('submission-packet-search-input');
const submissionPacketSearchClear = document.getElementById('submission-packet-search-clear');
const submissionPacketFilterType = document.getElementById('submission-packet-filter-type');
const submissionPacketSidebarResults = document.getElementById('submission-packet-sidebar-results');
const submissionPacketSidebarCount = document.getElementById('submission-packet-sidebar-count');
const submissionPacketList = document.getElementById('submission-packet-list');
const submissionPacketSave = document.getElementById('submission-packet-save');
const submissionPacketBack = document.getElementById('submission-packet-back');

let db;
let submissionsSaveTimeout;
let draftBlockCommitTimeout;
let currentViewId = null;
const draftBlockEdits = new Map();
let pendingDraftContentRefresh = false;
const draftCitationCache = new Map();
const draftCitationOverrides = new Map();
let citationHighlightsEnabled = true;
let citationAutoDetectEnabled = false;
let citationImproveEnabled = false;
const citationSettingsKey = 'draftCitationSettings';
const SUBMISSION_TYPE_OPTIONS = [
  'Preliminary Brief',
  'Motion',
  'Opposition',
  'Reply',
  'Affidavit',
  'Exhibit Packet',
  'Other',
];
const sidebarItemIndex = new Map();
const draftResultMarkupCache = new Map();
const virtualSidebarState = new WeakMap();
let selectedDraftBlockId = null;
// Per document, the blocks as they were when a Structure edit first set the
// live document's stored copy aside (see syncTiptapFromLegacy).
const structureEditBases = new Map();
// Set up with Structure view's block selection: moves the selected block
// 'up', 'down', 'out' of its section or 'in' to the section above.
let moveSelectedDraftBlock = () => false;
let draftSelectionRange = null;
let tiptapEditor = null;
let documentRibbon = null;
let tiptapSubmissionId = null;
// 'collab' while the open document is bound to its shared (Yjs) copy.
let tiptapCollabMode = null;
let isApplyingTiptapContent = false;
// The right-hand panel shows one thing at a time: Block configuration while
// a block is selected in Structure view (unless closed for that block),
// otherwise the Outline when it is switched on.
let draftConfigClosedFor = null;
let clearDraftBlockSelection = () => {};

const DOCUMENT_STRUCTURE_MODES = {
  STRICT: 'strict',
  ADVANCED: 'advanced',
};

function isTemplateDeleteLocked(blockId) {
  const submission = getSelectedSubmission();
  if (!submission || !blockId) return false;
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  const found = findDraftAstNode(root, blockId);
  return found?.node?.nonDeletable === true;
}

function isTemplatePositionLocked(blockId) {
  const submission = getSelectedSubmission();
  if (!submission || !blockId) return false;
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  const found = findDraftAstNode(root, blockId);
  if (!found?.node) return false;
  if (!isStrictModeEnabled()) return false;
  return found.node.lockPosition === true || activeTemplateRules?.fixedOrder === true;
}

function deleteDraftBlockById(blockId) {
  if (!submissionDraftEditor || !blockId || blockId === DRAFT_ROOT_BLOCK_ID) return false;
  if (isStrictModeEnabled() && isTemplateDeleteLocked(blockId)) {
    notify.warning({ title: 'Block deletion locked', description: 'This block cannot be deleted by template rule.' });
    return false;
  }
  const blockElement = submissionDraftEditor.querySelector(`.draft-block[data-block-id="${blockId}"]`);
  if (!blockElement) return false;
  blockElement.remove();
  const submission = getSelectedSubmission();
  if (!submission) return false;
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  removeDraftAstNode(root, blockId);
  // Preserve rich inline content in surrounding nodes when deleting in Structure.
  const updates = { draftAst: normalizeDraftAstStructure(ast) };
  if (submission.document && tiptapEditor && tiptapSubmissionId === submission.id) {
    const doc = tiptapEditor.schema.nodeFromJSON(submission.document);
    let position = null;
    let size = 0;
    doc.descendants((node, pos) => {
      if (node.attrs.id === blockId) { position = pos; size = node.nodeSize; return false; }
    });
    if (position !== null) {
      const tr = EditorState.create({ doc }).tr.delete(position, position + size);
      updates.document = { schemaVersion: 2, ...tr.doc.toJSON() };
      updates.draftAst = normalizeDraftAstStructure(tiptapToLegacyAst(updates.document, ast.defaults));
    }
  }
  updates.draftContent = renderDraftAstToHtml(updates.draftAst, updates.document);
  updates.draftText = getCanonicalDraftText(updates.draftAst);
  updateSelectedSubmission(updates);
  commitDraftBlockEdits({ force: true });
  scheduleDraftSave();
  return true;
}

async function initApp() {
  initTheme();
  hydrateIcons(document.body);
  try {
    initNotifications();
    db = await openDatabase();
    await refreshData();
    setupCollaboration();
    // Campaigns imported before field definitions existed get them now; the
    // values themselves are never changed.
    await syncParticipantFieldSchemas();
    state.deadlines = loadTimelineDeadlines();
    setupGlobalSettings();
    setupRecapSettings();
    setupScheduleControls();
    setupSubmissions();
    state.filings = loadFilings(localStorage);
    applyDocumentArchiveSettings();
    setupFilingActions({ ui, state, db, notify, refreshData, dataChanged, documentBridge });
    setupDraftFlushHandlers();
    renderSubmissions();
    startRouter();
    setupAppUpdates();
  } catch (error) {
    console.error('Failed to initialize app data.', error);
    notify.error({
      title: 'ClassAct couldn’t start',
      description: 'This browser may be blocking site data. Allow storage for this site, then reload.',
    });
  }
}

/**
 * Loads saved preferences and templates, and wires the controls that live
 * in static markup: the submission settings dialog's structure mode, the
 * template file inputs and the Begin Draft dialog.
 */
function setupGlobalSettings() {
  state.globalSettings = loadGlobalSettings();
  state.submissionTemplates = loadSubmissionTemplates();
  if (documentStructureModeSelect) {
    documentStructureModeSelect.value = getDocumentStructureMode();
    documentStructureModeSelect.addEventListener('change', () => {
      const nextMode = documentStructureModeSelect.value === DOCUMENT_STRUCTURE_MODES.ADVANCED
        ? DOCUMENT_STRUCTURE_MODES.ADVANCED
        : DOCUMENT_STRUCTURE_MODES.STRICT;
      const didApply = attemptDocumentStructureModeSwitch(nextMode);
      if (!didApply) {
        documentStructureModeSelect.value = getDocumentStructureMode();
      }
    });
  }
  setupTemplateFileInputs();
  setupBeginDraftDialog();
}

// ---------------------------------------------------------------------------
// UI layer: routing, rendering and actions for the app shell and the
// campaign, import, settings, overview, schedule and search screens. Each
// screen is a lit-html template in screens/*; this code owns the data they
// read and the actions they call. Rendering is batched: any change calls
// invalidate(), and the visible screen re-renders once, patching the DOM in
// place so focus and scroll survive.
// ---------------------------------------------------------------------------

const appBar = document.getElementById('app-bar');
const viewSections = [...document.querySelectorAll('main > .view')];
// The document editor's views (their ids predate the Documents tab).
const SUBMISSION_VIEWS = new Set(['submission-draft', 'submission-packet', 'submission-review']);
const DOCUMENT_VIEWS = new Set(['documents', ...SUBMISSION_VIEWS]);
const FILING_VIEWS = new Set(['submissions', 'filing-workspace']);
const CAMPAIGN_VIEWS = new Set(['dashboard', 'schedule', 'browser', 'data', ...DOCUMENT_VIEWS, ...FILING_VIEWS]);
const LAST_ROUTE_KEY = 'classact.lastRoute';
const scheduleViewButtons = document.querySelectorAll('[data-schedule-view]');
const scheduleAgendaView = document.getElementById('schedule-agenda-view');
const scheduleTimelineView = document.getElementById('schedule-timeline-view');
const scheduleCalendarView = document.getElementById('schedule-calendar-view');
const scheduleSummaryText = document.getElementById('schedule-summary');
const scheduleAddButton = document.getElementById('schedule-add-toggle');
const templateImportInput = document.getElementById('template-import-input');
const templateDocumentImportInput = document.getElementById('template-document-import-input');

/** Screen state that isn't application data. */
const uiView = {
  bundleStatus: null,
  organisationStatus: '',
  converting: false,
};
let renderQueued = false;
let timelineDirty = true;
let organisationStatusTimer = null;
let router = null;
let dataWorkspace;
let dataWorkspaceLoading;
/** Counts arrivals at a Data address, so a saved analysis linked from Search opens each time. */
let dataRouteVisit = 0;

function invalidate() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    if (!renderQueued) return;
    renderQueued = false;
    renderApp();
  });
}

function renderNow() {
  renderQueued = false;
  renderApp();
}

/** Call after any change to campaigns, participants, deadlines or submissions. */
function dataChanged() {
  dataWorkspace?.dataChanged();
  timelineDirty = true;
  invalidate();
}

// Submission-flow code refreshes these views by name; every view now
// renders from state, so each simply schedules a render.
function renderSchedule() {
  dataChanged();
}
function renderTimeline() {
  dataChanged();
}
function renderCalendar() {
  invalidate();
}
function renderTemplateList() {
  invalidate();
}

const ui = {
  route: () => router?.current ?? parseRoute(location.hash),
  navigate: (route, options) => router.navigate(route, options),
  invalidate,
  renderNow,
  actions: {},
  notify,
  collab: null,
  collabRecordTitle: (collection, id) => collaborationRecordTitle(collection, id),
};

/* Collaboration ---------------------------------------------------------------
 * Workspaces sit beneath the app (lib/collab-client/engine.js): the engine
 * reads and writes the same IndexedDB stores and localStorage collections
 * the screens use, through this adapter. Nothing here changes how a screen
 * works; with no workspace active the engine does nothing.
 */
let collaboration = null;

const COLLAB_IDB = new Set(['campaigns', 'participantFilings', 'joinFormResponses', 'campaignSubmissions', 'assets', 'documentImages', 'filedDocuments']);
const COLLAB_LOCAL = {
  documents: {
    read: () => state.submissions,
    write: (list) => {
      window.clearTimeout(submissionsSaveTimeout);
      submissionsSaveTimeout = null;
      state.submissions = list;
      saveSubmissionsNow();
    },
  },
  deadlines: {
    read: () => state.deadlines,
    write: (list) => {
      state.deadlines = list;
      saveTimelineDeadlines();
    },
  },
  filings: {
    read: () => state.filings,
    write: (list) => {
      state.filings = list;
      localStorage.setItem(FILINGS_STORAGE_KEY, JSON.stringify(list));
      notifyLocalWrite('filings');
    },
  },
};

function documentWithContent(record, json) {
  const documentJson = json ? { schemaVersion: 2, ...json } : { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph' }] };
  const ast = normalizeDraftAstStructure(tiptapToLegacyAst(documentJson, record.draftAst?.defaults));
  return { ...record, document: documentJson, draftAst: ast, draftText: getCanonicalDraftText(ast), draftContent: renderDraftAstToHtml(ast, documentJson) };
}

const collaborationData = {
  async list(collection) {
    if (COLLAB_IDB.has(collection)) return db.getAll(collection);
    return [...(COLLAB_LOCAL[collection]?.read() || [])];
  },
  async get(collection, id) {
    if (COLLAB_IDB.has(collection)) return db.getRecord(collection, id);
    return COLLAB_LOCAL[collection]?.read().find((item) => String(item.id) === String(id)) || null;
  },
  async write(collection, record) {
    if (COLLAB_IDB.has(collection)) return db.addRecord(collection, record);
    const source = COLLAB_LOCAL[collection];
    if (!source) return;
    const next = collection === 'filings' ? normalizeFiling(record) : record;
    if (!next) return;
    const list = source.read();
    const index = list.findIndex((item) => String(item.id) === String(next.id));
    source.write(index >= 0 ? list.map((item, position) => (position === index ? next : item)) : [...list, next]);
  },
  async remove(collection, id) {
    if (COLLAB_IDB.has(collection)) return db.deleteRecords(collection, [id]);
    const source = COLLAB_LOCAL[collection];
    if (source) source.write(source.read().filter((item) => String(item.id) !== String(id)));
  },
  async removeMany(collection, ids) {
    if (COLLAB_IDB.has(collection)) return db.deleteRecords(collection, ids);
    const source = COLLAB_LOCAL[collection];
    const removed = new Set(ids);
    if (source) source.write(source.read().filter((item) => !removed.has(item.id)));
  },
  async deleteCampaignExtras(campaignIds) {
    const imports = await db.getImports();
    await db.deleteRecords('imports', imports.filter((entry) => campaignIds.has(entry.campaignId)).map((entry) => entry.importedAt));
    const analysisStore = dataWorkspace ? null : createAnalysisStore();
    for (const id of campaignIds) {
      if (dataWorkspace) await dataWorkspace.forgetCampaign(id);
      else await analysisStore.deleteCampaign(id);
    }
    if (campaignIds.has(state.selectedCampaignId)) {
      state.selectedCampaignId = null;
      state.selectedParticipantId = null;
      state.selectedRecord = null;
    }
    if (campaignIds.has(ui.route().campaignId)) ui.navigate({ name: 'campaigns' }, { replace: true });
  },
  campaignOfDocument: (documentId) => state.submissions.find((item) => item.id === documentId)?.campaign_id || null,
  documentDerived: documentWithContent,
  documentJson: (record) => getTiptapDocument(record),
  async keepLocalCopy(record, json) {
    const copy = documentWithContent({
      ...record,
      id: crypto.randomUUID(),
      title: `${record.title || 'Untitled document'} (copy from this device)`,
      status: 'draft',
      reviewRenders: [],
      activeReviewRenderId: null,
      completedAt: null,
    }, json);
    state.submissions = [...state.submissions, copy];
    saveSubmissionsNow();
    notify.info({
      title: 'Your copy was kept',
      description: `“${record.title || 'A document'}” was already shared by someone else. Your version is kept as “${copy.title}”.`,
    });
  },
  async afterRemote({ collections, documentIds }) {
    if ([...collections].some((collection) => COLLAB_IDB.has(collection))) await refreshData();
    if (collections.has('documents') || documentIds.size) {
      documentFactsCache.clear();
      const open = getSelectedSubmission();
      // The open editor follows remote changes itself when it is bound to
      // the shared document; otherwise reload it from the record.
      if (open && tiptapEditor && tiptapSubmissionId === open.id && tiptapCollabMode !== 'collab' && documentIds.has(open.id)) {
        syncTiptapFromLegacy(open);
      }
      if (open && ['submission-draft', 'submission-review'].includes(currentViewId)) renderSubmissionDraftTree(open);
    }
    dataChanged();
  },
  rebindEditor(documentId = null) {
    if (!tiptapEditor || !tiptapSubmissionId) return;
    if (documentId && documentId !== tiptapSubmissionId) return;
    const submission = state.submissions.find((item) => item.id === tiptapSubmissionId);
    const wanted = submission && collaboration?.bindingFor(submission) ? 'collab' : null;
    if (wanted === tiptapCollabMode) return;
    persistTiptapDocument(tiptapEditor);
    flushSubmissionsSave();
    if (tiptapCollabMode === 'collab') collaboration?.editorClosed(tiptapSubmissionId);
    tiptapEditor.destroy();
    tiptapEditor = null;
    tiptapSubmissionId = null;
    tiptapCollabMode = null;
    if (submission && state.selectedSubmissionId === submission.id && SUBMISSION_VIEWS.has(currentViewId)) ensureTiptapEditor(submission);
  },
};

function collaborationRecordTitle(collection, id) {
  const lists = {
    campaigns: state.campaigns,
    participantFilings: state.participantFilings,
    joinFormResponses: state.joinFormResponses,
    campaignSubmissions: state.campaignSubmissions,
    assets: state.assets,
    documents: state.submissions,
    deadlines: state.deadlines,
    filings: state.filings,
  };
  const record = (lists[collection] || []).find((item) => String(item.id) === String(id));
  return record ? collabRecordLabel(collection, record) : '';
}

function setupCollaboration() {
  try {
    const bridge = createBridge();
    collaboration = createCollaboration({
      bridge, data: collaborationData, schema: documentSchema, notify,
      // Changes the workspace held for permission are explained once (screens/permission-dialogs.js).
      onHeld: (info) => ui.permissions?.noteHeld(info),
    });
    ui.collab = collaboration;
    ui.permissions = createPermissions(ui);
    ui.actions.openWorkspaceDecisions = () => openConflictsDialog(ui);
    setLocalWriteListener((collection, ids) => collaboration.localWrite(collection, ids));
    collaboration.subscribe(() => invalidate());
  } catch (error) {
    console.warn('Collaboration is not available.', error);
  }
}

function renderApp() {
  if (appBar) render(appBarTemplate(ui), appBar);
  const campaign = getSelectedCampaign();
  switch (currentViewId) {
    case 'campaigns':
      render(campaignsTemplate(ui), document.getElementById('campaigns'));
      break;
    case 'import':
      render(importTemplate(ui, uiView), document.getElementById('import'));
      break;
    case 'settings':
      render(settingsTemplate(ui, {
        organisationStatus: uiView.organisationStatus,
        converting: uiView.converting,
        canSaveDraft: Boolean(getSelectedSubmission()),
      }), document.getElementById('settings-sections'));
      break;
    case 'dashboard':
      if (campaign) render(overviewTemplate(ui, campaign), document.getElementById('dashboard'));
      break;
    case 'documents':
      if (campaign) {
        render(documentsTemplate(ui, campaign, {
          converting: uiView.converting,
          canSaveDraft: Boolean(getSelectedSubmission()),
        }), document.getElementById('documents-list'));
      }
      break;
    case 'submissions':
      if (campaign) render(submissionsListTemplate(ui, campaign), document.getElementById('submissions'));
      break;
    case 'filing-workspace':
      if (campaign) render(filingWorkspaceTemplate(ui, campaign), document.getElementById('filing-workspace'));
      break;
    case 'schedule':
      if (campaign) renderScheduleScreen(campaign);
      break;
    case 'data': {
      if (!campaign) break;
      const target = document.getElementById('data');
      if (dataWorkspace) {
        dataWorkspace.render(target, campaign, ui.route().dataView, { analysisId: ui.route().analysisId, visit: dataRouteVisit });
      } else if (!dataWorkspaceLoading) {
        render(html`<div class="data-workspace"><h1 class="page-title">Data</h1><p role="status">Loading the analysis workspace…</p></div>`, target);
        dataWorkspaceLoading = import('./screens/data/workspace.js')
          .then(({ createDataWorkspace }) => { dataWorkspace = createDataWorkspace({ state, ui }); invalidate(); })
          .catch(() => {
            dataWorkspaceLoading = null;
            render(html`<div class="data-workspace"><h1 class="page-title">Data</h1><p role="alert">The analysis workspace could not load.</p><button class="button" @click=${invalidate}>Retry</button></div>`, target);
          });
      }
      break;
    }
    case 'browser':
      if (campaign) render(searchTemplate(ui, campaign.id), document.getElementById('browser'));
      break;
    default:
      break;
  }
}

function renderScheduleScreen(campaign) {
  const view = state.scheduleView;
  const items = buildScheduleItems({ deadlines: state.deadlines, submissions: state.submissions, filings: state.filings, campaignId: campaign.id });
  if (scheduleSummaryText) scheduleSummaryText.textContent = scheduleSummary(items);
  scheduleViewButtons.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.scheduleView === view));
  });
  scheduleAgendaView.hidden = view !== 'agenda';
  scheduleTimelineView.hidden = view !== 'timeline';
  scheduleCalendarView.hidden = view !== 'calendar';
  if (view === 'agenda') render(agendaTemplate(ui, campaign.id, items), scheduleAgendaView);
  if (view === 'calendar') render(calendarTemplate(ui, campaign.id, items), scheduleCalendarView);
  if (view === 'timeline' && timelineDirty) {
    timelineDirty = false;
    renderTimelineV2();
  }
}

/* Routing and view switching ------------------------------------------------ */

function routeForView(viewId) {
  const campaignId = state.selectedCampaignId;
  switch (viewId) {
    case 'campaigns':
    case 'import':
    case 'settings':
      return { name: viewId };
    case 'dashboard':
      return { name: 'overview', campaignId };
    case 'documents':
      return { name: 'documents', campaignId };
    case 'submission-draft':
    case 'submission-review':
    case 'submission-packet':
      return state.selectedSubmissionId
        ? { name: 'document', campaignId, documentId: state.selectedSubmissionId, mode: viewId === 'submission-packet' ? 'packet' : 'draft' }
        : { name: 'documents', campaignId };
    case 'submissions':
      return { name: 'submissions', campaignId };
    case 'filing-workspace':
      return state.selectedFilingId
        ? { name: 'submission', campaignId, submissionId: state.selectedFilingId, step: state.filingStep }
        : { name: 'submissions', campaignId };
    case 'schedule':
      return { name: 'schedule', campaignId, scheduleView: state.scheduleView };
    case 'data':
      return { name: 'data', campaignId, dataView: ui.route().dataView };
    case 'browser':
      return state.selectedRecord
        ? { name: 'search', campaignId, ...state.selectedRecord }
        : { name: 'search', campaignId };
    default:
      return { name: 'campaigns' };
  }
}

function rememberRoute() {
  try {
    localStorage.setItem(LAST_ROUTE_KEY, location.hash);
  } catch {
    // Storage can be unavailable (private mode); the route just isn't restored.
  }
}

function updateDocumentTitle() {
  const campaign = getSelectedCampaign();
  const section = document.getElementById(currentViewId);
  let viewTitle = section?.dataset.title || '';
  if (SUBMISSION_VIEWS.has(currentViewId)) viewTitle = getSelectedSubmission()?.title || 'Document';
  if (currentViewId === 'filing-workspace') {
    const filing = state.filings.find((item) => item.id === state.selectedFilingId);
    viewTitle = filing?.title || 'Submission';
  }
  const parts = [viewTitle];
  if (campaign && CAMPAIGN_VIEWS.has(currentViewId)) parts.push(campaign.title || 'Untitled campaign');
  parts.push('ClassAct');
  document.title = parts.filter(Boolean).join(' · ');
}

function focusViewHeading(viewId) {
  const section = document.getElementById(viewId);
  const heading = section?.querySelector('h1, h2');
  const target = heading || document.getElementById('main');
  if (!target) return;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

/**
 * Shows a view. Code outside the router (the submission flow) calls this
 * directly, so the URL is updated here as well.
 */
function setActiveView(viewId, { fromRouter = false } = {}) {
  if (currentViewId === 'submission-review' && viewId !== 'submission-review') leaveReviewRedaction();
  if (currentViewId && currentViewId !== viewId && SUBMISSION_VIEWS.has(currentViewId)) {
    flushPendingDraftEdits('navigate');
  }
  const changed = currentViewId !== viewId;
  viewSections.forEach((section) => {
    section.classList.remove('hidden');
    section.hidden = section.id !== viewId;
  });
  currentViewId = viewId;
  if (!fromRouter && router) {
    router.navigate(routeForView(viewId), { silent: true });
    rememberRoute();
  }
  if (viewId === 'schedule') timelineDirty = true;
  if (viewId === 'documents' && changed) applyDocumentArchiveSettings();
  updateDocumentTitle();
  renderNow();
  if (changed) {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    focusViewHeading(viewId);
  }
}

function selectCampaign(campaignId) {
  if (state.selectedCampaignId === campaignId) return;
  state.selectedCampaignId = campaignId;
  state.selectedParticipantId = null;
  state.selectedRecord = null;
  state.searchPage = 1;
  state.searchQuery = '';
  state.searchType = 'all';
  state.searchTimeframe = '';
  state.participantAssetsPage = 1;
  state.participantQuery = '';
  state.calendarSelectedDate = null;
  state.calendarFocusDate = null;
  resetSearchEditing();
  timelineDirty = true;
  renderSubmissions();
}

function applyRoute(route, { initial = false } = {}) {
  if (route.campaignId) {
    if (!state.campaigns.some((campaign) => campaign.id === route.campaignId)) {
      if (!initial) notify.warning({ title: 'Campaign not found', description: 'It may have been deleted. Showing all campaigns instead.' });
      router.navigate({ name: 'campaigns' }, { replace: true });
      return;
    }
    selectCampaign(route.campaignId);
  }

  switch (route.name) {
    case 'import':
    case 'settings':
    case 'campaigns':
      setActiveView(route.name, { fromRouter: true });
      break;
    case 'overview':
      setActiveView('dashboard', { fromRouter: true });
      break;
    case 'documents':
      setActiveView('documents', { fromRouter: true });
      break;
    case 'submissions':
      setActiveView('submissions', { fromRouter: true });
      break;
    case 'submission': {
      const filing = state.filings.find((item) => item.id === route.submissionId);
      if (!filing) {
        // Documents used to live under Submissions: send an old document address on.
        if (state.submissions.some((item) => item.id === route.submissionId)) {
          router.navigate({ name: 'document', campaignId: route.campaignId, documentId: route.submissionId, mode: route.legacyPacket ? 'packet' : 'draft' }, { replace: true });
          return;
        }
        if (!initial) notify.warning({ title: 'Submission not found', description: 'It may have been deleted.' });
        router.navigate({ name: 'submissions', campaignId: route.campaignId }, { replace: true });
        return;
      }
      if (state.selectedFilingId !== filing.id) ui.actions.resetFilingWorkspace?.();
      state.selectedFilingId = filing.id;
      state.filingStep = route.step;
      setActiveView('filing-workspace', { fromRouter: true });
      break;
    }
    case 'document': {
      if (editorReturnRoute && editorReturnRoute.documentId !== route.documentId) setEditorReturnRoute(null);
      const submission = state.submissions.find((item) => item.id === route.documentId);
      if (!submission) {
        if (!initial) notify.warning({ title: 'Document not found', description: 'It may have been deleted.' });
        router.navigate({ name: 'documents', campaignId: route.campaignId }, { replace: true });
        return;
      }
      const wantsPacket = route.mode === 'packet';
      const showing = state.selectedSubmissionId === submission.id
        && SUBMISSION_VIEWS.has(currentViewId)
        && wantsPacket === (currentViewId === 'submission-packet');
      if (!showing) {
        if (wantsPacket) {
          state.selectedSubmissionId = submission.id;
          openSubmissionPacketEditor();
        } else {
          openSubmissionDraft(submission.id);
        }
      }
      break;
    }
    case 'schedule':
      state.scheduleView = route.scheduleView;
      timelineDirty = true;
      setActiveView('schedule', { fromRouter: true });
      break;
    case 'data':
      dataRouteVisit += 1;
      setActiveView('data', { fromRouter: true });
      break;
    case 'search': {
      const record = route.recordType ? { recordType: route.recordType, recordId: route.recordId } : null;
      if (JSON.stringify(record) !== JSON.stringify(state.selectedRecord)) resetSearchEditing();
      state.selectedRecord = record;
      setActiveView('browser', { fromRouter: true });
      void loadSavedAnalysesForSearch(route.campaignId);
      break;
    }
    default:
      setActiveView('campaigns', { fromRouter: true });
  }
  rememberRoute();
}

function startRouter() {
  let lastRoute = null;
  try {
    lastRoute = localStorage.getItem(LAST_ROUTE_KEY);
  } catch {
    lastRoute = null;
  }
  router = createRouter({ onRoute: applyRoute });
  router.start(lastRoute && lastRoute.startsWith('#/') ? lastRoute : '#/campaigns');
}

/* Documents and Submissions ----------------------------------------------------
 * Documents (the Documents tab) are the editor's records, stored under
 * `submissions`. Submissions (court filings, screens/submissions.js) refer
 * to documents by id through this bridge, which only reads them, creates
 * new ones the same way New document does, and opens the editor. The
 * editor itself is not changed.
 */

/** A new document record, exactly as New document creates it. */
function buildDocumentRecord({
  title, date = '', time = '', hard = false, description = '', submissionType = 'Other', submissionTypePreset,
  campaignId = state.selectedCampaignId, content = null,
}) {
  // Generated content (a proposed summons) keeps its blank lines as spacing
  // on the block below, as an import or a template does (cloneTemplateDocument).
  const initialDocument = content
    ? { schemaVersion: 2, ...foldBlankParagraphsJson({ type: 'doc', content }) }
    : { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph' }] };
  const initialAst = normalizeDraftAstStructure(tiptapToLegacyAst(initialDocument));
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title,
    date,
    time,
    hard,
    description,
    submissionType,
    completedAt: null,
    createdAt: now,
    packetItems: [],
    status: 'draft',
    reviewRenders: [],
    activeReviewRenderId: null,
    lastDraftUpdatedAt: now,
    campaign_id: campaignId,
    metadata: {
      submissionType,
      submissionTypePreset: submissionTypePreset ?? (SUBMISSION_TYPE_OPTIONS.includes(submissionType) ? submissionType : 'Other'),
    },
    templateId: null,
    draftAst: initialAst,
    document: initialDocument,
    draftContent: renderDraftAstToHtml(initialAst),
    draftText: getCanonicalDraftText(initialAst),
  };
}

const documentFactsCache = new Map();

/**
 * What Submissions needs to know about a document: whether it exists, its
 * version to file (the active Review render, once the document is in
 * Review or completed), its page settings and what its content contains.
 * Read-only; cached until the document changes.
 */
function documentFacts(documentId) {
  const submission = state.submissions.find((item) => item.id === documentId);
  if (!submission) return { id: documentId, exists: false, title: 'Deleted document' };
  const render = submission.status === 'review' || submission.completedAt ? getActiveReviewRender(submission) : null;
  const key = [submission.lastDraftUpdatedAt, submission.redactedAt, submission.status, submission.completedAt, render?.id, JSON.stringify(render?.tracking || null).length, submission.title, submission.document ? 'doc' : 'ast'].join('|');
  const cached = documentFactsCache.get(documentId);
  if (cached?.key === key) return cached.facts;
  let settings = { pageSize: 'letter', orientation: 'portrait', pageNumbering: true, lineNumbering: false, fontSizePt: 12 };
  try {
    const ast = normalizeDraftAstStructure(submission.draftAst || tiptapToLegacyAst(submission.document || { type: 'doc', content: [] }));
    const defaults = getDraftDefaults(ast);
    const root = getDraftAstRoot(ast);
    const metadata = (root ? getEffectiveRenderConfig(root, defaults, defaults) : defaults)?.metadata || {};
    const page = { ...DRAFT_DEFAULT_CONFIG.metadata.page, ...(metadata.page || {}) };
    settings = {
      pageSize: page.size || 'letter',
      orientation: page.orientation || 'portrait',
      pageNumbering: Boolean({ ...DRAFT_DEFAULT_CONFIG.metadata.pageNumbering, ...(metadata.pageNumbering || {}) }.enabled),
      lineNumbering: Boolean({ ...DRAFT_DEFAULT_CONFIG.metadata.lineNumbering, ...(metadata.lineNumbering || {}) }.enabled),
      fontSizePt: 12,
    };
  } catch (error) {
    console.warn('Could not read the page settings of a document.', error);
  }
  // Checks read the document as it is filed: every redaction (marked or
  // applied) is taken out of the package, so it is out of the scan too.
  const redacted = submission.document && hasRedactions(submission.document) ? redactDocumentJson(submission.document) : null;
  const analysis = submission.document
    ? analyzeDocumentContent(redacted?.document || submission.document)
    : { ...analyzeDocumentContent(null), text: submission.draftText || '' };
  if (Number.isFinite(analysis.bodyFontPt)) settings.fontSizePt = analysis.bodyFontPt;
  let trackedChanges = 0;
  if (render) {
    try {
      const summary = reviewChangeSummary(render);
      trackedChanges = summary.accepted + summary.pending;
    } catch {
      trackedChanges = 0;
    }
  }
  const facts = {
    id: submission.id,
    exists: true,
    title: submission.title || 'Untitled document',
    status: submission.completedAt ? 'completed' : submission.status,
    submissionType: submission.submissionType,
    hasContent: hasMeaningfulDraftContent(submission),
    updatedAt: submission.lastDraftUpdatedAt,
    finalVersion: render
      ? {
          renderId: render.id,
          snapshotId: render.snapshotId,
          createdAt: render.createdAt,
          redactedAt: render.redactedAt,
          label: render.createdAt ? new Date(render.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '',
          trackedChanges,
        }
      : null,
    settings,
    analysis,
    redactions: redacted?.count || 0,
    privacy: scanPrivacy(analysis.text),
  };
  documentFactsCache.set(documentId, { key, facts });
  return facts;
}

/** Where the editor's Back button goes: the submission a document was opened from, else Documents. */
let editorReturnRoute = null;

function setEditorReturnRoute(route, documentId = null) {
  editorReturnRoute = route ? { route, documentId } : null;
  document.querySelectorAll('[data-editor-back-label]').forEach((label) => {
    label.textContent = route ? 'Submission' : 'Documents';
    label.closest('button')?.setAttribute('title', route ? 'Back to the submission' : 'Back to Documents');
  });
}

function leaveDocumentEditor() {
  const route = editorReturnRoute?.documentId === state.selectedSubmissionId ? editorReturnRoute.route : null;
  setEditorReturnRoute(null);
  if (route && state.filings.some((filing) => filing.id === route.submissionId)) {
    flushPendingDraftEdits('navigate');
    ui.navigate(route);
    return;
  }
  setActiveView('documents');
}

const PRINT_FALLBACK_CSS = `
  body{font-family:serif;max-width:800px;margin:0 auto;padding:40px;}
  .review-render__page--bordered .review-render__page-body{border:1px solid #d8dee8;padding:1.5rem;}
  .review-render__page-header,.review-render__page-footer{font-size:0.78rem;color:#8a94a6;}
  .review-render__page-header{display:grid;grid-template-columns:1fr 1fr;margin-bottom:1em;}
  .review-render__page-footer{display:grid;grid-template-columns:1fr 1fr 1fr;margin-top:1em;}
  .review-render__page-header-slot--left,.review-render__page-footer-slot--left{text-align:left;}
  .review-render__page-footer-slot--center{text-align:center;}
  .review-render__page-header-slot--right,.review-render__page-footer-slot--right{text-align:right;}
  .review-render__page-break{break-after:page;page-break-after:always;height:0;border:none;margin:0;}`;

async function inlineImages(root) {
  await Promise.all(Array.from(root.querySelectorAll('img[src^="blob:"]')).map(async (image) => {
    try {
      const blob = await (await fetch(image.src)).blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      image.setAttribute('src', dataUrl);
    } catch {
      // The picture stays a reference; the page still prints without it.
    }
  }));
}

/**
 * A document's version to file (its active Review render) as one
 * standalone, print-ready HTML page, laid out sheet for sheet as Review's
 * Export prints it, with every redaction taken out. Pictures are embedded
 * so the file opens anywhere.
 */
async function documentPrintPage(documentId, { renderId = null, keepFonts = false } = {}) {
  const submission = state.submissions.find((item) => item.id === documentId);
  if (!submission) return null;
  const render = renderId
    ? submission.reviewRenders?.find((item) => item.id === renderId)
    : getActiveReviewRender(submission);
  if (!render?.html) return null;
  const redacted = /data-redaction=/.test(render.html);
  if (!redacted && render.id === submission.activeReviewRenderId && hasRedactions(getTiptapDocument(submission))) {
    throw new Error('Move the draft to Review again before exporting the redacted document.');
  }
  const title = redacted ? 'Redacted document' : submission.title || 'Document';
  const pages = document.createElement('div');
  const css = collectDocumentCss();
  const processed = redacted ? redactRenderHtml(render.html, {
    mode: redactionMode(render.redactionMode ?? submission.redactionMode),
    forExport: true,
    settings: render.pageSettings || getPaginationSettings(submission),
  }) : { html: render.html };
  pages.innerHTML = processed.html;
  await hydrateDocumentImages(pages, documentImageStore);
  if (redacted) await sanitizeRedactedPages(pages, css);
  else await inlineImages(pages);
  const removedPhrases = redacted ? verifyRedactedHtml(pages.innerHTML, css, processed.phrases) : null;
  const size = /data-page-size="(letter|legal|a4)"/.exec(render.html)?.[1] || 'letter';
  const orientation = /data-page-orientation="(landscape)"/.exec(render.html)?.[1] || 'portrait';
  const base = { title, render, size, orientation, removedPhrases };
  if (/class="review-document"/.test(render.html)) {
    // A standalone file cannot reach the app's web fonts, so they are left
    // out of it; the PDF is rendered here, where they load.
    const printCss = css.split('\n').filter((rule) => !(keepFonts ? /^@import\b/ : /^@(font-face|import)\b/).test(rule)).join('\n');
    return {
      ...base,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>${printCss}</style>
<style>@page { size: ${size} ${orientation}; margin: 0; } body { margin: 0; background: #fff; }</style>
</head><body>${pages.innerHTML}</body></html>`,
    };
  }
  return { ...base, html: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${redacted ? css : PRINT_FALLBACK_CSS}</style></head><body>${pages.innerHTML}</body></html>` };
}

async function documentPrintHtml(documentId, options = {}) {
  return (await documentPrintPage(documentId, options))?.html || null;
}

/**
 * A document's version to file as a court-ready PDF (lib/pdf): its Review
 * render's pages with redactions taken out, as text-searchable PDF/A-2b
 * with embedded fonts. The same version gives the same file: its dates
 * and identifier come from the render, not the clock.
 * Resolves with `{ bytes, pageCount, problems }`, or null with no version.
 */
async function documentPdf(documentId, { renderId = null, author = '', subject = '' } = {}) {
  const page = await documentPrintPage(documentId, { renderId, keepFonts: true });
  if (!page) return null;
  const { htmlToPdf } = await import('./lib/pdf/render.js');
  const redacted = page.removedPhrases !== null;
  const created = new Date((redacted && page.render.redactedAt) || page.render.createdAt || Date.now());
  // Bind the redacted file identifier to the sanitized output only.
  const hash = redacted ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(page.html)) : null;
  const fileId = hash ? Array.from(new Uint8Array(hash).subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
    : String(page.render.id || '').replace(/[^0-9a-f]/gi, '').slice(0, 32);
  const result = await htmlToPdf(page.html, {
    title: page.title,
    author: redacted ? '' : author,
    subject: redacted ? '' : subject,
    size: page.size,
    orientation: page.orientation,
    createdAt: Number.isNaN(created.getTime()) ? new Date() : created,
    fileId: fileId && fileId.length >= 16 ? fileId : undefined,
  });
  if (redacted) {
    const pdf = await loadPdfDocument(new Blob([result.bytes], { type: 'application/pdf' }));
    try {
      await verifyRedactedPdf(pdf, result.pageCount, page.removedPhrases);
    } finally {
      await pdf.destroy();
    }
  }
  return result;
}

const documentBridge = {
  facts: documentFacts,
  list: (campaignId) => filterByCampaign(state.submissions, campaignId, { includeUnscoped: true }),
  /** Creates and saves a document; resolves with its record. */
  create(fields) {
    const record = buildDocumentRecord(fields);
    state.submissions = [...state.submissions, record];
    flushSubmissionsSave();
    return record;
  },
  /** Opens a document in the editor; Back returns to `returnTo` when given. */
  open(documentId, { returnTo = null } = {}) {
    const campaignId = state.selectedCampaignId;
    setEditorReturnRoute(returnTo, documentId);
    ui.navigate({ name: 'document', campaignId, documentId, mode: 'draft' });
  },
  printHtml: documentPrintHtml,
  pdf: documentPdf,
  async print(documentId) {
    const htmlText = await documentPrintHtml(documentId);
    if (!htmlText) return false;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return false;
    printWindow.document.write(htmlText);
    printWindow.document.close();
    printWindow.print();
    return true;
  },
};

ui.actions.newDocument = () => openSubmissionModal();
ui.actions.openDocument = (documentId) => {
  setEditorReturnRoute(null);
  ui.navigate({ name: 'document', campaignId: state.selectedCampaignId, documentId, mode: 'draft' });
};
ui.actions.reopenDocument = (documentId) => toggleSubmissionComplete(documentId);
ui.actions.deleteDocument = async (documentId) => {
  const record = state.submissions.find((item) => item.id === documentId);
  if (!record) return;
  const usedIn = state.filings.filter((filing) => filing.items.some((item) => item.source === 'document' && item.documentId === documentId));
  const filed = usedIn.filter((filing) => filing.status === 'submitted' || filing.status === 'confirmed');
  const confirmed = await confirmDialog({
    title: `Delete “${record.title || 'Untitled document'}”?`,
    body: html`
      <p class="dialog__text">The document, its drafts and its Review renders are deleted. The template it came from is kept. This can’t be undone.</p>
      ${usedIn.length ? html`<p class="dialog__text">It is part of ${pluralize(usedIn.length, 'submission')}${filed.length ? `, ${filed.length} already filed. Their filing records keep the version that was filed` : ''}.</p>` : ''}
    `,
    confirmLabel: 'Delete document',
    tone: 'danger',
  });
  if (!confirmed) return;
  submissionToDelete = documentId;
  await deleteSubmission();
};

/* Document archive ------------------------------------------------------------- */

ui.actions.documentArchiveSettings = () => loadArchiveSettings(localStorage);

ui.actions.setShowArchivedDocuments = (show) => {
  state.showArchivedDocuments = Boolean(show);
  invalidate();
};

function updateDocumentRecord(documentId, change) {
  flushSubmissionsSave();
  const record = state.submissions.find((item) => item.id === documentId);
  if (!record) return null;
  const next = change(record);
  state.submissions = state.submissions.map((item) => (item.id === documentId ? next : item));
  saveSubmissionsNow();
  invalidate();
  return next;
}

ui.actions.archiveDocument = (documentId) => {
  const record = updateDocumentRecord(documentId, (document) => archivedDocument(document));
  if (!record) return;
  notify.success({
    title: 'Moved to the archive',
    description: `“${record.title || 'Untitled document'}” is in the archive.`,
    action: { label: 'Undo', onClick: () => updateDocumentRecord(documentId, (document) => restoredDocument(document)) },
  });
};

ui.actions.restoreDocument = (documentId) => {
  const record = updateDocumentRecord(documentId, (document) => restoredDocument(document));
  if (!record) return;
  notify.success({ title: 'Restored from the archive', description: `“${record.title || 'Untitled document'}” is back in Documents.` });
};

/**
 * Applies the archive settings to every document on this device: filed
 * documents whose time in History is up move to the archive, and archived
 * documents whose time is up are deleted (never one in a submission still
 * being prepared). Runs at start-up, on opening Documents and when the
 * settings are saved.
 */
function applyDocumentArchiveSettings() {
  const settings = loadArchiveSettings(localStorage);
  const { documents, archived, toDelete } = applyArchivePolicy(state.submissions, state.filings, settings);
  if (!archived.length && !toDelete.length) return { archived, toDelete };
  flushSubmissionsSave();
  const removing = new Set(toDelete);
  const deletedTitles = documents.filter((document) => removing.has(document.id)).map((document) => `“${document.title || 'Untitled document'}”`);
  state.submissions = documents.filter((document) => !removing.has(document.id));
  if (toDelete.length) {
    state.deadlines = state.deadlines.filter((deadline) => !toDelete.some((id) => deadline.name === `Submission: ${id}`));
    saveTimelineDeadlines();
    if (removing.has(state.selectedSubmissionId)) state.selectedSubmissionId = null;
  }
  saveSubmissionsNow();
  if (archived.length) {
    notify.info({ title: `${pluralize(archived.length, 'document')} moved to the archive`, description: 'Their time in History is up under the archive settings.' });
  }
  if (toDelete.length) {
    notify.info({ title: `${pluralize(toDelete.length, 'archived document')} deleted`, description: `${deletedTitles.join(', ')}, under the archive settings. Filing records keep the versions they filed.` });
  }
  invalidate();
  return { archived, toDelete };
}

ui.actions.saveDocumentArchiveSettings = (settings) => {
  saveArchiveSettings(localStorage, settings);
  const { archived, toDelete } = applyDocumentArchiveSettings();
  if (!archived.length && !toDelete.length) notify.success({ title: 'Archive settings saved' });
  invalidate();
};

/* Campaign actions ------------------------------------------------------------ */

function campaignRecordCounts(campaignId) {
  return {
    participants: state.participantFilings.filter((item) => item.campaign_id === campaignId).length,
    submissions: state.submissions.filter((item) => item.campaign_id === campaignId).length,
    deadlines: state.deadlines.filter((item) => item.campaign_id === campaignId).length,
    files: state.assets.filter((item) => item.campaign_id === campaignId).length,
  };
}

ui.actions.openCampaignDialog = (campaign = null) => showCampaignDialog({
  campaign,
  onSave: async (values) => {
    if (campaign) {
      await db.addRecord('campaigns', { ...campaign, ...values });
      await refreshData();
      dataChanged();
      notify.success({ title: 'Campaign updated', description: `Saved changes to “${values.title}”.` });
      return;
    }
    const created = {
      id: crypto.randomUUID(),
      ...values,
      owner_id: 'local-user',
      created_at: new Date().toISOString(),
    };
    await db.addRecord('campaigns', created);
    await refreshData();
    dataChanged();
    notify.success({ title: 'Campaign created', description: `“${created.title}” is ready. Import participants or add deadlines next.` });
    ui.navigate({ name: 'overview', campaignId: created.id });
  },
});

ui.actions.openExportDialog = (campaign) => showExportDialog({ campaign, onExport: exportCaseBundle });

ui.actions.deleteCampaign = async (campaignId) => {
  const campaign = state.campaigns.find((item) => item.id === campaignId);
  if (!campaign) return;
  // A shared campaign is deleted for every member, so only owners and
  // administrators can do it, and only while connected to its workspace.
  const home = collaboration?.homeOf(campaignId);
  const sharedIn = collaboration?.sharedIn(campaignId);
  if (sharedIn && !collaboration.can('manageCampaigns') && !collaboration.isOffline()) {
    ui.permissions.openRestrictedDialog({ missing: ['manageCampaigns'], action: 'delete a shared campaign', campaignId });
    return;
  }
  if (home && (!sharedIn || !collaboration.can('manageCampaigns'))) {
    notify.warning({
      title: 'This campaign is shared',
      description: sharedIn
        ? `“${campaign.title || 'This campaign'}” is shared in “${sharedIn}”. Deleting it would delete it for every member, which only owners and administrators can do.`
        : `“${campaign.title || 'This campaign'}” is shared in a workspace. Connect to that workspace to delete it for everyone, or ask an owner or administrator.`,
    });
    return;
  }
  if (sharedIn) {
    const confirmedShared = await confirmDialog({
      title: `Delete “${campaign.title || 'Untitled campaign'}” for everyone?`,
      body: `It is shared in “${sharedIn}”, so it will be deleted on every member’s device as they connect. To keep it for others, stop sharing it in the workspace panel instead.`,
      confirmLabel: 'Delete for everyone',
      tone: 'danger',
    });
    if (!confirmedShared) return;
  }
  const counts = campaignRecordCounts(campaignId);
  const consequences = [
    pluralize(counts.participants, 'participant'),
    pluralize(counts.submissions, 'submission'),
    pluralize(counts.deadlines, 'deadline'),
    pluralize(counts.files, 'evidence file'),
  ].join(', ');
  const confirmed = await confirmDialog({
    title: `Delete “${campaign.title || 'Untitled campaign'}”?`,
    body: `This permanently deletes the campaign and its ${consequences}. Export a bundle first if you may need it again. This can’t be undone.`,
    confirmLabel: 'Delete campaign',
    tone: 'danger',
  });
  if (!confirmed) return;
  await deleteCampaign(campaignId);
};

ui.actions.loadSample = async (button) => {
  if (button) button.disabled = true;
  try {
    await importSampleData();
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
};

ui.actions.removeSample = async (button) => {
  const confirmed = await confirmDialog({
    title: 'Remove sample data?',
    body: 'This deletes the sample campaigns and their fictional participants. Your own campaigns are not affected.',
    confirmLabel: 'Remove sample data',
    tone: 'danger',
  });
  if (!confirmed) return;
  if (button) button.disabled = true;
  try {
    await removeSampleData();
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
};

// The help section the Help button opens on each screen.
const HELP_SECTION_FOR_ROUTE = {
  campaigns: 'getting-started',
  overview: 'getting-started',
  import: 'csv-formats',
  settings: 'courtlistener',
  schedule: 'schedule',
  search: 'evidence',
  documents: 'documents',
  document: 'documents',
  submissions: 'submissions',
  submission: 'submissions',
};

ui.actions.openHelp = (section = HELP_SECTION_FOR_ROUTE[ui.route().name]) => openHelpDrawer(section);

ui.actions.setSearchType = (type) => {
  state.searchType = type;
  state.searchPage = 1;
};

/* Import actions -------------------------------------------------------------- */

/** The data type whose required columns are all present, if exactly one fits. */
function detectDataType(headers) {
  const present = new Set(headers.map((header) => header.trim().toLowerCase()));
  const matches = Object.entries(DATA_TYPES)
    .filter(([, meta]) => meta.required.every((column) => present.has(column.toLowerCase())))
    .map(([key]) => key);
  return matches.length === 1 ? matches[0] : '';
}

ui.actions.addImportFiles = (files) => {
  const csvFiles = files.filter((file) => /\.csv$/i.test(file.name) || file.type === 'text/csv');
  const bundles = files.filter((file) => /\.json$/i.test(file.name) || file.type === 'application/json');
  const rejected = files.length - csvFiles.length - bundles.length;
  if (rejected) {
    notify.warning({ title: 'Some files were skipped', description: 'Import accepts CSV files and case bundles (.json).' });
  }
  bundles.forEach((file) => importCaseBundle(file));
  if (!csvFiles.length) return;
  const entries = csvFiles.map((file) => ({
    file,
    id: crypto.randomUUID(),
    type: '',
    detectedType: false,
    selectedCampaignId: state.selectedCampaignId,
    uploadStatus: 'uploading',
    progress: 10,
    errors: [],
    headers: [],
    rows: [],
    importing: false,
  }));
  state.files = [...state.files, ...entries];
  invalidate();
  entries.forEach((entry) => readFile(entry));
};

ui.actions.setImportFileType = (id, type) => {
  const entry = state.files.find((file) => file.id === id);
  if (!entry) return;
  entry.type = type;
  entry.detectedType = false;
  validateEntry(entry);
  invalidate();
};

ui.actions.setImportFileCampaign = (id, campaignId) => {
  const entry = state.files.find((file) => file.id === id);
  if (!entry) return;
  entry.selectedCampaignId = campaignId || null;
  invalidate();
};

ui.actions.removeImportFile = (id) => {
  state.files = state.files.filter((file) => file.id !== id);
  invalidate();
};

ui.actions.importFile = async (id) => {
  const entry = state.files.find((file) => file.id === id);
  if (!entry || entry.importing) return;
  entry.importing = true;
  invalidate();
  try {
    await importEntry(id);
  } finally {
    entry.importing = false;
    invalidate();
  }
};

ui.actions.removeImport = async (importId) => {
  const entry = state.imports.find((item) => item.importedAt === importId);
  if (!entry) return;
  const confirmed = await confirmDialog({
    title: `Undo the import of “${entry.filename}”?`,
    body: `This deletes the ${pluralize(entry.count, 'record')} that this import added. Edits made to them since are lost too.`,
    confirmLabel: 'Undo import',
    tone: 'danger',
  });
  if (confirmed) await removeImport(importId);
};

function setBundleStatus(type, message) {
  uiView.bundleStatus = message ? { type, message } : null;
  invalidate();
}

/* Settings actions ------------------------------------------------------------ */

ui.actions.setTheme = (preference) => {
  setThemePreference(preference);
  invalidate();
};

ui.actions.saveOrganisation = ({ orgName, notes }) => {
  state.globalSettings = { ...state.globalSettings, orgName, notes };
  saveGlobalSettings(state.globalSettings);
  uiView.organisationStatus = 'Saved';
  invalidate();
  clearTimeout(organisationStatusTimer);
  organisationStatusTimer = setTimeout(() => {
    uiView.organisationStatus = '';
    invalidate();
  }, 2500);
};

function upsertTemplate(template) {
  const templates = [...(state.submissionTemplates || [])];
  if (template.isDefault && template.submissionType) {
    templates.forEach((entry, index) => {
      if (entry.id !== template.id && entry.submissionType === template.submissionType && entry.isDefault) {
        templates[index] = { ...entry, isDefault: false };
      }
    });
  }
  const index = templates.findIndex((entry) => entry.id === template.id);
  if (index === -1) templates.push(template);
  else templates[index] = { ...templates[index], ...template };
  state.submissionTemplates = templates;
  saveSubmissionTemplates();
  invalidate();
}

// One template dialog at a time: opening another (for example after a second
// document conversion) replaces the first rather than stacking on top of it.
let templateDialog = null;

ui.actions.openTemplateDialog = (template = null, defaults = {}) => {
  templateDialog?.close();
  templateDialog = showTemplateDialog({
    template,
    defaults,
    submissionTypes: SUBMISSION_TYPE_OPTIONS,
    documentJson: JSON.stringify(template?.document || defaults.document || JSON.parse(getTemplateStructureExample()), null, 2),
    onSave: async (values) => {
      const normalized = normalizeSubmissionTemplate({
        ...(template || {}),
        id: values.id || crypto.randomUUID(),
        name: values.name,
        submissionType: values.submissionType,
        isDefault: values.isDefault,
        document: values.document,
        createdAt: template?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      if (!normalized) throw new Error('The template could not be read. Check the document JSON.');
      upsertTemplate(normalized);
      notify.success({ title: 'Template saved', description: `“${normalized.name}” is in your template library.` });
    },
  });
};

ui.actions.exportTemplate = (templateId) => {
  const template = (state.submissionTemplates || []).find((entry) => entry.id === templateId);
  if (!template) return;
  downloadJsonFile(createTemplateExportPayload(template), `${template.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'template'}.json`);
  notify.success({ title: 'Template exported', description: `Downloaded “${template.name}”.` });
};

ui.actions.setTemplateDefault = (templateId, isDefault) => {
  const template = (state.submissionTemplates || []).find((entry) => entry.id === templateId);
  if (!template) return;
  upsertTemplate({ ...template, isDefault });
};

ui.actions.deleteTemplate = async (templateId) => {
  const template = (state.submissionTemplates || []).find((entry) => entry.id === templateId);
  if (!template) return;
  const inUse = (state.submissions || []).filter((submission) => submission.templateId === template.id).length;
  if (inUse) {
    notify.warning({
      title: 'Template in use',
      description: `${pluralize(inUse, 'submission')} started from “${template.name}”. Templates in use can’t be deleted.`,
    });
    return;
  }
  const confirmed = await confirmDialog({
    title: `Delete “${template.name}”?`,
    body: 'The template is removed from your library. Submissions already drafted are not affected.',
    confirmLabel: 'Delete template',
    tone: 'danger',
  });
  if (!confirmed) return;
  state.submissionTemplates = state.submissionTemplates.filter((entry) => entry.id !== templateId);
  saveSubmissionTemplates();
  invalidate();
};

ui.actions.saveDraftAsTemplate = () => {
  const submission = getSelectedSubmission();
  if (!submission) return;
  ui.actions.openTemplateDialog(null, {
    name: `${submission.title || 'Draft'} template`,
    submissionType: submission.submissionType || '',
    document: getTiptapDocument(submission),
  });
};

function setupTemplateFileInputs() {
  templateImportInput?.addEventListener('change', async () => {
    const file = templateImportInput.files?.[0];
    templateImportInput.value = '';
    if (!file) return;
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      notify.error({ title: 'Template import failed', description: `${file.name} is not valid JSON.` });
      return;
    }
    const validation = validateTemplateImportPayload(payload);
    if (!validation.valid) {
      notify.error({ title: 'Template import failed', description: validation.errors[0] });
      return;
    }
    const normalized = normalizeSubmissionTemplate(payload);
    if (!normalized) {
      notify.error({ title: 'Template import failed', description: 'The file does not contain a usable template.' });
      return;
    }
    const existing = (state.submissionTemplates || []).find((entry) => entry.id === normalized.id);
    if (existing) {
      const choice = await chooseDialog({
        title: `“${existing.name}” is already in your library`,
        body: 'Replace it with the imported version, or keep both?',
        choices: [
          { value: 'copy', label: 'Keep both' },
          { value: 'replace', label: 'Replace', primary: true },
        ],
      });
      if (!choice) return;
      if (choice === 'copy') {
        normalized.id = crypto.randomUUID();
        normalized.name = `${normalized.name} (copy)`;
        normalized.isDefault = false;
      }
    }
    upsertTemplate(normalized);
    notify.success({ title: 'Template imported', description: `“${normalized.name}” is in your template library.` });
  });

  // Conversions run one after another. importDocumentAsTemplate is idempotent
  // per file (its template id is the file's digest), but only if a second
  // conversion of the same file starts after the first has saved.
  let conversions = Promise.resolve();
  let pendingConversions = 0;
  const convert = async (file) => {
    try {
      const template = await importDocumentAsTemplate(file);
      ui.actions.openTemplateDialog(template);
    } catch (error) {
      notify.error({ title: 'Document conversion failed', description: error.message });
    } finally {
      pendingConversions -= 1;
      uiView.converting = pendingConversions > 0;
      invalidate();
    }
  };
  templateDocumentImportInput?.addEventListener('change', () => {
    const file = templateDocumentImportInput.files?.[0];
    templateDocumentImportInput.value = '';
    if (!file) return;
    pendingConversions += 1;
    uiView.converting = true;
    renderNow();
    conversions = conversions.then(() => convert(file));
  });
}

/* Schedule actions ------------------------------------------------------------ */

ui.actions.openDeadlineDialog = ({ deadline = null, date = '' } = {}) => {
  if (!state.selectedCampaignId) return;
  showDeadlineDialog({
    deadline,
    date,
    onSave: (values) => {
      if (deadline) {
        state.deadlines = state.deadlines.map((entry) => (entry.id === deadline.id ? { ...entry, ...values } : entry));
        notify.success({ title: 'Deadline updated', description: `Saved “${values.name}”.` });
      } else {
        state.deadlines = [...state.deadlines, {
          id: crypto.randomUUID(),
          ...values,
          submissionType: '',
          completedAt: null,
          createdAt: new Date().toISOString(),
          campaign_id: state.selectedCampaignId,
        }];
        notify.success({ title: 'Deadline added', description: `“${values.name}” is on the schedule.` });
      }
      saveTimelineDeadlines();
      dataChanged();
    },
    onDelete: () => ui.actions.deleteDeadline(deadline.id),
  });
};

ui.actions.toggleDeadline = (deadlineId) => {
  let completedNow = false;
  state.deadlines = state.deadlines.map((deadline) => {
    if (deadline.id !== deadlineId) return deadline;
    completedNow = !deadline.completedAt;
    return { ...deadline, completedAt: deadline.completedAt ? null : new Date().toISOString() };
  });
  saveTimelineDeadlines();
  dataChanged();
  const deadline = state.deadlines.find((entry) => entry.id === deadlineId);
  if (completedNow && deadline) {
    notify.success({
      title: 'Marked done',
      description: `“${deadline.name}”`,
      action: { label: 'Undo', onClick: () => ui.actions.toggleDeadline(deadlineId) },
    });
  }
};

/** Resolves true when the deadline was deleted. */
ui.actions.deleteDeadline = async (deadlineId) => {
  const deadline = state.deadlines.find((entry) => entry.id === deadlineId);
  if (!deadline) return false;
  const confirmed = await confirmDialog({
    title: `Delete “${deadline.name}”?`,
    body: 'It is removed from the schedule. This can’t be undone.',
    confirmLabel: 'Delete deadline',
    tone: 'danger',
  });
  if (!confirmed) return false;
  state.deadlines = state.deadlines.filter((entry) => entry.id !== deadlineId);
  saveTimelineDeadlines();
  dataChanged();
  notify.success({ title: 'Deadline deleted' });
  return true;
};

function setupScheduleControls() {
  scheduleViewButtons.forEach((button) => {
    button.addEventListener('click', () => {
      if (!state.selectedCampaignId) return;
      ui.navigate({ name: 'schedule', campaignId: state.selectedCampaignId, scheduleView: button.dataset.scheduleView });
    });
  });
  scheduleAddButton?.addEventListener('click', () => ui.actions.openDeadlineDialog());
  document.getElementById('schedule')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="add-deadline"]')) ui.actions.openDeadlineDialog();
  });
  setupTimelineV2();
  // Keep "today" and relative dates current when the tab comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    timelineV2State.now = new Date();
    dataChanged();
  });
}

/* Overview and search actions ------------------------------------------------- */

ui.actions.uploadEvidence = async (files) => {
  if (!files.length || !state.selectedCampaignId) return;
  const uploads = files.map((file) => ({ id: crypto.randomUUID(), file, progress: 30, status: 'uploading' }));
  state.assetUploads = [...state.assetUploads, ...uploads];
  invalidate();
  try {
    await importAssets(files);
  } finally {
    const finished = new Set(uploads.map((upload) => upload.id));
    state.assetUploads = state.assetUploads.filter((upload) => !finished.has(upload.id));
    dataChanged();
  }
};

/** Resolves true when the participant was saved. */
ui.actions.updateParticipant = async (participantId, updates) => {
  const participant = state.participantFilings.find((item) => item.id === participantId);
  if (!participant) return false;
  try {
    await db.addRecord('participantFilings', { ...participant, ...updates, updated_at: new Date().toISOString() });
    await refreshData();
    await syncParticipantFieldSchemas([participant.campaign_id]);
    dataChanged();
    notify.success({ title: 'Participant updated', description: `Saved changes to ${updates.full_legal_name || participant.full_legal_name || 'the participant'}.` });
    return true;
  } catch (error) {
    notify.error({ title: 'Couldn’t save the participant', description: error.message });
    return false;
  }
};

ui.actions.deleteParticipant = async (participantId) => {
  const participant = state.participantFilings.find((item) => item.id === participantId);
  if (!participant) return;
  const files = state.assets.filter((asset) => asset.participant_id === participantId).length;
  const confirmed = await confirmDialog({
    title: `Delete ${participant.full_legal_name || 'this participant'}?`,
    body: `This permanently deletes their intake record${files ? ` and ${pluralize(files, 'evidence file')}` : ''}. This can’t be undone.`,
    confirmLabel: 'Delete participant',
    tone: 'danger',
  });
  if (!confirmed) return;
  await deleteParticipant(participantId);
};

/* Participant field definitions ------------------------------------------------ */

/**
 * Brings each campaign's participant field definitions (types of the
 * additional columns, kept on the campaign record) up to date with its
 * participant records. Writes only campaigns whose definitions changed and
 * returns the fields recognised for the first time.
 * @param {string[]|null} campaignIds - limit to these campaigns
 */
async function syncParticipantFieldSchemas(campaignIds = null) {
  const added = [];
  let changedAny = false;
  try {
    for (const campaign of state.campaigns) {
      if (campaignIds && !campaignIds.includes(campaign.id)) continue;
      const participants = state.participantFilings.filter((item) => item.campaign_id === campaign.id);
      if (!participants.length && !campaign.participantFieldSchema) continue;
      const { schema, changed, added: recognised } = syncFieldSchema(campaign.participantFieldSchema || null, participants);
      if (!changed) continue;
      await db.addRecord('campaigns', { ...campaign, participantFieldSchema: schema });
      added.push(...recognised.map((field) => ({ ...field, campaignId: campaign.id })));
      changedAny = true;
    }
  } catch (error) {
    // The records are saved either way; definitions are inferred again when shown.
    console.warn('Could not update participant field definitions.', error);
  }
  if (changedAny) await refreshData();
  return added;
}

let analysisStore = null;
/**
 * Loads the campaign's saved analyses (Data Studio, Explore findings and
 * Class Cohesion results) so Search can find them. They live in the
 * analysis database, separate from the case records.
 */
async function loadSavedAnalysesForSearch(campaignId) {
  if (!campaignId) return;
  try {
    analysisStore ??= createAnalysisStore();
    const records = (await analysisStore.listAnalyses({ campaignId })).filter((entry) => !entry.scenario);
    state.savedAnalyses = { campaignId, records };
  } catch (error) {
    console.warn('Saved analyses could not be listed for search.', error);
    state.savedAnalyses = { campaignId, records: [] };
  }
  invalidate();
}

/** “Recognised 3 additional fields: Work shift (category), …” */
function describeRecognisedFields(fields) {
  if (!fields.length) return '';
  const shown = fields.slice(0, 4).map((field) => `${field.label} (${FIELD_TYPES[field.type]?.label.toLowerCase() || 'text'})`);
  const more = fields.length > shown.length ? ` and ${fields.length - shown.length} more` : '';
  return ` Recognised ${pluralize(fields.length, 'additional field')}: ${shown.join(', ')}${more}.`;
}

/** Saves a campaign's choices about participant fields: prominence, visibility, types and labels. */
ui.actions.saveFieldPreferences = async (campaignId, preferences) => {
  const campaign = state.campaigns.find((item) => item.id === campaignId);
  if (!campaign) return false;
  try {
    const participants = state.participantFilings.filter((item) => item.campaign_id === campaignId);
    const current = syncFieldSchema(campaign.participantFieldSchema || null, participants).schema;
    const next = withFieldPreferences(current, preferences);
    await db.addRecord('campaigns', { ...campaign, participantFieldSchema: syncFieldSchema(next, participants).schema });
    await refreshData();
    dataChanged();
    notify.success({ title: 'Participant fields updated', description: 'Profiles and Data use the new settings.' });
    return true;
  } catch (error) {
    notify.error({ title: 'Couldn’t save the field settings', description: error.message });
    return false;
  }
};

/* Data operations -------------------------------------------------------------- */

async function deleteCampaign(campaignId) {
  try {
    const [participantFilings, joinFormResponses, campaignSubmissions, imports, assets] = await Promise.all([
      db.getAll('participantFilings'),
      db.getAll('joinFormResponses'),
      db.getAll('campaignSubmissions'),
      db.getImports(),
      db.getAll('assets'),
    ]);
    const idsFor = (records) => records.filter((record) => record.campaign_id === campaignId).map((record) => record.id);
    await Promise.all([
      db.deleteRecords('campaigns', [campaignId]),
      db.deleteRecords('participantFilings', idsFor(participantFilings)),
      db.deleteRecords('joinFormResponses', idsFor(joinFormResponses)),
      db.deleteRecords('campaignSubmissions', idsFor(campaignSubmissions)),
      db.deleteRecords('imports', imports.filter((entry) => entry.campaignId === campaignId).map((entry) => entry.importedAt)),
      db.deleteRecords('assets', idsFor(assets)),
    ]);
    // Saved analyses, snapshots and discovery history live in their own
    // database (lib/analysis); remove the campaign's too. Best effort: it
    // never blocks or undoes the campaign deletion.
    (dataWorkspace
      ? dataWorkspace.forgetCampaign(campaignId)
      : import('./lib/analysis/persistence/store.js')
        .then(({ createAnalysisStore }) => createAnalysisStore().deleteCampaign(campaignId)))
      .catch((error) => console.warn('Could not remove saved analyses for the deleted campaign.', error));
    const title = state.campaigns.find((campaign) => campaign.id === campaignId)?.title || 'The campaign';
    state.deadlines = state.deadlines.filter((deadline) => deadline.campaign_id !== campaignId);
    state.submissions = state.submissions.filter((submission) => submission.campaign_id !== campaignId);
    saveTimelineDeadlines();
    saveSubmissionsNow();
    ui.actions.forgetCampaignFilings(campaignId);
    const wasSelected = state.selectedCampaignId === campaignId;
    if (wasSelected) {
      state.selectedCampaignId = null;
      state.selectedParticipantId = null;
      state.selectedRecord = null;
    }
    await refreshData();
    renderSubmissions();
    dataChanged();
    if (wasSelected || ui.route().campaignId === campaignId) ui.navigate({ name: 'campaigns' }, { replace: true });
    notify.success({ title: 'Campaign deleted', description: `${title} and its records were deleted.` });
  } catch (error) {
    console.error('Error deleting campaign:', error);
    notify.error({ title: 'Couldn’t delete the campaign', description: 'Nothing was removed. Try again.' });
  }
}

async function deleteParticipant(participantId) {
  try {
    const assets = await db.getAll('assets');
    await Promise.all([
      db.deleteRecords('participantFilings', [participantId]),
      db.deleteRecords('assets', assets.filter((asset) => asset.participant_id === participantId).map((asset) => asset.id)),
    ]);
    if (state.selectedParticipantId === participantId) state.selectedParticipantId = null;
    const campaignId = state.participantFilings.find((item) => item.id === participantId)?.campaign_id;
    await refreshData();
    if (campaignId) await syncParticipantFieldSchemas([campaignId]);
    dataChanged();
    if (state.selectedRecord?.recordId === participantId) {
      state.selectedRecord = null;
      ui.navigate({ name: 'search', campaignId: state.selectedCampaignId }, { replace: true });
    }
    notify.success({ title: 'Participant deleted' });
  } catch (error) {
    console.error('Error deleting participant:', error);
    notify.error({ title: 'Couldn’t delete the participant', description: 'Nothing was removed. Try again.' });
  }
}

/**
 * Downloads a case bundle. `options` choose the optional sections.
 * Resolves true on success.
 */
async function exportCaseBundle(campaignId, options) {
  const campaign = state.campaigns.find((item) => item.id === campaignId);
  if (!campaign) {
    notify.error({ title: 'Campaign not found' });
    return false;
  }
  try {
    const bundle = { version: '1.0', exportedAt: new Date().toISOString(), campaign };
    if (options.participants) {
      bundle.participants = state.participantFilings.filter((item) => item.campaign_id === campaignId);
      bundle.joinResponses = state.joinFormResponses.filter((item) => item.campaign_id === campaignId);
      bundle.campaignSubmissions = state.campaignSubmissions.filter((item) => item.campaign_id === campaignId);
    }
    if (options.evidence) {
      // File contents are not exported, only their metadata.
      bundle.assets = state.assets.filter((asset) => asset.campaign_id === campaignId).map(({ file, ...rest }) => rest);
    }
    if (options.submissions) {
      // Legacy submissions predate campaign scoping and are shown in every
      // campaign, so bundles include them too, as the submissions UI does.
      const submissions = filterByCampaign(state.submissions, campaignId, { includeUnscoped: true });
      bundle.submissions = options.reviews
        ? submissions
        : submissions.map(({ reviewRenders, activeReviewRenderId, ...rest }) => rest);
    }
    if (options.deadlines) {
      bundle.deadlines = filterByCampaign(state.deadlines, campaignId);
    }
    if (options.filings) {
      // Court filings with their checklists, history and filing records. The
      // campaign's cases travel on the campaign record.
      bundle.filings = state.filings.filter((filing) => filing.campaign_id === campaignId);
    }
    const slug = (campaign.title || 'campaign').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
    downloadJsonFile(bundle, `case-bundle-${slug}-${new Date().toISOString().slice(0, 10)}.json`);
    notify.success({ title: 'Bundle exported', description: `Downloaded the case bundle for “${campaign.title}”.` });
    return true;
  } catch (error) {
    console.error('Export failed:', error);
    notify.error({ title: 'Export failed', description: error.message || 'The bundle could not be created.' });
    return false;
  }
}

/* PWA updates ------------------------------------------------------------------ */

function setupAppUpdates() {
  // Caches from the hand-written service worker this build replaced.
  if ('caches' in window) {
    caches.keys().then((keys) => keys.filter((key) => key.startsWith('classact-cache-')).forEach((key) => caches.delete(key)));
  }
  // The desktop app's files are inside the application and are updated by
  // its installer (desktop/updater.mjs), so it needs no service worker.
  if (globalThis.classactDesktop) return;
  const updateServiceWorker = registerSW({
    onNeedRefresh() {
      notify.info({
        title: 'A new version of ClassAct is available',
        description: 'Reload to update. Your work is saved.',
        duration: 0,
        action: {
          label: 'Reload',
          onClick: () => {
            flushPendingDraftEdits('update');
            updateServiceWorker(true);
          },
        },
      });
    },
  });
}

void initApp();

function setupDraftFlushHandlers() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushPendingDraftEdits('background');
    }
  });
  // Closing the page leaves Review's Redaction mode too.
  window.addEventListener('pagehide', () => {
    leaveReviewRedaction();
    flushPendingDraftEdits('pagehide');
  });
  window.addEventListener('beforeunload', () => {
    leaveReviewRedaction();
    flushPendingDraftEdits('close');
  });
}

function openSubmissionModal() {
  if (!submissionModal) {
    notify.error({
      title: 'Unable to open submission form',
      description: 'The submission modal could not be found. Please refresh the page.',
    });
    return;
  }
  submissionModal.classList.remove('hidden');
  updateSubmissionTemplateField();
  document.body.classList.add('modal-open');
}

function closeSubmissionModal() {
  if (!submissionModal) return;
  submissionModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function setupSubmissions() {
  state.submissions = loadSubmissions();
  if (!submissionForm || !submissionAddToggle) {
    notify.error({
      title: 'Submissions setup failed',
      description: 'Could not find submission form elements. Please refresh the page.',
    });
    return;
  }
  submissionAddToggle.addEventListener('click', () => {
    openSubmissionModal();
  });
  if (submissionModalClose) {
    submissionModalClose.addEventListener('click', () => {
      closeSubmissionModal();
    });
  }
  if (submissionModalOverlay) {
    submissionModalOverlay.addEventListener('click', () => {
      closeSubmissionModal();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && submissionModal && !submissionModal.classList.contains('hidden')) {
      closeSubmissionModal();
    }
  });
  setupSubmissionTypeField();

  submissionForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(submissionForm);
    const title = String(formData.get('title') || '').trim();
    const date = String(formData.get('date') || '').trim();
    if (!state.selectedCampaignId) {
      notify.error({
        title: 'No campaign selected',
        description: 'Please select a campaign before creating a submission.',
      });
      return;
    }
    if (!title || !date) {
      notify.warning({
        title: 'Missing required fields',
        description: 'Please enter both a title and a date for the submission.',
      });
      return;
    }
    const hardness = String(formData.get('hardness') || 'soft');
    const selectedType = String(formData.get('submissionType') || '').trim();
    const customType = String(formData.get('submissionTypeCustom') || '').trim();
    const submissionType = selectedType === 'Other' ? customType : selectedType;
    if (!submissionType) {
      notify.warning({
        title: 'Missing submission type',
        description: 'Please select a submission type. If you choose Other, provide a custom type.',
      });
      return;
    }
    const submission = buildDocumentRecord({
      title,
      date,
      time: String(formData.get('time') || '').trim(),
      hard: hardness === 'hard',
      description: String(formData.get('description') || '').trim(),
      submissionType,
      submissionTypePreset: selectedType === 'Other' ? 'Other' : selectedType,
      campaignId: state.selectedCampaignId,
    });
    state.submissions = [...state.submissions, submission];
    scheduleSubmissionsSave();
    if (formData.get('addToTimeline') === 'on') {
      const deadline = {
        id: crypto.randomUUID(),
        name: `Submission: ${submission.title}`,
        description: submission.description,
        date: submission.date,
        time: submission.time,
        hard: submission.hard,
        critical: 7,
        color: DEFAULT_DEADLINE_COLOR,
        completedAt: null,
        createdAt: new Date().toISOString(),
        campaign_id: state.selectedCampaignId,
      };
      state.deadlines = [...state.deadlines, deadline];
      saveTimelineDeadlines();
      renderSchedule();
    }
    submissionForm.reset();
    closeSubmissionModal();
    renderSubmissions();
    notify.success({ title: 'Submission created', description: `"${title}" has been added.` });
  });

  if (submissionDraftBack) {
    submissionDraftBack.addEventListener('click', () => {
      leaveDocumentEditor();
    });
  }

  if (submissionSaveExit) {
    submissionSaveExit.addEventListener('click', () => {
      const submission = getSelectedSubmission();
      if (!submission) return;

      // Save the current draft state
      const saveResult = flushPendingDraftEdits('save-exit');
      if (!saveResult?.ok) return;

      // Update submissions list to reflect any button state changes
      renderSubmissions();

      // Return to Documents (or the submission it was opened from)
      leaveDocumentEditor();

      notify.success({
        title: 'Draft saved',
        description: `Changes to "${submission.title}" have been saved.`,
      });
    });
  }

  if (submissionMoveReview) {
    submissionMoveReview.addEventListener('click', () => {
      openSubmissionReviewConfirmModal();
    });
  }

  // Status dashboard action buttons
  if (submissionPrimaryAction) {
    submissionPrimaryAction.addEventListener('click', () => {
      // Marking it ready leaves Review's Redaction mode first.
      leaveReviewRedaction();
      const submission = getSelectedSubmission();
      if (!submission) return;
      if (submission.status === 'review') {
        // Mark as ready
        toggleSubmissionComplete(submission.id);
        updateSubmissionStatusDashboard();
      } else {
        // Move to review
        openSubmissionReviewConfirmModal();
      }
    });
  }

  if (submissionSecondaryAction) {
    submissionSecondaryAction.addEventListener('click', () => {
      leaveReviewRedaction();
      openSubmissionRedraftConfirmModal();
    });
  }

  if (submissionExportAction) {
    submissionExportAction.addEventListener('click', async () => {
      // Exporting leaves Redaction mode first (taking the marked words out
      // when that is the setting).
      leaveReviewRedaction();
      const submission = getSelectedSubmission();
      if (!submission || !submission.activeReviewRenderId) return;
      // Redactions are taken out of the XML as they are out of the render.
      const projection = redactedDraftProjection(submission);
      const ast = projection?.ast || ensureSubmissionDraftAst(submission);
      const validation = validateSubmissionAstStructure(ast);
      if (isStrictModeEnabled() && validation.errors.length) {
        notify.error({
          title: 'Export blocked by LegalDocML validation',
          description: validation.errors[0],
        });
        return;
      }
      if (validation.warnings.length) {
        notify.warning({ title: 'Structural warning', description: validation.warnings[0] });
      }

      const format = (window.prompt('Export format? Enter: pdf, docx, xml', 'pdf') || 'pdf').trim().toLowerCase();
      const render = submission.reviewRenders?.find((r) => r.id === submission.activeReviewRenderId);
      if (!render?.html) return;
      const redacted = Boolean(projection) || /data-redaction=/.test(render.html);
      const downloadExport = (blob, extension) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        const filename = redacted ? 'redacted-document' : (submission.title || 'submission').replace(/[^a-z0-9]/gi, '-').toLowerCase();
        link.download = `${filename}.${extension}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      };
      try {
        if (format === 'xml') {
          if (redacted && !projection) throw new Error('Move the draft to Review again before exporting the redacted XML.');
          const xml = projection ? exportRedactedXml(ast) : exportLegalDocMlXml(ast);
          downloadExport(new Blob([xml], { type: 'application/xml' }), 'xml');
          notify.success({ title: 'XML exported', description: 'Deterministic LegalDocML-profile XML downloaded.' });
          return;
        }
        if (redacted && format !== 'docx') {
          if (!/data-redaction=/.test(render.html)) throw new Error('Move the draft to Review again before exporting the redacted PDF.');
          const pdf = await documentPdf(submission.id, { renderId: render.id });
          downloadExport(new Blob([pdf.bytes], { type: 'application/pdf' }), 'pdf');
          return;
        }
      } catch (error) {
        notify.error({ title: 'Export blocked', description: error.message });
        return;
      }

      const printWindow = window.open('', '_blank');
      if (!printWindow) return;
      if (redacted) {
        try {
          if (!/data-redaction=/.test(render.html)) throw new Error('Move the draft to Review again before exporting.');
          const page = await documentPrintHtml(submission.id, { renderId: render.id });
          printWindow.document.write(page);
          printWindow.document.close();
          printWindow.print();
        } catch (error) {
          printWindow.close();
          notify.error({ title: 'Export blocked', description: error.message });
        }
        return;
      }
      const exportHtml = render.html;
      // A review built from the editor's pages prints sheet for sheet with
      // the editor's own CSS; each sheet carries its own one-inch margins.
      if (/class="review-document"/.test(render.html)) {
        const size = /data-page-size="(letter|legal|a4)"/.exec(render.html)?.[1] || 'letter';
        const orientation = /data-page-orientation="(landscape)"/.exec(render.html)?.[1] || 'portrait';
        const pages = document.createElement('div');
        pages.innerHTML = exportHtml;
        await hydrateDocumentImages(pages, documentImageStore);
        printWindow.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(submission.title)}${format === 'docx' ? ' (DOCX render view)' : ''}</title>
          <style>${collectDocumentCss()}</style>
          <style>@page { size: ${size} ${orientation}; margin: 0; } body { margin: 0; background: #fff; }</style>
          </head><body>${pages.innerHTML}</body></html>`);
        printWindow.document.close();
        printWindow.print();
        return;
      }
      const titleSuffix = format === 'docx' ? ' (DOCX render view)' : '';
      const root = getDraftAstRoot(ast);
      const defaults = getDraftDefaults(ast);
      const rootConfig = getEffectiveRenderConfig(root, defaults, defaults);
      const documentPage = { ...DRAFT_DEFAULT_CONFIG.metadata.page, ...(rootConfig?.metadata?.page || {}) };
      const pageSizeCss = { letter: 'letter', legal: 'legal', a4: 'a4' }[documentPage.size] || 'letter';
      printWindow.document.write(`
        <!DOCTYPE html>
        <html><head><title>${escapeHtml(submission.title)}${titleSuffix}</title>
        <style>
          @page { size: ${pageSizeCss} ${documentPage.orientation}; }
          body{font-family:serif;max-width:800px;margin:0 auto;padding:40px;}
          .review-render__page--bordered .review-render__page-body{border:1px solid #d8dee8;padding:1.5rem;}
          .review-render__page-header,.review-render__page-footer{font-size:0.78rem;color:#8a94a6;}
          .review-render__page-header{display:grid;grid-template-columns:1fr 1fr;margin-bottom:1em;}
          .review-render__page-footer{display:grid;grid-template-columns:1fr 1fr 1fr;margin-top:1em;}
          .review-render__page-header-slot--left,.review-render__page-footer-slot--left{text-align:left;}
          .review-render__page-footer-slot--center{text-align:center;}
          .review-render__page-header-slot--right,.review-render__page-footer-slot--right{text-align:right;}
          .review-render__page--line-numbers .review-render__page-body{padding-left:2.25rem;border-left:1px solid #d8dee8;counter-reset:review-render-line;}
          .review-render__page--line-numbers .review-render__paragraph{position:relative;counter-increment:review-render-line;}
          .review-render__page--line-numbers .review-render__paragraph::before{content:counter(review-render-line);position:absolute;left:-1.9rem;width:1.4rem;color:#8a94a6;font-size:0.78rem;text-align:right;}
          .review-render__page-break{break-after:page;page-break-after:always;height:0;border:none;margin:0;}
        </style>
        </head><body>${exportHtml}</body></html>
      `);
      printWindow.document.close();
      printWindow.print();
    });
  }

  if (submissionPacketEdit) {
    submissionPacketEdit.addEventListener('click', () => {
      openSubmissionPacketEditor();
    });
  }

  if (submissionPacketSave) {
    submissionPacketSave.addEventListener('click', () => {
      saveSubmissionPacketDraft();
    });
  }

  if (submissionPacketBack) {
    submissionPacketBack.addEventListener('click', () => {
      cancelSubmissionPacketDraft();
    });
  }

  if (submissionDraftClear) {
    submissionDraftClear.addEventListener('click', () => {
      // One click would otherwise empty the whole draft.
      if (!hasMeaningfulDraftContent(getSelectedSubmission())
        || window.confirm('Clear this draft? Everything in it is removed. The template it came from and earlier Review renders are kept.')) {
        clearDraftEditor();
      }
    });
  }

  // "Begin Draft" button - initializes draft with template content
  if (submissionBeginDraft) {
    submissionBeginDraft.addEventListener('click', () => {
      beginDraftFromTemplate();
    });
  }

  if (submissionDraftEditor) {
    submissionDraftEditor.addEventListener('input', (event) => {
      scheduleDraftSave(event);
    });
  }

  setupSubmissionDraftSidebar();
  setupDraftBarMeasure();
  setupEditorMessages();
  setupSubmissionDraftSidebarToggle();
  setupSubmissionDraftDistractionToggles();
  setupSubmissionDraftInsertionTabs();
  setupSubmissionDraftViewToggle();
  setupSubmissionDraftToolbar();
  setupSubmissionDraftCitations();
  setupSubmissionDraftConfigSidebarToggle();
  setupSubmissionDraftTreeSidebarToggle();
  if (submissionDraftClearFormatting) {
    submissionDraftClearFormatting.addEventListener('click', () => {
      clearInlineFormatting();
    });
  }
  setupSubmissionDraftBlockSelection();
  setupSubmissionDraftConfigSidebar();
  setupSubmissionDraftSettings();
  setupSubmissionDraftInfo();
  setupSubmissionPacketEditor();
  setupSubmissionReview();
}

function openSubmissionDraftInfoModal() {
  if (!submissionDraftInfoModal) return;
  submissionDraftInfoModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
}

function closeSubmissionDraftInfoModal() {
  if (!submissionDraftInfoModal) return;
  submissionDraftInfoModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function openSubmissionDraftSettingsModal() {
  if (!submissionDraftSettingsModal) return;
  submissionDraftSettingsModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
}

function closeSubmissionDraftSettingsModal() {
  if (!submissionDraftSettingsModal) return;
  submissionDraftSettingsModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function openSubmissionReviewConfirmModal() {
  if (!submissionReviewConfirmModal) return;
  const submission = getSelectedSubmission();
  if (!submission) return;
  submissionReviewConfirmModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
}

function closeSubmissionReviewConfirmModal() {
  if (!submissionReviewConfirmModal) return;
  submissionReviewConfirmModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function openSubmissionRedraftConfirmModal() {
  if (!submissionRedraftConfirmModal) return;
  if (reviewTrackingSaveTimer) saveReviewTracking();
  // Say what will happen to the changes tracked on this render.
  const summary = reviewChangeSummary(getActiveReviewRender(getSelectedSubmission()));
  const box = document.getElementById('submission-redraft-changes');
  const text = document.getElementById('submission-redraft-changes-summary');
  const pendingBox = document.getElementById('submission-redraft-include-pending');
  const pendingLabel = document.getElementById('submission-redraft-include-pending-label');
  const total = summary.accepted + summary.pending;
  box?.classList.toggle('hidden', total === 0);
  if (text) {
    text.textContent = summary.accepted
      ? `${summary.accepted} accepted change${summary.accepted === 1 ? '' : 's'} will be made in the draft.`
      : 'No changes have been accepted yet.';
  }
  if (pendingBox) {
    pendingBox.closest('label').hidden = summary.pending === 0;
    pendingBox.checked = true;
  }
  if (pendingLabel) {
    pendingLabel.textContent = `Also make the ${summary.pending} change${summary.pending === 1 ? '' : 's'} not yet accepted or rejected`;
  }
  submissionRedraftConfirmModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
}

function closeSubmissionRedraftConfirmModal() {
  if (!submissionRedraftConfirmModal) return;
  submissionRedraftConfirmModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}


// Submission deletion modal
let submissionToDelete = null;

function openSubmissionDeleteConfirmModal(submissionId) {
  if (!submissionDeleteConfirmModal) return;
  submissionToDelete = submissionId;
  submissionDeleteConfirmModal.classList.remove('hidden');
  document.body.classList.add('modal-open');
}

function closeSubmissionDeleteConfirmModal() {
  if (!submissionDeleteConfirmModal) return;
  submissionToDelete = null;
  submissionDeleteConfirmModal.classList.add('hidden');
  document.body.classList.remove('modal-open');
}

async function deleteSubmission() {
  if (!submissionToDelete) return;

  try {
    // Remove submission from state
    state.submissions = state.submissions.filter((s) => s.id !== submissionToDelete);

    // Remove any deadlines associated with this submission
    state.deadlines = state.deadlines.filter(
      (d) => !d.name || d.name !== `Submission: ${submissionToDelete}`,
    );

    // Save changes
    saveSubmissionsNow();
    saveTimelineDeadlines();

    // Clear selection if deleted submission was selected
    if (state.selectedSubmissionId === submissionToDelete) {
      state.selectedSubmissionId = null;
    }

    // Refresh UI
    renderSubmissions();
    renderTimeline();
    renderCalendar();
    updateSubmissionStatusDashboard();

    closeSubmissionDeleteConfirmModal();

    notify.success({
      title: 'Document deleted',
      description: 'The document has been deleted.',
    });
  } catch (error) {
    console.error('Error deleting submission:', error);
    notify.error({
      title: 'Deletion failed',
      description: 'Failed to delete submission. Please try again.',
    });
  }
}



function setupSubmissionDraftInfo() {
  if (submissionDraftInfo) {
    submissionDraftInfo.addEventListener('click', () => {
      openSubmissionDraftInfoModal();
    });
  }
  if (submissionDraftInfoClose) {
    submissionDraftInfoClose.addEventListener('click', () => {
      closeSubmissionDraftInfoModal();
    });
  }
  if (submissionDraftInfoOverlay) {
    submissionDraftInfoOverlay.addEventListener('click', () => {
      closeSubmissionDraftInfoModal();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && submissionDraftInfoModal && !submissionDraftInfoModal.classList.contains('hidden')) {
      closeSubmissionDraftInfoModal();
    }
  });
}

function setupSubmissionReview() {
  setupReviewTools();
  // Review commands keep the reader's selection in the document.
  document.querySelector('#submission-review .review-toolbar')?.addEventListener('mousedown', (event) => {
    if (event.target.closest('button')) event.preventDefault();
  });
  if (submissionReviewConfirmOverlay) {
    submissionReviewConfirmOverlay.addEventListener('click', () => {
      closeSubmissionReviewConfirmModal();
    });
  }
  if (submissionReviewConfirmCancel) {
    submissionReviewConfirmCancel.addEventListener('click', () => {
      closeSubmissionReviewConfirmModal();
    });
  }
  if (submissionReviewConfirmProceed) {
    submissionReviewConfirmProceed.addEventListener('click', () => {
      closeSubmissionReviewConfirmModal();
      beginSubmissionReviewExport();
    });
  }
  if (submissionRedraftConfirmOverlay) {
    submissionRedraftConfirmOverlay.addEventListener('click', () => {
      closeSubmissionRedraftConfirmModal();
    });
  }
  if (submissionRedraftConfirmCancel) {
    submissionRedraftConfirmCancel.addEventListener('click', () => {
      closeSubmissionRedraftConfirmModal();
    });
  }
  if (submissionRedraftConfirmProceed) {
    submissionRedraftConfirmProceed.addEventListener('click', () => {
      closeSubmissionRedraftConfirmModal();
      returnSubmissionToDraft();
    });
  }
  // Submission delete modal
  if (submissionDeleteConfirmOverlay) {
    submissionDeleteConfirmOverlay.addEventListener('click', () => {
      closeSubmissionDeleteConfirmModal();
    });
  }
  if (submissionDeleteConfirmCancel) {
    submissionDeleteConfirmCancel.addEventListener('click', () => {
      closeSubmissionDeleteConfirmModal();
    });
  }
  if (submissionDeleteConfirmProceed) {
    submissionDeleteConfirmProceed.addEventListener('click', () => {
      deleteSubmission();
    });
  }
  if (submissionReviewRedraft) {
    submissionReviewRedraft.addEventListener('click', () => {
      leaveReviewRedaction();
      openSubmissionRedraftConfirmModal();
    });
  }
  if (submissionReviewBack) {
    submissionReviewBack.addEventListener('click', () => {
      leaveReviewRedaction();
      leaveDocumentEditor();
    });
  }
  if (reviewCommentSave) {
    reviewCommentSave.addEventListener('click', () => {
      addReviewAnnotation();
    });
  }
  if (reviewCommentCancel) {
    reviewCommentCancel.addEventListener('click', () => {
      hideCommentPopover();
      // Also deactivate comment mode when canceling from popover
      if (isCommentModeActive) {
        toggleCommentMode();
      }
    });
  }
  if (reviewCommentToggle) {
    reviewCommentToggle.addEventListener('click', () => {
      leaveReviewRedaction();
      toggleCommentMode();
    });
  }
  if (reviewCommentEditSave) {
    reviewCommentEditSave.addEventListener('click', () => {
      saveEditedComment();
    });
  }
  if (reviewCommentEditCancel) {
    reviewCommentEditCancel.addEventListener('click', () => {
      closeEditCommentModal();
    });
  }
  if (reviewCommentEditModal) {
    const overlay = reviewCommentEditModal.querySelector('.modal__overlay');
    if (overlay) {
      overlay.addEventListener('click', () => {
        closeEditCommentModal();
      });
    }
  }
  if (submissionReviewDocTabs) {
    submissionReviewDocTabs.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const button = target.closest('button');
      if (!(button instanceof HTMLButtonElement)) return;
      const docId = button.dataset.reviewDoc;
      if (!docId) return;
      state.submissionReviewDocId = docId;
      renderSubmissionReview();
    });
  }
  if (submissionDraftCompareToggle) {
    submissionDraftCompareToggle.addEventListener('change', () => {
      renderDraftCompare(getSelectedSubmission());
    });
  }
  if (submissionDraftCompareSelect) {
    submissionDraftCompareSelect.addEventListener('change', () => {
      renderDraftCompare(getSelectedSubmission());
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (submissionReviewConfirmModal && !submissionReviewConfirmModal.classList.contains('hidden')) {
      closeSubmissionReviewConfirmModal();
    }
    if (submissionRedraftConfirmModal && !submissionRedraftConfirmModal.classList.contains('hidden')) {
      closeSubmissionRedraftConfirmModal();
    }
    if (reviewCommentPopover && !reviewCommentPopover.classList.contains('hidden')) {
      hideCommentPopover();
      // Also deactivate comment mode on escape
      if (isCommentModeActive) {
        toggleCommentMode();
      }
    }
  });

  // Hide comment popover when clicking outside
  document.addEventListener('click', (event) => {
    if (!reviewCommentPopover || reviewCommentPopover.classList.contains('hidden')) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    // Don't hide if clicking inside the popover, or on the button that opened it
    if (reviewCommentPopover.contains(target) || reviewCommentToggle?.contains(target)) return;
    // Don't hide if clicking in the review content (to allow selection)
    const reviewContent = document.getElementById('review-content-container');
    if (reviewContent && reviewContent.contains(target)) return;
    hideCommentPopover();
    // Also deactivate comment mode when clicking outside
    if (isCommentModeActive) {
      toggleCommentMode();
    }
  });
}

function setupSubmissionDraftSettings() {
  const settings = loadCitationSettings();
  citationAutoDetectEnabled = settings.autoDetect;
  citationImproveEnabled = settings.improve;
  if (citationAutoDetectToggle) {
    citationAutoDetectToggle.checked = citationAutoDetectEnabled;
    citationAutoDetectToggle.addEventListener('change', () => {
      citationAutoDetectEnabled = citationAutoDetectToggle.checked;
      saveCitationSettings();
      refreshDraftCitationHighlights();
      refreshCitationDetection(tiptapEditor?.view);
    });
  }
  if (citationImproveToggle) {
    citationImproveToggle.checked = citationImproveEnabled;
    citationImproveToggle.addEventListener('change', () => {
      citationImproveEnabled = citationImproveToggle.checked;
      saveCitationSettings();
    });
  }
  if (submissionDraftSettings) {
    submissionDraftSettings.addEventListener('click', () => {
      openSubmissionDraftSettingsModal();
    });
  }
  if (submissionDraftSettingsClose) {
    submissionDraftSettingsClose.addEventListener('click', () => {
      closeSubmissionDraftSettingsModal();
    });
  }
  if (submissionDraftSettingsOverlay) {
    submissionDraftSettingsOverlay.addEventListener('click', () => {
      closeSubmissionDraftSettingsModal();
    });
  }
  document.querySelectorAll('[data-trigger-setting]').forEach((input) => {
    const key = input.dataset.triggerSetting;
    input.checked = Boolean(editorSettings.triggers[key]);
    input.addEventListener('change', () => {
      editorSettings.triggers[key] = input.checked;
      saveEditorSettings();
      updateDraftEditorHint();
    });
  });
  updateDraftEditorHint();
  document.getElementById('citation-reset-ignored')?.addEventListener('click', () => {
    resetIgnoredCitations();
    draftCitationOverrides.clear();
    refreshDraftCitationHighlights();
    if (submissionDraftStatus) submissionDraftStatus.textContent = 'Ignored citations are highlighted again.';
  });
  if (citationClearAllButton) {
    citationClearAllButton.addEventListener('click', async () => {
      const confirmed = await confirmDialog({
        title: 'Turn all citations back into text?',
        body: 'Every citation in this draft becomes ordinary text, and verification and links are removed. You can undo this.',
        confirmLabel: 'Turn into text',
        tone: 'danger',
      });
      if (!confirmed) return;
      if (tiptapEditor && !tiptapEditor.isDestroyed) unwrapAllCitations(tiptapEditor.view);
      draftCitationCache.clear();
      draftCitationOverrides.clear();
      if (submissionDraftEditor) {
        submissionDraftEditor.querySelectorAll('.draft-block').forEach((blockElement) => {
          const text = getBlockCitationText(blockElement);
          const blockId = blockElement.dataset.blockId;
          if (!blockId || !text) return;
          const textHash = hashCitationText(text);
          const overrides = getCitationOverrides(blockId, textHash);
          const matches = citationAutoDetectEnabled
            ? getCitationMatchesForBlock(blockId, text).matches
            : [];
          overrides.ignored = new Set(matches.map((match) => createCitationKey(match)));
          overrides.added = [];
        });
      }
      refreshDraftCitationHighlights();
      if (submissionDraftStatus) {
        submissionDraftStatus.textContent = 'Citations turned back into text.';
      }
    });
  }
  document.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      submissionDraftSettingsModal &&
      !submissionDraftSettingsModal.classList.contains('hidden')
    ) {
      closeSubmissionDraftSettingsModal();
    }
  });
}

// The stored index for a block element just placed in the DOM: before the
// visible block after it, else after the one before it. Visible positions
// cannot be used directly: a section's heading is a stored child that
// Structure view shows as the section's title, not as a block.
function draftAstIndexBesideElement(parentNode, blockElement) {
  const isBlock = (element) => element?.classList?.contains('draft-block');
  let next = blockElement.nextElementSibling;
  while (next && !isBlock(next)) next = next.nextElementSibling;
  if (next) return draftAstDropIndex(parentNode, { referenceBlock: next, position: 'before' });
  let previous = blockElement.previousElementSibling;
  while (previous && !isBlock(previous)) previous = previous.previousElementSibling;
  if (previous) return draftAstDropIndex(parentNode, { referenceBlock: previous, position: 'after' });
  return parentNode?.children?.length ?? null;
}

// A section in Structure view: a block other blocks can be moved into.
function isDraftSectionElement(element) {
  return Boolean(element?.classList?.contains('draft-block--container')
    && (element.dataset.blockFamily === 'section' || element.dataset.blockType === 'section'));
}

// Where a drop lands among `parentNode`'s stored children: before or after
// the reference block, or at the end when there is none.
function draftAstDropIndex(parentNode, dropTarget) {
  const children = parentNode?.children || [];
  const referenceId = dropTarget?.referenceBlock?.dataset?.blockId;
  if (referenceId) {
    const referenceIndex = children.findIndex((child) => child.id === referenceId);
    if (referenceIndex !== -1) return dropTarget.position === 'before' ? referenceIndex : referenceIndex + 1;
  }
  return children.length;
}

function setupSubmissionDraftSidebar() {
  if (submissionSearchInput) {
    submissionSearchInput.addEventListener('input', () => {
      renderSubmissionDraftSidebar();
    });
  }
  if (submissionSearchClear) {
    submissionSearchClear.addEventListener('click', () => {
      if (submissionSearchInput) submissionSearchInput.value = '';
      renderSubmissionDraftSidebar();
    });
  }
  [submissionFilterType].forEach((control) => {
    if (!control) return;
    control.addEventListener('change', () => {
      renderSubmissionDraftSidebar();
    });
  });

  if (submissionDraftEditor) {
    const draftBody = submissionDraftEditor.closest('.draft-editor__body');
    const dropPlaceholder = document.createElement('div');
    dropPlaceholder.className = 'draft-drop-placeholder';
    let activeDropTarget = null;
    let draggingBlockId = null;
    let draggingBlockElement = null;
    let touchDragClone = null;
    let touchDragCandidate = null;
    let touchDragPayload = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let dropPreviewSizeCache = new Map();
    let dragScrollFrame = null;
    let dragPointerY = null;
    const APPEND_TARGET_BUFFER = 12;
    const DRAG_HANDLE_OFFSET = 22;
    const DRAG_HANDLE_HEIGHT = 32;
    const EDGE_SCROLL_ZONE = 72;
    const MAX_EDGE_SCROLL_SPEED = 18;

    // Track drag enter/leave depth to avoid flicker from child elements
    let dragEnterDepth = 0;

    // A block moves from its own grip (or the label tab beside it). The
    // grip is tested by the element the drag began on, not by a band
    // measured from the block's top edge: the browser reports dragstart a
    // few pixels after the press, by which time the pointer can be outside
    // any fixed band, and nested blocks' bands overlap.
    const isBlockDragHandlePoint = (block, clientY, target = null) => {
      if (!block) return false;
      const handle = target?.closest?.('.draft-block__drag-handle');
      if (handle) return handle.parentElement === block;
      if (target && target !== block) return false;
      if (!Number.isFinite(clientY)) return false;
      const rect = block.getBoundingClientRect();
      const handleTop = rect.top - DRAG_HANDLE_OFFSET;
      const handleBottom = rect.top + DRAG_HANDLE_HEIGHT - DRAG_HANDLE_OFFSET;
      return clientY >= handleTop && clientY <= handleBottom;
    };

    const clearDropPreview = () => {
      if (activeDropTarget?.containerElement) {
        activeDropTarget.containerElement.classList.remove('is-drop-preview');
      }
      if (activeDropTarget?.targetBlock) {
        activeDropTarget.targetBlock.classList.remove('is-drop-inside');
        activeDropTarget.targetBlock.classList.remove('is-drop-before');
        activeDropTarget.targetBlock.classList.remove('is-drop-after');
        activeDropTarget.targetBlock.classList.remove('is-append-target');
      }
      if (dropPlaceholder.parentElement) {
        dropPlaceholder.parentElement.removeChild(dropPlaceholder);
      }
      activeDropTarget = null;
    };

    const stopEdgeAutoScroll = () => {
      dragPointerY = null;
      if (dragScrollFrame) {
        cancelAnimationFrame(dragScrollFrame);
        dragScrollFrame = null;
      }
    };

    const stepEdgeAutoScroll = () => {
      if (dragPointerY === null) {
        dragScrollFrame = null;
        return;
      }
      const viewportHeight = window.innerHeight;
      let delta = 0;
      if (dragPointerY < EDGE_SCROLL_ZONE) {
        const factor = (EDGE_SCROLL_ZONE - dragPointerY) / EDGE_SCROLL_ZONE;
        delta = -Math.ceil(MAX_EDGE_SCROLL_SPEED * Math.max(0, factor));
      } else if (dragPointerY > viewportHeight - EDGE_SCROLL_ZONE) {
        const factor = (dragPointerY - (viewportHeight - EDGE_SCROLL_ZONE)) / EDGE_SCROLL_ZONE;
        delta = Math.ceil(MAX_EDGE_SCROLL_SPEED * Math.max(0, factor));
      }
      if (delta !== 0) {
        window.scrollBy({ top: delta, left: 0, behavior: 'auto' });
      }
      dragScrollFrame = requestAnimationFrame(stepEdgeAutoScroll);
    };

    const updateEdgeAutoScroll = (clientY) => {
      if (!Number.isFinite(clientY)) {
        stopEdgeAutoScroll();
        return;
      }
      dragPointerY = clientY;
      if (!dragScrollFrame) {
        dragScrollFrame = requestAnimationFrame(stepEdgeAutoScroll);
      }
    };

    const getDropPreviewSizeKey = (payload, dropTarget) => {
      if (!dropTarget) return '';
      const dragId = draggingBlockId || payload?.blockType || payload?.kind || 'payload';
      const parentId =
        dropTarget.position === 'inside'
          ? dropTarget.targetBlock?.dataset?.blockId || DRAFT_ROOT_BLOCK_ID
          : getDraftBlockParentId(dropTarget.referenceBlock);
      return `${dragId}:${parentId || DRAFT_ROOT_BLOCK_ID}`;
    };

    const getDropPreviewSize = (payload, dropTarget) => {
      const cacheKey = getDropPreviewSizeKey(payload, dropTarget);
      if (cacheKey && dropPreviewSizeCache.has(cacheKey)) {
        return dropPreviewSizeCache.get(cacheKey);
      }
      const containerRect = dropTarget?.containerElement?.getBoundingClientRect();
      const dragRect = draggingBlockElement?.getBoundingClientRect();
      const widthCandidate = containerRect?.width || dragRect?.width || null;
      const heightCandidate = dragRect?.height || getExpectedBlockHeight(payload);
      const size = {
        width: widthCandidate ? Math.max(0, Math.round(widthCandidate)) : null,
        height: Math.max(40, Math.round(heightCandidate)),
      };
      if (cacheKey) {
        dropPreviewSizeCache.set(cacheKey, size);
      }
      return size;
    };

    const getDragPayload = (event) => {
      const dataTransfer = event.dataTransfer;
      if (!dataTransfer) return null;
      const types = Array.from(dataTransfer.types || []);
      if (types.includes('application/x-draft-block')) {
        return {
          kind: 'existing',
          blockId: dataTransfer.getData('application/x-draft-block'),
        };
      }
      if (types.includes('application/x-block-type')) {
        return {
          kind: 'block',
          blockType: dataTransfer.getData('application/x-block-type'),
          text: dataTransfer.getData('text/plain'),
        };
      }
      if (types.includes('application/json')) {
        return {
          kind: 'data',
          raw: dataTransfer.getData('application/json'),
        };
      }
      if (types.includes('text/plain')) {
        return {
          kind: 'text',
          text: dataTransfer.getData('text/plain'),
        };
      }
      return null;
    };

    const findClosestDropBlock = (target) => {
      let current = target;
      while (current instanceof HTMLElement) {
        if (current === dropPlaceholder) {
          current = current.parentElement;
          continue;
        }
        if (current.classList.contains('draft-block')) {
          if (!current.classList.contains('is-dragging')) {
            return current;
          }
          current = current.parentElement;
          continue;
        }
        current = current.parentElement;
      }
      return null;
    };

    const getAppendTargetThreshold = (containerElement) => {
      if (!containerElement) return 0;
      const blocks = Array.from(containerElement.children).filter(
        (child) => child.classList?.contains('draft-block') && child !== draggingBlockElement,
      );
      const lastBlock = blocks[blocks.length - 1] || null;
      const containerRect = containerElement.getBoundingClientRect();
      const baseBottom = lastBlock ? lastBlock.getBoundingClientRect().bottom : containerRect.top;
      return baseBottom + 24;
    };

    const getAppendTargetState = (clientY, containerElement, targetBlock) => {
      if (!containerElement) return false;
      const threshold = getAppendTargetThreshold(containerElement);
      const wasAppending =
        activeDropTarget?.position === 'inside' &&
        activeDropTarget?.targetBlock === targetBlock &&
        activeDropTarget?.isAppendTarget;
      if (wasAppending) {
        return clientY >= threshold - APPEND_TARGET_BUFFER;
      }
      return clientY >= threshold + APPEND_TARGET_BUFFER;
    };

    const resolveDropTargetForPointer = (target, clientY) => {
      if (!submissionDraftEditor) return null;
      const targetBlock = target ? findClosestDropBlock(target) : null;

      if (targetBlock) {
        const rect = targetBlock.getBoundingClientRect();
        const offset = clientY - rect.top;
        const edgeZone = Math.min(24, rect.height / 3);
        let position = 'after';
        if (offset <= edgeZone) {
          position = 'before';
        } else if (offset >= rect.height - edgeZone) {
          position = 'after';
        } else if (targetBlock.classList.contains('draft-block--container')) {
          position = 'inside';
        }

        if (position === 'inside') {
          const containerElement = getDraftBlockChildrenContainer(targetBlock);
          const isAppendTarget = getAppendTargetState(clientY, containerElement, targetBlock);
          return {
            position,
            targetBlock,
            containerElement,
            referenceBlock: null,
            isAppendTarget,
            pointerY: clientY,
          };
        }

        return {
          position,
          targetBlock,
          containerElement: targetBlock.parentElement,
          referenceBlock: targetBlock,
          isAppendTarget: false,
          pointerY: clientY,
        };
      }

      return {
        position: 'inside',
        targetBlock: null,
        containerElement: submissionDraftEditor,
        referenceBlock: null,
        isAppendTarget: getAppendTargetState(clientY, submissionDraftEditor, null),
        pointerY: clientY,
      };
    };

    const resolveDropTarget = (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      return resolveDropTargetForPointer(target, event.clientY);
    };

    const resolveDropTargetFromPoint = (clientX, clientY) => {
      const target = document.elementFromPoint(clientX, clientY);
      if (!(target instanceof HTMLElement)) return null;
      return resolveDropTargetForPointer(target, clientY);
    };

    const getDropContainerBlock = (dropTarget) => {
      if (!dropTarget) return null;
      if (dropTarget.position === 'inside') {
        return dropTarget.targetBlock || null;
      }
      if (dropTarget.referenceBlock) {
        return dropTarget.referenceBlock.parentElement?.closest('.draft-block--container') || null;
      }
      return null;
    };

    const getPayloadBlockType = (payload) => {
      if (!payload) return null;
      if (payload.kind === 'existing') {
        return draggingBlockElement?.dataset?.blockType || null;
      }
      if (payload.kind === 'block') {
        return payload.blockType || null;
      }
      return null;
    };

    const isValidDrop = (payload, dropTarget) => {
      if (!payload || !dropTarget?.containerElement) return false;
      if (dropTarget.position === 'inside' && dropTarget.targetBlock) {
        if (!dropTarget.targetBlock.classList.contains('draft-block--container')) {
          return false;
        }
      }
      const payloadBlockType = getPayloadBlockType(payload);
      const isParticipantListBlock = payloadBlockType === 'participant-list';
      const isDataItemPayload = payload.kind === 'data' || isDataItemBlockType(payloadBlockType);
      const containerBlock = getDropContainerBlock(dropTarget);
      const containerType = containerBlock?.dataset?.blockType || null;
      const isDataContainer = isDataContainerBlockType(containerType);
      if (isDataItemPayload && !isDataContainer) {
        return false;
      }
      if (!isDataItemPayload && isDataContainer && !isParticipantListBlock) {
        return false;
      }
      if (payload.kind === 'existing' && draggingBlockElement) {
        if (dropTarget.targetBlock?.dataset?.blockId === draggingBlockId) return false;
        if (dropTarget.containerElement && draggingBlockElement.contains(dropTarget.containerElement)) {
          return false;
        }
      }
      return true;
    };

    const getExpectedBlockHeight = (payload) => {
      if (!payload) return 60;
      if (payload.kind === 'block') {
        if (payload.blockType === 'section') return 120;
        if (payload.blockType === 'data') return 120;
        if (payload.blockType === 'text') return 80;
        if (payload.blockType === 'participant' || payload.blockType === 'filing') return 64;
        if (payload.blockType === 'evidence' || payload.blockType === 'asset') return 64;
        if (payload.blockType === 'participant-list') return 96;
        if (payload.blockType === 'line-break' || payload.blockType === 'page-break') return 64;
        if (payload.blockType === 'placeholder') return 72;
      }
      if (payload.kind === 'data') return 64;
      if (payload.kind === 'text') return 80;
      return 60;
    };

    const applyDropPreview = (payload, dropTarget) => {
      if (!dropTarget) return;
      const isValid = isValidDrop(payload, dropTarget);
      dropPlaceholder.classList.toggle('is-invalid', !isValid);
      dropPlaceholder.dataset.position = dropTarget.position;
      const previewSize = getDropPreviewSize(payload, dropTarget);
      dropPlaceholder.style.height = `${previewSize.height}px`;
      if (previewSize.width) {
        const widthValue = `${previewSize.width}px`;
        dropPlaceholder.style.width = widthValue;
        dropPlaceholder.style.minWidth = widthValue;
        dropPlaceholder.style.maxWidth = widthValue;
      } else {
        dropPlaceholder.style.width = '';
        dropPlaceholder.style.minWidth = '';
        dropPlaceholder.style.maxWidth = '';
      }

      if (dropTarget.containerElement) {
        dropTarget.containerElement.classList.add('is-drop-preview');
      }
      if (dropTarget.position === 'inside' && dropTarget.targetBlock) {
        dropTarget.targetBlock.classList.add('is-drop-inside');
        dropTarget.targetBlock.classList.toggle('is-append-target', dropTarget.isAppendTarget);
      } else if (dropTarget.targetBlock) {
        dropTarget.targetBlock.classList.toggle('is-drop-before', dropTarget.position === 'before');
        dropTarget.targetBlock.classList.toggle('is-drop-after', dropTarget.position === 'after');
      }

      if (dropTarget.position === 'before' && dropTarget.referenceBlock) {
        dropTarget.referenceBlock.insertAdjacentElement('beforebegin', dropPlaceholder);
      } else if (dropTarget.position === 'after' && dropTarget.referenceBlock) {
        dropTarget.referenceBlock.insertAdjacentElement('afterend', dropPlaceholder);
      } else if (dropTarget.containerElement) {
        dropTarget.containerElement.appendChild(dropPlaceholder);
      }

      activeDropTarget = { ...dropTarget, isValid };
    };

    const getDropTargetSignature = (dropTarget) => {
      if (!dropTarget) return '';
      const targetId = dropTarget.targetBlock?.dataset?.blockId || 'root';
      const referenceId = dropTarget.referenceBlock?.dataset?.blockId || '';
      const appendFlag = dropTarget.isAppendTarget ? 'append' : 'inline';
      return `${dropTarget.position}:${targetId}:${referenceId}:${appendFlag}`;
    };

    submissionDraftEditor.addEventListener('dragenter', (event) => {
      event.preventDefault();
      dragEnterDepth += 1;
      if (dragEnterDepth === 1) {
        dropPreviewSizeCache.clear();
        if (draftBody) draftBody.classList.add('is-drop-target');
      }
    });

    submissionDraftEditor.addEventListener('dragover', (event) => {
      event.preventDefault();
      updateEdgeAutoScroll(event.clientY);
      const payload = getDragPayload(event);
      if (event.dataTransfer) {
        // Only accept valid drag payloads
        const types = event.dataTransfer.types || [];
        // A block being moved also carries its text as text/plain, so it is
        // recognised first: a 'copy' effect against the 'move' it allows
        // makes the browser refuse the drop.
        if (types.includes('application/x-draft-block')) {
          event.dataTransfer.dropEffect = 'move';
        } else if (
          types.includes('text/plain') ||
          types.includes('application/x-block-type') ||
          types.includes('application/json')
        ) {
          event.dataTransfer.dropEffect = 'copy';
        } else {
          event.dataTransfer.dropEffect = 'none';
        }
      }
      if (!payload) return;
      const dropTarget = resolveDropTarget(event);
      const nextSignature = getDropTargetSignature(dropTarget);
      const currentSignature = getDropTargetSignature(activeDropTarget);
      if (nextSignature === currentSignature) return;
      clearDropPreview();
      applyDropPreview(payload, dropTarget);
    });

    submissionDraftEditor.addEventListener('dragleave', (event) => {
      dragEnterDepth -= 1;
      if (dragEnterDepth <= 0) {
        dragEnterDepth = 0;
        if (draftBody) draftBody.classList.remove('is-drop-target');
        stopEdgeAutoScroll();
        clearDropPreview();
      }
    });

    submissionDraftEditor.addEventListener('drop', (event) => {
      event.preventDefault();
      stopEdgeAutoScroll();
      dragEnterDepth = 0;
      if (draftBody) draftBody.classList.remove('is-drop-target');

      const payload = getDragPayload(event);
      const resolvedDropTarget =
        activeDropTarget && isValidDrop(payload, activeDropTarget)
          ? activeDropTarget
          : resolveDropTargetFromPoint(event.clientX, event.clientY) || resolveDropTarget(event);
      const dropTarget = resolvedDropTarget || activeDropTarget;
      handleDraftBlockDrop(payload, dropTarget);
    });

    submissionDraftEditor.addEventListener('dragstart', (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const block = target ? target.closest('.draft-block') : null;
      if (!block || !event.dataTransfer) return;
      if (state.submissionDraftBlocksLocked) {
        event.preventDefault();
        return;
      }
      if (!isBlockDragHandlePoint(block, event.clientY, target)) {
        event.preventDefault();
        return;
      }
      if (target && target.closest('textarea, input, select, button')) {
        event.preventDefault();
        return;
      }
      const editableRegion = target.closest('.draft-block__content[contenteditable="true"]');
      if (editableRegion) {
        event.preventDefault();
        return;
      }
      draggingBlockId = block.dataset.blockId || null;
      if (isTemplatePositionLocked(draggingBlockId)) {
        event.preventDefault();
        notify.warning({ title: 'Block position locked', description: 'This block cannot be moved by template rule.' });
        return;
      }
      draggingBlockElement = block;
      dropPreviewSizeCache.clear();
      event.dataTransfer.setData('application/x-draft-block', draggingBlockId || '');
      event.dataTransfer.setData('text/plain', getBlockCitationText(block));
      event.dataTransfer.effectAllowed = 'move';
      block.classList.add('is-dragging');
    });

    submissionDraftEditor.addEventListener('dragend', () => {
      stopEdgeAutoScroll();
      if (draggingBlockElement) {
        draggingBlockElement.classList.remove('is-dragging');
      }
      dropPreviewSizeCache.clear();
      draggingBlockId = null;
      draggingBlockElement = null;
      clearDropPreview();
    });

    const handleDraftBlockDrop = (payload, dropTarget) => {
      const isValid = isValidDrop(payload, dropTarget);
      if (!payload || !isValid) {
        clearDropPreview();
        if (submissionDraftStatus) {
          submissionDraftStatus.textContent = 'Invalid drop target.';
        }
        return;
      }

      const submission = getSelectedSubmission();
      if (!submission) return;
      const ast = ensureSubmissionDraftAst(submission);
      const root = getDraftAstRoot(ast);
      const parentId =
        dropTarget.position === 'inside'
          ? dropTarget.targetBlock?.dataset?.blockId || DRAFT_ROOT_BLOCK_ID
          : getDraftBlockParentId(dropTarget.referenceBlock);
      const parentNode = parentId === DRAFT_ROOT_BLOCK_ID ? root : findDraftAstNode(root, parentId)?.node;

      // The position is found in the stored tree, by the reference block's
      // id: a section's heading is a stored child that Structure view does
      // not show as a block, so counting the visible blocks lands one place
      // early (before the heading itself).
      let insertIndex = draftAstDropIndex(parentNode, dropTarget);

      if (payload.kind === 'existing') {
        const found = findDraftAstNode(root, payload.blockId);
        if (!found?.node) return;
        const oldParent = found.parent;
        if (oldParent?.children) {
          const oldIndex = oldParent.children.findIndex((child) => child.id === payload.blockId);
          if (oldIndex !== -1) {
            oldParent.children.splice(oldIndex, 1);
            if (oldParent === parentNode && oldIndex < insertIndex) {
              insertIndex = Math.max(0, insertIndex - 1);
            }
          }
        }
        insertDraftAstNode(parentNode, found.node, insertIndex);
        if (draggingBlockElement) {
          if (dropTarget.position === 'before' && dropTarget.referenceBlock) {
            dropTarget.referenceBlock.insertAdjacentElement('beforebegin', draggingBlockElement);
          } else if (dropTarget.position === 'after' && dropTarget.referenceBlock) {
            dropTarget.referenceBlock.insertAdjacentElement('afterend', draggingBlockElement);
          } else if (dropTarget.containerElement) {
            dropTarget.containerElement.appendChild(draggingBlockElement);
          }
        }
      } else {
        let newBlock = null;
        if (payload.kind === 'block') {
          newBlock = createDraftBlockData({ type: payload.blockType || 'text', text: payload.text || '' });
        } else if (payload.kind === 'data') {
          try {
            const parsed = JSON.parse(payload.raw || '{}');
            const item = parsed?.id ? sidebarItemIndex.get(parsed.id) : null;
            if (item) {
              let type = 'participant';
              let label = 'Participant';
              if (item.group === 'filing') {
                type = 'filing';
                label = 'Filing';
              } else if (item.group === 'asset' || item.group === 'unassigned') {
                type = 'evidence';
                label = 'Evidence';
              }
              const text = item.dragText || `${item.label || label}: ${item.title || ''}`;
              newBlock = createDraftBlockData({ type, text, label });
            }
          } catch (error) {
            console.warn('Unable to parse draft drop payload.', error);
          }
        } else if (payload.kind === 'text') {
          newBlock = createDraftBlockData({ type: 'text', text: payload.text || '' });
        }

        if (newBlock) {
          insertDraftAstNode(parentNode, newBlock, insertIndex);
          const newElement = createDraftBlockElement(newBlock);
          if (dropTarget.position === 'before' && dropTarget.referenceBlock) {
            dropTarget.referenceBlock.insertAdjacentElement('beforebegin', newElement);
          } else if (dropTarget.position === 'after' && dropTarget.referenceBlock) {
            dropTarget.referenceBlock.insertAdjacentElement('afterend', newElement);
          } else {
            insertDraftBlockIntoDom(newElement, parentId, insertIndex);
          }
        }
      }

      clearDropPreview();
      updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
      commitDraftBlockEdits({ force: true });
      scheduleDraftSave();
    };

    const cleanupTouchDrag = () => {
      if (touchDragClone) {
        touchDragClone.remove();
        touchDragClone = null;
      }
      if (touchDragCandidate) {
        touchDragCandidate.classList.remove('is-dragging');
      }
      dropPreviewSizeCache.clear();
      draggingBlockElement = null;
      draggingBlockId = null;
      touchDragCandidate = null;
      touchDragPayload = null;
      state.isTouchDraggingBlock = false;
      clearDropPreview();
    };

    submissionDraftEditor.addEventListener('touchstart', (event) => {
      const touch = event.touches[0];
      if (!touch) return;
      const target = document.elementFromPoint(touch.clientX, touch.clientY);
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('textarea, input, select, button')) return;
      const block = target.closest('.draft-block');
      if (!block) return;
      if (state.submissionDraftBlocksLocked) return;
      if (target.closest('.draft-block__content[contenteditable="true"]')) return;
      if (!isBlockDragHandlePoint(block, touch.clientY, target)) return;

      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchDragCandidate = block;
      touchDragPayload = { kind: 'existing', blockId: block.dataset.blockId || '' };
      state.isTouchDraggingBlock = false;
    }, { passive: true });

    submissionDraftEditor.addEventListener('touchmove', (event) => {
      if (!touchDragCandidate || !touchDragPayload) return;
      const touch = event.touches[0];
      if (!touch) return;
      const deltaX = Math.abs(touch.clientX - touchStartX);
      const deltaY = Math.abs(touch.clientY - touchStartY);

      if (!state.isTouchDraggingBlock && (deltaX > 8 || deltaY > 8)) {
        state.isTouchDraggingBlock = true;
        draggingBlockId = touchDragCandidate.dataset.blockId || null;
        if (isTemplatePositionLocked(draggingBlockId)) {
          notify.warning({ title: 'Block position locked', description: 'This block cannot be moved by template rule.' });
          touchDragCandidate = null;
          touchDragPayload = null;
          return;
        }
        draggingBlockElement = touchDragCandidate;
        dropPreviewSizeCache.clear();
        touchDragCandidate.classList.add('is-dragging');
        touchDragClone = touchDragCandidate.cloneNode(true);
        touchDragClone.style.position = 'fixed';
        touchDragClone.style.pointerEvents = 'none';
        touchDragClone.style.zIndex = '10000';
        touchDragClone.style.opacity = '0.7';
        touchDragClone.style.left = `${touch.clientX}px`;
        touchDragClone.style.top = `${touch.clientY}px`;
        touchDragClone.style.transform = 'translate(-50%, -50%)';
        document.body.appendChild(touchDragClone);
      }

      if (state.isTouchDraggingBlock && touchDragClone) {
        event.preventDefault();
        updateEdgeAutoScroll(touch.clientY);
        touchDragClone.style.left = `${touch.clientX}px`;
        touchDragClone.style.top = `${touch.clientY}px`;
        clearDropPreview();
        const dropTarget = resolveDropTargetFromPoint(touch.clientX, touch.clientY);
        applyDropPreview(touchDragPayload, dropTarget);
      }
    }, { passive: false });

    submissionDraftEditor.addEventListener('touchend', (event) => {
      if (!touchDragCandidate || !touchDragPayload) return;
      stopEdgeAutoScroll();
      if (!state.isTouchDraggingBlock) {
        touchDragCandidate = null;
        touchDragPayload = null;
        return;
      }
      event.preventDefault();
      const touch = event.changedTouches[0];
      const dropTarget = touch ? resolveDropTargetFromPoint(touch.clientX, touch.clientY) : activeDropTarget;
      handleDraftBlockDrop(touchDragPayload, dropTarget);
      cleanupTouchDrag();
    }, { passive: false });

    submissionDraftEditor.addEventListener('touchcancel', () => {
      stopEdgeAutoScroll();
      cleanupTouchDrag();
    });

    submissionDraftEditor.draftDragApi = {
      resolveDropTargetFromPoint,
      applyDropPreview,
      handleDraftBlockDrop,
      clearDropPreview,
      getActiveDropTarget: () => activeDropTarget,
    };
  }
}

const SOURCES_PANEL_KEY = 'classact.draft.sourcesOpen';

function readSourcesPanelPreference() {
  try {
    return localStorage.getItem(SOURCES_PANEL_KEY) === 'true';
  } catch {
    return false;
  }
}

// The sources panel beside the document: closed until asked for, and
// remembered in this browser.
function setSourcesPanelOpen(open, { remember = true } = {}) {
  if (!submissionDraftSidebar) return;
  submissionDraftSidebar.classList.toggle('is-collapsed', !open);
  submissionDraftLayout?.classList.toggle('has-sources', open);
  submissionDraftSidebarToggle?.setAttribute('aria-pressed', String(open));
  if (submissionDraftSidebarToggle) {
    submissionDraftSidebarToggle.title = open ? 'Hide the sources panel' : 'Show participants, filings and evidence beside the document';
  }
  submissionDraftSidebarFloatToggle?.setAttribute('aria-expanded', String(open));
  documentRibbon?.setPanels({ sources: open });
  if (open) closeDraftDrawers(submissionDraftSidebar);
  if (remember) {
    try {
      localStorage.setItem(SOURCES_PANEL_KEY, String(open));
    } catch {
      // Not remembered; the panel still opens.
    }
  }
}

// The editor's messages (saving, saved, what a command needs) are written to
// #submission-draft-status, under the editor and often out of sight. They
// are shown where the eye is too: the status bar in Document view, the
// ribbon's tab row in Structure view. The save state stays; a failure
// stays until the next message; other notes fade after a few seconds.
function setupEditorMessages() {
  const slots = ['[data-document-message]', '[data-ribbon-message]'].map((selector) => document.querySelector(selector)).filter(Boolean);
  if (!submissionDraftStatus || !slots.length) return;
  let saveState = '';
  let timer = 0;
  const show = (text, tone) => slots.forEach((slot) => {
    slot.textContent = text;
    slot.dataset.tone = tone;
    slot.hidden = !text;
  });
  new MutationObserver(() => {
    const text = submissionDraftStatus.textContent.trim();
    if (!text) return;
    const failed = /not saved|blocked|failed|cannot|could not|invalid/i.test(text);
    const saving = !failed && /^(saving|draft saved|draft changes saved|draft is ready)/i.test(text);
    if (saving) saveState = /^saving/i.test(text) ? 'Saving…' : 'Saved';
    window.clearTimeout(timer);
    show(saving ? saveState : text, failed ? 'error' : saving ? 'save' : 'info');
    if (!failed && !saving) timer = window.setTimeout(() => show(saveState, 'save'), 6000);
  }).observe(submissionDraftStatus, { childList: true, characterData: true, subtree: true });
}

// Document view fills the window under the editor bar; the bar's height
// changes as it wraps.
function setupDraftBarMeasure() {
  const bar = document.getElementById('submission-status-panel');
  const view = document.getElementById('submission-draft');
  if (!bar || !view || typeof ResizeObserver === 'undefined') return;
  // Drawers open below the editor bar while it is on screen, so its buttons
  // stay in reach, and under the app bar once it has scrolled away.
  let frame = 0;
  const placeDrawers = () => {
    frame = 0;
    if (!bar.offsetHeight) return;
    view.style.setProperty('--draft-drawer-top', `${Math.max(0, Math.round(bar.getBoundingClientRect().bottom))}px`);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(placeDrawers); };
  new ResizeObserver(() => {
    if (bar.offsetHeight) view.style.setProperty('--draft-bar-height', `${bar.offsetHeight}px`);
    schedule();
  }).observe(bar);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
}

function setupSubmissionDraftSidebarToggle() {
  if (!submissionDraftSidebar) return;
  submissionDraftSidebarToggle?.addEventListener('click', () => {
    if (state.submissionDraftSidebarsHidden) {
      setDraftFocusMode(false);
      setSourcesPanelOpen(true);
      return;
    }
    setSourcesPanelOpen(submissionDraftSidebar.classList.contains('is-collapsed'));
  });
  submissionDraftSidebarFloatToggle?.addEventListener('click', () => {
    setSourcesPanelOpen(false);
    submissionDraftSidebarToggle?.focus();
  });
}

function setupSubmissionDraftConfigSidebarToggle() {
  if (!submissionDraftConfig || !submissionDraftConfigFloatToggle) return;
  // ✕ closes the configuration for this block; selecting another block
  // opens it again.
  submissionDraftConfigFloatToggle.addEventListener('click', () => {
    draftConfigClosedFor = selectedDraftBlockId;
    updateDraftRightSidebarVisibility();
  });
}

function hasDraftBlockSelection() {
  return Boolean(selectedDraftBlockId && selectedDraftBlockId !== DRAFT_ROOT_BLOCK_ID);
}

function shouldShowDraftConfigSidebar() {
  return state.submissionDraftView === 'block' && hasDraftBlockSelection() && draftConfigClosedFor !== selectedDraftBlockId;
}

function shouldShowDraftTreeSidebar() {
  return Boolean(state.submissionTreeSidebarEnabled) && !shouldShowDraftConfigSidebar();
}

// Turns the Outline on or off (the bar's Outline button, View → Outline,
// and the ✕ in the panel all come here).
function setDraftOutlineEnabled(enabled) {
  if (state.submissionDraftSidebarsHidden && enabled) setDraftFocusMode(false);
  state.submissionTreeSidebarEnabled = enabled;
  if (enabled) renderSubmissionDraftTree(getSelectedSubmission());
  // Asking for the Outline brings it forward over a block's configuration.
  if (enabled && hasDraftBlockSelection()) draftConfigClosedFor = selectedDraftBlockId;
  updateDraftTreeSidebarToggleButton();
  updateDraftRightSidebarVisibility();
}

function updateDraftTreeSidebarToggleButton() {
  if (!submissionDraftTreeSidebarToggle) return;
  const enabled = state.submissionTreeSidebarEnabled;
  submissionDraftTreeSidebarToggle.title = enabled ? 'Hide the document outline' : 'Show the document outline';
  submissionDraftTreeSidebarToggle.setAttribute('aria-pressed', String(enabled));
  submissionDraftLayout?.classList.toggle('has-outline', enabled);
  documentRibbon?.setStructureSidebar(enabled);
}

function updateDraftRightSidebarVisibility() {
  const showConfig = shouldShowDraftConfigSidebar();
  const showTree = shouldShowDraftTreeSidebar();
  submissionDraftConfig?.classList.toggle('hidden', !showConfig);
  submissionDraftConfig?.classList.remove('is-collapsed');
  submissionDraftTreeSidebar?.classList.toggle('hidden', !showTree);
  submissionDraftTreeSidebar?.classList.remove('is-collapsed');
  if ((showConfig || showTree) && !state.submissionDraftSidebarsHidden) {
    closeDraftDrawers(showConfig ? submissionDraftConfig : submissionDraftTreeSidebar);
  }
}

function setupSubmissionDraftTreeSidebarToggle() {
  if (!submissionDraftTreeSidebarToggle) return;
  // On but out of sight (behind a block's configuration, or in Focus),
  // Outline brings it forward rather than switching it off unseen.
  submissionDraftTreeSidebarToggle.addEventListener('click', () => {
    const seen = shouldShowDraftTreeSidebar() && !state.submissionDraftSidebarsHidden;
    setDraftOutlineEnabled(!seen);
  });
  submissionDraftTreeSidebarFloatToggle?.addEventListener('click', () => {
    setDraftOutlineEnabled(false);
    submissionDraftTreeSidebarToggle.focus({ preventScroll: true });
  });
  setupDraftDrawers();
  updateDraftTreeSidebarToggleButton();
  updateDraftRightSidebarVisibility();
}

// On a window too narrow to dock them, the panels are drawers over the
// page, one at a time: Esc or a click on the page puts them away.
const DRAFT_DOCK_QUERY = '(min-width: 1000px)';
const DRAFT_PANEL_BUTTONS = '.draft-bar__toggle, [data-ribbon-action="sources"], [data-ribbon-action="structure"], [data-ribbon-action="focus"]';
const DRAFT_KEEP_SELECTION_SELECTOR = `.draft-editor, #submission-draft-config, #submission-draft-sidebar, #submission-draft-tree-sidebar, ${DRAFT_PANEL_BUTTONS}`;

// Closes every drawer but `except`; does nothing where the panels dock.
function closeDraftDrawers(except = null) {
  if (window.matchMedia(DRAFT_DOCK_QUERY).matches) return false;
  let closed = false;
  if (submissionDraftSidebar && submissionDraftSidebar !== except && !submissionDraftSidebar.classList.contains('is-collapsed')) {
    setSourcesPanelOpen(false);
    closed = true;
  }
  if (submissionDraftTreeSidebar && submissionDraftTreeSidebar !== except && !submissionDraftTreeSidebar.classList.contains('hidden')) {
    setDraftOutlineEnabled(false);
    closed = true;
  }
  if (submissionDraftConfig && submissionDraftConfig !== except && !submissionDraftConfig.classList.contains('hidden')) {
    draftConfigClosedFor = selectedDraftBlockId;
    updateDraftRightSidebarVisibility();
    closed = true;
  }
  return closed;
}

function setupDraftDrawers() {
  const closeDrawers = () => closeDraftDrawers();
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // A dialog or menu takes its own Esc first.
    if (event.target.closest?.('dialog, [role="dialog"], [popover], .modal:not(.hidden)')) return;
    if (closeDrawers()) event.preventDefault();
  });
  document.getElementById('submission-draft-layout')?.addEventListener('pointerdown', (event) => {
    // The ribbon's own panel buttons toggle the panels themselves.
    const keep = event.target.closest(`#submission-draft-sidebar, #submission-draft-tree-sidebar, #submission-draft-config, ${DRAFT_PANEL_BUTTONS}`);
    if (!keep) closeDrawers();
  });
}

// Focus: every panel out of the way, the document alone. Choosing a panel
// again leaves focus.
function setDraftFocusMode(isHidden) {
  if (!submissionDraftLayout) return;
  state.submissionDraftSidebarsHidden = isHidden;
  submissionDraftLayout.classList.toggle('is-sidebars-hidden', isHidden);
  submissionDraftConfig?.classList.toggle('is-temporarily-hidden', isHidden);
  submissionDraftTreeSidebar?.classList.toggle('is-temporarily-hidden', isHidden);
  if (submissionDraftSidebarsToggle) {
    submissionDraftSidebarsToggle.setAttribute('aria-pressed', String(isHidden));
    submissionDraftSidebarsToggle.title = isHidden ? 'Show the panels again' : 'Focus: hide every panel';
  }
  documentRibbon?.setPanels({ focus: isHidden });
}

function setupSubmissionDraftDistractionToggles() {
  if (!submissionDraftLayout) return;

  const setBlocksLocked = (isLocked) => {
    state.submissionDraftBlocksLocked = isLocked;
    if (submissionDraftEditor) {
      submissionDraftEditor.classList.toggle('is-blocks-locked', isLocked);
    }
    if (submissionDraftBlocksLockToggle) {
      const label = submissionDraftBlocksLockToggle.querySelector('.rb__label') || submissionDraftBlocksLockToggle;
      label.textContent = isLocked ? 'Unlock blocks' : 'Lock blocks';
      submissionDraftBlocksLockToggle.setAttribute('aria-pressed', String(isLocked));
    }
  };

  if (submissionDraftSidebarsToggle) {
    submissionDraftSidebarsToggle.addEventListener('click', () => {
      setDraftFocusMode(!state.submissionDraftSidebarsHidden);
    });
  }

  if (submissionDraftBlocksLockToggle) {
    submissionDraftBlocksLockToggle.addEventListener('click', () => {
      setBlocksLocked(!state.submissionDraftBlocksLocked);
    });
  }

  setDraftFocusMode(state.submissionDraftSidebarsHidden);
  setBlocksLocked(state.submissionDraftBlocksLocked);
}

function setupSubmissionDraftInsertionTabs() {
  if (!submissionSidebarTabButtons.length || !submissionSidebarPanels.length) return;
  submissionSidebarTabButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.dataset.sidebarTab;
      if (!tab) return;
      state.submissionInsertionTab = tab;
      updateSubmissionDraftInsertionTabs();
    });
  });
  updateSubmissionDraftInsertionTabs();

  const handleTreeClick = (event) => {
    const target = event.target instanceof HTMLElement ? event.target.closest('[data-draft-tree-id]') : null;
    if (!target) return;
    const blockId = target.dataset.draftTreeId;
    if (!blockId) return;
    if (blockId === DRAFT_ROOT_BLOCK_ID) {
      clearDraftBlockSelection();
      selectedDraftBlockId = DRAFT_ROOT_BLOCK_ID;
      submissionDraftEditor?.classList.add('is-selected');
      updateDraftConfigSidebar();
      renderSubmissionDraftTree(getSelectedSubmission());
      return;
    }
    selectDraftBlockById(blockId);
    if (state.submissionDraftView !== 'block' && revealDocumentNode(blockId)) closeDraftDrawers();
  };

  if (submissionDraftTree) {
    submissionDraftTree.addEventListener('click', handleTreeClick);
  }
  if (submissionDraftTreeSidebarList) {
    submissionDraftTreeSidebarList.addEventListener('click', handleTreeClick);
  }

  // Editing a field in Structure view writes straight into the document.
  // (handleBlockInteraction ignores clicks inside .draft-fields, so opening
  // an input does not also select the block and re-render it mid-edit.)
  if (submissionDraftEditor) {
    submissionDraftEditor.addEventListener('change', (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const fieldId = target?.dataset?.draftFieldId;
      if (fieldId) applyDraftFieldValue(fieldId, target.value);
    });
  }

  // Setup drag handlers for block chips (structural blocks in sidebar)
  setupBlockChipDragHandlers();
}

function attachSidebarTouchDrag(element, buildPayload) {
  if (!element) return;
  let touchStartY = 0;
  let touchStartX = 0;
  let isDragging = false;
  let draggedClone = null;
  let dragPayload = null;

  const getDragApi = () => submissionDraftEditor?.draftDragApi;

  const cleanupDrag = () => {
    element.classList.remove('is-dragging');
    if (draggedClone) {
      draggedClone.remove();
      draggedClone = null;
    }
    dragPayload = null;
    isDragging = false;
    state.isTouchDraggingBlock = false;
    getDragApi()?.clearDropPreview();
  };

  element.addEventListener(
    'touchstart',
    (event) => {
      const touch = event.touches[0];
      if (!touch) return;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      isDragging = false;
      dragPayload = null;
    },
    { passive: true },
  );

  element.addEventListener(
    'touchmove',
    (event) => {
      const touch = event.touches[0];
      if (!touch) return;
      const deltaX = Math.abs(touch.clientX - touchStartX);
      const deltaY = Math.abs(touch.clientY - touchStartY);

      if (!isDragging && (deltaX > 10 || deltaY > 10)) {
        const dragApi = getDragApi();
        if (!dragApi) return;
        isDragging = true;
        state.isTouchDraggingBlock = true;
        dragPayload = buildPayload();
        element.classList.add('is-dragging');

        draggedClone = element.cloneNode(true);
        draggedClone.style.position = 'fixed';
        draggedClone.style.pointerEvents = 'none';
        draggedClone.style.zIndex = '10000';
        draggedClone.style.opacity = '0.7';
        draggedClone.style.left = `${touch.clientX}px`;
        draggedClone.style.top = `${touch.clientY}px`;
        draggedClone.style.transform = 'translate(-50%, -50%)';
        document.body.appendChild(draggedClone);
      }

      if (isDragging && draggedClone) {
        event.preventDefault();
        draggedClone.style.left = `${touch.clientX}px`;
        draggedClone.style.top = `${touch.clientY}px`;
        const dragApi = getDragApi();
        if (!dragApi || !dragPayload) return;
        dragApi.clearDropPreview();
        const dropTarget = dragApi.resolveDropTargetFromPoint(touch.clientX, touch.clientY);
        dragApi.applyDropPreview(dragPayload, dropTarget || dragApi.getActiveDropTarget?.());
      }
    },
    { passive: false },
  );

  element.addEventListener(
    'touchend',
    (event) => {
      if (!isDragging) {
        cleanupDrag();
        return;
      }
      event.preventDefault();
      const touch = event.changedTouches[0];
      const dragApi = getDragApi();
      if (dragApi && dragPayload) {
        const dropTarget = touch
          ? dragApi.resolveDropTargetFromPoint(touch.clientX, touch.clientY)
          : dragApi.getActiveDropTarget?.();
        dragApi.handleDraftBlockDrop(dragPayload, dropTarget);
      }
      cleanupDrag();
    },
    { passive: false },
  );

  element.addEventListener('touchcancel', () => {
    cleanupDrag();
  });
}

/**
 * Sets up drag handlers for sidebar block chips.
 *
 * Block types and their drag payloads:
 *   - Section: Creates a heading block
 *   - Text block: Creates a paragraph block
 *   - Line break: Inserts a line divider and spacing
 *   - Page break: Forces the next block onto a new page
 *   - Placeholder: Inserts [PLACEHOLDER] marker
 *   - Participant list: Inserts a list of active campaign participants
 *
 * Dragging from sidebar inserts a COPY - sidebar items remain unchanged.
 */
function setupBlockChipDragHandlers() {
  const blockChips = document.querySelectorAll('.draft-block-chip');

  blockChips.forEach((chip) => {
    // Determine block type from dataset or class
    const blockType =
      chip.dataset.blockType ||
      (chip.classList.contains('draft-block-chip--section')
        ? 'section'
        : chip.classList.contains('draft-block-chip--text')
          ? 'text'
          : 'text');
    const dragText = chip.dataset.dragText || (blockType === 'section' ? 'Section Title' : 'Start typing...');

    chip.addEventListener('dragstart', (event) => {
      if (!event.dataTransfer) return;

      // Set drag data - text/plain for insertion into editor
      event.dataTransfer.setData('text/plain', dragText);
      event.dataTransfer.setData('application/x-block-type', blockType);
      event.dataTransfer.effectAllowed = 'copy';

      // Visual feedback
      chip.classList.add('is-dragging');
    });

    chip.addEventListener('dragend', () => {
      chip.classList.remove('is-dragging');
    });

    attachSidebarTouchDrag(chip, () => ({
      kind: 'block',
      blockType,
      text: dragText,
    }));
  });
}

function setupSubmissionTypeField() {
  if (!submissionFormTypeInput) return;
  submissionFormTypeInput.innerHTML = SUBMISSION_TYPE_OPTIONS.map((option) => {
    const value = escapeHtml(option);
    return `<option value="${value}">${value}</option>`;
  }).join('');

  const updateCustomTypeVisibility = () => {
    const isOther = submissionFormTypeInput.value === 'Other';
    if (!submissionFormCustomTypeLabel) return;
    submissionFormCustomTypeLabel.classList.toggle('hidden', !isOther);
    const input = submissionFormCustomTypeLabel.querySelector('input[name="submissionTypeCustom"]');
    if (input) {
      input.required = isOther;
      if (!isOther) input.value = '';
    }
    updateSubmissionTemplateField();
  };

  submissionFormTypeInput.addEventListener('change', updateCustomTypeVisibility);
  submissionFormCustomTypeLabel?.querySelector('input')?.addEventListener('input', updateSubmissionTemplateField);
  updateCustomTypeVisibility();
}

function updateSubmissionTemplateField() {
  if (!submissionFormTemplateInput || !submissionFormTypeInput) return;
  const selectedType = submissionFormTypeInput.value;
  const customType = submissionFormCustomTypeLabel?.querySelector('input')?.value.trim();
  const type = selectedType === 'Other' ? customType : selectedType;
  const templates = getSubmissionTemplatesForType(type);
  const previous = submissionFormTemplateInput.value;
  submissionFormTemplateInput.innerHTML = [
    `<option value="">${isStrictModeEnabled() ? 'Select an approved template' : 'Blank document'}</option>`,
    ...templates.map((template) => `<option value="${escapeHtml(template.id)}">${escapeHtml(template.name)}${template.isDefault ? ' (default)' : ''}</option>`),
  ].join('');
  const defaultTemplate = templates.find((template) => template.isDefault);
  submissionFormTemplateInput.value = templates.some((template) => template.id === previous)
    ? previous
    : defaultTemplate?.id || '';
  submissionFormTemplateInput.required = isStrictModeEnabled();
}

function getDraftTreeNodeLabel(node, index) {
  if (!node) return `Block ${index}`;
  if (node.type === 'root') return 'Document Root';
  const descriptor = describeDraftBlock(node);
  if (descriptor.family) return descriptor.title || descriptor.label;
  if (node.type === 'section') return `Section ${index}`;
  if (node.type === 'data') return `Data block ${index}`;
  if (node.type === 'text') {
    // A heading round-trips through the legacy AST as type 'text' with its
    // level preserved only in `tag` ('h2', 'h3', ...) — see
    // lib/tiptap-document.js's tiptapNodeToAst (`attrsToLegacy`). Reading it
    // here is the difference between the tree showing "Heading 2" and
    // showing every heading as an indistinguishable "Text block".
    const headingLevel = /^h([1-6])$/.exec(node.tag || '')?.[1];
    return headingLevel ? `Heading ${headingLevel}` : `Text block ${index}`;
  }
  // A legalStructure node's real label (e.g. "Case caption", "Signature
  // block") already survives the AST round-trip as `title` (set from
  // LEGAL_STRUCTURE_TYPES when the node was built — see
  // lib/tiptap-document.js's tiptapNodeToAst) — falling back to the generic
  // numbered label only if that's somehow missing.
  // The structured filing nodes carry a real name of their own -- "Case
  // Caption", not "Caption block 3" -- keyed off the tiptap node type the
  // legacy AST type maps to.
  const structuredLabel = STRUCTURED_NODE_LABELS[LEGACY_STRUCTURED_SECTION_TYPES[node.type]];
  if (structuredLabel) return structuredLabel;
  if (node.type === 'legal-structure') return node.title || `Legal structure ${index}`;
  if (node.type === 'line-break') return `Line break ${index}`;
  if (node.type === 'page-break') return `Page break ${index}`;
  if (node.type === 'placeholder') return `Placeholder ${index}`;
  if (node.type === 'participant-list') return `Participant list ${index}`;
  return `${humanize(node.type || 'block')} ${index}`;
}

// Human names for the structured filing nodes, used as the structure
// view's card headings. Keyed by tiptap node type, since the structure view
// reads the authoritative ProseMirror document rather than the legacy AST
// (a field lives inside its paragraph's inline content, which the AST
// flattens into an html string -- there are no field nodes to walk there).
const STRUCTURED_NODE_LABELS = Object.freeze({
  courtHeading: 'Court Heading',
  captionBlock: 'Case Caption',
  attorneyBlock: 'Attorney / Filer',
  representationLine: 'Representation',
  closingBlock: 'Closing',
  signatureBlock: 'Signature',
  approvalBlock: 'Approval',
  titleBlock: 'Title',
  certificateBlock: 'Certificate',
  orderBlock: 'Proposed Order',
});

const STRUCTURAL_ELEMENT_LABELS = Object.freeze({
  'caption-brace': 'Caption brace',
  'caption-rule': 'Caption boundary rule',
  'signature-rule': 'Signature line',
});

// Walks a structured node in document order, flattening it into the parts
// the structure view shows: editable fields (a field group -- one value
// printed over several source lines -- merged into one input), and the
// read-only template text and drawn furniture between them.
function collectStructuredNodeParts(node) {
  return collectFieldParts(node, { structuralLabels: STRUCTURAL_ELEMENT_LABELS });
}

function buildStructuredFieldRows(node) {
  const parts = collectStructuredNodeParts(node);
  if (!parts.length) return '';
  const rows = parts.map((part) => {
    if (part.kind === 'text') {
      return `<div class="draft-fields__row draft-fields__row--text"><span class="draft-fields__static">${escapeHtml(part.text)}</span></div>`;
    }
    if (part.kind === 'structural') {
      return `<div class="draft-fields__row draft-fields__row--structural"><span class="draft-fields__static">${escapeHtml(part.label)}</span></div>`;
    }
    const inputId = `draft-field-${escapeHtml(part.id)}`;
    // A grouped field carries every member's id, so an edit can be split
    // back across the rows the value is printed on.
    const idAttribute = `data-draft-field-id="${escapeHtml(part.ids.join(' '))}"`;
    const rows = Math.max(2, part.values.length);
    const control = part.options
      ? `<select id="${inputId}" class="draft-fields__input" ${idAttribute}>${
        part.options.map((option) => `<option value="${escapeHtml(option)}"${
          option.toLowerCase() === part.value.trim().toLowerCase() ? ' selected' : ''
        }>${escapeHtml(option)}</option>`).join('')
      }</select>`
      : (part.fieldType === 'multiline'
        ? `<textarea id="${inputId}" class="draft-fields__input" rows="${rows}" ${idAttribute}>${escapeHtml(part.value)}</textarea>`
        : `<input id="${inputId}" class="draft-fields__input" type="text" value="${escapeHtml(part.value)}" ${idAttribute} />`);
    return `
      <div class="draft-fields__row draft-fields__row--field">
        <label class="draft-fields__label" for="${inputId}">${escapeHtml(part.label)}</label>
        ${control}
      </div>`;
  });
  return `<div class="draft-fields">${rows.join('')}</div>`;
}

function buildDraftTreeMarkup(nodes, level = 1) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (!list.length) return '';
  return list
    .map((node, idx) => {
      const position = idx + 1;
      const label = getDraftTreeNodeLabel(node, position);
      const blockId = escapeHtml(node?.id || '');
      const isSelected = selectedDraftBlockId && node?.id === selectedDraftBlockId;
      const childMarkup = buildDraftTreeMarkup(visibleDraftChildren(node), level + 1);
      return `
        <li class="draft-tree__item" role="treeitem" aria-level="${level}">
          <button
            type="button"
            class="draft-tree__node${isSelected ? ' is-selected' : ''}"
            data-draft-tree-id="${blockId}"
          >
            <span class="draft-tree__type" data-block-family="${escapeHtml(describeDraftBlock(node).family || 'other')}">${escapeHtml(describeDraftBlock(node).label || humanize(node?.type || 'block'))}</span>
            <span class="draft-tree__label">${escapeHtml(label)}</span>
          </button>
          ${childMarkup ? `<ul class="draft-tree" role="group">${childMarkup}</ul>` : ''}
        </li>
      `;
    })
    .join('');
}

// Indexes every structured filing node in the authoritative ProseMirror
// document by its block id, so the AST-driven tree can hand each one to the
// field renderer. The AST cannot serve this itself: it flattens a
// paragraph's inline content (fields included) into an html string.
function collectStructuredNodesById(documentJson) {
  const found = new Map();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (STRUCTURED_NODE_LABELS[node.type] && node.attrs?.id) found.set(node.attrs.id, node);
    (node.content || []).forEach(walk);
  };
  (documentJson?.content || []).forEach(walk);
  return found;
}

// Writes a structure-view field edit back into the document. The field's
// wrapper node is preserved and only its text is replaced, so clearing a
// field empties it rather than destroying the slot -- the slot is what the
// structure view is showing an input for in the first place.
function applyDraftFieldValue(fieldIds, value) {
  if (!tiptapEditor || !fieldIds) return;
  const ids = String(fieldIds).split(/\s+/).filter(Boolean);
  if (!ids.length) return;
  const { state } = tiptapEditor;
  const targets = new Map();
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'documentField' && ids.includes(node.attrs?.id)) targets.set(node.attrs.id, { node, pos });
    return true;
  });
  // A grouped field's value is split back across its rows, one line each;
  // extra lines stay with the last row. Members are replaced from the end of
  // the document backwards so earlier positions stay valid.
  const members = ids.map((id) => targets.get(id)).filter(Boolean);
  if (!members.length) return;
  const parts = distributeGroupValue(members.length, value);
  const transaction = state.tr;
  members
    .map((target, index) => ({ ...target, text: parts[index] ?? '' }))
    .sort((a, b) => b.pos - a.pos)
    .forEach(({ node, pos, text }) => {
      // A multi-line value keeps its breaks as hardBreak nodes, matching how
      // the importer built it -- a raw "\n" inside a text node is not valid
      // inline content and would be dropped.
      const content = String(text)
        .split('\n')
        .flatMap((line, index) => [
          ...(index ? [state.schema.nodes.hardBreak.create()] : []),
          ...(line ? [state.schema.text(line)] : []),
        ]);
      transaction.replaceWith(pos + 1, pos + node.nodeSize - 1, content);
    });
  tiptapEditor.view.dispatch(transaction);
  persistTiptapDocument(tiptapEditor);
}

function selectDraftBlockById(blockId) {
  if (!submissionDraftEditor || !blockId) return;
  const blockElement = submissionDraftEditor.querySelector(`.draft-block[data-block-id="${CSS.escape(blockId)}"]`);
  clearDraftBlockSelection();
  selectedDraftBlockId = blockId;
  if (blockElement) {
    blockElement.classList.add('is-selected');
    blockElement.setAttribute('tabindex', '0');
    if (state.submissionDraftView === 'block') {
      blockElement.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      blockElement.focus();
    }
  }
  updateDraftConfigSidebar();
  renderSubmissionDraftTree(getSelectedSubmission());
}

// Document view: puts the caret at the start of a part of the document (by
// its block id) and brings it into view.
function revealDocumentNode(blockId) {
  if (!tiptapEditor || tiptapEditor.isDestroyed || !blockId) return false;
  const { view } = tiptapEditor;
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.attrs?.id === blockId) {
      found = { pos, atom: node.isAtom };
      return false;
    }
    return true;
  });
  if (!found) return false;
  view.dispatch(view.state.tr.setSelection(selectionForItem(view.state.doc, found)).scrollIntoView());
  view.focus();
  const dom = view.nodeDOM(found.pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'center' });
  return true;
}

function renderSubmissionDraftTree(submission) {
  const treeElements = [submissionDraftTree, submissionDraftTreeSidebarList].filter(Boolean);
  if (!treeElements.length) return;
  if (!submission) {
    treeElements.forEach((element) => {
      element.innerHTML = '<li class="meta">No draft selected.</li>';
    });
    return;
  }
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  if (!root) {
    treeElements.forEach((element) => {
      element.innerHTML = '<li class="meta">Draft structure is empty.</li>';
    });
    return;
  }
  const rootSelected = selectedDraftBlockId === DRAFT_ROOT_BLOCK_ID;
  const childMarkup = buildDraftTreeMarkup(root.children || [], 2);
  const markup = `
    <li class="draft-tree__item" role="treeitem" aria-level="1">
      <button type="button" class="draft-tree__node${rootSelected ? ' is-selected' : ''}" data-draft-tree-id="${DRAFT_ROOT_BLOCK_ID}">
        <span class="draft-tree__type">Root</span>
        <span class="draft-tree__label">Document Root</span>
      </button>
      ${childMarkup ? `<ul class="draft-tree" role="group">${childMarkup}</ul>` : ''}
    </li>
  `;
  treeElements.forEach((element) => {
    element.innerHTML = markup;
  });
}

function updateSubmissionDraftInsertionTabs() {
  if (!submissionSidebarTabButtons.length || !submissionSidebarPanels.length) return;
  const hasActiveTab = Array.from(submissionSidebarTabButtons).some(
    (button) => button.dataset.sidebarTab === state.submissionInsertionTab,
  );
  if (!hasActiveTab) {
    state.submissionInsertionTab = 'data';
  }
  submissionSidebarTabButtons.forEach((button) => {
    const isActive = button.dataset.sidebarTab === state.submissionInsertionTab;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-selected', String(isActive));
  });
  submissionSidebarPanels.forEach((panel) => {
    const isActive = panel.dataset.sidebarPanel === state.submissionInsertionTab;
    panel.classList.toggle('is-hidden', !isActive);
  });
}

function setupSubmissionDraftViewToggle() {
  if (!submissionDraftViewButtons.length || !submissionDraftPanels.length) return;
  document.getElementById('submission-draft-detect-sections')?.addEventListener('click', () => detectDraftSections());
  submissionDraftViewButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const view = button.dataset.draftView;
      // Choosing the view already showing changes nothing: reconciling the
      // Document view copy into the blocks would undo Structure edits.
      if (!view || view === state.submissionDraftView) return;
      flushPendingDraftEdits('view-switch');
      if (view === 'block') reconcileTiptapIntoBlockView();
      state.submissionDraftView = view;
      updateSubmissionDraftView();
    });
  });
  updateSubmissionDraftView();
}

function setupSubmissionDraftCitations() {
  if (submissionDraftCitationsToggle) {
    submissionDraftCitationsToggle.addEventListener('click', () => {
      citationHighlightsEnabled = !citationHighlightsEnabled;
      submissionDraftCitationsToggle.classList.toggle('is-active', citationHighlightsEnabled);
      submissionDraftCitationsToggle.setAttribute('aria-pressed', String(citationHighlightsEnabled));
      // Citations inserted as citation nodes lose their highlight too, not
      // just the citations found in plain text.
      submissionDocumentEditor?.classList.toggle('is-citations-plain', !citationHighlightsEnabled);
      refreshDraftCitationHighlights();
      refreshCitationDetection(tiptapEditor?.view);
      if (citationHighlightsEnabled && !citationAutoDetectEnabled && submissionDraftStatus) {
        submissionDraftStatus.textContent = 'Finding citations in the text is off in Editor settings.';
      }
    });
  }
  if (submissionDraftCitationsManual) {
    submissionDraftCitationsManual.addEventListener('mousedown', (event) => event.preventDefault());
    submissionDraftCitationsManual.addEventListener('click', () => {
      if (isDocumentViewActive()) markSelectionAsCitation();
      else addManualCitationHighlight();
    });
  }
  if (submissionDraftEditor) {
    submissionDraftEditor.addEventListener('click', (event) => {
      const target = event.target instanceof HTMLElement ? event.target.closest('.citation-highlight') : null;
      if (!target || !event.altKey) return;
      const blockElement = target.closest('.draft-block');
      if (!blockElement) return;
      const text = getBlockCitationText(blockElement);
      const blockId = blockElement.dataset.blockId;
      if (!blockId) return;
      const textHash = hashCitationText(text);
      const overrides = getCitationOverrides(blockId, textHash);
      const key = target.dataset.citationKey;
      if (!key) return;
      if (target.dataset.citationManual === 'true') {
        overrides.added = overrides.added.filter((entry) => entry.key !== key);
        if (submissionDraftStatus) {
          submissionDraftStatus.textContent = 'Manual citation highlight removed.';
        }
      } else {
        if (overrides.ignored.has(key)) {
          overrides.ignored.delete(key);
          if (submissionDraftStatus) {
            submissionDraftStatus.textContent = 'Citation highlight restored.';
          }
        } else {
          overrides.ignored.add(key);
          if (submissionDraftStatus) {
            submissionDraftStatus.textContent = 'Citation highlight ignored.';
          }
        }
      }
      refreshDraftCitationHighlights();
    });
  }
}

// Document view: the selected text becomes a citation node, typed by what
// the detector reads it as.
function markSelectionAsCitation() {
  const { state: editorState } = tiptapEditor;
  const { from, to, $from, $to } = editorState.selection;
  const text = editorState.doc.textBetween(from, to, ' ').replace(/\s+/g, ' ').trim();
  if (!text || $from.parent !== $to.parent) {
    if (submissionDraftStatus) submissionDraftStatus.textContent = 'Select the citation text within one paragraph first.';
    return;
  }
  const citationType = citationTypeFor(detectCitations(text)[0]);
  tiptapEditor.chain().focus().insertContentAt({ from, to }, {
    type: 'legalCitation',
    attrs: { text, citationType, verified: false, source: 'manual' },
  }).run();
  if (submissionDraftStatus) submissionDraftStatus.textContent = 'Marked as a citation. Click it to verify or edit it.';
}

function isRangeInDraftEditor(range) {
  if (!submissionDraftEditor || !range) return false;
  const container = range.commonAncestorContainer?.nodeType === Node.ELEMENT_NODE
    ? range.commonAncestorContainer
    : range.commonAncestorContainer?.parentElement;
  return Boolean(container && submissionDraftEditor.contains(container));
}

function cacheDraftSelectionRange() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!isRangeInDraftEditor(range)) return null;
  draftSelectionRange = range.cloneRange();
  return draftSelectionRange;
}

function getActiveDraftSelectionRange() {
  return cacheDraftSelectionRange() || draftSelectionRange;
}

function restoreDraftSelectionRange(range) {
  if (!range) return false;
  const selection = window.getSelection();
  if (!selection) return false;
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function getDraftEditableRegionFromRange(range) {
  if (!range) return null;
  const startContainer = range.startContainer?.nodeType === Node.ELEMENT_NODE
    ? range.startContainer
    : range.startContainer?.parentElement;
  return startContainer?.closest('.draft-block__content[contenteditable="true"]') || null;
}

function getDraftScopeValue() {
  return draftFontScope?.value || 'selection';
}

function getDraftScopedRange(range, scope) {
  if (!range || !submissionDraftEditor) return null;
  const scopedRange = range.cloneRange();
  if (scope === 'document') {
    scopedRange.selectNodeContents(submissionDraftEditor);
    return scopedRange;
  }
  if (scope === 'section') {
    const region = getDraftEditableRegionFromRange(range);
    if (region) {
      scopedRange.selectNodeContents(region);
      return scopedRange;
    }
  }
  return scopedRange;
}

function captureDraftBlocksInRange(range) {
  if (!submissionDraftEditor || !range) return;
  submissionDraftEditor.querySelectorAll('.draft-block').forEach((block) => {
    const content = getDraftBlockContentElement(block) || block;
    if (range.intersectsNode(content)) {
      captureDraftBlockEdit(block);
    }
  });
}

const FONT_SIZES_PT = Object.freeze([8, 9, 10, 10.5, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 60, 72]);

function formatPointSize(size) {
  return String(Math.round(Number(size) * 2) / 2);
}

function setToolbarPressed(button, pressed) {
  if (!button) return;
  button.classList.toggle('is-active', pressed);
  button.setAttribute('aria-pressed', String(pressed));
}

// Shows a value in a select, adding it as an option first when the list
// does not have it (an imported filing's 11.5pt, say).
function showSelectValue(select, value, label = value) {
  if (!select || value === null || value === undefined || value === '') return;
  const text = String(value);
  if (!Array.from(select.options).some((option) => option.value === text)) {
    const option = document.createElement('option');
    option.value = text;
    option.textContent = label;
    option.dataset.measured = 'true';
    select.appendChild(option);
  }
  select.value = text;
}

let toolbarFrame = 0;

// The Home toolbar follows the caret in Document view: style, font, size,
// spacing, alignment and every character format show what is under it.
function updateDraftToolbarState() {
  if (state.submissionDraftView === 'document' && tiptapEditor) {
    if (toolbarFrame) return;
    toolbarFrame = requestAnimationFrame(() => {
      toolbarFrame = 0;
      if (!tiptapEditor || tiptapEditor.isDestroyed || state.submissionDraftView !== 'document') return;
      const formatting = readSelectionFormatting(tiptapEditor);
      formatting.blockStyle = ribbonParagraphStyle(tiptapEditor, formatting.blockStyle);
      documentRibbon?.updateSelection(formatting, latestPaginationLayout);
      setToolbarPressed(draftFormatBold, formatting.marks.bold);
      setToolbarPressed(draftFormatItalic, formatting.marks.italic);
      setToolbarPressed(draftFormatUnderline, formatting.marks.underline);
      setToolbarPressed(document.getElementById('draft-format-strike'), formatting.marks.strike);
      setToolbarPressed(document.getElementById('draft-format-superscript'), formatting.marks.superscript);
      setToolbarPressed(document.getElementById('draft-format-subscript'), formatting.marks.subscript);
      setToolbarPressed(document.getElementById('draft-format-link'), formatting.marks.link);
      setToolbarPressed(draftFormatUnordered, tiptapEditor.isActive('bulletList'));
      setToolbarPressed(draftFormatOrdered, tiptapEditor.isActive('orderedList'));
      if (draftParagraphStyle && document.activeElement !== draftParagraphStyle) {
        showSelectValue(draftParagraphStyle, formatting.blockStyle, formatting.blockStyle.toUpperCase());
      }
      if (draftFontFamily && document.activeElement !== draftFontFamily) {
        const family = primaryFontFamily(formatting.fontFamily).toLowerCase();
        const match = Array.from(draftFontFamily.options).find((option) => primaryFontFamily(option.value).toLowerCase() === family);
        if (match) draftFontFamily.value = match.value;
        else if (family) showSelectValue(draftFontFamily, formatting.fontFamily, primaryFontFamily(formatting.fontFamily));
      }
      if (draftFontSize && document.activeElement !== draftFontSize && formatting.fontSizePt) {
        showSelectValue(draftFontSize, formatPointSize(formatting.fontSizePt), `${formatPointSize(formatting.fontSizePt)} pt`);
      }
      if (draftLineSpacing && document.activeElement !== draftLineSpacing && formatting.lineSpacing) {
        const options = Array.from(draftLineSpacing.options).filter((option) => !option.dataset.measured).map((option) => option.value);
        const exact = options.find((value) => Math.abs(Number(value) - formatting.lineSpacing) < 0.01);
        if (exact) draftLineSpacing.value = exact;
        else showSelectValue(draftLineSpacing, String(formatting.lineSpacing), `${formatting.lineSpacing} (measured)`);
      }
    });
    return;
  }
  if (!submissionDraftEditor) return;
  const range = getActiveDraftSelectionRange();
  if (!range || !isRangeInDraftEditor(range)) return;
  const states = {
    bold: document.queryCommandState('bold'),
    italic: document.queryCommandState('italic'),
    underline: document.queryCommandState('underline'),
  };
  if (draftFormatBold) {
    draftFormatBold.classList.toggle('is-active', states.bold);
    draftFormatBold.setAttribute('aria-pressed', String(states.bold));
  }
  if (draftFormatItalic) {
    draftFormatItalic.classList.toggle('is-active', states.italic);
    draftFormatItalic.setAttribute('aria-pressed', String(states.italic));
  }
  if (draftFormatUnderline) {
    draftFormatUnderline.classList.toggle('is-active', states.underline);
    draftFormatUnderline.setAttribute('aria-pressed', String(states.underline));
  }
}

// A selection made a moment ago (Shift+End, then straight to a list) may
// not have reached the editor yet: read it from the page first.
function syncEditorSelection() {
  if (tiptapEditor && !tiptapEditor.isDestroyed) tiptapEditor.view.domObserver.flush();
}

function applyDraftInlineCommand(command, value, scopeOverride) {
  if (state.submissionDraftView === 'document' && tiptapEditor) {
    syncEditorSelection();
    const chain = tiptapEditor.chain().focus();
    const commands = {
      bold: () => chain.toggleBold().run(),
      italic: () => chain.toggleItalic().run(),
      underline: () => chain.toggleUnderline().run(),
      strike: () => chain.toggleStrike().run(),
      superscript: () => chain.unsetSubscript().toggleSuperscript().run(),
      subscript: () => chain.unsetSuperscript().toggleSubscript().run(),
      insertUnorderedList: () => chain.toggleBulletList().run(),
      insertOrderedList: () => chain.toggleOrderedList().run(),
      removeFormat: () => chain.unsetAllMarks().run(),
      fontName: () => chain.setFontFamily(value).run(),
    };
    if (command === 'formatBlock') {
      const tag = String(value || '').replace(/[<>]/g, '');
      applyDocumentParagraphStyle(tiptapEditor, tag);
    } else if (commands[command]) {
      commands[command]();
    }
    updateDraftToolbarState();
    return;
  }
  if (!submissionDraftEditor) return;
  const scope = scopeOverride || getDraftScopeValue();
  let baseRange = getActiveDraftSelectionRange();
  if (!baseRange && scope === 'document') {
    baseRange = document.createRange();
    baseRange.selectNodeContents(submissionDraftEditor);
  }
  if (!baseRange) return;
  const scopedRange = getDraftScopedRange(baseRange, scope);
  if (!scopedRange) return;
  const focusTarget = getDraftEditableRegionFromRange(baseRange) || submissionDraftEditor;
  if (focusTarget && typeof focusTarget.focus === 'function') {
    focusTarget.focus({ preventScroll: true });
  }
  restoreDraftSelectionRange(scopedRange);
  document.execCommand(command, false, value);
  cacheDraftSelectionRange();
  captureDraftBlocksInRange(scopedRange);
  updateDraftToolbarState();
}

function applyDraftInlineStyle(styleMap) {
  if (state.submissionDraftView === 'document' && tiptapEditor) {
    syncEditorSelection();
    // Line spacing belongs to the paragraph; font size to the text.
    if (styleMap?.lineHeight) setLineSpacing(tiptapEditor, styleMap.lineHeight);
    if (styleMap?.fontSize) tiptapEditor.chain().focus().setFontSize(styleMap.fontSize).run();
    updateDraftToolbarState();
    return;
  }
  if (!submissionDraftEditor) return;
  const baseRange = getActiveDraftSelectionRange();
  if (!baseRange || baseRange.collapsed || !isRangeInDraftEditor(baseRange)) return;
  const scopedRange = baseRange.cloneRange();
  const focusTarget = getDraftEditableRegionFromRange(baseRange) || submissionDraftEditor;
  if (focusTarget && typeof focusTarget.focus === 'function') {
    focusTarget.focus({ preventScroll: true });
  }
  restoreDraftSelectionRange(scopedRange);
  const wrapper = document.createElement('span');
  Object.entries(styleMap || {}).forEach(([key, value]) => {
    wrapper.style[key] = value;
  });
  wrapper.appendChild(scopedRange.extractContents());
  scopedRange.insertNode(wrapper);
  const selection = window.getSelection();
  if (selection) {
    const newRange = document.createRange();
    newRange.selectNodeContents(wrapper);
    selection.removeAllRanges();
    selection.addRange(newRange);
    cacheDraftSelectionRange();
    captureDraftBlocksInRange(newRange);
  }
  updateDraftToolbarState();
}

function setupSubmissionDraftToolbar() {
  if (!submissionDraftEditor) return;

  const preventSelectionLoss = (event) => {
    event.preventDefault();
    cacheDraftSelectionRange();
  };

  const toolbarButtons = [
    draftFormatBold,
    draftFormatItalic,
    draftFormatUnderline,
    draftFormatUnordered,
    draftFormatOrdered,
    draftHistoryUndo,
    draftHistoryRedo,
    submissionDraftClearFormatting,
    draftFontSizeDown,
    draftFontSizeUp,
  ]
    .filter(Boolean);

  toolbarButtons.forEach((button) => {
    button.addEventListener('mousedown', preventSelectionLoss);
  });

  [draftFontFamily, draftParagraphStyle, draftFontSize, draftLineSpacing]
    .filter(Boolean)
    .forEach((control) => {
      control.addEventListener('mousedown', cacheDraftSelectionRange);
    });

  if (draftFontFamily) {
    draftFontFamily.addEventListener('change', () => {
      applyDraftInlineCommand('fontName', draftFontFamily.value);
    });
  }
  if (draftFontSize) {
    if (!draftFontSize.options.length) {
      FONT_SIZES_PT.forEach((size) => {
        const option = document.createElement('option');
        option.value = formatPointSize(size);
        option.textContent = `${formatPointSize(size)} pt`;
        draftFontSize.appendChild(option);
      });
      draftFontSize.value = '12';
    }

    const applyFontSize = () => {
      const value = Number.parseFloat(draftFontSize.value);
      if (!Number.isFinite(value)) return;
      // Document view sets points, as court rules state them; the legacy
      // Structure view editor takes the equivalent CSS pixels.
      const size = state.submissionDraftView === 'document' ? `${value}pt` : `${Math.round((value * 96) / 72 * 10) / 10}px`;
      applyDraftInlineStyle({ fontSize: size });
    };

    const adjustFontSize = (direction) => {
      // The size under the selection now, not the list's last refresh.
      if (isDocumentViewActive()) syncEditorSelection();
      const measured = isDocumentViewActive() ? readSelectionFormatting(tiptapEditor).fontSizePt : null;
      const current = measured || Number.parseFloat(draftFontSize.value) || 12;
      const next = direction > 0
        ? FONT_SIZES_PT.find((size) => size > current + 0.01) ?? FONT_SIZES_PT[FONT_SIZES_PT.length - 1]
        : [...FONT_SIZES_PT].reverse().find((size) => size < current - 0.01) ?? FONT_SIZES_PT[0];
      showSelectValue(draftFontSize, formatPointSize(next), `${formatPointSize(next)} pt`);
      applyFontSize();
    };

    draftFontSize.addEventListener('change', applyFontSize);
    if (draftFontSizeDown) {
      draftFontSizeDown.addEventListener('click', () => adjustFontSize(-1));
    }
    if (draftFontSizeUp) {
      draftFontSizeUp.addEventListener('click', () => adjustFontSize(1));
    }
  }
  if (draftParagraphStyle) {
    draftParagraphStyle.addEventListener('change', () => {
      const tag = draftParagraphStyle.value;
      if (!tag) return;
      applyDraftInlineCommand('formatBlock', `<${tag}>`);
    });
  }
  if (draftLineSpacing) {
    draftLineSpacing.addEventListener('change', () => {
      const value = draftLineSpacing.value;
      if (!value) return;
      applyDraftInlineStyle({ lineHeight: value });
    });
  }
  if (draftFormatBold) {
    draftFormatBold.addEventListener('click', () => {
      applyDraftInlineCommand('bold');
    });
  }
  if (draftFormatItalic) {
    draftFormatItalic.addEventListener('click', () => {
      applyDraftInlineCommand('italic');
    });
  }
  if (draftFormatUnderline) {
    draftFormatUnderline.addEventListener('click', () => {
      applyDraftInlineCommand('underline');
    });
  }
  if (draftFormatUnordered) {
    draftFormatUnordered.addEventListener('click', () => {
      applyDraftInlineCommand('insertUnorderedList');
    });
  }
  if (draftFormatOrdered) {
    draftFormatOrdered.addEventListener('click', () => {
      applyDraftInlineCommand('insertOrderedList');
    });
  }
  if (draftHistoryUndo) {
    draftHistoryUndo.addEventListener('click', () => {
      if (state.submissionDraftView === 'document' && tiptapEditor) tiptapEditor.chain().focus().undo().run();
      else document.execCommand('undo');
    });
  }
  if (draftHistoryRedo) {
    draftHistoryRedo.addEventListener('click', () => {
      if (state.submissionDraftView === 'document' && tiptapEditor) tiptapEditor.chain().focus().redo().run();
      else document.execCommand('redo');
    });
  }

  document.addEventListener('selectionchange', () => {
    const range = cacheDraftSelectionRange();
    if (range) {
      updateDraftToolbarState();
    }
  });
  submissionDraftEditor.addEventListener('keyup', updateDraftToolbarState);
  submissionDraftEditor.addEventListener('mouseup', updateDraftToolbarState);
  setupDocumentToolbar();
}

// Shared formatting controls and Document view command wiring.

function isDocumentViewActive() {
  return state.submissionDraftView === 'document' && Boolean(tiptapEditor) && !tiptapEditor.isDestroyed;
}

function whenDocumentView(action) {
  return (...args) => {
    if (!isDocumentViewActive()) {
      if (submissionDraftStatus) submissionDraftStatus.textContent = 'Switch to Document view to use this.';
      return;
    }
    action(...args);
  };
}

function updateDraftEditorHint() {
  const hint = document.getElementById('draft-editor-hint');
  if (!hint) return;
  const parts = [];
  if (editorSettings.triggers.insert) parts.push('<kbd>/</kbd> to insert anything');
  if (editorSettings.triggers.citation) parts.push('<kbd>`</kbd> to find a citation');
  if (editorSettings.triggers.navigate) parts.push('<kbd>\\</kbd> to jump to a part of the document');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  hint.innerHTML = list
    ? `In Document view, type ${list}. Switch these keys off in Editor settings (⚙︎) to type the characters instead.`
    : 'Shortcut keys are off: Ctrl+/ inserts, Ctrl+Shift+K finds a citation and Ctrl+\\ jumps to a part of the document. Switch the keys back on in Editor settings (⚙︎).';
  hint.title = hint.textContent.replace(/\s+/g, ' ').trim();
}

function updateToolbarAvailability() {
  const documentView = state.submissionDraftView === 'document';
  documentRibbon?.setView(state.submissionDraftView);
  if (submissionDraftCitationsManual) {
    const label = submissionDraftCitationsManual.querySelector('.rb__label') || submissionDraftCitationsManual;
    label.textContent = documentView ? 'Mark as citation' : 'Highlight as citation';
  }
  if (!documentView) closeFindBar();
  if (documentView && submissionDraftCitationsCount) {
    submissionDraftCitationsCount.textContent = String(documentCitationCounts.detected + documentCitationCounts.nodes);
  }
}

// The page settings the Layout tab edits, as stored in the draft.
function updateLayoutControls() {
  const settings = getPaginationSettings();
  const set = (id, value) => {
    const control = document.getElementById(id);
    if (!control || document.activeElement === control) return;
    if (control.type === 'checkbox') control.checked = Boolean(value);
    else control.value = String(value ?? '');
  };
  set('draft-layout-size', settings.page.size || 'letter');
  set('draft-layout-orientation', settings.page.orientation || 'portrait');
  set('draft-layout-margin', String(settings.page.marginIn ?? 1));
  set('draft-layout-page-numbers', settings.pageNumbering.enabled ? (settings.pageNumbering.position || 'bottom-center') : 'off');
  set('draft-layout-line-numbers', settings.lineNumbering?.enabled);
  set('draft-layout-header', settings.header);
  set('draft-layout-footer', settings.footer);
}

function applyDocumentLayout(field, value) {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const ast = ensureSubmissionDraftAst(submission);
  const defaults = normalizeDraftDefaults(ast.defaults);
  const change = (metadata) => {
    if (field === 'size' || field === 'orientation') metadata.page = { ...metadata.page, [field]: value };
    else if (field === 'marginIn') metadata.page = { ...metadata.page, marginIn: Number(value) || 1 };
    else if (field === 'pageNumbers') {
      metadata.pageNumbering = value === 'off'
        ? { ...metadata.pageNumbering, enabled: false }
        : { ...metadata.pageNumbering, enabled: true, position: value };
    } else if (field === 'lineNumbers') metadata.lineNumbering = { ...metadata.lineNumbering, enabled: Boolean(value) };
    else if (field === 'header' || field === 'footer') metadata[field] = String(value || '');
  };
  change(defaults.metadata);
  // A document root set by hand in the configuration sidebar overrides the
  // defaults, so it changes too.
  const root = getDraftAstRoot(ast);
  if (root?.config?.mode === 'manual' && root.config.values?.metadata) change(root.config.values.metadata);
  updateSelectedSubmission({ draftAst: normalizeDraftAstStructure({ ...ast, defaults }), document: submission.document });
  paginationSettingsCache = null;
  if (tiptapEditor && !tiptapEditor.isDestroyed) remeasurePagination(tiptapEditor.view);
  if (submissionDraftStatus) submissionDraftStatus.textContent = 'Page layout updated.';
}

// ------------------------------------------------------------------- find

const draftFindBar = document.getElementById('draft-find-bar');
const draftFindInput = document.getElementById('draft-find-input');
const draftReplaceInput = document.getElementById('draft-replace-input');
const draftFindStatus = document.getElementById('draft-find-status');

function findOptions() {
  return {
    caseSensitive: Boolean(document.getElementById('draft-find-case')?.checked),
    wholeWord: Boolean(document.getElementById('draft-find-word')?.checked),
  };
}

function renderFindStatus(findState) {
  if (!draftFindStatus) return;
  if (!findState?.query) {
    draftFindStatus.textContent = '';
    return;
  }
  draftFindStatus.textContent = findState.matches.length
    ? `${findState.current + 1} of ${findState.matches.length}`
    : 'No matches';
}

function openFindBar() {
  if (!draftFindBar || !isDocumentViewActive()) return;
  draftFindBar.classList.remove('hidden');
  const { from, to } = tiptapEditor.state.selection;
  const selected = to > from ? tiptapEditor.state.doc.textBetween(from, to, ' ') : '';
  if (selected && selected.length < 120 && !selected.includes('\n')) draftFindInput.value = selected;
  draftFindInput.focus();
  draftFindInput.select();
  if (draftFindInput.value) setFindQuery(tiptapEditor.view, draftFindInput.value, findOptions());
}

function closeFindBar() {
  if (!draftFindBar || draftFindBar.classList.contains('hidden')) return;
  draftFindBar.classList.add('hidden');
  if (tiptapEditor && !tiptapEditor.isDestroyed) clearFind(tiptapEditor.view);
  renderFindStatus(null);
}

function setupFindBar() {
  if (!draftFindBar) return;
  const search = () => {
    if (!isDocumentViewActive()) return;
    setFindQuery(tiptapEditor.view, draftFindInput.value, findOptions());
    const findState = getFindState(tiptapEditor.state);
    if (findState.matches.length) findStep(tiptapEditor.view, 0);
  };
  draftFindInput.addEventListener('input', search);
  document.getElementById('draft-find-case')?.addEventListener('change', search);
  document.getElementById('draft-find-word')?.addEventListener('change', search);
  draftFindInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (isDocumentViewActive()) findStep(tiptapEditor.view, event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeFindBar();
      tiptapEditor?.commands.focus();
    }
  });
  draftReplaceInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (isDocumentViewActive()) replaceCurrent(tiptapEditor.view, draftReplaceInput.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeFindBar();
    }
  });
  document.getElementById('draft-find-next')?.addEventListener('click', whenDocumentView(() => findStep(tiptapEditor.view, 1)));
  document.getElementById('draft-find-previous')?.addEventListener('click', whenDocumentView(() => findStep(tiptapEditor.view, -1)));
  document.getElementById('draft-replace-one')?.addEventListener('click', whenDocumentView(() => replaceCurrent(tiptapEditor.view, draftReplaceInput.value)));
  document.getElementById('draft-replace-all')?.addEventListener('click', whenDocumentView(() => {
    const count = replaceAll(tiptapEditor.view, draftReplaceInput.value);
    if (submissionDraftStatus) submissionDraftStatus.textContent = `${count} replacement${count === 1 ? '' : 's'} made.`;
  }));
  document.getElementById('draft-find-close')?.addEventListener('click', () => {
    closeFindBar();
    tiptapEditor?.commands.focus();
  });
}

function setupDocumentToolbar() {
  const bind = (id, handler) => document.getElementById(id)?.addEventListener('click', handler);
  bind('draft-format-strike', () => applyDraftInlineCommand('strike'));
  bind('draft-format-superscript', () => applyDraftInlineCommand('superscript'));
  bind('draft-format-subscript', () => applyDraftInlineCommand('subscript'));
  bind('draft-format-link', whenDocumentView(() => getEditorUi()?.openLinkEditor()));
  bind('draft-indent-decrease', whenDocumentView(() => { changeIndent(tiptapEditor, -1); updateDraftToolbarState(); }));
  bind('draft-indent-increase', whenDocumentView(() => { changeIndent(tiptapEditor, 1); updateDraftToolbarState(); }));
  bind('draft-find-open', whenDocumentView(openFindBar));
  bind('draft-citation-search', whenDocumentView(() => getEditorUi()?.openCitationPalette({ view: tiptapEditor.view })));

  document.querySelectorAll('[data-layout-field]').forEach((control) => {
    control.addEventListener('change', () => applyDocumentLayout(control.dataset.layoutField, control.type === 'checkbox' ? control.checked : control.value));
  });

  setupFindBar();
  documentRibbon = createDocumentRibbon({
    canvas: submissionDocumentEditor,
    getEditor: () => isDocumentViewActive() ? tiptapEditor : null,
    getEditorUi,
    getPageInfo: getEditorPageInfo,
    onTabChange: (tab) => { if (tab === 'insert' || tab === 'layout') updateLayoutControls(); },
    actions: {
      'mark-citation': () => submissionDraftCitationsManual?.click(),
      replace: (editor) => { if (!editor) return; openFindBar(); draftReplaceInput?.focus(); },
      navigation: (editor) => editor && getEditorUi()?.openNavigationPalette({ view: editor.view }),
      structure: () => submissionDraftTreeSidebarToggle?.click(),
      sources: () => submissionDraftSidebarToggle?.click(),
      focus: () => submissionDraftSidebarsToggle?.click(),
      settings: () => openSubmissionDraftSettingsModal(),
      'move-review': () => submissionMoveReview?.click(),
      'view-document': () => document.getElementById('submission-draft-view-document')?.click(),
      'view-structure': () => document.getElementById('submission-draft-view-block')?.click(),
      // Structure view: a style from the gallery goes through the same
      // block command as the style list.
      paragraphStyle: (style) => {
        if (style === 'title' || style === 'subtitle') return;
        applyDraftInlineCommand('formatBlock', `<${style}>`);
      },
      spelling: (enabled) => submissionDraftEditor?.setAttribute('spellcheck', String(enabled)),
      'filing-check': (editor) => {
        if (!editor) return;
        renderDocumentLint(editor);
        submissionDocumentLint?.focus();
        submissionDocumentLint?.scrollIntoView({ block: 'nearest' });
      },
    },
    setStatus: setDraftStatus,
  });
  documentRibbon.setStructureSidebar(state.submissionTreeSidebarEnabled);

  // Find and replace answer anywhere on the editor screen (the ribbon, the
  // panels), as in a word processor, not only with the caret in the page.
  document.getElementById('submission-draft')?.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || !isDocumentViewActive() || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (submissionDocumentEditor?.contains(event.target) || draftFindBar?.contains(event.target)) return;
    const key = event.key.toLowerCase();
    if (key !== 'f' && key !== 'h') return;
    event.preventDefault();
    openFindBar();
    if (key === 'h') draftReplaceInput?.focus();
  });

  // Shortcuts that belong to the toolbar rather than the editor schema.
  submissionDocumentEditor?.addEventListener('keydown', (event) => {
    if (!isDocumentViewActive() || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const run = (action) => {
      event.preventDefault();
      action();
      updateDraftToolbarState();
    };
    if (event.shiftKey && (event.key === '>' || event.key === '<')) run(() => document.getElementById(event.key === '>' ? 'draft-font-size-up' : 'draft-font-size-down')?.click());
    else if (key === 'f' && !event.shiftKey) run(openFindBar);
    else if (key === 'h' && !event.shiftKey) run(() => { openFindBar(); draftReplaceInput?.focus(); });
    else if (key === 'k' && !event.shiftKey) run(() => getEditorUi()?.openLinkEditor());
    else if (event.shiftKey && key === 'l') run(() => setAlignment(tiptapEditor, 'left'));
    else if (event.shiftKey && key === 'e') run(() => setAlignment(tiptapEditor, 'center'));
    else if (event.shiftKey && key === 'r') run(() => setAlignment(tiptapEditor, 'right'));
    else if (event.shiftKey && key === 'j') run(() => setAlignment(tiptapEditor, 'justify'));
    else if (key === ']') run(() => changeIndent(tiptapEditor, 1));
    else if (key === '[') run(() => changeIndent(tiptapEditor, -1));
  }, true);
  updateToolbarAvailability();
}

function clearInlineFormatting() {
  if (state.submissionDraftView === 'document' && tiptapEditor) {
    // Character formatting only: headings, lists and quotes stay what they are.
    tiptapEditor.chain().focus().unsetAllMarks().run();
    updateDraftToolbarState();
    return;
  }
  if (!submissionDraftEditor) return;
  const selection = window.getSelection();
  const activeRange = getActiveDraftSelectionRange();
  if (!selection || !activeRange) return;
  restoreDraftSelectionRange(activeRange);
  const range = activeRange;
  const anchorNode = selection.anchorNode;
  const editableRegion = anchorNode?.nodeType === Node.ELEMENT_NODE
    ? anchorNode.closest('.draft-block__content[contenteditable="true"]')
    : anchorNode?.parentElement?.closest('.draft-block__content[contenteditable="true"]');

  if (!editableRegion) return;

  const activeScopeRange = range.collapsed ? (() => {
    const fullRange = document.createRange();
    fullRange.selectNodeContents(editableRegion);
    return fullRange;
  })() : range.cloneRange();

  const elementsToProcess = [];
  const walker = document.createTreeWalker(editableRegion, NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!(node instanceof HTMLElement)) continue;
    if (!activeScopeRange.intersectsNode(node)) continue;
    elementsToProcess.push(node);
  }

  const inlineTags = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'MARK', 'SMALL', 'CODE', 'SUB', 'SUP']);

  elementsToProcess.forEach((element) => {
    if (inlineTags.has(element.tagName)) {
      unwrapElement(element);
      return;
    }
    if (element.tagName === 'SPAN') {
      element.removeAttribute('style');
      if (element.attributes.length === 0) {
        unwrapElement(element);
      }
    } else if (element.hasAttribute('style')) {
      element.removeAttribute('style');
    }
  });

  const blockElement = editableRegion.closest('.draft-block');
  if (blockElement) {
    captureDraftBlockEdit(blockElement);
  }

  selection.removeAllRanges();
  const collapseRange = document.createRange();
  collapseRange.selectNodeContents(editableRegion);
  collapseRange.collapse(false);
  selection.addRange(collapseRange);
}

function unwrapElement(element) {
  const parent = element.parentNode;
  if (!parent) return;
  while (element.firstChild) {
    parent.insertBefore(element.firstChild, element);
  }
  parent.removeChild(element);
}

/**
 * Block selection system
 *
 * Rules:
 * - Clicking on a non-contenteditable block selects it as a unit
 * - Selected blocks can be deleted with Delete/Backspace
 * - Only one block can be selected at a time
 */
function setupSubmissionDraftBlockSelection() {
  if (!submissionDraftEditor) return;

  let selectedBlock = null;
  const draftBody = submissionDraftEditor.closest('.draft-editor__body');
  const rootLabel = submissionDraftEditor.closest('.draft-editor__panel')?.querySelector('.draft-editor__root-label');

  // Handle block selection on click and touch
  const handleBlockInteraction = (event) => {
    if (state.isTouchDraggingBlock) return;
    // Get target from either mouse or touch event
    let target = null;
    if (event.type === 'touchstart' && event.touches && event.touches.length > 0) {
      const touch = event.touches[0];
      target = document.elementFromPoint(touch.clientX, touch.clientY);
    } else {
      target = event.target instanceof HTMLElement ? event.target : null;
    }

    if (!target) return;
    // A field input owns its own clicks. Selecting the block underneath
    // would re-render it and pull the caret out of the input mid-edit.
    if (target.closest('.draft-fields')) return;

    // Find the clicked/touched block
    const block = target.closest('.draft-block');
    if (!block) {
      clearBlockSelection();
      return;
    }

    const editableRegion = target.closest('.draft-block__content[contenteditable="true"]');
    if (editableRegion) {
      clearBlockSelection();
      return;
    }

    // A press on a grip is left alone so it can start a drag: preventing
    // it, or selecting the block (which focuses it and redraws the panels)
    // while the button is down, stops Chromium from ever starting the drag.
    // A click on the grip that did not drag selects the block (below).
    if (event.type === 'mousedown' && target.closest('.draft-block__drag-handle')) {
      return;
    }

    event.preventDefault();
    selectBlock(block);
  };

  submissionDraftEditor.addEventListener('mousedown', handleBlockInteraction);
  submissionDraftEditor.addEventListener('click', (event) => {
    const handle = event.target instanceof HTMLElement ? event.target.closest('.draft-block__drag-handle') : null;
    const block = handle?.closest('.draft-block');
    if (block && block !== selectedBlock) selectBlock(block);
  });
  submissionDraftEditor.addEventListener('touchstart', handleBlockInteraction, { passive: false });

  if (rootLabel) {
    rootLabel.addEventListener('mousedown', (event) => {
      event.preventDefault();
      selectRoot();
    });
    rootLabel.addEventListener(
      'touchstart',
      (event) => {
        if (state.isTouchDraggingBlock) return;
        event.preventDefault();
        selectRoot();
      },
      { passive: false },
    );
  }

  if (draftBody) {
    draftBody.addEventListener('mousedown', (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return;
      if (submissionDraftEditor.contains(target)) return;
      clearBlockSelection();
    });
  }

  // A click away from the document lets go of the selected block, but not
  // one on the panels or the buttons that show them.
  const keepsBlockSelection = (target) => Boolean(target.closest(DRAFT_KEEP_SELECTION_SELECTOR));
  document.addEventListener('mousedown', (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || keepsBlockSelection(target)) return;
    clearBlockSelection();
  });

  document.addEventListener('touchstart', (event) => {
    const touch = event.touches && event.touches.length > 0 ? event.touches[0] : null;
    const target = touch ? document.elementFromPoint(touch.clientX, touch.clientY) : null;
    if (!(target instanceof HTMLElement) || keepsBlockSelection(target)) return;
    clearBlockSelection();
  }, { passive: true });

  const getSiblingBlocks = (block) => {
    if (!block || !block.parentElement) return [];
    return Array.from(block.parentElement.children).filter((child) => child.classList.contains('draft-block'));
  };

  const getNextSiblingBlock = (block) => {
    const siblings = getSiblingBlocks(block);
    const index = siblings.indexOf(block);
    if (index === -1) return null;
    return siblings[index + 1] || null;
  };

  const getPreviousSiblingBlock = (block) => {
    const siblings = getSiblingBlocks(block);
    const index = siblings.indexOf(block);
    if (index <= 0) return null;
    return siblings[index - 1] || null;
  };

  const getParentBlock = (block) => block.parentElement?.closest('.draft-block');

  const getFirstChildBlock = (block) => {
    const childrenContainer = getDraftBlockChildrenContainer(block);
    if (!childrenContainer) return null;
    return Array.from(childrenContainer.children).find((child) => child.classList.contains('draft-block')) || null;
  };

  const getNextBlockDepth = (block) => {
    const firstChild = getFirstChildBlock(block);
    if (firstChild) return firstChild;
    let current = block;
    while (current) {
      const nextSibling = getNextSiblingBlock(current);
      if (nextSibling) return nextSibling;
      current = getParentBlock(current);
    }
    return null;
  };

  const getLastDescendantBlock = (block) => {
    let current = block;
    while (current) {
      const childrenContainer = getDraftBlockChildrenContainer(current);
      if (!childrenContainer) return current;
      const children = Array.from(childrenContainer.children)
        .filter((child) => child.classList.contains('draft-block'));
      if (!children.length) return current;
      current = children[children.length - 1];
    }
    return null;
  };

  const getPreviousBlockDepth = (block) => {
    const prevSibling = getPreviousSiblingBlock(block);
    if (prevSibling) return getLastDescendantBlock(prevSibling);
    return getParentBlock(block);
  };

  const getTopLevelBlocks = () =>
    submissionDraftEditor
      ? Array.from(submissionDraftEditor.children).filter((child) => child.classList.contains('draft-block'))
      : [];

  const isValidDraftMoveTarget = (block, targetParentElement) => {
    if (!block || !targetParentElement) return false;
    if (block.contains(targetParentElement)) return false;
    const blockType = block.dataset.blockType || null;
    const containerBlock = targetParentElement.closest('.draft-block--container');
    const containerType = containerBlock?.dataset?.blockType || null;
    const isDataItem = isDataItemBlockType(blockType);
    const isDataContainer = isDataContainerBlockType(containerType);
    if (isDataItem && !isDataContainer) return false;
    if (!isDataItem && isDataContainer) return false;
    return true;
  };

  const moveSelectedBlock = (direction) => {
    if (state.submissionDraftBlocksLocked) return false;
    // The selection is kept by id: a block chosen in the outline, or one
    // whose element was redrawn since it was clicked, still moves.
    const block = selectedDraftBlockId && selectedDraftBlockId !== DRAFT_ROOT_BLOCK_ID
      ? submissionDraftEditor.querySelector(`.draft-block[data-block-id="${CSS.escape(selectedDraftBlockId)}"]`)
      : selectedBlock;
    if (!block) return false;
    if (isTemplatePositionLocked(block.dataset.blockId)) {
      notify.warning({ title: 'Block position locked', description: 'This block cannot be moved by template rule.' });
      return false;
    }
    const currentParent = block.parentElement;
    if (!currentParent) return false;
    const siblings = getSiblingBlocks(block);
    const index = siblings.indexOf(block);
    if (index === -1) return false;

    let targetParentElement = null;
    let insertIndex = null;

    if (direction === 'up') {
      if (index <= 0) return false;
      targetParentElement = currentParent;
      insertIndex = index - 1;
    } else if (direction === 'down') {
      if (index >= siblings.length - 1) return false;
      targetParentElement = currentParent;
      insertIndex = index + 1;
    } else if (direction === 'right') {
      const nextSibling = getNextSiblingBlock(block);
      if (nextSibling && nextSibling.classList.contains('draft-block--container')) {
        targetParentElement = getDraftBlockChildrenContainer(nextSibling);
        insertIndex = 0;
      } else if (nextSibling) {
        targetParentElement = currentParent;
        insertIndex = index + 1;
      } else {
        const parentBlock = getParentBlock(block);
        if (!parentBlock) return false;
        const parentContainer = parentBlock.parentElement;
        const parentSiblings = getSiblingBlocks(parentBlock);
        const parentIndex = parentSiblings.indexOf(parentBlock);
        if (parentIndex === -1) return false;
        targetParentElement = parentContainer;
        insertIndex = parentIndex + 1;
      }
    } else if (direction === 'out') {
      // Out of the section it is in, to just after that section.
      const parentBlock = getParentBlock(block);
      if (!parentBlock) return false;
      const parentSiblings = getSiblingBlocks(parentBlock);
      const parentIndex = parentSiblings.indexOf(parentBlock);
      if (parentIndex === -1) return false;
      targetParentElement = parentBlock.parentElement;
      insertIndex = parentIndex + 1;
    } else if (direction === 'in') {
      // Into the end of the section just above it.
      const prevSibling = getPreviousSiblingBlock(block);
      if (!prevSibling || !isDraftSectionElement(prevSibling)) return false;
      targetParentElement = getDraftBlockChildrenContainer(prevSibling);
      insertIndex = Number.MAX_SAFE_INTEGER;
    } else if (direction === 'left') {
      const prevSibling = getPreviousSiblingBlock(block);
      if (prevSibling) {
        targetParentElement = currentParent;
        insertIndex = index - 1;
      } else {
        const parentBlock = getParentBlock(block);
        if (!parentBlock) return false;
        const parentContainer = parentBlock.parentElement;
        const parentSiblings = getSiblingBlocks(parentBlock);
        const parentIndex = parentSiblings.indexOf(parentBlock);
        if (parentIndex === -1) return false;
        targetParentElement = parentContainer;
        insertIndex = parentIndex;
      }
    } else {
      return false;
    }

    if (!targetParentElement || !Number.isFinite(insertIndex)) return false;
    if (!isValidDraftMoveTarget(block, targetParentElement)) return false;

    const targetSiblings = Array.from(targetParentElement.children)
      .filter((child) => child.classList.contains('draft-block') && child !== block);
    const boundedIndex = Math.min(Math.max(insertIndex, 0), targetSiblings.length);
    if (boundedIndex >= targetSiblings.length) {
      targetParentElement.appendChild(block);
    } else {
      targetParentElement.insertBefore(block, targetSiblings[boundedIndex]);
    }

    const submission = getSelectedSubmission();
    if (!submission) return true;
    const ast = ensureSubmissionDraftAst(submission);
    const root = getDraftAstRoot(ast);
    const found = findDraftAstNode(root, block.dataset.blockId);
    if (!found?.node) return true;
    const oldParent = found.parent;
    if (oldParent?.children) {
      const oldIndex = oldParent.children.findIndex((child) => child.id === found.node.id);
      if (oldIndex !== -1) {
        oldParent.children.splice(oldIndex, 1);
      }
    }
    const parentBlockElement = targetParentElement.closest('.draft-block');
    const parentId = parentBlockElement ? parentBlockElement.dataset.blockId : DRAFT_ROOT_BLOCK_ID;
    const parentNode = parentId === DRAFT_ROOT_BLOCK_ID ? root : findDraftAstNode(root, parentId)?.node;
    if (parentNode) {
      insertDraftAstNode(parentNode, found.node, draftAstIndexBesideElement(parentNode, block));
    }
    updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
    commitDraftBlockEdits({ force: true });
    scheduleDraftSave();
    block.classList.add('is-selected');
    block.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    renderSubmissionDraftTree(getSelectedSubmission());
    updateDraftConfigSidebar();
    return true;
  };
  moveSelectedDraftBlock = moveSelectedBlock;

  // Handle keyboard deletion and navigation of selected blocks
  submissionDraftEditor.addEventListener('keydown', (event) => {
    const isRootSelected = selectedDraftBlockId === DRAFT_ROOT_BLOCK_ID && !selectedBlock;
    const hasSelectedBlock = Boolean(selectedBlock);

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (!hasSelectedBlock) return;
      event.preventDefault();
      deleteSelectedBlock();
      return;
    }

    if (event.key === 'Escape') {
      if (!hasSelectedBlock && !isRootSelected) return;
      clearBlockSelection();
      return;
    }

    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;

    if (event.shiftKey && hasSelectedBlock) {
      const directionMap = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };
      const direction = directionMap[event.key];
      if (!direction) return;
      moveSelectedBlock(direction);
      event.preventDefault();
      return;
    }

    const targetBlock = selectedBlock;
    const topBlocks = getTopLevelBlocks();
    let nextBlock = null;

    if (isRootSelected) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        nextBlock = topBlocks[0] || null;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        nextBlock = topBlocks[topBlocks.length - 1] || null;
      }
    } else if (targetBlock) {
      if (event.key === 'ArrowUp') {
        nextBlock = getPreviousSiblingBlock(targetBlock);
      } else if (event.key === 'ArrowDown') {
        nextBlock = getNextSiblingBlock(targetBlock);
      } else if (event.key === 'ArrowRight') {
        nextBlock = getNextBlockDepth(targetBlock);
      } else if (event.key === 'ArrowLeft') {
        nextBlock = getPreviousBlockDepth(targetBlock);
        if (!nextBlock) {
          selectRoot();
          event.preventDefault();
          return;
        }
      }
    }

    if (nextBlock) {
      event.preventDefault();
      selectBlock(nextBlock);
    }
  });

  // Prevent cursor operations across block boundaries
  // This ensures blocks remain as rigid units during editing
  submissionDraftEditor.addEventListener('keydown', (event) => {
    // Skip if a non-text block is selected
    if (selectedBlock) return;

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    const editableContent = selection.anchorNode?.nodeType === Node.ELEMENT_NODE
      ? selection.anchorNode.closest('.draft-block__content[contenteditable="true"]')
      : selection.anchorNode?.parentElement?.closest('.draft-block__content[contenteditable="true"]');

    if (!editableContent) return;

    // Prevent backspace at start of block (which would merge with previous block)
    if (event.key === 'Backspace') {
      const isAtStart = range.collapsed && range.startOffset === 0 &&
        range.startContainer === editableContent.firstChild;

      if (isAtStart) {
        event.preventDefault();
        return;
      }
    }

    // Prevent delete at end of block (which would merge with next block)
    if (event.key === 'Delete') {
      const lastNode = editableContent.lastChild;
      const isAtEnd = range.collapsed &&
        range.startContainer === lastNode &&
        range.startOffset === (lastNode?.textContent?.length || 0);

      if (isAtEnd) {
        event.preventDefault();
        return;
      }
    }
  });

  // Prevent selection from spanning multiple blocks
  submissionDraftEditor.addEventListener('selectstart', (event) => {
    const selection = window.getSelection();
    if (!selection) return;

    // Let the selection happen, then check if it spans blocks
    requestAnimationFrame(() => {
      if (selection.rangeCount === 0) return;

      const range = selection.getRangeAt(0);
      if (range.collapsed) return; // Single cursor, no selection

      const startBlock = range.startContainer?.nodeType === Node.ELEMENT_NODE
        ? range.startContainer.closest('.draft-block')
        : range.startContainer?.parentElement?.closest('.draft-block');

      const endBlock = range.endContainer?.nodeType === Node.ELEMENT_NODE
        ? range.endContainer.closest('.draft-block')
        : range.endContainer?.parentElement?.closest('.draft-block');

      // If selection spans multiple blocks, constrain it to the start block
      if (startBlock && endBlock && startBlock !== endBlock) {
        const newRange = document.createRange();
        newRange.selectNodeContents(startBlock);
        selection.removeAllRanges();
        selection.addRange(newRange);
      }
    });
  });

  function selectBlock(block) {
    clearBlockSelection();
    selectedBlock = block;
    block.classList.add('is-selected');
    block.setAttribute('tabindex', '0');
    block.focus();
    selectedDraftBlockId = block.dataset.blockId || null;
    updateDraftConfigSidebar();
    renderSubmissionDraftTree(getSelectedSubmission());
  }

  function selectRoot() {
    clearBlockSelection();
    selectedDraftBlockId = DRAFT_ROOT_BLOCK_ID;
    if (submissionDraftEditor) {
      submissionDraftEditor.classList.add('is-selected');
      submissionDraftEditor.focus();
    }
    updateDraftConfigSidebar();
    renderSubmissionDraftTree(getSelectedSubmission());
  }

  function clearBlockSelection() {
    if (selectedBlock) {
      selectedBlock.classList.remove('is-selected');
      selectedBlock.removeAttribute('tabindex');
      selectedBlock = null;
    }
    selectedDraftBlockId = null;
    if (submissionDraftEditor) {
      submissionDraftEditor.classList.remove('is-selected');
    }
    updateDraftConfigSidebar();
    renderSubmissionDraftTree(getSelectedSubmission());
  }

  clearDraftBlockSelection = clearBlockSelection;

  function deleteSelectedBlock() {
    if (!selectedBlock) return;

    const blockId = selectedBlock.dataset.blockId;
    if (blockId === DRAFT_ROOT_BLOCK_ID) {
      if (submissionDraftStatus) {
        submissionDraftStatus.textContent = 'Document root cannot be deleted.';
      }
      return;
    }
    const wasDeleted = deleteDraftBlockById(blockId);
    if (!wasDeleted) return;
    selectedBlock = null;
    selectedDraftBlockId = null;

    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Block deleted.';
    }
    updateDraftConfigSidebar();
    renderSubmissionDraftTree(getSelectedSubmission());
  }
}

function setupSubmissionDraftConfigSidebar() {
  if (!submissionDraftConfig) return;

  draftConfigModeButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.configMode;
      if (!mode) return;
      const context = getSelectedDraftBlockContext();
      if (!context) return;
      const { submission, ast, block, defaults, parentMap } = context;
      if (mode === block.config?.mode) return;
      if (mode === 'manual') {
        const effective = getEffectiveBlockConfig(block, defaults, parentMap);
        if (isSectionMarginBlock(block)) {
          effective.metadata = {
            ...effective.metadata,
            margins: {
              ...effective.metadata.margins,
              sides: 0,
              top: 0,
              bottom: 0,
            },
          };
        }
        block.config = {
          mode: 'manual',
          values: JSON.parse(JSON.stringify(effective)),
        };
      } else {
        block.config = { mode: 'auto' };
      }
      updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
      applyDraftBlockTextStyles(ast);
      updateDraftConfigSidebar();
    });
  });

  const handleConfigChange = () => {
    const context = getSelectedDraftBlockContext();
    if (!context) return;
    const { submission, ast, block, defaults } = context;

    if (draftConfigNavTitle) {
      block.title = draftConfigNavTitle.value.trim();
    }

    if (block.config?.mode !== 'manual') {
      updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
      applyDraftBlockTextStyles(ast);
      updateDraftConfigSidebar();
      return;
    }

    const nextValues = normalizeDraftDefaults(block.config.values, defaults);
    const isRootBlock = block.id === DRAFT_ROOT_BLOCK_ID;
    const isSectionBlock = isSectionMarginBlock(block);
    if (draftConfigFontFamily) nextValues.textStyle.fontFamily = draftConfigFontFamily.value;
    if (draftConfigFontSize) nextValues.textStyle.fontSize = draftConfigFontSize.value;
    if (draftConfigFontWeight) nextValues.textStyle.fontWeight = draftConfigFontWeight.value;
    if (draftConfigFontStyle) nextValues.textStyle.fontStyle = draftConfigFontStyle.value;
    if (draftConfigLineHeight) nextValues.textStyle.lineHeight = draftConfigLineHeight.value;
    if (draftConfigIndent) {
      const indent = Number.parseInt(draftConfigIndent.value || '0', 10);
      nextValues.metadata.indentLevel = Number.isNaN(indent) ? 0 : indent;
    }
    if (draftConfigRole) nextValues.metadata.role = draftConfigRole.value;
    if (draftConfigRenderHint) nextValues.metadata.renderHint = draftConfigRenderHint.value;
    if (draftConfigNavTitle) nextValues.metadata.navTitle = draftConfigNavTitle.value.trim();
    if (draftConfigLineWidthFraction || draftConfigLineJustify || draftConfigLineStyle || draftConfigLineBold || draftConfigLineCount) {
      const lineBreakDefaults = DRAFT_DEFAULT_CONFIG.metadata.lineBreak;
      const lineCount = Number.parseInt(draftConfigLineCount?.value || String(lineBreakDefaults.count), 10);
      nextValues.metadata.lineBreak = {
        ...lineBreakDefaults,
        ...(nextValues.metadata.lineBreak || {}),
        widthFraction: draftConfigLineWidthFraction?.value || lineBreakDefaults.widthFraction,
        justify: draftConfigLineJustify?.value || lineBreakDefaults.justify,
        style: draftConfigLineStyle?.value || lineBreakDefaults.style,
        bold: (draftConfigLineBold?.value || String(lineBreakDefaults.bold)) === 'true',
        count: [1, 3, 5, 7].includes(lineCount) ? lineCount : lineBreakDefaults.count,
      };
    }
    if (draftConfigMarginSides || draftConfigMarginTop || draftConfigMarginBottom) {
      const sides = parseMarginInput(draftConfigMarginSides?.value);
      const top = parseMarginInput(draftConfigMarginTop?.value);
      const bottom = parseMarginInput(draftConfigMarginBottom?.value);
      nextValues.metadata.margins = {
        ...nextValues.metadata.margins,
        sides,
        top: isRootBlock ? top : 0,
        bottom: isRootBlock ? bottom : 0,
      };
      if (!isRootBlock && isSectionBlock) {
        nextValues.metadata.margins.top = 0;
        nextValues.metadata.margins.bottom = 0;
      }
    }
    if (isRootBlock) {
      if (draftConfigPageSize || draftConfigPageOrientation) {
        const pageDefaults = DRAFT_DEFAULT_CONFIG.metadata.page;
        nextValues.metadata.page = {
          ...pageDefaults,
          ...(nextValues.metadata.page || {}),
          size: draftConfigPageSize?.value || pageDefaults.size,
          orientation: draftConfigPageOrientation?.value || pageDefaults.orientation,
        };
      }
      if (draftConfigPageNumberingEnabled || draftConfigPageNumberingPosition) {
        const pageNumberingDefaults = DRAFT_DEFAULT_CONFIG.metadata.pageNumbering;
        nextValues.metadata.pageNumbering = {
          ...pageNumberingDefaults,
          ...(nextValues.metadata.pageNumbering || {}),
          enabled: (draftConfigPageNumberingEnabled?.value ?? String(pageNumberingDefaults.enabled)) === 'true',
          position: draftConfigPageNumberingPosition?.value || pageNumberingDefaults.position,
        };
      }
      if (draftConfigLineNumberingEnabled) {
        const lineNumberingDefaults = DRAFT_DEFAULT_CONFIG.metadata.lineNumbering;
        nextValues.metadata.lineNumbering = {
          ...lineNumberingDefaults,
          ...(nextValues.metadata.lineNumbering || {}),
          enabled: draftConfigLineNumberingEnabled.value === 'true',
        };
      }
      if (draftConfigPageBorderEnabled) {
        const pageBorderDefaults = DRAFT_DEFAULT_CONFIG.metadata.pageBorder;
        nextValues.metadata.pageBorder = {
          ...pageBorderDefaults,
          ...(nextValues.metadata.pageBorder || {}),
          enabled: draftConfigPageBorderEnabled.value === 'true',
        };
      }
      if (draftConfigHeaderText) nextValues.metadata.header = draftConfigHeaderText.value;
      if (draftConfigFooterText) nextValues.metadata.footer = draftConfigFooterText.value;
    }
    block.config.values = nextValues;
    updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
    applyDraftBlockTextStyles(ast);
    updateDraftConfigSidebar();
  };

  [
    draftConfigFontFamily,
    draftConfigFontSize,
    draftConfigFontWeight,
    draftConfigFontStyle,
    draftConfigLineHeight,
    draftConfigIndent,
    draftConfigRole,
    draftConfigRenderHint,
    draftConfigNavTitle,
    draftConfigMarginSides,
    draftConfigMarginTop,
    draftConfigMarginBottom,
    draftConfigLineWidthFraction,
    draftConfigLineJustify,
    draftConfigLineStyle,
    draftConfigLineBold,
    draftConfigLineCount,
    draftConfigPageSize,
    draftConfigPageOrientation,
    draftConfigPageNumberingEnabled,
    draftConfigPageNumberingPosition,
    draftConfigLineNumberingEnabled,
    draftConfigPageBorderEnabled,
  ]
    .filter(Boolean)
    .forEach((input) => {
      input.addEventListener('change', handleConfigChange);
    });

  if (draftConfigNavTitle) {
    draftConfigNavTitle.addEventListener('input', handleConfigChange);
  }

  [draftConfigHeaderText, draftConfigFooterText].filter(Boolean).forEach((input) => {
    input.addEventListener('input', handleConfigChange);
  });

  draftConfigMoveButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const direction = button.dataset.moveBlock;
      if (moveSelectedDraftBlock(direction) && submissionDraftStatus) {
        submissionDraftStatus.textContent = 'Block moved.';
      }
    });
  });

  if (draftConfigDeleteBlock) {
    draftConfigDeleteBlock.addEventListener('click', () => {
      if (!selectedDraftBlockId || selectedDraftBlockId === DRAFT_ROOT_BLOCK_ID) return;
      const deleted = deleteDraftBlockById(selectedDraftBlockId);
      if (!deleted) return;
      clearDraftBlockSelection();
      if (submissionDraftStatus) {
        submissionDraftStatus.textContent = 'Block deleted.';
      }
    });
  }
}

function getSelectedDraftBlockContext() {
  if (!selectedDraftBlockId) return null;
  const submission = getSelectedSubmission();
  if (!submission) return null;
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  const found = findDraftAstNode(root, selectedDraftBlockId);
  if (!found?.node) return null;
  const defaults = getDraftDefaults(ast);
  const parentMap = createDraftParentMap(root);
  return {
    submission,
    ast,
    block: found.node,
    defaults,
    parentMap,
  };
}

// Each move the selected block can make, judged by the blocks shown around
// it in Structure view.
function updateDraftConfigMoveButtons(blockElement) {
  const section = document.querySelector('[data-config-section="position"]');
  section?.classList.toggle('is-hidden', !blockElement);
  if (!blockElement) return;
  const siblings = Array.from(blockElement.parentElement?.children || []).filter((child) => child.classList.contains('draft-block'));
  const index = siblings.indexOf(blockElement);
  const locked = state.submissionDraftBlocksLocked || isTemplatePositionLocked(blockElement.dataset.blockId);
  const can = {
    up: index > 0,
    down: index !== -1 && index < siblings.length - 1,
    out: Boolean(blockElement.parentElement?.closest('.draft-block')),
    in: index > 0 && isDraftSectionElement(siblings[index - 1]),
  };
  draftConfigMoveButtons.forEach((button) => {
    button.disabled = locked || !can[button.dataset.moveBlock];
  });
}

function updateDraftConfigSidebar() {
  if (!submissionDraftConfig) return;
  const context = getSelectedDraftBlockContext();
  if (!context || !submissionDraftEditor) {
    if (submissionDraftConfigTitle) submissionDraftConfigTitle.textContent = 'Select a block';
    if (submissionDraftConfigSubtitle) {
      submissionDraftConfigSubtitle.textContent = 'Adjust inherited or manual settings for the selected block.';
    }
    updateDraftRightSidebarVisibility();
    return;
  }
  const { block, defaults, parentMap } = context;
  const isRootBlock = block.id === DRAFT_ROOT_BLOCK_ID;
  const isSectionBlock = isSectionMarginBlock(block);
  const supportsMargins = isRootBlock || isSectionBlock;
  const blockElement = isRootBlock
    ? submissionDraftEditor
    : submissionDraftEditor.querySelector(`.draft-block[data-block-id="${block.id}"]`);
  if (submissionDraftConfigTitle) {
    submissionDraftConfigTitle.textContent = getDraftBlockTitle(block, 1) || 'Block configuration';
  }
  if (submissionDraftConfigSubtitle) {
    const modeLabel = block.config?.mode === 'manual' ? 'Manual overrides enabled.' : 'Auto inherits from parents.';
    submissionDraftConfigSubtitle.textContent = modeLabel;
  }
  updateDraftConfigMoveButtons(isRootBlock ? null : blockElement);
  const mode = block.config?.mode === 'manual' ? 'manual' : 'auto';
  draftConfigModeButtons.forEach((button) => {
    const isActive = button.dataset.configMode === mode;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
  const effective = getEffectiveBlockConfig(block, defaults, parentMap);
  const stored = getStoredBlockConfig(block, defaults);
  const display = stored || effective;
  const supportsText = blockSupportsTextStyling(block);
  const supportsLineBreakOptions = block.type === 'line-break';
  const supportsNavTitle = block.type !== 'root';
  if (draftConfigTextSection) {
    draftConfigTextSection.classList.toggle('is-hidden', !supportsText);
  }
  if (draftConfigMarginsSection) {
    draftConfigMarginsSection.classList.toggle('is-hidden', !supportsMargins);
  }
  if (draftConfigLineBreakSection) {
    draftConfigLineBreakSection.classList.toggle('is-hidden', !supportsLineBreakOptions);
  }
  if (draftConfigMarginsRootOnlyRow) {
    draftConfigMarginsRootOnlyRow.classList.toggle('hidden', !isRootBlock);
  }
  if (draftConfigDocumentSection) {
    draftConfigDocumentSection.classList.toggle('is-hidden', !isRootBlock);
  }
  if (draftConfigMarginsNote) {
    draftConfigMarginsNote.textContent = supportsMargins
      ? 'Applies in Review renders only.'
      : 'Available for document root and section blocks.';
  }
  if (draftConfigMarginsSectionNote) {
    draftConfigMarginsSectionNote.classList.toggle('hidden', !isSectionBlock);
  }
  const shouldDisable = mode === 'auto';
  [
    draftConfigFontFamily,
    draftConfigFontSize,
    draftConfigFontWeight,
    draftConfigFontStyle,
    draftConfigLineHeight,
    draftConfigIndent,
    draftConfigRole,
    draftConfigRenderHint,
    draftConfigNavTitle,
    draftConfigMarginSides,
    draftConfigMarginTop,
    draftConfigMarginBottom,
    draftConfigLineWidthFraction,
    draftConfigLineJustify,
    draftConfigLineStyle,
    draftConfigLineBold,
    draftConfigLineCount,
    draftConfigPageSize,
    draftConfigPageOrientation,
    draftConfigPageNumberingEnabled,
    draftConfigPageNumberingPosition,
    draftConfigLineNumberingEnabled,
    draftConfigPageBorderEnabled,
    draftConfigHeaderText,
    draftConfigFooterText,
  ]
    .filter(Boolean)
    .forEach((input) => {
      if (input === draftConfigMarginTop || input === draftConfigMarginBottom) {
        input.disabled = shouldDisable || !isRootBlock;
        return;
      }
      if (input === draftConfigMarginSides) {
        input.disabled = shouldDisable || !supportsMargins;
        return;
      }
      if (
        input === draftConfigLineWidthFraction ||
        input === draftConfigLineJustify ||
        input === draftConfigLineStyle ||
        input === draftConfigLineBold ||
        input === draftConfigLineCount
      ) {
        input.disabled = shouldDisable || !supportsLineBreakOptions;
        return;
      }
      if (
        input === draftConfigPageSize ||
        input === draftConfigPageOrientation ||
        input === draftConfigPageNumberingEnabled ||
        input === draftConfigPageNumberingPosition ||
        input === draftConfigLineNumberingEnabled ||
        input === draftConfigPageBorderEnabled ||
        input === draftConfigHeaderText ||
        input === draftConfigFooterText
      ) {
        input.disabled = shouldDisable || !isRootBlock;
        return;
      }
      if (input === draftConfigNavTitle) {
        input.disabled = !supportsNavTitle;
        return;
      }
      input.disabled = shouldDisable;
    });
  if (draftConfigFontFamily) draftConfigFontFamily.value = display.textStyle.fontFamily;
  if (draftConfigFontSize) draftConfigFontSize.value = display.textStyle.fontSize;
  if (draftConfigFontWeight) draftConfigFontWeight.value = display.textStyle.fontWeight;
  if (draftConfigFontStyle) draftConfigFontStyle.value = display.textStyle.fontStyle;
  if (draftConfigLineHeight) draftConfigLineHeight.value = display.textStyle.lineHeight;
  if (draftConfigIndent) draftConfigIndent.value = String(display.metadata.indentLevel ?? 0);
  if (draftConfigRole) draftConfigRole.value = display.metadata.role;
  if (draftConfigRenderHint) draftConfigRenderHint.value = display.metadata.renderHint;
  if (draftConfigNavTitle) {
    draftConfigNavTitle.value = supportsNavTitle ? String(block.title || display.metadata.navTitle || '') : '';
  }
  const lineBreakDisplay = display.metadata.lineBreak || DRAFT_DEFAULT_CONFIG.metadata.lineBreak;
  if (draftConfigLineWidthFraction) draftConfigLineWidthFraction.value = lineBreakDisplay.widthFraction || '1';
  if (draftConfigLineJustify) draftConfigLineJustify.value = lineBreakDisplay.justify || 'center';
  if (draftConfigLineStyle) draftConfigLineStyle.value = lineBreakDisplay.style || 'basic';
  if (draftConfigLineBold) draftConfigLineBold.value = String(Boolean(lineBreakDisplay.bold));
  if (draftConfigLineCount) {
    const countValue = Number.parseInt(String(lineBreakDisplay.count ?? 1), 10);
    draftConfigLineCount.value = String([1, 3, 5, 7].includes(countValue) ? countValue : 1);
  }
  if (
    draftConfigPageSize ||
    draftConfigPageOrientation ||
    draftConfigPageNumberingEnabled ||
    draftConfigPageNumberingPosition ||
    draftConfigLineNumberingEnabled ||
    draftConfigPageBorderEnabled ||
    draftConfigHeaderText ||
    draftConfigFooterText
  ) {
    const pageDefaults = DRAFT_DEFAULT_CONFIG.metadata.page;
    const pageNumberingDefaults = DRAFT_DEFAULT_CONFIG.metadata.pageNumbering;
    const lineNumberingDefaults = DRAFT_DEFAULT_CONFIG.metadata.lineNumbering;
    const pageBorderDefaults = DRAFT_DEFAULT_CONFIG.metadata.pageBorder;
    const pageDisplay = { ...pageDefaults, ...(display.metadata.page || {}) };
    const pageNumberingDisplay = { ...pageNumberingDefaults, ...(display.metadata.pageNumbering || {}) };
    const lineNumberingDisplay = { ...lineNumberingDefaults, ...(display.metadata.lineNumbering || {}) };
    const pageBorderDisplay = { ...pageBorderDefaults, ...(display.metadata.pageBorder || {}) };
    if (draftConfigPageSize) draftConfigPageSize.value = pageDisplay.size;
    if (draftConfigPageOrientation) draftConfigPageOrientation.value = pageDisplay.orientation;
    if (draftConfigPageNumberingEnabled) {
      draftConfigPageNumberingEnabled.value = String(Boolean(pageNumberingDisplay.enabled));
    }
    if (draftConfigPageNumberingPosition) draftConfigPageNumberingPosition.value = pageNumberingDisplay.position;
    if (draftConfigLineNumberingEnabled) {
      draftConfigLineNumberingEnabled.value = String(Boolean(lineNumberingDisplay.enabled));
    }
    if (draftConfigPageBorderEnabled) {
      draftConfigPageBorderEnabled.value = String(Boolean(pageBorderDisplay.enabled));
    }
    if (draftConfigHeaderText) draftConfigHeaderText.value = String(display.metadata.header || '');
    if (draftConfigFooterText) draftConfigFooterText.value = String(display.metadata.footer || '');
  }
  if (draftConfigMarginSides || draftConfigMarginTop || draftConfigMarginBottom) {
    const marginDisplay = display.metadata.margins || { sides: 0, top: 0, bottom: 0 };
    const defaultMargins = { sides: 0, top: 0, bottom: 0 };
    const activeMargins =
      isSectionBlock && mode === 'auto' ? defaultMargins : { ...defaultMargins, ...marginDisplay };
    if (draftConfigMarginSides) {
      draftConfigMarginSides.value = String(activeMargins.sides ?? 0);
    }
    if (draftConfigMarginTop) {
      draftConfigMarginTop.value = String(isRootBlock ? activeMargins.top ?? 0 : 0);
    }
    if (draftConfigMarginBottom) {
      draftConfigMarginBottom.value = String(isRootBlock ? activeMargins.bottom ?? 0 : 0);
    }
  }
  if (draftConfigDeleteBlock) {
    const canDelete = !isRootBlock;
    draftConfigDeleteBlock.disabled = !canDelete;
  }
  updateDraftRightSidebarVisibility();
}

function setupSubmissionPacketEditor() {
  setupSubmissionPacketSidebar();
  setupSubmissionPacketList();
}

function setupSubmissionPacketSidebar() {
  if (submissionPacketSearchInput) {
    submissionPacketSearchInput.addEventListener('input', () => {
      renderSubmissionPacketSidebar();
    });
  }
  if (submissionPacketSearchClear) {
    submissionPacketSearchClear.addEventListener('click', () => {
      if (submissionPacketSearchInput) submissionPacketSearchInput.value = '';
      renderSubmissionPacketSidebar();
    });
  }
  [submissionPacketFilterType].forEach((control) => {
    if (!control) return;
    control.addEventListener('change', () => {
      renderSubmissionPacketSidebar();
    });
  });
}

function setupSubmissionPacketList() {
  if (!submissionPacketList) return;

  // Track drag enter/leave depth to avoid flicker from child elements
  let dragEnterDepth = 0;

  submissionPacketList.addEventListener('dragenter', (event) => {
    event.preventDefault();
    dragEnterDepth += 1;
    if (dragEnterDepth === 1) {
      submissionPacketList.classList.add('is-drop-target');
    }
  });

  submissionPacketList.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      // Only accept JSON payloads (sidebar items)
      const types = event.dataTransfer.types || [];
      if (types.includes('application/json')) {
        event.dataTransfer.dropEffect = 'copy';
      } else {
        event.dataTransfer.dropEffect = 'none';
      }
    }
  });

  submissionPacketList.addEventListener('dragleave', () => {
    dragEnterDepth -= 1;
    if (dragEnterDepth <= 0) {
      dragEnterDepth = 0;
      submissionPacketList.classList.remove('is-drop-target');
    }
  });

  submissionPacketList.addEventListener('drop', (event) => {
    event.preventDefault();
    dragEnterDepth = 0;
    submissionPacketList.classList.remove('is-drop-target');

    const raw = event.dataTransfer?.getData('application/json');
    if (!raw) {
      // Not a valid packet item drop - ignore
      return;
    }

    try {
      const payload = JSON.parse(raw);
      const itemId = payload && typeof payload === 'object' ? payload.id : null;
      const item = itemId ? sidebarItemIndex.get(itemId) : payload;
      if (!item) return;
      addItemToSubmissionPacketDraft(item);
    } catch (error) {
      console.warn('Unable to read submission packet item.', error);
    }
  });
}

/**
 * SUBMISSION STATE MACHINE
 *
 * States:
 *   - 'draft': Submission is being edited. Draft content can be modified.
 *   - 'review': Submission has been exported with a Review render.
 *
 * Valid transitions:
 *   - draft -> review: via beginSubmissionReviewExport() after validation passes
 *   - review -> draft: via returnSubmissionToDraft() (Redraft)
 *
 * Invariants:
 *   1. status must be 'draft' or 'review' (no other values)
 *   2. Review state implies reviewRenders.length > 0 and activeReviewRenderId is set
 *   3. Draft state does NOT require reviewRenders to be empty (previous renders preserved)
 *   4. Redraft preserves all reviewRenders as historical snapshots
 *   5. Each reviewRender must have id, snapshotId, documents[], validationReport
 *   6. draftAst, draftContent, draftText remain intact during Redraft
 */

const VALID_SUBMISSION_STATUSES = new Set(['draft', 'review']);

function normalizeSubmission(submission) {
  if (!submission || typeof submission !== 'object') return null;

  // Enforce valid status
  let status = submission.status || 'draft';
  if (!VALID_SUBMISSION_STATUSES.has(status)) {
    console.warn(`Invalid submission status "${status}", resetting to "draft"`);
    status = 'draft';
  }

  // Normalize reviewRenders array
  const reviewRenders = Array.isArray(submission.reviewRenders)
    ? submission.reviewRenders.filter(
        (r) => r && typeof r === 'object' && r.id && r.snapshotId
      ).map((render) => ({
        ...render,
        html: typeof render.html === 'string' ? sanitizeDraftHtml(render.html) : '',
        documents: Array.isArray(render.documents)
          ? render.documents.map((document) => ({
              ...document,
              html: typeof document.html === 'string' ? sanitizeDraftHtml(document.html) : '',
            }))
          : [],
      }))
    : [];

  // Validate Review state invariant: must have renders and active render ID
  let activeReviewRenderId = submission.activeReviewRenderId || null;
  if (status === 'review') {
    if (reviewRenders.length === 0) {
      console.warn('Submission in review status but has no reviewRenders, resetting to draft');
      status = 'draft';
      activeReviewRenderId = null;
    } else if (!activeReviewRenderId || !reviewRenders.find((r) => r.id === activeReviewRenderId)) {
      // Auto-repair: set to latest render
      activeReviewRenderId = reviewRenders[reviewRenders.length - 1].id;
    }
  }

  const sanitizeAstNode = (node) => {
    if (!node || typeof node !== 'object') return node;
    return {
      ...node,
      html: typeof node.html === 'string' ? sanitizeDraftHtml(node.html) : node.html,
      children: Array.isArray(node.children) ? node.children.map(sanitizeAstNode) : node.children,
    };
  };
  const sanitizedDraftAst = submission.draftAst?.root
    ? { ...submission.draftAst, root: sanitizeAstNode(submission.draftAst.root) }
    : Array.isArray(submission.draftAst?.blocks)
      ? { ...submission.draftAst, blocks: submission.draftAst.blocks.map(sanitizeAstNode) }
      : submission.draftAst;

  return {
    ...submission,
    draftContent: typeof submission.draftContent === 'string' ? sanitizeDraftHtml(submission.draftContent) : '',
    draftAst: sanitizedDraftAst,
    status,
    reviewRenders,
    activeReviewRenderId,
    lastDraftUpdatedAt: submission.lastDraftUpdatedAt || submission.createdAt || null,
    submissionType: String(submission.submissionType || '').trim(),
    metadata: {
      ...(submission.metadata && typeof submission.metadata === 'object' ? submission.metadata : {}),
      submissionType: String((submission.metadata && submission.metadata.submissionType) || submission.submissionType || '').trim(),
    },
  };
}

/**
 * Validates submission state invariants. Returns array of issues.
 */
function validateSubmissionInvariants(submission) {
  const issues = [];
  if (!submission) return ['Submission is null or undefined'];

  if (!VALID_SUBMISSION_STATUSES.has(submission.status)) {
    issues.push(`Invalid status: "${submission.status}"`);
  }

  if (submission.status === 'review') {
    if (!Array.isArray(submission.reviewRenders) || submission.reviewRenders.length === 0) {
      issues.push('Review status requires at least one reviewRender');
    }
    if (!submission.activeReviewRenderId) {
      issues.push('Review status requires activeReviewRenderId');
    } else {
      const hasActiveRender = submission.reviewRenders?.some(
        (r) => r.id === submission.activeReviewRenderId
      );
      if (!hasActiveRender) {
        issues.push('activeReviewRenderId does not match any reviewRender');
      }
    }
  }

  // Validate each reviewRender structure
  if (Array.isArray(submission.reviewRenders)) {
    submission.reviewRenders.forEach((render, index) => {
      if (!render.id) issues.push(`reviewRender[${index}] missing id`);
      if (!render.snapshotId) issues.push(`reviewRender[${index}] missing snapshotId`);
      if (!Array.isArray(render.documents)) issues.push(`reviewRender[${index}] missing documents`);
    });
  }

  return issues;
}


function loadGlobalSettings() {
  const raw = localStorage.getItem('globalSettings');
  if (!raw) return { orgName: '', notes: '', documentStructureMode: DOCUMENT_STRUCTURE_MODES.STRICT };
  try {
    const parsed = JSON.parse(raw);
    return {
      orgName: typeof parsed?.orgName === 'string' ? parsed.orgName : '',
      notes: typeof parsed?.notes === 'string' ? parsed.notes : '',
      documentStructureMode:
        parsed?.documentStructureMode === DOCUMENT_STRUCTURE_MODES.ADVANCED
          ? DOCUMENT_STRUCTURE_MODES.ADVANCED
          : parsed?.enforceLegalDocMlStructure === true
          ? DOCUMENT_STRUCTURE_MODES.STRICT
          : DOCUMENT_STRUCTURE_MODES.STRICT,
    };
  } catch (error) {
    console.warn('Unable to parse global settings from localStorage.', error);
    return { orgName: '', notes: '', documentStructureMode: DOCUMENT_STRUCTURE_MODES.STRICT };
  }
}

function saveGlobalSettings(settings) {
  localStorage.setItem(
    'globalSettings',
    JSON.stringify({
      orgName: typeof settings?.orgName === 'string' ? settings.orgName : '',
      notes: typeof settings?.notes === 'string' ? settings.notes : '',
      documentStructureMode:
        settings?.documentStructureMode === DOCUMENT_STRUCTURE_MODES.ADVANCED
          ? DOCUMENT_STRUCTURE_MODES.ADVANCED
          : DOCUMENT_STRUCTURE_MODES.STRICT,
    }),
  );
}

function getDocumentStructureMode() {
  const settings = state.globalSettings && typeof state.globalSettings === 'object'
    ? state.globalSettings
    : loadGlobalSettings();
  return settings?.documentStructureMode === DOCUMENT_STRUCTURE_MODES.ADVANCED
    ? DOCUMENT_STRUCTURE_MODES.ADVANCED
    : DOCUMENT_STRUCTURE_MODES.STRICT;
}

function isStrictModeEnabled() {
  return false;
}

function isLegalDocMlEnforced() {
  return false;
}

function getSubmissionStructureIssues(submission) {
  if (!submission) return [];
  const issues = [];
  const ast = ensureSubmissionDraftAst(submission);
  const structural = validateLegalDocMlAst(ast, { enforce: true });
  structural.errors.forEach((message) => issues.push(message));

  const template = (state.submissionTemplates || []).find((entry) => entry.id === submission.templateId);
  const approvedTemplate = template && template.approved === true;
  if (!approvedTemplate) {
    issues.push('Submission does not use an approved template for Strict Mode.');
  }

  if (isStrictModeEnabled() && template?.rules?.requiredBlocks) {
    const requiredKeys = collectTemplateRequiredBlockKeys(template.structure || []);
    const draftKeys = collectTemplateRequiredBlockKeys(getDraftAstRoot(ast)?.children || []);
    requiredKeys.forEach((key) => {
      if (!draftKeys.has(key)) {
        issues.push(`Template required block missing: ${key}.`);
      }
    });
  }
  if (isStrictModeEnabled() && template?.rules?.fixedOrder) {
    const expectedOrder = collectTemplateBlockOrder(template.structure || []);
    const draftOrder = collectTemplateBlockOrder(getDraftAstRoot(ast)?.children || []);
    const expected = expectedOrder.join(' > ');
    const actual = draftOrder.slice(0, expectedOrder.length).join(' > ');
    if (expected && expected !== actual) {
      issues.push('Template fixed block ordering was changed.');
    }
  }
  return issues;
}

function evaluateStrictModeCompatibility() {
  const affected = [];
  (state.submissions || []).forEach((submission) => {
    const issues = getSubmissionStructureIssues(submission);
    if (issues.length) {
      affected.push({ submission, issues });
    }
  });
  return affected;
}

function attemptAutoConvertSubmissionsForStrictMode(affected) {
  const converted = [];
  const failed = [];
  (affected || []).forEach((entry) => {
    const submission = entry.submission;
    const templates = getSubmissionTemplatesForType(submission.submissionType).filter((template) => template.approved === true);
    const defaultTemplate = templates.find((template) => template.isDefault) || templates[0] || null;
    if (!defaultTemplate) {
      failed.push(`${submission.title}: No approved template for this submission type.`);
      return;
    }
    const ast = normalizeDraftAstStructure({ blocks: cloneTemplateBlocks(defaultTemplate.structure || []) });
    const html = renderDraftAstToHtml(ast);
    const text = getCanonicalDraftText(ast);
    const idx = state.submissions.findIndex((item) => item.id === submission.id);
    if (idx === -1) {
      failed.push(`${submission.title}: Submission not found during conversion.`);
      return;
    }
    state.submissions[idx] = {
      ...state.submissions[idx],
      draftAst: ast,
      draftContent: html,
      draftText: text,
      templateId: defaultTemplate.id,
      lastDraftUpdatedAt: new Date().toISOString(),
    };
    converted.push(submission.title);
  });
  if (converted.length) {
    scheduleSubmissionsSave();
  }
  return { converted, failed };
}

function attemptDocumentStructureModeSwitch(nextMode) {
  const targetMode = nextMode === DOCUMENT_STRUCTURE_MODES.ADVANCED
    ? DOCUMENT_STRUCTURE_MODES.ADVANCED
    : DOCUMENT_STRUCTURE_MODES.STRICT;
  const currentMode = getDocumentStructureMode();
  if (targetMode === currentMode) return true;

  if (targetMode === DOCUMENT_STRUCTURE_MODES.STRICT) {
    const affected = evaluateStrictModeCompatibility();
    if (affected.length) {
      const issueSummary = affected
        .map((entry, index) => `${index + 1}. ${entry.submission.title} (${entry.issues[0]})`)
        .join('\n');
      const shouldConvert = window.confirm(
        `Strict Mode cannot be enabled until all submissions comply.

Affected submissions:
${issueSummary}

Click OK to attempt auto-conversion to approved templates, or Cancel to keep current mode.`,
      );
      if (!shouldConvert) return false;
      const conversion = attemptAutoConvertSubmissionsForStrictMode(affected);
      if (conversion.failed.length) {
        notify.error({
          title: 'Strict Mode switch blocked',
          description: conversion.failed[0],
        });
        return false;
      }
      notify.success({
        title: 'Auto-conversion complete',
        description: `Converted ${conversion.converted.length} submission(s) to approved templates.`,
      });
    }
  }

  state.globalSettings = {
    ...(state.globalSettings || {}),
    documentStructureMode: targetMode,
  };
  saveGlobalSettings(state.globalSettings);
  renderTemplateList();
  updateSubmissionDraftView();
  notify.success({
    title: 'Document structure mode updated',
    description: targetMode === DOCUMENT_STRUCTURE_MODES.STRICT ? 'Strict Mode enabled.' : 'Advanced Mode enabled.',
  });
  return true;
}

function validateSubmissionAstStructure(ast) {
  const enforce = isLegalDocMlEnforced();
  return validateLegalDocMlAst(ast, { enforce });
}


function loadSubmissions() {
  const raw = localStorage.getItem('submissions');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((submission) => normalizeSubmission(submission)).filter(Boolean);
  } catch (error) {
    return [];
  }
}

function saveSubmissionsNow() {
  localStorage.setItem('submissions', JSON.stringify(state.submissions));
  notifyLocalWrite('documents');
}

function scheduleSubmissionsSave() {
  window.clearTimeout(submissionsSaveTimeout);
  submissionsSaveTimeout = window.setTimeout(() => {
    try {
      saveSubmissionsNow();
      if (submissionDraftStatus) submissionDraftStatus.textContent = 'Draft changes saved.';
    } catch (error) {
      if (submissionDraftStatus) submissionDraftStatus.textContent = 'Draft not saved. Keep this page open and edit again to retry.';
      notify.error({ title: 'Draft could not be saved', description: error.message });
    } finally {
      submissionsSaveTimeout = null;
    }
  }, 500);
}

function flushSubmissionsSave() {
  if (submissionsSaveTimeout) {
    window.clearTimeout(submissionsSaveTimeout);
    submissionsSaveTimeout = null;
  }
  saveSubmissionsNow();
}

// Documents (screens/documents.js) and everything else render from state.
function renderSubmissions() {
  invalidate();
}

function openSubmissionDraft(submissionId) {
  state.selectedSubmissionId = submissionId;
  state.submissionDraftView = 'document';
  state.submissionInsertionTab = 'data';
  const submission = getSelectedSubmission();
  if (submission && submission.status === 'review') {
    state.submissionReviewDocId = 'main';
    renderSubmissionReview();
    updateSubmissionStatusDashboard();
    setActiveView('submission-review');
  } else {
    renderSubmissionDraft();
    updateSubmissionStatusDashboard();
    setActiveView('submission-draft');
    resetSubmissionDraftSidebarToggle();
    if (!hasMeaningfulDraftContent(submission)) {
      window.requestAnimationFrame(() => beginDraftFromTemplate());
    }
  }
}

function updateSubmissionStatusDashboard() {
  const submission = getSelectedSubmission();
  if (!submission) return;

  const now = new Date();
  const submissionDate = getSubmissionDate(submission);
  const isOverdue = !submission.completedAt && submissionDate < now;
  const hasContent = hasMeaningfulDraftContent(submission);
  const hasValidationErrors = false; // Could be extended with actual validation
  const isInReview = submission.status === 'review';
  const isCompleted = Boolean(submission.completedAt);

  // Update status badge
  if (submissionStatusBadge) {
    submissionStatusBadge.className = 'submission-status__badge';
    if (isCompleted) {
      submissionStatusBadge.textContent = 'Ready';
      submissionStatusBadge.classList.add('submission-status__badge--submitted');
    } else if (isInReview) {
      submissionStatusBadge.textContent = 'Review';
      submissionStatusBadge.classList.add('submission-status__badge--review');
    } else if (submission.previousDraftId) {
      submissionStatusBadge.textContent = 'Redrafting';
      submissionStatusBadge.classList.add('submission-status__badge--previous');
    } else {
      submissionStatusBadge.textContent = 'Draft';
      submissionStatusBadge.classList.add('submission-status__badge--draft');
    }
  }

  // Update title and meta
  if (submissionStatusTitle) {
    submissionStatusTitle.textContent = submission.title || 'Untitled submission';
  }
  if (submissionStatusMeta) {
    submissionStatusMeta.textContent = submission.description || '';
  }

  // Update deadline badge
  if (submissionDeadlineBadge) {
    if (submission.date) {
      const dateText = submissionDate.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const timeText = submission.time ? submissionDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      submissionDeadlineBadge.textContent = `Due: ${dateText}${timeText ? ' at ' + timeText : ''}`;
      submissionDeadlineBadge.className = 'submission-status__deadline';
      if (isOverdue) {
        submissionDeadlineBadge.classList.add('submission-status__deadline--overdue');
        submissionDeadlineBadge.textContent += ' (Overdue)';
      }
    } else {
      submissionDeadlineBadge.textContent = '';
    }
  }

  // Update next action text
  if (submissionNextActionText) {
    if (isCompleted) {
      submissionNextActionText.textContent = 'Ready to file';
    } else if (isInReview) {
      submissionNextActionText.textContent = 'Review and finalize';
    } else if (!hasContent) {
      submissionNextActionText.textContent = 'Add draft content';
    } else if (hasValidationErrors) {
      submissionNextActionText.textContent = 'Fix validation errors';
    } else {
      submissionNextActionText.textContent = 'Move to review';
    }
  }

  // Update checklist
  const checklistItems = [
    { id: 'content', complete: hasContent, el: checkContent },
    { id: 'validation', complete: !hasValidationErrors, el: checkValidation },
    { id: 'review', complete: isInReview || isCompleted, el: checkReview },
  ];

  let completedCount = 0;
  checklistItems.forEach(({ complete, el }) => {
    if (complete) completedCount++;
    if (el) {
      const parent = el.closest('.submission-status__checklist-item');
      if (parent) parent.classList.toggle('is-complete', complete);
      el.innerHTML = complete ? '&#10003;' : '&#9711;';
    }
  });

  if (submissionChecklistProgress) {
    submissionChecklistProgress.textContent = `${completedCount} of ${checklistItems.length}`;
  }

  // Update primary action buttons
  // File → Begin draft also replaces a draft (after asking), so it stays
  // available once there is content.
  if (submissionBeginDraft) {
    submissionBeginDraft.classList.toggle('hidden', isInReview || isCompleted);
  }
  // The Review screen's own action: record that the filing is final and
  // ready. Drafts move to Review from the editor bar.
  const reviewStatus = document.getElementById('submission-review-status');
  if (reviewStatus) {
    reviewStatus.textContent = isCompleted ? 'Ready' : 'Review';
    reviewStatus.classList.toggle('submission-status__badge--review', !isCompleted);
    reviewStatus.classList.toggle('submission-status__badge--submitted', isCompleted);
  }
  if (submissionPrimaryAction) {
    submissionPrimaryAction.classList.toggle('hidden', !isInReview || isCompleted);
    submissionPrimaryAction.disabled = !isInReview || isCompleted;
  }

  if (submissionSecondaryAction) {
    if (isInReview && !isCompleted) {
      submissionSecondaryAction.textContent = 'Redraft';
      submissionSecondaryAction.classList.remove('hidden');
    } else {
      submissionSecondaryAction.classList.add('hidden');
    }
  }

  if (submissionExportAction) {
    if (isInReview || isCompleted) {
      submissionExportAction.classList.remove('hidden');
    } else {
      submissionExportAction.classList.add('hidden');
    }
  }
}

function loadCitationSettings() {
  // Detection is on until switched off.
  const raw = localStorage.getItem(citationSettingsKey);
  if (!raw) {
    return { autoDetect: true, improve: false };
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      autoDetect: parsed?.autoDetect !== false,
      improve: Boolean(parsed?.improve),
    };
  } catch (error) {
    return { autoDetect: true, improve: false };
  }
}

function saveCitationSettings() {
  localStorage.setItem(
    citationSettingsKey,
    JSON.stringify({ autoDetect: citationAutoDetectEnabled, improve: citationImproveEnabled }),
  );
}

function extractDraftTextFromHtml(html) {
  if (!html) return '';
  const container = document.createElement('div');
  container.innerHTML = html;
  return normalizeDraftText(container.innerText || container.textContent || '');
}

function stripCitationMarkupFromElement(element) {
  const clone = element.cloneNode(true);
  clone.querySelectorAll('.citation-highlight').forEach((node) => {
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) {
      parent.insertBefore(node.firstChild, node);
    }
    parent.removeChild(node);
  });
  return clone.innerHTML;
}

function getBlockCitationText(blockElement) {
  if (!blockElement) return '';
  const contentElement = getDraftBlockContentElement(blockElement) || blockElement;
  const cleanHtml = stripCitationMarkupFromElement(contentElement);
  return extractDraftTextFromHtml(cleanHtml);
}

function hashCitationText(text) {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
  }
  return `${text.length}-${hash}`;
}

function normalizeCitationManualText(text) {
  return text.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
}

function getCitationCacheKey(blockId, textHash) {
  return `${blockId}:${textHash}`;
}

function getCitationOverrides(blockId, textHash) {
  const key = getCitationCacheKey(blockId, textHash);
  const existing = draftCitationOverrides.get(key);
  if (existing) return existing;
  const next = { ignored: new Set(), added: [] };
  draftCitationOverrides.set(key, next);
  return next;
}

function createCitationKey(match) {
  return `${match.start}-${match.end}-${match.normalized}-${match.kind}`;
}

function getCitationMatchesForBlock(blockId, text) {
  const textHash = hashCitationText(text);
  const cacheKey = getCitationCacheKey(blockId, textHash);
  const cached = draftCitationCache.get(cacheKey);
  if (cached) {
    return { matches: cached, textHash };
  }
  const matches = detectCitations(text);
  draftCitationCache.set(cacheKey, matches);
  return { matches, textHash };
}

function clearCitationHighlights(blockElement) {
  blockElement.querySelectorAll('.citation-highlight').forEach((node) => {
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) {
      parent.insertBefore(node.firstChild, node);
    }
    parent.removeChild(node);
  });
}

function getDomPositionForOffset(root, offset) {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node) => {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    },
  );
  let remaining = offset;
  let current = walker.nextNode();
  while (current) {
    const length = current.nodeType === Node.TEXT_NODE ? current.nodeValue.length : 1;
    if (remaining <= length) {
      if (current.nodeType === Node.TEXT_NODE) {
        return { node: current, offset: remaining };
      }
      const parent = current.parentNode;
      if (!parent) return null;
      const index = Array.prototype.indexOf.call(parent.childNodes, current);
      return { node: parent, offset: index + 1 };
    }
    remaining -= length;
    current = walker.nextNode();
  }
  if (root.lastChild) {
    return { node: root, offset: root.childNodes.length };
  }
  return { node: root, offset: 0 };
}

function applyCitationHighlights(blockElement, ranges) {
  clearCitationHighlights(blockElement);
  if (!citationHighlightsEnabled || ranges.length === 0) return;
  const ordered = [...ranges].sort((a, b) => b.start - a.start || b.end - a.end);
  ordered.forEach((range) => {
    const startPos = getDomPositionForOffset(blockElement, range.start);
    const endPos = getDomPositionForOffset(blockElement, range.end);
    if (!startPos || !endPos) return;
    if (startPos.node === endPos.node && startPos.offset === endPos.offset) return;
    const domRange = document.createRange();
    domRange.setStart(startPos.node, startPos.offset);
    domRange.setEnd(endPos.node, endPos.offset);
    const wrapper = document.createElement('span');
    wrapper.className = 'citation-highlight';
    wrapper.dataset.citationKey = range.key;
    wrapper.dataset.citationKind = range.kind || '';
    if (range.isManual) {
      wrapper.dataset.citationManual = 'true';
      wrapper.title = 'Alt-click to toggle citation highlight';
    } else {
      wrapper.title = 'Alt-click to toggle citation highlight';
    }
    const contents = domRange.extractContents();
    wrapper.appendChild(contents);
    domRange.insertNode(wrapper);
  });
}

function buildCitationRanges(blockElement) {
  if (!blockElement) return { ranges: [], count: 0 };
  const blockId = blockElement.dataset.blockId;
  const text = getBlockCitationText(blockElement);
  if (!blockId || !text) return { ranges: [], count: 0 };
  const textHash = hashCitationText(text);
  const matches = citationAutoDetectEnabled ? getCitationMatchesForBlock(blockId, text).matches : [];
  const overrides = getCitationOverrides(blockId, textHash);
  const ignoredKeys = overrides.ignored;
  const baseRanges = matches
    .map((match) => ({ ...match, key: createCitationKey(match), isManual: false }))
    .filter((match) => !ignoredKeys.has(match.key));
  const manualRanges = overrides.added.map((manual) => ({ ...manual, isManual: true }));
  return {
    ranges: [...baseRanges, ...manualRanges].sort((a, b) => a.start - b.start || b.end - a.end),
    count: baseRanges.length + manualRanges.length,
  };
}

function refreshDraftCitationHighlights() {
  if (!submissionDraftEditor || state.submissionDraftView !== 'block') return;
  const blocks = Array.from(submissionDraftEditor.querySelectorAll('.draft-block'));
  let total = 0;
  blocks.forEach((blockElement) => {
    const { ranges, count } = buildCitationRanges(blockElement);
    total += count;
    const contentElement = getDraftBlockContentElement(blockElement) || blockElement;
    applyCitationHighlights(contentElement, ranges);
  });
  if (submissionDraftCitationsCount) {
    submissionDraftCitationsCount.textContent = String(total);
  }
}

function getSelectionOffsetsInBlock(blockElement) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (range.collapsed) return null;
  if (!blockElement.contains(range.startContainer) || !blockElement.contains(range.endContainer)) return null;
  const getNormalizedRangeText = (textRange) => {
    const fragment = textRange.cloneContents();
    const container = document.createElement('div');
    container.appendChild(fragment);
    return extractDraftTextFromHtml(container.innerHTML);
  };
  const preRange = range.cloneRange();
  preRange.selectNodeContents(blockElement);
  preRange.setEnd(range.startContainer, range.startOffset);
  const start = getNormalizedRangeText(preRange).length;
  const selectedText = getNormalizedRangeText(range);
  const end = start + selectedText.length;
  return { start, end, text: selectedText };
}

function addManualCitationHighlight() {
  if (!submissionDraftEditor) return;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  const blockElement = range.startContainer.parentElement
    ? range.startContainer.parentElement.closest('.draft-block')
    : null;
  if (!blockElement) return;
  const offsets = getSelectionOffsetsInBlock(blockElement);
  if (!offsets || offsets.start === offsets.end) return;
  const text = getBlockCitationText(blockElement);
  const blockId = blockElement.dataset.blockId;
  if (!blockId) return;
  const textHash = hashCitationText(text);
  const overrides = getCitationOverrides(blockId, textHash);
  const manualEntry = {
    start: offsets.start,
    end: offsets.end,
    raw: offsets.text,
    normalized: normalizeCitationManualText(offsets.text),
    kind: 'reporter',
    components: { manual: true },
    key: `manual-${offsets.start}-${offsets.end}-${normalizeCitationManualText(offsets.text)}`,
  };
  overrides.added.push(manualEntry);
  if (submissionDraftStatus) {
    submissionDraftStatus.textContent = 'Manual citation highlight added.';
  }
  refreshDraftCitationHighlights();
}

const DRAFT_ROOT_BLOCK_ID = 'draft-root';
const DATA_ITEM_BLOCK_TYPES = new Set(['participant', 'filing', 'evidence', 'asset']);
const DATA_CONTAINER_BLOCK_TYPES = new Set(['data']);
const PLACEHOLDER_BLOCK_TEXT = '[PLACEHOLDER]';
const LINE_BREAK_BLOCK_TEXT = 'Line break';
const PAGE_BREAK_BLOCK_TEXT = 'Page break';
const PARTICIPANT_LIST_BLOCK_TEXT = 'Participant list';
const DRAFT_DEFAULT_CONFIG = {
  textStyle: {
    fontFamily: 'Times New Roman, serif',
    fontSize: '1rem',
    fontWeight: '400',
    fontStyle: 'normal',
    lineHeight: '1.6',
  },
  metadata: {
    indentLevel: 0,
    role: 'body',
    renderHint: 'none',
    navTitle: '',
    lineBreak: {
      widthFraction: '1',
      justify: 'center',
      style: 'basic',
      bold: false,
      count: 1,
    },
    margins: {
      sides: 0,
      top: 0,
      bottom: 0,
    },
    // Document-level settings. Only meaningful -- and only ever
    // shown/editable -- on the document root block; carried in the same
    // metadata bag as everything else so they flow through the existing
    // auto/manual inheritance and Review-render config resolution.
    page: {
      size: 'letter',
      orientation: 'portrait',
    },
    pageNumbering: {
      enabled: true,
      position: 'bottom-center',
    },
    lineNumbering: {
      enabled: false,
    },
    pageBorder: {
      enabled: false,
    },
    header: '',
    footer: '',
  },
};

function normalizeDraftDefaults(overrides = {}, baseDefaults = DRAFT_DEFAULT_CONFIG) {
  return {
    textStyle: {
      ...baseDefaults.textStyle,
      ...(overrides?.textStyle || {}),
    },
    metadata: {
      ...baseDefaults.metadata,
      ...(overrides?.metadata || {}),
      lineBreak: {
        ...baseDefaults.metadata?.lineBreak,
        ...(overrides?.metadata?.lineBreak || {}),
      },
      margins: {
        ...baseDefaults.metadata?.margins,
        ...(overrides?.metadata?.margins || {}),
      },
      page: {
        ...baseDefaults.metadata?.page,
        ...(overrides?.metadata?.page || {}),
      },
      pageNumbering: {
        ...baseDefaults.metadata?.pageNumbering,
        ...(overrides?.metadata?.pageNumbering || {}),
      },
      lineNumbering: {
        ...baseDefaults.metadata?.lineNumbering,
        ...(overrides?.metadata?.lineNumbering || {}),
      },
      pageBorder: {
        ...baseDefaults.metadata?.pageBorder,
        ...(overrides?.metadata?.pageBorder || {}),
      },
    },
  };
}

function createDraftRootNode(children = []) {
  return {
    id: DRAFT_ROOT_BLOCK_ID,
    type: 'root',
    tag: 'div',
    html: '',
    text: '',
    config: { mode: 'auto' },
    children,
  };
}

function isStructuralBlockType(type) {
  return type === 'section' || type === 'data' || type === 'legal-structure' || type === 'root' || type === 'split-line'
    || Object.hasOwn(LEGACY_STRUCTURED_SECTION_TYPES, type);
}

function isSectionMarginBlock(block) {
  if (!block) return false;
  if (block.id === DRAFT_ROOT_BLOCK_ID) return false;
  if (block.type === 'section') return true;
  if (block.type === 'legal-structure') return true;
  return /^h[1-6]$/.test(block.tag || '');
}

function parseMarginInput(value) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isDataItemBlockType(type) {
  return DATA_ITEM_BLOCK_TYPES.has(type);
}

function isDataContainerBlockType(type) {
  return DATA_CONTAINER_BLOCK_TYPES.has(type);
}

function getActiveCampaignIdForDraft() {
  const submission = getSelectedSubmission?.() || null;
  return submission?.campaign_id || state.selectedCampaignId || null;
}

function getActiveCampaignParticipants() {
  const campaignId = getActiveCampaignIdForDraft();
  if (!campaignId) return [];
  return state.participantFilings.filter((participant) => participant.campaign_id === campaignId);
}

function buildParticipantListLines() {
  const participants = getActiveCampaignParticipants();
  if (!participants.length) return [];
  return participants
    .map((participant) => {
      const name = participant.full_legal_name || participant.participant_id || 'Unnamed participant';
      const participantId = participant.participant_id || participant.id;
      if (participantId && name && !name.includes(String(participantId))) {
        return `${name} (ID: ${participantId})`;
      }
      return name || 'Unnamed participant';
    })
    .sort((a, b) => a.localeCompare(b));
}

function renderParticipantListMarkup() {
  const lines = buildParticipantListLines();
  const listItems = lines.length
    ? lines.map((line) => `<li class="draft-block__list-item">${escapeHtml(line)}</li>`).join('')
    : `<li class="draft-block__list-item">[No participants loaded]</li>`;
  return `<ul class="draft-block__list">${listItems}</ul>`;
}

function getDraftAstRoot(ast) {
  if (!ast) return createDraftRootNode([]);
  if (ast.root && Array.isArray(ast.root.children)) {
    return ast.root;
  }
  if (Array.isArray(ast.blocks)) {
    return createDraftRootNode(
      ast.blocks.map((block) => ({
        ...block,
        children: Array.isArray(block.children) ? block.children : [],
      })),
    );
  }
  if (Array.isArray(ast.children)) {
    return createDraftRootNode(ast.children);
  }
  return createDraftRootNode([]);
}

function normalizeDraftAstStructure(ast) {
  const normalized = normalizeLegalDocMlAst(ast || {});
  const root = getDraftAstRoot(normalized);
  const defaults = normalizeDraftDefaults(ast?.defaults || normalized?.defaults);
  ensureDraftAstBlockConfigs(root, defaults);
  return { root, defaults };
}

function ensureDraftAstBlockConfigs(node, defaults) {
  if (!node) return;
  if (node.type) {
    if (!node.config || typeof node.config !== 'object') {
      node.config = { mode: 'auto' };
    }
    if (node.config.mode !== 'manual' && node.config.mode !== 'auto') {
      node.config.mode = 'auto';
    }
    if (node.config.mode === 'manual') {
      node.config.values = normalizeDraftDefaults(node.config.values, defaults);
    } else {
      delete node.config.values;
    }
  }
  if (Array.isArray(node.children)) {
    node.children.forEach((child) => ensureDraftAstBlockConfigs(child, defaults));
  }
}

function getDraftDefaults(ast) {
  return normalizeDraftDefaults(ast?.defaults);
}

function createDraftParentMap(root) {
  const parentMap = new Map();
  const walk = (node) => {
    if (!node || !Array.isArray(node.children)) return;
    node.children.forEach((child) => {
      parentMap.set(child.id, node);
      walk(child);
    });
  };
  walk(root);
  return parentMap;
}

function blockSupportsTextStyling(block) {
  const type = block?.type || 'text';
  return !isDataItemBlockType(type);
}

function getStoredBlockConfig(block, defaults) {
  if (!block || block.config?.mode !== 'manual') return null;
  return normalizeDraftDefaults(block.config.values, defaults);
}

function getEffectiveBlockConfig(block, defaults, parentMap) {
  if (!block) return defaults;
  const stored = getStoredBlockConfig(block, defaults);
  if (stored) return stored;
  let parent = parentMap.get(block.id);
  while (parent) {
    const parentStored = getStoredBlockConfig(parent, defaults);
    if (parentStored) return parentStored;
    parent = parentMap.get(parent.id);
  }
  return defaults;
}

function collectDraftAstBlocks(node, blocks = []) {
  if (!node) return blocks;
  if (node.type && node.type !== 'root') {
    blocks.push(node);
  }
  if (Array.isArray(node.children)) {
    node.children.forEach((child) => collectDraftAstBlocks(child, blocks));
  }
  return blocks;
}

function findDraftAstNode(node, id, parent = null) {
  if (!node) return null;
  if (node.id === id) {
    return { node, parent };
  }
  if (!Array.isArray(node.children)) return null;
  for (const child of node.children) {
    const found = findDraftAstNode(child, id, node);
    if (found) return found;
  }
  return null;
}

function removeDraftAstNode(root, id) {
  if (!root || !Array.isArray(root.children)) return null;
  const index = root.children.findIndex((child) => child.id === id);
  if (index !== -1) {
    return root.children.splice(index, 1)[0];
  }
  for (const child of root.children) {
    const removed = removeDraftAstNode(child, id);
    if (removed) return removed;
  }
  return null;
}

function insertDraftAstNode(parent, node, index = null) {
  if (!parent || !Array.isArray(parent.children)) return;
  if (index === null || index >= parent.children.length) {
    parent.children.push(node);
    return;
  }
  parent.children.splice(index, 0, node);
}

function getDraftBlockContentElement(blockElement) {
  if (!blockElement) return null;
  const editableContent = blockElement.querySelector('.draft-block__content[contenteditable="true"]');
  if (editableContent) return editableContent;
  if (blockElement.getAttribute('contenteditable') === 'true') return blockElement;
  if (blockElement.classList.contains('draft-block--container')) {
    return blockElement.querySelector('.draft-block__section-title');
  }
  return blockElement.querySelector('.draft-block__content') || blockElement;
}

function getDraftBlockChildrenContainer(blockElement) {
  if (!blockElement) return null;
  let children = blockElement.querySelector('.draft-block__children');
  if (!children && blockElement.classList.contains('draft-block--container')) {
    children = document.createElement('div');
    children.className = 'draft-block__children';
    blockElement.appendChild(children);
  }
  return children;
}

function getDraftBlockTextElement(blockElement, block) {
  if (!blockElement || !block) return null;
  if (isStructuralBlockType(block.type) || block.type === 'data') {
    return blockElement.querySelector('.draft-block__section-title');
  }
  return blockElement.querySelector('.draft-block__content');
}

function applyDraftBlockTextStyles(ast) {
  if (!submissionDraftEditor || !ast) return;
  const root = getDraftAstRoot(ast);
  const defaults = getDraftDefaults(ast);
  const parentMap = createDraftParentMap(root);
  const blockMap = new Map(collectDraftAstBlocks(root).map((block) => [block.id, block]));
  submissionDraftEditor.querySelectorAll('.draft-block').forEach((element) => {
    const blockId = element.dataset.blockId;
    const block = blockMap.get(blockId);
    if (!block) return;
    const textElement = getDraftBlockTextElement(element, block);
    if (!textElement) return;
    if (!blockSupportsTextStyling(block)) {
      textElement.removeAttribute('style');
      return;
    }
    const effective = getEffectiveBlockConfig(block, defaults, parentMap);
    textElement.style.fontFamily = effective.textStyle.fontFamily;
    textElement.style.fontSize = effective.textStyle.fontSize;
    textElement.style.fontWeight = effective.textStyle.fontWeight;
    textElement.style.fontStyle = effective.textStyle.fontStyle;
    textElement.style.lineHeight = effective.textStyle.lineHeight;
  });
}

function buildDraftBlockFromElement(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = element.tagName ? element.tagName.toLowerCase() : 'p';
  const id = element.dataset?.blockId || createDraftBlockId();
  const contentElement = getDraftBlockContentElement(element) || element;
  const cleanHtml = stripCitationMarkupFromElement(contentElement);
  const blockType = element.dataset?.blockType || 'text';
  const label = element.dataset?.blockLabel ? element.dataset.blockLabel.replace(/:\s*$/, '') : '';
  const title = normalizeDraftText(label);
  const childrenContainer = getDraftBlockChildrenContainer(element);
  const childBlocks = childrenContainer
    ? Array.from(childrenContainer.children)
        .filter((child) => child instanceof HTMLElement && child.classList.contains('draft-block'))
        .map((child) => buildDraftBlockFromElement(child))
        .filter(Boolean)
    : [];
  return {
    id,
    type: blockType,
    tag,
    html: sanitizeDraftHtml(cleanHtml),
    text: extractDraftTextFromHtml(cleanHtml),
    label,
    title,
    config: { mode: 'auto' },
    children: childBlocks,
  };
}

function reuseDraftBlockIds(existingBlocks, nextBlocks) {
  if (!Array.isArray(existingBlocks) || existingBlocks.length === 0) return nextBlocks;
  return nextBlocks.map((block, index) => {
    const existing = existingBlocks[index];
    if (!existing) return block;
    return {
      ...block,
      id: existing.id,
      config: existing.config || block.config,
    };
  });
}

function buildDraftAstFromHtml(html, existingAst) {
  const container = document.createElement('div');
  container.innerHTML = html || '';
  const blocks = Array.from(container.childNodes)
    .map((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent || !node.textContent.trim()) return null;
        const wrapper = document.createElement('p');
        wrapper.textContent = node.textContent;
        return buildDraftBlockFromElement(wrapper);
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        return buildDraftBlockFromElement(node);
      }
      return null;
    })
    .filter(Boolean);
  const existingBlocks = collectDraftAstBlocks(getDraftAstRoot(existingAst));
  const nextBlocks = reuseDraftBlockIds(existingBlocks, blocks);
  return normalizeDraftAstStructure({ blocks: nextBlocks });
}

function buildDraftAstFromText(text, existingAst) {
  const paragraphs = String(text || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const blocks = paragraphs.map((paragraph) => ({
    id: createDraftBlockId(),
    type: 'text',
    tag: 'p',
    html: escapeHtml(paragraph).replace(/\n/g, '<br />'),
    text: normalizeDraftText(paragraph),
    config: { mode: 'auto' },
    children: [],
  }));
  const existingBlocks = collectDraftAstBlocks(getDraftAstRoot(existingAst));
  return normalizeDraftAstStructure({ blocks: reuseDraftBlockIds(existingBlocks, blocks) });
}

function ensureSubmissionDraftAst(submission) {
  if (!submission) return normalizeDraftAstStructure({});
  if (submission.draftAst && (submission.draftAst.root || Array.isArray(submission.draftAst.blocks))) {
    const normalized = normalizeDraftAstStructure(submission.draftAst);
    const needsDefaults = !submission.draftAst.defaults;
    if (needsDefaults) {
      // Normalization intentionally creates fresh node objects, so object
      // identity cannot indicate that persisted content changed. Preserve an
      // authoritative Tiptap document when only adding legacy defaults.
      updateSelectedSubmission({
        draftAst: normalized,
        ...(submission.document ? { document: submission.document } : {}),
      });
    }
    return normalized;
  }
  if (submission.document?.type === 'doc') {
    const ast = normalizeDraftAstStructure(tiptapToLegacyAst(submission.document));
    updateSelectedSubmission({ draftAst: ast, document: submission.document });
    return ast;
  }
  const sourceHtml = submission.draftContent || '';
  const sourceText = submission.draftText || '';
  const ast = sourceHtml
    ? buildDraftAstFromHtml(sourceHtml, submission.draftAst)
    : buildDraftAstFromText(sourceText, submission.draftAst);
  updateSelectedSubmission({ draftAst: ast });
  return ast;
}

function getDraftAstNodeInlineHtml(node) {
  if (!node) return '';
  if (node.html && node.html.trim()) return node.html;
  if (node.text) return escapeHtml(node.text).replace(/\n/g, '<br />');
  return (node.children || []).map(getDraftAstNodeInlineHtml).filter(Boolean).join(' ');
}

function renderDraftAstListMarkup(block) {
  const ordered = block.tag === 'ol';
  const tag = ordered ? 'ol' : 'ul';
  const items = (block.children || []).map((item) => {
    const nestedLists = (item.children || []).filter((child) => child.type === 'list');
    const contentNodes = (item.children || []).filter((child) => child.type !== 'list');
    const content = contentNodes.map(getDraftAstNodeInlineHtml).filter(Boolean).join(' ') || getDraftAstNodeInlineHtml(item);
    return `<li>${content}${nestedLists.map(renderDraftAstListMarkup).join('')}</li>`;
  }).join('');
  return `<${tag}>${items}</${tag}>`;
}

function renderDraftAstTableMarkup(block) {
  const rows = (block.children || []).filter((row) => row.type === 'table-row').map((row) => {
    const cells = (row.children || []).map((cell) => {
      const tag = cell.type === 'table-header' ? 'th' : 'td';
      return `<${tag}>${(cell.children || []).map(getDraftAstNodeInlineHtml).join('<br>')}</${tag}>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  return `<table><tbody>${rows}</tbody></table>`;
}

function renderDraftAstToHtml(ast, documentJson = null) {
  const root = getDraftAstRoot(ast);
  // Fields live in the authoritative ProseMirror document -- the legacy AST
  // flattens a paragraph's inline content (fields included) into an html
  // string, so there are no field nodes to read there.
  // Callers that already hold the fresh ProseMirror document pass it in;
  // reaching for the selected submission instead would read the previous
  // one, since the submission is not updated until after this returns.
  const source = documentJson?.type === 'doc'
    ? documentJson
    : (getSelectedSubmission?.() || null)?.document;
  const structuredNodesById = collectStructuredNodesById(source?.type === 'doc' ? source : null);
  let untitledIndex = 0;
  const renderBlock = (block) => {
    untitledIndex += 1;
    const fallbackTitle = `Untitled ${untitledIndex}`;
    const blockTitle = getDraftBlockTitle(block, untitledIndex);
    block.title = blockTitle;
    const tag = block.tag || 'p';
    const blockType = block.type || 'text';
    const html =
      block.html && block.html.trim().length > 0
        ? block.html
        : escapeHtml(block.text || '').replace(/\n/g, '<br />');
    let resolvedHtml = html;
    const labelOverride = `${blockTitle}:`;

    let blockClass = 'draft-block';
    let blockLabel = labelOverride || 'Text:';
    let contenteditable = 'false';
    let renderTag = tag;

    if (blockType === 'participant' || blockType === 'filing') {
      blockClass += ' draft-block--participant draft-block--material';
      blockLabel = labelOverride || (blockType === 'filing' ? 'Filing:' : 'Participant:');
      contenteditable = 'false';
      renderTag = 'div';
    } else if (blockType === 'participant-list') {
      blockClass += ' draft-block--participant-list draft-block--material';
      blockLabel = labelOverride || 'Participant list:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = renderParticipantListMarkup();
    } else if (blockType === 'evidence' || blockType === 'asset') {
      blockClass += ' draft-block--evidence draft-block--material';
      blockLabel = labelOverride || 'Evidence:';
      contenteditable = 'false';
      renderTag = 'div';
    } else if (blockType === 'placeholder') {
      blockClass += ' draft-block--placeholder draft-block--material';
      blockLabel = labelOverride || 'Placeholder:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = html || escapeHtml(PLACEHOLDER_BLOCK_TEXT);
    } else if (blockType === 'line-break') {
      blockClass += ' draft-block--line-break draft-block--material';
      blockLabel = labelOverride || 'Line break:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = getLineBreakPreviewMarkup(block);
    } else if (blockType === 'page-break') {
      blockClass += ' draft-block--page-break draft-block--material';
      blockLabel = labelOverride || 'Page break:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = `
        <div class="draft-block__page-break-rule" aria-hidden="true"></div>
        <div class="draft-block__page-break-label">${escapeHtml(block.text || PAGE_BREAK_BLOCK_TEXT)}</div>
      `;
    } else if (blockType === 'list') {
      blockClass += ' draft-block--list draft-block--material';
      blockLabel = labelOverride || 'List:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = renderDraftAstListMarkup(block);
    } else if (blockType === 'table') {
      blockClass += ' draft-block--table draft-block--material';
      blockLabel = labelOverride || 'Table:';
      contenteditable = 'false';
      renderTag = 'div';
      resolvedHtml = renderDraftAstTableMarkup(block);
    } else if (blockType === 'data') {
      blockClass += ' draft-block--data draft-block--container';
      blockLabel = labelOverride || 'Data block:';
      contenteditable = 'false';
      renderTag = 'section';
    } else if (blockType === 'text' && /^h[1-6]$/.test(tag)) {
      // A heading is a heading, not an empty section.
      contenteditable = 'false';
      renderTag = 'div';
    } else if (blockType === 'section' || /^h[1-6]$/.test(tag)) {
      blockClass += ' draft-block--structural draft-block--container';
      blockLabel = labelOverride || 'Section:';
      contenteditable = 'false';
      renderTag = 'section';
    } else if (blockType === 'text' || tag === 'p' || tag === 'div') {
      blockClass += ' draft-block--text draft-block--material';
      blockLabel = labelOverride || 'Text:';
      contenteditable = 'false';
      renderTag = 'div';
    } else {
      blockClass += ' draft-block--material';
      blockLabel = labelOverride || 'Block:';
      contenteditable = 'false';
      renderTag = 'div';
    }

    const descriptor = describeDraftBlock(block);
    if (descriptor.family) {
      blockClass = ['draft-block', ...descriptor.classes].join(' ');
      blockLabel = `${descriptor.label}:`;
    }
    const familyAttr = descriptor.family ? ` data-block-family="${escapeHtml(descriptor.family)}"` : '';
    const depthAttr = descriptor.family === 'section' && block.attrs?.depth ? ` data-section-depth="${escapeHtml(String(block.attrs.depth))}"` : '';
    const baseAttrs = `class="${blockClass}" draggable="true" data-block-id="${escapeHtml(
      block.id,
    )}" data-block-type="${escapeHtml(blockType)}" data-block-tag="${escapeHtml(
      tag,
    )}" data-block-label="${escapeHtml(blockLabel)}" contenteditable="${contenteditable}"${familyAttr}${depthAttr}`;
    const dragHandle = `<span class="draft-block__drag-handle" draggable="true" contenteditable="false" title="Drag to move block" aria-label="Drag to move block">⋮⋮</span>`;

    if (descriptor.family === 'heading') {
      return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__content draft-block__heading-text">${resolvedHtml}</div></${renderTag}>`;
    }

    if (descriptor.family === 'picture') {
      // A thumbnail; the image itself is filled in from this browser's
      // storage after rendering (hydrateDocumentImages).
      const imageAttrs = block.attrs || {};
      const inline = /^data:image\//.test(String(imageAttrs.src || '')) ? ` src="${escapeHtml(imageAttrs.src)}"` : '';
      return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__section-title">${escapeHtml(descriptor.title)}</div><figure class="draft-block__picture" data-document-image${imageAttrs.assetId ? ` data-asset-id="${escapeHtml(imageAttrs.assetId)}"` : ''}><img alt="${escapeHtml(imageAttrs.alt || '')}"${inline} /></figure></${renderTag}>`;
    }

    if (isStructuralBlockType(blockType)) {
      const structuralTitle = descriptor.family ? escapeHtml(descriptor.title || blockTitle) : (html || escapeHtml(blockTitle));
      // A structured filing node shows its own fields here rather than its
      // raw child blocks. Reading the generated fields off an import and
      // retyping just those is what this view is for -- a caption's eight
      // child paragraphs are noise next to its four real fields.
      const structuredNode = structuredNodesById.get(block.id);
      // A certificate or proposed order holds ordinary content (its own body
      // text and signature block), shown as blocks rather than a field form.
      if (structuredNode && !STRUCTURED_CONTAINER_TYPES.includes(structuredNode.type)) {
        return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__section-title">${structuralTitle}</div>${buildStructuredFieldRows(structuredNode)}</${renderTag}>`;
      }
      const childrenMarkup = visibleDraftChildren(block).map((child) => renderBlock(child)).join('');
      return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__section-title">${structuralTitle}</div><div class="draft-block__children">${childrenMarkup}</div></${renderTag}>`;
    }

    if (blockType === 'text') {
      return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__content" contenteditable="true">${resolvedHtml}</div></${renderTag}>`;
    }

    return `<${renderTag} ${baseAttrs}>${dragHandle}<div class="draft-block__content">${resolvedHtml}</div></${renderTag}>`;
  };

  return (root.children || []).map((block) => renderBlock(block)).join('');
}

const RENDER_PAGE_DEFAULTS = {
  maxLines: 42,
  orphanHeadingLines: 2,
  charsPerLine: 80,
};

function mergeDraftConfig(base, override) {
  const baseMargins = base?.metadata?.margins || {};
  const overrideMargins = override?.metadata?.margins || {};
  return {
    textStyle: {
      ...base.textStyle,
      ...(override?.textStyle || {}),
    },
    metadata: {
      ...base.metadata,
      ...(override?.metadata || {}),
      margins: {
        ...baseMargins,
        ...overrideMargins,
      },
    },
  };
}

function getEffectiveRenderConfig(block, inheritedConfig, defaults) {
  let effective = mergeDraftConfig(defaults, inheritedConfig);
  if (block?.config?.mode === 'manual') {
    effective = mergeDraftConfig(effective, block.config.values);
  }
  return effective;
}

function parseLineHeight(value, fallback = 1.6) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getRenderTitle(block, fallbackIndex) {
  return getDraftBlockTitle(block, fallbackIndex);
}

function estimateLines(text, charsPerLine) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 1;
  return Math.max(1, Math.ceil(trimmed.length / charsPerLine));
}

function renderDraftAstToReviewHtml(ast) {
  const root = getDraftAstRoot(ast);
  const defaults = getDraftDefaults(ast);
  const rootConfig = getEffectiveRenderConfig(root, defaults, defaults);
  const rootMargins = rootConfig?.metadata?.margins || { sides: 0, top: 0, bottom: 0 };
  const output = [];
  const pageState = {
    cursorLines: 0,
    maxLines: RENDER_PAGE_DEFAULTS.maxLines,
    orphanHeadingLines: RENDER_PAGE_DEFAULTS.orphanHeadingLines,
    charsPerLine: RENDER_PAGE_DEFAULTS.charsPerLine,
  };
  let sectionCounter = 0;
  const clampMargin = (value) => Math.max(0, parseMarginInput(value));
  const rootMarginStyle = `padding:${clampMargin(rootMargins.top)}cm ${clampMargin(
    rootMargins.sides,
  )}cm ${clampMargin(rootMargins.bottom)}cm;`;
  const getMarginStyle = (marginSides) =>
    marginSides > 0 ? `margin-left:${marginSides}cm;margin-right:${marginSides}cm;` : '';

  const appendSpacer = (units, lineHeight) => {
    if (!units) return;
    const heightEm = units * lineHeight;
    const last = output[output.length - 1];
    if (last?.type === 'spacer') {
      last.heightEm = Math.max(last.heightEm, heightEm);
      last.units = Math.max(last.units, units);
      last.lineHeight = Math.max(last.lineHeight, lineHeight);
      return;
    }
    output.push({ type: 'spacer', heightEm, units, lineHeight });
  };

  const appendPageBreak = () => {
    const last = output[output.length - 1];
    if (last?.type === 'spacer') output.pop();
    output.push({ type: 'page-break' });
    pageState.cursorLines = 0;
  };

  const ensurePageCapacity = (estimatedLines, isHeading = false) => {
    const remaining = pageState.maxLines - pageState.cursorLines;
    if (isHeading && remaining < pageState.orphanHeadingLines) {
      appendPageBreak();
      return;
    }
    if (estimatedLines > remaining && pageState.cursorLines > 0) {
      appendPageBreak();
    }
  };

  const appendElement = (html, estimatedLines) => {
    ensurePageCapacity(estimatedLines, false);
    output.push({ type: 'element', html });
    pageState.cursorLines += estimatedLines;
  };

  const renderChildren = (children, inheritedConfig, marginSides) => {
    if (!Array.isArray(children)) return;
    children.forEach((child, index) => {
      if (index > 0) {
        appendSpacer(1, parseLineHeight(inheritedConfig.textStyle.lineHeight));
      }
      renderBlock(child, inheritedConfig, marginSides);
    });
  };

  const renderBlock = (block, inheritedConfig, marginSides) => {
    if (!block) return;
    const effective = getEffectiveRenderConfig(block, inheritedConfig, defaults);
    const lineHeightValue = parseLineHeight(effective.textStyle.lineHeight);
    const blockType = block.type || 'text';

    // A section found in a filing is titled by its own first heading, which
    // renders as one of its children; printing the title as well would
    // repeat it.
    if (blockType === 'section' && block.attrs?.titleSource === 'heading') {
      renderChildren(block.children || [], effective, marginSides);
      return;
    }

    if (blockType === 'section' || blockType === 'legal-structure' || /^h[1-6]$/.test(block.tag || '')) {
      const sectionMarginSides =
        block?.config?.mode === 'manual' ? clampMargin(block.config?.values?.metadata?.margins?.sides) : 0;
      const nextMarginSides = marginSides + sectionMarginSides;
      sectionCounter += 1;
      const title = getRenderTitle(block, sectionCounter);
      const headingSize = `calc(${effective.textStyle.fontSize} + 2pt)`;
      const estimatedLines = estimateLines(title, pageState.charsPerLine);
      ensurePageCapacity(estimatedLines, true);
      appendSpacer(1, lineHeightValue);
      output.push({
        type: 'element',
        html: `
          <div class="review-render__heading" style="${getMarginStyle(
            nextMarginSides,
          )}font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${headingSize};font-weight:700;line-height:${escapeHtml(
            effective.textStyle.lineHeight,
          )};">
            ${escapeHtml(title)}
          </div>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.5, lineHeightValue);
      renderChildren(block.children || [], effective, nextMarginSides);
      return;
    }

    if (blockType === 'text') {
      const html =
        block.html && block.html.trim().length > 0
          ? block.html
          : escapeHtml(block.text || '').replace(/\n/g, '<br />');
      const text = normalizeDraftText(block.text || extractDraftTextFromHtml(block.html) || '');
      const estimatedLines = estimateLines(text, pageState.charsPerLine);
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <p class="review-render__paragraph" style="${getMarginStyle(
            marginSides,
          )}font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${escapeHtml(effective.textStyle.fontSize)};font-weight:${escapeHtml(
            effective.textStyle.fontWeight,
          )};font-style:${escapeHtml(effective.textStyle.fontStyle)};line-height:${escapeHtml(
            effective.textStyle.lineHeight,
          )};">
            ${html}
          </p>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    if (blockType === 'page-break') {
      appendPageBreak();
      return;
    }

    if (blockType === 'line-break') {
      const lineBreak = getLineBreakConfig(block);
      const estimatedLines = lineBreak.count;
      const styleMap = {
        basic: 'solid',
        dotted: 'dotted',
        dashed: 'dashed',
      };
      const widthMap = {
        '1/8': '12.5%',
        '1/4': '25%',
        '1/3': '33.333%',
        '1/2': '50%',
        '2/3': '66.667%',
        '3/4': '75%',
        '1': '100%',
      };
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <div class="review-render__line-break" style="${getMarginStyle(marginSides)}min-height:${lineBreak.count}em;display:flex;align-items:center;justify-content:${
            lineBreak.justify === 'left' ? 'flex-start' : lineBreak.justify === 'right' ? 'flex-end' : 'center'
          }">
            <hr style="width:${widthMap[lineBreak.widthFraction] || '100%'};border-top-style:${styleMap[lineBreak.style] || 'solid'};border-top-width:${
              lineBreak.bold ? '3px' : '2px'
            };" />
          </div>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.25, lineHeightValue);
      return;
    }

    if (blockType === 'placeholder') {
      const placeholderText = block.text || PLACEHOLDER_BLOCK_TEXT;
      const estimatedLines = estimateLines(placeholderText, pageState.charsPerLine);
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <div class="review-render__placeholder review-render__placeholder--block" style="${getMarginStyle(
            marginSides,
          )}font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${escapeHtml(effective.textStyle.fontSize)};line-height:${escapeHtml(
            effective.textStyle.lineHeight,
          )};">
            ${escapeHtml(placeholderText)}
          </div>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    if (blockType === 'participant-list') {
      const lines = buildParticipantListLines();
      const listItems = lines.length
        ? lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')
        : `<li>${escapeHtml('[No participants loaded]')}</li>`;
      const estimatedLines = Math.max(1, lines.length || 1);
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <ul class="review-render__list" style="${getMarginStyle(
            marginSides,
          )}font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${escapeHtml(effective.textStyle.fontSize)};line-height:${escapeHtml(
            effective.textStyle.lineHeight,
          )};">
            ${listItems}
          </ul>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    if (blockType === 'list') {
      const markup = renderDraftAstListMarkup(block);
      const estimatedLines = Math.max(1, (block.children || []).length);
      appendElement(`<div class="review-render__list" style="${getMarginStyle(marginSides)}">${markup}</div>`, estimatedLines);
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    if (blockType === 'table') {
      const markup = renderDraftAstTableMarkup(block);
      const estimatedLines = Math.max(2, (block.children || []).length * 2);
      appendElement(`<div class="review-render__table" style="${getMarginStyle(marginSides)}">${markup}</div>`, estimatedLines);
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    // A source line whose content sits at several real x positions -- a
    // pleading caption's party block / rule / case title, most concretely --
    // reproduced here as one flex row of segments, each carrying the real
    // gap that separated it from the segment before it (see lib/tiptap-document.js's
    // SplitLine/SplitLineSegment). Rendered inline, as one printed line, not
    // as a bordered `table` the source page never actually had.
    // A RECAP structural node (court heading, caption, attorney block,
    // closing, signature, approval -- lib/tiptap-document.js's
    // LEGACY_STRUCTURED_SECTION_TYPES) is a physical layout wrapper, not a
    // semantic section a filer would title -- printing "Caption" or
    // "Signature" as a visible heading above it, the way the section/
    // legal-structure branch below does for a real titled section, would
    // put text on the printed page that was never part of the filing.
    // Recurse into its children directly instead, the same as split-line.
    if (Object.hasOwn(LEGACY_STRUCTURED_SECTION_TYPES, blockType)) {
      renderChildren(block.children || [], effective, marginSides);
      return;
    }

    if (blockType === 'split-line') {
      const segmentsHtml = (block.children || []).map((segment) => {
        const gap = segment?.attrs?.gap;
        const width = Number(segment?.attrs?.width);
        const marginStyle = (gap === 'auto' ? 'margin-left:auto;' : (Number(gap) > 0 ? `margin-left:${Number(gap)}%;` : ''))
          + (Number.isFinite(width) && width > 0 && width <= 100 ? `width:${width}%;` : '');
        const segmentHtml = segment?.html && segment.html.trim().length > 0
          ? segment.html
          : escapeHtml(segment?.text || '');
        return `<span style="display:inline-block;${marginStyle}">${segmentHtml}</span>`;
      }).join('');
      const estimatedLines = 1;
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <div class="review-render__split-line" style="${getMarginStyle(
            marginSides,
          )}display:flex;flex-wrap:wrap;align-items:baseline;font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${escapeHtml(effective.textStyle.fontSize)};font-weight:${escapeHtml(
            effective.textStyle.fontWeight,
          )};line-height:${escapeHtml(effective.textStyle.lineHeight)};">
            ${segmentsHtml}
          </div>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.25, lineHeightValue);
      return;
    }

    if (blockType === 'data' || isDataItemBlockType(blockType) || isDataContainerBlockType(blockType)) {
      const stripDataBlockLabel = (line) =>
        line.replace(/^\s*data block:?\s*/i, '').trim();
      const extractLinesFromBlock = (sourceBlock) => {
        const rawHtml = sourceBlock.html && sourceBlock.html.trim().length > 0 ? sourceBlock.html : '';
        const rawText = rawHtml ? extractDraftTextFromHtml(rawHtml) : sourceBlock.text || '';
        return String(rawText)
          .split(/\n+/)
          .map((line) => stripDataBlockLabel(line.trim()))
          .filter(Boolean);
      };
      const lines =
        blockType === 'data' && Array.isArray(block.children) && block.children.length > 0
          ? block.children.flatMap((child) => extractLinesFromBlock(child))
          : extractLinesFromBlock(block);
      const listItems = lines.length
        ? lines
            .map((line) => `<li>${escapeHtml(line)}</li>`)
            .join('')
        : `<li>${escapeHtml('[Empty data block]')}</li>`;
      const estimatedLines = Math.max(1, lines.length || 1);
      ensurePageCapacity(estimatedLines, false);
      output.push({
        type: 'element',
        html: `
          <ul class="review-render__list" style="${getMarginStyle(
            marginSides,
          )}font-family:${escapeHtml(
            effective.textStyle.fontFamily,
          )};font-size:${escapeHtml(effective.textStyle.fontSize)};line-height:${escapeHtml(
            effective.textStyle.lineHeight,
          )};">
            ${listItems}
          </ul>
        `,
      });
      pageState.cursorLines += estimatedLines;
      appendSpacer(0.5, lineHeightValue);
      return;
    }

    // Fallback for unsupported blocks
    const fallback = '[Block omitted]';
    const estimatedLines = estimateLines(fallback, pageState.charsPerLine);
    ensurePageCapacity(estimatedLines, false);
    output.push({
      type: 'element',
      html: `
        <div class="review-render__placeholder" style="${getMarginStyle(
          marginSides,
        )}font-family:${escapeHtml(
          effective.textStyle.fontFamily,
        )};font-size:${escapeHtml(effective.textStyle.fontSize)};line-height:${escapeHtml(
          effective.textStyle.lineHeight,
        )};">
          ${escapeHtml(fallback)}
        </div>
      `,
    });
    pageState.cursorLines += estimatedLines;
    appendSpacer(0.5, lineHeightValue);
  };

  renderChildren(root.children || [], rootConfig, 0);

  const documentPage = { ...DRAFT_DEFAULT_CONFIG.metadata.page, ...(rootConfig?.metadata?.page || {}) };
  const pageNumbering = { ...DRAFT_DEFAULT_CONFIG.metadata.pageNumbering, ...(rootConfig?.metadata?.pageNumbering || {}) };
  const lineNumbering = { ...DRAFT_DEFAULT_CONFIG.metadata.lineNumbering, ...(rootConfig?.metadata?.lineNumbering || {}) };
  const pageBorder = { ...DRAFT_DEFAULT_CONFIG.metadata.pageBorder, ...(rootConfig?.metadata?.pageBorder || {}) };
  const headerText = String(rootConfig?.metadata?.header || '').trim();
  const footerText = String(rootConfig?.metadata?.footer || '').trim();

  // Split the flat render stream into physical pages at each soft
  // page-break so a running header/footer/page-number strip can be
  // attached to every page, not just the top/bottom of the whole document.
  const renderedPageItems = [[]];
  output.forEach((item) => {
    if (item.type === 'page-break') {
      renderedPageItems.push([]);
      return;
    }
    renderedPageItems[renderedPageItems.length - 1].push(item);
  });
  const totalPages = renderedPageItems.length;
  const renderItem = (item) => {
    if (item.type === 'spacer') {
      return `<div class="review-render__spacer" style="height:${item.heightEm}em"></div>`;
    }
    return item.html;
  };

  const renderedPages = renderedPageItems
    .map((pageItems, pageIndex) => {
      const pageNumber = pageIndex + 1;
      const pageNumberText = `Page ${pageNumber} of ${totalPages}`;
      const headerLeft = headerText ? escapeHtml(headerText) : '';
      const headerRight = pageNumbering.enabled && pageNumbering.position === 'top-right' ? pageNumberText : '';
      const headerMarkup = headerLeft || headerRight
        ? `<div class="review-render__page-header"><span class="review-render__page-header-slot review-render__page-header-slot--left">${headerLeft}</span><span class="review-render__page-header-slot review-render__page-header-slot--right">${headerRight}</span></div>`
        : '';
      const footerLeft = footerText ? escapeHtml(footerText) : '';
      const footerCenter = pageNumbering.enabled && pageNumbering.position === 'bottom-center' ? pageNumberText : '';
      const footerRight = pageNumbering.enabled && pageNumbering.position === 'bottom-right' ? pageNumberText : '';
      const footerMarkup = footerLeft || footerCenter || footerRight
        ? `<div class="review-render__page-footer"><span class="review-render__page-footer-slot review-render__page-footer-slot--left">${footerLeft}</span><span class="review-render__page-footer-slot review-render__page-footer-slot--center">${footerCenter}</span><span class="review-render__page-footer-slot review-render__page-footer-slot--right">${footerRight}</span></div>`
        : '';
      const bodyMarkup = pageItems.map(renderItem).join('');
      return `<div class="review-render__page-body">${headerMarkup}${bodyMarkup}${footerMarkup}</div>`;
    })
    .join('<div class="review-render__page-break" aria-hidden="true"></div>');

  const pageClasses = [
    'review-render__page',
    `review-render__page--${documentPage.size}`,
    `review-render__page--${documentPage.orientation}`,
    lineNumbering.enabled ? 'review-render__page--line-numbers' : '',
    pageBorder.enabled ? 'review-render__page--bordered' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return `<div class="${pageClasses}" style="${rootMarginStyle}">${renderedPages}</div>`;
}

function getCanonicalDraftText(ast) {
  const root = getDraftAstRoot(ast);
  const lines = [];
  const walk = (node) => {
    if (!node) return;
    if (node.type && node.type !== 'root') {
      const content = normalizeDraftText(node.text || extractDraftTextFromHtml(node.html));
      if (content) lines.push(content);
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => walk(child));
    }
  };
  walk(root);
  return lines.filter(Boolean).join('\n\n');
}

function normalizeDraftEditorBlocks() {
  if (!submissionDraftEditor) return [];
  const submission = getSelectedSubmission();
  const ast = submission ? ensureSubmissionDraftAst(submission) : null;
  const astRoot = ast ? getDraftAstRoot(ast) : null;
  const blocks = Array.from(submissionDraftEditor.querySelectorAll('.draft-block'));
  let untitledIndex = 0;
  blocks.forEach((element) => {
    untitledIndex += 1;
    const tag = element.tagName.toLowerCase();
    element.classList.add('draft-block');
    // Blocks rendered from the AST already carry their family's classes,
    // label and wrappers (renderDraftAstToHtml / describeDraftBlock); only
    // blocks built in the DOM need the fallback below.
    if (element.dataset.blockFamily) {
      if (!element.dataset.blockId) element.dataset.blockId = createDraftBlockId();
      element.setAttribute('draggable', 'true');
      return;
    }

    const blockType = element.dataset.blockType || 'text';
    let blockLabel = element.dataset.blockLabel || 'Text:';
    let shouldBeEditable = false;

    if (blockType === 'participant' || blockType === 'filing') {
      element.classList.add('draft-block--participant');
      blockLabel = blockType === 'filing' ? 'Filing:' : 'Participant:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        content.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.removeAttribute('contenteditable');
    } else if (blockType === 'participant-list') {
      element.classList.add('draft-block--participant-list');
      blockLabel = 'Participant list:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.innerHTML = renderParticipantListMarkup();
      content.removeAttribute('contenteditable');
    } else if (blockType === 'evidence' || blockType === 'asset') {
      element.classList.add('draft-block--evidence');
      blockLabel = 'Evidence:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        content.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.removeAttribute('contenteditable');
    } else if (blockType === 'placeholder') {
      element.classList.add('draft-block--placeholder');
      blockLabel = 'Placeholder:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        element.innerHTML = '';
        element.appendChild(content);
      }
      const existingHtml = content.innerHTML?.trim();
      content.innerHTML = existingHtml || escapeHtml(PLACEHOLDER_BLOCK_TEXT);
      content.removeAttribute('contenteditable');
    } else if (blockType === 'line-break') {
      element.classList.add('draft-block--line-break');
      blockLabel = 'Line break:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        element.innerHTML = '';
        element.appendChild(content);
      }
      const existingText = normalizeDraftText(content.textContent || '') || LINE_BREAK_BLOCK_TEXT;
      const blockId = element.dataset.blockId;
      const astBlock = blockId && astRoot ? findDraftAstNode(astRoot, blockId)?.node : null;
      const syntheticBlock = {
        type: 'line-break',
        text: astBlock?.text || existingText,
        config: {
          values: {
            metadata: {
              lineBreak: {
                ...DRAFT_DEFAULT_CONFIG.metadata.lineBreak,
                ...(astBlock?.config?.values?.metadata?.lineBreak || {}),
              },
            },
          },
        },
      };
      content.innerHTML = getLineBreakPreviewMarkup(syntheticBlock);
      content.removeAttribute('contenteditable');
    } else if (blockType === 'page-break') {
      element.classList.add('draft-block--page-break');
      blockLabel = 'Page break:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.innerHTML = `
        <div class="draft-block__page-break-rule" aria-hidden="true"></div>
        <div class="draft-block__page-break-label">${escapeHtml(PAGE_BREAK_BLOCK_TEXT)}</div>
      `;
      content.removeAttribute('contenteditable');
    } else if (blockType === 'data') {
      element.classList.add('draft-block--data', 'draft-block--container');
      blockLabel = 'Data block:';
      shouldBeEditable = false;
      const title = element.querySelector('.draft-block__section-title');
      if (!title) {
        const newTitle = document.createElement('div');
        newTitle.className = 'draft-block__section-title';
        newTitle.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(newTitle);
      }
      getDraftBlockChildrenContainer(element);
    } else if (blockType === 'section' || /^h[1-6]$/.test(tag)) {
      element.classList.add('draft-block--structural');
      blockLabel = 'Section:';
      shouldBeEditable = false;
      const title = element.querySelector('.draft-block__section-title');
      if (!title) {
        const newTitle = document.createElement('div');
        newTitle.className = 'draft-block__section-title';
        newTitle.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(newTitle);
      }
      getDraftBlockChildrenContainer(element);
    } else if (blockType === 'table' || blockType === 'list') {
      element.classList.remove('draft-block--text');
      blockLabel = blockType === 'table' ? 'Table:' : 'List:';
      shouldBeEditable = false;
      element.querySelector('.draft-block__content')?.removeAttribute('contenteditable');
    } else if (blockType === 'text' || tag === 'p' || tag === 'div') {
      element.classList.add('draft-block--text');
      blockLabel = 'Text:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        content.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.setAttribute('contenteditable', 'true');
      content.setAttribute('spellcheck', 'true');
    } else {
      element.classList.add('draft-block--material');
      blockLabel = 'Block:';
      shouldBeEditable = false;
      let content = element.querySelector('.draft-block__content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'draft-block__content';
        content.innerHTML = element.innerHTML || '';
        element.innerHTML = '';
        element.appendChild(content);
      }
      content.removeAttribute('contenteditable');
    }

    const currentlyEditable = element.getAttribute('contenteditable') === 'true';
    if (shouldBeEditable && !currentlyEditable) {
      element.setAttribute('contenteditable', 'true');
    } else if (!shouldBeEditable && currentlyEditable) {
      element.setAttribute('contenteditable', 'false');
    }

    element.dataset.blockTag = tag;
    element.dataset.blockType = blockType;
    const blockId = element.dataset.blockId;
    const astBlock = blockId && astRoot ? findDraftAstNode(astRoot, blockId)?.node : null;
    const fallbackTitle = `Untitled ${untitledIndex}`;
    const resolvedTitle = getDraftBlockTitle(astBlock || { label: blockLabel.replace(/:\s*$/, '') }, untitledIndex);
    element.dataset.blockLabel = ['table', 'list'].includes(blockType) && !astBlock?.title ? blockLabel : getDraftBlockLabel(blockType, resolvedTitle);
    if (!element.dataset.blockId) {
      element.dataset.blockId = createDraftBlockId();
    }
    element.setAttribute('draggable', 'true');
  });
  return blocks;
}

function captureDraftBlockEdit(blockElement) {
  if (!blockElement) return;
  const blockId = blockElement.dataset.blockId || createDraftBlockId();
  blockElement.dataset.blockId = blockId;
  const contentElement = getDraftBlockContentElement(blockElement) || blockElement;
  const cleanHtml = stripCitationMarkupFromElement(contentElement);
  draftBlockEdits.set(blockId, {
    id: blockId,
    tag: blockElement.dataset.blockTag || blockElement.tagName.toLowerCase(),
    html: cleanHtml,
    text: extractDraftTextFromHtml(cleanHtml),
  });
  pendingDraftContentRefresh = true;
  scheduleDraftBlockCommit();
}

function scheduleDraftBlockCommit() {
  window.clearTimeout(draftBlockCommitTimeout);
  draftBlockCommitTimeout = window.setTimeout(() => {
    commitDraftBlockEdits();
  }, 250);
}

function commitDraftBlockEdits({ force = false } = {}) {
  const hasBlockEdits = draftBlockEdits.size > 0;
  if (!hasBlockEdits && !force) return;
  const submission = getSelectedSubmission();
  if (!submission) return;
  if (!hasBlockEdits && force && submission.document) {
    // A view switch with no Block edits is a read-only operation. Keeping the
    // exact ProseMirror JSON preserves lists, tables, marks, and undo history.
    renderSubmissionDraftTree(submission);
    refreshDraftCitationHighlights();
    return;
  }
  const ast = ensureSubmissionDraftAst(submission);
  if (hasBlockEdits) {
    normalizeDraftEditorBlocks();
    const root = getDraftAstRoot(ast);
    draftBlockEdits.forEach((edit, id) => {
      const found = findDraftAstNode(root, id);
      if (!found?.node) return;
      found.node.html = edit.html;
      found.node.text = edit.text;
      found.node.tag = edit.tag || found.node.tag;
    });
    draftBlockEdits.clear();
    const normalizedAst = normalizeDraftAstStructure(ast);
    updateSelectedSubmission({
      draftAst: normalizedAst,
      draftText: getCanonicalDraftText(normalizedAst),
      ...(force ? { draftContent: renderDraftAstToHtml(normalizedAst) } : {}),
    });
  } else if (force && !submission.document) {
    // Structural Block/Tree operations already updated draftAst and invalidated
    // the Tiptap document. Refresh only compatibility projections here. A
    // no-op view switch must never invalidate or rebuild ProseMirror JSON.
    updateSelectedSubmission({
      draftText: getCanonicalDraftText(ast),
      draftContent: renderDraftAstToHtml(ast),
    });
  }
  if (force) {
    pendingDraftContentRefresh = false;
  }
  renderSubmissionDraftTree(submission);
  refreshDraftCitationHighlights();
}

function flushDraftTextSave() {
  syncDraftTextFromBlock();
}

function flushPendingDraftEdits(reason = 'flush') {
  if (draftBlockCommitTimeout) {
    window.clearTimeout(draftBlockCommitTimeout);
    draftBlockCommitTimeout = null;
  }
  commitDraftBlockEdits({ force: true });
  flushDraftTextSave();

  const submission = getSelectedSubmission();
  if (submission) {
    const ast = ensureSubmissionDraftAst(submission);
    const validation = validateSubmissionAstStructure(ast);
    if (isLegalDocMlEnforced() && validation.errors.length > 0) {
      if (submissionDraftStatus) {
        submissionDraftStatus.textContent = `Save blocked: ${validation.errors[0]}`;
      }
      notify.warning({ title: 'Save blocked by LegalDocML structure', description: validation.errors[0] });
      return { ok: false, submission, errors: validation.errors };
    }
    if (validation.warnings.length > 0 && submissionDraftStatus) {
      submissionDraftStatus.textContent = `Structural warning: ${validation.warnings[0]}`;
    }
  }

  flushSubmissionsSave();
  if (submissionDraftStatus && reason) {
    submissionDraftStatus.textContent = 'Draft saved.';
  }
  return { ok: true, submission: getSelectedSubmission(), errors: [] };
}

function getNextTemplateSequenceItem(editor) {
  const submission = getSelectedSubmission();
  const template = (state.submissionTemplates || []).find((entry) => entry.id === submission?.templateId);
  const sequence = Array.isArray(template?.sequence) ? template.sequence : [];
  if (!editor || !sequence.length) return null;
  const present = new Set();
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'heading') present.add(String(node.textContent || '').trim().toLowerCase());
    if (node.type.name === 'legalStructure') present.add(String(node.attrs.title || '').trim().toLowerCase());
  });
  return sequence.find((item) => !present.has(String(item.title || '').trim().toLowerCase())) || null;
}

// The structured filing nodes, by tiptap node type -- the unit that
// whole-node selection promotes to.
const STRUCTURED_NODE_TYPE_NAMES = new Set(Object.keys(STRUCTURED_NODE_LABELS));

// Finds the structured filing node containing a position, as {node, pos}.
function structuredAncestorAt($pos) {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (STRUCTURED_NODE_TYPE_NAMES.has(node.type.name)) return { node, pos: $pos.before(depth) };
  }
  return null;
}

// Word-style protection for a node's drawn furniture. A caption's boundary
// rule or a signature line cannot be quietly deleted a piece at a time: the
// first Backspace/Delete over one selects the whole node instead, and only
// a second one -- with that selection visibly in place -- removes it. Any
// other key or click drops back out of the selection, so an accidental
// keystroke never destroys a node.
const StructuralDeleteGuard = Extension.create({
  name: 'classActStructuralDeleteGuard',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('classActStructuralDeleteGuard'),
      props: {
        handleKeyDown: (view, event) => {
          if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
          const { state } = view;
          const { selection } = state;
          // Second press: the whole node is already selected, so let the
          // deletion through as an ordinary node deletion.
          if (selection instanceof NodeSelection
            && STRUCTURED_NODE_TYPE_NAMES.has(selection.node.type.name)) {
            return false;
          }
          // Does this deletion reach a structural element? Either the caret
          // sits directly beside one, or the selection already covers one.
          const { $from, from, to, empty } = selection;
          let touchesStructure = false;
          if (empty) {
            const beside = event.key === 'Backspace' ? $from.nodeBefore : $from.nodeAfter;
            touchesStructure = beside?.type?.name === 'structuralElement';
          } else {
            state.doc.nodesBetween(from, to, (node) => {
              if (node.type.name === 'structuralElement') touchesStructure = true;
            });
          }
          if (!touchesStructure) return false;
          const ancestor = structuredAncestorAt($from);
          if (!ancestor) return false;
          view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, ancestor.pos)));
          return true;
        },
      },
    })];
  },
});

const StrictDocumentStructure = Extension.create({
  name: 'strictDocumentStructure',
  addProseMirrorPlugins() {
    const signature = (doc) => {
      const nodes = [];
      doc.descendants((node) => {
        if (node.isBlock) nodes.push(`${node.type.name}:${node.attrs.id || ''}`);
      });
      return nodes.join('|');
    };
    return [new Plugin({
      key: new PluginKey('classActStrictStructure'),
      filterTransaction(transaction, editorState) {
        if (!isStrictModeEnabled() || !transaction.docChanged) return true;
        if (signature(transaction.doc) === signature(editorState.doc)) return true;
        notify.warning({
          title: 'Template structure enforced',
          description: 'Strict Mode permits writing and formatting, but preserves the approved block structure.',
        });
        return false;
      },
    })];
  },
});

function renderDocumentLint(editor) {
  if (!submissionDocumentLint || !editor) return;
  const issues = lintLegalDocument(editor.getJSON());
  submissionDocumentLint.classList.toggle('is-clear', issues.length === 0);
  submissionDocumentLint.innerHTML = issues.length
    ? `<strong>${issues.length} filing issue${issues.length === 1 ? '' : 's'}</strong><ul>${issues.map((issue) => `<li class="is-${issue.severity}">${escapeHtml(issue.message)}</li>`).join('')}</ul>`
    : '<strong>Document lint passed</strong><span>No unresolved legal-structure issues.</span>';
}

const LegalDocumentLint = Extension.create({
  name: 'legalDocumentLint',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('classActLegalDocumentLint'),
      props: {
        decorations(state) {
          const decorations = [];
          state.doc.descendants((node, position) => {
            if (node.type.name === 'legalCitation' && !node.attrs.verified) {
              decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'legal-lint-warning' }));
            }
            if (node.type.name === 'classActBlock' && node.attrs.classActType === 'placeholder') {
              decorations.push(Decoration.node(position, position + node.nodeSize, { class: 'legal-lint-warning' }));
            }
          });
          return DecorationSet.create(state.doc, decorations);
        },
      },
    })];
  },
});

function documentFormattingDefaults() {
  const submission = getSelectedSubmission();
  if (!submission) return {};
  const ast = normalizeDraftAstStructure(submission.draftAst || tiptapToLegacyAst(submission.document || { type: 'doc', content: [] }));
  const defaults = getDraftDefaults(ast);
  const root = getDraftAstRoot(ast);
  return getEffectiveBlockConfig(root, defaults, createDraftParentMap(root)).textStyle;
}

// Page settings for the editor's pagination and the review render: the
// document root's page size and orientation, page numbering and running
// header/footer text, margins (one inch unless the Layout tab changed them)
// and pleading line numbers.
function getPaginationSettings(submission = getSelectedSubmission()) {
  const ast = submission
    ? normalizeDraftAstStructure(submission.draftAst || tiptapToLegacyAst(submission.document || { type: 'doc', content: [] }))
    : null;
  const defaults = getDraftDefaults(ast);
  const root = ast ? getDraftAstRoot(ast) : null;
  const config = root ? getEffectiveRenderConfig(root, defaults, defaults) : defaults;
  const metadata = config?.metadata || {};
  return {
    page: { ...DRAFT_DEFAULT_CONFIG.metadata.page, ...(metadata.page || {}) },
    pageNumbering: { ...DRAFT_DEFAULT_CONFIG.metadata.pageNumbering, ...(metadata.pageNumbering || {}) },
    lineNumbering: { ...DRAFT_DEFAULT_CONFIG.metadata.lineNumbering, ...(metadata.lineNumbering || {}) },
    header: String(metadata.header || '').trim(),
    footer: String(metadata.footer || '').trim(),
  };
}

let paginationSettingsCache = null;
let latestPaginationLayout = null;

// The editor sheet takes the page's real width and height.
function applyPageGeometryToEditor(view, geometry) {
  if (!view?.dom || !geometry) return;
  view.dom.style.setProperty('--page-width', `${geometry.widthIn}in`);
  view.dom.style.setProperty('--page-height', `${geometry.heightIn}in`);
  view.dom.style.setProperty('--page-margin', `${geometry.marginIn}in`);
  if (view.dom.parentElement === submissionDocumentEditor) documentRibbon?.fitPaper(view.dom.offsetWidth);
}

const HierarchicalNodeFormatting = Extension.create({
  name: 'hierarchicalNodeFormatting',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('classActHierarchicalNodeFormatting'),
      props: {
        decorations(state) {
          // Line spacing measured from an imported filing (a single-spaced
          // caption or block quote in a double-spaced brief) applies to the
          // block and everything inside it, unless formatting was set by hand.
          const sourceSpacing = new Map();
          const spacingByNode = new Map();
          state.doc.descendants((node, position, parent) => {
            const own = Number(node.attrs?.lineSpacing);
            const effective = Number.isFinite(own) && own > 0.5 && own < 5 ? own : (spacingByNode.get(parent) ?? null);
            spacingByNode.set(node, effective);
            if (effective && !node.isText) sourceSpacing.set(position, effective);
          });
          const decorations = collectInheritedNodeStyles(state.doc, { textStyle: documentFormattingDefaults() })
            .filter(({ type }) => !['table', 'tableRow'].includes(type))
            .map(({ position, nodeSize, mode, textStyle }) => {
              const lineHeight = mode !== 'manual' && sourceSpacing.has(position) ? String(sourceSpacing.get(position)) : textStyle.lineHeight;
              const style = [
                textStyle.fontFamily ? `font-family:${textStyle.fontFamily}` : '',
                textStyle.fontSize ? `font-size:${textStyle.fontSize}` : '',
                textStyle.fontWeight ? `font-weight:${textStyle.fontWeight}` : '',
                textStyle.fontStyle ? `font-style:${textStyle.fontStyle}` : '',
                lineHeight ? `line-height:${lineHeight}` : '',
              ].filter(Boolean).join(';');
              return Decoration.node(position, position + nodeSize, {
                class: `classact-format-${mode}`,
                'data-format-mode': mode,
                ...(style ? { style } : {}),
              });
            });
          return DecorationSet.create(state.doc, decorations);
        },
      },
    })];
  },
});

function persistTiptapDocument(editor) {
  if (!editor || isApplyingTiptapContent) return;
  const submission = getSelectedSubmission();
  if (!submission || submission.id !== tiptapSubmissionId) return;
  // The live document changed (another member's typing, in a shared
  // document) while a Structure edit is not in it yet: saving the live
  // document as it is would replace that edit's blocks. Merge the edit in
  // first, then save.
  if (!submission.document && structureEditBases.has(submission.id)) syncTiptapFromLegacy(submission);
  // The live document is the record again; any Structure edit is in it.
  structureEditBases.delete(submission.id);
  const documentJson = { schemaVersion: 2, ...editor.getJSON() };
  const ast = normalizeDraftAstStructure(tiptapToLegacyAst(documentJson, ensureSubmissionDraftAst(submission).defaults));
  const draftText = getCanonicalDraftText(ast);
  updateSelectedSubmission({
    document: documentJson,
    draftAst: ast,
    draftText,
    draftContent: renderDraftAstToHtml(ast, documentJson),
  });
  renderSubmissionDraftTree(getSelectedSubmission());
  if (submissionDraftStatus) submissionDraftStatus.textContent = 'Saving draft…';
}

// ------------------------------------------------------------------------
// Document view tools: the "/", "`" and "\" palettes, citation detection and
// lookup, footnotes, pictures and find and replace (lib/editor-ui.js and the
// lib/editor-*.js extensions). Their switches live in Editor settings.

const EDITOR_SETTINGS_KEY = 'draftEditorSettings';
const LEARNED_REPORTERS_KEY = 'learnedCitationReporters';

function loadEditorSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(EDITOR_SETTINGS_KEY) || '{}');
    return { triggers: normalizeTriggerSettings(parsed?.triggers) };
  } catch {
    return { triggers: normalizeTriggerSettings(null) };
  }
}

const editorSettings = loadEditorSettings();

function saveEditorSettings() {
  try {
    localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(editorSettings));
  } catch {
    // Storage blocked: the switches still apply for this session.
  }
}

function loadLearnedReporters() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEARNED_REPORTERS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

setLearnedReporters(loadLearnedReporters());

// With "Use citations to improve detection" on, a reporter abbreviation the
// detector did not know, taken from a citation the user verified, is
// remembered in this browser so the same reporter is recognised next time.
function learnCitationReporter(citationText) {
  if (!citationImproveEnabled) return;
  const reporter = reporterFromCitationText(citationText);
  if (!reporter) return;
  if (detectCitations(`1 ${reporter} 1`, { context: false }).length) return;
  const learned = loadLearnedReporters();
  if (learned.includes(reporter)) return;
  learned.push(reporter);
  try {
    localStorage.setItem(LEARNED_REPORTERS_KEY, JSON.stringify(learned.slice(-200)));
  } catch {
    // Not saved; still used for this session.
  }
  setLearnedReporters(learned);
  clearCitationMatchCache();
  refreshCitationDetection(tiptapEditor?.view);
}

const documentImageStore = createImageStore(() => db || null);

const saveVerified = document.getElementById('save-verified-citations');
saveVerified.checked = localStorage.getItem('saveVerifiedCitations') === 'true';
saveVerified.addEventListener('change', () => localStorage.setItem('saveVerifiedCitations', String(saveVerified.checked)));

const citationSearch = createCitationSearch({ getHeaders: () => getRecapAuthHeaders() });

// Citations the user chose to ignore, per submission (normalized text).
let ignoredCitationsCache = { id: null, source: null, set: new Set() };

function getIgnoredCitations() {
  const submission = getSelectedSubmission();
  const list = Array.isArray(submission?.citationIgnores) ? submission.citationIgnores : [];
  if (ignoredCitationsCache.id !== submission?.id || ignoredCitationsCache.source !== list) {
    ignoredCitationsCache = { id: submission?.id || null, source: list, set: new Set(list) };
  }
  return ignoredCitationsCache.set;
}

function ignoreDocumentCitation(normalized) {
  const submission = getSelectedSubmission();
  if (!submission || !normalized) return;
  const list = Array.isArray(submission.citationIgnores) ? submission.citationIgnores : [];
  if (list.includes(normalized)) return;
  updateSelectedSubmission({ citationIgnores: [...list, normalized] });
  refreshCitationDetection(tiptapEditor?.view);
  if (submissionDraftStatus) submissionDraftStatus.textContent = 'Citation ignored in this draft.';
}

function resetIgnoredCitations() {
  updateSelectedSubmission({ citationIgnores: [] });
  refreshCitationDetection(tiptapEditor?.view);
}

let documentCitationCounts = { detected: 0, nodes: 0 };

function updateDocumentCitationCount(detected, nodes) {
  documentCitationCounts = { detected, nodes };
  if (state.submissionDraftView !== 'document' || !submissionDraftCitationsCount) return;
  submissionDraftCitationsCount.textContent = String(detected + nodes);
  submissionDraftCitationsCount.title = `${nodes} citation${nodes === 1 ? '' : 's'}, ${detected} more found in the text`;
}

// The page each document position is on, from the latest pagination
// measurement, and the position each page starts at.
function getEditorPageInfo() {
  const view = tiptapEditor?.view;
  const layout = latestPaginationLayout;
  if (!view || !layout?.pageOfBlock?.length) return { pageAt: () => null, pageStarts: [] };
  const flow = collectFlowFromDoc(view.state.doc);
  const ends = [];
  flow.forEach((entry) => {
    const node = view.state.doc.nodeAt(entry.pos);
    ends.push(entry.pos + (node?.nodeSize || 1));
  });
  const pageAt = (pos) => {
    let index = flow.findIndex((entry, entryIndex) => pos >= entry.pos && pos < ends[entryIndex]);
    if (index < 0) index = flow.findIndex((entry) => entry.pos >= pos);
    if (index < 0) index = flow.length - 1;
    return layout.pageOfBlock[index] ?? null;
  };
  const pageStarts = [];
  flow.forEach((entry, index) => {
    const page = layout.pageOfBlock[index];
    if (page && pageStarts[page - 1] === undefined) pageStarts[page - 1] = entry.pos;
  });
  for (let page = 0; page < layout.pageCount; page += 1) {
    if (pageStarts[page] === undefined) pageStarts[page] = pageStarts[page - 1] ?? 0;
  }
  return { pageAt, pageStarts };
}

let editorUi = null;

function getEditorUi() {
  if (editorUi) return editorUi;
  const container = submissionDocumentEditor?.closest('[data-draft-panel="document"]');
  if (!container) return null;
  editorUi = createEditorUi({
    getEditor: () => (tiptapEditor && !tiptapEditor.isDestroyed ? tiptapEditor : null),
    container,
    citationSearch,
    imageStore: documentImageStore,
    getInsertContext: () => {
      const campaignId = state.selectedCampaignId;
      return {
        participantCount: state.participantFilings.filter((participant) => participant.campaign_id === campaignId).length,
        submissionId: state.selectedSubmissionId,
      };
    },
    // The same records the Sources panel lists.
    getDataRecords: () => (state.selectedCampaignId ? buildSubmissionSidebarItems() : []).map((item) => ({
      id: item.key,
      kind: item.label,
      title: item.title,
      detail: item.subtitle || (item.details || [])[0] || '',
      lines: String(item.dragText || item.title || '').split('\n').map((line) => line.trim()).filter(Boolean),
    })),
    getTemplateNext: (editor) => getNextTemplateSequenceItem(editor),
    getPageInfo: getEditorPageInfo,
    ignoreCitation: ignoreDocumentCitation,
    onCitationLearned: learnCitationReporter,
    onImageError: (error) => notify.warning({ title: 'Picture not inserted', description: error.message }),
    setStatus: (message) => {
      if (submissionDraftStatus) submissionDraftStatus.textContent = message;
    },
  });
  return editorUi;
}

function closeEditorFloatingUi() {
  if (!editorUi) return;
  if (editorUi.palette.isOpen()) editorUi.palette.close('replaced');
  editorUi.popover.close();
}

function ensureTiptapEditor(submission) {
  if (!submissionDocumentEditor || !submission) return null;
  // A document in a campaign shared in the active workspace is edited on
  // its shared copy (Yjs), with other members' cursors; any other document
  // exactly as before.
  const binding = collaboration?.bindingFor(submission) || null;
  const collabMode = binding ? 'collab' : null;
  if (tiptapEditor && tiptapSubmissionId === submission.id && tiptapCollabMode === collabMode) return tiptapEditor;
  if (tiptapEditor) {
    if (tiptapCollabMode === 'collab') collaboration?.editorClosed(tiptapSubmissionId);
    tiptapEditor.destroy();
  }
  tiptapEditor = null;
  latestPaginationLayout = null;
  tiptapSubmissionId = submission.id;
  tiptapCollabMode = collabMode;
  isApplyingTiptapContent = true;
  try {
    tiptapEditor = new Editor({
      element: submissionDocumentEditor,
      ...(binding ? {} : { content: getTiptapDocument(submission) }),
      editable: true,
      extensions: [
        // Shared documents use the collaboration extension's undo, which
        // only undoes this person's own changes.
        StarterKit.configure({ link: false, underline: false, ...(binding ? { undoRedo: false } : {}) }),
        ...(binding ? [
          Collaboration.configure({ document: binding.ydoc, field: 'default' }),
          // The shared copy is already on this device, so it counts as
          // synced at once (UniqueID waits for that before adding ids).
          CollaborationCaret.configure({
            provider: {
              awareness: binding.awareness,
              on: (event, listener) => { if (event === 'synced') setTimeout(listener, 0); },
              off: () => {},
            },
            user: binding.user,
          }),
        ] : []),
        Underline,
        Superscript,
        Subscript,
        Link.configure({ openOnClick: false }),
        // Every empty node is marked, so a section's empty heading can ask
        // for its name where it was inserted (styles/submissions.css).
        Placeholder.configure({
          showOnlyCurrent: false,
          includeChildren: true,
          placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : 'Start writing your document…'),
        }),
        TableKit.configure({ table: { resizable: true } }),
        TextStyleKit,
        Redaction,
        RedactionBox,
        ClassActAttributes,
        // Blank-line shortcuts take precedence over StarterKit and yield to the palettes.
        BlankLines,
        ClassActSection,
        ClassActDataContainer,
        ClassActBlock,
        LegalStructure,
        LegalCitation,
        LegalFootnote,
        SplitLine,
        SplitLineSegment,
        DocumentField,
        StructuralElement,
        CourtHeading,
        CaptionBlock,
        AttorneyBlock,
        RepresentationLine,
        ClosingBlock,
        SignatureBlock,
        ApprovalBlock,
        TitleBlock,
        CertificateBlock,
        OrderBlock,
        DocumentImage.extend({ addNodeView: () => createDocumentImageView(documentImageStore) }),
        UniqueID.configure({
          attributeName: 'id',
          types: [
            'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem',
            'table', 'tableRow', 'tableHeader', 'tableCell',
            'classActSection', 'classActDataContainer', 'classActBlock',
            'legalStructure', 'legalCitation', 'legalFootnote', 'splitLine', 'splitLineSegment',
            'documentField', 'structuralElement',
            'courtHeading', 'captionBlock', 'attorneyBlock', 'representationLine', 'closingBlock', 'signatureBlock', 'approvalBlock',
            'titleBlock', 'certificateBlock', 'orderBlock', 'documentImage',
          ],
          generateID: () => createDraftBlockId(),
        }),
        EditorTriggers.configure({
          isEnabled: (trigger) => Boolean(editorSettings.triggers[TRIGGERS[trigger]?.id]),
          onTrigger: (trigger, context) => getEditorUi()?.openTrigger(trigger, context),
        }),
        CitationDetection.configure({
          isEnabled: () => citationAutoDetectEnabled && citationHighlightsEnabled,
          isIgnored: (normalized) => getIgnoredCitations().has(normalized),
          onActivate: (match, context) => getEditorUi()?.openDetectedCitation(match, context),
          onCount: (detected, nodes) => updateDocumentCitationCount(detected, nodes),
        }),
        FootnoteNumbering,
        FindReplace.configure({ onChange: (findState) => renderFindStatus(findState) }),
        StructuralDeleteGuard,
        LegalDocumentLint,
        HierarchicalNodeFormatting,
        DocumentPagination.configure({
          // Read on every decoration pass, so cached per animation frame.
          getSettings: () => {
            if (!paginationSettingsCache) {
              paginationSettingsCache = getPaginationSettings();
              requestAnimationFrame(() => { paginationSettingsCache = null; });
            }
            return paginationSettingsCache;
          },
          onLayout: (layout) => {
            latestPaginationLayout = layout;
            applyPageGeometryToEditor(tiptapEditor?.view, layout.geometry);
            documentRibbon?.updatePagination(layout);
          },
        }),
      ],
      editorProps: {
        attributes: { class: 'draft-document-editor__content', spellcheck: 'true' },
        handleDOMEvents: {
          // A click moves the caret, but the browser reports it a moment
          // later; a key pressed in between (while the pages re-measure)
          // would act at the old place. Read the caret before every key.
          keydown: (view) => {
            view.domObserver.flush();
            return false;
          },
        },
        handleClick: (view, pos, event) => Boolean(getEditorUi()?.handleClick(view, pos, event)),
        // Pictures pasted or dropped in become picture nodes.
        handlePaste: (view, event) => {
          const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith('image/'));
          if (!files.length) return false;
          event.preventDefault();
          getEditorUi()?.insertImageFiles(files);
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved) return false;
          const files = Array.from(event.dataTransfer?.files || []).filter((file) => file.type.startsWith('image/'));
          if (!files.length) return false;
          event.preventDefault();
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          getEditorUi()?.insertImageFiles(files, target ? { from: target.pos } : null);
          return true;
        },
      },
      onUpdate: ({ editor }) => {
        persistTiptapDocument(editor);
        updateDraftToolbarState();
        renderDocumentLint(editor);
      },
      onSelectionUpdate: updateDraftToolbarState,
      onTransaction: ({ transaction }) => {
        if (transaction.storedMarksSet) updateDraftToolbarState();
      },
    });
    renderDocumentLint(tiptapEditor);
    // Development check that collaboration's editor-less schema
    // (lib/document-schema.js) still matches the editor's.
    if (import.meta.env?.DEV) {
      window.__classactSchemas = { editor: schemaSignature(tiptapEditor.schema), shared: schemaSignature(documentSchema()) };
      window.__classactEditor = tiptapEditor;
    }
  } finally {
    isApplyingTiptapContent = false;
  }
  return tiptapEditor;
}

// Brings the live editor up to date with the stored record. The live
// document is the authority: the record's copy of it is only loaded when it
// is different, and a Structure edit (which invalidates that copy) is merged
// in, taking only the nodes it changed (mergeStructureEdit), so whatever
// else changed in the live document meanwhile -- another member's typing in
// a shared document -- is kept. Loading the same content again is skipped:
// each load is another chance for the editor to normalise the document
// (adding an empty paragraph, say).
function syncTiptapFromLegacy(submission) {
  const editor = ensureTiptapEditor(submission);
  if (!editor || !submission) return;
  const live = editor.getJSON();
  const base = submission.document ? null : structureEditBases.get(submission.id);
  // A shared document's live copy is kept by the workspace and is always at
  // least as new as this record: only a Structure edit is ever loaded into it.
  if (tiptapCollabMode === 'collab' && submission.document) return;
  let next = getTiptapDocument(submission);
  if (base) next = mergeStructureEdit({ base: legacyAstToTiptap(base), target: next, live });
  if (base) structureEditBases.set(submission.id, submission.draftAst);
  if (sameDocument(next, live)) return;
  isApplyingTiptapContent = true;
  try {
    editor.commands.setContent(next, { emitUpdate: false });
  } finally {
    isApplyingTiptapContent = false;
  }
}

function reconcileTiptapIntoBlockView() {
  const submission = getSelectedSubmission();
  if (!submission || !tiptapEditor || submission.id !== tiptapSubmissionId) return;
  const documentJson = { schemaVersion: 2, ...tiptapEditor.getJSON() };
  const reconciliation = reconcileDocumentToBlocks(documentJson, submission.draftAst, submission.draftAst?.defaults);
  const ast = normalizeDraftAstStructure(reconciliation.ast);
  const discrepancyCount = Object.values(reconciliation.discrepancies).reduce((sum, ids) => sum + ids.length, 0);
  updateSelectedSubmission({ document: documentJson, draftAst: ast, draftText: getCanonicalDraftText(ast), draftContent: renderDraftAstToHtml(ast) });
  // Keeping the two views in step is the normal case, not news for the
  // person writing; the count stays available for diagnosis.
  if (discrepancyCount) console.debug(`Structure view took ${discrepancyCount} change(s) from Document view.`);
}

function renderSubmissionDraft() {
  if (!submissionDraftTitle || !submissionDraftMeta || !submissionDraftDescription) return;
  const submission = state.submissions.find((item) => item.id === state.selectedSubmissionId);
  if (!submission) {
    submissionDraftTitle.textContent = 'Draft submission';
    submissionDraftMeta.textContent = 'Select a submission to begin drafting.';
    submissionDraftDescription.textContent = '';
    renderSubmissionDraftEditor(null);
    renderSubmissionDraftTree(null);
    renderSubmissionDraftSidebar();
    updateSubmissionPacketEditButton(null);
    updateSubmissionMoveReviewButton(null);
    clearReviewValidationIssues();
    renderDraftCompare(null);
    resetSubmissionDraftSidebarToggle();
    return;
  }
  submissionDraftTitle.textContent = submission.title;
  submissionDraftMeta.textContent = formatSubmissionDisplay(submission);
  submissionDraftDescription.textContent = submission.description || '';
  const template = (state.submissionTemplates || []).find((entry) => entry.id === submission.templateId);
  activeTemplateRules = template?.rules || null;
  renderSubmissionDraftEditor(submission);
  renderSubmissionDraftTree(submission);
  renderSubmissionDraftSidebar();
  updateSubmissionDraftInsertionTabs();
  updateLayoutControls();
  updateSubmissionPacketEditButton(submission);
  updateSubmissionMoveReviewButton(submission);
  renderDraftCompare(submission);
  clearReviewValidationIssues();
  resetSubmissionDraftSidebarToggle();
}

function renderSubmissionDraftEditor(submission) {
  if (!submissionDraftEditor || !submissionDraftFile || !submissionDraftStatus) return;
  if (!submission) {
    if (tiptapEditor && tiptapCollabMode === 'collab') collaboration?.editorClosed(tiptapSubmissionId);
    if (tiptapEditor) tiptapEditor.destroy();
    tiptapEditor = null;
    tiptapSubmissionId = null;
    tiptapCollabMode = null;
    submissionDraftEditor.innerHTML = '';
    submissionDraftEditor.setAttribute('contenteditable', 'false');
    submissionDraftEditor.classList.add('is-disabled');
    draftBlockEdits.clear();
    pendingDraftContentRefresh = false;
    setDraftViewButtonsDisabled(true);
    clearSubmissionDraftError();
    if (submissionDraftCitationsCount) {
      submissionDraftCitationsCount.textContent = '0';
    }
    submissionDraftFile.textContent = 'Start drafting your submission.';
    submissionDraftStatus.textContent = '';
    updateDraftConfigSidebar();
    return;
  }
  submissionDraftEditor.setAttribute('contenteditable', 'false');
  submissionDraftEditor.classList.remove('is-disabled');
  const ast = ensureSubmissionDraftAst(submission);
  submissionDraftEditor.innerHTML = renderDraftAstToHtml(ast);
  hydrateDocumentImages(submissionDraftEditor, documentImageStore);
  applyDraftBlockTextStyles(ast);
  renderSubmissionDraftTree(submission);
  draftBlockEdits.clear();
  pendingDraftContentRefresh = false;
  refreshDraftCitationHighlights();
  setDraftViewButtonsDisabled(false);
  submissionDraftFile.textContent = submission.draftContent
    ? 'Draft in progress'
    : 'Start drafting your submission.';
  submissionDraftStatus.textContent = submission.draftContent ? 'Draft is ready for edits.' : '';
  updateSubmissionDraftView();
  ensureTiptapEditor(submission);
  clearSubmissionDraftError();
  updateDraftConfigSidebar();
}

function renderDraftCompare(submission) {
  if (!submissionDraftComparePanel || !submissionDraftCompareSelect) return;
  const renders = submission && Array.isArray(submission.reviewRenders) ? submission.reviewRenders : [];
  const compareContainer = submissionDraftComparePanel.closest('.draft-compare');
  const compareLabel = submissionDraftCompareToggle?.closest('label');
  if (compareLabel) {
    compareLabel.title = renders.length
      ? 'Show an earlier Review render beside the draft'
      : 'No earlier Review render yet: Move to Review makes one, and it can be shown here after you redraft';
  }
  if (!renders.length) {
    submissionDraftComparePanel.classList.add('hidden');
    if (compareContainer) compareContainer.classList.remove('is-active');
    if (submissionDraftCompareToggle) {
      submissionDraftCompareToggle.checked = false;
      submissionDraftCompareToggle.disabled = true;
    }
    submissionDraftCompareSelect.innerHTML = '';
    submissionDraftCompareSelect.disabled = true;
    if (submissionDraftCompareTimestamp) submissionDraftCompareTimestamp.textContent = '';
    if (submissionDraftCompareFile) submissionDraftCompareFile.innerHTML = '';
    return;
  }

  if (submissionDraftCompareToggle) {
    submissionDraftCompareToggle.disabled = false;
  }
  submissionDraftCompareSelect.disabled = false;
  const selectedId =
    submissionDraftCompareSelect.value || submission.activeReviewRenderId || renders[renders.length - 1].id;
  submissionDraftCompareSelect.innerHTML = renders
    .map((render) => {
      const label = `Exported ${formatReviewTimestamp(render.createdAt)}`;
      const isSelected = render.id === selectedId ? 'selected' : '';
      return `<option value="${escapeHtml(render.id)}" ${isSelected}>${escapeHtml(label)}</option>`;
    })
    .join('');

  const isVisible = submissionDraftCompareToggle ? submissionDraftCompareToggle.checked : false;
  submissionDraftComparePanel.classList.toggle('hidden', !isVisible);
  if (compareContainer) {
    compareContainer.classList.toggle('is-active', isVisible);
  }
  if (!isVisible) return;

  const render = renders.find((item) => item.id === submissionDraftCompareSelect.value) || renders[renders.length - 1];
  if (submissionDraftCompareTimestamp) {
    submissionDraftCompareTimestamp.textContent = formatReviewTimestamp(render.createdAt);
  }
  if (submissionDraftCompareFile) {
    const mainDoc = render.documents?.[0];
    const html = mainDoc?.html || render.html || '';
    submissionDraftCompareFile.innerHTML = html
      ? `<div class="draft-compare__pages">${sanitizeDraftHtml(html)}</div>`
      : `<div class="review-viewer__file"><strong>${escapeHtml(mainDoc?.label || 'Main document')}</strong></div>`;
    hydrateDocumentImages(submissionDraftCompareFile, documentImageStore);
  }
}

function getActiveReviewRender(submission) {
  if (!submission || !Array.isArray(submission.reviewRenders) || submission.reviewRenders.length === 0) return null;
  if (submission.activeReviewRenderId) {
    const active = submission.reviewRenders.find((render) => render.id === submission.activeReviewRenderId);
    if (active) return active;
  }
  return submission.reviewRenders[submission.reviewRenders.length - 1];
}

// The review render is built from the editor itself: the document's
// top-level blocks as rendered (formatting decorations included), grouped
// into pages by the same measurement Document view paginates with
// (lib/editor-pagination.js measurePages). An off-screen copy is measured,
// so the pages are current even when Document view is not showing. Returns
// null when the editor is not available for this submission; the review
// render then falls back to renderDraftAstToReviewHtml.
const REVIEW_STRIPPED_ATTRIBUTES = ['contenteditable', 'draggable', 'spellcheck', 'translate', 'tabindex'];

function captureEditorPagesHtml(submission) {
  const view = tiptapEditor?.view;
  if (!view || view.isDestroyed || !submission || submission.id !== tiptapSubmissionId) return null;
  // A Structure edit can leave the mounted editor showing an older document.
  const canonical = view.state.schema.nodeFromJSON(getTiptapDocument(submission));
  if (!view.state.doc.eq(canonical)) syncTiptapFromLegacy(submission);
  const settings = getPaginationSettings(submission);
  const geometry = pageGeometry(settings.page);
  const host = document.createElement('div');
  host.className = 'draft-document-editor';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;';
  const copy = view.dom.cloneNode(true);
  copy.querySelectorAll('.document-page-gap, .document-page-end, .document-page-start, .document-image__controls, .document-image__missing').forEach((node) => node.remove());
  copy.querySelectorAll('.citation-detected, .find-match').forEach((node) => node.classList.remove('citation-detected', 'find-match', 'find-match--current'));
  applyPageGeometryToEditor({ dom: copy }, geometry);
  host.appendChild(copy);
  document.body.appendChild(host);
  try {
    return paginateReviewCopy(copy, host, settings);
  } finally {
    host.remove();
  }
}

function paginateReviewCopy(copy, host, settings) {
  const geometry = pageGeometry(settings.page);
  const entries = collectFlowFromDom(copy);
  if (!entries.length) return null;
  const layout = measurePages(entries, geometry, { measureNotes: createNoteMeasurer(host, geometry) });
  const pages = [];
  entries.forEach((entry, index) => {
    const pageNumber = layout.pageOfBlock[index];
    const current = pages[pages.length - 1];
    if (current && current.pageNumber === pageNumber) current.entries.push(entry);
    else pages.push({ pageNumber, entries: [entry] });
  });
  pages.forEach((page, index) => {
    const nextStart = pages[index + 1]?.pageNumber ?? layout.pageCount + 1;
    page.covers = Math.max(1, nextStart - page.pageNumber);
  });
  copy.querySelectorAll('*').forEach((node) => {
    REVIEW_STRIPPED_ATTRIBUTES.forEach((name) => node.removeAttribute(name));
    node.classList.remove('ProseMirror-selectednode', 'ProseMirror-focused', 'is-editor-empty', 'is-empty');
  });
  // Each page rebuilds the containers its blocks sit in, so a section that
  // runs over a page break continues on the next sheet. The blocks and
  // containers a page opens with lose their top margin, as they do at the
  // top of a page in Document view.
  const buildPageBody = (page) => {
    const body = document.createElement('div');
    body.className = 'review-document__body draft-document-editor__content';
    let open = [];
    page.entries.forEach((entry, entryIndex) => {
      const ancestors = entry.ancestors || [];
      let shared = 0;
      while (shared < open.length && shared < ancestors.length && open[shared].source === ancestors[shared]) shared += 1;
      open = open.slice(0, shared);
      for (let depth = shared; depth < ancestors.length; depth += 1) {
        const source = ancestors[depth];
        const shell = source.cloneNode(false);
        const sourceContent = source.querySelector(':scope > .certificate-block-content, :scope > .order-block-content, :scope > .classact-section-content');
        const content = sourceContent ? sourceContent.cloneNode(false) : shell;
        if (content !== shell) shell.appendChild(content);
        if (entryIndex === 0) shell.classList.add('review-document__page-start');
        (depth === 0 ? body : open[depth - 1].content).appendChild(shell);
        open.push({ source, content });
      }
      if (entryIndex === 0) entry.element.classList.add('review-document__page-start');
      (open.length ? open[open.length - 1].content : body).appendChild(entry.element);
    });
    return body.outerHTML;
  };
  const furnitureStrip = (kind, slots) => `<div class="review-document__${kind}">${slots
    .map(([slot, text]) => `<span class="review-document__${kind}-slot review-document__${kind}-slot--${slot}">${escapeHtml(text || '')}</span>`)
    .join('')}</div>`;
  const sheets = pages.map((page) => {
    const lastPage = page.pageNumber + page.covers - 1;
    const furniture = pageFurniture(settings, lastPage, layout.pageCount);
    const header = furnitureStrip('header', [['left', furniture.headerLeft], ['right', furniture.headerRight]]);
    const footer = furnitureStrip('footer', [['left', furniture.footerLeft], ['center', furniture.footerCenter], ['right', furniture.footerRight]]);
    const height = page.covers > 1 ? ` style="min-height:calc(var(--page-height) * ${page.covers})"` : '';
    // Footnotes print at the foot of the sheet their marks are on.
    const notes = footnotesHtml(page.entries.flatMap((entry) => entry.footnotes || []), escapeHtml);
    const gutter = settings.lineNumbering?.enabled
      ? `<div class="document-line-gutter review-document__gutter">${Array.from({ length: PLEADING_LINES }, (_, index) => `<span class="document-line-gutter__number" style="top:${(((index + 0.5) / PLEADING_LINES) * 100).toFixed(3)}%">${index + 1}</span>`).join('')}</div>`
      : '';
    return `<section class="review-document__page" data-page="${page.pageNumber}"${height}>${header}${gutter}${buildPageBody(page)}${notes}${footer}</section>`;
  });
  const style = `--page-width:${geometry.widthIn}in;--page-height:${geometry.heightIn}in;--page-margin:${geometry.marginIn}in`;
  return sanitizeDraftHtml(`<div class="review-document" data-page-count="${layout.pageCount}" data-page-size="${escapeHtml(geometry.size)}" data-page-orientation="${escapeHtml(geometry.orientation)}" style="${style}">${sheets.join('')}</div>`);
}

// The editor's status line (the status bar in Document view).
function setDraftStatus(message) {
  if (submissionDraftStatus) submissionDraftStatus.textContent = message;
}

// ---- Redaction mode (Review → Redact) -----------------------------------
//
// Redaction is done on the Review screen, on the pages that are filed: a
// bar under Review's toolbar where text is marked for redaction, with the
// document's choice of when marked text is taken out (lib/editor-redaction.js):
// - 'export': the words stay in the draft, editable; Review shows them as
//   grey boxes it can open; Export, submission packages and filed copies
//   take them out.
// - 'leave': leaving Redaction mode (Done, Redact, Redraft, Export, Mark as
//   ready, leaving Review or closing the page) replaces the marked words
//   with rectangles in the draft and on the render's pages, so they are gone from
//   both and from everything made from them.
//
// Each mark is set on the render's pages (every stored copy: the pages
// Export prints, each document tab and the tracked-changes copy) and in the
// draft, found there by the paragraph's id and the passage's place in it,
// so the draft's XML, Submissions' checks and the next Review render carry
// it. The render stays current: the draft's updated time does not move.

function redactionTiming(submission = getSelectedSubmission()) {
  return submission?.redactionTiming === 'leave' ? 'leave' : 'export';
}

// The draft's editor, holding the draft as saved, or null.
function draftEditorFor(submission) {
  const editor = submission ? ensureTiptapEditor(submission) : null;
  if (!editor || editor.isDestroyed) return null;
  // A Structure edit can leave the mounted editor showing an older document.
  const canonical = editor.state.schema.nodeFromJSON(getTiptapDocument(submission));
  if (!editor.state.doc.eq(canonical)) syncTiptapFromLegacy(submission);
  return editor;
}

// Makes a change to the draft from Review, saved as an ordinary edit but
// without moving the draft's updated time.
function dispatchDraftEditFromReview(editor, tr) {
  draftEditFromReview = true;
  try {
    editor.view.dispatch(tr);
    persistTiptapDocument(editor);
  } finally {
    draftEditFromReview = false;
  }
}

const textblockIdsOf = (doc) => {
  const ids = new Set();
  doc.descendants((node) => {
    if (node.isTextblock && node.attrs?.id) ids.add(node.attrs.id);
    return true;
  });
  return ids;
};

// Every stored copy of the render's pages, changed by `change(html)`;
// identical copies stay identical. The main document's stored XML is made
// again from the draft with its redactions taken out.
function changeRenderPages(submission, render, change) {
  const done = new Map();
  const map = (html) => {
    if (typeof html !== 'string' || !html) return html;
    if (!done.has(html)) done.set(html, change(html));
    return done.get(html);
  };
  let xml = null;
  try {
    const redacted = redactedDraftProjection(submission);
    xml = redacted ? exportRedactedXml(redacted.ast) : exportLegalDocMlXml(ensureSubmissionDraftAst(submission));
  } catch (error) {
    console.warn('Could not make the XML again after a redaction.', error);
  }
  const tracking = render.tracking
    ? Object.fromEntries(Object.entries(render.tracking).map(([id, entry]) => [id, entry?.html ? { ...entry, html: map(entry.html) } : entry]))
    : render.tracking;
  return {
    ...render,
    html: map(render.html),
    documents: (render.documents || []).map((doc) => ({
      ...doc,
      html: map(doc.html),
      ...(doc.docxHtml ? { docxHtml: map(doc.docxHtml) } : {}),
      ...(doc.id === 'main' && xml && doc.xml ? { xml } : {}),
    })),
    ...(tracking ? { tracking } : {}),
  };
}

// Saves a render changed by a redaction, with the time redactions changed
// (Submissions' checks read the document again).
function saveRedactedRender(nextRender) {
  const latest = getSelectedSubmission();
  const now = new Date().toISOString();
  updateSelectedSubmission({
    reviewRenders: (latest.reviewRenders || []).map((item) => (item.id === nextRender.id ? { ...nextRender, redactionMode: redactionMode(latest.redactionMode), redactedAt: now } : item)),
    redactedAt: now,
  });
  flushSubmissionsSave();
}

const editHtml = (html, edit) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  edit(host);
  return host.innerHTML;
};

// Re-renders Review where the reader was, after the pages changed.
function rerenderReviewKeepingPlace() {
  const top = reviewCanvas?.scrollTop || 0;
  const left = reviewCanvas?.scrollLeft || 0;
  renderSubmissionReview();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!reviewCanvas) return;
    reviewCanvas.scrollTop = top;
    reviewCanvas.scrollLeft = left;
  }));
}

function reviewRedactionRender() {
  const submission = getSelectedSubmission();
  const render = getActiveReviewRender(submission);
  return render?.html ? { submission, render } : null;
}

function enterReviewRedaction() {
  if (!reviewRedactionRender()) return;
  if (reviewTrackingSaveTimer) saveReviewTracking();
  // Marking is not editing: Track changes and New comment wait.
  if (reviewTrackToggle?.getAttribute('aria-pressed') === 'true') setReviewTracking(false);
  if (isCommentModeActive) setCommentMode(false);
  reviewRedactionActive = true;
  updateReviewRedactionUi();
  setReviewHint();
}

// Leaves Redaction mode; with the 'leave' setting, the marked words are
// taken out of the draft and the render's pages. Returns how many
// redactions that took.
function leaveReviewRedaction() {
  if (!reviewRedactionActive) return 0;
  reviewRedactionActive = false;
  const applied = redactionTiming() === 'leave' ? takeOutReviewRedactions() : 0;
  updateReviewRedactionUi();
  if (currentViewId === 'submission-review') {
    setReviewHint(applied ? `${pluralize(applied, 'redaction')} taken out of the draft and these pages.` : null);
  }
  return applied;
}

// Replaces the marked passages with rectangles in the draft and on
// the render's pages, and saves both. Undo, offered once it is done, puts
// the words back while nothing else has changed.
function takeOutReviewRedactions() {
  const context = reviewRedactionRender();
  if (!context) return 0;
  const { submission, render } = context;
  const editor = draftEditorFor(submission);
  if (!editor) return 0;
  const count = redactionRanges(editor.state.doc).filter((range) => !range.applied).length;
  const mode = redactionMode(submission.redactionMode);
  const applied = redactRenderHtml(render.html, { mode });
  const tr = applyRedactionsTransaction(editor.state, { mode, widthsByBlock: applied.widthsByBlock });
  if (!tr) return 0;
  const before = getSelectedSubmission();
  dispatchDraftEditFromReview(editor, tr);
  // A tracked change inside a redaction goes with its words.
  saveRedactedRender(changeRenderPages(getSelectedSubmission(), render, (html) => (
    html === render.html ? applied.html : redactRenderHtml(html, { mode }).html
  )));
  const after = getSelectedSubmission();
  if (currentViewId === 'submission-review') rerenderReviewKeepingPlace();
  notify.success({
    title: `${pluralize(count, 'redaction')} taken out`,
    description: 'The words are gone from the draft and from this Review render.',
    action: { label: 'Undo', onClick: () => undoTakeOutReviewRedactions(before, after) },
  });
  return count;
}

function undoTakeOutReviewRedactions(before, after) {
  const current = state.submissions.find((item) => item.id === before.id);
  if (!current || current.document !== after.document || current.reviewRenders !== after.reviewRenders) {
    notify.info({ title: 'Nothing to undo', description: 'The document has changed since the words were taken out.' });
    return;
  }
  const previous = state.selectedSubmissionId;
  state.selectedSubmissionId = before.id;
  draftEditFromReview = true;
  try {
    updateSelectedSubmission({
      document: before.document,
      draftAst: before.draftAst,
      draftText: before.draftText,
      draftContent: before.draftContent,
      reviewRenders: before.reviewRenders,
      redactedAt: new Date().toISOString(),
    });
  } finally {
    draftEditFromReview = false;
    state.selectedSubmissionId = previous;
  }
  flushSubmissionsSave();
  if (tiptapEditor && tiptapSubmissionId === before.id) syncTiptapFromLegacy(state.submissions.find((item) => item.id === before.id));
  if (currentViewId === 'submission-review' && state.selectedSubmissionId === before.id) rerenderReviewKeepingPlace();
  notify.info({ title: 'Redactions put back', description: 'The words are marked for redaction again.' });
}

// Redact selection: marks the text selected on the pages, or unmarks it
// when all of it is marked already.
function redactReviewSelection() {
  const context = reviewRedactionRender();
  const container = document.getElementById('review-content-container');
  if (!context || !container) return;
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if (!range || range.collapsed || !container.contains(range.commonAncestorContainer) || !selection.toString().trim()) {
    setReviewHint('Select the text to redact first.');
    return;
  }
  if (reviewTrackingSaveTimer) saveReviewTracking();
  const { submission, render } = context;
  const editor = draftEditorFor(submission);
  if (!editor) {
    setReviewHint('The draft could not be opened, so nothing was redacted.');
    return;
  }
  const ids = textblockIdsOf(editor.state.doc);
  const isTextblockId = (id) => ids.has(id);
  const spans = pageSelectionSpans(container, range, isTextblockId);
  const added = Array.from(container.querySelectorAll('ins.track-change')).some((element) => range.intersectsNode(element) && element.textContent.trim());
  if (!spans.length && !Array.from(container.querySelectorAll('[data-id]')).some((element) => ids.has(element.dataset.id))) {
    setReviewHint('These pages were made without the draft\'s paragraphs, so they cannot be redacted. Redraft, then move the draft to Review again.');
    return;
  }
  if (!spans.length) {
    setReviewHint(added
      ? 'Words added with Track changes are not in the draft yet: Redraft, then redact them in the next Review.'
      : 'Select text in the document itself. Headers, footers and line numbers are not redacted.');
    return;
  }
  const plan = planPageRedaction(editor.state.doc, spans);
  if (plan.missed.length) {
    setReviewHint('That text has changed in the draft since this render was made, so nothing was redacted. Move the draft to Review again, then redact it.');
    return;
  }
  const current = pageRedactionState(container, spans, isTextblockId);
  if (current.all && !current.marked) {
    setReviewHint('That text has been taken out already.');
    return;
  }
  const on = !current.all;
  const tr = setRedactionTransaction(editor.state, plan.ranges, on);
  let changed = 0;
  const baseHtml = editHtml(render.html, (host) => { changed = setPageRedaction(host, spans, on, isTextblockId); });
  if (!tr || !changed) {
    setReviewHint('The passage could not be matched on the pages to export. Move the draft to Review again, then redact it.');
    return;
  }
  dispatchDraftEditFromReview(editor, tr);
  saveRedactedRender(changeRenderPages(getSelectedSubmission(), render, (html) => (
    html === render.html ? baseHtml : editHtml(html, (host) => setPageRedaction(host, spans, on, isTextblockId))
  )));
  selection.removeAllRanges();
  rerenderReviewKeepingPlace();
  const timing = redactionTiming();
  setReviewHint(on
    ? `${added ? 'Redacted, apart from words added with Track changes, which are not in the draft yet. ' : 'Redacted. '}${timing === 'leave' ? 'The words are taken out when you leave redaction.' : 'The words are taken out when the document is exported or filed.'}`
    : 'Redaction removed.');
}

function updateReviewRedactionUi() {
  const timing = redactionTiming();
  const review = document.getElementById('submission-review');
  review?.setAttribute('data-redaction-timing', timing);
  review?.classList.toggle('is-redacting', reviewRedactionActive);
  const toggle = document.getElementById('review-redact-toggle');
  toggle?.setAttribute('aria-pressed', String(reviewRedactionActive));
  if (toggle) toggle.disabled = !reviewRedactionRender();
  if (!reviewRedactionBar) return;
  const wasHidden = reviewRedactionBar.classList.contains('hidden');
  reviewRedactionBar.classList.toggle('hidden', !reviewRedactionActive);
  if (wasHidden !== !reviewRedactionActive) requestAnimationFrame(() => fitReviewWorkspace());
  if (!reviewRedactionActive) return;
  reviewRedactionBar.querySelectorAll('input[name="review-redaction-timing"]').forEach((input) => {
    input.checked = input.value === timing;
  });
  const mode = redactionMode(getSelectedSubmission()?.redactionMode);
  document.getElementById('review-redaction-mode').value = mode;
  const note = document.getElementById('review-redaction-note');
  if (note) {
    const timingNote = timing === 'leave'
      ? 'Marked text is deleted from these pages and from the draft when you leave redaction.'
      : 'Marked text stays in the draft until export or filing.';
    const modeNote = mode === 'enhanced'
      ? 'Each marked passage gets a fixed-width rectangle and the text reflows. Use only where layout changes are permitted.'
      : 'Each marked passage gets a rectangle the width of the selected text on each line.';
    note.textContent = `${modeNote} ${timingNote}`;
  }
  const done = document.getElementById('review-redaction-done');
  if (done) done.textContent = timing === 'leave' ? 'Take out and close' : 'Done';
  const count = document.getElementById('review-redaction-count');
  const submission = getSelectedSubmission();
  if (count && submission) {
    const editor = draftEditorFor(submission);
    const ranges = editor ? redactionRanges(editor.state.doc) : [];
    const marked = ranges.filter((range) => !range.applied).length;
    const applied = ranges.length - marked;
    count.textContent = ranges.length
      ? [marked && `${pluralize(marked, 'redaction')} marked`, applied && `${applied} taken out`].filter(Boolean).join(', ')
      : 'Nothing redacted yet.';
  }
}

function setupReviewRedaction() {
  document.getElementById('review-redact-toggle')?.addEventListener('click', () => {
    if (reviewRedactionActive) leaveReviewRedaction();
    else enterReviewRedaction();
  });
  if (!reviewRedactionBar) return;
  // The buttons keep the selection on the pages, as the toolbar does.
  reviewRedactionBar.addEventListener('mousedown', (event) => {
    if (event.target.closest('button')) event.preventDefault();
  });
  document.getElementById('review-redaction-mark')?.addEventListener('click', () => {
    redactReviewSelection();
    updateReviewRedactionUi();
  });
  reviewRedactionBar.addEventListener('change', (event) => {
    if (event.target.id === 'review-redaction-mode') {
      const context = reviewRedactionRender();
      if (!context) return;
      updateSelectedSubmission({ redactionMode: redactionMode(event.target.value) });
      if (/data-redaction="marked"/.test(context.render.html)) saveRedactedRender(context.render);
      else flushSubmissionsSave();
    } else if (event.target.name === 'review-redaction-timing') {
      updateSelectedSubmission({ redactionTiming: event.target.value === 'leave' ? 'leave' : 'export' });
    } else return;
    updateReviewRedactionUi();
  });
  document.getElementById('review-redaction-done')?.addEventListener('click', () => leaveReviewRedaction());
  document.getElementById('submission-review')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !reviewRedactionActive) return;
    if (event.target.closest?.('.modal, .timeline-modal, .review-comment-popover')) return;
    leaveReviewRedaction();
  });
}

function redactRenderHtml(html, { mode, forExport = false, settings } = {}) {
  const host = document.createElement('div');
  host.className = 'review-viewer__content';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;max-height:none;overflow:visible;';
  host.innerHTML = html;
  document.body.appendChild(host);
  try {
    if (forExport) removeReviewArtifacts(host);
    const result = redactRenderedPages(host, { mode });
    const reflow = forExport && host.querySelector('[data-redaction-box="enhanced"]');
    return { ...result, html: reflow ? reflowRedactedPages(host, settings) : host.innerHTML };
  } finally {
    host.remove();
  }
}

// Rejoin the reviewed page bodies and paginate after fixed-width redaction.
function reflowRedactedPages(host, settings) {
  const bodies = [...host.querySelectorAll('.review-document__page > .review-document__body')];
  if (!bodies.length) return host.innerHTML;
  const flow = bodies[0].cloneNode(false);
  flow.classList.remove('review-document__body');
  const contentSelector = ':scope > .certificate-block-content, :scope > .order-block-content, :scope > .classact-section-content';
  const append = (parent, child) => {
    const previous = parent.lastElementChild;
    const content = child.querySelector(contentSelector);
    const priorContent = child.dataset.id && previous?.dataset.id === child.dataset.id && previous.querySelector(contentSelector);
    if (content && priorContent) [...content.children].forEach((entry) => append(priorContent, entry));
    else parent.appendChild(child);
  };
  bodies.forEach((body) => [...body.children].forEach((child) => append(flow, child)));
  flow.querySelectorAll('.review-document__page-start').forEach((node) => node.classList.remove('review-document__page-start'));
  host.replaceChildren(flow);
  applyPageGeometryToEditor({ dom: flow }, pageGeometry(settings.page));
  return paginateReviewCopy(flow, host, settings) || flow.outerHTML;
}

// Folds or deletes the draft's remaining empty paragraphs in the editor (so
// the draft, the snapshot and the pages all lose them), before a review
// render. Returns how many places changed.
function tidyDraftBlankParagraphs(submission) {
  const view = tiptapEditor?.view;
  if (!view || view.isDestroyed || !submission || submission.id !== tiptapSubmissionId) return 0;
  // A Structure edit can leave the mounted editor showing an older document.
  const canonical = view.state.schema.nodeFromJSON(getTiptapDocument(submission));
  if (!view.state.doc.eq(canonical)) syncTiptapFromLegacy(submission);
  return tidyBlankParagraphs(tiptapEditor);
}

// The app's own stylesheet rules, for the print window: the review render
// is the editor's markup, so it prints with the editor's CSS.
function collectDocumentCss() {
  return Array.from(document.styleSheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules || []).map((rule) => rule.cssText);
    } catch {
      return [];
    }
  }).join('\n');
}

// The draft with every redaction (applied or only marked) taken out of its
// text, as the block AST, HTML and plain text; null when nothing is
// redacted. Review snapshots and the XML export are made from this, never
// from the draft itself.
function redactedDraftProjection(submission) {
  const documentJson = getTiptapDocument(submission);
  if (!hasRedactions(documentJson)) return null;
  const { document: redacted, count } = redactDocumentJson(documentJson, { mode: redactionMode(submission.redactionMode) });
  const ast = normalizeDraftAstStructure(tiptapToLegacyAst(redacted, ensureSubmissionDraftAst(submission).defaults));
  return { ast, html: renderDraftAstToHtml(ast, redacted), text: getCanonicalDraftText(ast), count };
}

function createReviewSnapshot(submission) {
  const redacted = redactedDraftProjection(submission);
  const ast = redacted?.ast || ensureSubmissionDraftAst(submission);
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    pagesHtml: captureEditorPagesHtml(submission),
    draftAst: JSON.parse(JSON.stringify(ast)),
    draftContent: redacted ? redacted.html : (submission.draftContent || renderDraftAstToHtml(ast)),
    draftText: redacted ? redacted.text : (submission.draftText || getCanonicalDraftText(ast)),
    redactionCount: redacted?.count || 0,
    packetItems: getSubmissionPacketItems(submission),
    draftFileName: submission.draftFileName || null,
  };
}

function getSnapshotDraftLines(snapshot) {
  return String(snapshot?.draftText || '')
    .split('\n')
    .map((line) => line.trim());
}

function getExhibitLabelFromItem(item) {
  if (!item) return null;
  const label = item.label || item.title || '';
  if (!label) return null;
  return String(label).replace(/^exhibit\s+/i, '').trim();
}

/**
 * Export checklist validation.
 *
 * Returns { errors: string[], warnings: string[], checkedAt: string }
 *
 * BLOCKING ERRORS (prevent export):
 *   - Empty document / no blocks
 *   - Duplicate block IDs (AST invariant)
 *   - Empty blocks other than paragraphs and headings (blank lines are
 *     tidied away before the checklist runs)
 *   - Unresolved placeholders: [placeholder...], TODO, FIXME
 *   - Invalid markers: [invalid], lines starting with !!
 *   - Broken exhibit references (no matching file)
 *   - Missing exhibit file attachments
 *   - Duplicate exhibit labels
 *   - Subdocuments with missing content
 *   - Duplicate subdocument labels
 *   - Render failure markers: [render-fail], [render-fail:label]
 *
 * WARNINGS (non-blocking, informational):
 *   - Very short blocks (< 10 chars, might be accidental)
 *   - Unclosed brackets that look like references
 *   - Exhibits in packet but not referenced in document
 */
function runReviewChecklist(snapshot) {
  const errors = [];
  const warnings = [];
  const blocks = collectDraftAstBlocks(getDraftAstRoot(snapshot?.draftAst));
  const text = String(snapshot?.draftText || '');
  const lines = getSnapshotDraftLines(snapshot);

  const structuralValidation = validateSubmissionAstStructure(snapshot?.draftAst);
  if (isStrictModeEnabled()) {
    structuralValidation.errors.forEach((issue) => errors.push(`LegalDocML structure: ${issue}`));
  } else {
    structuralValidation.errors.forEach((issue) => warnings.push(`LegalDocML structure: ${issue}`));
  }
  structuralValidation.warnings.forEach((issue) => warnings.push(`LegalDocML warning: ${issue}`));

  // === AST STRUCTURE CHECKS (BLOCKING) ===

  if (!blocks.length) {
    errors.push('Document structure is empty. Add at least one block before exporting.');
  }

  const template = (state.submissionTemplates || []).find((entry) => entry.id === snapshot?.templateId);
  if (isStrictModeEnabled() && template?.rules?.requiredBlocks) {
    const requiredKeys = collectTemplateRequiredBlockKeys(template.structure || []);
    const draftKeys = collectTemplateRequiredBlockKeys(getDraftAstRoot(snapshot?.draftAst)?.children || []);
    requiredKeys.forEach((key) => {
      if (!draftKeys.has(key)) {
        errors.push(`Template required block missing: ${key}.`);
      }
    });
  }
  if (isStrictModeEnabled() && template?.rules?.fixedOrder) {
    const expectedOrder = collectTemplateBlockOrder(template.structure || []);
    const draftOrder = collectTemplateBlockOrder(getDraftAstRoot(snapshot?.draftAst)?.children || []);
    const expected = expectedOrder.join(' > ');
    const actual = draftOrder.slice(0, expectedOrder.length).join(' > ');
    if (expected && expected !== actual) {
      errors.push('Template fixed block ordering was changed. Restore the required order before export.');
    }
  }

  const blockIds = new Set();
  const seenBlockTexts = new Map(); // For duplicate content detection
  const parents = createDraftParentMap(getDraftAstRoot(snapshot?.draftAst));
  blocks.forEach((block, index) => {
    const blockNum = index + 1;

    // Block ID validation
    if (!block?.id) {
      errors.push(`Block ${blockNum} is missing a structural identifier.`);
      return;
    }
    if (blockIds.has(block.id)) {
      errors.push(`Block ${blockNum} reuses an existing identifier (duplicate ID: ${block.id}).`);
    }
    blockIds.add(block.id);

    // Block content validation
    const blockText = String(block.text || extractDraftTextFromHtml(block.html) || '').trim();
    if (!blockText && (isStructuralBlockType(block.type) || ['structural-element', 'split-line-segment', 'document-field'].includes(block.type))) return;
    const parent = parents.get(block.id);
    const inCell = ['table-cell', 'table-header'].includes(parent?.type);
    if (block.type === 'table') {
      const rows = block.children || [];
      if (!rows.length || rows.some(row => row.type !== 'table-row' || !row.children?.length)) {
        errors.push(`Table at block ${blockNum} needs a row with cells.`);
      } else {
        const contents = rows.flatMap(row => row.children.flatMap(cell => cell.children || []));
        const hasEntry = contents.some(child => child.type !== 'text' || String(child.text || extractDraftTextFromHtml(child.html) || '').trim());
        if (!hasEntry) warnings.push(`Table at block ${blockNum} has no entries.`);
      }
      return;
    }
    if (['table-row', 'table-header', 'table-cell', 'list', 'item', 'line-break', 'page-break'].includes(block.type)) return;
    if (inCell && !blockText && block.type === 'text') return;
    // A picture has no text; it needs its image.
    if (block.type === 'image') {
      if (!block.attrs?.assetId && !block.attrs?.src) errors.push(`Block ${blockNum} is a picture with no image.`);
      return;
    }
    // An empty paragraph or heading is a blank line, not a mistake to fix:
    // Move to Review removes them first, and any left are skipped.
    if (!blockText && block.type === 'text') return;
    if (!blockText) {
      errors.push(`Block ${blockNum} is empty or invalid.`);
      return;
    }

    // Unresolved placeholders (BLOCKING)
    if (/\[placeholder[^\]]*\]/i.test(blockText)) {
      errors.push(`Block ${blockNum} contains unresolved [placeholder] marker.`);
    }
    if (/\bTODO\b/i.test(blockText)) {
      errors.push(`Block ${blockNum} contains unresolved TODO marker.`);
    }
    if (/\bFIXME\b/i.test(blockText)) {
      errors.push(`Block ${blockNum} contains unresolved FIXME marker.`);
    }

    // Invalid markers (BLOCKING)
    if (/\[invalid\]/i.test(blockText)) {
      errors.push(`Block ${blockNum} contains [invalid] marker.`);
    }

    // Render failure markers (BLOCKING)
    if (/\[render-fail\]/i.test(blockText) || /\[render-fail:[^\]]+\]/i.test(blockText)) {
      errors.push(`Block ${blockNum} contains render failure marker.`);
    }

    // Very short blocks (WARNING)
    if (!inCell && block.type === 'text' && blockText.length > 0 && blockText.length < 10 && !/^#|^\[/.test(blockText)) {
      warnings.push(`Block ${blockNum} is very short (${blockText.length} chars) - verify it's complete.`);
    }

    // Unclosed bracket patterns (WARNING)
    const unclosedBrackets = blockText.match(/\[[^\]]{0,50}$/);
    if (unclosedBrackets) {
      warnings.push(`Block ${blockNum} may have an unclosed bracket: "${unclosedBrackets[0]}..."`);
    }
  });

  // === LINE-LEVEL CHECKS (BLOCKING) ===

  lines.forEach((line, index) => {
    if (!line) return;
    const lineNum = index + 1;

    // Invalid line marker
    if (line.startsWith('!!')) {
      errors.push(`Line ${lineNum} starts with invalid marker "!!".`);
    }
  });

  // === EXHIBIT REFERENCE CHECKS ===

  const exhibitRefs = new Map();
  const duplicateExhibits = new Set();
  const exhibitRefPattern = /\[exhibit:([^\]]+)\]/gi;

  Array.from(text.matchAll(exhibitRefPattern)).forEach((match) => {
    const label = match[1]?.trim();
    if (!label) return;
    const normalizedLabel = label.toLowerCase();
    if (exhibitRefs.has(normalizedLabel)) {
      duplicateExhibits.add(label);
    }
    exhibitRefs.set(normalizedLabel, label); // Store original case
  });

  // Duplicate exhibit references (BLOCKING)
  duplicateExhibits.forEach((label) => {
    errors.push(`Exhibit label "${label}" is referenced more than once.`);
  });

  // Check exhibit files exist
  const exhibitItems = (snapshot?.packetItems || [])
    .map((item) => ({ ...item, normalizedLabel: getExhibitLabelFromItem(item) }))
    .filter((item) => item.group === 'exhibit' || /exhibit/i.test(item.label || ''));
  const exhibitLookup = new Map(
    exhibitItems
      .filter((item) => item.normalizedLabel)
      .map((item) => [String(item.normalizedLabel).toLowerCase(), item]),
  );

  exhibitRefs.forEach((originalLabel, normalizedLabel) => {
    const item = exhibitLookup.get(normalizedLabel);
    if (!item) {
      errors.push(`Exhibit reference "${originalLabel}" has no matching exhibit file.`);
      return;
    }
    if (!item.details || item.details.length === 0) {
      errors.push(`Exhibit "${originalLabel}" is missing its required file attachment.`);
    }
  });

  // Exhibits in packet but not referenced (WARNING)
  exhibitLookup.forEach((item, normalizedLabel) => {
    if (!exhibitRefs.has(normalizedLabel)) {
      warnings.push(`Exhibit "${item.normalizedLabel}" is in packet but not referenced in document.`);
    }
  });

  // === SUBDOCUMENT CHECKS ===

  const subdocRefs = new Map();
  const duplicateSubdocs = new Set();
  const subdocPattern = /\[subdoc:([^\]]+)\]/gi;

  Array.from(text.matchAll(subdocPattern)).forEach((match) => {
    const label = match[1]?.trim();
    if (!label) return;
    const normalizedLabel = label.toLowerCase();
    if (subdocRefs.has(normalizedLabel)) {
      duplicateSubdocs.add(label);
    }
    subdocRefs.set(normalizedLabel, label);
  });

  // Duplicate subdocuments (BLOCKING)
  duplicateSubdocs.forEach((label) => {
    errors.push(`Subdocument "${label}" is referenced more than once.`);
  });

  // Subdocuments must have content on same line (BLOCKING)
  lines.forEach((line, index) => {
    const match = line.match(/\[subdoc:([^\]]+)\]/i);
    if (!match) return;
    const remaining = line.replace(match[0], '').trim();
    if (!remaining) {
      errors.push(`Subdocument "${match[1]?.trim() || 'Unnamed'}" on line ${index + 1} is missing required content.`);
    }
  });

  // Sort errors and warnings for consistent ordering
  errors.sort();
  warnings.sort();

  return {
    errors,
    warnings,
    // Legacy compatibility: combined issues array
    issues: errors,
    hasErrors: errors.length > 0,
    hasWarnings: warnings.length > 0,
    checkedAt: new Date().toISOString(),
  };
}

function getSubdocumentList(snapshot) {
  const subdocs = [];
  const text = String(snapshot?.draftText || '');
  Array.from(text.matchAll(/\[subdoc:([^\]]+)\]/gi)).forEach((match) => {
    const label = match[1]?.trim();
    if (!label) return;
    if (!subdocs.find((item) => item.label === label)) {
      subdocs.push({ id: `subdoc-${label}`, label });
    }
  });
  return subdocs;
}

function shouldRenderFail(snapshot, doc) {
  const text = String(snapshot?.draftText || '');
  if (!text) return false;
  if (text.includes('[render-fail]')) return true;
  if (doc?.label && text.includes(`[render-fail:${doc.label}]`)) return true;
  return false;
}

function renderReviewDocuments(snapshot) {
  const ast = snapshot?.draftAst;
  // Pages built from the editor agree with Document view by construction;
  // the AST renderer remains for exports made without a mounted editor.
  const renderedHtml = snapshot?.pagesHtml || renderDraftAstToReviewHtml(ast);
  const xml = snapshot?.redactionCount ? exportRedactedXml(ast) : exportLegalDocMlXml(ast);
  if (!xml || !xml.trim().startsWith('<?xml')) {
    return { documents: [], failures: [{ doc: { label: 'Main document' }, message: 'Malformed XML export output.' }], success: false };
  }
  const documents = [];
  const mainDoc = {
    id: 'main',
    label: 'Main document',
    path: `/renders/${snapshot.id}/main.pdf`,
    html: renderedHtml,
    docxHtml: renderedHtml,
    xml,
  };
  documents.push(mainDoc);
  const subdocs = getSubdocumentList(snapshot);
  subdocs.forEach((subdoc) => {
    documents.push({
      id: subdoc.id,
      label: subdoc.label,
      path: `/renders/${snapshot.id}/${subdoc.label.replace(/\s+/g, '-').toLowerCase()}.pdf`,
      html: renderedHtml,
    });
  });

  const failures = [];
  documents.forEach((doc) => {
    let success = true;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (shouldRenderFail(snapshot, doc)) {
        success = false;
      } else {
        success = true;
      }
      if (success) break;
      if (submissionDraftStatus) {
        submissionDraftStatus.textContent = `Rendering ${doc.label} failed. Retrying...`;
      }
    }
    if (!success) {
      failures.push({ doc, message: `Rendering failed for ${doc.label}.` });
    }
  });

  return {
    documents,
    failures,
    success: failures.length === 0,
  };
}

/**
 * Move-to-Review Export Pipeline
 *
 * Pipeline stages with checkpointing:
 *   1. FLUSH - Save pending draft edits (checkpoint: draft is clean)
 *   2. SNAPSHOT - Create immutable snapshot (checkpoint: snapshot created)
 *   3. VALIDATE - Run checklist validation (checkpoint: validation passed)
 *   4. RENDER - Generate PDF documents (checkpoint: documents rendered)
 *   5. COMMIT - Update submission to review state (checkpoint: state changed)
 *
 * On failure at any stage:
 *   - Pipeline aborts immediately
 *   - No partial state changes occur (atomic)
 *   - Status message shows which stage failed
 *   - User remains in Draft view
 *
 * Retry behavior:
 *   - Document rendering retries once on failure
 *   - Other stages fail immediately without retry
 */

// Pipeline stage tracking for debugging
const EXPORT_STAGES = {
  FLUSH: 'flush',
  SNAPSHOT: 'snapshot',
  VALIDATE: 'validate',
  RENDER: 'render',
  COMMIT: 'commit',
};

function beginSubmissionReviewExport() {
  let submission = getSelectedSubmission();
  if (!submission) return;

  let currentStage = null;
  let snapshot = null;
  let validation = null;
  let renderResult = null;
  let exportError = null;

  if (submissionMoveReview) {
    submissionMoveReview.disabled = true;
    setButtonLabel(submissionMoveReview, 'Exporting…');
  }

  clearReviewValidationIssues();

  try {
    currentStage = EXPORT_STAGES.FLUSH;
    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Saving pending edits...';
    }
    const saveResult = flushPendingDraftEdits('review-export');
    if (!saveResult?.ok || !saveResult.submission) {
      throw new Error(saveResult?.errors?.[0] || 'Draft could not be saved before review.');
    }
    // Saving replaces the submission object immutably. Always snapshot the
    // newly persisted object rather than the stale pre-flush reference.
    submission = saveResult.submission;
    // Empty paragraphs never hold up Review: the ones left are folded into
    // the spacing of the block below, or deleted, and the draft saved again.
    if (tidyDraftBlankParagraphs(submission)) {
      const tidied = flushPendingDraftEdits('review-export');
      if (!tidied?.ok || !tidied.submission) {
        throw new Error(tidied?.errors?.[0] || 'Draft could not be saved before review.');
      }
      submission = tidied.submission;
    }

    currentStage = EXPORT_STAGES.SNAPSHOT;
    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Creating snapshot...';
    }
    snapshot = createReviewSnapshot(submission);
    if (!snapshot || !snapshot.id) {
      throw new Error('Failed to create review snapshot.');
    }

    currentStage = EXPORT_STAGES.VALIDATE;
    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Running export checklist...';
    }
    validation = runReviewChecklist(snapshot);

    // Show warnings if any (non-blocking)
    if (validation.warnings && validation.warnings.length > 0) {
      console.info('Export warnings:', validation.warnings);
    }

    // Check for blocking errors
    if (validation.hasErrors || validation.errors.length > 0) {
      showReviewValidationIssues(validation.errors, validation.warnings);
      throw new Error(`Checklist failed with ${validation.errors.length} error(s).`);
    }

    currentStage = EXPORT_STAGES.RENDER;
    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Rendering documents...';
    }
    renderResult = renderReviewDocuments(snapshot);

    if (!renderResult.success) {
      // Cleanup any partial renders (mark as failed)
      const failedDocs = renderResult.failures.map((f) => f.doc?.label || 'unknown').join(', ');
      throw new Error(`Document rendering failed: ${failedDocs}`);
    }

    currentStage = EXPORT_STAGES.COMMIT;
    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Finalizing export...';
    }

    const reviewRender = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      snapshotId: snapshot.id,
      pageSettings: getPaginationSettings(submission),
      redactionMode: redactionMode(submission.redactionMode),
      html: renderResult.documents?.[0]?.html || '',
      validationReport: {
        errors: validation.errors,
        warnings: validation.warnings,
        checkedAt: validation.checkedAt,
      },
      documents: renderResult.documents,
      annotations: [],
    };

    // Persist the proposed review before publishing it to in-memory state.
    const nextRenders = [...(submission.reviewRenders || []), reviewRender];
    const nextSubmissions = state.submissions.map(item => item.id === submission.id
      ? { ...item, status: 'review', reviewRenders: nextRenders, activeReviewRenderId: reviewRender.id }
      : item);
    localStorage.setItem('submissions', JSON.stringify(nextSubmissions));
    state.submissions = nextSubmissions;
    notifyLocalWrite('documents');

    state.submissionReviewDocId = 'main';
    clearReviewValidationIssues();
    renderSubmissionReview();
    updateSubmissionStatusDashboard();
    renderSubmissions(); // Update submissions list to reflect new review status
    setActiveView('submission-review');

    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = 'Export complete.';
    }

    const redactions = !snapshot.redactionCount ? ''
      : redactionTiming(submission) === 'leave'
        ? ` ${pluralize(snapshot.redactionCount, 'redaction')} taken out.`
        : ` ${pluralize(snapshot.redactionCount, 'redaction')} shown as grey boxes, taken out when you export or file it.`;
    notify.success({
      title: 'Moved to Review',
      description: `"${submission.title}" is ready for final review.${redactions}`,
    });

  } catch (error) {
    exportError = error;


    console.error(`Export failed at stage "${currentStage}":`, error);

    if (submissionDraftStatus) {
      submissionDraftStatus.textContent = error.message || 'Export failed. Please try again.';
    }

    // Don't clear validation issues if they're being shown
    if (currentStage !== EXPORT_STAGES.VALIDATE) {
      // For non-validation errors, show a generic error state
      notify.error({
        title: 'Export failed',
        description: error.message || 'Please check the errors and try again.',
      });
    } else {
      notify.warning({
        title: 'Checklist validation failed',
        description: 'Please fix the errors shown below before moving to review.',
      });
    }

  } finally {
    // Re-enable move button
    if (submissionMoveReview) {
      submissionMoveReview.disabled = false;
      setButtonLabel(submissionMoveReview, 'Move to Review');
    }
  }
}

// A button's text, leaving its icon in place.
function setButtonLabel(button, text) {
  const label = button.querySelector('.rb__label, span:not(.draft-badge)') || button;
  label.textContent = text;
}

function showReviewValidationIssues(errors, warnings = []) {
  if (!submissionReviewValidation || !submissionReviewValidationList) return;

  const errorItems = (errors || []).map(
    (issue) => `<li class="review-validation__error">${escapeHtml(issue)}</li>`
  );

  const warningItems = (warnings || []).map(
    (issue) => `<li class="review-validation__warning">${escapeHtml(issue)}</li>`
  );

  submissionReviewValidationList.innerHTML = [...errorItems, ...warningItems].join('');
  submissionReviewValidation.classList.remove('hidden');
}

function returnSubmissionToDraft() {
  leaveReviewRedaction();
  if (reviewTrackingSaveTimer) saveReviewTracking();
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  const includePending = document.getElementById('submission-redraft-include-pending')?.checked !== false;
  setReviewTracking(false);
  updateSelectedSubmission({ status: 'draft' });
  // Changes tracked in Review are made in the draft, on the same paragraphs.
  const outcome = render ? applyReviewChangesToDraft(getSelectedSubmission(), render, { includePending }) : null;
  if (outcome && (outcome.placed.length || outcome.missed.length)) {
    const latest = getSelectedSubmission();
    const nextRenders = (latest.reviewRenders || []).map((item) => (item.id === render.id
      ? { ...item, tracking: { ...item.tracking, main: { ...item.tracking.main, appliedAt: new Date().toISOString(), applied: outcome.placed, missed: outcome.missed } } }
      : item));
    updateSelectedSubmission({ reviewRenders: nextRenders });
    if (outcome.placed.length) {
      notify.success({
        title: `${outcome.placed.length} tracked change${outcome.placed.length === 1 ? '' : 's'} made in the draft`,
        description: 'The changes from Review are now ordinary text in the draft.',
      });
    }
    if (outcome.missed.length) {
      notify.warning({
        title: `${outcome.missed.length} change${outcome.missed.length === 1 ? '' : 's'} could not be placed`,
        description: 'The paragraph changed since the review. The change is still listed on the earlier Review render (Review → Show previous review).',
      });
    }
  }
  renderSubmissionDraft();
  renderSubmissions(); // Update submissions list to reflect draft status
  updateSubmissionStatusDashboard();
  setActiveView('submission-draft');
  resetSubmissionDraftSidebarToggle();
  notify.info({
    title: 'Returned to Draft',
    description: `"${submission.title}" is back in draft mode for editing.`,
  });
}

// State for current selection and comment mode
let currentSelectionRange = null;
let currentSelectionText = '';
let isCommentModeActive = false;

const REVIEW_HINT = 'Select text to comment on it. Turn on Track changes to edit.';

function setReviewHint(message = null) {
  if (!reviewCommentModeHint) return;
  if (message) reviewCommentModeHint.textContent = message;
  else if (reviewRedactionActive) reviewCommentModeHint.textContent = 'Redaction: select text, then Redact selection. Select redacted text and choose Redact selection again to unmark it.';
  else if (isCommentModeActive) reviewCommentModeHint.textContent = 'Select the text to comment on.';
  else if (reviewTracking?.enabled) reviewCommentModeHint.textContent = 'Track changes is on: what you type is added in green, what you delete is struck through in red.';
  else reviewCommentModeHint.textContent = REVIEW_HINT;
}

function setCommentMode(active) {
  isCommentModeActive = active;
  reviewCommentToggle?.setAttribute('aria-pressed', String(active));
  if (!active) hideCommentPopover();
  setReviewHint();
}

// "New comment": with text selected, comment on it at once; otherwise wait
// for a selection.
function toggleCommentMode() {
  const selection = window.getSelection();
  const container = document.getElementById('review-content-container');
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if (!isCommentModeActive && range && !range.collapsed && container?.contains(range.commonAncestorContainer) && selection.toString().trim()) {
    isCommentModeActive = true;
    reviewCommentToggle?.setAttribute('aria-pressed', 'true');
    currentSelectionText = selection.toString().trim();
    currentSelectionRange = range.cloneRange();
    showCommentPopover();
    return;
  }
  if (isCommentModeActive) window.getSelection()?.removeAllRanges();
  setCommentMode(!isCommentModeActive);
}

function handleReviewTextSelection(event) {
  // Only handle selection if comment mode is active
  if (!isCommentModeActive) {
    return;
  }

  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) {
    hideCommentPopover();
    return;
  }

  const selectedText = selection.toString().trim();
  if (!selectedText) {
    hideCommentPopover();
    return;
  }

  // Store selection info
  currentSelectionText = selectedText;
  currentSelectionRange = selection.getRangeAt(0).cloneRange();

  // Show comment popover near the selection
  showCommentPopover(event);
}

function showCommentPopover(event) {
  if (!reviewCommentPopover || !currentSelectionRange) return;

  reviewCommentPopover.classList.remove('hidden');

  // Get the bounding rectangle of the selection
  const rect = currentSelectionRange.getBoundingClientRect();

  // Position at the bottom right of the selection
  // Add a small offset to avoid overlapping with the text
  const left = rect.right + 10;
  const top = rect.bottom + 10;

  // Make sure the popover stays within viewport bounds
  const popoverRect = reviewCommentPopover.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // Adjust horizontal position if it goes off-screen
  let finalLeft = left;
  if (left + popoverRect.width > viewportWidth) {
    // Position to the left of the selection instead
    finalLeft = Math.max(10, rect.left - popoverRect.width - 10);
  }

  // Adjust vertical position if it goes off-screen
  let finalTop = top;
  if (top + popoverRect.height > viewportHeight) {
    // Position above the selection instead
    finalTop = Math.max(10, rect.top - popoverRect.height - 10);
  }

  // Keep the popover on screen even when the selection runs past an edge.
  finalLeft = Math.min(Math.max(10, finalLeft), Math.max(10, viewportWidth - popoverRect.width - 10));
  finalTop = Math.min(Math.max(10, finalTop), Math.max(10, viewportHeight - popoverRect.height - 10));
  reviewCommentPopover.style.left = `${finalLeft}px`;
  reviewCommentPopover.style.top = `${finalTop}px`;

  // Focus the input
  if (reviewCommentInput) {
    reviewCommentInput.value = '';
    reviewCommentInput.focus();

    // Add keyboard support
    reviewCommentInput.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        hideCommentPopover();
      }
      // Ctrl+Enter or Cmd+Enter to save
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        addReviewAnnotation();
      }
    };
  }
}

function hideCommentPopover() {
  if (reviewCommentPopover) {
    reviewCommentPopover.classList.add('hidden');
  }
  currentSelectionRange = null;
  currentSelectionText = '';
}

function addReviewAnnotation() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  if (!render) return;

  const note = reviewCommentInput ? reviewCommentInput.value.trim() : '';
  if (!currentSelectionText || !note) {
    notify.error({
      title: 'Comment Required',
      description: 'Please add a comment to the selected text.',
    });
    return;
  }

  // Calculate text offsets for the selection
  const contentContainer = document.getElementById('review-content-container');
  const textOffsets = contentContainer && currentSelectionRange ? getTextOffsets(contentContainer, currentSelectionRange) : null;

  // Create annotation with range information
  const annotation = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    docId: state.submissionReviewDocId || 'main',
    highlight: currentSelectionText,
    note,
    // Store text offset information for restoration
    textRange: textOffsets,
  };

  // Wrap the selection with a highlight
  if (currentSelectionRange) {
    wrapRangeWithHighlight(currentSelectionRange, annotation.id);
  }

  const nextRenders = (submission.reviewRenders || []).map((item) =>
    item.id === render.id ? { ...item, annotations: [...(item.annotations || []), annotation] } : item,
  );
  updateSelectedSubmission({ reviewRenders: nextRenders });

  hideCommentPopover();
  renderSubmissionReview();

  // Deactivate comment mode after adding the comment
  if (isCommentModeActive) {
    toggleCommentMode();
  }

  notify.success({
    title: 'Comment Added',
    description: 'Your comment has been added to the selection.',
  });
}

function deleteReviewAnnotation(annotationId) {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  if (!render) return;

  const nextRenders = (submission.reviewRenders || []).map((item) =>
    item.id === render.id
      ? { ...item, annotations: (item.annotations || []).filter((a) => a.id !== annotationId) }
      : item,
  );
  updateSelectedSubmission({ reviewRenders: nextRenders });

  renderSubmissionReview();

  notify.success({
    title: 'Comment Deleted',
    description: 'The comment has been removed.',
  });
}

function openEditCommentModal(annotationId) {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  if (!render) return;

  const annotation = (render.annotations || []).find((a) => a.id === annotationId);
  if (!annotation) return;

  if (reviewCommentEditInput) {
    reviewCommentEditInput.value = annotation.note || '';
  }

  if (reviewCommentEditModal) {
    reviewCommentEditModal.classList.remove('hidden');
    reviewCommentEditModal.dataset.annotationId = annotationId;
  }

  if (reviewCommentEditInput) {
    reviewCommentEditInput.focus();

    // Add keyboard support
    reviewCommentEditInput.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeEditCommentModal();
      }
      // Ctrl+Enter or Cmd+Enter to save
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        saveEditedComment();
      }
    };
  }
}

function closeEditCommentModal() {
  if (reviewCommentEditModal) {
    reviewCommentEditModal.classList.add('hidden');
    delete reviewCommentEditModal.dataset.annotationId;
  }
}

function saveEditedComment() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  if (!render) return;

  const annotationId = reviewCommentEditModal?.dataset.annotationId;
  if (!annotationId) return;

  const newNote = reviewCommentEditInput ? reviewCommentEditInput.value.trim() : '';
  if (!newNote) {
    notify.error({
      title: 'Comment Required',
      description: 'Comment text cannot be empty.',
    });
    return;
  }

  const nextRenders = (submission.reviewRenders || []).map((item) =>
    item.id === render.id
      ? {
          ...item,
          annotations: (item.annotations || []).map((a) => (a.id === annotationId ? { ...a, note: newNote } : a)),
        }
      : item,
  );
  updateSelectedSubmission({ reviewRenders: nextRenders });

  closeEditCommentModal();
  renderSubmissionReview();

  notify.success({
    title: 'Comment Updated',
    description: 'Your comment has been updated.',
  });
}

function scrollToHighlight(annotationId) {
  const highlight = document.querySelector(`mark[data-annotation-id="${annotationId}"]`);
  if (highlight) {
    highlight.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Add emphasis effect
    highlight.classList.add('review-highlight--emphasized');
    setTimeout(() => {
      highlight.classList.remove('review-highlight--emphasized');
    }, 2000);
  }
}

function wrapRangeWithHighlight(range, annotationId) {
  const mark = document.createElement('mark');
  mark.className = 'review-highlight';
  mark.dataset.annotationId = annotationId;

  try {
    // Try simple surroundContents first (works for simple selections within a single element)
    range.surroundContents(mark);
  } catch (e) {
    // For complex selections that span multiple elements
    // Extract the contents, wrap them, and insert back
    const extractedContents = range.extractContents();
    mark.appendChild(extractedContents);
    range.insertNode(mark);
  }

  // Clear selection
  window.getSelection()?.removeAllRanges();
}

function restoreReviewHighlights() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const render = getActiveReviewRender(submission);
  if (!render) return;

  const annotations = render.annotations || [];
  const contentContainer = document.getElementById('review-content-container');
  if (!contentContainer) return;

  // Apply highlights for each annotation
  annotations.forEach((annotation) => {
    if (!annotation.textRange) return;

    try {
      const range = createRangeFromTextOffsets(contentContainer, annotation.textRange.start, annotation.textRange.end);
      if (range) {
        wrapRangeWithHighlight(range, annotation.id);
      }
    } catch (e) {
      console.warn('Could not restore highlight for annotation:', annotation.id, e);
    }
  });
}

// Comment positions are offsets in the render's own text: words inserted
// with Track changes do not count, so comments stay put as changes come
// and go (lib/review-tracking.js).
function getTextOffsets(container, range) {
  return {
    start: originalTextOffset(container, range.startContainer, range.startOffset),
    end: originalTextOffset(container, range.endContainer, range.endOffset),
  };
}

function createRangeFromTextOffsets(container, startOffset, endOffset) {
  return rangeFromOriginalOffsets(container, startOffset, endOffset);
}

// ------------------------------------------------------------- track changes

let reviewTracking = null;
let reviewTrackingKey = '';
let reviewTrackingSaveTimer = 0;
let reviewCurrentChange = null;
let reviewZoom = null; // fit the page width until a zoom is chosen

function reviewAuthor() {
  const name = state.globalSettings?.reviewerName || state.globalSettings?.organizationName || state.globalSettings?.orgName;
  return String(name || 'You').trim() || 'You';
}

function activeReviewDocId(render) {
  const documents = render?.documents || [];
  return documents.some((doc) => doc.id === state.submissionReviewDocId) ? state.submissionReviewDocId : (documents[0]?.id || 'main');
}

function trackedHtmlFor(render, docId) {
  return render?.tracking?.[docId]?.html || null;
}

// Keeps the tracked markup on the render, a moment after the last edit.
function scheduleReviewTrackingSave() {
  window.clearTimeout(reviewTrackingSaveTimer);
  reviewTrackingSaveTimer = window.setTimeout(saveReviewTracking, 350);
}

function saveReviewTracking() {
  window.clearTimeout(reviewTrackingSaveTimer);
  reviewTrackingSaveTimer = 0;
  const submission = getSelectedSubmission();
  const render = getActiveReviewRender(submission);
  const container = document.getElementById('review-content-container');
  if (!render || !container || !reviewTrackingKey.startsWith(`${render.id}:`)) return;
  const docId = reviewTrackingKey.slice(render.id.length + 1);
  const html = serializeTracked(container);
  const nextRenders = (submission.reviewRenders || []).map((item) => (item.id === render.id
    ? { ...item, tracking: { ...(item.tracking || {}), [docId]: { html, updatedAt: new Date().toISOString() } } }
    : item));
  updateSelectedSubmission({ reviewRenders: nextRenders });
}

function reviewChangeElements(id) {
  const container = document.getElementById('review-content-container');
  return container ? Array.from(container.querySelectorAll(`[data-change-id="${CSS.escape(id)}"]`)) : [];
}

function setCurrentReviewChange(id, { scroll = true } = {}) {
  document.querySelectorAll('#review-content-container .is-current-change').forEach((element) => element.classList.remove('is-current-change'));
  reviewCurrentChange = id;
  submissionReviewChangeList?.querySelectorAll('[data-change-id]').forEach((item) => {
    item.classList.toggle('is-current', item.dataset.changeId === id);
  });
  if (!id) return;
  const elements = reviewChangeElements(id);
  elements.forEach((element) => element.classList.add('is-current-change'));
  if (scroll) elements[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function stepReviewChange(direction) {
  const container = document.getElementById('review-content-container');
  if (!container) return;
  const changes = listChanges(container).filter((change) => change.status === 'pending');
  if (!changes.length) {
    setCurrentReviewChange(null);
    setReviewHint('No changes to review.');
    return;
  }
  const index = changes.findIndex((change) => change.id === reviewCurrentChange);
  const next = index === -1
    ? (direction > 0 ? changes[0] : changes[changes.length - 1])
    : changes[(index + direction + changes.length) % changes.length];
  setCurrentReviewChange(next.id);
}

// The change to accept or reject: the one the cursor is in, else the one
// last stepped to.
function targetReviewChange() {
  const selection = window.getSelection();
  const node = selection?.rangeCount ? selection.getRangeAt(0).startContainer : null;
  const element = (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('#review-content-container .track-change');
  return element?.dataset.changeId || reviewCurrentChange;
}

function resolveReviewChange(action, id = targetReviewChange()) {
  if (!reviewTracking || !id) {
    setReviewHint('Choose a change first: click it, or use the arrows.');
    return;
  }
  reviewTracking[action](id);
  stepReviewChange(1);
}

function renderReviewChanges(changes) {
  if (!submissionReviewChangeList) return;
  const pending = changes.filter((change) => change.status === 'pending').length;
  if (reviewChangeCount) {
    reviewChangeCount.textContent = String(changes.length);
    reviewChangeCount.classList.toggle('has-pending', pending > 0);
  }
  if (!changes.length) {
    submissionReviewChangeList.innerHTML = '<li class="review-change__item review-change__item--empty"><p class="meta">No changes yet. Turn on Track changes and edit the text.</p></li>';
    return;
  }
  submissionReviewChangeList.innerHTML = changes.map((change) => {
    const excerpt = change.text.length > 120 ? `${change.text.slice(0, 120)}…` : change.text;
    const kind = change.type === 'insert' ? 'Added' : 'Removed';
    const accepted = change.status === 'accepted';
    return `
      <li class="review-change__item review-change__item--${change.type}${accepted ? ' is-accepted' : ''}${change.id === reviewCurrentChange ? ' is-current' : ''}" data-change-id="${escapeHtml(change.id)}">
        <button class="review-change__body" type="button" data-change-go="${escapeHtml(change.id)}">
          <span class="review-change__kind">${kind}${accepted ? ' · accepted' : ''}</span>
          <span class="review-change__text">${escapeHtml(excerpt)}</span>
          <span class="review-change__meta">${escapeHtml(change.author)} · ${escapeHtml(formatReviewTimestamp(change.createdAt))}</span>
        </button>
        <span class="review-change__actions">
          ${accepted ? '' : `<button class="review-change__accept" type="button" data-change-accept="${escapeHtml(change.id)}" title="Accept" aria-label="Accept ${kind.toLowerCase()} text">${iconSvg('accept', 16)}</button>`}
          <button class="review-change__reject" type="button" data-change-reject="${escapeHtml(change.id)}" title="Reject" aria-label="Reject ${kind.toLowerCase()} text">${iconSvg('reject', 16)}</button>
        </span>
      </li>`;
  }).join('');
}

function onReviewTrackingChange(changes) {
  renderReviewChanges(changes);
  scheduleReviewTrackingSave();
}

function setReviewMarkup(mode) {
  const container = document.getElementById('review-content-container');
  if (reviewMarkupSelect && reviewMarkupSelect.value !== mode) reviewMarkupSelect.value = mode;
  if (!container) return;
  container.classList.remove('markup-all', 'markup-final', 'markup-original');
  container.classList.add(`markup-${mode}`);
  // Edits are made against the marked-up text.
  if (reviewTracking) {
    reviewTracking.setEnabled(reviewTrackToggle?.getAttribute('aria-pressed') === 'true' && mode === 'all');
  }
  if (mode !== 'all' && reviewTrackToggle?.getAttribute('aria-pressed') === 'true') {
    setReviewHint('Showing the text without markup. Choose All markup to keep editing.');
  } else {
    setReviewHint();
  }
}

// Redactions taken out at export are grey boxes in Review; this shows the
// words under them (and editing with Track changes, or Redaction mode,
// always does).
function applyReviewRedactionToggle() {
  const container = document.getElementById('review-content-container');
  const toggle = document.getElementById('review-redactions-toggle');
  const hasMarked = Boolean(container?.querySelector('[data-redaction="marked"]'));
  if (toggle) toggle.hidden = !hasMarked;
  container?.classList.toggle('show-redacted', reviewShowRedacted);
  toggle?.setAttribute('aria-pressed', String(reviewShowRedacted));
}

function setReviewTracking(on) {
  reviewTrackToggle?.setAttribute('aria-pressed', String(on));
  if (on && reviewMarkupSelect?.value !== 'all') setReviewMarkup('all');
  reviewTracking?.setEnabled(on && (reviewMarkupSelect?.value || 'all') === 'all');
  if (on) {
    selectReviewSidebar('changes');
    document.getElementById('review-content-container')?.focus({ preventScroll: true });
  }
  setReviewHint();
}

function selectReviewSidebar(name) {
  document.querySelectorAll('[data-review-sidebar]').forEach((tab) => {
    const selected = tab.dataset.reviewSidebar === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  document.getElementById('review-sidebar-comments')?.toggleAttribute('hidden', name !== 'comments');
  document.getElementById('review-sidebar-changes')?.toggleAttribute('hidden', name !== 'changes');
}

// The Review screen fills the window exactly, so moving to a change scrolls
// the pages and never the screen (which would hide the review bar).
function fitReviewWorkspace() {
  const body = document.querySelector('#submission-review .review-workspace__body');
  if (!body || !body.offsetParent) return;
  if (window.innerWidth <= 900) {
    body.style.removeProperty('height');
    return;
  }
  const top = body.getBoundingClientRect().top + window.scrollY;
  let height = Math.max(420, Math.floor(window.innerHeight - top - 12));
  body.style.height = `${height}px`;
  // Spacing below the workspace (the page's own padding) counts too.
  const extra = document.documentElement.scrollHeight - window.innerHeight;
  if (extra > 0 && height - extra >= 420) {
    height -= extra;
    body.style.height = `${height}px`;
  }
}

// The review page fills the canvas width (Page width), or a chosen zoom.
function applyReviewZoom() {
  const pages = document.querySelector('#review-content-container .review-document');
  const output = document.querySelector('[data-review-zoom-value]');
  if (!pages || !reviewCanvas) return;
  const pageWidth = parseFloat(pages.style.getPropertyValue('--page-width')) * 96 || 816;
  const available = reviewCanvas.clientWidth - 48;
  const fit = Math.max(40, Math.min(200, Math.floor((available / (pageWidth + 48)) * 100)));
  const percent = reviewZoom ?? fit;
  pages.style.zoom = String(percent / 100);
  if (output) output.textContent = `${percent}%`;
}

function setupReviewTools() {
  setupReviewRedaction();
  reviewTrackToggle?.addEventListener('click', () => {
    // Editing leaves Redaction mode.
    leaveReviewRedaction();
    setReviewTracking(reviewTrackToggle.getAttribute('aria-pressed') !== 'true');
  });
  document.getElementById('review-redactions-toggle')?.addEventListener('click', () => {
    reviewShowRedacted = !reviewShowRedacted;
    applyReviewRedactionToggle();
  });
  reviewMarkupSelect?.addEventListener('change', () => setReviewMarkup(reviewMarkupSelect.value));
  document.getElementById('review-change-prev')?.addEventListener('click', () => stepReviewChange(-1));
  document.getElementById('review-change-next')?.addEventListener('click', () => stepReviewChange(1));
  document.getElementById('review-change-accept')?.addEventListener('click', () => resolveReviewChange('accept'));
  document.getElementById('review-change-reject')?.addEventListener('click', () => resolveReviewChange('reject'));
  document.getElementById('review-change-accept-all')?.addEventListener('click', () => reviewTracking?.acceptAll());
  document.getElementById('review-change-reject-all')?.addEventListener('click', () => {
    if (window.confirm('Reject every change that has not been accepted?')) reviewTracking?.rejectAll();
  });
  document.querySelectorAll('[data-review-sidebar]').forEach((tab) => {
    tab.addEventListener('click', () => selectReviewSidebar(tab.dataset.reviewSidebar));
  });
  submissionReviewChangeList?.addEventListener('click', (event) => {
    const accept = event.target.closest('[data-change-accept]');
    const reject = event.target.closest('[data-change-reject]');
    const go = event.target.closest('[data-change-go]');
    if (accept) reviewTracking?.accept(accept.dataset.changeAccept);
    else if (reject) reviewTracking?.reject(reject.dataset.changeReject);
    else if (go) setCurrentReviewChange(go.dataset.changeGo);
  });
  document.querySelectorAll('[data-review-zoom]').forEach((button) => {
    button.addEventListener('click', () => {
      const step = button.dataset.reviewZoom;
      if (step === 'fit') reviewZoom = null;
      else {
        const current = parseInt(document.querySelector('[data-review-zoom-value]')?.textContent, 10) || 100;
        reviewZoom = Math.max(40, Math.min(200, current + Number(step)));
      }
      applyReviewZoom();
    });
  });
  if (reviewCanvas && typeof ResizeObserver !== 'undefined') new ResizeObserver(() => applyReviewZoom()).observe(reviewCanvas);
  window.addEventListener('resize', fitReviewWorkspace);
  const reviewBar = document.querySelector('#submission-review .review-bar');
  if (reviewBar && typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitReviewWorkspace()).observe(reviewBar);
  window.addEventListener('beforeunload', () => { if (reviewTrackingSaveTimer) saveReviewTracking(); });
}

// The changes on the render that would be applied to the draft.
function reviewChangeSummary(render) {
  const html = trackedHtmlFor(render, 'main');
  if (!html) return { accepted: 0, pending: 0 };
  const host = document.createElement('div');
  host.innerHTML = html;
  const changes = listChanges(host);
  return {
    accepted: changes.filter((change) => change.status === 'accepted').length,
    pending: changes.filter((change) => change.status === 'pending').length,
  };
}

// Replays the render's tracked changes on the draft's own paragraphs.
function applyReviewChangesToDraft(submission, render, { includePending }) {
  const html = trackedHtmlFor(render, 'main');
  if (!html || render.tracking?.main?.appliedAt) return null;
  const editor = ensureTiptapEditor(submission);
  if (!editor) return null;
  const textblockIds = new Set();
  editor.state.doc.descendants((node) => {
    if (node.isTextblock && node.attrs?.id) textblockIds.add(node.attrs.id);
    return true;
  });
  const host = document.createElement('div');
  host.innerHTML = html;
  const blocks = collectTrackedBlocks(host, {
    include: (element) => element.dataset.status === 'accepted' || includePending,
    isTextblockId: (id) => textblockIds.has(id),
  });
  if (!blocks.length) return { placed: [], missed: [] };
  const { tr, placed, missed } = applyTrackedEdits(editor.state.tr, blocks);
  if (tr.docChanged) {
    editor.view.dispatch(tr);
    persistTiptapDocument(editor);
  }
  return { placed, missed };
}

function renderSubmissionReview() {
  const submission = getSelectedSubmission();
  if (!submission || !submissionReviewTitle || !submissionReviewMeta) return;
  const render = getActiveReviewRender(submission);
  if (reviewTrackingSaveTimer) saveReviewTracking();

  // Comment mode ends with each render of the screen. Redaction mode ends
  // when another document or render is shown.
  isCommentModeActive = false;
  reviewCommentToggle?.setAttribute('aria-pressed', 'false');
  const redactionKey = render ? `${submission.id}:${render.id}` : '';
  if (reviewRedactionActive && redactionKey !== reviewRedactionKey) reviewRedactionActive = false;
  reviewRedactionKey = redactionKey;
  updateReviewRedactionUi();
  submissionReviewTitle.textContent = submission.title || 'Review render';
  submissionReviewMeta.textContent = formatSubmissionDisplay(submission);
  if (!render) {
    reviewTracking?.destroy();
    reviewTracking = null;
    reviewTrackingKey = '';
    if (submissionReviewViewer) {
      submissionReviewViewer.innerHTML = '<p class="review-empty">No Review render is available yet.</p>';
    }
    if (submissionReviewDocTabs) submissionReviewDocTabs.innerHTML = '';
    if (submissionReviewCreated) submissionReviewCreated.textContent = '—';
    if (submissionReviewBadge) submissionReviewBadge.classList.add('hidden');
    if (submissionReviewSnapshot) submissionReviewSnapshot.textContent = '';
    if (submissionReviewValidationSummary) submissionReviewValidationSummary.textContent = '';
    if (submissionReviewAnnotationList) {
      submissionReviewAnnotationList.innerHTML =
        '<li class="review-annotation__item"><p class="meta">No annotations yet.</p></li>';
    }
    renderReviewChanges([]);
    return;
  }

  if (submissionReviewCreated) {
    submissionReviewCreated.textContent = formatReviewTimestamp(render.createdAt);
  }
  if (submissionReviewBadge) {
    const draftUpdated = submission.lastDraftUpdatedAt
      ? new Date(submission.lastDraftUpdatedAt).getTime()
      : 0;
    const renderCreated = render.createdAt ? new Date(render.createdAt).getTime() : 0;
    const showBadge = draftUpdated > renderCreated;
    submissionReviewBadge.classList.toggle('hidden', !showBadge);
    if (showBadge) {
      submissionReviewBadge.textContent = `Previous draft — exported ${formatReviewTimestamp(render.createdAt)}`;
    }
  }

  const documents = render.documents || [];
  if (documents.length > 0 && !documents.some((doc) => doc.id === state.submissionReviewDocId)) {
    state.submissionReviewDocId = documents[0].id;
  }
  if (submissionReviewDocTabs) {
    // One document needs no tabs.
    submissionReviewDocTabs.hidden = documents.length < 2;
    submissionReviewDocTabs.innerHTML = documents
      .map((doc) => {
        const isActive = state.submissionReviewDocId === doc.id;
        return `
          <button
            class="segmented-control__button ${isActive ? 'is-active' : ''}"
            type="button"
            role="tab"
            aria-selected="${isActive}"
            data-review-doc="${escapeHtml(doc.id)}"
          >
            ${escapeHtml(doc.label)}
          </button>
        `;
      })
      .join('');
  }

  const activeDoc = documents.find((doc) => doc.id === state.submissionReviewDocId) || documents[0];
  if (submissionReviewViewer && activeDoc) {
    const docId = activeReviewDocId(render);
    // Tracked changes are kept on the render, over the snapshot's own pages.
    const content = trackedHtmlFor(render, docId) || activeDoc.html || submission.draftContent || '';
    const markup = reviewMarkupSelect?.value || 'all';
    submissionReviewViewer.innerHTML = `<div class="review-viewer__content markup-${escapeHtml(markup)}" id="review-content-container" aria-label="${escapeHtml(activeDoc.label)}">${content}</div>`;

    // Apply existing highlights
    restoreReviewHighlights();

    const contentContainer = document.getElementById('review-content-container');
    if (contentContainer) {
      // Pictures kept in this browser's storage are filled in here.
      hydrateDocumentImages(contentContainer, documentImageStore);
      contentContainer.addEventListener('mouseup', handleReviewTextSelection);
      contentContainer.addEventListener('touchend', handleReviewTextSelection);
      contentContainer.addEventListener('click', (event) => {
        const change = event.target.closest('.track-change');
        if (change) setCurrentReviewChange(change.dataset.changeId, { scroll: false });
        // In Redaction mode a click on a redaction selects it, to unmark it.
        const box = reviewRedactionActive && event.target.closest('[data-redaction="marked"]');
        if (box && window.getSelection()?.isCollapsed) {
          const range = document.createRange();
          range.selectNodeContents(box);
          window.getSelection().removeAllRanges();
          window.getSelection().addRange(range);
        }
      });
      const wasTracking = reviewTrackToggle?.getAttribute('aria-pressed') === 'true';
      reviewTracking?.destroy();
      reviewTracking = createReviewTracking(contentContainer, {
        author: reviewAuthor(),
        onChange: onReviewTrackingChange,
        onStatus: (message) => setReviewHint(message),
      });
      reviewTrackingKey = `${render.id}:${docId}`;
      reviewTracking.setEnabled(wasTracking && markup === 'all');
      renderReviewChanges(listChanges(contentContainer));
      applyReviewRedactionToggle();
      if (reviewCurrentChange && !reviewChangeElements(reviewCurrentChange).length) reviewCurrentChange = null;
    }
    requestAnimationFrame(() => {
      fitReviewWorkspace();
      applyReviewZoom();
    });
    setReviewHint();
  }

  if (submissionReviewSnapshot) {
    submissionReviewSnapshot.textContent = String(render.snapshotId || '').slice(0, 8) || '—';
    submissionReviewSnapshot.title = render.snapshotId || '';
  }
  if (submissionReviewValidationSummary) {
    const warnings = render.validationReport?.warnings?.length || 0;
    submissionReviewValidationSummary.textContent = `Passed ${formatReviewTimestamp(render.validationReport?.checkedAt)}${warnings ? ` · ${warnings} warning${warnings === 1 ? '' : 's'}` : ''}`;
  }

  if (submissionReviewAnnotationList) {
    const annotations = (render.annotations || []).filter((annotation) => (annotation.docId || 'main') === (activeDoc?.id || 'main'));
    if (reviewCommentCount) reviewCommentCount.textContent = String(annotations.length);
    if (!annotations.length) {
      submissionReviewAnnotationList.innerHTML =
        '<li class="review-annotation__item review-annotation__item--empty"><p class="meta">No comments yet. Select text in the document, then choose New comment.</p></li>';
    } else {
      submissionReviewAnnotationList.innerHTML = annotations
        .map((annotation) => `
            <li class="review-annotation__item" data-annotation-id="${escapeHtml(annotation.id)}">
              <div class="review-annotation__content">
                <div class="review-annotation__highlight">“${escapeHtml(annotation.highlight || 'No text selected')}”</div>
                <div class="review-annotation__comment">${escapeHtml(annotation.note || 'No comment text')}</div>
                <span class="review-annotation__meta">${escapeHtml(formatReviewTimestamp(annotation.createdAt))}</span>
              </div>
              <div class="review-annotation__actions">
                <button class="review-annotation__edit" data-annotation-id="${escapeHtml(annotation.id)}" type="button" title="Edit comment" aria-label="Edit comment">${iconSvg('trackChanges', 15)}</button>
                <button class="review-annotation__delete" data-annotation-id="${escapeHtml(annotation.id)}" type="button" title="Delete comment" aria-label="Delete comment">${iconSvg('trash', 15)}</button>
              </div>
            </li>
          `)
        .join('');

      // Attach click handlers for annotations
      annotations.forEach((annotation) => {
        const item = submissionReviewAnnotationList.querySelector(
          `.review-annotation__item[data-annotation-id="${CSS.escape(annotation.id)}"]`,
        );
        if (item) {
          const contentArea = item.querySelector('.review-annotation__content');
          if (contentArea) {
            contentArea.addEventListener('click', () => scrollToHighlight(annotation.id));
          }

          const editBtn = item.querySelector('.review-annotation__edit');
          if (editBtn) {
            editBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              openEditCommentModal(annotation.id);
            });
          }

          const deleteBtn = item.querySelector('.review-annotation__delete');
          if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              deleteReviewAnnotation(annotation.id);
            });
          }
        }
      });
    }
  }
}

function openSubmissionPacketEditor() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  state.submissionPacketDraft = getSubmissionPacketItems(submission);
  renderSubmissionPacketEditor();
  setActiveView('submission-packet');
}

function renderSubmissionPacketEditor() {
  renderSubmissionPacketSidebar();
  renderSubmissionPacketList();
}

function renderSubmissionPacketSidebar() {
  if (!submissionPacketSidebarResults || !submissionPacketSidebarCount) return;
  if (!state.selectedCampaignId) {
    submissionPacketSidebarResults.className = 'empty';
    submissionPacketSidebarResults.textContent = 'Select a campaign to load participants.';
    submissionPacketSidebarCount.textContent = '0';
    return;
  }

  const items = buildSubmissionSidebarItems();
  const query = submissionPacketSearchInput ? submissionPacketSearchInput.value.trim().toLowerCase() : '';
  const typeFilter = submissionPacketFilterType ? submissionPacketFilterType.value : 'all';

  renderSubmissionSidebarResults({
    items,
    query,
    typeFilter,
    resultsElement: submissionPacketSidebarResults,
    countElement: submissionPacketSidebarCount,
    emptyMessage: 'No matching participant, filing, or asset data.',
  });
}

function renderSubmissionPacketList() {
  if (!submissionPacketList) return;
  const items = state.submissionPacketDraft || [];
  if (items.length === 0) {
    submissionPacketList.innerHTML =
      '<div class="empty">No items in the packet yet. Drag cards from the sidebar to begin.</div>';
    return;
  }

  submissionPacketList.innerHTML = items
    .map(
      (item) => `
        <article class="draft-result packet-item ${getDraftResultGroupClass(item.group)}" data-key="${escapeHtml(item.key)}">
          <div class="draft-result__header">
            <div>
              <strong>${escapeHtml(item.title)}</strong>
              ${item.subtitle ? `<p class="draft-result__meta">${escapeHtml(item.subtitle)}</p>` : ''}
            </div>
            <div class="packet-item__actions">
              <span class="draft-result__type">${escapeHtml(item.label)}</span>
              <button class="icon-button" type="button" aria-label="Remove from packet">✕</button>
            </div>
          </div>
          ${
            item.details.length
              ? `<div class="draft-result__details">
                  ${item.details.map((detail) => `<div>${escapeHtml(detail)}</div>`).join('')}
                </div>`
              : ''
          }
        </article>
      `,
    )
    .join('');

  submissionPacketList.querySelectorAll('.packet-item').forEach((card) => {
    const key = card.dataset.key;
    const button = card.querySelector('.icon-button');
    if (!button || !key) return;
    button.addEventListener('click', () => {
      removeItemFromSubmissionPacketDraft(key);
    });
  });
}

function addItemToSubmissionPacketDraft(item) {
  const normalized = normalizeSubmissionPacketItem(item);
  if (!normalized) return;
  const exists = state.submissionPacketDraft.some(
    (packetItem) => packetItem.key === normalized.key,
  );
  if (exists) return;
  state.submissionPacketDraft = [...state.submissionPacketDraft, normalized];
  renderSubmissionPacketList();
}

function removeItemFromSubmissionPacketDraft(key) {
  state.submissionPacketDraft = state.submissionPacketDraft.filter((item) => item.key !== key);
  renderSubmissionPacketList();
}

function saveSubmissionPacketDraft() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  updateSelectedSubmission({ packetItems: state.submissionPacketDraft });
  setActiveView('submission-draft');
  renderSubmissionDraft();
}

function cancelSubmissionPacketDraft() {
  setActiveView('submission-draft');
  renderSubmissionDraft();
}

function getSubmissionPacketItems(submission) {
  if (!submission || !Array.isArray(submission.packetItems)) return [];
  return submission.packetItems.map((item) => normalizeSubmissionPacketItem(item)).filter(Boolean);
}

function normalizeSubmissionPacketItem(item) {
  if (!item || typeof item !== 'object') return null;
  const title = item.title ? String(item.title) : 'Untitled';
  const subtitle = item.subtitle ? String(item.subtitle) : '';
  const label = item.label ? String(item.label) : 'Item';
  const group = item.group ? String(item.group) : 'item';
  const details = Array.isArray(item.details) ? item.details.filter(Boolean) : [];
  const key = item.key ? String(item.key) : `${group}-${title}-${subtitle}`.trim();
  const searchText = item.searchText
    ? String(item.searchText).toLowerCase()
    : `${title} ${subtitle} ${label}`.trim().toLowerCase();
  return {
    key,
    group,
    label,
    title,
    title,
    subtitle,
    details,
    searchText,
    dragText: item.dragText || `${label}: ${title}`,
  };
}

function renderSubmissionDraftSidebar() {
  if (!submissionSidebarResults || !submissionSidebarCount) return;
  const submission = getSelectedSubmission();
  const packetItems = getSubmissionPacketItems(submission);
  updateSubmissionPacketTabVisibility(packetItems);

  if (!state.selectedCampaignId) {
    submissionSidebarResults.className = 'empty';
    submissionSidebarResults.textContent = 'Select a campaign to load participants.';
    submissionSidebarCount.textContent = '0';
    renderSubmissionPacketTab(packetItems);
    return;
  }

  const items = buildSubmissionSidebarItems();
  const query = submissionSearchInput ? submissionSearchInput.value.trim().toLowerCase() : '';
  const typeFilter = submissionFilterType ? submissionFilterType.value : 'all';

  renderSubmissionSidebarResults({
    items,
    query,
    typeFilter,
    resultsElement: submissionSidebarResults,
    countElement: submissionSidebarCount,
    emptyMessage: 'No matching participant, filing, or asset data.',
  });
  renderSubmissionPacketTab(packetItems);
}

function getVirtualScrollContainer(resultsElement) {
  if (!resultsElement) return window;
  const style = window.getComputedStyle(resultsElement);
  const canScroll = ['auto', 'scroll'].includes(style.overflowY);
  return canScroll ? resultsElement : window;
}

function getVirtualSidebarState(resultsElement) {
  let sidebarState = virtualSidebarState.get(resultsElement);
  const scrollContainer = getVirtualScrollContainer(resultsElement);
  if (!sidebarState) {
    const spacer = document.createElement('div');
    const list = document.createElement('div');
    spacer.className = 'draft-sidebar__virtual-spacer';
    list.className = 'draft-sidebar__virtual-list';
    resultsElement.innerHTML = '';
    resultsElement.appendChild(spacer);
    resultsElement.appendChild(list);
    sidebarState = {
      spacer,
      list,
      items: [],
      rowHeight: VIRTUAL_ROW_HEIGHT,
      scrollContainer,
      onScroll: null,
      measured: false,
    };
    const onScroll = () => updateVirtualSidebarResults(resultsElement);
    sidebarState.onScroll = onScroll;
    scrollContainer.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    virtualSidebarState.set(resultsElement, sidebarState);
  } else {
    if (!resultsElement.contains(sidebarState.list)) {
      resultsElement.innerHTML = '';
      resultsElement.appendChild(sidebarState.spacer);
      resultsElement.appendChild(sidebarState.list);
    }
    if (sidebarState.scrollContainer !== scrollContainer) {
      sidebarState.scrollContainer.removeEventListener('scroll', sidebarState.onScroll);
      sidebarState.scrollContainer = scrollContainer;
      sidebarState.scrollContainer.addEventListener('scroll', sidebarState.onScroll, { passive: true });
    }
  }
  return sidebarState;
}

function updateVirtualSidebarResults(resultsElement) {
  const sidebarState = virtualSidebarState.get(resultsElement);
  if (!sidebarState) return;
  const { items, list, spacer, rowHeight } = sidebarState;
  if (!items.length) {
    list.innerHTML = '';
    spacer.style.height = '0px';
    return;
  }
  const rowStride = rowHeight + VIRTUAL_ROW_GAP;
  const containerTop = resultsElement.getBoundingClientRect().top + window.scrollY;
  const scrollTop =
    sidebarState.scrollContainer === window ? window.scrollY : sidebarState.scrollContainer.scrollTop;
  const viewportHeight =
    sidebarState.scrollContainer === window ? window.innerHeight : sidebarState.scrollContainer.clientHeight;
  const offsetTop = sidebarState.scrollContainer === window ? scrollTop - containerTop : scrollTop;
  const startIndex = Math.max(0, Math.floor(offsetTop / rowStride) - VIRTUAL_ROW_BUFFER);
  const endIndex = Math.min(
    items.length,
    Math.ceil((offsetTop + viewportHeight) / rowStride) + VIRTUAL_ROW_BUFFER,
  );
  const visibleItems = items.slice(startIndex, endIndex);
  spacer.style.height = `${Math.max(0, items.length * rowStride - VIRTUAL_ROW_GAP)}px`;
  list.style.transform = `translateY(${startIndex * rowStride}px)`;
  list.innerHTML = visibleItems.map((item) => getDraftResultMarkup(item)).join('');

  if (!sidebarState.measured && list.firstElementChild instanceof HTMLElement) {
    const measuredHeight = list.firstElementChild.offsetHeight;
    if (measuredHeight > 0) {
      sidebarState.rowHeight = measuredHeight;
      sidebarState.measured = true;
    }
  }

  list.querySelectorAll('.draft-result').forEach((card) => {
    const key = card.dataset.key;
    if (!key) return;
    const item = sidebarItemIndex.get(key);
    if (!item) return;
    const dragId = item.sidebarRenderKey || item.key;
    card.dataset.drag = item.dragText || '';
    card.addEventListener('dragstart', (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.setData('text/plain', card.dataset.drag || '');
      event.dataTransfer.setData('application/json', JSON.stringify({ id: dragId }));
      event.dataTransfer.effectAllowed = 'copy';
    });
    attachSidebarTouchDrag(card, () => ({
      kind: 'data',
      raw: JSON.stringify({ id: dragId }),
    }));
  });
}

function renderSubmissionSidebarResults({
  items,
  query,
  typeFilter,
  resultsElement,
  countElement,
  emptyMessage,
  renderSourceId,
}) {
  if (!resultsElement || !countElement) return;
  const filtered = items.filter((item) => {
    if (typeFilter !== 'all' && item.group !== typeFilter) return false;
    if (query) {
      return item.searchText.includes(query);
    }
    return true;
  });

  countElement.textContent = String(filtered.length);
  if (filtered.length === 0) {
    resultsElement.className = 'empty';
    resultsElement.textContent = emptyMessage;
    return;
  }

  const sourceId = renderSourceId || resultsElement.id || 'sidebar-results';
  const renderedItems = filtered.map((item) => ({
    ...item,
    sidebarRenderKey: `${sourceId}:${item.key}`,
  }));

  resultsElement.className = 'draft-sidebar__list';
  renderedItems.forEach((item) => {
    sidebarItemIndex.set(item.sidebarRenderKey, item);
  });
  const sidebarState = getVirtualSidebarState(resultsElement);
  sidebarState.items = renderedItems;
  updateVirtualSidebarResults(resultsElement);
}

function getDraftResultMarkup(item) {
  const groupClass = getDraftResultGroupClass(item.group);
  const fingerprint = [
    item.title,
    item.subtitle,
    item.label,
    item.group,
    ...(item.details || []),
  ]
    .filter(Boolean)
    .join('|');
  const cacheKey = item.sidebarRenderKey || item.key;
  const cached = draftResultMarkupCache.get(cacheKey);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.markup;
  }
  const markup = `
    <article class="draft-result ${groupClass}" draggable="true" data-key="${escapeHtml(cacheKey)}">
      <div class="draft-result__header">
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          ${item.subtitle ? `<p class="draft-result__meta">${escapeHtml(item.subtitle)}</p>` : ''}
        </div>
        <span class="draft-result__type">${escapeHtml(item.label)}</span>
      </div>
      ${
        item.details.length
          ? `<div class="draft-result__details">
              ${item.details.map((detail) => `<div>${escapeHtml(detail)}</div>`).join('')}
            </div>`
          : ''
      }
    </article>
  `;
  draftResultMarkupCache.set(cacheKey, { fingerprint, markup });
  return markup;
}

function getDraftResultGroupClass(group) {
  switch (group) {
    case 'participant':
      return 'draft-result--participant';
    case 'filing':
      return 'draft-result--filing';
    case 'asset':
      return 'draft-result--asset';
    case 'unassigned':
      return 'draft-result--unassigned';
    default:
      return '';
  }
}

function updateSubmissionPacketTabVisibility(packetItems) {
  if (!submissionSidebarPacketTab) return;
  const hasPacket = packetItems.length > 0;
  submissionSidebarPacketTab.classList.toggle('is-hidden', !hasPacket);
  submissionSidebarPacketTab.disabled = !hasPacket;
  submissionSidebarPacketTab.setAttribute('aria-hidden', String(!hasPacket));
  if (!hasPacket && state.submissionInsertionTab === 'packet') {
    state.submissionInsertionTab = 'data';
    updateSubmissionDraftInsertionTabs();
  }
}

function renderSubmissionPacketTab(packetItems) {
  if (!submissionSidebarPacketResults || !submissionSidebarPacketCount) return;
  renderSubmissionSidebarResults({
    items: packetItems,
    query: '',
    typeFilter: 'all',
    resultsElement: submissionSidebarPacketResults,
    countElement: submissionSidebarPacketCount,
    emptyMessage: 'No items in the packet yet. Use “Edit submission packet” to add items.',
  });
}

function updateSubmissionPacketEditButton(submission) {
  if (!submissionPacketEdit) return;
  submissionPacketEdit.disabled = !submission;
}

function updateSubmissionMoveReviewButton(submission) {
  if (!submissionMoveReview) return;
  submissionMoveReview.disabled = !submission;
}

function clearReviewValidationIssues() {
  if (!submissionReviewValidation || !submissionReviewValidationList) return;
  submissionReviewValidationList.innerHTML = '';
  submissionReviewValidation.classList.add('hidden');
}

function resetSubmissionDraftSidebarToggle() {
  // A narrow window would open it as a drawer over the page, so there it
  // waits to be asked for.
  setSourcesPanelOpen(readSourcesPanelPreference() && window.matchMedia(DRAFT_DOCK_QUERY).matches, { remember: false });
}

function buildSubmissionSidebarItems() {
  const campaignParticipants = state.participantFilings.filter(
    (participant) => participant.campaign_id === state.selectedCampaignId,
  );
  const assetsForCampaign = state.assets.filter(
    (asset) => asset.campaign_id === state.selectedCampaignId,
  );
  const participantMap = new Map(
    campaignParticipants.map((participant) => [participant.id, participant.full_legal_name]),
  );
  const items = [];

  campaignParticipants.forEach((participant) => {
    const name = participant.full_legal_name || 'Unnamed participant';
    const participantId = participant.participant_id || participant.id || '—';
    const participantKey = participant.id ? `participant-${participant.id}` : `participant-${participantId}`;
    const baseDetails = [
      participant.age ? `Age: ${participant.age}` : null,
      participant.occupation ? `Occupation: ${participant.occupation}` : null,
      participant.protected_classes ? `Protected classes: ${participant.protected_classes}` : null,
    ].filter(Boolean);
    items.push({
      key: participantKey,
      group: 'participant',
      label: 'Participant',
      title: name,
      subtitle: `ID: ${participantId}`,
      details: baseDetails,
      searchText: `${name} ${participantId}`.toLowerCase(),
      dragText: [
        `Participant: ${name}`,
        `ID: ${participantId}`,
        participant.age ? `Age: ${participant.age}` : null,
        participant.occupation ? `Occupation: ${participant.occupation}` : null,
        participant.full_address ? `Address: ${participant.full_address}` : null,
        participant.email ? `Email: ${participant.email}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    });

    items.push({
      key: participant.id ? `filing-${participant.id}` : `filing-${participantId}`,
      group: 'filing',
      label: 'Filing',
      title: `Filing for ${name}`,
      subtitle: participant.selected_policies_or_practices
        ? `Policy/practice: ${participant.selected_policies_or_practices}`
        : '',
      details: [
        participant.relationship_to_harm ? `Relationship: ${participant.relationship_to_harm}` : null,
        participant.relief_sought ? `Relief sought: ${participant.relief_sought}` : null,
        participant.date_or_timeframe_of_harm
          ? `Harm timeframe: ${participant.date_or_timeframe_of_harm}`
          : null,
      ].filter(Boolean),
      searchText: [
        name,
        participantId,
        participant.selected_policies_or_practices,
        participant.what_happened,
        participant.relief_sought,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
      dragText: [
        `Filing summary: ${name}`,
        participant.selected_policies_or_practices
          ? `Policy/practice: ${participant.selected_policies_or_practices}`
          : null,
        participant.what_happened ? `What happened: ${participant.what_happened}` : null,
        participant.relief_sought ? `Relief sought: ${participant.relief_sought}` : null,
        participant.date_or_timeframe_of_harm
          ? `Harm timeframe: ${participant.date_or_timeframe_of_harm}`
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  });

  assetsForCampaign.forEach((asset) => {
    if (!asset.participant_id) return;
    const name = participantMap.get(asset.participant_id) || 'Participant asset';
    const assetKey = asset.id
      ? `asset-${asset.id}`
      : `asset-${asset.filename || asset.title || asset.participant_id}`;
    items.push({
      key: assetKey,
      group: 'asset',
      label: 'Asset',
      title: asset.title || asset.filename || 'Untitled asset',
      subtitle: `${name} • ${asset.filename || 'file'}`,
      details: [asset.type ? `Type: ${asset.type}` : null, asset.size ? `Size: ${formatBytes(asset.size)}` : null].filter(
        Boolean,
      ),
      searchText: `${name} ${asset.title || ''} ${asset.filename || ''}`.toLowerCase(),
      dragText: [
        `Asset: ${asset.title || asset.filename || 'Untitled asset'}`,
        `File: ${asset.filename || '—'}`,
        `Participant: ${name}`,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  });

  const unassignedAssets = assetsForCampaign.filter((asset) => !asset.participant_id);
  unassignedAssets.forEach((asset) => {
    const assetKey = asset.id
      ? `unassigned-${asset.id}`
      : `unassigned-${asset.filename || asset.title || 'asset'}`;
    items.push({
      key: assetKey,
      group: 'unassigned',
      label: 'Unassigned',
      title: asset.title || asset.filename || 'Unassigned asset',
      subtitle: asset.filename || 'No filename',
      details: [asset.type ? `Type: ${asset.type}` : null, asset.size ? `Size: ${formatBytes(asset.size)}` : null].filter(
        Boolean,
      ),
      searchText: `${asset.title || ''} ${asset.filename || ''}`.toLowerCase(),
      dragText: [
        `Unassigned asset: ${asset.title || asset.filename || 'Untitled asset'}`,
        `File: ${asset.filename || '—'}`,
      ].join('\n'),
    });
  });

  return items;
}

// normalizeConsent imported from lib/utils.js

function insertTextAtCursor(text) {
  if (!submissionDraftEditor) return;
  const selection = window.getSelection();
  if (!selection) return;
  if (selection.rangeCount === 0 || !submissionDraftEditor.contains(selection.anchorNode)) {
    const range = document.createRange();
    range.selectNodeContents(submissionDraftEditor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const textNode = document.createTextNode(text);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.setEndAfter(textNode);
  selection.removeAllRanges();
  selection.addRange(range);
  const blockElement = textNode.parentElement ? textNode.parentElement.closest('.draft-block') : null;
  if (blockElement) {
    captureDraftBlockEdit(blockElement);
  }
}

function createDraftBlockData({ type, text, html, label }) {
  const blockType = type || 'text';
  const tag = blockType === 'section' ? 'h2' : blockType === 'data' ? 'div' : blockType === 'text' ? 'p' : 'div';
  const defaultText =
    blockType === 'placeholder'
      ? PLACEHOLDER_BLOCK_TEXT
      : blockType === 'line-break'
        ? LINE_BREAK_BLOCK_TEXT
        : blockType === 'page-break'
          ? PAGE_BREAK_BLOCK_TEXT
          : blockType === 'participant-list'
            ? PARTICIPANT_LIST_BLOCK_TEXT
            : '';
  const resolvedText = text || defaultText || '';
  const resolvedHtml = html || escapeHtml(resolvedText).replace(/\n/g, '<br />');
  return {
    id: createDraftBlockId(),
    type: blockType,
    tag,
    html: sanitizeDraftHtml(resolvedHtml),
    text: normalizeDraftText(resolvedText),
    label: label || '',
    title: normalizeDraftText(label || ''),
    config: { mode: 'auto' },
    children: isStructuralBlockType(blockType) ? [] : [],
  };
}

// A split line is one printed line with text at several positions. Its
// role, recorded at import, names it in the structure view.
const SPLIT_LINE_ROLE_LABELS = Object.freeze({
  'caption-row': 'Caption row',
  'signature-line': 'Signature line',
  'date-line': 'Date line',
  'venue-line': 'Venue line',
});

// The standard parts of a filing (lib/tiptap-document.js structured nodes),
// by legacy block type.
const FILING_PART_LABELS = Object.freeze({
  'court-heading': 'Court heading',
  'caption-block': 'Caption',
  'title-block': 'Title',
  'attorney-block': 'Attorney',
  'representation-line': 'Representation',
  'closing-block': 'Closing',
  'signature-block-section': 'Signature',
  'approval-block': 'Approval',
});

const APPENDIX_LABELS = Object.freeze({
  'certificate-block': 'Certificate',
  'order-block': 'Proposed order',
});

function draftBlockText(block) {
  return normalizeDraftText(block?.text || extractDraftTextFromHtml(block?.html || '') || '');
}

function excerpt(value, length = 72) {
  const text = normalizeDraftText(value || '');
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

// What a block is, for Structure view and the tree: its kind, a label for
// its tab, a specific title, and the visual family that colours it. Every
// node type gets its own description instead of "Text" or "Section".
const CASE_DATA_BLOCK_LABELS = Object.freeze({
  'page-break': 'Page break',
  placeholder: 'Placeholder',
  'participant-list': 'Participant list',
});

function describeDraftBlock(block) {
  const type = block?.type || 'text';
  const tag = String(block?.tag || 'p').toLowerCase();
  const attrs = block?.attrs || {};
  const children = Array.isArray(block?.children) ? block.children : [];
  const firstChildText = () => draftBlockText(children[0]);
  if (FILING_PART_LABELS[type]) {
    const label = FILING_PART_LABELS[type];
    const specific = {
      'court-heading': firstChildText(),
      'caption-block': attrs.caseNumber,
      'title-block': firstChildText(),
      'attorney-block': attrs.attorneyName,
      'representation-line': attrs.party ? `For ${attrs.party}` : firstChildText(),
      'closing-block': firstChildText(),
      'signature-block-section': attrs.signerName,
      'approval-block': attrs.signerName,
    }[type];
    return { family: 'filing', label, title: excerpt(specific) || label, classes: ['draft-block--filing', 'draft-block--container'] };
  }
  if (APPENDIX_LABELS[type]) {
    const label = APPENDIX_LABELS[type];
    return { family: 'appendix', label, title: excerpt(attrs.title || firstChildText()) || label, classes: ['draft-block--appendix', 'draft-block--container'] };
  }
  if (type === 'section') {
    const headingTitled = attrs.titleSource === 'heading';
    const title = headingTitled ? (firstChildText() || block.title) : block.title;
    return {
      family: 'section',
      label: sectionKindLabel(attrs.sectionKind) || 'Section',
      title: excerpt(title) || 'Untitled section',
      headingTitled,
      classes: ['draft-block--structural', 'draft-block--container'],
    };
  }
  if (type === 'legal-structure') {
    const label = LEGAL_STRUCTURE_TYPES[attrs.kind]?.label || 'Legal section';
    return { family: 'section', label, title: excerpt(block.title) || label, classes: ['draft-block--structural', 'draft-block--container'] };
  }
  if (type === 'split-line') {
    const text = children.map(draftBlockText).filter(Boolean).join(' · ');
    return { family: 'line', label: SPLIT_LINE_ROLE_LABELS[attrs.lineRole] || 'Split line', title: excerpt(text) || 'Empty line', classes: ['draft-block--line', 'draft-block--container'] };
  }
  if (type === 'split-line-segment') {
    return { family: 'segment', label: 'Segment', title: excerpt(draftBlockText(block)), classes: ['draft-block--segment', 'draft-block--material'] };
  }
  if (type === 'structural-element') {
    const label = STRUCTURAL_ELEMENT_LABELS[attrs.structuralRole] || 'Rule';
    return { family: 'furniture', label, title: label, classes: ['draft-block--furniture', 'draft-block--material'] };
  }
  if (type === 'image') {
    return { family: 'picture', label: 'Picture', title: excerpt(attrs.alt) || 'Picture', classes: ['draft-block--picture', 'draft-block--material'] };
  }
  if (CASE_DATA_BLOCK_LABELS[type]) {
    return { family: 'page', label: CASE_DATA_BLOCK_LABELS[type], title: excerpt(draftBlockText(block)) || CASE_DATA_BLOCK_LABELS[type], classes: ['draft-block--page', 'draft-block--material'] };
  }
  if (type === 'text') {
    const level = /^h([1-6])$/.exec(tag)?.[1];
    if (level) return { family: 'heading', label: `Heading ${level}`, title: excerpt(draftBlockText(block)), classes: ['draft-block--heading', 'draft-block--material'] };
    if (tag === 'blockquote') return { family: 'quote', label: 'Quotation', title: excerpt(draftBlockText(block)), classes: ['draft-block--quote', 'draft-block--material'] };
    return { family: 'paragraph', label: 'Paragraph', title: excerpt(draftBlockText(block)), classes: ['draft-block--text', 'draft-block--material'] };
  }
  return { family: null, label: null, title: excerpt(draftBlockText(block)), classes: [] };
}

// A heading-titled section's first child is its heading, already shown as
// the section's title.
function visibleDraftChildren(block) {
  const children = Array.isArray(block?.children) ? block.children : [];
  // The first child titles the section: a heading, or a paragraph typed as
  // one (lib/document-sections.js isTypedHeading).
  if (block?.type === 'section' && block.attrs?.titleSource === 'heading' && children[0]?.type === 'text' && /^(h[1-6]|p)$/.test(children[0]?.tag || '')) return children.slice(1);
  return children;
}

function getDraftBlockTitle(block, fallbackIndex = 1) {
  if (block?.type === 'split-line' && !block.title) {
    const role = SPLIT_LINE_ROLE_LABELS[block.attrs?.lineRole];
    if (role) return role;
    const text = (block.children || [])
      .map((child) => normalizeDraftText(child.text || extractDraftTextFromHtml(child.html || '')))
      .filter(Boolean)
      .join(' · ');
    return text ? `Line: ${text}` : 'Split line';
  }
  const rawTitle =
    block?.title ||
    block?.config?.values?.metadata?.navTitle ||
    block?.label ||
    block?.text ||
    extractDraftTextFromHtml(block?.html || '');
  const title = normalizeDraftText(rawTitle);
  if (title) return title;
  return `Untitled ${fallbackIndex}`;
}

function getDraftBlockLabel(blockType, override) {
  if (override) return `${override}:`;
  if (blockType === 'participant') return 'Participant:';
  if (blockType === 'filing') return 'Filing:';
  if (blockType === 'evidence' || blockType === 'asset') return 'Evidence:';
  if (blockType === 'data') return 'Data block:';
  if (blockType === 'participant-list') return 'Participant list:';
  if (blockType === 'section') return 'Section:';
  if (blockType === 'line-break') return 'Line break:';
  if (blockType === 'page-break') return 'Page break:';
  if (blockType === 'placeholder') return 'Placeholder:';
  if (blockType === 'text') return 'Text:';
  return 'Block:';
}

function getDraftBlockDisplayLabel(block, fallbackIndex = 1) {
  const resolvedOverride = getDraftBlockTitle(block, fallbackIndex);
  return getDraftBlockLabel(block?.type, resolvedOverride);
}

function getLineBreakConfig(block) {
  const base = DRAFT_DEFAULT_CONFIG.metadata.lineBreak;
  const configured = block?.config?.values?.metadata?.lineBreak || {};
  const count = Number.parseInt(String(configured.count ?? base.count), 10);
  return {
    widthFraction: String(configured.widthFraction ?? base.widthFraction),
    justify: String(configured.justify ?? base.justify),
    style: String(configured.style ?? base.style),
    bold: configured.bold === true || configured.bold === 'true',
    count: [1, 3, 5, 7].includes(count) ? count : 1,
  };
}

function getLineBreakPreviewMarkup(block) {
  const config = getLineBreakConfig(block);
  const widthMap = {
    '1/8': '12.5%',
    '1/4': '25%',
    '1/3': '33.333%',
    '1/2': '50%',
    '2/3': '66.667%',
    '3/4': '75%',
    '1': '100%',
  };
  const styleClass =
    config.style === 'dotted'
      ? 'is-dotted'
      : config.style === 'dashed'
        ? 'is-dashed'
        : 'is-basic';
  const weightClass = config.bold ? 'is-bold' : '';
  const lineIndex = Math.floor(config.count / 2);
  const rows = Array.from({ length: config.count }, (_, idx) => {
    if (idx === lineIndex) {
      return `<div class="draft-block__line-break-rule ${styleClass} ${weightClass}" aria-hidden="true" style="width:${widthMap[config.widthFraction] || '100%'};"></div>`;
    }
    return '<div class="draft-block__line-break-spacer" aria-hidden="true"></div>';
  }).join('');
  return `
    <div class="draft-block__line-break-stack is-${config.justify}">
      ${rows}
    </div>
    <div class="draft-block__line-break-label">${escapeHtml(block.text || LINE_BREAK_BLOCK_TEXT)}</div>
  `;
}

function createDraftBlockElement(block, fallbackIndex = 1) {
  const wrapper = document.createElement(block.type === 'section' || block.type === 'data' ? 'section' : 'div');
  wrapper.className = 'draft-block';
  wrapper.dataset.blockId = block.id;
  wrapper.dataset.blockType = block.type;
  wrapper.dataset.blockTag = block.tag || 'div';
  wrapper.dataset.blockLabel = getDraftBlockDisplayLabel(block, fallbackIndex);
  wrapper.setAttribute('contenteditable', 'false');
  wrapper.setAttribute('draggable', 'true');

  if (block.type === 'section') {
    wrapper.classList.add('draft-block--structural', 'draft-block--container');
    const title = document.createElement('div');
    title.className = 'draft-block__section-title';
    title.innerHTML = block.html || '';
    const children = document.createElement('div');
    children.className = 'draft-block__children';
    wrapper.appendChild(title);
    wrapper.appendChild(children);
  } else if (block.type === 'data') {
    wrapper.classList.add('draft-block--data', 'draft-block--container');
    const title = document.createElement('div');
    title.className = 'draft-block__section-title';
    title.innerHTML = block.html || '';
    const children = document.createElement('div');
    children.className = 'draft-block__children';
    wrapper.appendChild(title);
    wrapper.appendChild(children);
  } else if (block.type === 'text') {
    wrapper.classList.add('draft-block--text', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.setAttribute('contenteditable', 'true');
    content.setAttribute('spellcheck', 'true');
    content.innerHTML = block.html || '';
    wrapper.appendChild(content);
  } else if (block.type === 'participant' || block.type === 'filing') {
    wrapper.classList.add('draft-block--participant', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = block.html || '';
    wrapper.appendChild(content);
  } else if (block.type === 'participant-list') {
    wrapper.classList.add('draft-block--participant-list', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = renderParticipantListMarkup();
    wrapper.appendChild(content);
  } else if (block.type === 'evidence' || block.type === 'asset') {
    wrapper.classList.add('draft-block--evidence', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = block.html || '';
    wrapper.appendChild(content);
  } else if (block.type === 'placeholder') {
    wrapper.classList.add('draft-block--placeholder', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = block.html || escapeHtml(PLACEHOLDER_BLOCK_TEXT);
    wrapper.appendChild(content);
  } else if (block.type === 'line-break') {
    wrapper.classList.add('draft-block--line-break', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = getLineBreakPreviewMarkup(block);
    wrapper.appendChild(content);
  } else if (block.type === 'page-break') {
    wrapper.classList.add('draft-block--page-break', 'draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = `
      <div class="draft-block__page-break-rule" aria-hidden="true"></div>
      <div class="draft-block__page-break-label">${escapeHtml(block.text || PAGE_BREAK_BLOCK_TEXT)}</div>
    `;
    wrapper.appendChild(content);
  } else {
    wrapper.classList.add('draft-block--material');
    const content = document.createElement('div');
    content.className = 'draft-block__content';
    content.innerHTML = block.html || '';
    wrapper.appendChild(content);
  }

  return wrapper;
}

function getDraftBlockParentId(blockElement) {
  if (!blockElement) return DRAFT_ROOT_BLOCK_ID;
  const parentContainer = blockElement.parentElement?.closest('.draft-block--container');
  return parentContainer?.dataset?.blockId || DRAFT_ROOT_BLOCK_ID;
}

function getDraftContainerElementFromParentId(parentId) {
  if (parentId === DRAFT_ROOT_BLOCK_ID || !parentId) return submissionDraftEditor;
  const parentBlock = submissionDraftEditor?.querySelector(`.draft-block[data-block-id="${parentId}"]`);
  return getDraftBlockChildrenContainer(parentBlock) || submissionDraftEditor;
}

function insertDraftBlockIntoDom(blockElement, parentId, index = null) {
  const container = getDraftContainerElementFromParentId(parentId);
  if (!container) return;
  const siblings = Array.from(container.children).filter((child) => child.classList.contains('draft-block'));
  if (index === null || index >= siblings.length) {
    container.appendChild(blockElement);
    return;
  }
  container.insertBefore(blockElement, siblings[index]);
}

/**
 * Insert a block at the cursor position.
 *
 * Creates a new block element with the appropriate type and inserts it
 * into the document. Blocks are inserted as siblings, not inline content.
 *
 * @param {string} blockType - Type of block: 'section', 'text', 'line-break', 'page-break', 'placeholder', 'participant-list'
 * @param {string} text - Initial content for the block
 */
function insertBlockAtCursor(blockType, text) {
  if (!submissionDraftEditor) return;
  const newBlock = createDraftBlockData({ type: blockType, text });
  const newBlockElement = createDraftBlockElement(newBlock);

  const selection = window.getSelection();
  let referenceBlock = null;
  if (selection && selection.anchorNode) {
    referenceBlock =
      selection.anchorNode.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode.closest('.draft-block')
        : selection.anchorNode.parentElement?.closest('.draft-block');
  }

  const parentId = referenceBlock ? getDraftBlockParentId(referenceBlock) : DRAFT_ROOT_BLOCK_ID;
  const parentContainer = getDraftContainerElementFromParentId(parentId);
  let insertIndex = null;

  if (referenceBlock && parentContainer) {
    const siblings = Array.from(parentContainer.children).filter((child) => child.classList.contains('draft-block'));
    const referenceIndex = siblings.indexOf(referenceBlock);
    insertIndex = referenceIndex === -1 ? null : referenceIndex + 1;
  }

  insertDraftBlockIntoDom(newBlockElement, parentId, insertIndex);

  const submission = getSelectedSubmission();
  if (!submission) return;
  const ast = ensureSubmissionDraftAst(submission);
  const root = getDraftAstRoot(ast);
  const parentNode = parentId === DRAFT_ROOT_BLOCK_ID ? root : findDraftAstNode(root, parentId)?.node;
  // The DOM index above counts visible blocks; the stored tree also holds a
  // section's heading, so place the new block by the reference block's id.
  insertDraftAstNode(parentNode, newBlock, referenceBlock ? draftAstDropIndex(parentNode, { referenceBlock, position: 'after' }) : null);

  updateSelectedSubmission({ draftAst: normalizeDraftAstStructure(ast) });
  commitDraftBlockEdits({ force: true });
  applyDraftBlockTextStyles(ast);
  renderSubmissionDraftTree(submission);

  if (newBlock.type === 'text') {
    newBlockElement.focus();
  }

  if (submissionDraftStatus) {
    submissionDraftStatus.textContent = `${blockType.charAt(0).toUpperCase() + blockType.slice(1)} block added.`;
  }
}

function updateSelectedSubmission(updates) {
  const submissionIndex = state.submissions.findIndex(
    (item) => item.id === state.selectedSubmissionId,
  );
  if (submissionIndex === -1) return;
  const draftKeys = new Set(['document', 'draftAst', 'draftContent', 'draftText', 'draftFileName']);
  const current = state.submissions[submissionIndex];
  // A save that writes back the same text and markup (a flush on leaving
  // the editor) is not an edit: the Review render stays current.
  const sameContent = ('draftContent' in updates || 'draftText' in updates)
    && (!('draftContent' in updates) || updates.draftContent === current.draftContent)
    && (!('draftText' in updates) || updates.draftText === current.draftText)
    && !('draftFileName' in updates);
  const shouldUpdateDraftTimestamp = Object.keys(updates).some((key) => draftKeys.has(key)) && !sameContent;
  const next = {
    ...current,
    ...updates,
  };
  // A legacy Block/Tree operation invalidates the persisted Tiptap projection.
  // Tiptap-originated updates always provide both fields in the same patch.
  if (shouldInvalidateTiptapDocument(updates)) {
    // The blocks as they were before this Structure edit: loading the edit
    // into the live document takes only what it changed (syncTiptapFromLegacy).
    if (current.document && current.draftAst && !structureEditBases.has(current.id)) {
      structureEditBases.set(current.id, current.draftAst);
    }
    delete next.document;
  }
  if (shouldUpdateDraftTimestamp && !draftEditFromReview) {
    next.lastDraftUpdatedAt = new Date().toISOString();
  }
  state.submissions = [
    ...state.submissions.slice(0, submissionIndex),
    next,
    ...state.submissions.slice(submissionIndex + 1),
  ];
  scheduleSubmissionsSave();
  // The editor bar's checklist follows the draft as it changes.
  if (shouldUpdateDraftTimestamp) scheduleStatusDashboardUpdate();
}

let statusDashboardFrame = 0;
function scheduleStatusDashboardUpdate() {
  if (statusDashboardFrame) return;
  statusDashboardFrame = requestAnimationFrame(() => {
    statusDashboardFrame = 0;
    updateSubmissionStatusDashboard();
  });
}

function setDraftViewButtonsDisabled(disabled) {
  submissionDraftViewButtons.forEach((button) => {
    const shouldDisable = disabled;
    button.disabled = shouldDisable;
    button.setAttribute('aria-disabled', String(shouldDisable));
    button.removeAttribute('title');
  });
}

function countSections(outline) {
  return outline.reduce((total, entry) => total + 1 + countSections(entry.children), 0);
}

// Re-runs section detection on the open draft: each heading is grouped with
// the content it governs and nested by its numbering. One undoable change;
// sections it made before are rebuilt, sections a user inserted are kept.
function detectDraftSections() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  flushPendingDraftEdits('detect-sections');
  const editor = ensureTiptapEditor(getSelectedSubmission());
  if (!editor) return;
  // In Structure view the blocks are the latest text: load them into the
  // document first (taking the document's older copy would lose them).
  if (state.submissionDraftView === 'block') syncTiptapFromLegacy(getSelectedSubmission());
  const current = editor.getJSON();
  const next = nestDocumentSections(current);
  const outline = sectionOutline(next);
  const count = countSections(outline);
  if (!count) {
    notify.info({ title: 'No sections found', description: 'Sections are built from headings. Mark section titles as headings, then detect again.' });
    return;
  }
  editor.commands.setContent(next, { emitUpdate: true });
  persistTiptapDocument(editor);
  if (state.submissionDraftView === 'block') updateSubmissionDraftView();
  const named = outline.filter((entry) => entry.kind).map((entry) => sectionKindLabel(entry.kind));
  notify.success({
    title: `${count} section${count === 1 ? '' : 's'} detected`,
    description: named.length ? `Recognised: ${[...new Set(named)].join(', ')}.` : 'Each heading now contains the text it governs.',
  });
}

function updateSubmissionDraftView() {
  if (!submissionDraftViewButtons.length || !submissionDraftPanels.length) return;
  tiptapEditor?.setEditable(true, false);
  setDraftViewButtonsDisabled(!getSelectedSubmission());
  submissionDraftViewButtons.forEach((button) => {
    const view = button.dataset.draftView;
    const isActive = view === state.submissionDraftView;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-selected', String(isActive));
  });
  submissionDraftPanels.forEach((panel) => {
    const isActive = panel.dataset.draftPanel === state.submissionDraftView;
    panel.classList.toggle('is-hidden', !isActive);
  });
  const submission = getSelectedSubmission();
  if (state.submissionDraftView === 'document' && submission) {
    syncTiptapFromLegacy(submission);
    requestAnimationFrame(() => tiptapEditor?.commands.focus());
  } else if (state.submissionDraftView === 'block' && submissionDraftEditor && submission) {
    const ast = ensureSubmissionDraftAst(submission);
    submissionDraftEditor.innerHTML = renderDraftAstToHtml(ast);
    hydrateDocumentImages(submissionDraftEditor, documentImageStore);
    normalizeDraftEditorBlocks();
    applyDraftBlockTextStyles(ast);
    // The selection is kept by id, so it survives the redraw.
    if (selectedDraftBlockId && selectedDraftBlockId !== DRAFT_ROOT_BLOCK_ID) {
      const selected = submissionDraftEditor.querySelector(`.draft-block[data-block-id="${CSS.escape(selectedDraftBlockId)}"]`);
      selected?.classList.add('is-selected');
      selected?.setAttribute('tabindex', '0');
    }
  }
  closeEditorFloatingUi();
  updateToolbarAvailability();
  updateDraftToolbarState();
  refreshDraftCitationHighlights();
  // Block configuration belongs to Structure view.
  updateDraftRightSidebarVisibility();
}

function syncDraftTextFromBlock() {
  const submission = getSelectedSubmission();
  if (!submission) return;
  const ast = ensureSubmissionDraftAst(submission);
  const text = getCanonicalDraftText(ast);
  updateSelectedSubmission({ draftText: text });
}

function showSubmissionDraftError(message) {
  if (!submissionDraftError) return;
  submissionDraftError.textContent = message;
  submissionDraftError.classList.remove('hidden');
}

function clearSubmissionDraftError() {
  if (!submissionDraftError) return;
  submissionDraftError.textContent = '';
  submissionDraftError.classList.add('hidden');
}

function scheduleDraftSave(event) {
  if (!submissionDraftEditor) return;
  const target = event?.target instanceof HTMLElement ? event.target : null;
  if (!target) return;
  const blockElement = target ? target.closest('.draft-block') : null;
  if (blockElement) {
    captureDraftBlockEdit(blockElement);
    return;
  }
}

function clearDraftEditor() {
  if (!submissionDraftEditor || !submissionDraftStatus) return;
  submissionDraftEditor.innerHTML = '';
  selectedDraftBlockId = null;
  draftBlockEdits.clear();
  pendingDraftContentRefresh = false;
  draftCitationCache.clear();
  draftCitationOverrides.clear();
  activeTemplateRules = null;
  refreshDraftCitationHighlights();
  updateSelectedSubmission({
    draftAst: normalizeDraftAstStructure({ blocks: [] }),
    draftContent: '',
    draftText: '',
    draftFileName: null,
  });
  if (tiptapEditor) {
    isApplyingTiptapContent = true;
    tiptapEditor.commands.clearContent(false);
    isApplyingTiptapContent = false;
  }
  renderSubmissionDraftTree(getSelectedSubmission());
  updateDraftConfigSidebar();
  if (submissionDraftFile) {
    submissionDraftFile.textContent = 'Draft cleared - start fresh.';
  }
  submissionDraftStatus.textContent = 'Draft cleared.';
  clearSubmissionDraftError();
}

/**
 * Initializes the draft with a basic template structure.
 * Called when user clicks "Begin Draft" button.
 */
function beginDraftFromTemplate() {
  const submission = getSelectedSubmission();
  if (!submission) return;

  const templates = getSubmissionTemplatesForType(submission.submissionType);
  if (beginDraftTemplateSelect) beginDraftTemplateSelect.innerHTML = templates.length
    ? templates.map((template) => `<option value="${escapeHtml(template.id)}">${escapeHtml(template.name)}</option>`).join('')
    : '<option value="">No saved templates</option>';
  if (beginDraftDialog && !beginDraftDialog.open) beginDraftDialog.showModal();
}

function initializeDraft(chosenTemplate = null) {
  const submission = getSelectedSubmission();
  if (!submission) return;
  if (hasMeaningfulDraftContent(submission) && !window.confirm('Replace this draft with the selected document? Your current draft content will be replaced.')) return;

  let ast;
  let documentJson;
  if (chosenTemplate) {
    documentJson = cloneTemplateDocument(chosenTemplate.document);
    ast = normalizeDraftAstStructure(tiptapToLegacyAst(documentJson, chosenTemplate.defaultConfigValues));
  } else {
    documentJson = { schemaVersion: 2, type: 'doc', content: [{ type: 'paragraph' }] };
    ast = normalizeDraftAstStructure(tiptapToLegacyAst(documentJson));
  }

  const html = renderDraftAstToHtml(ast);
  const text = getCanonicalDraftText(ast);

  const replacement = {
    ...submission,
    draftAst: ast,
    draftContent: html,
    draftText: text,
    document: documentJson,
    draftFileName: null,
    templateId: chosenTemplate?.id || null,
    lastDraftUpdatedAt: new Date().toISOString(),
  };
  const nextSubmissions = state.submissions.map(item => item.id === submission.id ? replacement : item);
  try {
    localStorage.setItem('submissions', JSON.stringify(nextSubmissions));
  } catch (error) {
    notify.error({ title: 'Draft could not be replaced', description: `Your current draft is unchanged. ${error.message}` });
    return false;
  }
  state.submissions = nextSubmissions;
  notifyLocalWrite('documents');
  window.clearTimeout(submissionsSaveTimeout);
  submissionsSaveTimeout = null;
  if (submissionDraftEditor) submissionDraftEditor.innerHTML = html;
  applyDraftBlockTextStyles(ast);

  draftBlockEdits.clear();
  pendingDraftContentRefresh = false;
  refreshDraftCitationHighlights();

  if (submissionDraftFile) {
    submissionDraftFile.textContent = chosenTemplate
      ? `Draft started from template: ${chosenTemplate.name}.`
      : 'Blank document created.';
  }
  if (submissionDraftStatus) {
    submissionDraftStatus.textContent = chosenTemplate
      ? 'Template loaded. Begin editing your draft.'
      : 'Blank ProseMirror document ready. Begin writing.';
  }
  clearSubmissionDraftError();
  updateDraftConfigSidebar();
  renderSubmissionDraftTree(getSelectedSubmission());
  beginDraftDialog?.close();
  state.submissionDraftView = 'document';
  updateSubmissionDraftView();
  updateSubmissionStatusDashboard();
}

function cloneTemplateDocument(documentJson) {
  const clone = structuredClone(documentJson?.type === 'doc' ? documentJson : { type: 'doc', content: [{ type: 'paragraph' }] });
  const refreshIds = (node) => {
    if (node?.attrs && Object.hasOwn(node.attrs, 'id')) node.attrs.id = createDraftBlockId();
    (node?.content || []).forEach(refreshIds);
  };
  refreshIds(clone);
  // Blank lines in an imported filing or a template become spacing on the
  // block below them, not empty paragraphs in the draft.
  return { schemaVersion: 2, ...foldBlankParagraphsJson(clone) };
}

const RECAP_RESULTS_PAGE_SIZE = 12;
const RECAP_SEARCH_CACHE_LIMIT = 20;
const RECAP_IMPORT_LABEL = 'Import PDF as template';
// Result sets already fetched this session, keyed by query + filters. A
// CourtListener token allows only 5 requests a minute, so flipping a filter
// back or repeating a search must not spend another one. The refresh button
// bypasses this for a deliberate re-fetch.
const recapSearchCache = new Map();
let recapSearchController = null;
let recapSearchSequence = 0;
// The result set on screen: { query, filters, filings, nextCursor }.
let recapResultSet = null;

function setRecapSearchExpanded(expanded) {
  const results = document.getElementById('begin-draft-recap-results');
  const bar = document.getElementById('begin-draft-recap-results-bar');
  const toggle = document.getElementById('begin-draft-recap-toggle');
  const hasContent = Boolean(results?.children.length);
  results?.classList.toggle('hidden', !expanded || !hasContent);
  bar?.classList.toggle('hidden', !hasContent);
  if (toggle) {
    toggle.textContent = expanded ? 'Hide results' : 'Show results';
    toggle.setAttribute('aria-expanded', String(expanded));
  }
}

function setRecapResultsSummary(text) {
  const count = document.getElementById('begin-draft-recap-count');
  if (count) count.textContent = text;
}

function showRecapResultsStatus(html, summary) {
  document.getElementById('begin-draft-recap-results').innerHTML = `<p class="meta recap-results__status">${html}</p>`;
  setRecapResultsSummary(summary);
  setRecapSearchExpanded(true);
}

// CourtListener dates are plain calendar dates ("2007-11-05"). Built from
// their parts so the local time zone cannot shift them to the day before.
function formatFilingDate(isoDate) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function recapResultMarkup(filing, index) {
  const filed = formatFilingDate(filing.dateFiled);
  const facts = [
    filing.court,
    filing.docketNumber && `No. ${filing.docketNumber}`,
    filing.documentNumber !== '' && `Doc. ${filing.documentNumber}`,
    filed && `Filed ${filed}`,
    filing.pageCount && `${filing.pageCount} page${filing.pageCount === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return `
    <article class="recap-result" role="listitem">
      <div class="recap-result__body">
        <strong>${escapeHtml(filing.title)}</strong>
        <span>${escapeHtml(filing.caseName)}</span>
        <span class="recap-result__facts">${escapeHtml(facts.join(' · '))}</span>
        ${filing.likelyScanned ? '<span class="recap-result__flag">Likely scanned · text will come from OCR and may have errors</span>' : ''}
        ${filing.description !== filing.title ? `<details class="recap-result__full"><summary>Full docket text</summary><p>${escapeHtml(filing.description)}</p></details>` : ''}
      </div>
      <div class="recap-result__actions">
        ${filing.available ? `<button type="button" class="button button--small" data-recap-import="${index}">${RECAP_IMPORT_LABEL}</button>` : '<span class="meta">PDF not in the public archive</span>'}
        <a href="${escapeHtml(filing.courtListenerUrl)}" target="_blank" rel="noopener noreferrer">View filing</a>
      </div>
      <div class="recap-result__notice hidden" role="alert"></div>
    </article>`;
}

// Appends the next page of the current result set to the list. Cards already
// on screen are left alone, so an import in progress keeps its state.
function revealMoreRecapResults() {
  const results = document.getElementById('begin-draft-recap-results');
  const { filings, nextCursor } = recapResultSet;
  const list = results.querySelector('.recap-results__list');
  const from = list.children.length;
  const to = Math.min(from + RECAP_RESULTS_PAGE_SIZE, filings.length);
  list.insertAdjacentHTML('beforeend', filings.slice(from, to).map((filing, offset) => recapResultMarkup(filing, from + offset)).join(''));
  results.querySelector('[data-recap-more]')?.remove();
  if (to < filings.length || nextCursor) {
    results.insertAdjacentHTML('beforeend', '<button type="button" class="button button--small button--secondary" data-recap-more>Show more filings</button>');
  }
  setRecapResultsSummary(`Showing ${to} of ${filings.length}${nextCursor ? '+' : ''} filing${filings.length === 1 ? '' : 's'}`);
  setRecapSearchExpanded(true);
}

function showRecapResultSet(resultSet) {
  recapResultSet = resultSet;
  if (!resultSet.filings.length) {
    showRecapResultsStatus('No RECAP filings matched this search. Try fewer words, or loosen the advanced filters.', 'No matches');
    return;
  }
  document.getElementById('begin-draft-recap-results').innerHTML = '<div class="recap-results__list" role="list"></div>';
  revealMoreRecapResults();
}

// Shows filings already fetched first; only when those run out does it ask
// CourtListener for the next page.
async function loadMoreRecapResults(button) {
  const resultSet = recapResultSet;
  const rendered = document.querySelectorAll('#begin-draft-recap-results .recap-result').length;
  if (rendered >= resultSet.filings.length && resultSet.nextCursor) {
    button.disabled = true;
    button.textContent = 'Loading…';
    try {
      const page = await searchRecap(resultSet.query, { ...resultSet.filters, cursor: resultSet.nextCursor, signal: recapSearchController?.signal });
      if (resultSet !== recapResultSet) return;
      resultSet.filings.push(...page.filings);
      resultSet.nextCursor = page.nextCursor;
    } catch (error) {
      if (error.name === 'AbortError' || resultSet !== recapResultSet) return;
      button.disabled = false;
      button.textContent = 'Show more filings';
      notify.error({ title: 'Could not load more filings', description: getRecapErrorMessage(error) });
      return;
    }
  }
  revealMoreRecapResults();
}

async function completeRecapImport(file, filing, { text: overrideText, source, fallbackError, overrideDocument, identifiedArtifacts, unreadablePages, coverageUnverified }) {
  const template = await importDocumentAsTemplate(file, { name: `${filing.caseName} — ${filing.title}`, source: filing.courtListenerUrl, selectForDraft: true, overrideText, overrideDocument, identifiedArtifacts });
  if (filing.id && !unreadablePages?.length && !coverageUnverified && !fallbackError) {
    try { localStorage.setItem('recapTemplate:' + filing.id, template.id); } catch { /* Optional cache. */ }
  }
  if (unreadablePages?.length) {
    notify.warning({ title: 'Imported with unreadable pages', description: `Page${unreadablePages.length === 1 ? '' : 's'} ${formatPageRanges(unreadablePages)} of ${filing.caseName} could not be read. Each is marked in the template — fill them in from the original PDF.` });
  } else if (coverageUnverified) {
    notify.warning({ title: 'Imported without page verification', description: `CourtListener's OCR text for ${filing.caseName} could not be matched to the PDF page by page, so some pages may be missing. Check the template against the original filing.` });
  } else if (source === 'courtlistener-ocr') {
    notify.info({ title: 'Imported using CourtListener OCR text', description: `${filing.caseName} looks like a scanned filing with no text layer, so this was imported using CourtListener's OCR'd text instead. OCR can misread characters — check the template against the original PDF before relying on it.` });
  } else if (overrideDocument) {
    notify.info({ title: 'Imported with reconstructed layout', description: `The caption, headings, and signature block of ${filing.caseName} were rebuilt from the PDF's own layout. Extraction can still misread characters, so check the template against the original filing before relying on it.` });
  } else if (fallbackError) {
    notify.warning({ title: 'Imported with limited text', description: `${filing.caseName} looks like a scanned filing, and CourtListener's OCR text couldn't be used (${fallbackError}). The template may be missing most of the document's content — check it against the original PDF.` });
  }
}

// An unreadable-pages failure stays on the result card instead of a toast:
// it is a decision for the user, and the choice has to outlive a timeout.
function showUnreadablePagesNotice(notice, error, importAnyway) {
  const message = document.createElement('p');
  message.textContent = error.message;
  notice.replaceChildren(message);
  if (error.partial) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button--small button--secondary';
    button.textContent = error.partial.unreadablePages.length ? 'Import readable pages anyway' : 'Import anyway';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await importAnyway();
      } catch (importError) {
        notify.error({ title: 'RECAP import failed', description: importError.message });
        button.disabled = false;
      }
    });
    notice.append(button);
  }
  notice.classList.remove('hidden');
}

async function importRecapFiling(filing, button) {
  const notice = button.closest('.recap-result').querySelector('.recap-result__notice');
  const setStatus = (text) => { button.textContent = text; };
  notice.classList.add('hidden');
  button.disabled = true;
  let file;
  try {
    const templateId = localStorage.getItem('recapTemplate:' + filing.id);
    const existing = templateId?.startsWith(`pdf-import-v${PDF_IMPORT_CONVERTER_VERSION}-`) && state.submissionTemplates.find(item => item.id === templateId);
    if (existing) {
      initializeDraft(existing);
      return;
    }
    setStatus('Downloading PDF…');
    const response = await fetch(getRecapDocumentDownloadUrl(filing));
    if (!response.ok) throw new Error(getRecapErrorMessage(await response.json().catch(() => null), `Document download returned ${response.status}.`));
    if (!response.headers.get('content-type')?.includes('application/pdf')) throw new Error('The RECAP download proxy is not configured on this deployment.');
    file = new File([await response.blob()], `${filing.caseName}.pdf`, { type: 'application/pdf' });
    const resolved = await resolveRecapDocumentText(file, filing, { onProgress: setStatus });
    setStatus('Building template…');
    await completeRecapImport(file, filing, resolved);
  } catch (error) {
    if (error instanceof UnreadablePagesError) showUnreadablePagesNotice(notice, error, () => completeRecapImport(file, filing, error.partial));
    else notify.error({ title: 'RECAP import failed', description: error.message });
  } finally {
    button.disabled = false;
    setStatus(RECAP_IMPORT_LABEL);
  }
}

function getRecapSearchFilters() {
  return {
    natureOfSuit: document.getElementById('begin-draft-recap-nature')?.value || undefined,
    documentType: document.getElementById('begin-draft-recap-doctype')?.value || undefined,
    // Default off: this ANDs the query into CourtListener's `description`
    // filter alongside `q`, so it only helps subject/topic searches (e.g.
    // "wage and hour") — a case name, docket number, or court (all of which
    // this search box's own placeholder advertises) will essentially never
    // appear in a filing's clerk-entered description, so enabling this by
    // default made those far more common searches return nothing.
    filingTextOnly: document.getElementById('begin-draft-recap-strict')?.checked ?? false,
    availableOnly: document.getElementById('begin-draft-recap-available')?.checked ?? true,
  };
}

async function performRecapSearch(query, { announceErrors = false, force = false } = {}) {
  const results = document.getElementById('begin-draft-recap-results');
  const normalizedQuery = String(query || '').trim();
  recapSearchController?.abort();
  if (normalizedQuery.length < 3) {
    recapResultSet = null;
    results.innerHTML = '';
    setRecapResultsSummary('');
    setRecapSearchExpanded(false);
    if (announceErrors) notify.warning({ title: 'Search terms required', description: 'Enter at least three characters: a case, docket, court, or filing description.' });
    return;
  }
  recapSearchController = new AbortController();
  const sequence = ++recapSearchSequence;
  const filters = getRecapSearchFilters();
  const scope = JSON.stringify(getRecapAuthHeaders());
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([scope, normalizedQuery.toLowerCase(), filters])));
  if (sequence !== recapSearchSequence) return;
  const cacheKey = Array.from(new Uint8Array(hash)).join('.');
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('recentRecapSearches') || '[]'); } catch { /* Optional cache. */ }
  if (!Array.isArray(saved)) saved = [];
  const cutoff = Date.now() - 600000;
  const recent = recapSearchCache.get(cacheKey) || saved.find(entry => entry?.key === cacheKey);
  const cached = !force && recent?.time > cutoff && recent.result;
  if (cached) {
    showRecapResultSet(cached);
    return;
  }
  recapResultSet = null;
  showRecapResultsStatus('Searching RECAP…', 'Searching…');
  try {
    const { filings, nextCursor } = await searchRecap(normalizedQuery, { signal: recapSearchController.signal, ...filters });
    if (sequence !== recapSearchSequence) return;
    const resultSet = { query: normalizedQuery, filters, filings, nextCursor };
    recapSearchCache.delete(cacheKey);
    const entry = { key: cacheKey, time: Date.now(), result: resultSet };
    recapSearchCache.set(cacheKey, entry);
    try {
      const entries = saved.filter(entry => entry.time > cutoff && entry.key !== cacheKey);
      localStorage.setItem('recentRecapSearches', JSON.stringify([entry, ...entries].slice(0, RECAP_SEARCH_CACHE_LIMIT)));
    } catch { /* The in-memory cache remains usable. */ }
    if (recapSearchCache.size > RECAP_SEARCH_CACHE_LIMIT) recapSearchCache.delete(recapSearchCache.keys().next().value);
    showRecapResultSet(resultSet);
  } catch (error) {
    if (error.name === 'AbortError' || sequence !== recapSearchSequence) return;
    const message = getRecapErrorMessage(error);
    showRecapResultsStatus(`${escapeHtml(message)} Try again or open <a href="https://www.courtlistener.com/recap/" target="_blank" rel="noopener noreferrer">CourtListener RECAP</a>.`, 'Search failed');
    if (announceErrors) notify.error({ title: 'RECAP search failed', description: message });
  }
}

function setupBeginDraftDialog() {
  document.getElementById('begin-draft-use-template')?.addEventListener('click', () => {
    const template = (state.submissionTemplates || []).find((entry) => entry.id === beginDraftTemplateSelect?.value);
    if (!template) {
      notify.warning({ title: 'Choose a template', description: 'Add or select a local template first.' });
      return;
    }
    initializeDraft(template);
  });
  document.getElementById('begin-draft-blank')?.addEventListener('click', () => initializeDraft(null));
  const recapInput = document.getElementById('begin-draft-recap-query');
  // Searching is always a deliberate act (Enter, the Search button, or a
  // filter change), never a side effect of typing: each search spends one of
  // the token's five requests a minute.
  const runRecapSearch = (options) => performRecapSearch(recapInput?.value, { announceErrors: true, ...options });
  document.getElementById('begin-draft-recap')?.addEventListener('click', () => runRecapSearch());
  document.getElementById('begin-draft-recap-refresh')?.addEventListener('click', () => runRecapSearch({ force: true }));
  const recapToggle = document.getElementById('begin-draft-recap-toggle');
  recapToggle?.addEventListener('click', () => setRecapSearchExpanded(recapToggle.getAttribute('aria-expanded') !== 'true'));
  const recapResults = document.getElementById('begin-draft-recap-results');
  recapResults?.addEventListener('click', (event) => {
    const importButton = event.target.closest('[data-recap-import]');
    if (importButton) importRecapFiling(recapResultSet.filings[Number(importButton.dataset.recapImport)], importButton);
    const moreButton = event.target.closest('[data-recap-more]');
    if (moreButton) loadMoreRecapResults(moreButton);
  });
  recapInput?.addEventListener('keydown', (event) => {
    // The first Escape collapses an open results list; only the next one
    // reaches the dialog and closes it.
    if (event.key === 'Escape' && !recapResults?.classList.contains('hidden')) {
      event.preventDefault();
      setRecapSearchExpanded(false);
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      runRecapSearch();
    }
  });
  ['begin-draft-recap-nature', 'begin-draft-recap-doctype', 'begin-draft-recap-strict', 'begin-draft-recap-available'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      // Filters re-run a search already on screen (results, no matches, or
      // an error); with nothing searched yet they wait for the first one.
      if (recapResults?.children.length) performRecapSearch(recapInput.value);
    });
  });
  document.getElementById('begin-draft-add-template')?.addEventListener('click', () => beginDraftTemplateFile?.click());
  beginDraftTemplateFile?.addEventListener('change', async () => {
    const file = beginDraftTemplateFile.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const normalized = normalizeSubmissionTemplate(payload);
      if (!normalized) throw new Error('Invalid template');
      normalized.id = crypto.randomUUID();
      state.submissionTemplates = [...(state.submissionTemplates || []), normalized];
      saveSubmissionTemplates();
      renderTemplateList();
      if (beginDraftTemplateSelect) {
        const option = new Option(normalized.name, normalized.id, true, true);
        beginDraftTemplateSelect.add(option);
      }
      notify.success({ title: 'Template added', description: `${normalized.name} is now in your local library.` });
    } catch (error) {
      notify.error({ title: 'Template import failed', description: 'Choose a valid ClassAct template JSON file.' });
    } finally {
      beginDraftTemplateFile.value = '';
    }
  });
}

async function loadPdfDocument(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Vite resolves the browser worker to a separate build asset.
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  }
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
}

// Renders a page to a canvas for layout analysis (see lib/pdf-page-layout.js)
// — separate from extractPdfText's text-layer read, since a scanned page has
// no text layer to extract but still has pixels a detector can look at.
async function renderPdfPageToCanvas(file, pageNumber = 1, { scale = 2 } = {}) {
  const pdf = await loadPdfDocument(file);
  const page = await pdf.getPage(Math.min(pageNumber, pdf.numPages));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}

// `includeTypography` is opt-in, and deliberately off by default, because
// the only way to get pdf.js to expose a font's real bold/italic is to run
// page.getOperatorList() first (getTextContent() alone leaves
// page.commonObjs unpopulated and commonObjs.get() throws) -- and that
// builds the page's whole operator list, images included. Measured on a
// 20-page document: ~1.7x slower than getTextContent() alone for a text-only
// PDF, ~3.6x slower for image-heavy (scanned) pages. The RECAP path
// (resolveRecapDocumentText) only ever wants characters and page
// boundaries, and scanned filings are exactly its common case, so it must
// not pay that cost for a signal it then discards.
async function extractPdfText(file, { includeTypography = false, onPage } = {}) {
  const pdf = await loadPdfDocument(file);
  const pages = [];
  const pageLines = [];
  const pageLayouts = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    onPage?.(number, pdf.numPages);
    const page = await pdf.getPage(number);
    if (includeTypography) await page.getOperatorList();
    const content = await page.getTextContent();
    // Geometry is FREE -- getTextContent() already returns each run's exact
    // position and width, so this costs nothing extra and is always captured.
    // (Only bold/italic needs the expensive getOperatorList() call above.)
    // Everything a filing's real look depends on lives here: whether a line
    // is centered, where a caption's columns actually sit, which vertical
    // gaps are paragraph breaks. lib/pdf-text-layout.js builds the lines, so
    // the Node regression harness sees exactly the same geometry.
    const viewport = page.getViewport({ scale: 1 });
    // A font resource can legitimately fail to resolve (an unusual or
    // slightly malformed PDF) -- bold/italic just falls back to false for
    // that line rather than the whole extraction failing.
    const fontFor = includeTypography
      ? (item) => { try { return page.commonObjs.get(item.fontName); } catch { return null; } }
      : null;
    const layout = buildPageLayout({ items: content.items, width: viewport.width, height: viewport.height, fontFor, viewport });
    pages.push(layout.text);
    pageLayouts.push({ width: layout.width, height: layout.height, lines: layout.lines });

    if (!includeTypography) continue;
    pageLines.push(layout.lines.map(({ text, bold, italic, fontSize }) => ({ text, bold, italic, fontSize })));
  }
  // pageTexts (plain strings) and, when asked for, pageLines (per-line
  // bold/italic/fontSize) are exposed alongside the joined text so callers
  // that need real page boundaries (matchTextToLayout's \x0c-based page
  // splitting) or real typography (a local PDF's own text-layer import, see
  // convertDocumentFile) can use them -- the '\n\n' join below reads fine
  // as a flat document but throws both away. pageLines is empty unless
  // includeTypography was requested.
  return { text: pages.join('\n\n'), pageCount: pdf.numPages, pageTexts: pages, pageLines, pageLayouts };
}

// Many older or scanned PACER filings have no embedded text layer at all —
// the only real text on the page is the CM/ECF header stamp, and the
// filing's actual body is a raster image. No text-extraction library
// (pdf.js included) can recover that without OCR. A legitimate filing's
// body text is virtually always far more than this per page, so — after
// the stamp itself is stripped out — a low remaining average is a reliable
// signal that extraction effectively failed rather than that the filing is
// just short.
function pdfExtractionLooksIncomplete(text, pageCount) {
  const normalized = stripEcfStampLines(text);
  if (!normalized) return true;
  return normalized.length / Math.max(pageCount, 1) < 120;
}

// CourtListener already runs OCR on scanned RECAP documents and stores the
// result as the document's `plain_text`. When our own local extraction
// looks like it only picked up the header stamp, fetch that instead of
// giving up — it's the same content a human would get by opening the PDF
// and running OCR themselves, without ClassAct needing its own OCR engine.
//
// Every path out of here is reported, not swallowed: a document import that
// silently degrades to header-stamp-only text with no indication why is much
// harder to diagnose than one that says "CourtListener's OCR lookup returned
// a 404" or "CourtListener has no OCR text for this document yet." Returns
// { text, source: 'local' | 'courtlistener-ocr', fallbackError?, overrideDocument? }.
// Best-effort wrapper around buildPleadingStructureDocument -- every caller
// needs the same "never let this fail the import" handling, so it lives
// here once instead of being duplicated at each call site.
async function tryBuildPleadingStructureDocument(text, file, filing, pageCount) {
  try {
    return await buildPleadingStructureDocument(text, file, filing, pageCount);
  } catch (error) {
    console.warn(`RECAP structural reconstruction unavailable for document ${filing.id}: ${error.message}`);
    return null;
  }
}

// Some pages of a filing yielded no text that can be checked against the
// PDF. `partial`, when set, is a ready-built import result covering what was
// readable ({ ..., unreadablePages, coverageUnverified? }), so the user can
// choose to import it anyway without a second download or CourtListener
// request. It is null when nothing usable was recovered.
class UnreadablePagesError extends Error {
  constructor(message, partial = null) {
    super(message);
    this.name = 'UnreadablePagesError';
    this.partial = partial;
  }
}

// Stands in for a page that could not be read, at that page's own position,
// so a partial import shows exactly where content is missing.
function unreadablePagePlaceholder(pageNumber) {
  return {
    type: 'paragraph',
    attrs: { id: createDraftBlockId() },
    content: [{ type: 'text', text: `[Page ${pageNumber} of the original filing could not be read. Check this part against the PDF.]` }],
  };
}

async function resolveRecapDocumentText(file, filing, { onProgress } = {}) {
  // Typography is requested here now that it is actually used: the geometry
  // reconstruction below carries bold/italic through to the template, so this
  // is no longer a signal paid for and discarded (which is why the RECAP path
  // deliberately skipped it before).
  const { text: rawLocalText, pageCount, pageTexts, pageLayouts } = await extractPdfText(file, {
    includeTypography: true,
    onPage: (number, total) => onProgress?.(`Reading page ${number} of ${total}…`),
  });
  // Line numbers first: a gutter number merged into an ECF stamp line
  // ("1 Case ... Document ... Filed ... Page 1 of 1") stops the stamp
  // pattern's start anchor from recognizing the line at all if the stamp
  // strip runs first, leaving the whole stamp behind.
  const localText = stripEcfStampLines(stripPleadingLineNumbers(rawLocalText));

  // matchTextToLayout (called inside buildPleadingStructureDocument) splits
  // pages on '\x0c' to line each page's text up with that page's own
  // fetched layout -- extractPdfText's joined text uses '\n\n' instead, so
  // feeding it localText directly would put every line on "page 1" as far
  // as matching is concerned, leaving pages 2+'s fetched layout unused. A
  // caption or heading after a cover page would then never match anything,
  // and reconstruction would come back empty even though the right layout
  // data was already fetched. Cleaning each page separately and rejoining
  // with '\x0c' keeps page boundaries intact for this call specifically;
  // localText itself (used for the imported text / display fallback)
  // deliberately still reads as one flat, '\x0c'-free document.
  const pageBoundaryText = (pageTexts || [rawLocalText])
    .map((pageText) => stripEcfStampLines(stripPleadingLineNumbers(pageText)))
    .join('\x0c');

  // A local pdf.js extraction can be "complete" by character count and
  // still be numbered-pleading-paper noise (this is exactly what a filing
  // with an embedded-but-messy text layer produces) -- in which case the
  // structural-reconstruction pipeline below was never reached at all,
  // because pdfExtractionLooksIncomplete never routes to CourtListener's
  // OCR fallback for text that already "looks complete." Attempting
  // reconstruction here too, gated on the same detection
  // stripPleadingLineNumbers already uses, closes that gap without paying
  // the extra Vercel round-trips for the common case of an ordinary,
  // already-clean PDF that never shows this pattern at all.
  // The PDF's own coordinates are the best structural source available, and
  // they cost nothing: real alignment, real caption columns, real paragraph
  // breaks, exactly as stated by the file rather than inferred from text.
  // Only a PDF with no text layer at all (a pure image scan) yields nothing
  // here, and those fall through to the text-based paths below.
  const buildGeometryDocument = async () => {
    try {
      const { layoutPagesToTiptapDocument } = await import('./lib/pdf-layout-structure.js');
      return layoutPagesToTiptapDocument(pageLayouts);
    } catch (error) {
      console.warn(`RECAP geometry reconstruction unavailable for document ${filing?.id}: ${error.message}`);
      return null;
    }
  };

  const missingPages = pageTexts.flatMap((text, index) => stripEcfStampLines(stripPleadingLineNumbers(text)).trim() ? [] : [index + 1]);
  const localArtifacts = identifyTextArtifacts(rawLocalText.split(/\r?\n/));

  // Builds the document page by page: a page with its own text layer keeps
  // its real geometry, a scanned page takes its OCR text, and a page listed
  // as unreadable gets a visible placeholder in its place.
  const assemblePages = async (ocrPages, unreadablePages) => {
    const { layoutPagesToTiptapDocument } = await import('./lib/pdf-layout-structure.js');
    return { type: 'doc', content: pageTexts.flatMap((text, index) => {
      const pageNumber = index + 1;
      if (unreadablePages.includes(pageNumber)) return [unreadablePagePlaceholder(pageNumber)];
      const page = missingPages.includes(pageNumber)
        ? plainTextToTiptapDocument(ocrPages[index])
        : layoutPagesToTiptapDocument([pageLayouts[index]], { firstPageNumber: pageNumber }) ?? plainTextToTiptapDocument(text);
      return page.content;
    }) };
  };

  // `reason` says why OCR could not fill the gap. `partial` is built only
  // when at least one page was readable.
  const unreadablePagesError = async (reason, { unreadablePages = missingPages, ocrPages = null, text = localText, identifiedArtifacts = localArtifacts } = {}) => {
    const summary = missingPages.length === pageCount
      ? 'This PDF is a scan with no text layer'
      : `No text could be read on page${missingPages.length === 1 ? '' : 's'} ${formatPageRanges(missingPages)} (scanned or blank)`;
    const partial = unreadablePages.length < pageCount
      ? { text, source: ocrPages ? 'courtlistener-ocr' : 'local', identifiedArtifacts, unreadablePages, overrideDocument: await assemblePages(ocrPages, unreadablePages) }
      : null;
    return new UnreadablePagesError(`${summary}. ${String(reason).replace(/([^.!?])$/, '$1.')} No template was saved.`, partial);
  };

  const buildLocalResult = async (fallbackError) => {
    if (missingPages.length) throw await unreadablePagesError(fallbackError || 'OCR is required to verify these pages.');
    return {
      text: localText,
      source: 'local',
      ...(fallbackError ? { fallbackError } : {}),
      identifiedArtifacts: localArtifacts,
      overrideDocument: await buildGeometryDocument()
        ?? (filing?.id && looksLikeNumberedPleadingPaper(rawLocalText)
          ? await tryBuildPleadingStructureDocument(pageBoundaryText, file, filing, pageCount)
          : null),
    };
  };

  if (!filing?.id || (!missingPages.length && !pdfExtractionLooksIncomplete(rawLocalText, pageCount))) {
    return buildLocalResult();
  }
  try {
    onProgress?.('Fetching OCR text…');
    const response = await fetch(getRecapDocumentTextUrl(filing), { headers: getRecapAuthHeaders(), cache: 'no-store' });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const message = getRecapErrorMessage(payload, `CourtListener document lookup returned ${response.status}.`);
      console.error(`RECAP document-text fallback failed for document ${filing.id}: ${message}`);
      return buildLocalResult(message);
    }
    // Local extraction already failed the quality check above, so any real
    // text CourtListener has is worth more than what pdf.js found — a raw
    // length comparison isn't meaningful here (a short but genuine OCR
    // result can easily be shorter than several pages of repeated page-stamp
    // boilerplate, which would otherwise wrongly "win" a length comparison).
    const { plainText: rawPlainText } = await response.json();
    // Strip the margin line count before the ECF stamp check and before
    // cleanCourtListenerOcrNoise's repetition pass — a gutter number merged
    // into an ECF stamp line ("1 Case ... Document ... Filed ... Page 1 of
    // 1") stops the stamp pattern's start anchor from recognizing the line
    // at all if the stamp strip runs first, and a repeated per-page header
    // still varies by its own leading line number ("1 Case ...", "9 Case
    // ..."), which would otherwise stop stripRepeatedBoilerplateLines from
    // recognizing it as the same line at all.
    const stampStripped = stripEcfStampLines(stripPleadingLineNumbers(rawPlainText));
    if (!stampStripped) {
      console.warn(`RECAP document-text fallback: CourtListener has no OCR text for document ${filing.id} yet.`);
      return buildLocalResult("CourtListener hasn't OCR'd this document yet.");
    }
    onProgress?.('Cleaning OCR text…');
    const { text: plainText, removedLines } = await cleanCourtListenerOcrNoise(stampStripped, file, filing);
    if (removedLines.length) {
      console.info(`RECAP OCR cleanup for document ${filing.id}: removed ${removedLines.length} repeated/margin line(s) — ${removedLines.map((line) => JSON.stringify(line)).join(', ')}`);
    }
    const ocrArtifacts = identifyTextArtifacts(rawPlainText.split(/\r?\n/));
    // Use local geometry only for covered pages; OCR must account for missing pages.
    let overrideDocument;
    if (missingPages.length) {
      const ocrPages = splitOcrTextIntoPages(rawPlainText, pageCount);
      if (!ocrPages) {
        const reason = 'CourtListener\u2019s OCR text has no page markers that match this PDF, so it cannot be checked against every page.';
        // With some pages readable locally, the unplaceable OCR text is left
        // out and those pages are marked. With none, the OCR text is all
        // there is, so it is offered whole, flagged as unverified.
        if (missingPages.length < pageCount) throw await unreadablePagesError(reason);
        throw new UnreadablePagesError(`This PDF is a scan with no text layer. ${reason} No template was saved.`, {
          text: plainText,
          source: 'courtlistener-ocr',
          identifiedArtifacts: ocrArtifacts,
          unreadablePages: [],
          coverageUnverified: true,
          overrideDocument: plainTextToTiptapDocument(plainText),
        });
      }
      // Cleaning runs per page, after the split, so the boundaries are taken
      // from the raw text; a page left with only stamps and margin numbers
      // counts as unread.
      const removed = new Set(removedLines.map(line => line.replace(/\s+/g, ' ').trim().toLowerCase()));
      const cleanedOcrPages = ocrPages.map(page => stripEcfStampLines(stripPleadingLineNumbers(page))
        .split(/\r?\n/)
        .filter(line => !removed.has(line.replace(/\s+/g, ' ').trim().toLowerCase()))
        .join('\n').trim());
      const uncovered = missingPages.filter(page => !cleanedOcrPages[page - 1]);
      if (uncovered.length) {
        throw await unreadablePagesError(
          `CourtListener\u2019s OCR has no usable text for page${uncovered.length === 1 ? '' : 's'} ${formatPageRanges(uncovered)}.`,
          { unreadablePages: uncovered, ocrPages: cleanedOcrPages, text: plainText, identifiedArtifacts: ocrArtifacts },
        );
      }
      overrideDocument = await assemblePages(cleanedOcrPages, []);
    } else {
      overrideDocument = await buildGeometryDocument()
        ?? await tryBuildPleadingStructureDocument(plainText, file, filing, pageCount);
    }
    return { text: plainText, source: 'courtlistener-ocr', overrideDocument, identifiedArtifacts: ocrArtifacts };
  } catch (error) {
    if (error instanceof UnreadablePagesError) throw error;
    console.error(`RECAP document-text fallback threw for document ${filing.id}:`, error);
    return buildLocalResult(error.message);
  }
}

// Renders one page and fetches its layout classification from
// api/recap/layout-ocr.py (native RapidOCR + RapidLayout, server-side — see
// lib/pdf-page-layout.js). Shared by both layout-informed cleanup passes
// below so there's one place that knows how to ask for a page's layout.
async function fetchPageLayout(file, pageNumber) {
  const canvas = await renderPdfPageToCanvas(file, pageNumber);
  const { detectPageLayout } = await import('./lib/pdf-page-layout.js');
  return detectPageLayout(canvas);
}

// Cleans CourtListener's OCR text for a scanned filing beyond what the fixed
// ECF-stamp pattern catches, in two passes:
//
// 1. stripRepeatedBoilerplateLines needs nothing but the text itself — a
//    running case caption, court letterhead, or page-number footer repeats
//    verbatim on (almost) every page, while real body content essentially
//    never does. This is the primary pass and always runs.
// 2. stripLayoutConfirmedEdgeLines fetches page 1's layout purely for
//    line-position geometry, then drops the document's first/last line only
//    if it substantially overlaps text found sitting in that page's header
//    or footer band. This is what catches a 1- or 2-page filing repetition
//    alone can't touch. It's best-effort on top of the first pass, not a
//    replacement for it: if the request fails or the model is unavailable,
//    cleanup still returns whatever the repetition pass already achieved
//    rather than failing the import over a diagnostic feature.
async function cleanCourtListenerOcrNoise(text, file, filing) {
  const { text: repetitionCleaned, removedLines } = stripRepeatedBoilerplateLines(text);
  try {
    const layout = await fetchPageLayout(file, 1);
    const { text: layoutCleaned, removedLines: layoutRemovedLines } = stripLayoutConfirmedEdgeLines(repetitionCleaned, layout);
    return { text: layoutCleaned, removedLines: [...removedLines, ...layoutRemovedLines] };
  } catch (error) {
    console.warn(`RECAP layout analysis unavailable for document ${filing.id}, using repetition-based cleanup only: ${error.message}`);
    return { text: repetitionCleaned, removedLines };
  }
}

// Limit layout requests to the opening pages and the final signature page.
const PLEADING_STRUCTURE_LEAD_PAGES = 3;

// Prefer detected geometry for caption columns and heading alignment.
async function buildPleadingStructureDocument(text, file, filing, pageCount) {
  const { matchTextToLayout, inferRolesFromText, buildGeometryPages, splitPlainTextIntoPages } = await import('./lib/pleading-structure.js');

  const pageNumbers = new Set();
  for (let page = 1; page <= Math.min(PLEADING_STRUCTURE_LEAD_PAGES, pageCount); page += 1) pageNumbers.add(page);
  if (pageCount > PLEADING_STRUCTURE_LEAD_PAGES) pageNumbers.add(pageCount);

  const layoutByPageNumber = new Map();
  await Promise.all([...pageNumbers].map(async (pageNumber) => {
    try {
      layoutByPageNumber.set(pageNumber, await fetchPageLayout(file, pageNumber));
    } catch (error) {
      console.warn(`RECAP structural reconstruction: layout unavailable for document ${filing.id}, page ${pageNumber}: ${error.message}`);
    }
  }));

  // Both buildGeometryPages and the per-page walk below key everything off
  // pageIndex, trusting that a plain_text "page" (split on the \x0c form-feed
  // marker) lines up with a real PDF page. OCR'd plain_text often has no
  // form-feed at all, so a multi-page filing collapses to one giant "page 1"
  // chunk -- every line in the filing, not just page 1's, would get matched
  // against page 1's OCR layout alone, with everything past the genuinely
  // page-1 lines assigned fabricated, extrapolated positions instead of the
  // real layouts already fetched for pages 2, 3, and the last page. Page
  // boundaries are unknowable here (no reliable way to re-derive them from
  // plain_text alone), so decline geometry reconstruction rather than risk
  // silently merging unrelated pages into one mispositioned block.
  const textPages = splitPlainTextIntoPages(text);
  const hasKnownPageBoundaries = pageCount <= 1 || textPages.length > 1;

  if (hasKnownPageBoundaries && layoutByPageNumber.size) {
    const geometryPages = buildGeometryPages(text, layoutByPageNumber);
    if (geometryPages.length) {
      const { layoutPagesToTiptapDocument } = await import('./lib/pdf-layout-structure.js');
      const geometryByPageIndex = new Map(geometryPages.map((page) => [page.pageIndex, page]));
      // Walk every page in real page order, using real geometry wherever it
      // was built and falling back to ordinary flowing paragraphs (never a
      // table/heading guess) for any page in between that has no fetched
      // layout to ground a position in -- almost always a long filing's
      // middle pages, which this reconstruction was never trying to
      // restructure in the first place.
      const content = textPages.flatMap((pageText, pageIndex) => {
        const geometryPage = geometryByPageIndex.get(pageIndex);
        if (geometryPage) {
          const doc = layoutPagesToTiptapDocument([geometryPage], { firstPageNumber: pageIndex + 1 });
          return doc ? doc.content : [];
        }
        const lines = pageText.split('\n').map((raw) => raw.trim()).filter(Boolean)
          .map((lineText) => ({ text: lineText, role: 'body', pageIndex }));
        return lines.length ? pleadingLinesToTiptapDocument(lines).content : [];
      });
      if (content.length) return { schemaVersion: 2, type: 'doc', content };
    }
  }

  // No usable geometry anywhere -- the layout service was unreachable for
  // every fetched page, or nothing it found lined up confidently with
  // plain_text. Fall back to reconstruction from characters alone, exactly
  // as this always has: still a real improvement over flat paragraphs, just
  // not a positioned one.
  const inferred = inferRolesFromText(text, {
    isHeadingLike: looksLikeHeading,
    isSignatureCue: matchesSignatureCue,
  });
  if (inferred.hasTitle || inferred.hasTable) return pleadingLinesToTiptapDocument(inferred.lines);

  if (!layoutByPageNumber.size) return null;
  const { lines, hasTitle, hasTable } = matchTextToLayout(text, layoutByPageNumber);
  if (!hasTitle && !hasTable) return null;

  return pleadingLinesToTiptapDocument(lines);
}

async function convertDocumentFile(file, { overrideText, overrideDocument } = {}) {
  if (overrideDocument) return overrideDocument;
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'rtf' || ['application/rtf', 'text/rtf'].includes(file.type)) {
    throw new Error('RTF files are not supported. Save the document as DOCX, PDF, HTML, or plain text before importing it.');
  }
  if (extension === 'pdf' || file.type === 'application/pdf') {
    // overrideText (a RECAP-resolved plain-text string) has no per-line
    // typography of its own -- plainTextToTiptapDocument's plain-string
    // overload handles it exactly as before. A genuine local PDF import
    // (no overrideText) does have real font data available, so it's worth
    // passing the richer per-line shape through instead of just `.text`.
    if (overrideText != null) {
      const reusableText = String(overrideText).split(/\r?\n/).filter((line) => !isCourtArtifactText(line)).join('\n');
      return plainTextToTiptapDocument(reusableText);
    }
    const { pageLines, pageLayouts, pageTexts } = await extractPdfText(file, { includeTypography: true });
    const missingPages = pageTexts.flatMap((text, index) => text.trim() ? [] : [index + 1]);
    if (missingPages.length) throw new Error(`Unable to recover text on pages ${missingPages.join(', ')}. Scanned or blank pages require verification. No template was saved; retain the original PDF and retry with OCR text.`);
    // Geometry first: the PDF states each run's real position, so alignment,
    // true columns and paragraph breaks are recoverable exactly rather than
    // guessed at from a flattened string. Falls back to the text path only
    // when there is no text layer to take coordinates from.
    const { layoutPagesToTiptapDocument } = await import('./lib/pdf-layout-structure.js');
    const fromLayout = layoutPagesToTiptapDocument(pageLayouts);
    if (fromLayout) return fromLayout;
    const flattenedLines = pageLines.flatMap((lines, index) => (index === 0 ? lines : [{ text: '' }, ...lines]));
    return plainTextToTiptapDocument(flattenedLines);
  }
  if (extension === 'docx' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    return htmlToTiptapDocument(result.value);
  }
  if (extension === 'html' || extension === 'htm' || file.type === 'text/html') return htmlToTiptapDocument(await file.text());
  if (['txt', 'md'].includes(extension) || ['text/plain', 'text/markdown'].includes(file.type)) return plainTextToTiptapDocument(await file.text());
  throw new Error('Unsupported file. Choose PDF, DOCX, HTML, TXT, or Markdown. Legacy .doc and RTF files must first be saved in a supported format.');
}

// Bumped whenever the PDF converter changes what it builds. A template's id
// includes it, so re-importing a filing after a converter update creates a
// fresh template instead of returning the one built by the older parser;
// importing the same file twice with the same converter still reuses one.
const PDF_IMPORT_CONVERTER_VERSION = 4;

// Turns the importer's measurements of the source filing into the
// template's own settings: the body's line spacing, the running footer and
// header, and where (or whether) pages were numbered.
function templateDefaultsFromSourceLayout(sourceLayout, identifiedArtifacts) {
  const metadata = {};
  if (identifiedArtifacts?.lineNumbering) metadata.lineNumbering = { enabled: true };
  if (sourceLayout) {
    if (sourceLayout.footerText) metadata.footer = sourceLayout.footerText;
    if (sourceLayout.headerText) metadata.header = sourceLayout.headerText;
    const positions = { 'bottom-center': 'bottom-center', 'bottom-right': 'bottom-right', 'top-right': 'top-right' };
    metadata.pageNumbering = sourceLayout.pageNumbers?.length
      ? { enabled: true, ...(positions[sourceLayout.pageNumberPosition] ? { position: positions[sourceLayout.pageNumberPosition] } : {}) }
      : { enabled: false };
  }
  const textStyle = sourceLayout?.lineSpacing ? { lineHeight: String(sourceLayout.lineSpacing) } : {};
  if (!Object.keys(metadata).length && !Object.keys(textStyle).length) return null;
  return normalizeDraftDefaults({ textStyle, metadata });
}

async function importDocumentAsTemplate(file, { name = file.name.replace(/\.[^.]+$/, ''), source = 'local document', selectForDraft = false, overrideText, overrideDocument, identifiedArtifacts } = {}) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const importId = `pdf-import-v${PDF_IMPORT_CONVERTER_VERSION}-` + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const existing = (state.submissionTemplates || []).find(template => template.id === importId);
  if (existing) {
    if (selectForDraft) initializeDraft(existing);
    return existing;
  }
  let documentJson = await convertDocumentFile(file, { overrideText, overrideDocument });
  // The converter's measurements of the source page ride along on the
  // document but are not part of the editor schema.
  let sourceLayout = documentJson?.sourceLayout || null;
  const withoutLayout = (doc) => {
    if (!doc?.sourceLayout) return doc;
    const { sourceLayout: _ignored, ...rest } = doc;
    return rest;
  };
  // Every import path (PDF geometry, OCR text, DOCX, HTML, plain text)
  // gets the same section detection: each heading with the content it
  // governs, nested by its numbering.
  documentJson = nestDocumentSections(withoutLayout(documentJson));
  if (overrideDocument && selectForDraft) {
    // A reconstructed layout is a best-effort upgrade over plain extracted
    // text. If the editor schema rejects it, the filing's text is still good,
    // so import that rather than failing with a schema error the user can do
    // nothing about.
    try {
      ensureTiptapEditor(getSelectedSubmission())?.schema.nodeFromJSON(normalizeSubmissionTemplate(createConvertedTemplate({ name, document: documentJson, source })).document).check();
    } catch (error) {
      console.warn(`Reconstructed layout for ${file.name} was rejected by the editor schema (${error.message}); importing its plain text instead.`);
      documentJson = nestDocumentSections(withoutLayout(await convertDocumentFile(file, { overrideText })));
      sourceLayout = null;
      notify.warning({ title: 'Imported as plain text', description: `The original layout of ${file.name} could not be rebuilt, so its text was imported without caption and signature structure.` });
    }
  }
  const normalized = normalizeSubmissionTemplate(createConvertedTemplate({
    name,
    document: documentJson,
    source,
    description: `Converted from ${file.name}. Review inferred headings before use.`,
  }));
  normalized.id = importId;
  normalized.identifiedArtifacts = { ...(identifiedArtifacts || {}) };
  normalized.sourceLayout = sourceLayout;
  const defaults = templateDefaultsFromSourceLayout(sourceLayout, identifiedArtifacts);
  if (defaults) normalized.defaultConfigValues = defaults;
  if (selectForDraft) {
    const editor = ensureTiptapEditor(getSelectedSubmission());
    editor?.schema.nodeFromJSON(normalized.document).check();
  }
  const nextTemplates = [...(state.submissionTemplates || []), normalized];
  localStorage.setItem('submissionTemplates', JSON.stringify(nextTemplates));
  state.submissionTemplates = nextTemplates;
  renderTemplateList();
  if (selectForDraft) initializeDraft(normalized);
  notify.success({ title: 'Dynamic template created', description: `Converted ${file.name} into ${normalized.sequence.length} dynamic section${normalized.sequence.length === 1 ? '' : 's'}.` });
  return normalized;
}


function toggleSubmissionComplete(id) {
  const submission = state.submissions.find((s) => s.id === id);
  const wasComplete = submission?.completedAt;

  state.submissions = state.submissions.map((s) => {
    if (s.id !== id) return s;
    return {
      ...s,
      completedAt: s.completedAt ? null : new Date().toISOString(),
    };
  });
  scheduleSubmissionsSave();
  renderSubmissions();

  if (submission) {
    if (wasComplete) {
      notify.info({
        title: 'No longer marked ready',
        description: `"${submission.title}" reopened for further work.`,
      });
    } else {
      notify.success({
        title: 'Marked as ready',
        description: `"${submission.title}" is final and ready to file in a submission.`,
      });
    }
  }
}

function getSubmissionDate(submission) {
  if (!submission.date || typeof submission.date !== 'string') {
    return new Date(); // Return current date as fallback
  }
  const dateParts = submission.date.split('-').map((part) => Number(part));
  const [year, month, day] = dateParts;
  // Validate date components
  const validYear = Number.isFinite(year) && year >= 1900 && year <= 2100 ? year : new Date().getFullYear();
  const validMonth = Number.isFinite(month) && month >= 1 && month <= 12 ? month : 1;
  const validDay = Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
  const time = submission.time ? submission.time.split(':').map((part) => Number(part)) : [23, 59];
  const validHour = Number.isFinite(time[0]) && time[0] >= 0 && time[0] <= 23 ? time[0] : 0;
  const validMinute = Number.isFinite(time[1]) && time[1] >= 0 && time[1] <= 59 ? time[1] : 0;
  return new Date(validYear, validMonth - 1, validDay, validHour, validMinute);
}

function formatSubmissionDisplay(submission) {
  if (!submission.date) return 'No due date';
  const date = getSubmissionDate(submission);
  const dateText = date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeText = submission.time
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'All day';
  const typeText = submission.hard ? 'Hard deadline' : 'Soft deadline';
  return `${dateText} • ${timeText} • ${typeText}`;
}

function formatReviewTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSubmissionCompleted(submission) {
  return Boolean(submission.completedAt);
}

function isSubmissionOverdue(submission, now) {
  if (isSubmissionCompleted(submission) || !submission.date) return false;
  return getSubmissionDate(submission) < now;
}

// ============================================
// Timeline V2 Module - New Time-Mapped Timeline
// ============================================

/**
 * Timeline V2 State
 * Holds precomputed layout data, current time reference, and active node
 */
const timelineV2State = {
  // Current time reference - only updated on refresh or data changes
  now: new Date(),
  // Campaign creation date (start of timeline)
  campaignCreatedAt: null,
  // Precomputed timeline items with y-positions
  items: [],
  // Total content height
  contentHeight: 0,
  // Rendered range bounds
  renderedStart: null,
  renderedEnd: null,
  // Scrollable bounds
  scrollableEnd: null,
  // Pixels per millisecond (for date-to-position mapping)
  pxPerMs: 0,
  // Currently active/selected node ID
  activeNodeId: null,
  // Scroll state
  scrollTop: 0,
  rafPending: false,
  // Viewport height for virtualization
  viewportHeight: 0,
  // Overscan buffer in pixels
  overscanPx: 100,
};

/**
 * Constants for Timeline V2
 */
const TIMELINE_V2_CONSTANTS = {
  // Approximately 7 days visible in viewport
  DAYS_IN_VIEWPORT: 7,
  // Rendered range extends 7 days after latest deadline
  RENDERED_BUFFER_DAYS: 7,
  // Scrollable range extends 5 days after latest deadline
  SCROLLABLE_BUFFER_DAYS: 5,
  // Minimum node spacing in pixels
  MIN_NODE_SPACING: 60,
  // Node marker height
  NODE_HEIGHT: 28,
  // Base height per day in pixels (adjusted to fit 7 days)
  PX_PER_DAY: 80,
};

/**
 * Get the campaign creation date from the selected campaign
 */
function getTimelineV2CampaignStart() {
  const campaign = getSelectedCampaign();
  if (campaign && campaign.created_at) {
    const date = new Date(campaign.created_at);
    if (!Number.isNaN(date.getTime())) {
      return date;
    }
  }
  // Fallback: use earliest deadline or submission for the selected campaign, or now
  const allItems = [
    ...state.deadlines.filter((d) => d.campaign_id === state.selectedCampaignId),
    ...state.submissions.filter((s) => !s.campaign_id || s.campaign_id === state.selectedCampaignId),
  ];
  if (allItems.length === 0) {
    return new Date();
  }
  const earliest = allItems.reduce((min, item) => {
    const date = item.date ? new Date(item.date) : new Date();
    const created = item.createdAt ? new Date(item.createdAt) : date;
    const itemStart = created < date ? created : date;
    return itemStart < min ? itemStart : min;
  }, new Date());
  return earliest;
}

/**
 * Get the latest deadline date from all items in the selected campaign
 */
function getTimelineV2LatestDeadline() {
  const allItems = [
    ...state.deadlines.filter((d) => d.campaign_id === state.selectedCampaignId),
    ...state.submissions.filter((s) => !s.campaign_id || s.campaign_id === state.selectedCampaignId),
  ];
  if (allItems.length === 0) {
    return new Date();
  }
  return allItems.reduce((max, item) => {
    const date = getDeadlineDate(item);
    return date > max ? date : max;
  }, new Date(0));
}

/**
 * Compute rendered and scrollable bounds
 */
function computeTimelineV2Bounds() {
  const campaignStart = getTimelineV2CampaignStart();
  const latestDeadline = getTimelineV2LatestDeadline();
  const now = timelineV2State.now;

  // Rendered range: campaign start to (latest deadline + 7 days)
  const renderedEnd = new Date(latestDeadline.getTime());
  renderedEnd.setDate(renderedEnd.getDate() + TIMELINE_V2_CONSTANTS.RENDERED_BUFFER_DAYS);

  // Scrollable range: can scroll up to (latest deadline + 5 days)
  const scrollableEnd = new Date(latestDeadline.getTime());
  scrollableEnd.setDate(scrollableEnd.getDate() + TIMELINE_V2_CONSTANTS.SCROLLABLE_BUFFER_DAYS);

  // Ensure rendered end is at least at scrollable end
  if (renderedEnd < scrollableEnd) {
    renderedEnd.setTime(scrollableEnd.getTime());
  }

  // Ensure today is within bounds
  if (renderedEnd < now) {
    renderedEnd.setTime(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  }

  return {
    renderedStart: campaignStart,
    renderedEnd,
    scrollableEnd,
  };
}

/**
 * Get submission status for timeline display
 * Returns: 'completed' | 'progress' | 'notstarted'
 */
function getTimelineV2SubmissionStatus(submission, now) {
  // Completed: has completedAt timestamp
  if (submission.completedAt) {
    return 'completed';
  }

  // In progress: has draft content or is in draft/review status with work started
  const hasContent = hasMeaningfulDraftContent(submission);
  const isInReview = submission.status === 'review';
  const isDraft = submission.status === 'draft';

  if (hasContent || isInReview || (isDraft && submission.packetItems && submission.packetItems.length > 0)) {
    return 'progress';
  }

  // Not started (or overdue if past deadline)
  return 'notstarted';
}

/**
 * Get deadline time status (past/present vs future)
 * Returns: 'past' | 'future'
 */
function getTimelineV2DeadlineTimeStatus(deadline, now) {
  const deadlineDate = getDeadlineDate(deadline);
  return deadlineDate <= now ? 'past' : 'future';
}

/**
 * Build timeline items array with computed positions
 */
function buildTimelineV2Items() {
  const now = timelineV2State.now;

  // Check if a campaign is selected
  if (!state.selectedCampaignId) {
    // Return empty timeline if no campaign selected
    timelineV2State.items = [];
    timelineV2State.contentHeight = 500;
    timelineV2State.renderedStart = new Date();
    timelineV2State.renderedEnd = new Date();
    timelineV2State.scrollableEnd = new Date();
    timelineV2State.campaignCreatedAt = new Date();
    timelineV2State.pxPerMs = 0;
    return [];
  }

  const bounds = computeTimelineV2Bounds();

  timelineV2State.renderedStart = bounds.renderedStart;
  timelineV2State.renderedEnd = bounds.renderedEnd;
  timelineV2State.scrollableEnd = bounds.scrollableEnd;
  timelineV2State.campaignCreatedAt = bounds.renderedStart;

  // Calculate total duration and px per ms
  const totalDuration = bounds.renderedEnd.getTime() - bounds.renderedStart.getTime();
  const totalDays = totalDuration / (24 * 60 * 60 * 1000);

  // Calculate content height based on viewport or minimum
  const viewportHeight = timelineV2Viewport ? timelineV2Viewport.clientHeight : 500;
  timelineV2State.viewportHeight = viewportHeight;

  // Scale so ~7 days fits in viewport
  const daysInViewport = TIMELINE_V2_CONSTANTS.DAYS_IN_VIEWPORT;
  const pxPerDay = viewportHeight / daysInViewport;
  const contentHeight = Math.max(totalDays * pxPerDay, viewportHeight);

  timelineV2State.pxPerMs = contentHeight / totalDuration;
  timelineV2State.contentHeight = contentHeight;

  // Collect all items
  const items = [];

  // Add campaign start marker
  items.push({
    id: 'campaign-start',
    type: 'campaign-start',
    title: 'Campaign Created',
    date: bounds.renderedStart,
    dateStr: formatDeadlineDisplay({ date: bounds.renderedStart.toISOString().split('T')[0], time: '' }),
  });

  // Add deadlines (non-submission) for the selected campaign only
  state.deadlines
    .filter((d) => d.campaign_id === state.selectedCampaignId)
    .filter((d) => !d.name || !d.name.startsWith('Submission: '))
    .forEach((deadline) => {
      const date = getDeadlineDate(deadline);
      const timeStatus = getTimelineV2DeadlineTimeStatus(deadline, now);
      items.push({
        id: deadline.id,
        type: 'deadline',
        subtype: timeStatus,
        title: deadline.name,
        date,
        dateStr: formatDeadlineDisplay(deadline),
        description: deadline.description,
        hard: deadline.hard,
        critical: deadline.critical,
        completed: isDeadlineCompleted(deadline),
        raw: deadline,
      });
    });

  // Submissions' filing deadlines and dated follow-up actions
  filingScheduleEntries(state.filings, state.selectedCampaignId).forEach((entry) => {
    const pseudo = { date: entry.date, time: entry.time, completedAt: entry.completed ? 'done' : null, critical: 7, hard: entry.hard };
    items.push({
      id: entry.id,
      type: 'deadline',
      subtype: getTimelineV2DeadlineTimeStatus(pseudo, now),
      title: entry.title,
      date: getDeadlineDate(pseudo),
      dateStr: formatDeadlineDisplay(pseudo),
      description: 'Submission',
      hard: entry.hard,
      critical: 7,
      completed: entry.completed,
      raw: pseudo,
    });
  });

  // Add documents with a due date, for the selected campaign only
  state.submissions
    .filter((s) => !s.campaign_id || s.campaign_id === state.selectedCampaignId)
    .filter((s) => s.date)
    .forEach((submission) => {
      const date = getSubmissionDate(submission);
      const status = getTimelineV2SubmissionStatus(submission, now);
      items.push({
        id: submission.id,
        type: 'submission',
        subtype: status,
        title: submission.title,
        date,
        dateStr: formatSubmissionDisplay(submission),
        description: submission.description,
        hard: submission.hard,
        status: submission.status,
        completed: Boolean(submission.completedAt),
        overdue: isSubmissionOverdue(submission, now),
        raw: submission,
      });
    });

  // Sort by date
  items.sort((a, b) => a.date.getTime() - b.date.getTime());

  // Compute y-positions
  const startTime = bounds.renderedStart.getTime();
  items.forEach((item) => {
    const elapsed = item.date.getTime() - startTime;
    item.y = elapsed * timelineV2State.pxPerMs;
  });

  timelineV2State.items = items;
  return items;
}

/**
 * Convert date to y-position in pixels
 */
function dateToTimelineV2Position(date) {
  if (!timelineV2State.renderedStart || !timelineV2State.pxPerMs) {
    return 0;
  }
  const elapsed = date.getTime() - timelineV2State.renderedStart.getTime();
  return elapsed * timelineV2State.pxPerMs;
}

/**
 * Get the SVG icon for a node based on its type and status
 */
function getTimelineV2NodeIcon(item) {
  if (item.type === 'submission') {
    switch (item.subtype) {
      case 'completed':
        // Green tick
        return `<svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M11.5 4L5.5 10L2.5 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>`;
      case 'progress':
        // Orange ellipsis
        return `<svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <circle cx="3" cy="7" r="1.5" fill="currentColor"/>
          <circle cx="7" cy="7" r="1.5" fill="currentColor"/>
          <circle cx="11" cy="7" r="1.5" fill="currentColor"/>
        </svg>`;
      case 'notstarted':
      default:
        // Red cross
        return `<svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <path d="M10 4L4 10M4 4l6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>`;
    }
  }
  // Deadline and campaign-start use CSS pseudo-elements for dot
  return '';
}

/**
 * Get CSS class for a node based on its type and status
 */
function getTimelineV2NodeClass(item) {
  if (item.type === 'campaign-start') {
    return 'timeline-v2__node--campaign-start';
  }
  if (item.type === 'submission') {
    return `timeline-v2__node--submission-${item.subtype}`;
  }
  if (item.type === 'deadline') {
    return `timeline-v2__node--deadline-${item.subtype}`;
  }
  return '';
}

/**
 * Create a DOM element for a timeline node
 */
function createTimelineV2Node(item) {
  const node = document.createElement('div');
  node.className = `timeline-v2__node ${getTimelineV2NodeClass(item)}`;
  node.dataset.id = item.id;
  node.style.top = `${item.y}px`;

  const marker = document.createElement('div');
  marker.className = 'timeline-v2__node-marker';
  marker.innerHTML = getTimelineV2NodeIcon(item);
  node.appendChild(marker);

  // Detail card to the right
  const detail = document.createElement('div');
  detail.className = 'timeline-v2__node-detail';
  detail.innerHTML = `
    <h5>${escapeHtml(item.title)}</h5>
    <p class="meta">${escapeHtml(item.dateStr)}</p>
  `;
  node.appendChild(detail);

  return node;
}

/**
 * Render visible nodes based on current scroll position (virtualization)
 */
function renderTimelineV2VisibleNodes() {
  if (!timelineV2Nodes || !timelineV2Viewport) return;

  const scrollTop = timelineV2State.scrollTop;
  const viewportHeight = timelineV2State.viewportHeight;
  const overscan = timelineV2State.overscanPx;

  // Visible range with overscan
  const visibleTop = scrollTop - overscan;
  const visibleBottom = scrollTop + viewportHeight + overscan;

  // Find items in visible range
  const visibleItems = timelineV2State.items.filter((item) => {
    const itemTop = item.y - TIMELINE_V2_CONSTANTS.NODE_HEIGHT / 2;
    const itemBottom = item.y + TIMELINE_V2_CONSTANTS.NODE_HEIGHT / 2;
    return itemBottom >= visibleTop && itemTop <= visibleBottom;
  });

  // Get currently rendered node IDs
  const renderedIds = new Set();
  timelineV2Nodes.querySelectorAll('.timeline-v2__node').forEach((node) => {
    renderedIds.add(node.dataset.id);
  });

  // IDs that should be visible
  const visibleIds = new Set(visibleItems.map((item) => item.id));

  // Remove nodes that are no longer visible
  timelineV2Nodes.querySelectorAll('.timeline-v2__node').forEach((node) => {
    if (!visibleIds.has(node.dataset.id)) {
      node.remove();
    }
  });

  // Add nodes that are now visible but not rendered
  visibleItems.forEach((item) => {
    if (!renderedIds.has(item.id)) {
      const node = createTimelineV2Node(item);
      // Mark as active if it's the active node
      if (timelineV2State.activeNodeId === item.id) {
        node.classList.add('is-active');
      }
      timelineV2Nodes.appendChild(node);
    }
  });
}

/**
 * Update progress overlay based on current time
 */
function updateTimelineV2Progress() {
  if (!timelineV2Progress || !timelineV2State.renderedStart) return;

  const now = timelineV2State.now;
  const progressY = dateToTimelineV2Position(now);
  const contentHeight = timelineV2State.contentHeight;

  // Clamp progress to content bounds
  const clampedY = Math.max(0, Math.min(progressY, contentHeight));
  timelineV2Progress.style.height = `${clampedY}px`;
}

/**
 * Update the range label
 */
function updateTimelineV2RangeLabel() {
  if (!timelineV2Range) return;
  const events = timelineV2State.items.filter((item) => item.type !== 'campaign-start').length;
  const start = timelineV2State.renderedStart;
  const end = timelineV2State.renderedEnd;
  if (!start || !end) {
    timelineV2Range.textContent = '';
    return;
  }
  timelineV2Range.textContent = `${formatShortDate(start)} – ${formatShortDate(end)} · ${pluralize(events, 'item')}`;
}

/**
 * Update custom scrollbar thumb position
 */
function updateTimelineV2Scrollbar() {
  if (!timelineV2ScrollbarThumb || !timelineV2Viewport) return;

  const viewport = timelineV2Viewport;
  const content = timelineV2State.contentHeight;
  const scrollTop = timelineV2State.scrollTop;
  const viewportHeight = viewport.clientHeight;

  if (content <= viewportHeight) {
    timelineV2ScrollbarThumb.style.display = 'none';
    return;
  }

  timelineV2ScrollbarThumb.style.display = 'block';

  // Calculate thumb size and position
  const thumbHeight = Math.max(30, (viewportHeight / content) * (viewport.parentElement.clientHeight - 88));
  const maxScroll = content - viewportHeight;
  const scrollPercent = maxScroll > 0 ? scrollTop / maxScroll : 0;
  const trackHeight = viewport.parentElement.clientHeight - 88 - thumbHeight;
  const thumbTop = scrollPercent * trackHeight;

  timelineV2ScrollbarThumb.style.height = `${thumbHeight}px`;
  timelineV2ScrollbarThumb.style.top = `${thumbTop}px`;
}

/**
 * Handle scroll with RAF throttling
 */
function handleTimelineV2Scroll() {
  if (!timelineV2Viewport) return;

  timelineV2State.scrollTop = timelineV2Viewport.scrollTop;

  if (timelineV2State.rafPending) return;
  timelineV2State.rafPending = true;

  requestAnimationFrame(() => {
    renderTimelineV2VisibleNodes();
    updateTimelineV2Scrollbar();
    timelineV2State.rafPending = false;
  });
}

/**
 * Scroll to a specific date
 */
function scrollTimelineV2ToDate(date, animate = true) {
  if (!timelineV2Viewport) return;

  const y = dateToTimelineV2Position(date);
  const viewportHeight = timelineV2State.viewportHeight;
  // Center the date in the viewport
  const scrollTop = y - viewportHeight / 3;

  // Clamp to scrollable bounds
  const maxScroll = timelineV2State.contentHeight - viewportHeight;
  const clampedScroll = Math.max(0, Math.min(scrollTop, maxScroll));

  timelineV2Viewport.scrollTo({
    top: clampedScroll,
    behavior: animate ? 'smooth' : 'instant',
  });
}

/**
 * Jump to start of timeline
 */
function jumpTimelineV2ToStart() {
  if (!timelineV2Viewport) return;
  timelineV2Viewport.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * Jump to end of timeline
 */
function jumpTimelineV2ToEnd() {
  if (!timelineV2Viewport) return;
  const maxScroll = timelineV2State.contentHeight - timelineV2State.viewportHeight;
  timelineV2Viewport.scrollTo({ top: Math.max(0, maxScroll), behavior: 'smooth' });
}

/**
 * Scroll to today (without refreshing)
 */
function scrollTimelineV2ToToday() {
  scrollTimelineV2ToDate(timelineV2State.now);
}

/**
 * Refresh timeline - recompute time reference and update everything
 */
function refreshTimelineV2() {
  // Update time reference
  timelineV2State.now = new Date();

  // Rebuild items with new positions
  buildTimelineV2Items();

  // Update content height
  if (timelineV2Content) {
    timelineV2Content.style.height = `${timelineV2State.contentHeight}px`;
  }

  // Update progress overlay
  updateTimelineV2Progress();

  // Update range label
  updateTimelineV2RangeLabel();

  // Re-render visible nodes
  if (timelineV2Nodes) {
    timelineV2Nodes.innerHTML = '';
  }
  renderTimelineV2VisibleNodes();

  // Update scrollbar
  updateTimelineV2Scrollbar();

  // Show/hide empty state
  if (timelineV2Empty) {
    const hasItems = timelineV2State.items.filter((i) => i.type !== 'campaign-start').length > 0;
    timelineV2Empty.classList.toggle('hidden', hasItems);
  }
}

/**
 * Show label card for a node
 */
function showTimelineV2LabelCard(itemId, nodeElement) {
  if (!timelineV2LabelCard || !timelineV2LabelTitle || !timelineV2LabelDate || !timelineV2LabelMeta) return;

  const item = timelineV2State.items.find((i) => i.id === itemId);
  if (!item) return;

  // Update content
  timelineV2LabelTitle.textContent = item.title;
  timelineV2LabelDate.textContent = item.dateStr;

  // Build meta content
  let metaHtml = '';

  if (item.description) {
    metaHtml += `<p>${escapeHtml(item.description)}</p>`;
  }

  // Tags
  const tags = [];
  if (item.type === 'submission') {
    tags.push('<span class="tag tag--submission">Document</span>');
    if (item.completed) {
      tags.push('<span class="tag tag--completed">Ready</span>');
    } else if (item.overdue) {
      tags.push('<span class="tag tag--overdue">Overdue</span>');
    }
  } else if (item.type === 'deadline') {
    tags.push('<span class="tag tag--deadline">Deadline</span>');
    if (item.hard) {
      tags.push('<span class="tag tag--hard">Hard deadline</span>');
    }
    if (item.completed) {
      tags.push('<span class="tag tag--completed">Completed</span>');
    }
  }

  if (tags.length > 0) {
    metaHtml += `<div>${tags.join('')}</div>`;
  }

  timelineV2LabelMeta.innerHTML = metaHtml;

  // Position the card near the node
  const nodeRect = nodeElement.getBoundingClientRect();
  const cardWidth = 280; // max-width from CSS

  // Position to the right of the node, or left if not enough space
  let left = nodeRect.right + 12;
  if (left + cardWidth > window.innerWidth - 20) {
    left = nodeRect.left - cardWidth - 12;
  }

  // Vertically center on the node
  let top = nodeRect.top + nodeRect.height / 2 - 50;
  // Keep within viewport
  top = Math.max(20, Math.min(top, window.innerHeight - 200));

  timelineV2LabelCard.style.left = `${left}px`;
  timelineV2LabelCard.style.top = `${top}px`;
  timelineV2LabelCard.classList.remove('hidden');

  // Mark node as active
  timelineV2State.activeNodeId = itemId;
  nodeElement.classList.add('is-active');
}

/**
 * Hide label card
 */
function hideTimelineV2LabelCard() {
  if (timelineV2LabelCard) {
    timelineV2LabelCard.classList.add('hidden');
  }

  // Remove active state from all nodes
  if (timelineV2Nodes) {
    timelineV2Nodes.querySelectorAll('.timeline-v2__node.is-active').forEach((node) => {
      node.classList.remove('is-active');
    });
  }

  timelineV2State.activeNodeId = null;
}

/**
 * Handle node click/tap
 */
function handleTimelineV2NodeClick(event) {
  const node = event.target.closest('.timeline-v2__node');
  if (!node) {
    // Clicked outside nodes - hide label card
    hideTimelineV2LabelCard();
    return;
  }

  const itemId = node.dataset.id;

  // Toggle: if clicking the active node, close the card
  if (timelineV2State.activeNodeId === itemId) {
    hideTimelineV2LabelCard();
    return;
  }

  // Show label card for this node
  showTimelineV2LabelCard(itemId, node);
}

/**
 * Set up Timeline V2 event listeners
 */
function setupTimelineV2() {
  // Today button
  if (timelineV2Today) {
    timelineV2Today.addEventListener('click', scrollTimelineV2ToToday);
  }

  // Jump buttons
  if (timelineV2JumpStart) {
    timelineV2JumpStart.addEventListener('click', jumpTimelineV2ToStart);
  }
  if (timelineV2JumpEnd) {
    timelineV2JumpEnd.addEventListener('click', jumpTimelineV2ToEnd);
  }

  // Scroll handling
  if (timelineV2Viewport) {
    timelineV2Viewport.addEventListener('scroll', handleTimelineV2Scroll, { passive: true });
  }

  // Node click handling (event delegation)
  if (timelineV2Nodes) {
    timelineV2Nodes.addEventListener('click', handleTimelineV2NodeClick);
  }

  // Label card close button
  if (timelineV2LabelClose) {
    timelineV2LabelClose.addEventListener('click', hideTimelineV2LabelCard);
  }

  // Click outside label card to close
  document.addEventListener('click', (event) => {
    if (timelineV2LabelCard && !timelineV2LabelCard.classList.contains('hidden')) {
      const isLabelCard = event.target.closest('.timeline-v2__label-card');
      const isNode = event.target.closest('.timeline-v2__node');
      if (!isLabelCard && !isNode) {
        hideTimelineV2LabelCard();
      }
    }
  });

  // Resize handling
  let resizeTimeout;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
      if (state.scheduleView === 'timeline') {
        refreshTimelineV2();
      }
    }, 250);
  });
}

/**
 * Initial render of Timeline V2
 */
function renderTimelineV2() {
  if (!timelineV2Viewport || !timelineV2Content || !timelineV2Nodes) {
    return;
  }

  // Build items and compute layout
  buildTimelineV2Items();

  // Set content height
  timelineV2Content.style.height = `${timelineV2State.contentHeight}px`;

  // Update progress overlay
  updateTimelineV2Progress();

  // Update range label
  updateTimelineV2RangeLabel();

  // Clear and render nodes
  timelineV2Nodes.innerHTML = '';
  timelineV2State.scrollTop = timelineV2Viewport.scrollTop;
  renderTimelineV2VisibleNodes();

  // Update scrollbar
  updateTimelineV2Scrollbar();

  // Show/hide empty state
  if (timelineV2Empty) {
    const hasItems = timelineV2State.items.filter((i) => i.type !== 'campaign-start').length > 0;
    timelineV2Empty.classList.toggle('hidden', hasItems);
  }

  // Hide label card
  hideTimelineV2LabelCard();
}

// End of Timeline V2 Module

function formatDeadlineDisplay(deadline) {
  const date = getDeadlineDate(deadline);
  const dateText = date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeText = deadline.time ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'All day';
  return `${dateText} • ${timeText}`;
}

async function removeImport(importId) {
  try {
    const importEntry = state.imports.find((i) => i.importedAt === importId);
    if (!importEntry) {
      notify.error({ title: 'Import not found' });
      return;
    }

    // Get records that were part of this import batch
    // We identify them by matching the import timestamp in their ID prefix
    const store = importEntry.type;
    let recordsToDelete = [];

    if (store === 'campaigns') {
      recordsToDelete = state.campaigns.filter((r) => r.importBatchId === importId);
    } else if (store === 'participantFilings') {
      recordsToDelete = state.participantFilings.filter((r) => r.importBatchId === importId);
    } else if (store === 'joinFormResponses') {
      recordsToDelete = state.joinFormResponses.filter((r) => r.importBatchId === importId);
    } else if (store === 'campaignSubmissions') {
      recordsToDelete = state.campaignSubmissions.filter((r) => r.importBatchId === importId);
    }

    // Delete the records from the database
    if (recordsToDelete.length > 0) {
      await db.deleteRecords(store, recordsToDelete.map((r) => r.id));
    }

    // Delete the import entry itself
    await db.deleteRecords('imports', [importId]);

    await refreshData();
    if (store === 'participantFilings') {
      await syncParticipantFieldSchemas([...new Set(recordsToDelete.map((record) => record.campaign_id))]);
    }
    dataChanged();

    notify.success({
      title: 'Import removed',
      description: `Removed ${recordsToDelete.length} records from "${importEntry.filename}".`,
    });
  } catch (error) {
    console.error('Failed to remove import:', error);
    notify.error({
      title: 'Failed to remove import',
      description: error.message || 'An unexpected error occurred.',
    });
  }
}

async function readFile(entry) {
  try {
    const text = await entry.file.text();
    const parsed = parseCSV(text);
    entry.headers = parsed.headers;
    entry.rows = parsed.rows;
    if (!entry.type) {
      entry.type = detectDataType(parsed.headers);
      entry.detectedType = Boolean(entry.type);
    }
  } catch (error) {
    console.error('Could not read file', error);
    notify.error({ title: `Couldn’t read ${entry.file.name}`, description: 'Check that it is a plain-text CSV file.' });
    state.files = state.files.filter((file) => file.id !== entry.id);
    invalidate();
    return;
  }
  entry.uploadStatus = 'done';
  entry.progress = 100;
  validateEntry(entry);
  invalidate();
}

function validateEntry(entry) {
  if (!entry.type) {
    entry.errors = [];
    return;
  }
  const required = DATA_TYPES[entry.type].required;
  const headers = entry.headers.map((header) => header.toLowerCase());
  entry.errors = required.filter((field) => !headers.includes(field.toLowerCase()));
}

async function importEntry(entryId) {
  const entry = state.files.find((file) => file.id === entryId);
  if (!entry) {
    notify.error({ title: 'Import error', description: 'File not found.' });
    return;
  }
  if (!entry.type) {
    notify.warning({
      title: 'No data type selected',
      description: 'Please select a data type for this file before importing.',
    });
    return;
  }
  if (entry.errors.length > 0) {
    notify.error({
      title: 'Cannot import: missing columns',
      description: `Missing required columns: ${entry.errors.slice(0, 3).join(', ')}${entry.errors.length > 3 ? '...' : ''}`,
    });
    return;
  }

  // Validate that we have actual data rows to import
  if (!entry.rows || entry.rows.length === 0) {
    notify.error({
      title: 'Cannot import: no data',
      description: 'The CSV file contains headers but no data rows.',
    });
    return;
  }

  try {
    const importBatchId = new Date().toISOString();

    // Use selected campaign for non-campaign data types
    const targetCampaignId = entry.type !== 'campaigns' ? entry.selectedCampaignId : null;

    const records = [];
    const chunkSize = 250;
    for (let start = 0; start < entry.rows.length; start += chunkSize) {
      const slice = entry.rows.slice(start, start + chunkSize);
      slice.forEach((row, index) => {
        const record = normalizeRow(entry, row, start + index);
        record.importBatchId = importBatchId;
        // Override campaign_id if a target campaign was selected
        if (targetCampaignId) {
          record.campaign_id = targetCampaignId;
        }
        records.push(record);
      });
      if (start + chunkSize < entry.rows.length) {
        await yieldToMainThread();
      }
    }

    // Check for ID collisions before importing
    const existingRecords = await db.getAll(entry.type);
    const existingIds = new Set(existingRecords.map((r) => r.id));
    const collidingIds = records.filter((r) => existingIds.has(r.id)).map((r) => r.id);

    const duplicateIncomingIds = findDuplicateIds(records);

    if (duplicateIncomingIds.length > 0) {
      notify.error({
        title: 'Import blocked: duplicate IDs in file',
        description: `${duplicateIncomingIds.length} ID(s) occur more than once in this CSV. Each row must have a unique ID.`,
      });
      return;
    }

    if (collidingIds.length > 0) {
      notify.error({
        title: 'Import blocked: ID collision detected',
        description: `${collidingIds.length} record(s) have IDs that already exist. Delete or rename conflicting records first.`,
      });
      return;
    }

    // Validate row data before importing
    const invalidRows = [];
    records.forEach((record, idx) => {
      const requiredFields = DATA_TYPES[entry.type].required;
      const missingFields = requiredFields.filter(
        (field) => !record[field] || String(record[field]).trim() === '',
      );
      if (missingFields.length > 0) {
        invalidRows.push({ row: idx + 2, missing: missingFields }); // +2 for header row and 0-index
      }
    });

    if (invalidRows.length > 0) {
      const previewRows = invalidRows.slice(0, 3);
      const description = previewRows
        .map((r) => `Row ${r.row}: missing ${r.missing.slice(0, 2).join(', ')}`)
        .join('; ');
      notify.error({
        title: `Import failed: ${invalidRows.length} invalid row(s)`,
        description: description + (invalidRows.length > 3 ? '...' : ''),
      });
      return;
    }

    await db.addRecords(entry.type, records);

    // Verify records were actually imported
    const verifyRecords = await db.getAll(entry.type);
    const importedIds = new Set(records.map((r) => r.id));
    const actuallyImported = verifyRecords.filter((r) => importedIds.has(r.id));

    if (actuallyImported.length !== records.length) {
      notify.warning({
        title: 'Partial import',
        description: `Only ${actuallyImported.length} of ${records.length} records were imported. Check console for details.`,
      });
      console.warn('Import verification failed:', {
        expected: records.length,
        actual: actuallyImported.length,
      });
    }

    // Determine campaignId for the import entry
    let campaignId = null;
    if (entry.type === 'campaigns' && records.length > 0) {
      campaignId = records[0].id;
    } else if (targetCampaignId) {
      campaignId = targetCampaignId;
    } else if (records.length > 0 && records[0].campaign_id) {
      campaignId = records[0].campaign_id;
    }

    await db.addImport({
      filename: entry.file.name,
      type: entry.type,
      typeLabel: DATA_TYPES[entry.type].label,
      count: actuallyImported.length,
      importedAt: importBatchId,
      campaignId: campaignId,
    });
    state.files = state.files.filter((file) => file.id !== entryId);
    await refreshData();
    // Columns beyond the standard ones are typed once per campaign and kept.
    const recognised = entry.type === 'participantFilings'
      ? await syncParticipantFieldSchemas([...new Set(records.map((record) => record.campaign_id))])
      : [];
    dataChanged();
    notify.success({
      title: 'Import successful',
      description: `${actuallyImported.length} ${DATA_TYPES[entry.type].label.toLowerCase()} imported.${describeRecognisedFields(recognised)}`,
    });
  } catch (error) {
    console.error('Import failed:', error);
    notify.error({
      title: 'Import failed',
      description: error.message || 'An unexpected error occurred.',
    });
  }
}

async function importAssets(files) {
  try {
    const campaignId = state.selectedCampaignId;
    if (!campaignId) {
      notify.info({
        title: 'No campaign selected',
        description: 'Please select a campaign before uploading assets.',
      });
      return;
    }
    const participants = state.participantFilings.filter(
      (item) => item.campaign_id === state.selectedCampaignId,
    );
    const assets = files.map((file) => {
      const { prefix, title } = parseAssetFilename(file.name);
      const participant = findParticipantForPrefix(prefix, participants);
      return {
        id: crypto.randomUUID(),
        filename: file.name,
        title: formatAssetTitle(title),
        size: file.size,
        type: file.type || 'unknown',
        uploadedAt: new Date().toISOString(),
        campaign_id: campaignId,
        participant_id: participant?.id || null,
        file,
      };
    });
    await db.addRecords('assets', assets);
    await refreshData();
    dataChanged();
    const matched = assets.filter((asset) => asset.participant_id).length;
    notify.success({
      title: `${pluralize(assets.length, 'file')} uploaded`,
      description: matched === assets.length
        ? 'Each file was filed with its participant.'
        : `${matched} filed with participants; ${assets.length - matched} kept as campaign files.`,
    });
  } catch (error) {
    console.error('Failed to import assets.', error);
    notify.error({
      title: 'Upload failed',
      description: error.message || 'Failed to upload assets.',
    });
  }
}

async function importSampleData() {
  try {
    const sampleFiles = [
      {
        type: 'campaigns',
        filename: 'sample-campaigns.csv',
        url: 'templates/sample-campaigns.csv',
      },
      {
        type: 'participantFilings',
        filename: 'sample-participants.csv',
        url: 'templates/sample-participants.csv',
      },
    ];
    const batches = await Promise.all(sampleFiles.map(async ({ type, filename, url }) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`);
      const entry = { type, ...parseCSV(await response.text()) };
      validateEntry(entry);
      if (entry.errors.length) throw new Error(`Sample data missing columns: ${entry.errors.join(', ')}`);
      if (!entry.rows.length) throw new Error(`No sample records in ${filename}.`);

      return {
        type,
        filename,
        typeLabel: `${DATA_TYPES[type].label} (sample data)`,
        records: entry.rows.map((row, index) => normalizeRow(entry, row, index)),
      };
    }));
    const { campaigns: campaignCount, participantFilings: participantCount } = await db.addMissingSampleData(batches);
    await refreshData();
    await syncParticipantFieldSchemas();
    dataChanged();

    notify.success({
      title: campaignCount || participantCount ? 'Sample data loaded' : 'Sample data is already loaded',
      description: campaignCount || participantCount
        ? `Added ${pluralize(campaignCount, 'sample campaign')} and ${pluralize(participantCount, 'fictional participant')}.`
        : 'All sample campaigns and participants are on this device.',
    });
  } catch (error) {
    console.error('Failed to import sample data.', error);
    notify.error({
      title: 'Failed to load sample data',
      description: error.message || 'An unexpected error occurred.',
    });
  }
}

async function removeSampleData() {
  try {
    const [campaigns, participantFilings, joinFormResponses, campaignSubmissions, imports] =
      await Promise.all([
        db.getAll('campaigns'),
        db.getAll('participantFilings'),
        db.getAll('joinFormResponses'),
        db.getAll('campaignSubmissions'),
        db.getImports(),
      ]);
    const samplePrefix = 'sample-';
    const sampleCampaignIds = campaigns
      .filter((record) => String(record.id || '').startsWith(samplePrefix))
      .map((record) => record.id);
    const sampleParticipantIds = participantFilings
      .filter((record) => String(record.id || '').startsWith(samplePrefix))
      .map((record) => record.id);
    const sampleJoinIds = joinFormResponses
      .filter((record) => String(record.id || '').startsWith(samplePrefix))
      .map((record) => record.id);
    const sampleSubmissionIds = campaignSubmissions
      .filter((record) => String(record.id || '').startsWith(samplePrefix))
      .map((record) => record.id);
    const sampleImportIds = imports
      .filter((record) => String(record.filename || '').startsWith('sample-'))
      .map((record) => record.importedAt);

    const totalToRemove =
      sampleCampaignIds.length +
      sampleParticipantIds.length +
      sampleJoinIds.length +
      sampleSubmissionIds.length;

    if (totalToRemove === 0) {
      notify.info({
        title: 'No sample data found',
        description: 'There is no sample data to remove.',
      });
      return;
    }

    await Promise.all([
      db.deleteRecords('campaigns', sampleCampaignIds),
      db.deleteRecords('participantFilings', sampleParticipantIds),
      db.deleteRecords('joinFormResponses', sampleJoinIds),
      db.deleteRecords('campaignSubmissions', sampleSubmissionIds),
      db.deleteRecords('imports', sampleImportIds),
    ]);
    const removedSelected = sampleCampaignIds.includes(state.selectedCampaignId);
    if (removedSelected) {
      state.selectedCampaignId = null;
      state.selectedParticipantId = null;
      state.selectedRecord = null;
    }
    await refreshData();
    renderSubmissions();
    dataChanged();
    if (removedSelected || sampleCampaignIds.includes(ui.route().campaignId)) {
      ui.navigate({ name: 'campaigns' }, { replace: true });
    }
    notify.success({
      title: 'Sample data removed',
      description: `Removed ${sampleCampaignIds.length} campaigns and ${sampleParticipantIds.length} participants.`,
    });
  } catch (error) {
    console.error('Failed to remove sample data.', error);
    notify.error({
      title: 'Failed to remove sample data',
      description: error.message || 'An unexpected error occurred.',
    });
  }
}

/**
 * Normalizes a CSV row into a record object.
 * - Generates ID if missing or empty
 * - Auto-fills created_at if missing
 * - Sets campaign_id to 'unassigned' for non-campaign types if missing
 * - Removes deprecated fields (owner_id, user_id, participant_id, consent, similarity_score)
 */
function normalizeRow(entry, row, index) {
  const record = {};
  const deprecatedFields = ['owner_id', 'user_id', 'participant_id', 'consent', 'similarity_score'];

  entry.headers.forEach((header, idx) => {
    const fieldName = header.trim().toLowerCase();
    // Skip deprecated fields
    if (deprecatedFields.includes(fieldName)) {
      return;
    }
    record[header.trim()] = row[idx] ?? '';
  });

  // Generate ID if missing or empty
  if (!record.id || String(record.id).trim() === '') {
    record.id = `${entry.type}-${index}-${crypto.randomUUID()}`;
  }

  // Auto-fill created_at if missing
  if (!record.created_at || String(record.created_at).trim() === '') {
    record.created_at = new Date().toISOString();
  }

  // Set campaign_id for non-campaign types if missing
  if (!record.campaign_id && entry.type !== 'campaigns') {
    record.campaign_id = 'unassigned';
  }

  return record;
}

async function refreshData() {
  const [campaigns, participantFilings, joinFormResponses, campaignSubmissions, assets, imports] =
    await Promise.all([
      db.getAll('campaigns'),
      db.getAll('participantFilings'),
      db.getAll('joinFormResponses'),
      db.getAll('campaignSubmissions'),
      db.getAll('assets'),
      db.getImports(),
    ]);
  state.campaigns = campaigns;
  state.participantFilings = participantFilings;
  state.joinFormResponses = joinFormResponses;
  state.campaignSubmissions = campaignSubmissions;
  state.assets = assets;
  state.imports = imports.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

function findParticipantForPrefix(prefix, participants) {
  if (!prefix || isUnassignedPrefix(prefix)) {
    return null;
  }
  const normalizedPrefix = normalizeAssetToken(prefix);
  const byId = participants.find(
    (participant) =>
      normalizeAssetToken(participant.participant_id) === normalizedPrefix ||
      normalizeAssetToken(participant.id) === normalizedPrefix,
  );
  if (byId) return byId;
  return participants.find(
    (participant) => normalizeAssetToken(participant.full_legal_name) === normalizedPrefix,
  );
}

async function importCaseBundle(file) {
  setBundleStatus('info', 'Reading bundle...');

  try {
    const text = await file.text();
    let bundle;

    // Try parsing as JSON first (our native format)
    try {
      bundle = JSON.parse(text);
    } catch {
      setBundleStatus('error', 'Invalid bundle format. Expected JSON.');
      notify.error({ title: 'Invalid bundle format', description: 'Expected a valid JSON file.' });
      return;
    }

    if (!bundle.version || !bundle.campaign) {
      setBundleStatus('error', 'Invalid bundle structure. Missing required fields.');
      notify.error({
        title: 'Invalid bundle structure',
        description: 'Bundle must include version and campaign data.',
      });
      return;
    }

    // Check for conflicts before importing
    setBundleStatus('info', 'Checking for conflicts...');

    const existingCampaign = state.campaigns.find((c) => c.id === bundle.campaign.id);
    const conflictingParticipants = bundle.participants?.filter((p) =>
      state.participantFilings.some((existing) => existing.id === p.id)
    ) || [];
    const conflictingJoinResponses = bundle.joinResponses?.filter((j) =>
      state.joinFormResponses.some((existing) => existing.id === j.id)
    ) || [];
    const conflictingSubmissions = bundle.campaignSubmissions?.filter((s) =>
      state.campaignSubmissions.some((existing) => existing.id === s.id)
    ) || [];
    const conflictingAssets = bundle.assets?.filter((a) =>
      state.assets.some((existing) => existing.id === a.id)
    ) || [];

    const hasConflicts = existingCampaign ||
      conflictingParticipants.length > 0 ||
      conflictingJoinResponses.length > 0 ||
      conflictingSubmissions.length > 0 ||
      conflictingAssets.length > 0;

    if (hasConflicts) {
      // Build conflict description
      const conflictParts = [];
      if (existingCampaign) {
        conflictParts.push(`campaign "${existingCampaign.title}"`);
      }
      if (conflictingParticipants.length > 0) {
        conflictParts.push(`${conflictingParticipants.length} participant(s)`);
      }
      if (conflictingJoinResponses.length > 0) {
        conflictParts.push(`${conflictingJoinResponses.length} join response(s)`);
      }
      if (conflictingSubmissions.length > 0) {
        conflictParts.push(`${conflictingSubmissions.length} submission(s)`);
      }
      if (conflictingAssets.length > 0) {
        conflictParts.push(`${conflictingAssets.length} asset(s)`);
      }

      const conflictDescription = `This bundle conflicts with existing data: ${conflictParts.join(', ')}. Import aborted to prevent data loss.`;

      setBundleStatus('error', conflictDescription);
      notify.warning({
        title: 'Import blocked: ID conflict detected',
        description: `${conflictParts.join(', ')} already exist locally. Rename or delete conflicting data first.`,
        duration: 8000,
      });
      return;
    }

    setBundleStatus('info', 'Importing data...');

    // Import campaign
    await db.addRecord('campaigns', bundle.campaign);

    // Import participants
    if (bundle.participants?.length) {
      await db.addRecords('participantFilings', bundle.participants);
    }

    // Import join responses
    if (bundle.joinResponses?.length) {
      await db.addRecords('joinFormResponses', bundle.joinResponses);
    }

    // Import campaign submissions
    if (bundle.campaignSubmissions?.length) {
      await db.addRecords('campaignSubmissions', bundle.campaignSubmissions);
    }

    // Import assets (metadata only)
    if (bundle.assets?.length) {
      await db.addRecords('assets', bundle.assets);
    }

    // Import submissions (to localStorage) - already checks for duplicates
    let skippedSubmissions = 0;
    if (bundle.submissions?.length) {
      const existingIds = new Set(state.submissions.map((s) => s.id));
      const newSubmissions = bundle.submissions.filter((s) => !existingIds.has(s.id));
      skippedSubmissions = bundle.submissions.length - newSubmissions.length;
      state.submissions = [...state.submissions, ...newSubmissions];
      saveSubmissionsNow();
    }

    // Import submissions (court filings) - duplicates are skipped
    const skippedFilings = bundle.filings?.length ? ui.actions.importFilings(bundle.filings) : 0;

    // Import deadlines (to localStorage) - already checks for duplicates
    let skippedDeadlines = 0;
    if (bundle.deadlines?.length) {
      const existingIds = new Set(state.deadlines.map((d) => d.id));
      const newDeadlines = bundle.deadlines.filter((d) => !existingIds.has(d.id));
      skippedDeadlines = bundle.deadlines.length - newDeadlines.length;
      state.deadlines = [...state.deadlines, ...newDeadlines];
      saveTimelineDeadlines();
    }

    // Refresh data and UI
    await refreshData();
    await syncParticipantFieldSchemas([bundle.campaign.id]);
    renderSubmissions();
    dataChanged();

    setBundleStatus('success', `Bundle imported successfully. Campaign: ${bundle.campaign.title}`);

    // Show success with any warnings about skipped items
    const skippedTotal = skippedSubmissions + skippedDeadlines + skippedFilings;
    if (skippedTotal > 0) {
      notify.warning({
        title: 'Bundle imported with skipped items',
        description: `"${bundle.campaign.title}" imported. ${skippedTotal} duplicate document(s), submission(s) or deadline(s) skipped.`,
      });
    } else {
      notify.success({
        title: 'Bundle imported',
        description: `"${bundle.campaign.title}" and all related data imported successfully.`,
      });
    }
  } catch (error) {
    console.error('Import failed:', error);
    setBundleStatus('error', 'Import failed. See console for details.');
    notify.error({
      title: 'Import failed',
      description: error.message || 'An unexpected error occurred.',
    });
  }
}

function normalizeTemplateNode(node) {
  if (!node || typeof node !== 'object') return null;
  const block = createDraftBlockData({
    type: typeof node.type === 'string' ? node.type : 'text',
    text: typeof node.text === 'string' ? node.text : '',
    html: typeof node.html === 'string' ? node.html : undefined,
    label: typeof node.title === 'string' ? node.title : '',
  });
  block.title = typeof node.title === 'string' ? node.title : block.title;
  block.locked = node.locked === true;
  block.lockPosition = node.lockPosition === true;
  block.nonDeletable = node.nonDeletable === true;
  block.children = Array.isArray(node.children) ? node.children.map(normalizeTemplateNode).filter(Boolean) : [];
  return block;
}

function normalizeSubmissionTemplate(template) {
  if (!template || typeof template !== 'object') return null;
  const name = String(template.name || '').trim();
  if (!name) return null;
  const submissionType = String(template.submissionType || template.submissionTypes?.[0] || '').trim();
  const legacyStructure = Array.isArray(template.structure)
    ? template.structure.map(normalizeTemplateNode).filter(Boolean)
    : Array.isArray(template.blockTree)
      ? template.blockTree.map(normalizeTemplateNode).filter(Boolean)
      : [];
  const document = template.document?.type === 'doc'
    ? structuredClone(template.document)
    : legacyAstToTiptap(normalizeDraftAstStructure({ blocks: legacyStructure }));
  const sequence = Array.isArray(template.sequence)
    ? template.sequence.map((item) => ({
      title: String(item?.title || '').trim(),
      kind: item?.kind ? String(item.kind) : null,
      level: Number(item?.level) || 2,
    })).filter((item) => item.title)
    : deriveTemplateSequence(document);
  return {
    id: template.id || template.templateId || crypto.randomUUID(),
    name,
    description: String(template.description || '').trim(),
    submissionType,
    submissionTypes: Array.isArray(template.submissionTypes)
      ? template.submissionTypes.map((type) => String(type || '').trim()).filter(Boolean)
      : submissionType
      ? [submissionType]
      : [],
    isDefault: template.isDefault === true,
    document,
    sequence,
    pageConfig: { size: 'letter', margins: { top: 1, right: 1, bottom: 1, left: 1 }, ...(template.pageConfig || {}) },
    styles: template.styles && typeof template.styles === 'object' ? structuredClone(template.styles) : {},
    defaultConfigValues:
      template.defaultConfigValues && typeof template.defaultConfigValues === 'object'
        ? { ...template.defaultConfigValues }
        : {},
    identifiedArtifacts: template.identifiedArtifacts && typeof template.identifiedArtifacts === 'object'
      ? { ...template.identifiedArtifacts }
      : {},
    sourceLayout: template.sourceLayout && typeof template.sourceLayout === 'object' ? structuredClone(template.sourceLayout) : null,
    schemaVersion: 2,
    createdAt: template.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function deriveTemplateSequence(documentJson) {
  const sequence = [];
  const walk = (node) => {
    if (node?.type === 'heading') {
      const title = (node.content || []).map((child) => child.text || '').join('').trim();
      if (title) sequence.push({ title, kind: null, level: Number(node.attrs?.level) || 2 });
    } else if (node?.type === 'legalStructure' && node.attrs?.kind !== 'motion') {
      sequence.push({ title: node.attrs?.title || humanize(node.attrs?.kind), kind: node.attrs?.kind, level: 2 });
    }
    (node?.content || []).forEach(walk);
  };
  walk(documentJson);
  return sequence;
}

function loadSubmissionTemplates() {
  const raw = localStorage.getItem('submissionTemplates');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeSubmissionTemplate).filter(Boolean);
  } catch (error) {
    console.warn('Unable to parse submission templates.', error);
    return [];
  }
}

function saveSubmissionTemplates() {
  localStorage.setItem('submissionTemplates', JSON.stringify(state.submissionTemplates || []));
}

let activeTemplateRules = null;

function getTemplateStructureExample() {
  return JSON.stringify(
    { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Introduction' }] },
      { type: 'paragraph' },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Argument' }] },
      { type: 'paragraph' },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Conclusion' }] },
      { type: 'paragraph' },
    ] },
    null,
    2,
  );
}

function downloadJsonFile(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getSubmissionTemplatesForType(submissionType) {
  const templates = Array.isArray(state.submissionTemplates) ? state.submissionTemplates : [];
  const type = String(submissionType || '').trim();
  const scoped = templates.filter((template) => !template.submissionType || template.submissionType === type);
  return scoped;
}

function cloneTemplateBlocks(blocks) {
  return (Array.isArray(blocks) ? blocks : []).map((block) => ({
    ...block,
    id: createDraftBlockId(),
    children: cloneTemplateBlocks(block.children || []),
  }));
}

function getTemplateBlockKey(block) {
  if (!block) return '';
  const type = String(block.type || 'text');
  const title = normalizeDraftText(block.title || block.text || extractDraftTextFromHtml(block.html || ''));
  return `${type}:${title}`;
}

function collectTemplateRequiredBlockKeys(blocks, set = new Set()) {
  (Array.isArray(blocks) ? blocks : []).forEach((block) => {
    if (block.nonDeletable || block.locked) {
      const key = getTemplateBlockKey(block);
      if (key) set.add(key);
    }
    collectTemplateRequiredBlockKeys(block.children || [], set);
  });
  return set;
}

function collectTemplateBlockOrder(blocks, output = []) {
  (Array.isArray(blocks) ? blocks : []).forEach((block) => {
    const key = getTemplateBlockKey(block);
    if (key) output.push(key);
    collectTemplateBlockOrder(block.children || [], output);
  });
  return output;
}
