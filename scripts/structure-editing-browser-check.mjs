// Drives the submission editor in a real browser against an imported
// memorandum and checks the fixes from the editor audit:
//
//   - a block moves by its grip (a drag starts and the drop lands), and a
//     move inside a section keeps the section's heading first;
//   - the Position controls beside the block's configuration move it up,
//     out of its section and into the section above;
//   - a Structure edit is merged into the live document, so a change made
//     to the live document meanwhile (another member's typing, in a shared
//     document) is kept, and switching views with nothing changed changes
//     nothing (no extra empty paragraphs; a deliberate blank line stays);
//   - a new section is named where it is inserted, a paragraph typed as a
//     heading is detected as a section, and lower-case Roman numerals nest;
//   - a data block is filled from a campaign record chosen as it is inserted;
//   - turning citation highlighting off plains inserted citations too;
//   - the view switch keeps its names in a narrow window, and a long picker
//     stays inside the window;
//   - a section's manual formatting reaches its children, and ribbon
//     formatting stays, across view switches, a Structure edit and a reload.
//
//   npm run dev -- --host 127.0.0.1
//   node scripts/structure-editing-browser-check.mjs
// Set CHROMIUM_PATH when Playwright's own browser does not match the
// installed Playwright version; screenshots go to SCREENSHOT_DIR.
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launch, openImportedDocument, dismissToasts } from './lib/editor-session.mjs';

const screenshotDir = process.env.SCREENSHOT_DIR || os.tmpdir();
const { browser, page, errors } = await launch({ height: 1400 });
await openImportedDocument(page, { participants: ['Ana Rivera', 'Ben Okafor'] });

const step = (message) => console.log(`✓ ${message}`);
const view = async (name) => {
  await page.locator(`[data-draft-view="${name === 'structure' ? 'block' : 'document'}"]`).click();
  await page.waitForTimeout(400);
};
const editorJson = () => page.evaluate(() => window.__classactEditor.getJSON());
const editorText = () => page.evaluate(() => window.__classactEditor.getText());
// The open document's stored blocks: each section and paragraph of the
// memorandum, indented by nesting ("S " marks a section).
const storedOutline = async () => {
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const records = JSON.parse(localStorage.getItem('submissions'));
    const record = records[records.length - 1];
    const lines = [];
    const walk = (node, depth) => (node.children || []).forEach((child) => {
      if (child.type !== 'section' && child.type !== 'text') return;
      const text = child.text || child.children?.[0]?.text || '';
      lines.push(`${'  '.repeat(depth)}${child.type === 'section' ? 'S ' : ''}${text.slice(0, 14)}`);
      if (child.type === 'section') walk(child, depth + 1);
    });
    walk(record.draftAst.root.children.find((child) => child.type === 'section'), 0);
    return lines;
  });
};
const argumentChildren = () => page.locator('.draft-block[data-block-label="Argument:"] > .draft-block__children > .draft-block');
const sectionTitles = (locator) => locator.evaluateAll((elements) => elements.map((element) => element.querySelector(':scope > .draft-block__section-title')?.textContent.trim().slice(0, 12) || element.dataset.blockLabel));
// Places the caret at the end of the first text block starting with `start`.
const caretAtEndOf = (start) => page.evaluate((needle) => {
  const editor = window.__classactEditor;
  let end = null;
  editor.state.doc.descendants((node, pos) => {
    if (end === null && node.isTextblock && node.textContent.startsWith(needle)) end = pos + node.nodeSize - 1;
  });
  editor.commands.setTextSelection(end);
  editor.view.focus();
}, start);

// --- Moving blocks -------------------------------------------------------
await view('structure');
{
  const [sectionA, sectionB] = [argumentChildren().nth(0), argumentChildren().nth(1)];
  await sectionA.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await dismissToasts(page);
  const grip = await sectionB.locator(':scope > .draft-block__drag-handle').boundingBox();
  const target = await sectionA.boundingBox();
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  const to = { x: target.x + 60, y: target.y + 12 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let index = 1; index <= 15; index += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * index) / 15, from.y + ((to.y - from.y) * index) / 15);
    await page.waitForTimeout(15);
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
  assert.deepEqual(await sectionTitles(argumentChildren()), ['B. Defendant', 'A. Plaintiff'], 'section B was dragged before A');
  const outline = await storedOutline();
  const argument = outline.indexOf('S III. ARGUMENT');
  assert.deepEqual(outline.slice(argument, argument + 3), ['S III. ARGUMENT', '  III. ARGUMENT', '  S B. Defendant\'s']);
  step('a section moves by its grip, and its parent keeps its heading first');
}
await view('document');
assert.deepEqual((await editorText()).split('\n').filter((line) => /^(III\.|A\. |B\. )/.test(line)).map((line) => line.slice(0, 6)), ['III. A', 'B. Def', 'A. Pla']);
step('Document view shows the moved section');

