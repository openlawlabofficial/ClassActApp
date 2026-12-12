// electron-builder 26.18.0 selects the original NSIS templates for both
// compiler passes. Redirect only their WinShell calls to our System macros.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function patchWindowsShortcuts() {
  const root = path.dirname(require.resolve('app-builder-lib/package.json'));
  const templates = [
    ['include/installer.nsh', '0e319437dd01dcbf911f3f48f664fde0cefbaef704f1cdb1739f63d563f5d4a0'],
    ['uninstaller.nsh', '9ee2dac4593478083e8aa6f8487287ce9401006ccd50ecc538871d133ea4a42c'],
  ];
  const calls = [
    ['WinShell::SetLnkAUMI', '!insertmacro ClassActSetShortcutId'],
    ['WinShell::UninstShortcut', '!insertmacro ClassActUnpinShortcut'],
    ['WinShell::UninstAppUserModelId', '!insertmacro ClassActRemoveJumpList'],
  ];
  const patches = templates.map(([file, expected]) => {
    const target = path.join(root, 'templates/nsis', file);
    const current = fs.readFileSync(target, 'utf8');
    let original = current;
    for (const [upstream, replacement] of calls) original = original.replaceAll(replacement, upstream);
    if (createHash('sha256').update(original).digest('hex') !== expected) {
      throw new Error('Review the shortcut patch for the changed NSIS template ' + file);
    }
    let patched = original;
    for (const [upstream, replacement] of calls) patched = patched.replaceAll(upstream, replacement);
    return { target, current, patched };
  });
  for (const { target, current, patched } of patches) {
    if (current !== patched) fs.writeFileSync(target, patched);
  }
};
