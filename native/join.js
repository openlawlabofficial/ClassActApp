/**
 * Joining a workspace by name and password(s), like entering a private room.
 *
 * The device looks for members on the topic derived from the name, and on
 * the hidden topic derived from every secret (where members of a hidden
 * workspace wait). With each member it reaches it learns which secret the
 * workspace uses (`params`), runs the password handshake, and then either
 * receives the workspace's keys in a message only that handshake can open,
 * or, for a workspace that admits new members on approval, is told its
 * request is waiting ("Provisional": no keys until an owner or
 * administrator admits it; ask again later with the same device store).
 *
 * Outcomes, kept apart so the person can be told what happened:
 *   joined          a member let this device in
 *   pending         the request is waiting for an owner or administrator
 *   declined        the request was declined
 *   wrong-password  members were reached and none accepted the password(s)
 *   org-required    the workspace admits only members of an organisation,
 *                   and no organisation is selected on this device
 *   unreachable     no member could be reached: nobody online, the wrong
 *                   name, joining closed, or, for a hidden workspace, any
 *                   wrong secret (it gives no sign that it exists)
 *   removed         this person was removed from the workspace
 *   busy            too many recent attempts; try again later
 */
import Autobase from 'autobase';
import Corestore from 'corestore';
import * as crypto from './crypto.js';
import { openChannel, sessionOf, JOIN_PROTOCOL } from './protocol.js';
import { defaultSwarmFactory, WorkspaceError } from './workspace.js';

/**
 * Everything a joiner needs to find and prove itself to a workspace, derived
 * once from the name, the passwords and the selected organisation, so asking
 * again later needs neither the passwords nor more Argon2 work. Kept only
 * sealed in the keystore. Values are hex (topics) or base64 (secrets).
 */
export async function deriveJoinSecrets({ name, passwords, organisation = null }) {
  const set = crypto.passwordSet(passwords);
  if (!set.length) throw new WorkspaceError('invalid', 'Enter the workspace’s password.');
  const [nameTopic, plain, withOrganisation, v1] = await Promise.all([
    crypto.rendezvousTopic(name),
    crypto.joinSecrets(name, set, null),
    organisation ? crypto.joinSecrets(name, set, organisation) : null,
    // Workspaces from before extra passwords and organisations hold this secret.
    set.length === 1 ? crypto.passwordSecret(name, set[0]) : null,
  ]);
  return {
    nameTopic: crypto.toHex(nameTopic),
    hiddenTopics: [plain.hiddenTopic, withOrganisation?.hiddenTopic].filter(Boolean).map(crypto.toHex),
    v1: v1 ? crypto.toB64(v1) : null,
    v2: crypto.toB64(plain.prs),
    v2org: withOrganisation ? crypto.toB64(withOrganisation.prs) : null,
    organisation: organisation?.name || null,
  };
}

/**
 * @returns {Promise<{ status: 'joined', record: { id, encryptionKey, name, epochs } } | { status: 'pending' }>}
 * @throws {WorkspaceError} with code 'wrong-password' | 'declined' | 'org-required' | 'unreachable' | 'removed' | 'busy' | 'failed'
 */
