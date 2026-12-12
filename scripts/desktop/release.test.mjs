// The release contract (release-files.mjs), the packaging configuration
// that produces it, the installers' artwork and scripts, and the release
// notes people read before downloading (release-notes.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { debianVersion, parseUpdateFeed, releaseFiles } from './release-files.mjs';
import { renderNotes, sumsText } from './release-notes.mjs';
import { pngSize } from '../icon-formats.mjs';

const root = new URL('../../', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, root));
const config = createRequire(import.meta.url)('../../electron-builder.config.cjs');
const layout = JSON.parse(read('build/dmg/layout.json'));
/** electron-builder's artifactName macros, as it expands them for these targets. */
const expand = (pattern, { version, arch, ext }) => pattern.replaceAll('${version}', version).replaceAll('${arch}', arch).replaceAll('${ext}', ext);

test('one download per kind of computer, and update files kept apart', () => {
  const { downloads, updates } = releaseFiles('1.2.3');
  const files = downloads.map((entry) => entry.file);
  assert.equal(new Set(files).size, files.length);
  assert.equal(downloads.filter((entry) => entry.platform === 'windows').length, 1, 'one Windows installer for every architecture');
  assert.deepEqual(downloads.filter((entry) => entry.platform === 'mac').map((entry) => entry.file), ['ClassAct-1.2.3-macOS-Apple-Silicon.dmg', 'ClassAct-1.2.3-macOS-Intel.dmg']);
  for (const { file } of updates) assert.ok(!files.includes(file), `${file} is not a download`);
  for (const { file } of updates) assert.match(file, /\.(yml|zip|blockmap)$/);
  // electron-updater picks the Apple Silicon update by "arm64" in its name.
  assert.ok(updates.some(({ file }) => /mac-arm64\.zip$/.test(file)));
  assert.ok(updates.some(({ file }) => /mac-x64\.zip$/.test(file) && !file.includes('arm64')));
  assert.equal(debianVersion('1.2.0-beta.1'), '1.2.0~beta.1');
  assert.equal(releaseFiles('1.2.0-beta.1').downloads.find((entry) => entry.id === 'deb-x64').file, 'classact_1.2.0~beta.1_amd64.deb');
});

test('the packaging configuration produces exactly those names', () => {
  const version = '1.2.3';
  const { downloads, updates } = releaseFiles(version);
  const all = [...downloads, ...updates].map((entry) => entry.file);
  assert.deepEqual(config.win.target, [{ target: 'nsis', arch: ['x64', 'arm64'] }], 'one NSIS installer for both architectures');
  assert.ok(all.includes(expand(config.nsis.artifactName, { version, arch: 'x64', ext: 'exe' })));
  for (const arch of ['arm64', 'x64']) assert.ok(all.includes(expand(config.mac.artifactName, { version, arch, ext: 'zip' })));
  // Disk images are renamed for people after the build.
  assert.equal(expand(config.dmg.artifactName, { version, arch: 'arm64', ext: 'dmg' }), `ClassAct-${version}-macOS-arm64.dmg`);
  assert.equal(config.dmg.writeUpdateInfo, false, 'the update feed never names a disk image');
  assert.ok(all.includes(expand(config.linux.artifactName, { version, arch: 'x86_64', ext: 'AppImage' })));
  assert.ok(all.includes(expand(config.linux.artifactName, { version, arch: 'arm64', ext: 'AppImage' })));
  assert.ok(all.includes(expand(config.deb.artifactName, { version, arch: 'amd64', ext: 'deb' })));
});

