/**
 * Toast notifications.
 *
 * - Errors stay until dismissed; other toasts close on their own.
 * - Timers pause while the pointer or keyboard focus is on a toast.
 * - At most three toasts are visible; the oldest gives way, errors last.
 * - Screen readers hear each message once, through persistent live regions
 *   (inserting a live region together with its content is announced
 *   unreliably, and a role on each toast inside a live container is
 *   announced twice).
 */

const MAX_VISIBLE = 3;
const EXIT_MS = 220;
const DURATIONS = { success: 4000, info: 5000, warning: 7000, error: 0 };

let toastId = 0;
const activeToasts = new Map();
let container = null;
let politeRegion = null;
let assertiveRegion = null;
let paused = false;

function ensureContainer() {
  if (container?.isConnected) return container;
  container = document.createElement('section');
  container.className = 'toast-container';
  container.setAttribute('aria-label', 'Notifications');
  container.addEventListener('pointerenter', pauseAll);
  container.addEventListener('pointerleave', resumeAll);
  container.addEventListener('focusin', pauseAll);
  container.addEventListener('focusout', (event) => {
    if (!container.contains(event.relatedTarget)) resumeAll();
  });

  politeRegion = createLiveRegion('polite');
  assertiveRegion = createLiveRegion('assertive');
  document.body.append(container, politeRegion, assertiveRegion);
  return container;
}

function createLiveRegion(politeness) {
  const region = document.createElement('div');
  region.className = 'sr-only';
  region.setAttribute('aria-live', politeness);
  region.setAttribute('aria-atomic', 'true');
  return region;
}

function announce(text, assertive) {
  const region = assertive ? assertiveRegion : politeRegion;
  region.textContent = '';
  // A separate task lets screen readers notice the change even when the
  // same message is announced twice in a row.
  setTimeout(() => {
    region.textContent = text;
  }, 60);
}

/** Creates the live regions up front so the first message is announced. */
export function initNotifications() {
  ensureContainer();
}

function pauseAll() {
  if (paused) return;
  paused = true;
  activeToasts.forEach((toast) => {
    if (!toast.timeoutId) return;
    clearTimeout(toast.timeoutId);
    toast.timeoutId = null;
    toast.remaining = Math.max(1000, toast.remaining - (Date.now() - toast.startedAt));
  });
}

function resumeAll() {
  if (!paused) return;
  paused = false;
  activeToasts.forEach((toast, id) => {
    if (toast.remaining > 0) startTimer(id, toast);
  });
}

function startTimer(id, toast) {
  toast.startedAt = Date.now();
  toast.timeoutId = setTimeout(() => dismissToast(id), toast.remaining);
}

const ICONS = {
  success: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
};

function svgIcon(paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  // Paths are static strings defined above, never user input.
  svg.innerHTML = paths;
  return svg;
}

/**
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.description]
 * @param {number} [options.duration] Milliseconds; 0 keeps the toast until dismissed.
 * @param {'success'|'error'|'warning'|'info'} options.variant
 * @param {{ label: string, onClick: () => void }} [options.action]
 */
function showToast({ title, description, duration, variant, action }) {
  const root = ensureContainer();
  const id = ++toastId;
  const lifetime = duration ?? DURATIONS[variant] ?? DURATIONS.info;

  const toast = document.createElement('div');
  toast.className = `toast toast--${variant}`;
  toast.dataset.toastId = String(id);

  const iconWrap = document.createElement('div');
  iconWrap.className = 'toast__icon';
  iconWrap.append(svgIcon(ICONS[variant] || ICONS.info));

  const content = document.createElement('div');
  content.className = 'toast__content';
  const titleEl = document.createElement('div');
  titleEl.className = 'toast__title';
  titleEl.textContent = title;
  content.append(titleEl);
  if (description) {
    const descriptionEl = document.createElement('div');
    descriptionEl.className = 'toast__description';
    descriptionEl.textContent = description;
    content.append(descriptionEl);
  }
  if (action) {
    const actionButton = document.createElement('button');
    actionButton.type = 'button';
    actionButton.className = 'button button--secondary button--small toast__action';
    actionButton.textContent = action.label;
    actionButton.addEventListener('click', () => {
      dismissToast(id);
      action.onClick();
    });
    content.append(actionButton);
  }

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'toast__dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss notification');
  dismiss.append(svgIcon('<path d="M18 6 6 18M6 6l12 12"/>'));
  dismiss.addEventListener('click', () => dismissToast(id));

  toast.append(iconWrap, content, dismiss);
  root.append(toast);
  requestAnimationFrame(() => toast.classList.add('toast--visible'));

  const record = { element: toast, timeoutId: null, remaining: lifetime, startedAt: Date.now() };
  activeToasts.set(id, record);
  if (lifetime > 0 && !paused) startTimer(id, record);

  if (activeToasts.size > MAX_VISIBLE) dismissToast(evictionCandidate(id));

  announce(description ? `${title}. ${description}` : title, variant === 'error');
  return id;
}

/**
 * The toast to drop when too many are showing: the oldest one that would have
 * closed on its own. A message that waits to be dismissed (an error) goes
 * only when nothing else can.
 */
function evictionCandidate(newestId) {
  let oldest = null;
  for (const [id, toast] of activeToasts) {
    if (id === newestId) continue;
    if (toast.remaining > 0) return id;
    oldest ??= id;
  }
  return oldest;
}

function dismissToast(id) {
  const record = activeToasts.get(id);
  if (!record) return;
  activeToasts.delete(id);
  clearTimeout(record.timeoutId);
  const { element } = record;
  element.classList.remove('toast--visible');
  element.classList.add('toast--exiting');
  setTimeout(() => element.remove(), EXIT_MS);
  if (activeToasts.size === 0) paused = false;
}

export const notify = {
  success: (options) => showToast({ ...options, variant: 'success' }),
  error: (options) => showToast({ ...options, variant: 'error' }),
  warning: (options) => showToast({ ...options, variant: 'warning' }),
  info: (options) => showToast({ ...options, variant: 'info' }),
  dismiss: (id) => dismissToast(id),
  dismissAll: () => [...activeToasts.keys()].forEach(dismissToast),
};

export default notify;
