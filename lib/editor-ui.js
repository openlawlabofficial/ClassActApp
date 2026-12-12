// Document view's palettes and in-place editors, wired to the editor:
//
//   "/"  insert any node from the catalog (lib/node-catalog.js)
//   "`"  search for a citation and insert it as a citation node
//   "\"  jump to a section, filing part, heading, citation, footnote, page…
//
// plus the popovers for editing a citation, a footnote, a link or a
// detected citation where it sits. Nothing here changes the document until
// the user chooses something, so closing any of them leaves no trace.

import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { NODE_GROUPS, NODE_CATALOG, searchCatalog } from './node-catalog.js';
import { insertBlockContent, insertInlineContent, sectionDepthAt } from './editor-insert.js';
import { NAVIGATION_GROUPS, adjacentHeadingItem, collectNavigationItems, filterNavigationItems, selectionForItem } from './editor-navigation.js';
import { findTextCitations, citationNodeJson, citationNodes, convertRangeToCitation } from './editor-citations.js';
import { rememberCitation } from './citation-search.js';
import { CITATION_TYPES } from './tiptap-document.js';
import { createPalette, createPopover } from './editor-palette.js';
import { ACCEPTED_IMAGE_TYPES } from './editor-images.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function field(labelText, control) {
  const label = element('label', 'editor-popover__field');
  label.append(element('span', 'editor-popover__label', labelText), control);
  return label;
}

function actionButton(text, className, onClick) {
  const button = element('button', `editor-popover__button ${className || ''}`.trim(), text);
  button.type = 'button';
  button.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

const CITATION_TYPE_LABELS = Object.freeze({
  case: 'Case',
  statute: 'Statute',
  regulation: 'Regulation',
  rule: 'Court rule',
  short: 'Short form (Id., supra)',
  secondary: 'Secondary source',
  other: 'Other',
});

// Puts the caret just after an inline node (a citation, a footnote mark)
// once its editor closes, so the next key types after it instead of
// replacing the selected node.
function focusAfterNode(view, pos) {
  const node = typeof pos === 'number' ? view.state.doc.nodeAt(pos) : null;
  if (node) {
    const after = Math.min(pos + node.nodeSize, view.state.doc.content.size);
    try {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, after)).setMeta('addToHistory', false));
    } catch {
      // Not a text position; leave the selection as it is.
    }
  }
  view.focus();
}

