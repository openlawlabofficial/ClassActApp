/**
 * Checks a platform's packaging output against the release contract
 * (release-files.mjs), after electron-builder has run:
 *
 *   node scripts/desktop/check-release.mjs --platform linux|mac|windows [--dir release] [--version x.y.z]
 *
 * - every download and update file is there, and nothing else that looks
 *   like an installer is (people get one file per computer);
 * - every update feed (latest*.yml) names this version, and each file it
 *   lists exists with the size and SHA-512 the feed gives, so installed
 *   copies can update;
 * - Linux: the .deb's metadata, launcher (.desktop), icons and AppArmor
 *   profile (needs dpkg-deb);
 * - the packaged application holds only its own files and this platform's
 *   native modules (needs @electron/asar, which electron-builder brings);
 * - Windows: the installer holds both architectures, each with the right
 *   kind of ClassAct.exe (needs 7-Zip; skipped with a note if missing).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { debianVersion, parseUpdateFeed, releaseFiles } from './release-files.mjs';

const args = process.argv.slice(2);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const platform = option('platform');
const dir = path.resolve(option('dir', 'release'));
const version = option('version') || JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
if (!['linux', 'mac', 'windows'].includes(platform)) {
  console.error('Usage: check-release.mjs --platform linux|mac|windows [--dir release] [--version x.y.z]');
  process.exit(2);
}

const failures = [];
const notes = [];
const fail = (message) => failures.push(message);
const ok = (message) => console.log(`  ✓ ${message}`);
const has = (command) => {
  try {
    execFileSync(command, ['--help'], { stdio: 'ignore' });
    return true;
  } catch (error) {
    return error.code !== 'ENOENT';
  }
};
const sha512 = (file) => createHash('sha512').update(fs.readFileSync(file)).digest('base64');

const { downloads, updates } = releaseFiles(version);
const expected = [
  ...downloads.filter((entry) => entry.platform === platform).map((entry) => entry.file),
  ...updates.filter((entry) => entry.platform === platform).map((entry) => entry.file),
];

/* The files, and only those --------------------------------------------------------------- */

for (const file of expected) {
  const full = path.join(dir, file);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) fail(`missing: ${file}`);
}
const installerLike = /\.(exe|dmg|pkg|zip|deb|rpm|AppImage|snap|msi|blockmap)$|^latest.*\.yml$/;
const stray = fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile() && installerLike.test(name) && !expected.includes(name));
if (stray.length) fail(`unexpected files a person might download: ${stray.join(', ')}`);
if (!failures.length) ok(`${expected.length} files, as listed in release-files.mjs, and nothing else installer-like`);

/* Update feeds ---------------------------------------------------------------------------- */

const feeds = updates.filter((entry) => entry.platform === platform && entry.file.endsWith('.yml'));
for (const { file } of feeds) {
  const full = path.join(dir, file);
  if (!fs.existsSync(full)) continue;
  const feed = parseUpdateFeed(fs.readFileSync(full, 'utf8'));
  if (feed.version !== version) fail(`${file} names version ${feed.version}, not ${version}`);
  if (!feed.files.length) fail(`${file} lists no files`);
  for (const entry of feed.files) {
    const target = path.join(dir, decodeURIComponent(entry.url));
    if (!fs.existsSync(target)) {
      fail(`${file} lists ${entry.url}, which is not in ${path.basename(dir)}/`);
      continue;
    }
    if (fs.statSync(target).size !== entry.size) fail(`${file}: ${entry.url} is ${fs.statSync(target).size} bytes, the feed says ${entry.size}`);
    else if (sha512(target) !== entry.sha512) fail(`${file}: ${entry.url} does not match the feed's SHA-512`);
  }
  const before = failures.length;
  const urls = feed.files.map((entry) => entry.url);
  const wants = {
    'latest.yml': [`ClassAct-${version}-Windows-Setup.exe`],
    'latest-mac.yml': [`ClassAct-${version}-mac-arm64.zip`, `ClassAct-${version}-mac-x64.zip`],
    'latest-linux.yml': [`ClassAct-${version}-Linux-x86_64.AppImage`],
    'latest-linux-arm64.yml': [`ClassAct-${version}-Linux-arm64.AppImage`],
  }[file] || [];
  for (const want of wants) if (!urls.includes(want)) fail(`${file} does not offer ${want}`);
  if (failures.length === before) ok(`${file}: version ${feed.version}; ${urls.join(', ')} present with matching size and SHA-512`);
}

/* The application inside: only its own files, and only this platform's native modules ------ */

