/**
 * A private Hyperswarm discovery network for trying workspaces between
 * installed copies of ClassAct without the public network (offline, a lab,
 * a closed office network).
 *
 *   npm run desktop:testnet                 on this computer only (127.0.0.1)
 *   npm run desktop:testnet -- --host 0.0.0.0 --port 49737   reachable on the local network
 *
 * Then start each copy with the printed --dht-bootstrap address, e.g.
 *   ClassAct --profile alice --dht-bootstrap 127.0.0.1:49737
 *   ClassAct --profile bob   --dht-bootstrap 127.0.0.1:49737
 * Every copy that should meet must use the same address. Ctrl+C stops it.
 */
import os from 'node:os';
import createTestnet from 'hyperdht/testnet.js';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.findIndex((entry) => entry === `--${name}` || entry.startsWith(`--${name}=`));
  if (index < 0) return fallback;
  return args[index].includes('=') ? args[index].split('=')[1] : args[index + 1];
};
const host = option('host', '127.0.0.1');
const port = Number(option('port', 0)) || undefined;

const testnet = await createTestnet(3, { host, port });
const announce = host === '0.0.0.0'
  ? Object.values(os.networkInterfaces()).flat().filter((entry) => entry && entry.family === 'IPv4' && !entry.internal).map((entry) => entry.address)
  : [host];
const first = testnet.bootstrap[0];
console.log('Private Hyperswarm testnet running.');
for (const address of announce) console.log(`  --dht-bootstrap ${address}:${first.port}`);
console.log('\nFor example:');
console.log(`  ClassAct --profile alice --dht-bootstrap ${announce[0]}:${first.port}`);
console.log(`  ClassAct --profile bob   --dht-bootstrap ${announce[0]}:${first.port}`);
console.log('\nPress Ctrl+C to stop.');

const stop = async () => {
  await testnet.destroy();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
