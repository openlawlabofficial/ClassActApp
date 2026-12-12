/**
 * The release page people see before downloading: which one file to get,
 * what the operating system will say about it (from how this release was
 * actually signed), a short installation checklist per system, and how to
 * check the download. Also writes SHA256SUMS.txt for every file.
 *
 *   node scripts/desktop/release-notes.mjs --dir release --version 1.2.3 \
 *     --repo owner/repo --source-repo owner/repo --source-public true \
 *     --commit <sha> --run-url <url> --attested false \
 *     --signing release/signing-windows.json,release/signing-mac.json \
 *     --notes release-notes.md --sums release/SHA256SUMS.txt [--summary "$GITHUB_STEP_SUMMARY"]
 *
 * Signing files (written by the workflow from the built files themselves):
 *   signing-windows.json  { "signed": bool, "signer": "Name" | null }
 *   signing-mac.json      { "signed": bool, "notarized": bool, "signer": "Name" | null }
 * A missing or unreadable signing file is an error: the notes must not
 * guess. "Open-source" and "public source" are said only when the source
 * repository is public and has a licence file.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { releaseFiles } from './release-files.mjs';

const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'COPYING'];

export function formatSize(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

/** sha256sum's format, so `sha256sum -c SHA256SUMS.txt` works. */
export function sumsText(entries) {
  return `${entries.map(({ file, sha256 }) => `${sha256}  ${file}`).join('\n')}\n`;
}

