/**
 * Desktop packaging (electron-builder). See docs/desktop.md and docs/install/.
 *
 *   npm run desktop:dist                      installers for this computer's OS (both architectures on Windows)
 *   npx electron-builder --config electron-builder.config.cjs --mac --x64 --arm64   (after vite build)
 *
 * What people download, one file each (scripts/desktop/release-files.mjs
 * lists them, and the release notes and installation guides name them):
 *
 *   ClassAct-<version>-Windows-Setup.exe         Windows 10/11, x64 and ARM64 in one installer
 *   ClassAct-<version>-macOS-Apple-Silicon.dmg   Macs with Apple silicon
 *   ClassAct-<version>-macOS-Intel.dmg           Macs with an Intel processor
 *   classact_<version>_amd64.deb / _arm64.deb    Debian, Ubuntu and their relatives
 *   ClassAct-<version>-Linux-x86_64.AppImage / -arm64.AppImage   other Linux distributions
 *
 * Everything else is internal, for automatic updates only: latest*.yml,
 * ClassAct-<version>-mac-<arch>.zip (macOS updates are zips; the Apple
 * Silicon one must have "arm64" in its name) and the .blockmap files.
 *
 * Environment (all optional; the release workflow sets them from secrets):
 *   CSC_LINK, CSC_KEY_PASSWORD      macOS Developer ID / Windows code-signing certificate
 *   APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID   macOS notarization
 *   CLASSACT_RELEASE_REPOSITORY     owner/repo whose GitHub Releases carry the installers
 *                                   and the update feed (default: this repository)
 *
 * Without a certificate, macOS builds are signed ad hoc (Apple Silicon
 * needs a signature to run at all) and Windows builds are unsigned. The
 * disk image's checklist then explains macOS's "could not verify" message
 * (build/dmg/background.png); notarised builds get one without it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const dmgLayout = require('./build/dmg/layout.json');

const signing = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const notarizing = signing && Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID);
const [owner, repo] = (process.env.CLASSACT_RELEASE_REPOSITORY || 'openlawlabofficial/ClassActApp').split('/');

// Only what the main process and the local backend run, plus the page
// Vite built. The renderer's libraries are inside dist/ already; npm
// "dependencies" (not devDependencies) are added from node_modules.
const APP_FILES = [
  'package.json',
  'dist/**/*',
  '!dist/**/*.map',
  'desktop/**/*',
  'native/**/*',
  'lib/collab/**/*',
  'server.mjs',
  '!**/node_modules/*/{CMakeLists.txt,binding.gyp,binding.c,binding.cc}',
  '!**/node_modules/**/{test,tests,__tests__,example,examples,benchmark,benchmarks,.github}/**',
  '!**/node_modules/**/*.{md,markdown,map,d.ts,d.mts,d.cts}',
];
// Holepunch's native modules ship N-API binaries for every platform (Android,
// iOS, musl and so on); each package keeps only the target's (named here, as
// the ${platform} macro is the build machine's, which would be wrong when
// cross-building). Each platform repeats the whole list: a platform "files"
// holding only an exclusion makes electron-builder package the entire project.
const filesFor = (platform) => [...APP_FILES, `!**/node_modules/*/prebuilds/!(${platform}-\${arch})/**`];