export async function joinWorkspace({
  directory, identity, name, secrets, displayName,
  swarmFactory = defaultSwarmFactory, timeout = 25000, settle = 2500, onProgress = () => {}, log = () => {},
}) {
  onProgress({ stage: 'preparing' });
  const store = new Corestore(directory);
  await store.ready();
  const writer = await Autobase.getLocalKey(store);
  const keyPair = await store.createKeyPair('classact-swarm');
  const swarm = swarmFactory(keyPair);
  const outcomes = [];

  try {
    const result = await new Promise((resolve) => {
      let settled = false;
      let settleTimer = null;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(settleTimer);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeout);

      swarm.on('connection', (connection) => {
        connection.on('error', () => {});
        onProgress({ stage: 'handshake' });
        const session = sessionOf(connection);
        let handshake = null;
        let done = false;
        const report = (outcome) => {
          if (done) return;
          done = true;
          outcomes.push(outcome);
          if (outcome.code === 'joined' || outcome.code === 'pending') return finish(outcome);
          // Another member may still accept (two workspaces can share a
          // name); wait briefly before giving the verdict.
          if (!settleTimer) settleTimer = setTimeout(() => finish(null), settle);
          connection.destroy();
        };
        const channel = openChannel(connection, JOIN_PROTOCOL, null, {
          onopen: () => channel.send({ t: 'hello' }),
          onmessage: (message) => {
            if (message?.t === 'params' && !handshake) {
              const secret = message.kdf === 'v2' ? (message.org ? secrets.v2org : secrets.v2) : secrets.v1;
              if (!secret) return report({ code: message.kdf === 'v2' && message.org ? 'org-required' : 'wrong-password' });
              handshake = new crypto.JoinHandshake({ secret: crypto.fromB64(secret), sessionId: session.sessionId, localKey: session.localKey, remoteKey: session.remoteKey, role: 'joiner' });
              channel.send({ t: 'start', share: crypto.toHex(handshake.share) });
              return;
            }
            if (message?.t === 'reply' && handshake) {
              if (!handshake.receive(Buffer.from(message.share || '', 'hex')) || !handshake.checkConfirmation(Buffer.from(message.confirm || '', 'hex'))) {
                channel.send({ t: 'abort' });
                return report({ code: 'wrong-password' });
              }
              onProgress({ stage: 'admitting' });
              const box = handshake.seal({
                identity: crypto.toHex(identity.publicKey),
                boxKey: crypto.toHex(identity.boxPublicKey),
                writer: crypto.toHex(writer),
                displayName,
                proof: crypto.toHex(crypto.joinProof(identity, session.sessionId, writer)),
              });
              channel.send({ t: 'request', confirm: crypto.toHex(handshake.confirmation()), box: box.toString('base64') });
              return;
            }
            if (message?.t === 'pending') return report({ code: 'pending' });
            if (message?.t === 'welcome' && handshake) {
              const welcome = handshake.open(Buffer.from(message.box || '', 'base64'));
              if (!welcome?.workspace || !welcome.encryptionKey) return report({ code: 'failed' });
              return report({ code: 'joined', welcome });
            }
            if (message?.t === 'error') {
              const code = { denied: 'wrong-password', removed: 'removed', busy: 'busy', declined: 'declined', unavailable: 'silent' }[message.code] || 'failed';
              return report({ code });
            }
          },
          // A member hanging up without a word (joining closed, or a hidden
          // workspace refusing) counts as nobody there.
          onclose: () => {
            if (!done) report({ code: 'silent' });
          },
        });
        if (!channel) report({ code: 'failed' });
      });

      onProgress({ stage: 'searching' });
      for (const topic of [secrets.nameTopic, ...(secrets.hiddenTopics || [])]) swarm.join(crypto.fromHex(topic), { server: false, client: true });
      swarm.flush().catch(() => {});
    });

    if (result?.code === 'joined') {
      const { welcome } = result;
      onProgress({ stage: 'joined' });
      return {
        status: 'joined',
        record: {
          id: welcome.workspace,
          encryptionKey: welcome.encryptionKey,
          name: welcome.name || String(name).trim(),
          epochs: welcome.epochs || {},
        },
      };
    }
    if (result?.code === 'pending') {
      onProgress({ stage: 'pending' });
      return { status: 'pending' };
    }
    const codes = outcomes.map((outcome) => outcome.code);
    log('join outcomes', codes);
    if (codes.includes('declined')) throw new WorkspaceError('declined', 'Your request to join was declined.');
    if (codes.includes('removed')) throw new WorkspaceError('removed', 'You were removed from this workspace.');
    if (codes.includes('org-required')) throw new WorkspaceError('org-required', 'This workspace only admits members of an organisation. Add the organisation’s name and key in Settings › Workspaces, select it, and try again.');
    if (codes.includes('wrong-password')) throw new WorkspaceError('wrong-password', 'The password, or the organisation key, is not correct.');
    if (codes.includes('busy')) throw new WorkspaceError('busy', 'Too many attempts. Try again later.');
    if (codes.includes('failed')) throw new WorkspaceError('failed', 'A member was reached but could not let you in.');
    throw new WorkspaceError('unreachable', 'No workspace with this name and password could be reached. Check them, or try again when a member is online.');
  } finally {
    await swarm.destroy().catch(() => {});
    await store.close().catch(() => {});
  }
}