function sourceSentence({ sourceRepo, sourcePublic, licensed, commit, runUrl }) {
  const short = (commit || '').slice(0, 7);
  if (sourcePublic && sourceRepo) {
    const repoUrl = `https://github.com/${sourceRepo}`;
    const built = commit ? ` These files were built from commit [\`${short}\`](${repoUrl}/commit/${commit})${runUrl ? ` by [this workflow run](${runUrl})` : ''}.` : '';
    return `ClassAct is free, independent${licensed ? ', open-source' : ''} software. Its source code and the automated workflow that builds every download are public at [${sourceRepo}](${repoUrl}).${built}`;
  }
  return `ClassAct is free, independent software.${commit ? ` These files were built automatically from commit \`${short}\` by the project's release workflow.` : ''}`;
}

/**
 * @param {object} input
 * @param {string} input.version
 * @param {string} input.repo            owner/repo the release is published to
 * @param {Array<{file: string, size: number, sha256: string}>} input.files   every file in the release
 * @param {{windows: {signed: boolean, signer?: string|null}, mac: {signed: boolean, notarized: boolean, signer?: string|null}}} input.signing
 * @param {{sourceRepo?: string, sourcePublic?: boolean, licensed?: boolean, commit?: string, runUrl?: string}} [input.source]
 * @param {boolean} [input.attested]
 */
export function renderNotes({ version, repo, files, signing, source = {}, attested = false }) {
  const { downloads, updates } = releaseFiles(version);
  const byName = new Map(files.map((entry) => [entry.file, entry]));
  for (const { file } of downloads) if (!byName.has(file)) throw new Error(`missing download: ${file}`);
  const url = (file) => `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(file)}`;
  const link = (file) => `[${file}](${url(file)})`;
  const find = (id) => downloads.find((entry) => entry.id === id);
  const win = signing.windows;
  const mac = signing.mac;
  const macTrusted = mac.signed && mac.notarized;
  const lines = [];
  const push = (...items) => lines.push(...items);

  const heading = {
    windows: '**Windows** 10 or 11',
    'mac-apple': '**Mac** with Apple silicon',
    'mac-intel': '**Mac** with an Intel processor',
    'deb-x64': '**Linux**: Ubuntu, Debian, Linux Mint, Pop!_OS',
    'appimage-x64': '**Linux**: other distributions',
  };
  push('Choose the **one file** for your computer. The remaining files support updates, verification and attribution. For a normal installation you don’t need to download them.', '');
  push('| Your computer | Download | Size |', '| --- | --- | --- |');
  for (const entry of downloads.filter((item) => item.recommended)) {
    push(`| ${heading[entry.id]}<br><sub>${entry.detail}</sub> | ${link(entry.file)} | ${formatSize(byName.get(entry.file).size)} |`);
  }
  push('', `On a 64-bit ARM Linux computer, use ${link(find('deb-arm64').file)} or ${link(find('appimage-arm64').file)} instead.`, '');
  push('**Which Mac do I have?** Choose Apple menu  › **About This Mac**. “Chip: Apple M1” (or M2, M3 and so on) means Apple silicon; “Processor: … Intel” means Intel.', '');

  push('### Before you install', '', sourceSentence(source), '');
  push('ClassAct works on your own computer. Your campaigns, documents and settings stay there, and installing, updating or uninstalling ClassAct never removes them.', '');
  push(win.signed
    ? `- **Windows:** the installer is code-signed by **${win.signer}**. Windows may still ask you to confirm before it runs; check that it names this publisher.`
    : '- **Windows:** this installer is **not code-signed**, so Windows SmartScreen may show **“Windows protected your PC”** and **“Unknown publisher”** before it opens. That means Windows does not recognise the publisher. It does not mean a problem was found. The steps below show what to do.');
  push(macTrusted
    ? `- **macOS:** ClassAct is signed by **${mac.signer}** and **notarised by Apple**.`
    : '- **macOS:** ClassAct is **not notarised by Apple**, so the first time you open it macOS says it **“could not verify”** ClassAct. That means Apple has not checked this copy. It does not mean a problem was found. The steps below use Apple’s own **Open Anyway** setting, for ClassAct only.');
  push('- **Linux:** packages are not signed. You can confirm your download with its SHA-256 checksum (below).', '');
  push('Never turn off your computer’s security protections to install ClassAct. If an antivirus program reports that it **found a threat** in a ClassAct download (which is different from the “unrecognised” messages above), do not open the file: delete it and report it to the project.', '');

  // Windows checklist.
  const setup = find('windows').file;
  push('### Install', '');
  if (source.sourcePublic && source.sourceRepo) {
    push(`The [installation guide](https://github.com/${source.sourceRepo}/blob/${source.commit || `v${version}`}/docs/install/README.md) explains each step in more detail.`, '');
  }
  push('<details><summary><b>Windows</b></summary>', '');
  push(`1. Download **${setup}**.`);
  push('2. Optional: check the download (see *Check your download* below).');
  push('3. Open the file from your Downloads folder.');
  push(win.signed
    ? `   - If **Windows protected your PC** appears, click **More info**, check that the publisher is **${win.signer}**, then click **Run anyway**.`
    : `   - If **Windows protected your PC** appears, click **More info**. Check the app is **${setup}** (the publisher shows as *Unknown publisher* because this release is not code-signed), then click **Run anyway**.`);
  push('   - If your browser says the file “isn’t commonly downloaded”, choose to keep it. In Microsoft Edge: **…** › **Keep**, then **Show more** › **Keep anyway**.');
  push('4. In the installer, click **Next**, choose whether you want a desktop shortcut, then click **Install**. Administrator rights are not needed.');
  push('5. Click **Finish** with **Open ClassAct now** ticked. Later, open ClassAct from the Start menu.', '', '</details>', '');

  // macOS checklist.
  push('<details><summary><b>macOS</b></summary>', '');
  push(`1. Download the disk image for your Mac: ${find('mac-apple').file} (Apple silicon) or ${find('mac-intel').file} (Intel).`);
  push('2. Optional: check the download (see *Check your download* below).');
  push('3. Open the disk image and drag **ClassAct** onto **Applications**.');
  push('4. Open ClassAct from Applications or Launchpad, then eject the ClassAct disk.');
  push(macTrusted
    ? '5. The first time, macOS asks whether you want to open an app downloaded from the internet: click **Open**.'
    : '5. The first time, macOS says **“ClassAct” Not Opened** because Apple could not verify it. Click **Done**. Then open **System Settings** › **Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to the message about ClassAct. Enter your password, then click **Open Anyway** again. This is needed once for each new version.');
  push('6. macOS may ask once to let ClassAct use your keychain (it protects saved credentials there) and to accept incoming network connections (for sharing workspaces). Both are expected.', '');
  if (!macTrusted) push('If macOS says ClassAct **“is damaged and can’t be opened”**, the download is incomplete or has been changed: delete it, download it again and check it before opening it.', '');
  push('</details>', '');

  // Linux checklist.
  const deb = find('deb-x64').file;
  const appImage = find('appimage-x64').file;
  push('<details><summary><b>Linux</b></summary>', '');
  push('**Ubuntu, Debian, Linux Mint, Pop!_OS and other Debian-based systems (.deb)**', '');
  push(`1. Download **${deb}** (on ARM: ${find('deb-arm64').file}).`);
  push('2. Optional: check the download (see *Check your download* below).');
  push(`3. Install it: open it with your software installer, or in a terminal in your Downloads folder run \`sudo apt install ./${deb}\`.`);
  push('4. Open **ClassAct** from your applications menu (under Office), or run `classact`. Updates install the same way, over the top: your data is kept.', '');
  push('**Fedora, openSUSE, Arch and other distributions (.AppImage)**', '');
  push(`1. Download **${appImage}** (on ARM: ${find('appimage-arm64').file}).`);
  push('2. Optional: check the download (see *Check your download* below).');
  push(`3. Allow it to run: in your file manager open the file’s **Properties** › **Permissions** and tick **Allow executing file as program**, or run \`chmod +x ${appImage}\`.`);
  push('4. Double-click it to open ClassAct. AppImages need FUSE 2: if it does not start, install it (Fedora: `sudo dnf install fuse-libs`; openSUSE: `sudo zypper install libfuse2`; Arch: `sudo pacman -S fuse2`; Debian and Ubuntu 22.04: `sudo apt install libfuse2`).');
  push('5. On Ubuntu 24.04 and later, use the .deb instead: Ubuntu’s security settings stop the AppImage’s sandbox from starting.', '', '</details>', '');

  if (source.sourcePublic && source.licensed) {
    push('### Licences and library sources', '',
      `ClassAct uses the [Apache License 2.0](${url('classact-license.txt')}). See the [third-party notices](${url('third-party-notices.txt')}) for separate terms. The [library sources](${url('component-sources.tar.gz')}) include FFmpeg (LGPL-2.1-or-later) and the additional shared libraries in the Linux x64 AppImage.`, '');
  }

  // Checksums and provenance.
  const sums = downloads.map(({ file }) => byName.get(file));
  push('### Check your download (optional)', '');
  push(`The SHA-256 checksum of your download must match its line below exactly. Every file on this page is listed in ${link('SHA256SUMS.txt')}.`, '');
  push('```', ...sums.map(({ file, sha256 }) => `${sha256}  ${file}`), '```', '');
  push(`- **Windows** (PowerShell, in your Downloads folder): \`Get-FileHash .\\${setup} -Algorithm SHA256\``);
  push(`- **macOS** (Terminal): \`shasum -a 256 ~/Downloads/${find('mac-apple').file}\``);
  push('- **Linux** (in the folder with your download and SHA256SUMS.txt): `sha256sum -c SHA256SUMS.txt --ignore-missing`');
  if (attested && source.sourceRepo) push(`- **Build provenance:** GitHub has signed a record of the workflow run and commit that built each file. With the GitHub CLI: \`gh attestation verify <file> --repo ${source.sourceRepo}\`.`);
  push('');

  push('### Updates', '');
  const inPlace = mac.signed ? 'On Windows, macOS and with the AppImage' : 'On Windows and with the AppImage';
  const byPage = mac.signed ? 'With the .deb' : 'On macOS and with the .deb';
  push(`Check **Help** › **Check for Updates Automatically** for your update setting. ${inPlace}, the updater is configured for in-place installation. ${byPage}, use the release page. If automatic delivery is unavailable, download the installer for your platform.`, '');

  push('<details><summary>Files used by automatic updates (you don’t need these)</summary>', '');
  const platformName = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
  for (const { platform, file, purpose } of updates) push(`- \`${file}\`: ${platformName[platform]}, ${purpose}`);
  push('- `SHA256SUMS.txt`: checksums of every file', '', '</details>');
  return `${lines.join('\n')}\n`;
}

