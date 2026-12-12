import { html } from 'lit-html';

/**
 * Returns `text` with every case-insensitive occurrence of `query` wrapped
 * in <mark>. Works on the raw text, so the output is always escaped.
 */
export function highlight(text, query) {
  const value = String(text ?? '');
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return value;
  const haystack = value.toLowerCase();
  const parts = [];
  let from = 0;
  let index = haystack.indexOf(needle, from);
  while (index !== -1) {
    if (index > from) parts.push(value.slice(from, index));
    parts.push(html`<mark>${value.slice(index, index + needle.length)}</mark>`);
    from = index + needle.length;
    index = haystack.indexOf(needle, from);
  }
  if (from < value.length) parts.push(value.slice(from));
  return parts;
}
