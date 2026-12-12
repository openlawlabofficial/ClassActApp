/**
 * Modal dialogs built on the native <dialog> element: focus is trapped and
 * restored, Escape cancels, and the page behind becomes inert.
 */
import { html, render } from 'lit-html';
import { icon } from './icons.js';

let dialogCount = 0;
const CLOSE_ANIMATION_MS = 200;

/**
 * Opens a modal dialog whose content is a lit template.
 *
 * @param {object} options
 * @param {(dialog: object) => unknown} options.content Template factory. It receives the
 *   controller, so a form can call `dialog.close()` or `dialog.update()`.
 * @param {'sm'|'md'|'lg'} [options.size]
 * @param {string} [options.className] Extra classes, e.g. `drawer`.
 * @param {'dialog'|'alertdialog'} [options.role]
 * @param {boolean} [options.dismissible] Whether Escape and backdrop clicks close it.
 * @param {(returnValue: string) => void} [options.onClose]
 */
export function openDialog({ content, size = 'md', className = '', role = 'dialog', dismissible = true, onClose } = {}) {
  dialogCount += 1;
  const element = document.createElement('dialog');
  element.className = ['dialog', `dialog--${size}`, className].filter(Boolean).join(' ');
  if (role === 'alertdialog') element.setAttribute('role', 'alertdialog');
  const titleId = `dialog-title-${dialogCount}`;
  const descriptionId = `dialog-description-${dialogCount}`;
  element.setAttribute('aria-labelledby', titleId);
  const returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const controller = {
    element,
    titleId,
    descriptionId,
    update() {
      render(content(controller), element);
    },
    close(returnValue = '') {
      if (element.open) element.close(returnValue);
    },
  };

  attachDismissal(element, () => dismissible);
  if (!dismissible) element.addEventListener('cancel', (event) => event.preventDefault());

  element.addEventListener('close', () => {
    onClose?.(element.returnValue);
    if (returnFocusTo?.isConnected && (document.activeElement === document.body || !document.activeElement)) {
      returnFocusTo.focus({ preventScroll: true });
    }
    setTimeout(() => element.remove(), CLOSE_ANIMATION_MS);
  }, { once: true });

  document.body.append(element);
  controller.update();
  if (element.querySelector(`#${descriptionId}`)) element.setAttribute('aria-describedby', descriptionId);
  element.showModal();
  return controller;
}

/**
 * Closes a dialog when the backdrop is clicked. A press that starts inside
 * the dialog (for example selecting text) never closes it.
 */
export function attachDismissal(element, isDismissible = () => true) {
  let pressStartedOnBackdrop = false;
  element.addEventListener('pointerdown', (event) => {
    pressStartedOnBackdrop = event.target === element && isOutside(element, event);
  });
  element.addEventListener('click', (event) => {
    if (pressStartedOnBackdrop && event.target === element && isOutside(element, event) && isDismissible()) {
      element.close('cancel');
    }
    pressStartedOnBackdrop = false;
  });
}

function isOutside(element, event) {
  const rect = element.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
}

/** Shared header with a title, optional description and a close button. */
export function dialogHeader(dialog, { title, description, closeLabel = 'Close' }) {
  return html`
    <header class="dialog__header">
      <div>
        <h2 class="dialog__title" id=${dialog.titleId}>${title}</h2>
        ${description ? html`<p class="dialog__description" id=${dialog.descriptionId}>${description}</p>` : null}
      </div>
      <button class="icon-button" type="button" aria-label=${closeLabel} @click=${() => dialog.close('cancel')}>
        ${icon('x', 18)}
      </button>
    </header>
  `;
}

/**
 * Asks the user to confirm an action. Resolves `true` only when they
 * confirm. Focus starts on Cancel, the safe choice.
 */
export function confirmDialog({ title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'primary' }) {
  return new Promise((resolve) => {
    openDialog({
      size: 'sm',
      role: 'alertdialog',
      onClose: (value) => resolve(value === 'confirm'),
      content: (dialog) => html`
        <form method="dialog" class="dialog__form">
          <header class="dialog__header">
            <h2 class="dialog__title" id=${dialog.titleId}>${title}</h2>
          </header>
          <div class="dialog__body" id=${dialog.descriptionId}>
            ${typeof body === 'string' ? html`<p class="dialog__text">${body}</p>` : body}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary" value="cancel" autofocus>${cancelLabel}</button>
            <button class=${`button${tone === 'danger' ? ' button--danger' : ''}`} value="confirm">${confirmLabel}</button>
          </footer>
        </form>
      `,
    });
  });
}

/**
 * Offers a choice between several outcomes. Resolves with the chosen
 * value, or `null` when cancelled.
 */
export function chooseDialog({ title, body, choices, cancelLabel = 'Cancel' }) {
  return new Promise((resolve) => {
    openDialog({
      size: 'sm',
      role: 'alertdialog',
      onClose: (value) => resolve(choices.some((choice) => choice.value === value) ? value : null),
      content: (dialog) => html`
        <form method="dialog" class="dialog__form">
          <header class="dialog__header">
            <h2 class="dialog__title" id=${dialog.titleId}>${title}</h2>
          </header>
          <div class="dialog__body" id=${dialog.descriptionId}>
            ${typeof body === 'string' ? html`<p class="dialog__text">${body}</p>` : body}
          </div>
          <footer class="dialog__footer">
            <button class="button button--secondary dialog__footer-start" value="cancel" autofocus>${cancelLabel}</button>
            ${choices.map((choice) => html`
              <button class=${`button${choice.primary ? '' : ' button--secondary'}`} value=${choice.value}>${choice.label}</button>
            `)}
          </footer>
        </form>
      `,
    });
  });
}
