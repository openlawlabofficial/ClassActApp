// Reads the editable fields out of a structured node (a caption, a
// signature block) the way the structure view presents them.
//
// A field group is one value the source printed across several lines -- a
// party name wrapping over three caption rows, a signer's address. Each
// line stays a separate documentField in its own row so the page keeps its
// shape; this module merges a group back into one value (lines joined with
// "\n") at the position of its first member, and splits an edited value
// back across the group's members.

function fieldText(node) {
  return (node?.content || [])
    .map((child) => (child.type === 'hardBreak' ? '\n' : (child.text || '')))
    .join('');
}

function humanize(value) {
  return String(value || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

export function parseFieldOptions(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Walks a node in document order and returns the parts the structure view
// shows: fields (grouped fields merged), template text between them, and
// drawn furniture. `structuralLabels` maps a structural role to its label.
export function collectFieldParts(node, { structuralLabels = {} } = {}) {
  const parts = [];
  const groups = new Map();
  const pushText = (text) => {
    const value = String(text || '');
    if (!value.trim()) return;
    const last = parts[parts.length - 1];
    if (last?.kind === 'text') last.text = `${last.text} ${value.trim()}`;
    else parts.push({ kind: 'text', text: value.trim() });
  };
  const walk = (current) => {
    if (!current) return;
    if (current.type === 'documentField') {
      const attrs = current.attrs || {};
      const value = fieldText(current);
      const group = attrs.group || null;
      if (group && groups.has(group)) {
        const part = groups.get(group);
        part.ids.push(attrs.id || '');
        part.values.push(value);
        part.value = part.values.join('\n');
        part.fieldType = 'multiline';
        return;
      }
      const part = {
        kind: 'field',
        id: attrs.id || '',
        ids: [attrs.id || ''],
        values: [value],
        group,
        name: attrs.fieldName || '',
        label: attrs.fieldLabel || humanize(attrs.fieldName || 'Field'),
        fieldType: attrs.fieldType || 'text',
        options: parseFieldOptions(attrs.fieldOptions),
        value,
      };
      if (group) groups.set(group, part);
      parts.push(part);
      return;
    }
    if (current.type === 'structuralElement') {
      const role = current.attrs?.structuralRole || 'caption-rule';
      // A caption's brace repeats on every row; listing each one says
      // nothing the boundary rule does not.
      if (role === 'caption-brace') return;
      parts.push({ kind: 'structural', role, label: structuralLabels[role] || humanize(role) });
      return;
    }
    if (current.type === 'text') {
      pushText(current.text);
      return;
    }
    (current.content || []).forEach(walk);
  };
  (node?.content || []).forEach(walk);
  return parts;
}

// [[fieldName, value], ...] in document order, grouped fields merged.
export function fieldValues(node) {
  return collectFieldParts(node).filter((part) => part.kind === 'field').map((part) => [part.name, part.value]);
}

// Splits an edited group value across the group's members, one line each.
// Extra lines stay with the last member (its row grows); a member with no
// line left becomes empty but keeps its slot.
export function distributeGroupValue(memberCount, value) {
  const lines = String(value ?? '').split('\n');
  if (memberCount <= 1) return [lines.join('\n')];
  return Array.from({ length: memberCount }, (_, index) => {
    if (index < memberCount - 1) return lines[index] ?? '';
    return lines.slice(index).join('\n');
  });
}