// --- Position controls ---------------------------------------------------
await view('structure');
{
  const paragraph = page.locator('.draft-block', { hasText: 'The limitation clause' }).last();
  await paragraph.locator(':scope > .draft-block__drag-handle').click();
  const button = (direction) => page.locator(`[data-move-block="${direction}"]`);
  await button('out').waitFor();
  assert.deepEqual(await Promise.all(['up', 'down', 'out', 'in'].map((direction) => button(direction).isDisabled())), [true, true, false, true], 'only "out" applies to the only paragraph of a section');
  await button('out').click();
  let outline = await storedOutline();
  assert.ok(outline.includes('  The limitation'), `moved out of B, into Argument: ${outline.join(' | ')}`);
  await button('in').click();
  outline = await storedOutline();
  assert.ok(outline.includes('    The limitation'), `moved into the section above (B): ${outline.join(' | ')}`);
  await page.screenshot({ path: path.join(screenshotDir, 'structure-position-controls.png') });
  step('Position moves the selected block out of its section and into the section above');
}

// --- A Structure edit and a change to the live document meanwhile --------
{
  const intro = page.locator('.draft-block__content', { hasText: 'Defendant stored' }).first();
  await intro.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' (typed in Structure)');
  await page.waitForTimeout(900);
  // Another member's typing reaches the live document as a transaction.
  await page.evaluate(() => {
    const editor = window.__classactEditor;
    let end = null;
    editor.state.doc.descendants((node, pos) => {
      if (end === null && node.isTextblock && node.textContent.startsWith('Section 4 states')) end = pos + node.nodeSize - 1;
    });
    editor.view.dispatch(editor.state.tr.insertText(' (typed elsewhere)', end));
  });
  await page.waitForTimeout(600);
  await view('document');
  const text = await editorText();
  assert.match(text, /\(typed in Structure\)/);
  assert.match(text, /\(typed elsewhere\)/);
  step('a Structure edit and a change made meanwhile to the live document both stay');
}

// --- View switches change nothing; a blank line stays ---------------------
{
  await caretAtEndOf('The parties signed');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('After a blank line.');
  await page.waitForTimeout(500);
  const before = JSON.stringify(await editorJson());
  for (let index = 0; index < 3; index += 1) {
    await view('structure');
    await view('document');
  }
  assert.equal(JSON.stringify(await editorJson()), before, 'switching views changes nothing');
  const blankBefore = (json) => {
    let found = null;
    const walk = (node, previous) => {
      (node.content || []).forEach((child, index) => {
        if (child.content?.[0]?.text?.startsWith('After a blank line')) found = { blankLinesBefore: child.attrs?.blankLinesBefore || 0, emptyBefore: index > 0 && node.content[index - 1].type === 'paragraph' && !node.content[index - 1].content?.length };
        walk(child);
      });
    };
    walk(json);
    return found;
  };
  const kept = blankBefore(await editorJson());
  assert.ok(kept && (kept.blankLinesBefore > 0 || kept.emptyBefore), `the blank line is there: ${JSON.stringify(kept)}`);
  // A Structure edit elsewhere keeps it too.
  await view('structure');
  await page.locator('.draft-block__content', { hasText: 'The Court should grant' }).first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Edited.');
  await page.waitForTimeout(900);
  await view('document');
  assert.deepEqual(blankBefore(await editorJson()), kept, 'the blank line survives a Structure edit');
  step('switching views changes nothing, and a deliberate blank line stays');
}