test('disk images get their people-facing names after the build', async () => {
  const dir = fs.mkdtempSync(new URL('../../.tmp-release-', import.meta.url).pathname);
  try {
    const paths = ['arm64', 'x64'].map((arch) => `${dir}/ClassAct-1.2.3-macOS-${arch}.dmg`);
    for (const file of paths) fs.writeFileSync(file, 'dmg');
    fs.writeFileSync(`${dir}/ClassAct-1.2.3-mac-arm64.zip`, 'zip');
    await config.afterAllArtifactBuild({ artifactPaths: [...paths, `${dir}/ClassAct-1.2.3-mac-arm64.zip`] });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['ClassAct-1.2.3-mac-arm64.zip', 'ClassAct-1.2.3-macOS-Apple-Silicon.dmg', 'ClassAct-1.2.3-macOS-Intel.dmg']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the disk image window: Retina backgrounds the size of the window with its title bar, icons inside the content', () => {
  // electron-builder sizes the whole window, title bar included, from the background.
  assert.ok(layout.titleBar >= 22 && layout.titleBar <= 32);
  for (const name of ['background', 'background-notarized']) {
    assert.deepEqual(pngSize(read(`build/dmg/${name}.png`)), { width: layout.width, height: layout.height + layout.titleBar });
    assert.deepEqual(pngSize(read(`build/dmg/${name}@2x.png`)), { width: layout.width * 2, height: (layout.height + layout.titleBar) * 2 });
  }
  assert.equal(config.dmg.background, 'build/dmg/background.png', 'unsigned builds explain Open Anyway');
  for (const { x, y } of config.dmg.contents) {
    assert.ok(x - layout.iconSize / 2 > 0 && x + layout.iconSize / 2 < layout.width);
    assert.ok(y - layout.iconSize / 2 > 0 && y + layout.iconSize / 2 < layout.height);
  }
  assert.equal(config.dmg.contents[1].path, '/Applications');
});

test('the Windows installer: branded bitmaps at Modern UI sizes, and its page script', () => {
  const bmp = (name) => {
    const bytes = read(name);
    assert.equal(bytes.toString('latin1', 0, 2), 'BM');
    return { width: bytes.readInt32LE(18), height: bytes.readInt32LE(22), bits: bytes.readUInt16LE(28) };
  };
  assert.deepEqual(bmp(config.nsis.installerSidebar), { width: 164, height: 314, bits: 24 });
  assert.deepEqual(bmp(config.nsis.installerHeader), { width: 150, height: 57, bits: 24 });
  const script = read(config.nsis.include).toString();
  for (const macro of ['customInstallMode', 'customWelcomePage', 'customPageAfterChangeDir', 'customInstall', 'customFinishPage', 'customUnWelcomePage']) {
    assert.match(script, new RegExp(`!macro ${macro}\\b`), macro);
  }
  // Built with warnings as errors, in two passes: installer-only variables
  // must not exist in the uninstaller's.
  assert.match(script, /!ifndef BUILD_UNINSTALLER\s+Var ClassActDesktopShortcut\s+Var ClassActDesktopCheckbox\s+!endif/);
  assert.equal(config.nsis.oneClick, false);
  assert.equal(config.nsis.allowToChangeInstallationDirectory, false, 'no folder question');
  assert.equal(config.nsis.deleteAppDataOnUninstall, false, 'user data is kept');
});

test('Linux: an icon for each size, a launcher with search keywords', () => {
  assert.equal(config.linux.icon, 'build/icons');
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    assert.deepEqual(pngSize(read(`build/icons/${size}x${size}.png`)), { width: size, height: size });
  }
  assert.match(config.linux.desktop.entry.Keywords, /law;/);
  assert.equal(config.deb.packageCategory, 'misc');
});

test('update feeds are read as electron-builder writes them', () => {
  const feed = parseUpdateFeed(`version: 1.2.3
files:
  - url: ClassAct-1.2.3-mac-arm64.zip
    sha512: abc==
    size: 10
    blockMapSize: 5
  - url: ClassAct-1.2.3-mac-x64.zip
    sha512: def==
    size: 20
path: ClassAct-1.2.3-mac-arm64.zip
sha512: abc==
releaseDate: '2026-11-27T00:00:00.000Z'
`);
  assert.equal(feed.version, '1.2.3');
  assert.deepEqual(feed.files, [{ url: 'ClassAct-1.2.3-mac-arm64.zip', sha512: 'abc==', size: 10 }, { url: 'ClassAct-1.2.3-mac-x64.zip', sha512: 'def==', size: 20 }]);
});

/* Release notes ----------------------------------------------------------------------------- */

