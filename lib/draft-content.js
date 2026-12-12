/** Distinguishes a schema-required empty paragraph from user-authored draft
 * content. ProseMirror documents always contain a valid root, so object/AST
 * presence alone cannot determine whether drafting has begun. */
export function hasMeaningfulDraftContent(submission) {
  if (!submission) return false;
  const documentJson = submission.document;
  if (documentJson?.type === 'doc') {
    let meaningful = false;
    const walk = (node) => {
      if (meaningful || !node) return;
      if (node.type === 'text' && String(node.text || '').trim()) meaningful = true;
      else if (!['doc', 'paragraph', 'hardBreak'].includes(node.type)) meaningful = true;
      (node.content || []).forEach(walk);
    };
    walk(documentJson);
    return meaningful;
  }
  return Boolean(
    String(submission.draftText || '').trim()
    || String(submission.draftContent || '').replace(/<[^>]*>/g, '').trim(),
  );
}