// --- Sections ------------------------------------------------------------
{
  await caretAtEndOf('The Court should grant');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.keyboard.type('section');
  await page.locator('.editor-palette__option.is-selected .editor-palette__label', { hasText: /^Section$/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const placeholder = await page.evaluate(() => {
    const { $from } = window.__classactEditor.state.selection;
    const element = window.__classactEditor.view.domAtPos($from.pos).node;
    const heading = (element.nodeType === 1 ? element : element.parentElement).closest('h1, h2, h3, h4, h5, h6');
    return { node: $from.parent.type.name, empty: !$from.parent.textContent, shown: heading ? getComputedStyle(heading, '::before').content : null };
  });
  assert.deepEqual(placeholder, { node: 'heading', empty: true, shown: '"Section title"' });
  assert.doesNotMatch(await editorText(), /NEW SECTION/);
  await page.keyboard.type('V. RELIEF');
  await page.waitForTimeout(500);
  await view('structure');
  assert.ok((await page.locator('#submission-draft-editor .draft-block__section-title').allInnerTexts()).some((title) => title.trim() === 'V. RELIEF'), 'the new section is titled as typed');
  step('a new section is named where it is inserted');

  // A paragraph typed as a heading, and lower-case Roman numerals.
  await view('document');
  await caretAtEndOf('Defendant\'s own logs');
  for (const line of ['a. Notice', 'i. Written Notice', 'Text under i.', 'ii. Oral Notice', 'Text under ii.']) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await page.waitForTimeout(400);
  await page.locator('#draft-tab-special').click();
  await page.locator('#submission-draft-detect-sections').click();
  await page.waitForTimeout(400);
  const outline = await page.evaluate(() => {
    const walk = (node) => {
      const out = [];
      node.forEach((child) => {
        if (child.type.name === 'classActSection') out.push([child.firstChild.textContent.slice(0, 20), walk(child)]);
        else if (child.childCount && !child.isTextblock) out.push(...walk(child));
      });
      return out;
    };
    return walk(window.__classactEditor.state.doc);
  });
  const find = (entries, title) => entries.find(([name]) => name.startsWith(title)) || entries.flatMap(([, children]) => [find(children, title)]).find(Boolean);
  const notice = find(outline, 'a. Notice');
  assert.ok(notice, `typed "a. Notice" is a section: ${JSON.stringify(outline)}`);
  assert.deepEqual(notice[1].map(([name]) => name), ['i. Written Notice', 'ii. Oral Notice']);
  assert.ok(find(outline, '2. Defendant Breach')[1].some(([name]) => name.startsWith('a. Notice')), 'a. nests under 2.');
  step('typed headings are detected as sections; lower-case Roman numerals nest under letters');
}

// --- Data block ----------------------------------------------------------
{
  await caretAtEndOf('Text under ii.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.keyboard.type('data block');
  await page.keyboard.press('Enter');
  await page.locator('.editor-palette__option', { hasText: 'Ben Okafor' }).first().waitFor();
  assert.ok((await page.locator('.editor-palette__option').allInnerTexts()).some((text) => /Empty data block/.test(text)));
  await page.locator('.editor-palette__input').fill('okafor');
  await page.locator('.editor-palette__option', { hasText: 'Ben Okafor' }).first().click();
  await page.waitForTimeout(300);
  const container = page.locator('.tiptap section[data-classact-data]').last();
  assert.match(await container.locator('.classact-data-title').innerText(), /Ben Okafor/);
  assert.match(await container.locator('.classact-data-content').innerText(), /Participant: Ben Okafor/);
  step('a data block is filled from the campaign record chosen as it is inserted');
}

// --- Citation highlighting -------------------------------------------------
{
  await caretAtEndOf('Section 4 states');
  await page.evaluate(() => window.__classactEditor.chain().focus().insertContent([{ type: 'text', text: ' See ' }, { type: 'legalCitation', attrs: { text: '550 U.S. 544', citationType: 'case' } }]).run());
  const citation = page.locator('.tiptap cite[data-legal-citation]').first();
  const look = () => citation.evaluate((element) => { const style = getComputedStyle(element); return { background: style.backgroundColor, border: style.borderBottomWidth, padding: style.paddingLeft }; });
  const on = await look();
  assert.notEqual(on.background, 'rgba(0, 0, 0, 0)');
  await page.locator('#draft-tab-references').click();
  await page.locator('#submission-draft-citations-toggle').click();
  assert.deepEqual(await look(), { background: 'rgba(0, 0, 0, 0)', border: '0px', padding: '0px' });
  await page.locator('#submission-draft-citations-toggle').click();
  assert.deepEqual(await look(), on);
  step('turning citation highlighting off plains inserted citations too');
}

// --- Narrow window: view names; a picker inside the window -----------------
{
  await page.setViewportSize({ width: 900, height: 700 });
  await page.locator('#draft-tab-home').click();
  await page.waitForTimeout(300);
  const names = await page.locator('.draft-view-switch__button span').evaluateAll((spans) => spans.map((span) => [span.textContent, span.offsetWidth > 0]));
  assert.deepEqual(names, [['Document', true], ['Structure', true]]);
  await page.screenshot({ path: path.join(screenshotDir, 'structure-narrow-ribbon.png') });
  // A picker opened low in the window fits in it and scrolls.
  await page.evaluate(() => {
    const editor = window.__classactEditor;
    let end = null;
    editor.state.doc.descendants((node, pos) => { if (node.isTextblock && node.textContent.startsWith('The Court should grant')) end = pos + node.nodeSize - 1; });
    editor.commands.setTextSelection(end);
    editor.view.focus();
    editor.view.domAtPos(end).node.parentElement.scrollIntoView({ block: 'end' });
  });
  await page.mouse.wheel(0, -40);
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const palette = page.locator('.editor-palette');
  await palette.waitFor();
  await page.waitForTimeout(200);
  const box = await palette.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 700 + 1, `the picker is inside the window: ${JSON.stringify(box)}`);
  const list = await page.locator('.editor-palette__list').evaluate((element) => element.scrollHeight > element.clientHeight);
  assert.ok(list, 'the long list scrolls inside the picker');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1400, height: 1400 });
  step('the view switch keeps its names in a narrow window, and a picker stays inside it');
}