const version = '1.2.3';
const files = [...releaseFiles(version).downloads, ...releaseFiles(version).updates].map(({ file }, index) => ({ file, size: 150e6 + index, sha256: String(index).padStart(64, 'a') }));
const unsigned = { windows: { signed: false, signer: null }, mac: { signed: false, notarized: false, signer: null } };
const signed = { windows: { signed: true, signer: 'ClassAct Project' }, mac: { signed: true, notarized: true, signer: 'ClassAct Project (TEAM123456)' } };
const notes = (signing, source = {}, attested = false) => renderNotes({ version, repo: 'example/classact', files, signing, source, attested });

test('release notes name one recommended download per computer, linked, with sizes and checksums', () => {
  const text = notes(unsigned);
  for (const { file } of releaseFiles(version).downloads) {
    assert.ok(text.includes(`[${file}](https://github.com/example/classact/releases/download/v1.2.3/${encodeURIComponent(file)})`), file);
    assert.ok(text.includes(`${files.find((entry) => entry.file === file).sha256}  ${file}`), `${file} checksum`);
  }
  assert.match(text, /\| \*\*Windows\*\* 10 or 11<br>/);
  assert.match(text, /you don’t need to download them/);
  assert.match(text, /Files used by automatic updates \(you don’t need these\)/);
  assert.match(text, /latest-mac\.yml/);
  assert.equal(sumsText(files.slice(0, 2)), `${files[0].sha256}  ${files[0].file}\n${files[1].sha256}  ${files[1].file}\n`);
});

test('unsigned builds: the warnings are explained, never called a verification, and Open Anyway is Apple’s own setting', () => {
  const text = notes(unsigned);
  assert.match(text, /\*\*not code-signed\*\*/);
  assert.match(text, /Unknown publisher/);
  assert.match(text, /\*\*not notarised by Apple\*\*/);
  assert.match(text, /Open Anyway/);
  assert.match(text, /does not mean a problem was found/);
  assert.match(text, /found a threat/, 'a real detection is not the same as the unrecognised-app warning');
  assert.match(text, /Never turn off/);
  assert.doesNotMatch(text, /notarised by Apple\*\*\./);
  assert.doesNotMatch(text, /signed by \*\*/);
  assert.doesNotMatch(text, /xattr|spctl --master-disable|disable Gatekeeper/i);
});

test('signed and notarised builds name the publisher and skip Open Anyway', () => {
  const text = notes(signed);
  assert.match(text, /code-signed by \*\*ClassAct Project\*\*/);
  assert.match(text, /\*\*notarised by Apple\*\*/);
  assert.doesNotMatch(text, /Open Anyway/);
  assert.doesNotMatch(text, /not code-signed|not notarised/);
  assert.match(text, /On Windows, macOS and with the AppImage/);
});

test('the source is called public or open-source only when it is', () => {
  const commit = 'abcdef1234567890';
  const privateRepo = notes(unsigned, { sourceRepo: 'example/classact', sourcePublic: false, licensed: true, commit });
  assert.doesNotMatch(privateRepo, /open-source|public at/);
  assert.match(privateRepo, /free, independent software\. These files were built automatically from commit `abcdef1`/);
  const publicNoLicence = notes(unsigned, { sourceRepo: 'example/classact', sourcePublic: true, licensed: false, commit });
  assert.doesNotMatch(publicNoLicence, /open-source/);
  assert.match(publicNoLicence, /public at \[example\/classact\]/);
  const open = notes(unsigned, { sourceRepo: 'example/classact', sourcePublic: true, licensed: true, commit, runUrl: 'https://github.com/example/classact/actions/runs/1' }, true);
  assert.match(open, /free, independent, open-source software/);
  assert.match(open, /\[this workflow run\]\(https:\/\/github\.com\/example\/classact\/actions\/runs\/1\)/);
  for (const asset of ['third-party-notices.txt', 'classact-license.txt', 'component-sources.tar.gz']) {
    assert.ok(open.includes('/releases/download/v1.2.3/' + asset));
  }
  assert.match(open, /gh attestation verify <file> --repo example\/classact/);
  assert.match(open, /\[installation guide\]\(https:\/\/github\.com\/example\/classact\/blob\/abcdef1234567890\/docs\/install\/README\.md\)/);
  assert.doesNotMatch(privateRepo, /installation guide\]/, 'no links into a private repository');
});

test('notes refuse to be written without every download', () => {
  assert.throws(() => renderNotes({ version, repo: 'example/classact', files: files.slice(1), signing: unsigned }), /missing download/);
});
