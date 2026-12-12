/**
 * Appearance preference: follow the system, or always light or dark.
 *
 * The choice is stored in this browser and applied as
 * <html data-theme="light|dark"> (no attribute means "follow the system";
 * styles/tokens.css handles both). public/theme-init.js applies the stored
 * choice before the stylesheet loads, so the page never flashes the wrong
 * theme; this module keeps it in step afterwards.
 */

export const THEME_STORAGE_KEY = 'classact-theme';
export const THEME_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

// The browser chrome colour, matching --nav-bg (the ink bar is the same in
// both themes; kept per theme so they can diverge).
const THEME_COLORS = { light: '#182632', dark: '#182632' };

const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

export function getThemePreference() {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_OPTIONS.some((option) => option.value === value) ? value : 'system';
  } catch {
    return 'system';
  }
}

/** The theme actually showing: 'light' or 'dark'. */
export function getEffectiveTheme(preference = getThemePreference()) {
  if (preference === 'light' || preference === 'dark') return preference;
  return darkQuery?.matches ? 'dark' : 'light';
}

export function applyTheme(preference = getThemePreference()) {
  const root = document.documentElement;
  if (preference === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', preference);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[getEffectiveTheme(preference)]);
}

export function setThemePreference(preference) {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage can be unavailable (private mode); the choice still applies now.
  }
  applyTheme(preference);
}

/** Applies the stored preference and follows system changes while it is 'system'. */
export function initTheme() {
  applyTheme();
  darkQuery?.addEventListener('change', () => {
    if (getThemePreference() === 'system') applyTheme('system');
  });
}
