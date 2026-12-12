import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { releaseFiles } from './release-files.mjs';

const images = {
  linux: 'electronuserland/builder@sha256:072b68407c841b888704827702ebd52ed82e6923b5c1d0657ffdef43fd5b0dad',
  windows: 'electronuserland/builder@sha256:fffdaeced57f9734b405a7332d9df8d2b9e44ca0ccd102b94e58696031c2795f',
};
const targets = { mac: ['--mac', '--x64', '--arm64'], linux: ['--linux', '--x64', '--arm64'], windows: ['--win'] };
const locked = process.argv[2] === '--locked';
const platforms = process.argv.slice(locked ? 3 : 2);
if (!platforms.length) platforms.push(...Object.keys(targets));
if (process.platform !== 'darwin' || platforms.some((platform) => !Object.hasOwn(targets, platform))) {
  throw new Error('On macOS, run npm run release:local [-- mac linux windows].');
}

const output = path.resolve(process.env.CLASSACT_RELEASE_DIR || 'release-local');
fs.mkdirSync(output, { recursive: true });
if (!locked) {
  const { status, error } = spawnSync('/usr/bin/caffeinate', [
    '-i', '/usr/bin/lockf', '-k', '-t', '0', path.join(output, '.classact-lock'),
    process.execPath, process.argv[1], '--locked', ...platforms,
  ], { stdio: 'inherit' });
  if (error) throw error;
  process.exit(status ?? 1);
}
const macSigning = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'CSC_KEYCHAIN', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'];
const windowsSigning = ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'];
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
function sha256(file) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    for (let size; (size = fs.readSync(fd, buffer));) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const { downloads, updates } = releaseFiles(version);
const builder = 'node_modules/.bin/electron-builder';
const check = 'scripts/desktop/check-release.mjs';

// Key the cache on inputs, not generated Vite files, so an interrupted build
// can reuse checked packages without rebuilding the renderer first.
const tracked = git('ls-files', '-z').split('\0').filter((file) => file && fs.existsSync(file));
const untracked = git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean);
const dotenv = ['.env', '.env.local', '.env.production', '.env.production.local'].filter((file) => fs.existsSync(file));
const rendererEnv = Object.keys(process.env).filter((key) => key.startsWith('VITE_') || key === 'NODE_ENV').sort();
const source = createHash('sha256').update(git('rev-parse', 'HEAD'))
  .update(JSON.stringify(rendererEnv.map((key) => [key, process.env[key]])));
for (const file of [...new Set([...tracked, ...untracked, ...dotenv])].sort()) {
  source.update(file).update('\0').update(fs.readFileSync(file)).update('\0');
}

const scratch = path.join(output, '.classact-staging');
// We own this path under lockf. Recover scratch left by a killed build.
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(scratch);
try {
  let rendererBuilt = false;
  for (const platform of new Set(platforms)) {
    const dir = path.join(output, platform);
    const signing = platform === 'mac' ? macSigning : platform === 'windows' ? windowsSigning : [];
    const fingerprint = source.copy().update(JSON.stringify([platform, images[platform], process.version,
      process.arch, process.env.CLASSACT_RELEASE_REPOSITORY || '',
      ...signing.map((key) => process.env[key] || '')])).digest('hex');
    const files = [...downloads, ...updates].filter((entry) => entry.platform === platform).map((entry) => entry.file);
    const manifest = path.join(dir, 'SHA256SUMS.txt');
    const hashes = () => files.map((file) => `${sha256(path.join(dir, file))}  ${file}`).join('\n') + '\n';
    if (fs.existsSync(path.join(dir, '.fingerprint')) && fs.readFileSync(path.join(dir, '.fingerprint'), 'utf8') === fingerprint &&
        fs.existsSync(manifest) && files.every((file) => fs.existsSync(path.join(dir, file))) && fs.readFileSync(manifest, 'utf8') === hashes()) {
      console.log(`Reusing verified ${platform} packages in ${dir}`);
      continue;
    }
    if (!rendererBuilt) {
      run('npm', ['run', 'build']);
      rendererBuilt = true;
    }

    const stage = fs.mkdtempSync(path.join(scratch, `${platform}-`));
    const args = ['--config', 'electron-builder.config.cjs', ...targets[platform], '--publish', 'never'];
    if (platform === 'mac') {
      const env = { ...process.env };
      // GitHub represents unset secrets as empty strings. Electron Builder
      // interprets an empty CSC_LINK as a path to the working directory.
      for (const key of macSigning) if (!env[key]) delete env[key];
      if (!env.CSC_LINK && !env.CSC_NAME) {
        env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
        env.CSC_FOR_PULL_REQUEST = 'true';
      }
      run(builder, [...args, `--config.directories.output=${stage}`], { env });
      run('node', [check, '--platform', platform, '--dir', stage]);
    } else {
      const archive = path.join(scratch, 'source.tar');
      if (!fs.existsSync(archive)) {
        run('tar', ['--no-xattrs', '--no-fflags', '--no-acls', '-cf', archive, '--null', '-T', '-'], {
          env: { ...process.env, COPYFILE_DISABLE: '1', LC_ALL: 'C' },
          input: Buffer.from([...tracked, 'dist'].join('\0') + '\0'), stdio: ['pipe', 'inherit', 'inherit'],
        });
      }
      const cache = ['--mount', 'type=volume,source=classact-release-downloads,target=/cache'];
      const env = ['ELECTRON_SKIP_BINARY_DOWNLOAD=1', 'npm_config_cache=/cache/npm',
        'ELECTRON_CACHE=/cache/electron', 'ELECTRON_BUILDER_CACHE=/cache/builder', 'CLASSACT_RELEASE_REPOSITORY', ...signing];
      run('docker', ['run', '--rm', '--platform', 'linux/amd64', ...cache,
        '--mount', `type=bind,source=${archive},target=/source.tar,readonly`,
        '--mount', `type=bind,source=${stage},target=/output`,
        ...env.flatMap((entry) => ['--env', entry]), '--workdir', '/work', '--entrypoint', 'bash', images[platform],
        '-euc', `tar -xf /source.tar
npm ci
if [ "${platform}" = windows ] && ! command -v 7z >/dev/null; then
  apt-get update -qq
  apt-get install -y --no-install-recommends p7zip-full
fi
if [ -n "\${WIN_CSC_LINK:-}" ]; then export CSC_LINK="$WIN_CSC_LINK" CSC_KEY_PASSWORD="\${WIN_CSC_KEY_PASSWORD:-}"; fi
"$@" --config.directories.output=/packages
node ${check} --platform ${platform} --dir /packages
find /packages -maxdepth 1 -type f -exec cp -t /output -- {} +`, 'build', builder, ...args]);
    }

    const verified = path.join(scratch, `${platform}-verified`);
    fs.mkdirSync(verified);
    for (const file of files) fs.renameSync(path.join(stage, file), path.join(verified, file));
    fs.writeFileSync(path.join(verified, 'SHA256SUMS.txt'), files.map((file) => `${sha256(path.join(verified, file))}  ${file}`).join('\n') + '\n');
    fs.writeFileSync(path.join(verified, '.fingerprint'), fingerprint);
    if (fs.existsSync(dir)) {
      if (!fs.existsSync(path.join(dir, '.fingerprint'))) throw new Error(`Move the existing output folder before rebuilding: ${dir}`);
      fs.renameSync(dir, path.join(scratch, `${platform}-previous`));
    }
    fs.renameSync(verified, dir);
    fs.rmSync(stage, { recursive: true });
    console.log(`${platform} installers and update files: ${dir}`);
  }
} finally {
  fs.rmSync(scratch, { recursive: true });
}
