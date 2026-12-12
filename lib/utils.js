/**
 * Utility functions for the ClassAct application.
 * These are pure functions with no side effects or external dependencies.
 */

/**
 * Escapes HTML special characters to prevent XSS attacks.
 * @param {string|number|null|undefined} value - The value to escape
 * @returns {string} - HTML-safe string
 */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Highlights search query matches in text with <mark> tags.
 * @param {string} value - The text to highlight
 * @param {string} query - The search query
 * @returns {string} - HTML with highlighted matches
 */
export function highlightMatch(value, query) {
  const safe = escapeHtml(value || '—');
  if (!query) return safe;
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(escapedQuery, 'gi'), (match) => `<mark>${match}</mark>`);
}

/**
 * Converts snake_case to Title Case.
 * @param {string} value - The string to humanize
 * @returns {string} - Human-readable string
 */
export function humanize(value) {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

/**
 * Formats byte sizes into human-readable strings.
 * @param {number} bytes - The number of bytes
 * @returns {string} - Formatted string (e.g., "1.5 MB")
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(value < 10 && index > 0 ? 1 : 0)} ${units[index]}`;
}

/**
 * Parses a CSV string into headers and rows.
 * Handles quoted fields and escaped quotes.
 * @param {string} text - The CSV content
 * @returns {{ headers: string[], rows: string[][] }} - Parsed data
 */
export function parseCSV(text) {
  const rows = [];
  let current = '';
  let inQuotes = false;
  let row = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(current);
      current = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') {
        i += 1;
      }
      row.push(current);
      current = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      current += char;
    }
  }
  if (current.length > 0 || row.length > 0) {
    row.push(current);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }
  const headers = rows[0] ? rows[0].map((cell) => cell.trim()) : [];
  return {
    headers,
    rows: rows.slice(1),
  };
}

/**
 * Normalizes consent values from CSV imports.
 * @param {string|boolean|null|undefined} value - The consent value
 * @returns {boolean|null} - Normalized boolean or null if invalid
 */
export function normalizeConsent(value) {
  if (value === null || value === undefined || value === '') return null;
  const normalized = String(value).toLowerCase().trim();
  if (['true', 'yes', '1', 'y'].includes(normalized)) return true;
  if (['false', 'no', '0', 'n'].includes(normalized)) return false;
  return null;
}

/**
 * Formats a date as a short string (e.g., "Jan 15").
 * @param {Date} date - The date to format
 * @returns {string} - Formatted date string
 */
export function formatShortDate(date) {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Yields control back to the main thread for responsive UI.
 * Uses requestAnimationFrame for better performance.
 * @returns {Promise<void>}
 */
export function yieldToMainThread() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

/**
 * Parses an asset filename into prefix and title components.
 * Filenames like "participant_id__document_title.pdf" are split on "__".
 * @param {string} filename - The filename to parse
 * @returns {{ prefix: string, title: string }} - Parsed components
 */
export function parseAssetFilename(filename) {
  const lastDot = filename.lastIndexOf('.');
  const base = lastDot > 0 ? filename.slice(0, lastDot) : filename;
  const parts = base.split('__');
  if (parts.length < 2) {
    return { prefix: '', title: base };
  }
  const [prefix, ...rest] = parts;
  return { prefix: prefix.trim(), title: rest.join('__') || base };
}

/**
 * Normalizes asset tokens for matching.
 * @param {string} value - The value to normalize
 * @returns {string} - Normalized string
 */
export function normalizeAssetToken(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks if a prefix indicates an unassigned asset.
 * @param {string} prefix - The prefix to check
 * @returns {boolean} - True if unassigned
 */
export function isUnassignedPrefix(prefix) {
  const normalized = normalizeAssetToken(prefix);
  return normalized === '0' || normalized === 'general' || normalized === 'unassigned';
}

/**
 * Formats an asset title from a raw string.
 * @param {string} value - The raw title
 * @returns {string} - Formatted title
 */
export function formatAssetTitle(value) {
  const cleaned = String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || value || 'Untitled asset';
}

/**
 * Generates a unique block ID for draft content.
 * @returns {string} - UUID-based block ID
 */
export function createDraftBlockId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `block-${crypto.randomUUID()}`;
  }
  // Fallback for browsers without crypto.randomUUID
  return `block-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Normalizes draft text by collapsing multiple newlines.
 * @param {string} text - The text to normalize
 * @returns {string} - Normalized text
 */
export function normalizeDraftText(text) {
  return text.replace(/\n{3,}/g, '\n\n').trimEnd();
}
