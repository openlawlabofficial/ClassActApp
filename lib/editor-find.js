// Find and replace in Document view. Matches are highlighted as
// decorations, the current one more strongly, and replacing goes through
// ordinary transactions so it can be undone.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { eachTextblock } from './editor-text.js';

export const findPluginKey = new PluginKey('classActFindReplace');

const EMPTY = Object.freeze({ query: '', caseSensitive: false, wholeWord: false, matches: [], current: -1, decorations: DecorationSet.empty });

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findMatches(doc, query, { caseSensitive = false, wholeWord = false } = {}) {
  if (!query) return [];
  const source = wholeWord ? `\\b${escapeRegExp(query)}\\b` : escapeRegExp(query);
  const pattern = new RegExp(source, caseSensitive ? 'g' : 'gi');
  const matches = [];
  eachTextblock(doc, (node, pos, reader) => {
    pattern.lastIndex = 0;
    let match = pattern.exec(reader.text);
    while (match) {
      if (match[0].length) {
        const range = reader.range(match.index, match.index + match[0].length);
        if (range) matches.push(range);
      } else {
        pattern.lastIndex += 1;
      }
      match = pattern.exec(reader.text);
    }
  });
  return matches;
}

function build(doc, query, options, current) {
  const matches = findMatches(doc, query, options);
  const index = matches.length ? Math.max(0, Math.min(current, matches.length - 1)) : -1;
  const decorations = DecorationSet.create(doc, matches.map((match, matchIndex) => Decoration.inline(match.from, match.to, {
    class: matchIndex === index ? 'find-match find-match--current' : 'find-match',
  })));
  return { query, ...options, matches, current: index, decorations };
}

export const FindReplace = Extension.create({
  name: 'findReplace',
  addOptions() {
    return { onChange: null };
  },
  addProseMirrorPlugins() {
    const { options } = this;
    return [new Plugin({
      key: findPluginKey,
      state: {
        init: () => EMPTY,
        apply: (tr, value, _old, state) => {
          const meta = tr.getMeta(findPluginKey);
          if (meta) {
            if (meta.clear) return EMPTY;
            const next = { ...value, ...meta };
            return build(state.doc, next.query, { caseSensitive: next.caseSensitive, wholeWord: next.wholeWord }, next.current ?? 0);
          }
          if (tr.docChanged && value.query) {
            return build(state.doc, value.query, { caseSensitive: value.caseSensitive, wholeWord: value.wholeWord }, value.current);
          }
          return value;
        },
      },
      props: {
        decorations: (state) => findPluginKey.getState(state).decorations,
      },
      view: () => ({
        update: (view, previous) => {
          const current = findPluginKey.getState(view.state);
          if (current !== findPluginKey.getState(previous)) options.onChange?.(current);
        },
      }),
    })];
  },
});

export function getFindState(state) {
  return findPluginKey.getState(state) || EMPTY;
}

export function setFindQuery(view, query, options = {}) {
  view.dispatch(view.state.tr.setMeta(findPluginKey, { query, current: 0, ...options }).setMeta('addToHistory', false));
}

export function clearFind(view) {
  view.dispatch(view.state.tr.setMeta(findPluginKey, { clear: true }).setMeta('addToHistory', false));
}

function select(view, index) {
  const findState = getFindState(view.state);
  const match = findState.matches[index];
  if (!match) return;
  const tr = view.state.tr.setMeta(findPluginKey, { current: index }).setMeta('addToHistory', false);
  tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
  view.dispatch(tr.scrollIntoView());
}

export function findStep(view, direction) {
  const { matches, current } = getFindState(view.state);
  if (!matches.length) return;
  select(view, (current + direction + matches.length) % matches.length);
}

export function replaceCurrent(view, replacement) {
  const { matches, current } = getFindState(view.state);
  const match = matches[current];
  if (!match) return;
  const { state } = view;
  const tr = replacement
    ? state.tr.replaceWith(match.from, match.to, state.schema.text(replacement, state.doc.resolve(match.from).marks()))
    : state.tr.delete(match.from, match.to);
  view.dispatch(tr);
  // The decorations were rebuilt; move to the match now at this index.
  const next = getFindState(view.state);
  if (next.matches.length) select(view, Math.min(current, next.matches.length - 1));
}

export function replaceAll(view, replacement) {
  const { matches } = getFindState(view.state);
  if (!matches.length) return 0;
  const { state } = view;
  const tr = state.tr;
  matches.slice().reverse().forEach((match) => {
    if (replacement) tr.replaceWith(match.from, match.to, state.schema.text(replacement, state.doc.resolve(match.from).marks()));
    else tr.delete(match.from, match.to);
  });
  view.dispatch(tr);
  return matches.length;
}
