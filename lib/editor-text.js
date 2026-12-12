// Reads a textblock's text with the document position of every character,
// so a match found in plain text (a citation, a search hit) can be turned
// back into a document range. Inline atoms (a citation, a footnote mark)
// read as U+FFFC; text inside an inline container (a caption field) reads
// as ordinary text.

export const OBJECT_CHAR = '￼';

export function textblockText(node, pos) {
  let text = '';
  const positions = [];
  node.descendants((child, childPos) => {
    const absolute = pos + 1 + childPos;
    if (child.isText) {
      for (let index = 0; index < child.text.length; index += 1) positions.push(absolute + index);
      text += child.text;
      return false;
    }
    if (child.isLeaf) {
      positions.push(absolute);
      text += child.type.name === 'hardBreak' ? '\n' : OBJECT_CHAR;
      return false;
    }
    return true;
  });
  return {
    text,
    positions,
    // Document range of text[start, end).
    range(start, end) {
      if (start >= end || end > positions.length) return null;
      return { from: positions[start], to: positions[end - 1] + 1 };
    },
  };
}

// Calls visit(node, pos, reader) for every textblock outside code blocks.
export function eachTextblock(doc, visit) {
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (!node.type.spec.code) visit(node, pos, textblockText(node, pos));
    return false;
  });
}
