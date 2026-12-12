/**
 * The files of a ClassAct desktop release, by role: what people download
 * (one file for each kind of computer) and what only automatic updates use.
 * The workflow's checks (check-release.mjs), the checksums and release
 * notes (release-notes.mjs) and the installation guides (docs/install/)
 * all follow this list; electron-builder.config.cjs produces it.
 */

/** Debian package versions use ~ where semver uses - (1.2.0-beta.1 → 1.2.0~beta.1). */
export const debianVersion = (version) => version.replace(/-/g, '~');

/**
 * @param {string} version package.json version
 * @returns {{ downloads: Array<{id: string, platform: 'windows'|'mac'|'linux', computer: string, detail: string, file: string, recommended: boolean}>,
 *            updates: Array<{platform: 'windows'|'mac'|'linux', file: string, purpose: string}> }}
 */
export function releaseFiles(version) {
  const deb = debianVersion(version);
  return {
    downloads: [
      { id: 'windows', platform: 'windows', computer: 'Windows 10 or 11', detail: 'Any PC: Intel, AMD or ARM. One installer picks the right version.', file: `ClassAct-${version}-Windows-Setup.exe`, recommended: true },
      { id: 'mac-apple', platform: 'mac', computer: 'Mac with Apple silicon', detail: 'M1 or later, macOS 12 Monterey or later.', file: `ClassAct-${version}-macOS-Apple-Silicon.dmg`, recommended: true },
      { id: 'mac-intel', platform: 'mac', computer: 'Mac with an Intel processor', detail: 'macOS 12 Monterey or later.', file: `ClassAct-${version}-macOS-Intel.dmg`, recommended: true },
      { id: 'deb-x64', platform: 'linux', computer: 'Ubuntu, Debian, Linux Mint, Pop!_OS', detail: 'Most PCs (64-bit Intel or AMD). Installs with your software installer.', file: `classact_${deb}_amd64.deb`, recommended: true },
      { id: 'appimage-x64', platform: 'linux', computer: 'Other Linux distributions', detail: 'Most PCs (64-bit Intel or AMD). Fedora, openSUSE, Arch and others: one file you run.', file: `ClassAct-${version}-Linux-x86_64.AppImage`, recommended: true },
      { id: 'deb-arm64', platform: 'linux', computer: 'Ubuntu, Debian and relatives on ARM', detail: '64-bit ARM computers.', file: `classact_${deb}_arm64.deb`, recommended: false },
      { id: 'appimage-arm64', platform: 'linux', computer: 'Other Linux distributions on ARM', detail: '64-bit ARM computers.', file: `ClassAct-${version}-Linux-arm64.AppImage`, recommended: false },
    ],
    updates: [
      { platform: 'windows', file: 'latest.yml', purpose: 'update feed' },
      { platform: 'windows', file: `ClassAct-${version}-Windows-Setup.exe.blockmap`, purpose: 'smaller update downloads' },
      { platform: 'mac', file: 'latest-mac.yml', purpose: 'update feed' },
      { platform: 'mac', file: `ClassAct-${version}-mac-arm64.zip`, purpose: 'the update itself' },
      { platform: 'mac', file: `ClassAct-${version}-mac-arm64.zip.blockmap`, purpose: 'smaller update downloads' },
      { platform: 'mac', file: `ClassAct-${version}-mac-x64.zip`, purpose: 'the update itself' },
      { platform: 'mac', file: `ClassAct-${version}-mac-x64.zip.blockmap`, purpose: 'smaller update downloads' },
      { platform: 'linux', file: 'latest-linux.yml', purpose: 'update feed' },
      { platform: 'linux', file: 'latest-linux-arm64.yml', purpose: 'update feed' },
    ],
  };
}

/** The update feed's own list of files: [{ url, sha512, size }] (the latest*.yml format electron-builder writes). */
export function parseUpdateFeed(text) {
  const version = /^version:\s*['"]?([^'"\n]+)['"]?\s*$/m.exec(text)?.[1] || null;
  const files = [];
  const entry = /^\s+-\s+url:\s*(\S+)\s*\n\s+sha512:\s*(\S+)\s*\n\s+size:\s*(\d+)/gm;
  for (let match = entry.exec(text); match; match = entry.exec(text)) {
    files.push({ url: match[1], sha512: match[2], size: Number(match[3]) });
  }
  return { version, files };
}
