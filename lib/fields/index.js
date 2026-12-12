/**
 * Participant fields: automatic typing of additional columns, campaign-level
 * definitions, typed display and editing, and relevance ordering. Pure
 * modules with no DOM access, shared by the screens and the analytical
 * engine's ClassAct adapter.
 */
export { FIELD_TYPES, NUMERIC_TYPES, DATE_TYPES, fieldLabel, inferFieldDefinition, nameTokens } from './infer.js';
export {
  CORE_PARTICIPANT_FIELDS, CORE_KEYS, SYSTEM_KEYS, SCHEMA_VERSION, analysisInput, analysisOverride, conforms, definitionFor,
  dominantPrecision, editorFor, formatFieldValue, isCustomKey, readValue, reconcileDefinition, resolveFieldSchema, searchText,
  serializeInput, syncFieldSchema, withFieldPreferences,
} from './schema.js';
export { rankFields, campaignMention } from './relevance.js';
export {
  formatDateSpan, formatRange, parseDateValue, parseDuration, parseNumeric, parseRangeValue,
} from './values.js';
