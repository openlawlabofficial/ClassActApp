// The floating search palette the trigger keys open. It has its own search
// box, so what is typed to find something never enters the document; Escape
// (or Backspace on an empty box, or clicking away) closes it and leaves the
// document exactly as it was.
//
// open({ trigger, title, placeholder, anchor, initialQuery, search, choose,
//        onClose })
//   anchor        a DOMRect-like { left, top, bottom } in viewport pixels
//   search(query, render)  calls render({ items, status, message }) one or
//                 more times; may return a cancel function
//   choose(item, { query })  runs the chosen item
//   onClose(reason)  'escape' | 'backspace' | 'blur' | 'chosen' | 'literal'
// Items: { id, group, label, detail?, badge?, depth?, disabled? }

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

let paletteCount = 0;

export function createPalette(container) {
  paletteCount += 1;
  const listId = `editor-palette-list-${paletteCount}`;
  const root = element('div', 'editor-palette hidden');
  root.setAttribute('role', 'dialog');
  const header = element('div', 'editor-palette__header');
  const title = element('span', 'editor-palette__title');
  const keyHint = element('kbd', 'editor-palette__key');
  header.append(keyHint, title);
  const input = element('input', 'editor-palette__input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('aria-autocomplete', 'list');
  const list = element('div', 'editor-palette__list');
  list.id = listId;
  list.setAttribute('role', 'listbox');
  const status = element('div', 'editor-palette__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const footer = element('div', 'editor-palette__footer', '↑↓ to move · Enter to choose · Esc to close');
  root.append(header, input, list, status, footer);
  container.appendChild(root);

  let current = null;

  const optionElements = () => Array.from(list.querySelectorAll('[role="option"]'));

  function highlight(index) {
    if (!current) return;
    const options = optionElements();
    if (!options.length) {
      current.selected = -1;
      input.removeAttribute('aria-activedescendant');
      return;
    }
    current.selected = Math.max(0, Math.min(index, options.length - 1));
    options.forEach((option, optionIndex) => {
      const active = optionIndex === current.selected;
      option.classList.toggle('is-selected', active);
      option.setAttribute('aria-selected', String(active));
      if (active) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function render({ items = [], status: state = 'idle', message = '' } = {}) {
    if (!current) return;
    current.items = items.filter((item) => !item.disabled);
    list.replaceChildren();
    let lastGroup = null;
    current.items.forEach((item, index) => {
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        list.appendChild(element('div', 'editor-palette__group', item.group));
      }
      const option = element('div', 'editor-palette__option');
      option.id = `${listId}-option-${index}`;
      option.setAttribute('role', 'option');
      option.dataset.index = String(index);
      if (item.depth) option.style.paddingLeft = `${0.75 + Math.min(item.depth, 6) * 0.85}rem`;
      const text = element('span', 'editor-palette__option-text');
      text.appendChild(element('span', 'editor-palette__label', item.label));
      if (item.detail) text.appendChild(element('span', 'editor-palette__detail', item.detail));
      option.appendChild(text);
      if (item.badge) option.appendChild(element('span', 'editor-palette__badge', item.badge));
      list.appendChild(option);
    });
    if (!current.items.length) {
      list.appendChild(element('div', 'editor-palette__empty', state === 'searching' ? 'Searching…' : (current.emptyText || 'Nothing matches')));
    }
    status.textContent = message || '';
    status.dataset.state = state;
    highlight(Math.min(current.selected >= 0 ? current.selected : 0, current.items.length - 1));
  }

  function runSearch() {
    if (!current) return;
    current.cancel?.();
    current.selected = 0;
    const query = input.value;
    const token = Symbol('search');
    current.token = token;
    current.cancel = current.search(query, (result) => {
      if (current?.token === token) render(result);
    }) || null;
  }

  function close(reason) {
    if (!current) return;
    const closing = current;
    current = null;
    closing.cancel?.();
    root.classList.add('hidden');
    list.replaceChildren();
    closing.onClose?.(reason, { query: input.value });
  }

  function choose(index) {
    if (!current) return;
    const item = current.items[index];
    if (!item) return;
    const chosen = current;
    const query = input.value;
    current = null;
    chosen.cancel?.();
    root.classList.add('hidden');
    list.replaceChildren();
    chosen.onClose?.('chosen', { query });
    chosen.choose(item, { query });
  }

  // Opens below the caret, or above it when there is more room there, and is
  // never taller than the room on that side of the window: a long list
  // scrolls inside it. Above the caret it is held by its bottom edge, so
  // results arriving later grow it upwards, away from the caret.
  function position(anchor) {
    const host = container.getBoundingClientRect();
    root.style.left = '0px';
    root.style.top = '0px';
    root.style.bottom = '';
    root.style.maxHeight = '';
    const width = root.offsetWidth || 360;
    const natural = Math.min(420, window.innerHeight * 0.7);
    let left = anchor.left - host.left;
    left = Math.max(8, Math.min(left, container.clientWidth - width - 8));
    const roomBelow = window.innerHeight - anchor.bottom - 12;
    const roomAbove = anchor.top - 12;
    const below = roomBelow >= natural || roomBelow >= roomAbove;
    root.style.maxHeight = `${Math.max(120, Math.min(natural, below ? roomBelow : roomAbove))}px`;
    root.style.left = `${left}px`;
    if (below) {
      root.style.top = `${Math.max(0, anchor.bottom - host.top + 6)}px`;
    } else {
      root.style.top = 'auto';
      root.style.bottom = `${host.bottom - anchor.top + 6}px`;
    }
  }

  input.addEventListener('input', runSearch);
  input.addEventListener('keydown', (event) => {
    if (!current) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = current.items.length;
      if (count) highlight((current.selected + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      highlight(current.selected + (event.key === 'PageDown' ? 8 : -8));
    } else if (event.key === 'Enter' || (event.key === 'Tab' && current.items.length)) {
      event.preventDefault();
      choose(current.selected);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    } else if (event.key === 'Backspace' && !input.value) {
      event.preventDefault();
      close('backspace');
    } else if (event.key === current.trigger && !input.value) {
      // The key twice: type the character itself.
      event.preventDefault();
      close('literal');
    }
  });
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('mousemove', (event) => {
    const option = event.target instanceof Element ? event.target.closest('[role="option"]') : null;
    if (option && current && Number(option.dataset.index) !== current.selected) highlight(Number(option.dataset.index));
  });
  list.addEventListener('click', (event) => {
    const option = event.target instanceof Element ? event.target.closest('[role="option"]') : null;
    if (option) choose(Number(option.dataset.index));
  });
  root.addEventListener('focusout', (event) => {
    if (current && !root.contains(event.relatedTarget)) close('blur');
  });

  return {
    element: root,
    isOpen: () => Boolean(current),
    open(options) {
      if (current) close('replaced');
      current = { ...options, items: [], selected: 0, cancel: null };
      root.dataset.trigger = options.trigger || '';
      title.textContent = options.title || '';
      keyHint.textContent = options.trigger || '';
      keyHint.hidden = !options.trigger;
      input.placeholder = options.placeholder || 'Search';
      input.setAttribute('aria-label', options.title || 'Search');
      input.value = options.initialQuery || '';
      root.classList.remove('hidden');
      position(options.anchor || container.getBoundingClientRect());
      input.focus({ preventScroll: true });
      input.select();
      runSearch();
    },
    close,
    refresh: runSearch,
  };
}

// A small floating card anchored to an element or rectangle, for editing a
// citation, a footnote or a link in place. build(card, close) fills it;
// Escape closes it and calls returnFocus (back to the editor).
export function createPopover(container) {
  const root = element('div', 'editor-popover hidden');
  root.setAttribute('role', 'dialog');
  container.appendChild(root);
  let onClose = null;
  let anchorRect = null;
  let returnFocus = null;

  function close() {
    if (root.classList.contains('hidden')) return;
    root.classList.add('hidden');
    root.replaceChildren();
    const callback = onClose;
    onClose = null;
    callback?.();
  }

  function place() {
    if (!anchorRect) return;
    const host = container.getBoundingClientRect();
    const width = root.offsetWidth || 320;
    const left = Math.max(8, Math.min(anchorRect.left - host.left, container.clientWidth - width - 8));
    root.style.left = `${left}px`;
    root.style.top = `${anchorRect.bottom - host.top + 6}px`;
  }

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const refocus = returnFocus;
      close();
      refocus?.();
    }
  });
  document.addEventListener('mousedown', (event) => {
    if (root.classList.contains('hidden')) return;
    if (root.contains(event.target)) return;
    close();
  }, true);

  return {
    element: root,
    isOpen: () => !root.classList.contains('hidden'),
    open({ anchor, label, build, onClose: closeCallback, returnFocus: refocus }) {
      close();
      anchorRect = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
      onClose = closeCallback || null;
      returnFocus = refocus || null;
      root.setAttribute('aria-label', label || 'Edit');
      root.replaceChildren();
      build(root, close);
      root.classList.remove('hidden');
      place();
      const first = root.querySelector('input, textarea, select, button');
      first?.focus({ preventScroll: true });
    },
    close,
  };
}
