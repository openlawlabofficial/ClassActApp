/**
 * Helpers for menus and notes built on the Popover API. The browser
 * handles showing, light dismiss and Escape; these position the popover
 * next to the button that opened it and add arrow-key movement in menus.
 */

const EDGE = 8;

function anchorFor(popover) {
  return popover.id ? document.querySelector(`[popovertarget="${CSS.escape(popover.id)}"]`) : null;
}

/** Places `popover` below (or, without room, above) its anchor. */
export function positionPopover(popover, anchor = anchorFor(popover)) {
  if (!anchor) return;
  const anchorRect = anchor.getBoundingClientRect();
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;
  const alignEnd = popover.dataset.align === 'end';

  let left = alignEnd ? anchorRect.right - width : anchorRect.left;
  left = Math.min(Math.max(left, EDGE), viewportWidth - width - EDGE);

  let top = anchorRect.bottom + 6;
  if (top + height > viewportHeight - EDGE && anchorRect.top - 6 - height > EDGE) {
    top = anchorRect.top - 6 - height;
  }

  popover.style.position = 'fixed';
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

/**
 * `@toggle` handler for menus and notes. Positions the popover, moves focus
 * into a menu, and closes it when the page scrolls or resizes underneath.
 */
export function onPopoverToggle(event) {
  const popover = event.currentTarget;
  if (event.newState !== 'open') {
    popover._cleanup?.();
    return;
  }
  positionPopover(popover);
  if (popover.classList.contains('menu')) {
    const current = popover.querySelector('.menu__item[aria-current="true"], .menu__item[aria-checked="true"]');
    (current || popover.querySelector('.menu__item:not(:disabled)'))?.focus({ preventScroll: true });
  }
  const close = (closeEvent) => {
    if (closeEvent?.type === 'scroll' && popover.contains(closeEvent.target)) return;
    popover.hidePopover?.();
  };
  window.addEventListener('scroll', close, { capture: true, passive: true });
  window.addEventListener('resize', close, { passive: true });
  popover._cleanup = () => {
    window.removeEventListener('scroll', close, { capture: true });
    window.removeEventListener('resize', close);
    popover._cleanup = null;
  };
}

/** `@keydown` handler that moves focus between menu items with the arrow keys. */
export function onMenuKeydown(event) {
  const items = [...event.currentTarget.querySelectorAll('.menu__item:not(:disabled)')];
  if (!items.length) return;
  const index = items.indexOf(document.activeElement);
  let next = null;
  if (event.key === 'ArrowDown') next = items[(index + 1) % items.length];
  else if (event.key === 'ArrowUp') next = items[(index - 1 + items.length) % items.length];
  else if (event.key === 'Home') next = items[0];
  else if (event.key === 'End') next = items[items.length - 1];
  else if (event.key === 'Tab') event.currentTarget.hidePopover?.();
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

/** Closes the popover that contains `element`, if any. */
export function closePopoverFrom(element) {
  element?.closest?.('[popover]')?.hidePopover?.();
}
