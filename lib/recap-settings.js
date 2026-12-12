const TOKEN_KEY = 'classact.courtlistenerApiToken';
const CREDENTIAL = 'courtlistener-token';

/**
 * In the desktop app the token is kept by the operating system's credential
 * store (desktop/credentials.mjs) and added to CourtListener requests by the
 * app itself, so the page never holds it. In a browser it stays in this
 * browser's localStorage, as before.
 */
function desktopCredentials() {
  return globalThis.classactDesktop?.credentials || null;
}

export function getRecapAuthHeaders() {
  if (desktopCredentials()) return {};
  let token = '';
  try { token = localStorage.getItem(TOKEN_KEY)?.trim() || ''; } catch { /* Storage may be unavailable. */ }
  return token ? { 'x-classact-courtlistener-token': token } : {};
}

function desktopStatusText(status) {
  if (!status?.saved) return 'No personal token saved. Searches use CourtListener’s anonymous limit (100 a day).';
  if (status.readable === false) return 'A token is saved but cannot be unlocked: the system credential store is unavailable. Save the token again to replace it.';
  return status.protection === 'os'
    ? 'Token saved in your system’s secure credential store. Save a new token to replace it.'
    : 'Token saved in a file only your user account can read (no system credential store is available). Save a new token to replace it.';
}

/** Moves a token left in localStorage (an earlier browser-style save) into the credential store. */
async function migrateBrowserToken(credentials) {
  let token = '';
  try { token = localStorage.getItem(TOKEN_KEY)?.trim() || ''; } catch { return; }
  if (!token) return;
  const status = await credentials.status(CREDENTIAL);
  if (!status?.saved) await credentials.save(CREDENTIAL, token);
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* Nothing more to do. */ }
}

export function setupRecapSettings() {
  const form = document.getElementById('courtlistener-settings');
  if (!form) return;
  const input = form.querySelector('input');
  const status = document.getElementById('courtlistener-token-status');
  const credentials = desktopCredentials();

  if (credentials) {
    const help = document.getElementById('courtlistener-token-help');
    if (help) help.textContent = 'Kept by the ClassAct app in your system’s credential store and added to CourtListener searches and OCR requests by the app itself. This page cannot read it back, and it is never included in exports.';
    const refresh = async () => {
      input.value = '';
      try { status.textContent = desktopStatusText(await credentials.status(CREDENTIAL)); }
      catch (error) { status.textContent = error.message || 'The token’s status could not be read.'; }
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const token = input.value.trim();
      if (!token || /\s/.test(token)) {
        status.textContent = 'Paste only your API token, without the Token prefix or spaces.';
        return;
      }
      try {
        await credentials.save(CREDENTIAL, token);
        await refresh();
      } catch (error) {
        status.textContent = error.message || 'Token could not be saved.';
      }
    });
    document.getElementById('courtlistener-token-remove').addEventListener('click', async () => {
      try {
        await credentials.remove(CREDENTIAL);
        await refresh();
      } catch (error) {
        status.textContent = error.message || 'Token could not be removed.';
      }
    });
    migrateBrowserToken(credentials).catch(() => {}).finally(refresh);
    return;
  }

  const refresh = () => {
    status.textContent = Object.keys(getRecapAuthHeaders()).length
      ? 'Token saved on this browser. Save a new token to replace it.'
      : 'No personal token saved. The deployment token will be used if configured.';
    input.value = '';
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    const token = input.value.trim();
    if (!token || /\s/.test(token)) {
      status.textContent = 'Paste only your API token, without the Token prefix or spaces.';
      return;
    }
    try { localStorage.setItem(TOKEN_KEY, token); refresh(); }
    catch { status.textContent = 'Token could not be saved. Browser storage may be unavailable or full.'; }
  });
  document.getElementById('courtlistener-token-remove').addEventListener('click', () => {
    try { localStorage.removeItem(TOKEN_KEY); refresh(); }
    catch { status.textContent = 'Token could not be removed. Check browser storage permissions.'; }
  });
  refresh();
}
