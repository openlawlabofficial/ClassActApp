/**
 * How a built macOS app is signed, read from the app itself, as JSON for
 * the release notes (release-notes.mjs), which must not guess:
 *
 *   node scripts/desktop/signing-status.mjs <ClassAct.app>
 *   → { "platform": "mac", "signed": true|false, "notarized": true|false, "adhoc": …, "signer": "Name (TEAMID)" | null }
 *
 * "signed" means a Developer ID signature (an ad-hoc signature only lets
 * Apple Silicon run the app); "notarized" means Gatekeeper accepts it as
 * notarised. (The workflow reads Windows signatures with PowerShell.)
 */
import { spawnSync } from 'node:child_process';

const app = process.argv[2];
if (!app || process.platform !== 'darwin') {
  console.error('Usage (macOS): node scripts/desktop/signing-status.mjs <ClassAct.app>');
  process.exit(2);
}
const output = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return `${result.stdout || ''}${result.stderr || ''}`;
};
const details = output('codesign', ['-dv', '--verbose=4', app]);
const signer = /^Authority=Developer ID Application: (.+)$/m.exec(details)?.[1] || null;
const assessment = signer ? output('spctl', ['--assess', '--type', 'execute', '-vv', app]) : '';
const report = {
  platform: 'mac',
  signed: Boolean(signer),
  notarized: /source=Notarized Developer ID/.test(assessment),
  adhoc: /^Signature=adhoc$/m.test(details),
  signer,
};
console.log(JSON.stringify(report, null, 2));
