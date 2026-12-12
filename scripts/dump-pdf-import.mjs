// Prints what the RECAP/PDF importer builds from a PDF: `lines` shows the
// raw positioned lines, the default shows the converted document outline.
//   node scripts/dump-pdf-import.mjs path/to/filing.pdf [lines|outline|json]
import { layoutPagesToTiptapDocument } from '../lib/pdf-layout-structure.js';
import { loadPdfPageLayouts, outlineDocument } from './lib/pdf-fixtures.mjs';

const [file, mode = 'outline'] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node scripts/dump-pdf-import.mjs <file.pdf> [lines|outline|json]');
  process.exit(1);
}
const pageLayouts = await loadPdfPageLayouts(file);
if (mode === 'lines') {
  pageLayouts.forEach((page, index) => {
    console.log(`--- page ${index + 1} (${page.width}x${page.height})`);
    page.lines.forEach((line) => console.log(`${line.top.toFixed(1).padStart(7)} L${line.left.toFixed(1).padStart(6)} R${line.right.toFixed(1).padStart(6)} fs${line.fontSize.toFixed(1)}${line.bold ? ' B' : ''}${line.italic ? ' I' : ''} | ${line.runs.map((run) => `[${run.left.toFixed(0)}-${run.right.toFixed(0)}]${run.text}`).join(' ')}`));
  });
} else {
  const doc = layoutPagesToTiptapDocument(pageLayouts);
  if (mode === 'json') console.log(JSON.stringify(doc, null, 2));
  else console.log(outlineDocument(doc).join('\n'));
}
