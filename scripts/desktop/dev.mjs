/**
 * Desktop development with hot reloading.
 *
 *   npm run desktop:dev                              one window, data in "ClassAct Dev"
 *   npm run desktop:dev -- --profile alice           a named, isolated profile
 *   npm run desktop:dev:pair                         alice and bob side by side on a
 *                                                    private Hyperswarm testnet (offline)
 *   npm run desktop:dev -- --profile a --profile b --profile c --testnet
 *   npm run desktop:dev -- --port 5180 -- --devtools  (after a second "--": passed to Electron)
 *
 * The page comes from the Vite dev server (edits to app.js, screens/,
 * lib/ and styles/ reload in place); edits to desktop/, native/,
 * lib/collab/ or server.mjs restart the Electron instances. Each profile
 * has its own data folder (".../ClassAct Dev Profiles/<name>"), browser
 * storage and collaboration identity. Ctrl+C stops everything.
 */
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const argv = process.argv.slice(2);
const separator = argv.indexOf('--');
const own = separator >= 0 ? argv.slice(0, separator) : argv;
const passthrough = separator >= 0 ? argv.slice(separator + 1) : [];

const profiles = [];
let testnet = false;
let port = 5173;
for (let index = 0; index < own.length; index += 1) {
  const [name, inline] = own[index].split('=');
  const value = () => inline ?? own[++index];
  if (name === '--profile') profiles.push(value());
  else if (name === '--testnet') testnet = true;
  else if (name === '--port') port = Number(value());
  else passthrough.push(own[index]);
}

const log = (message) => console.log(`\x1b[36m[desktop]\x1b[0m ${message}`);
let network = null;
let bootstrap = null;
if (testnet) {
  const { default: createTestnet } = await import('hyperdht/testnet.js');
  network = await createTestnet(3, { host: '127.0.0.1' });
  bootstrap = network.bootstrap.map(({ host, port: p }) => `${host}:${p}`).join(',');
  log(`private Hyperswarm testnet at ${bootstrap}`);
}

const server = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: false }, clearScreen: false });
await server.listen();
const devUrl = new URL(server.resolvedUrls.local[0]).origin;
log(`Vite dev server at ${devUrl}`);

const instances = (profiles.length ? profiles : [null]).map((profile) => ({ profile, child: null, restarting: false }));
let stopping = false;

function launch(instance) {
  if (stopping) return;
  const args = ['.'];
  if (instance.profile) args.push('--profile', instance.profile);
  if (bootstrap) args.push('--dht-bootstrap', bootstrap, '--dht-host', '127.0.0.1');
  // Chromium refuses to run as root with its sandbox (containers, CI).
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  args.push(...passthrough);
  const env = { ...process.env, CLASSACT_DEV_SERVER_URL: devUrl };
  // A testnet's members are all local dev instances: quick key derivation.
  if (testnet) env.CLASSACT_KDF = 'fast';
  const child = spawn(electronPath, args, { cwd: root, env, stdio: 'inherit' });
  instance.child = child;
  log(`started ${instance.profile ? `profile "${instance.profile}"` : 'the app'}`);
  child.on('exit', (code) => {
    if (instance.child !== child) return;
    instance.child = null;
    if (instance.restarting || stopping) return;
    log(`${instance.profile ? `profile "${instance.profile}"` : 'the app'} quit (${code ?? 'signal'})`);
    if (instances.every((entry) => !entry.child)) stop();
  });
}

async function restart() {
  if (stopping) return;
  log('main-process code changed: restarting Electron');
  await Promise.all(instances.map(async (instance) => {
    instance.restarting = true;
    const child = instance.child;
    if (child) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 8000))]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    instance.restarting = false;
    launch(instance);
  }));
}

let timer = null;
const watched = ['desktop', 'native', path.join('lib', 'collab'), 'server.mjs'];
const watchers = watched.map((entry) => watch(path.join(root, entry), { recursive: true }, (_event, file) => {
  if (file && /\.(tmp|swp)$|~$/.test(String(file))) return;
  clearTimeout(timer);
  timer = setTimeout(restart, 300);
}));

async function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  watchers.forEach((watcher) => watcher.close());
  for (const instance of instances) instance.child?.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await server.close();
  await network?.destroy();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

instances.forEach(launch);