// --- Formatting ----------------------------------------------------------
{
  const fonts = () => page.evaluate(() => {
    const find = (start) => [...document.querySelectorAll('.tiptap p, .tiptap h1, .tiptap h2, .tiptap h3, .tiptap h4')].find((element) => element.textContent.startsWith(start));
    const family = (element) => (element ? getComputedStyle(element).fontFamily : null);
    const strong = find('The limitation')?.querySelector('strong');
    return { childOfA: family(find('Section 4 states')), otherSection: family(find('Defendant stored')), ribbon: strong ? [strong.textContent, family(strong.closest('span') || strong)] : null };
  });
  await view('structure');
  const sectionA = page.locator('.draft-block[data-block-label="Section:"]', { hasText: 'A. Plaintiff' }).first();
  await sectionA.locator(':scope > .draft-block__drag-handle').click();
  await page.locator('[data-config-mode="manual"]').click();
  await page.locator('#draft-config-font-family').selectOption('Courier New, monospace');
  await page.waitForTimeout(800);
  await view('document');
  await page.evaluate(() => {
    const editor = window.__classactEditor;
    let from = null;
    editor.state.doc.descendants((node, pos) => { if (from === null && node.isText && node.text.includes('limitation clause')) from = pos + node.text.indexOf('limitation clause'); });
    editor.commands.setTextSelection({ from, to: from + 'limitation clause'.length });
    editor.view.focus();
  });
  await page.locator('#draft-tab-home').click();
  await page.locator('#draft-format-bold').click();
  await page.locator('#draft-font-family').selectOption({ label: 'Georgia' });
  await page.waitForTimeout(500);
  const expected = { childOfA: '"Courier New", monospace', otherSection: '"Times New Roman", serif', ribbon: ['limitation clause', 'Georgia, serif'] };
  assert.deepEqual(await fonts(), expected, 'a section\'s font reaches its children; ribbon formatting applies');
  await view('structure');
  await page.locator('.draft-block__content', { hasText: 'Defendant stored' }).first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Again.');
  await page.waitForTimeout(900);
  await view('document');
  assert.deepEqual(await fonts(), expected, 'formatting stays across view switches and a Structure edit');
  await page.waitForTimeout(1200);
  await page.reload();
  await page.locator('.tiptap p').first().waitFor();
  await page.waitForTimeout(1500);
  assert.deepEqual(await fonts(), expected, 'formatting stays after a reload');
  step('manual section formatting reaches child blocks, and ribbon formatting stays, across views and a reload');
}

assert.deepEqual(errors, []);
await browser.close();
console.log('Structure editing browser check passed.');
