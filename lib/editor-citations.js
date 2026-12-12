// Citations in Document view. Text that reads as a citation (see
// lib/citation-detector.js) is underlined as you type; clicking it offers
// to make it a citation node, check it against CourtListener, or ignore it.
// A citation node is the real thing: it carries its type, whether it was
// verified and where, and the "`" search inserts the same node.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { citationTypeFor, detectCitations } from './citation-detector.js';
import { OBJECT_CHAR, eachTextblock } from './editor-text.js';

export const citationDetectionKey = new PluginKey('classActCitationDetection');

const matchCache = new Map();

function cachedMatches(text) {
  if (matchCache.has(text)) return matchCache.get(text);
  const matches = detectCitations(text);
  if (matchCache.size > 4000) matchCache.clear();
  matchCache.set(text, matches);
  return matches;
}

export function clearCitationMatchCache() {
  matchCache.clear();
}

// Citations written as plain text: [{ from, to, raw, normalized, kind,
// citationType }]. Text already inside a citation node, and citations the
// user chose to ignore, are left out.
export function findTextCitations(doc, { isIgnored = () => false } = {}) {
  const found = [];
  eachTextblock(doc, (node, pos, reader) => {
    if (!reader.text.trim()) return;
    cachedMatches(reader.text).forEach((match) => {
      if (match.raw.includes(OBJECT_CHAR) || isIgnored(match.normalized)) return;
      const range = reader.range(match.start, match.end);
      if (!range) return;
      found.push({ ...range, raw: match.raw, normalized: match.normalized, kind: match.kind, citationType: citationTypeFor(match), components: match.components });
    });
  });
  return found;
}

function buildState(doc, options) {
  if (!options.isEnabled()) return { matches: [], decorations: DecorationSet.empty };
  const matches = findTextCitations(doc, { isIgnored: options.isIgnored });
  const decorations = matches.map((match) => Decoration.inline(match.from, match.to, {
    class: 'citation-detected',
    nodeName: 'span',
    'data-citation-detected': match.kind,
    title: 'Possible citation: click to convert, verify or ignore',
  }));
  return { matches, decorations: DecorationSet.create(doc, decorations) };
}

export const CitationDetection = Extension.create({
  name: 'citationDetection',
  addOptions() {
    return {
      isEnabled: () => true,
      isIgnored: () => false,
      // (match, { view, event }) => void
      onActivate: null,
      // (count of detected text citations, count of citation nodes) => void
      onCount: null,
    };
  },
  addProseMirrorPlugins() {
    const { options } = this;
    const countNodes = (doc) => {
      let count = 0;
      doc.descendants((node) => { if (node.type.name === 'legalCitation') count += 1; });
      return count;
    };
    return [new Plugin({
      key: citationDetectionKey,
      state: {
        init: (_, state) => buildState(state.doc, options),
        apply: (tr, value, _old, state) => {
          if (tr.docChanged || tr.getMeta(citationDetectionKey)) return buildState(state.doc, options);
          return value;
        },
      },
      props: {
        decorations: (state) => citationDetectionKey.getState(state).decorations,
        handleClick: (view, pos, event) => {
          if (!options.onActivate) return false;
          const target = event.target instanceof Element ? event.target.closest('[data-citation-detected]') : null;
          if (!target) return false;
          const match = citationDetectionKey.getState(view.state).matches.find((entry) => pos >= entry.from && pos <= entry.to);
          if (!match) return false;
          options.onActivate(match, { view, event, element: target });
          return false;
        },
      },
      view: (view) => {
        let last = null;
        const report = () => {
          const detected = citationDetectionKey.getState(view.state).matches.length;
          const nodes = countNodes(view.state.doc);
          const key = `${detected}:${nodes}`;
          if (key !== last) {
            last = key;
            options.onCount?.(detected, nodes);
          }
        };
        report();
        return { update: report };
      },
    })];
  },
});

// Re-runs detection, e.g. after the switch or the ignore list changed.
export function refreshCitationDetection(view) {
  if (!view || view.isDestroyed) return;
  view.dispatch(view.state.tr.setMeta(citationDetectionKey, true).setMeta('addToHistory', false));
}

export function citationNodeJson(citation) {
  return {
    type: 'legalCitation',
    attrs: {
      text: citation.text,
      citationType: citation.citationType || 'case',
      verified: Boolean(citation.verified),
      url: citation.url || null,
      source: citation.source || null,
    },
  };
}

// Turns a detected range of text into a citation node, keeping the text
// as written.
export function convertRangeToCitation(view, { from, to }, citation) {
  const { state } = view;
  const node = state.schema.nodeFromJSON(citationNodeJson(citation));
  view.dispatch(state.tr.replaceWith(from, to, node));
}

// Every citation node, in document order: { pos, attrs }.
export function citationNodes(doc) {
  const nodes = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'legalCitation') nodes.push({ pos, attrs: node.attrs });
  });
  return nodes;
}

// Turns every citation node back into its text.
export function unwrapAllCitations(view) {
  const { state } = view;
  const tr = state.tr;
  citationNodes(state.doc).reverse().forEach(({ pos, attrs }) => {
    const text = String(attrs.text || '').trim();
    if (text) tr.replaceWith(pos, pos + 1, state.schema.text(text));
    else tr.delete(pos, pos + 1);
  });
  if (tr.docChanged) view.dispatch(tr);
  return tr.docChanged;
}