/** A short summary for the workflow run page. */
export function renderSummary({ version, files, signing, source, publicStatement }) {
  const { downloads } = releaseFiles(version);
  const byName = new Map(files.map((entry) => [entry.file, entry]));
  const rows = downloads.map(({ file, computer, platform }) => `| ${platform} | ${computer} | \`${file}\` | ${formatSize(byName.get(file)?.size || 0)} | \`${byName.get(file)?.sha256.slice(0, 16)}…\` |`);
  return [
    `## ClassAct ${version}: downloads`, '',
    'Each installer is its own artifact below (not zipped). Update files are in `internal-update-files-*`.', '',
    '| System | For | File | Size | SHA-256 |', '| --- | --- | --- | --- | --- |', ...rows, '',
    `- Windows installer: ${signing.windows.signed ? `signed by ${signing.windows.signer}` : 'not code-signed'}`,
    `- macOS app: ${signing.mac.signed ? `signed by ${signing.mac.signer}` : 'signed ad hoc (no Developer ID)'}, ${signing.mac.notarized ? 'notarised' : 'not notarised'}`,
    `- Source statement in the release notes: ${publicStatement}`,
    source.commit ? `- Commit: \`${source.commit}\`` : '', '',
  ].join('\n');
}

function readSigning(files) {
  const signing = {};
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!['windows', 'mac'].includes(data.platform) || typeof data.signed !== 'boolean') throw new Error(`${file}: not a signing report`);
    if (data.platform === 'mac' && typeof data.notarized !== 'boolean') throw new Error(`${file}: says nothing about notarisation`);
    signing[data.platform] = data;
  }
  for (const platform of ['windows', 'mac']) if (!signing[platform]) throw new Error(`no signing report for ${platform}`);
  return signing;
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback = null) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
  const dir = path.resolve(option('dir', 'release'));
  const version = option('version') || JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
  const sourceRepo = option('source-repo');
  const source = {
    sourceRepo,
    sourcePublic: option('source-public') === 'true',
    licensed: LICENSE_FILES.some((name) => fs.existsSync(path.resolve(name))),
    commit: option('commit'),
    runUrl: option('run-url'),
  };
  const signing = readSigning(String(option('signing', '')).split(',').filter(Boolean));
  const { downloads, updates } = releaseFiles(version);
  const names = [...downloads, ...updates].map(({ file }) => file).filter((file) => fs.existsSync(path.join(dir, file)));
  const files = names.map((file) => {
    const bytes = fs.readFileSync(path.join(dir, file));
    return { file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const notes = renderNotes({ version, repo: option('repo', sourceRepo), files, signing, source, attested: option('attested') === 'true' });
  const sumsFile = option('sums');
  if (sumsFile) fs.writeFileSync(sumsFile, sumsText(files));
  const notesFile = option('notes');
  if (notesFile) fs.writeFileSync(notesFile, notes);
  else process.stdout.write(notes);
  const summaryFile = option('summary');
  if (summaryFile) {
    const publicStatement = source.sourcePublic
      ? (source.licensed ? 'open-source, with public source code' : 'public source code; not called open-source (no licence file)')
      : 'source not called public or open-source (the repository is private)';
    fs.appendFileSync(summaryFile, renderSummary({ version, files, signing, source, publicStatement }));
  }
  console.error(`Release notes for ${version}: ${files.length} files${sumsFile ? `, ${path.basename(sumsFile)}` : ''}${notesFile ? `, ${notesFile}` : ''}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