// The disk images are named for people (the update feed never refers to them).
const MAC_NAMES = { arm64: 'Apple-Silicon', x64: 'Intel' };

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'org.classact.desktop',
  productName: 'ClassAct',
  copyright: 'ClassAct',
  directories: { output: 'release', buildResources: 'build' },

  files: APP_FILES,
  // Keep licence texts readable without extracting the application archive.
  extraResources: [{ from: 'public', to: '.', filter: ['classact-license.txt', 'third-party-notices.txt'] }],
  asar: true,
  // Native addons must be real files to be loaded.
  asarUnpack: ['**/*.node'],
  // The native modules are prebuilt N-API binaries: nothing to compile,
  // and the same files work in Node.js and Electron.
  // The lockfile authenticates Electron's npm package, including these archive hashes.
  electronDownload: { checksums: require('electron/checksums.json') },
  npmRebuild: false,
  buildDependenciesFromSource: false,
  afterPack: ({ appOutDir, electronPlatformName, packager }) => {
    if (electronPlatformName === 'win32') require('./build/nsis/patch-shortcuts.cjs')();
    if (electronPlatformName !== 'darwin') return;
    const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
    // Local folders can add Finder metadata that codesign refuses. Remove
    // just those attributes from the generated app before signing it.
    for (const attr of ['com.apple.FinderInfo', 'com.apple.ResourceFork']) {
      execFileSync('/usr/bin/xattr', ['-rd', attr, app]);
    }
  },
  extraMetadata: {
    classact: {
      releases: `https://github.com/${owner}/${repo}/releases`,
      signedMac: signing,
    },
  },

  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    loadBrowserProcessSpecificV8Snapshot: false,
    grantFileProtocolExtraPrivileges: false,
  },

  mac: {
    target: ['dmg', 'zip'],
    files: filesFor('darwin'),
    category: 'public.app-category.productivity',
    // Pre-made icons (npm run icons): electron-builder uses a file that is
    // already in the platform's format as it is, without converting it.
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // "-" is an ad-hoc signature: enough for Apple Silicon to run the app,
    // not enough for Gatekeeper to trust it (see docs/install/macos.md).
    ...(signing ? {} : { identity: '-' }),
    notarize: notarizing,
    // The zip is the update feed's (internal); the disk image is named below.
    artifactName: 'ClassAct-${version}-mac-${arch}.${ext}',
  },
  dmg: {
    // Renamed to …-macOS-Apple-Silicon.dmg / …-macOS-Intel.dmg once built (afterAllArtifactBuild).
    artifactName: 'ClassAct-${version}-macOS-${arch}.${ext}',
    title: 'ClassAct',
    // A drag-to-Applications window with a short checklist (npm run installer-art);
    // a @2x file beside each is combined into a Retina background.
    background: notarizing ? 'build/dmg/background-notarized.png' : 'build/dmg/background.png',
    iconSize: dmgLayout.iconSize,
    iconTextSize: dmgLayout.textSize,
    contents: [
      { x: dmgLayout.app.x, y: dmgLayout.app.y, type: 'file' },
      { x: dmgLayout.applications.x, y: dmgLayout.applications.y, type: 'link', path: '/Applications' },
    ],
    // LZFSE: smaller and quicker to build and to open than zlib (macOS 10.11+).
    format: 'ULFO',
    writeUpdateInfo: false,
  },

  win: {
    // One installer holding both architectures; it installs the one the
    // computer needs. Automatic updates use the same file.
    target: [{ target: 'nsis', arch: ['x64', 'arm64'] }],
    files: filesFor('win32'),
    extraResources: [{ from: 'build/nsis/windows-notices.txt', to: 'windows-notices.txt' }],
    icon: 'build/icon.ico',
    artifactName: 'ClassAct-${version}-Windows-Setup.${ext}',
  },
  nsis: {
    // An assisted installer: Welcome, Shortcuts, Installing, Finished (with
    // "Open ClassAct now"). build/nsis/installer.nsh adds the pages and
    // removes the "who is this for" question: ClassAct installs for the
    // current account, without administrator rights, and an existing
    // installation is updated where it is.
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'ClassAct',
    runAfterFinish: true,
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    installerHeader: 'build/nsis/header.bmp',
    installerSidebar: 'build/nsis/sidebar.bmp',
    uninstallerSidebar: 'build/nsis/sidebar.bmp',
    include: 'build/nsis/installer.nsh',
    uninstallDisplayName: 'ClassAct',
    // User data is in %APPDATA%\ClassAct, never in the install folder; an
    // uninstall or update leaves it alone.
    deleteAppDataOnUninstall: false,
    artifactName: 'ClassAct-${version}-Windows-Setup.${ext}',
  },

  linux: {
    target: ['AppImage', 'deb'],
    files: filesFor('linux'),
    executableName: 'classact',
    // One PNG per size (16–1024 px), installed into the hicolor icon theme.
    icon: 'build/icons',
    category: 'Office',
    // The window and its launcher share one id (WM_CLASS / Wayland app_id).
    syncDesktopName: true,
    maintainer: 'ClassAct',
    synopsis: 'Plan class actions on your own computer',
    desktop: {
      entry: {
        GenericName: 'Class action planner',
        Keywords: 'law;legal;litigation;class action;court;filing;deadline;campaign;',
      },
    },
    executableArgs: [],
    artifactName: 'ClassAct-${version}-Linux-${arch}.${ext}',
  },
  deb: {
    packageName: 'classact',
    artifactName: 'classact_${version}_${arch}.${ext}',
    // Electron also links against these libraries. Keep Builder's default
    // dependencies and cover both pre-t64 and t64 Debian/Ubuntu releases.
    fpm: ['--depends', 'libasound2t64 | libasound2', '--depends', 'libgbm1'],
    // Debian has no office section; misc is where such applications go.
    packageCategory: 'misc',
    priority: 'optional',
  },

  /** Gives the disk images their people-facing names (see MAC_NAMES). */
  afterAllArtifactBuild: async ({ artifactPaths }) => {
    for (const file of artifactPaths) {
      const match = /-macOS-(arm64|x64)\.dmg$/.exec(file);
      if (!match) continue;
      const renamed = file.slice(0, -match[0].length) + `-macOS-${MAC_NAMES[match[1]]}.dmg`;
      await fs.promises.rename(file, renamed);
    }
    return [];
  },

  publish: [{ provider: 'github', owner, repo, releaseType: 'release' }],
};