export function createEditorUi({
  getEditor,
  container,
  citationSearch,
  imageStore,
  getInsertContext = () => ({}),
  // The campaign's records a data block can hold (the Sources panel's
  // participants, filings and evidence): [{ id, kind, title, detail, lines }].
  getDataRecords = () => [],
  getTemplateNext = () => null,
  getPageInfo = () => ({ pageAt: () => null, pageStarts: [] }),
  ignoreCitation = () => {},
  onCitationLearned = () => {},
  onImageError = () => {},
  setStatus = () => {},
}) {
  const palette = createPalette(container);
  const popover = createPopover(container);
  const fileInput = element('input', 'editor-image-input');
  fileInput.type = 'file';
  fileInput.accept = ACCEPTED_IMAGE_TYPES.join(',');
  fileInput.multiple = true;
  fileInput.hidden = true;
  container.appendChild(fileInput);

  // Where a palette was opened from, so choosing or closing returns there.
  let origin = null;

  function caretRect(view, pos) {
    try {
      const coords = view.coordsAtPos(pos);
      return { left: coords.left, top: coords.top, bottom: coords.bottom };
    } catch {
      return view.dom.getBoundingClientRect();
    }
  }

  function restoreOrigin(view) {
    if (!origin || view.isDestroyed) return;
    const { from, to } = origin;
    const size = view.state.doc.content.size;
    try {
      const selection = TextSelection.create(view.state.doc, Math.min(from, size), Math.min(to, size));
      view.dispatch(view.state.tr.setSelection(selection).setMeta('addToHistory', false));
    } catch {
      // The positions no longer exist; keep the current selection.
    }
    view.focus();
  }

  function closeToEditor(trigger) {
    return (reason) => {
      const editor = getEditor();
      if (!editor || reason === 'chosen' || reason === 'replaced') return;
      const view = editor.view;
      restoreOrigin(view);
      if (reason === 'literal' && trigger) {
        // The key pressed twice: type it once, as ordinary text.
        view.dispatch(view.state.tr.insertText(trigger));
      }
    };
  }

  // ---------------------------------------------------------------- insert

  function insertItems(query) {
    const editor = getEditor();
    const items = [];
    const next = editor ? getTemplateNext(editor) : null;
    if (next && (!query || `${next.title} next template`.toLowerCase().includes(query.toLowerCase()))) {
      items.push({ id: 'template-next', group: 'Next in this template', label: next.title, detail: 'The next part the template expects', templateItem: next });
    }
    const entries = searchCatalog(query, NODE_CATALOG);
    const ordered = query
      ? entries
      : NODE_GROUPS.flatMap((group) => entries.filter((entry) => entry.group === group));
    ordered.forEach((entry) => items.push({
      id: entry.id,
      group: query ? 'Matches' : entry.group,
      label: entry.label,
      detail: query ? `${entry.group} · ${entry.description}` : entry.description,
      entry,
    }));
    return items;
  }

  function runCatalogEntry(entry, range = null) {
    const editor = getEditor();
    if (!editor) return false;
    if (entry.action === 'citation') {
      openCitationPalette({ range });
      return true;
    }
    if (entry.action === 'image') {
      promptImage();
      return true;
    }
    if (entry.action === 'footnote') return insertFootnote();
    if (entry.action === 'data') {
      openDataPalette({ range });
      return true;
    }
    const context = { ...getInsertContext(), sectionDepth: sectionDepthAt(editor.state) };
    const content = entry.build(context);
    const inserted = entry.inline ? insertInlineContent(editor, content) : insertBlockContent(editor, content);
    if (!inserted) setStatus(`${entry.label} cannot go here. Move the cursor to an empty line and try again.`);
    return inserted;
  }

  function runTemplateItem(item) {
    const editor = getEditor();
    if (!editor) return;
    const content = item.kind
      ? { type: 'legalStructure', attrs: { kind: item.kind, title: item.title }, content: [{ type: 'paragraph' }] }
      : [
        { type: 'heading', attrs: { level: Math.min(6, Math.max(1, Number(item.level) || 2)) }, content: [{ type: 'text', text: item.title }] },
        { type: 'paragraph' },
      ];
    insertBlockContent(editor, content);
  }

  // A data block is filled from a record chosen here, where it is inserted,
  // rather than left empty to be filled from the Sources panel.
  function openDataPalette({ view = getEditor()?.view, range = null } = {}) {
    if (!view) return;
    const selection = range || { from: view.state.selection.from, to: view.state.selection.to };
    origin = selection;
    const insert = (content) => {
      const editor = getEditor();
      if (!editor) return;
      restoreOrigin(editor.view);
      if (!insertBlockContent(editor, content)) setStatus('A data block cannot go here. Move the cursor to an empty line and try again.');
    };
    palette.open({
      title: 'Insert case data',
      placeholder: 'Search participants, filings and evidence',
      anchor: caretRect(view, selection.from),
      search: (query, render) => {
        const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
        const records = getDataRecords().filter((record) => words.every((word) => `${record.kind} ${record.title} ${record.detail || ''}`.toLowerCase().includes(word)));
        const items = [
          ...records.slice(0, 200).map((record) => ({ id: `data:${record.id}`, group: record.kind, label: record.title, detail: record.detail || '', record })),
          { id: 'data:empty', group: 'Other', label: 'Empty data block', detail: 'Fill it in yourself' },
        ];
        const message = getDataRecords().length ? (records.length ? '' : 'No record matches') : 'This campaign has no participants, filings or evidence yet';
        render({ items, status: 'done', message });
      },
      choose: (item) => {
        const record = item.record;
        insert({
          type: 'classActDataContainer',
          attrs: { title: record ? `${record.kind}: ${record.title}` : 'Data block', classActType: 'data', ...(record ? { classActData: { source: record.id } } : {}) },
          content: (record?.lines?.length ? record.lines : ['']).map((line) => ({ type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) })),
        });
      },
      onClose: closeToEditor(null),
    });
  }

  function openInsertPalette({ view, from, to }, trigger = '/') {
    origin = { from, to };
    palette.open({
      trigger,
      title: 'Insert',
      placeholder: 'Search nodes: caption, signature, footnote, picture…',
      anchor: caretRect(view, from),
      search: (query, render) => {
        render({ items: insertItems(query.trim()), status: 'done' });
      },
      choose: (item) => {
        restoreOrigin(view);
        if (item.templateItem) runTemplateItem(item.templateItem);
        else runCatalogEntry(item.entry, origin);
      },
      onClose: closeToEditor(trigger),
    });
  }

  // -------------------------------------------------------------- citations

  function documentCitations() {
    const editor = getEditor();
    if (!editor) return [];
    const doc = editor.state.doc;
    return [
      ...citationNodes(doc).map(({ pos, attrs }) => ({ ...attrs, from: pos, to: pos + doc.nodeAt(pos).nodeSize, atom: true })),
      ...findTextCitations(doc).map(match => ({ text: match.raw, from: match.from, to: match.to })),
    ].sort((a, b) => a.from - b.from);

  }

  function openCitationPalette({ view = getEditor()?.view, from, to, range = null, trigger = '`' } = {}) {
    if (!view) return;
    const selection = range || { from: from ?? view.state.selection.from, to: to ?? view.state.selection.to };
    origin = selection;
    const selectedText = selection.to > selection.from ? view.state.doc.textBetween(selection.from, selection.to, ' ').trim() : '';
    palette.open({
      trigger,
      title: 'Find a citation',
      placeholder: 'Case name or citation, e.g. Twombly or 550 U.S. 544',
      anchor: caretRect(view, selection.from),
      initialQuery: selectedText.length <= 120 ? selectedText : '',
      search: (query, render) => {
        const words = query.toLowerCase().trim().split(/\s+/);
        const hits = query.trim() ? documentCitations().filter(hit => words.every(word => hit.text?.toLowerCase().includes(word))) : [];
        const items = hits.map((hit, index) => ({ id: 'hit:' + hit.from, group: 'In this document', label: hit.text, detail: `Go to occurrence ${index + 1} of ${hits.length}`, hit }));
        if (hits.length) {
          const hit = hits[0];
          view.dispatch(view.state.tr.setSelection(hit.atom ? selectionForItem(view.state.doc, { pos: hit.from, atom: true }) : TextSelection.create(view.state.doc, hit.from, hit.to)).scrollIntoView().setMeta('addToHistory', false));
        }
        return citationSearch.search(query, {
          documentCitations: [],
          onUpdate: result => render({ ...result, items: [...items, ...result.items.map(item => ({ ...item, badge: item.citation.verified ? 'Verified' : '' }))] }),
        });
      },
      choose: (item) => {
        if (item.hit) {
          const hit = item.hit;
          const selection = hit.atom ? selectionForItem(view.state.doc, { pos: hit.from, atom: true }) : TextSelection.create(view.state.doc, hit.from, hit.to);
          view.dispatch(view.state.tr.setSelection(selection).scrollIntoView().setMeta('addToHistory', false));
          view.focus();
          return;
        }
        restoreOrigin(view);
        const editor = getEditor();
        if (!editor) return;
        const inserted = insertInlineContent(editor, citationNodeJson(item.citation), origin);
        if (inserted) {
          rememberCitation(item.citation);
          if (item.citation.verified) onCitationLearned(item.citation.text);
          setStatus(`Citation inserted${item.citation.verified ? ' and verified' : ''}.`);
        } else {
          setStatus('A citation cannot go here. Put the cursor in a paragraph and try again.');
        }
      },
      onClose: closeToEditor(trigger),
    });
  }

  // ------------------------------------------------------------- navigation

  function navigationItems(query) {
    const editor = getEditor();
    if (!editor) return [];
    const { state } = editor;
    const { pageAt, pageStarts } = getPageInfo();
    const items = collectNavigationItems(state.doc, { pageAt });
    const from = state.selection.from;
    const goTo = [
      { id: 'go:start', group: 'Go to', label: 'Start of document', detail: '', pos: 0, depth: 0 },
      { id: 'go:end', group: 'Go to', label: 'End of document', detail: '', pos: state.doc.content.size, depth: 0, end: true },
    ];
    const nextHeading = adjacentHeadingItem(items, from, 1);
    const previousHeading = adjacentHeadingItem(items, from, -1);
    if (nextHeading) goTo.push({ ...nextHeading, id: 'go:next', group: 'Go to', label: 'Next heading', detail: nextHeading.label, depth: 0 });
    if (previousHeading) goTo.push({ ...previousHeading, id: 'go:previous', group: 'Go to', label: 'Previous heading', detail: previousHeading.label, depth: 0 });
    const pages = (pageStarts || []).map((pos, index) => ({ id: `page:${index + 1}`, group: 'Pages', label: `Page ${index + 1}`, detail: '', pos, depth: 0, page: index + 1 }));
    const all = [...goTo, ...items, ...pages];
    const filtered = filterNavigationItems(all, query);
    return NAVIGATION_GROUPS.flatMap((group) => filtered.filter((item) => item.group === group))
      .map((item) => ({ ...item, badge: item.page ? `p. ${item.page}` : '' }));
  }

  function jumpTo(view, item) {
    const { state } = view;
    let selection;
    if (item.end) selection = TextSelection.atEnd(state.doc);
    else if (item.id === 'go:start') selection = TextSelection.atStart(state.doc);
    else selection = selectionForItem(state.doc, item);
    view.dispatch(state.tr.setSelection(selection).scrollIntoView().setMeta('addToHistory', false));
    view.focus();
    const target = view.nodeDOM(item.pos);
    if (target instanceof Element) {
      target.scrollIntoView({ block: 'center' });
      target.classList.add('is-nav-target');
      window.setTimeout(() => target.classList.remove('is-nav-target'), 1400);
    }
  }

  function openNavigationPalette({ view, from, to }, trigger = '\\') {
    origin = { from, to };
    palette.open({
      trigger,
      title: 'Go to',
      placeholder: 'Section, heading, citation, footnote, page…',
      anchor: caretRect(view, from),
      search: (query, render) => {
        const items = navigationItems(query.trim());
        render({ items, status: 'done', message: items.length ? '' : 'Nothing matches' });
      },
      choose: (item) => jumpTo(view, item),
      onClose: closeToEditor(trigger),
    });
  }

  function openTrigger(trigger, context) {
    if (trigger === '/') openInsertPalette(context, '/');
    else if (trigger === '`') openCitationPalette({ ...context, trigger: '`' });
    else if (trigger === '\\') openNavigationPalette(context, '\\');
  }

  // -------------------------------------------------------------- footnotes

  function openFootnoteEditor(pos, { isNew = false } = {}) {
    const editor = getEditor();
    if (!editor) return;
    const view = editor.view;
    const node = view.state.doc.nodeAt(pos);
    const anchor = view.nodeDOM(pos);
    if (!node || node.type.name !== 'legalFootnote' || !(anchor instanceof Element)) return;
    const id = node.attrs.id;
    const findPos = () => {
      let found = null;
      view.state.doc.descendants((child, childPos) => {
        if (found !== null) return false;
        if (child.type.name === 'legalFootnote' && (child.attrs.id === id || childPos === pos)) found = childPos;
        return found === null;
      });
      return found;
    };
    let saved = false;
    popover.open({
      anchor,
      label: `Footnote ${node.attrs.number}`,
      returnFocus: () => focusAfterNode(view, findPos()),
      build: (card, close) => {
        card.appendChild(element('p', 'editor-popover__title', `Footnote ${node.attrs.number}`));
        const note = element('textarea', 'editor-popover__textarea');
        note.rows = 4;
        note.value = node.attrs.note || '';
        note.placeholder = 'Text of the note';
        note.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          }
        });
        const save = () => {
          const current = findPos();
          if (current !== null) {
            const target = view.state.doc.nodeAt(current);
            view.dispatch(view.state.tr.setNodeMarkup(current, undefined, { ...target.attrs, note: note.value.trim() }));
          }
          saved = true;
          close();
          focusAfterNode(view, findPos());
        };
        const actions = element('div', 'editor-popover__actions');
        actions.append(
          actionButton('Done', 'is-primary', save),
          actionButton('Delete footnote', 'is-danger', () => {
            const current = findPos();
            if (current !== null) view.dispatch(view.state.tr.delete(current, current + 1));
            saved = true;
            close();
            view.focus();
          }),
        );
        card.append(field('Note', note), actions, element('p', 'editor-popover__hint', 'Ctrl+Enter to save. The note prints at the foot of this page.'));
      },
      onClose: () => {
        // A footnote inserted and then abandoned without a note is removed,
        // so a stray mark is never left behind.
        if (saved || !isNew) return;
        const current = findPos();
        const target = current !== null ? view.state.doc.nodeAt(current) : null;
        if (target && !String(target.attrs.note || '').trim()) {
          view.dispatch(view.state.tr.delete(current, current + 1).setMeta('addToHistory', false));
        }
      },
    });
  }

  function insertFootnote() {
    const editor = getEditor();
    if (!editor) return false;
    const { from } = editor.state.selection;
    const inserted = insertInlineContent(editor, { type: 'legalFootnote', attrs: { number: 1, note: '' } }, { from: editor.state.selection.to, to: editor.state.selection.to });
    if (!inserted) {
      setStatus('A footnote cannot go here. Put the cursor in a paragraph and try again.');
      return false;
    }
    // The mark sits just before the caret now.
    const pos = editor.state.selection.from - 1;
    window.requestAnimationFrame(() => openFootnoteEditor(pos >= from ? pos : from, { isNew: true }));
    return true;
  }

  // -------------------------------------------------------------- citations

  function openCitationEditor(pos) {
    const editor = getEditor();
    if (!editor) return;
    const view = editor.view;
    const node = view.state.doc.nodeAt(pos);
    const anchor = view.nodeDOM(pos);
    if (!node || node.type.name !== 'legalCitation' || !(anchor instanceof Element)) return;
    popover.open({
      anchor,
      label: 'Edit citation',
      returnFocus: () => focusAfterNode(view, pos),
      build: (card, close) => {
        card.appendChild(element('p', 'editor-popover__title', 'Citation'));
        const text = element('input', 'editor-popover__input');
        text.value = node.attrs.text || '';
        const type = element('select', 'editor-popover__select');
        Object.keys(CITATION_TYPES).forEach((key) => {
          const option = element('option', null, CITATION_TYPE_LABELS[key] || key);
          option.value = key;
          type.appendChild(option);
        });
        type.value = CITATION_TYPES[node.attrs.citationType] ? node.attrs.citationType : 'case';
        const url = element('input', 'editor-popover__input');
        url.type = 'url';
        url.placeholder = 'https://www.courtlistener.com/…';
        url.value = node.attrs.url || '';
        const state = element('p', 'editor-popover__state');
        let verified = Boolean(node.attrs.verified);
        let source = node.attrs.source || null;
        const showState = (message) => {
          state.textContent = message || (verified ? `Verified${source === 'courtlistener' ? ' against CourtListener' : ''}` : 'Not verified');
          state.dataset.verified = String(verified);
        };
        showState();
        const apply = () => {
          const value = text.value.trim();
          if (!value) return;
          const current = view.state.doc.nodeAt(pos);
          if (!current || current.type.name !== 'legalCitation') return;
          const nextUrl = /^https:\/\//i.test(url.value.trim()) ? url.value.trim() : null;
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, {
            ...current.attrs, text: value, citationType: type.value, url: nextUrl, verified, source,
          }));
          rememberCitation({ text: value, citationType: type.value, verified, url: nextUrl });
          close();
          focusAfterNode(view, pos);
        };
        [text, url].forEach((input) => input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            apply();
          }
        }));
        text.addEventListener('input', () => {
          verified = false;
          showState();
        });
        const lookUp = actionButton('Look up', '', async () => {
          showState('Checking CourtListener…');
          try {
            const result = await citationSearch.verify(text.value.trim());
            if (result.verified) {
              verified = true;
              source = 'courtlistener';
              if (result.url) url.value = result.url;
              showState(`Verified: ${[result.caseName, result.year].filter(Boolean).join(', ')}`);
              onCitationLearned(text.value.trim());
            } else {
              verified = false;
              showState(result.message || 'CourtListener did not find this citation.');
            }
          } catch (error) {
            showState(error.status === 429 ? 'CourtListener limit reached. Try again later.' : (error.message || 'CourtListener is unavailable.'));
          }
        });
        const open = actionButton('Open', '', () => {
          const href = url.value.trim();
          if (/^https:\/\//i.test(href)) window.open(href, '_blank', 'noopener');
        });
        const remove = actionButton('Make plain text', 'is-danger', () => {
          const current = view.state.doc.nodeAt(pos);
          if (current) {
            const value = String(current.attrs.text || '').trim();
            view.dispatch(value
              ? view.state.tr.replaceWith(pos, pos + 1, view.state.schema.text(value))
              : view.state.tr.delete(pos, pos + 1));
          }
          close();
          view.focus();
        });
        const actions = element('div', 'editor-popover__actions');
        actions.append(actionButton('Save', 'is-primary', apply), lookUp, open, remove);
        card.append(field('Text', text), field('Type', type), field('Link', url), state, actions);
      },
    });
  }

  // A citation written as plain text, underlined by detection.
  function openDetectedCitation(match, { view, element: anchor }) {
    popover.open({
      anchor,
      label: 'Possible citation',
      returnFocus: () => view.focus(),
      build: (card, close) => {
        card.appendChild(element('p', 'editor-popover__title', 'Possible citation'));
        card.appendChild(element('p', 'editor-popover__text', match.raw));
        const state = element('p', 'editor-popover__state');
        const findRange = () => {
          // The text may have moved since it was clicked.
          const text = view.state.doc.textBetween(match.from, match.to, '', '￼');
          if (text === match.raw) return { from: match.from, to: match.to };
          return null;
        };
        const convert = (citation) => {
          const range = findRange();
          if (!range) {
            close();
            return;
          }
          convertRangeToCitation(view, range, citation);
          rememberCitation(citation);
          close();
          view.focus();
        };
        const actions = element('div', 'editor-popover__actions');
        actions.append(
          actionButton('Make citation', 'is-primary', () => convert({ text: match.raw, citationType: match.citationType, verified: false, source: 'detected' })),
          actionButton('Verify', '', async () => {
            state.textContent = 'Checking CourtListener…';
            try {
              const result = await citationSearch.verify(match.raw);
              if (result.verified) {
                onCitationLearned(match.raw);
                convert({ text: match.raw, citationType: match.citationType, verified: true, url: result.url, source: 'courtlistener' });
              } else {
                state.textContent = result.message || 'CourtListener did not find this citation.';
              }
            } catch (error) {
              state.textContent = error.status === 429 ? 'CourtListener limit reached. Try again later.' : (error.message || 'CourtListener is unavailable.');
            }
          }),
          actionButton('Ignore', '', () => {
            ignoreCitation(match.normalized);
            close();
            view.focus();
          }),
        );
        card.append(state, actions);
      },
    });
  }

  // ------------------------------------------------------------------ links

  function openLinkEditor() {
    const editor = getEditor();
    if (!editor) return;
    const view = editor.view;
    const { from, to } = view.state.selection;
    const existing = editor.getAttributes('link').href || '';
    let anchorRect;
    try {
      const start = view.coordsAtPos(from);
      anchorRect = { left: start.left, top: start.top, bottom: start.bottom };
    } catch {
      anchorRect = view.dom.getBoundingClientRect();
    }
    popover.open({
      anchor: anchorRect,
      label: 'Link',
      returnFocus: () => view.focus(),
      build: (card, close) => {
        card.appendChild(element('p', 'editor-popover__title', existing ? 'Edit link' : 'Add link'));
        const url = element('input', 'editor-popover__input');
        url.type = 'url';
        url.placeholder = 'https://';
        url.value = existing;
        const apply = () => {
          const href = url.value.trim();
          const chain = editor.chain().focus().setTextSelection({ from, to }).extendMarkRange('link');
          if (!href) chain.unsetLink().run();
          else if (!/^(https?:\/\/|mailto:)/i.test(href)) {
            url.setCustomValidity('Use a web address starting with https:// or a mailto: address.');
            url.reportValidity();
            return;
          } else if (from === to && !existing) {
            chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
          } else {
            chain.setLink({ href }).run();
          }
          close();
        };
        url.addEventListener('input', () => url.setCustomValidity(''));
        url.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            apply();
          }
        });
        const actions = element('div', 'editor-popover__actions');
        actions.append(actionButton('Apply', 'is-primary', apply));
        if (existing) {
          actions.append(
            actionButton('Open', '', () => window.open(existing, '_blank', 'noopener')),
            actionButton('Remove link', 'is-danger', () => {
              editor.chain().focus().setTextSelection({ from, to }).extendMarkRange('link').unsetLink().run();
              close();
            }),
          );
        }
        card.append(field('Address', url), actions);
      },
    });
  }

  // --------------------------------------------------------------- pictures

  async function insertImageFiles(files, range = null) {
    const editor = getEditor();
    if (!editor) return 0;
    let count = 0;
    for (const file of Array.from(files || [])) {
      if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) continue;
      try {
        const saved = await imageStore.save(file, getInsertContext());
        if (range && count === 0) {
          const selection = TextSelection.create(editor.state.doc, Math.min(range.from, editor.state.doc.content.size));
          editor.view.dispatch(editor.state.tr.setSelection(selection));
        }
        const alt = String(saved.name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();
        insertBlockContent(editor, { type: 'documentImage', attrs: { assetId: saved.assetId, src: saved.src, alt, width: 100, align: 'center' } });
        count += 1;
      } catch (error) {
        onImageError(error);
      }
    }
    if (count) setStatus(`${count === 1 ? 'Picture' : `${count} pictures`} inserted.`);
    return count;
  }

  function promptImage() {
    const editor = getEditor();
    const range = editor ? { from: editor.state.selection.from } : null;
    fileInput.value = '';
    fileInput.onchange = () => insertImageFiles(fileInput.files, range);
    fileInput.click();
  }

  // -------------------------------------------------------------- clicking

  // Clicks inside the editor on a citation, footnote or link open its
  // editor. Returns true when the click was handled.
  function handleClick(view, pos, event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return false;
    const citation = target.closest('cite[data-legal-citation]');
    const footnote = target.closest('sup[data-legal-footnote]');
    const nodeElement = citation || footnote;
    if (nodeElement) {
      let nodePos = null;
      try {
        nodePos = view.posAtDOM(nodeElement, 0);
      } catch {
        nodePos = null;
      }
      const node = nodePos !== null ? view.state.doc.nodeAt(nodePos) : null;
      const expected = citation ? 'legalCitation' : 'legalFootnote';
      if (node?.type.name !== expected) return false;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)));
      if (citation) openCitationEditor(nodePos);
      else openFootnoteEditor(nodePos);
      return true;
    }
    if (target.closest('a[href]') && (event.metaKey || event.ctrlKey)) {
      window.open(target.closest('a[href]').href, '_blank', 'noopener');
      return true;
    }
    return false;
  }

  return {
    palette,
    popover,
    openTrigger,
    openInsertPalette: (context) => openInsertPalette(context, null),
    openCitationPalette,
    openNavigationPalette: (context) => openNavigationPalette(context, null),
    runCatalogEntry,
    insertFootnote,
    openFootnoteEditor,
    openCitationEditor,
    openDetectedCitation,
    openLinkEditor,
    promptImage,
    insertImageFiles,
    handleClick,
  };
}
