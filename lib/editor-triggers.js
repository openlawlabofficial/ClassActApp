// The editor's three trigger keys. Typed in Document view they open a
// palette instead of entering the character, so nothing is left in the
// document: "/" inserts a node, "`" finds a citation, "\" jumps to a part of
// the document. Each can be switched off in Editor settings, after which the
// key types its character like any other.
//
// "/" opens only at the start of a line or after a space, so "and/or",
// "1/2" and web addresses type normally. "`" and "\" are not used in legal
// prose and open anywhere. In an open palette, pressing the same key again
// with nothing typed closes it and types the character once.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export const TRIGGERS = Object.freeze({
  '/': { id: 'insert', label: 'Insert', settingLabel: '“/” opens the insert menu' },
  '`': { id: 'citation', label: 'Citation search', settingLabel: '“`” opens citation search' },
  '\\': { id: 'navigate', label: 'Go to', settingLabel: '“\\” opens quick navigation' },
});

export const DEFAULT_TRIGGER_SETTINGS = Object.freeze({ insert: true, citation: true, navigate: true });

export function normalizeTriggerSettings(value) {
  const settings = { ...DEFAULT_TRIGGER_SETTINGS };
  Object.keys(settings).forEach((key) => {
    if (typeof value?.[key] === 'boolean') settings[key] = value[key];
  });
  return settings;
}

// Whether the key opens its palette, given the text before the caret in
// the same textblock.
export function triggerAllowed(trigger, textBefore) {
  if (!TRIGGERS[trigger]) return false;
  if (trigger === '/') return textBefore === '' || /\s$/.test(textBefore);
  return true;
}

export const triggerPluginKey = new PluginKey('classActTriggers');

export const EditorTriggers = Extension.create({
  name: 'editorTriggers',
  addOptions() {
    return {
      // (trigger) => boolean: the key's Editor settings switch.
      isEnabled: () => true,
      // (trigger, { view, from, to }) => void: open the palette.
      onTrigger: null,
    };
  },
  addKeyboardShortcuts() {
    // The palettes also open from the keyboard whatever the switches say.
    const open = (trigger) => () => {
      const { view } = this.editor;
      const { from, to } = view.state.selection;
      this.options.onTrigger?.(trigger, { view, from, to, shortcut: true });
      return Boolean(this.options.onTrigger);
    };
    return { 'Mod-/': open('/'), 'Mod-\\': open('\\'), 'Mod-Shift-k': open('`') };
  },
  addProseMirrorPlugins() {
    const { options } = this;
    return [new Plugin({
      key: triggerPluginKey,
      props: {
        handleTextInput: (view, from, to, text) => {
          if (!TRIGGERS[text] || !options.onTrigger || !options.isEnabled(text)) return false;
          const { $from } = view.state.selection;
          if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
          if (!triggerAllowed(text, before)) return false;
          options.onTrigger(text, { view, from, to });
          return true;
        },
      },
    })];
  },
});
