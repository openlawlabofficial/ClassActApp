// Shared helpers for the multi-instance collaboration tests: a private
// Hyperswarm testnet on loopback, hosts with their own data directories,
// and a switch that cuts a host off the network.
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import DHT from 'hyperdht';
import createTestnet from 'hyperdht/testnet.js';
import Hyperswarm from 'hyperswarm';
import { CollabHost } from '../../native/host.js';

process.env.CLASSACT_KDF = 'fast';

export async function createNetwork() {
  const testnet = await createTestnet(3, { host: '127.0.0.1' });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'classact-collab-'));
  const hosts = [];
  return {
    testnet,
    root,
    async host(name, { displayName = name, pendingRetryMs = 400 } = {}) {
      const network = { offline: false, swarms: new Set() };
      const swarmFactory = (keyPair) => {
        const swarm = new Hyperswarm({
          keyPair,
          dht: new DHT({ bootstrap: testnet.bootstrap, host: '127.0.0.1' }),
        });
        if (network.offline) swarm.suspend().catch(() => {});
        network.swarms.add(swarm);
        swarm.once('close', () => network.swarms.delete(swarm));
        return swarm;
      };
      const host = new CollabHost({ dataDir: path.join(root, name), swarmFactory, pendingRetryMs, log: process.env.DEBUG_COLLAB ? (...args) => console.log(`[${name}]`, ...args) : () => {} });
      await host.ready();
      await host.setDisplayName(displayName);
      host.network = network;
      host.label = name;
      hosts.push(host);
      return host;
    },
    async destroy() {
      for (const host of hosts) await host.shutdown().catch(() => {});
      await testnet.destroy();
      await fs.rm(root, { recursive: true, force: true });
    },
  };
}

/** Cuts a host off the network (as when a laptop loses its connection). */
export async function goOffline(host) {
  host.network.offline = true;
  await Promise.all([...host.network.swarms].map((swarm) => swarm.suspend().catch(() => {})));
}

export async function goOnline(host) {
  host.network.offline = false;
  await Promise.all([...host.network.swarms].map((swarm) => swarm.resume().catch(() => {})));
}

export async function eventually(check, { timeout = 30000, interval = 150, message = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(`Timed out waiting for ${message}${last instanceof Error ? `: ${last.message}` : ''}`);
}

export const opId = () => {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export async function readRecord(host, collection, id) {
  const [record] = await host.activeOrThrow().records([`rec/${collection}/${id}`]);
  return record || null;
}