const APP_ENTRIES = ['desktop', 'dist', 'lib', 'native', 'node_modules', 'package.json', 'server.mjs'];
const nodePlatform = { linux: 'linux', mac: 'darwin', windows: 'win32' }[platform];
const nativeAddons = ['sodium-native', 'udx-native', 'rocksdb-native'];
const nativePath = (addon, arch) => `node_modules/${addon}/prebuilds/${nodePlatform}-${arch}/${addon}.node`;
function machine(file) {
  if (platform === 'windows') return peMachine(file);
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(24);
  try { fs.readSync(fd, header); } finally { fs.closeSync(fd); }
  if (platform === 'linux' && header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) && header[4] === 2 && header[5] === 1) {
    return { 0x3e: 'x64', 0xb7: 'arm64' }[header.readUInt16LE(18)];
  }
  if (platform === 'mac' && header.readUInt32LE(0) === 0xfeedfacf) {
    return { 0x01000007: 'x64', 0x0100000c: 'arm64' }[header.readUInt32LE(4)];
  }
}

function checkMachine(file, arch) {
  if (!fs.existsSync(file)) fail(`missing ${arch} binary: ${path.relative(dir, file)}`);
  else if (machine(file) !== arch) fail(`${path.relative(dir, file)}: expected ${arch} binary`);
}

const unpacked = {
  linux: { x64: 'linux-unpacked', arm64: 'linux-arm64-unpacked' },
  windows: { x64: 'win-unpacked', arm64: 'win-arm64-unpacked' },
  mac: { x64: 'mac/ClassAct.app/Contents', arm64: 'mac-arm64/ClassAct.app/Contents' },
}[platform];
let asar = null;
try {
  asar = (await import('@electron/asar')).default;
} catch {
  fail('@electron/asar is required to verify attribution in packaged applications');
}
const credits = ['classact-license.txt', 'third-party-notices.txt'];
const electronCredits = ['LICENSE.electron.txt', 'LICENSES.chromium.html'];
function checkCredits(base) {
  const resources = path.join(base, platform === 'mac' ? 'Resources' : 'resources');
  for (const name of credits) {
    const expected = fs.readFileSync(new URL('../../public/' + name, import.meta.url));
    if (!fs.readFileSync(path.join(resources, name)).equals(expected) ||
        !asar.extractFile(path.join(resources, 'app.asar'), 'dist/' + name).equals(expected)) {
      fail(`incorrect ${name} in ${base}`);
    }
  }
  if (platform === 'windows' && !fs.readFileSync(path.join(resources, 'windows-notices.txt'))
    .equals(fs.readFileSync(new URL('../../build/nsis/windows-notices.txt', import.meta.url)))) {
    fail(`incorrect Windows notices in ${base}`);
  }
  for (const name of electronCredits) {
    const license = path.join(platform === 'mac' ? resources : base, name);
    if (!fs.statSync(license).size) fail(`empty ${license}`);
  }
}

for (const [arch, folder] of Object.entries(asar ? unpacked : {})) {
  const file = path.join(dir, folder, platform === 'mac' ? 'Resources' : 'resources', 'app.asar');
  if (!fs.existsSync(file)) {
    fail(`no packaged application at ${path.relative(dir, file)}`);
    continue;
  }
  checkCredits(path.join(dir, folder));
  const listing = asar.listPackage(file).map((entry) => entry.replaceAll('\\', '/'));
  const top = [...new Set(listing.map((entry) => entry.split('/')[1]))].sort();
  const extra = top.filter((entry) => !APP_ENTRIES.includes(entry));
  if (extra.length) fail(`the ${arch} application packs files it does not use: ${extra.join(', ')}`);
  const libs = [...new Set(listing.filter((entry) => entry.startsWith('/lib/')).map((entry) => entry.split('/')[2]))];
  if (libs.some((entry) => entry !== 'collab')) fail(`the ${arch} application packs lib/${libs.filter((entry) => entry !== 'collab').join(', lib/')}`);
  const unpackedDir = `${file}.unpacked`;
  const executable = { mac: 'MacOS/ClassAct', linux: 'classact', windows: 'ClassAct.exe' }[platform];
  checkMachine(path.join(dir, folder, executable), arch);
  for (const addon of nativeAddons) {
    checkMachine(path.join(unpackedDir, nativePath(addon, arch)), arch);
  }
  const prebuilds = new Set();
  const walk = (folderPath) => {
    for (const entry of fs.existsSync(folderPath) ? fs.readdirSync(folderPath, { withFileTypes: true }) : []) {
      if (!entry.isDirectory()) continue;
      const child = path.join(folderPath, entry.name);
      if (path.basename(folderPath) === 'prebuilds') prebuilds.add(entry.name);
      else walk(child);
    }
  };
  walk(unpackedDir);
  for (const entry of listing) if (entry.includes('/prebuilds/')) prebuilds.add(entry.split('/prebuilds/')[1].split('/')[0]);
  const foreign = [...prebuilds].filter((name) => name !== `${nodePlatform}-${arch}`);
  if (foreign.length) fail(`the ${arch} application packs native modules for other systems: ${foreign.join(', ')}`);
  if (!prebuilds.has(`${nodePlatform}-${arch}`)) fail(`the ${arch} application has no ${nodePlatform}-${arch} native modules`);
  if (!failures.some((message) => message.startsWith(`the ${arch} application`) || message.includes(path.relative(dir, file)))) {
    ok(`${arch} application: only ${APP_ENTRIES.join(', ')}; native modules for ${nodePlatform}-${arch} only`);
  }
}

