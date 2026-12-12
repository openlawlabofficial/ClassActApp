// Starts several independent ClassAct instances for browser checks: each is
// a Vite dev server in collab mode with its own collaboration runtime and
// data directory, all on one private Hyperswarm testnet (no public network).
import { spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createTestnet from 'hyperdht/testnet.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

async function waitForServer(url, timeout = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Server at ${url} did not start`);
}

export async function startInstances(count, { basePort = 5301 } = {}) {
  const testnet = await createTestnet(3, { host: '127.0.0.1' });
  const bootstrap = testnet.bootstrap.map(({ host, port }) => `${host}:${port}`).join(',');
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-browser-'));
  const instances = [];
  const launch = (instance) => {
    const { port, dataDir } = instance;
    const child = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--mode', 'collab', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
      cwd: root,
      env: { ...process.env, CLASSACT_DATA_DIR: dataDir, CLASSACT_DHT_BOOTSTRAP: bootstrap, CLASSACT_DHT_HOST: '127.0.0.1', CLASSACT_KDF: 'fast', CLASSACT_JOIN_RETRY_MS: '2000', BROWSER: 'none' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => instance.output.push(String(chunk)));
    child.stderr.on('data', (chunk) => instance.output.push(String(chunk)));
    instance.child = child;
  };
  for (let index = 0; index < count; index += 1) {
    const port = basePort + index;
    const instance = { port, url: `http://127.0.0.1:${port}`, dataDir: path.join(dataRoot, `instance-${index}`), child: null, output: [] };
    launch(instance);
    instances.push(instance);
  }
  await Promise.all(instances.map((instance) => waitForServer(`${instance.url}/`)));
  return {
    instances,
    async stop(instance) {
      if (instance.child.exitCode !== null) return;
      const exited = new Promise((resolve) => instance.child.once('exit', resolve));
      instance.child.kill('SIGTERM');
      await exited;
    },
    /** Starts a stopped instance again with the same data (an application restart). */
    async start(instance) {
      launch(instance);
      await waitForServer(`${instance.url}/`);
    },
    async destroy() {
      for (const instance of instances) if (instance.child.exitCode === null) instance.child.kill('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 500));
      await testnet.destroy();
      await fs.rm(dataRoot, { recursive: true, force: true });
    },
  };
}
