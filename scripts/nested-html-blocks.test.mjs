import assert from 'node:assert/strict';
import { htmlToTiptapDocument } from '../lib/document-template-converter.js';

function mockElement(tagName, ownText, parentElement = null) {
  const children = [];
  const element = {
    tagName,
    ownText,
    children,
    parentElement,
    get textContent() {
      return this.ownText + this.children.map((child) => child.textContent).join('');
    },
    cloneNode() {
      return cloneElement(this);
    },
    querySelectorAll(selector) {
      return descendants(this).filter((child) => child.tagName.toLowerCase() === selector);
    },
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    },
    closest(selector) {
      return selector.toLowerCase().split(',').includes(this.tagName.toLowerCase())
        ? this
        : this.parentElement?.closest(selector) || null;
    },
  };
  parentElement?.children.push(element);
  return element;
}

function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

function cloneElement(element, parentElement = null) {
  const clone = mockElement(element.tagName, element.ownText, parentElement);
  element.children.forEach((child) => cloneElement(child, clone));
  return clone;
}

const quote = mockElement('BLOCKQUOTE', '');
const quotedParagraph = mockElement('P', 'quoted text', quote);
const listItem = mockElement('LI', '');
const listedParagraph = mockElement('P', 'listed text', listItem);
const parentListItem = mockElement('LI', '');
const parentParagraph = mockElement('P', 'Parent', parentListItem);
const childListItem = mockElement('LI', '', parentListItem);
const childParagraph = mockElement('P', 'Child', childListItem);

class NestedBlockParser {
  parseFromString() {
    return { body: { querySelectorAll: () => [
      quote, quotedParagraph, listItem, listedParagraph,
      parentListItem, parentParagraph, childListItem, childParagraph,
    ] } };
  }
}

const converted = htmlToTiptapDocument(
  '<blockquote><p>quoted text</p></blockquote><li><p>listed text</p></li>',
  NestedBlockParser,
);

assert.deepEqual(converted.content.map((node) => node.content[0].text), [
  'quoted text',
  '• listed text',
  '• Parent',
  '• Child',
]);
console.log('Nested HTML block conversion test passed.');