/* Linux: the Debian packages -------------------------------------------------------------- */

if (platform === 'linux') {
  checkMachine(path.join(dir, `ClassAct-${version}-Linux-x86_64.AppImage`), 'x64');
  checkMachine(path.join(dir, `ClassAct-${version}-Linux-arm64.AppImage`), 'arm64');
  if (!has('dpkg-deb')) {
    fail('dpkg-deb is required to inspect both Debian packages');
  } else {
    for (const arch of ['amd64', 'arm64']) {
      const deb = path.join(dir, `classact_${debianVersion(version)}_${arch}.deb`);
      if (!fs.existsSync(deb)) continue;
      const before = failures.length;
      const field = (name) => execFileSync('dpkg-deb', ['-f', deb, name], { encoding: 'utf8' }).trim();
      if (field('Package') !== 'classact') fail(`${path.basename(deb)}: package name ${field('Package')}`);
      if (field('Version') !== debianVersion(version)) fail(`${path.basename(deb)}: version ${field('Version')}`);
      if (field('Architecture') !== arch) fail(`${path.basename(deb)}: architecture ${field('Architecture')}`);
      const dependencies = field('Depends');
      if (!dependencies.includes('libasound2t64 | libasound2') || !/\blibgbm1\b/.test(dependencies)) {
        fail(`${path.basename(deb)} must declare the ALSA and GBM runtime libraries`);
      }
      const listing = execFileSync('dpkg-deb', ['-c', deb], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      for (const wanted of ['./opt/ClassAct/classact', './usr/share/applications/classact.desktop', ...[16, 32, 48, 64, 128, 256, 512].map((size) => `./usr/share/icons/hicolor/${size}x${size}/apps/classact.png`)]) {
        if (!listing.includes(wanted)) fail(`${path.basename(deb)} has no ${wanted}`);
      }
      // The profile ships in resources/ and postinst installs it where AppArmor supports it.
      const postinst = execFileSync('sh', ['-c', 'dpkg-deb --ctrl-tarfile "$1" | tar -xO ./postinst', 'sh', deb], { encoding: 'utf8' });
      if (!listing.includes('./opt/ClassAct/resources/apparmor-profile') || !postinst.includes('/etc/apparmor.d/classact')) {
        fail(`${path.basename(deb)} installs no AppArmor profile (Chromium's sandbox needs one on Ubuntu 24.04+)`);
      }
      if (field('Section') !== 'misc') fail(`${path.basename(deb)}: section ${field('Section')}`);
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'classact-deb-'));
      try {
        execFileSync('dpkg-deb', ['-x', deb, scratch]);
        checkCredits(path.join(scratch, 'opt/ClassAct'));
        const targetArch = arch === 'amd64' ? 'x64' : 'arm64';
        checkMachine(path.join(scratch, 'opt/ClassAct/classact'), targetArch);
        for (const addon of nativeAddons) {
          checkMachine(path.join(scratch, 'opt/ClassAct/resources/app.asar.unpacked', nativePath(addon, targetArch)), targetArch);
        }
        const desktop = fs.readFileSync(path.join(scratch, 'usr/share/applications/classact.desktop'), 'utf8');
        const entry = Object.fromEntries(desktop.split('\n').filter((line) => line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
        const wantedEntry = { Name: 'ClassAct', Icon: 'classact', Type: 'Application', Categories: 'Office;', StartupWMClass: 'classact', GenericName: 'Class action planner' };
        for (const [key, value] of Object.entries(wantedEntry)) if (entry[key] !== value) fail(`${path.basename(deb)} launcher: ${key}=${entry[key]} (expected ${value})`);
        if (!/^\/opt\/ClassAct\/classact\b/.test(entry.Exec || '')) fail(`${path.basename(deb)} launcher: Exec=${entry.Exec}`);
        if (!entry.Keywords?.includes('law')) fail(`${path.basename(deb)} launcher has no search keywords`);
        if (!entry.Comment) fail(`${path.basename(deb)} launcher has no description`);
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
      }
      if (failures.length === before) ok(`${path.basename(deb)}: classact ${field('Version')} (${arch}), launcher in the Office menu with icons 16–512 px, AppArmor profile`);
    }
  }
}

/* Windows: one installer, two architectures ----------------------------------------------- */

/** The machine type in a Windows executable's PE header. */
function peMachine(file) {
  const bytes = fs.readFileSync(file);
  const pe = bytes.readUInt32LE(0x3c);
  if (bytes.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error(`${file} is not a Windows executable`);
  return { 0x8664: 'x64', 0xaa64: 'arm64', 0x14c: 'x86' }[bytes.readUInt16LE(pe + 4)] || 'unknown';
}

if (platform === 'windows') {
  const setup = path.join(dir, `ClassAct-${version}-Windows-Setup.exe`);
  const sevenZip = ['7z', '7za', '7zz'].find(has);
  if (!sevenZip) {
    fail('7-Zip is required to inspect both installer payloads');
  } else if (fs.existsSync(setup)) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'classact-setup-'));
    try {
      const archivePaths = file => execFileSync(sevenZip, ['l', '-slt', file], { encoding: 'utf8' })
        .split(/\r?\n/).filter(line => line.startsWith('Path = ')).map(line => line.slice(7));
      const setupPaths = archivePaths(setup);
      const uninstaller = setupPaths.find(name => /(?:^|[\\/])Uninstall [^\\/]+\.exe$/i.test(name));
      const checkInstallerPlugins = (kind, listing) => {
        const hasPlugin = file => listing.some(name => name.split(/[\\/]/).at(-1).toLowerCase() === file);
        if (!hasPlugin('system.dll')) fail('could not inspect NSIS plug-ins in the ' + kind);
        if (hasPlugin('winshell.dll')) fail('the ' + kind + ' contains WinShell.dll');
        if (hasPlugin('nsprocess.dll')) fail('the ' + kind + ' contains nsProcess.dll');
      };
      checkInstallerPlugins('installer', setupPaths);
      if (!uninstaller) {
        fail('the installer does not contain an inspectable uninstaller');
      } else {
        execFileSync(sevenZip, ['e', '-y', '-spd', `-o${scratch}`, setup, uninstaller], { stdio: 'ignore' });
        const inner = path.join(scratch, uninstaller.split(/[\\/]/).at(-1));
        checkInstallerPlugins('uninstaller', archivePaths(inner));
      }
      // By name, recursively: the payloads sit in $PLUGINSDIR, written with / or \ by platform.
      execFileSync(sevenZip, ['x', '-y', '-r', `-o${scratch}`, setup, 'app-64.7z', 'app-arm64.7z'], { stdio: 'ignore' });
      for (const [payload, arch] of [['app-64.7z', 'x64'], ['app-arm64.7z', 'arm64']]) {
        const archive = path.join(scratch, '$PLUGINSDIR', payload);
        if (!fs.existsSync(archive)) {
          fail(`the installer has no ${arch} version (${payload})`);
          continue;
        }
        const out = path.join(scratch, arch);
        const addons = nativeAddons.map((addon) => `resources/app.asar.unpacked/${nativePath(addon, arch)}`);
        execFileSync(sevenZip, ['x', '-y', `-o${out}`, archive, 'ClassAct.exe', ...addons,
          ...electronCredits, 'resources/app.asar', 'resources/windows-notices.txt', ...credits.map(name => 'resources/' + name)], { stdio: 'ignore' });
        checkCredits(out);
        const machine = peMachine(path.join(out, 'ClassAct.exe'));
        if (machine !== arch) fail(`the installer's ${arch} version holds a ${machine} ClassAct.exe`);
        for (const addon of addons) checkMachine(path.join(out, addon), arch);
      }
      if (!failures.some((message) => message.startsWith('the installer'))) ok(`${path.basename(setup)} holds both versions: x64 and arm64 ClassAct.exe`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
}

for (const note of notes) console.log(`  – ${note}`);
if (failures.length) {
  console.error(`\n${platform} release check failed:\n${failures.map((message) => `  ✗ ${message}`).join('\n')}`);
  process.exit(1);
}
console.log(`${platform} release check passed (${version}).`);
