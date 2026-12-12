// Loads a PDF in Node the same way app.js extractPdfText does in the
// browser (pdf.js text content, resolved fonts, lib/pdf-text-layout.js line
// building), so regression tests run the importer on real geometry.
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPageLayout } from '../../lib/pdf-text-layout.js';

export async function loadPdfPageLayouts(filePath) {
  const data = new Uint8Array(fs.readFileSync(filePath));
  const pdf = await pdfjs.getDocument({ data, verbosity: 0, isEvalSupported: false }).promise;
  const pageLayouts = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number);
    await page.getOperatorList();
    const content = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    const fontFor = (item) => { try { return page.commonObjs.get(item.fontName); } catch { return null; } };
    const { width, height, lines } = buildPageLayout({ items: content.items, width: viewport.width, height: viewport.height, fontFor, viewport });
    pageLayouts.push({ width, height, lines });
  }
  await pdf.destroy();
  return pageLayouts;
}

const textOf = (node) => (node?.type === 'text' ? node.text || '' : node?.type === 'hardBreak' ? '\n' : (node?.content || []).map(textOf).join(''));

// A compact, line-per-node outline of a converted document: node type,
// alignment, fields and text. Used for golden comparisons and by
// scripts/dump-pdf-import.mjs for inspection.
export function outlineDocument(doc) {
  const lines = [];
  const groups = new Map();
  const groupLabel = (group) => {
    if (!groups.has(group)) groups.set(group, groups.size + 1);
    return groups.get(group);
  };
  const visit = (node, depth) => {
    const pad = '  '.repeat(depth);
    const attrs = node.attrs || {};
    const tags = [
      attrs.textAlign && `align=${attrs.textAlign}`,
      attrs.structuralRole && `role=${attrs.structuralRole}`,
      attrs.lineRole && `line=${attrs.lineRole}`,
      attrs.sourcePage && `p${attrs.sourcePage}`,
      attrs.lineSpacing && `spacing=${attrs.lineSpacing}`,
      attrs.indent && `indent=${attrs.indent}`,
      attrs.firstLineIndent && `first=${attrs.firstLineIndent}`,
      attrs.spaceBefore != null && `before=${attrs.spaceBefore}`,
    ].filter(Boolean).join(' ');
    if (['paragraph', 'heading', 'splitLineSegment'].includes(node.type)) {
      const fields = [];
      const collect = (child) => {
        if (child.type === 'documentField') fields.push(`${child.attrs.fieldName}${child.attrs.group ? `#${groupLabel(child.attrs.group)}` : ''}=${JSON.stringify(textOf(child))}`);
        (child.content || []).forEach(collect);
      };
      collect(node);
      lines.push(`${pad}${node.type}${tags ? ` ${tags}` : ''} :: ${JSON.stringify(textOf(node))}${fields.length ? `  {${fields.join(', ')}}` : ''}`);
      return;
    }
    const extra = Object.entries(attrs)
      .filter(([key, value]) => !['id', 'textAlign', 'gap', 'structuralRole', 'lineRole', 'sourcePage', 'lineSpacing', 'title', 'indent', 'firstLineIndent', 'spaceBefore'].includes(key) && value != null && value !== '')
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`);
    lines.push(`${pad}${node.type}${tags ? ` ${tags}` : ''}${extra.length ? ` ${extra.join(' ')}` : ''}`);
    (node.content || []).forEach((child) => visit(child, depth + 1));
  };
  (doc?.content || []).forEach((node) => visit(node, 0));
  return lines;
}

export { textOf };
