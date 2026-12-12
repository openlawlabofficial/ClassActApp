/**
 * Cryptography for the collaboration runtime (runs only in the native
 * runtime, never in the page): personal identities, workspace credentials,
 * the password-authenticated join handshake, operation signing and
 * encryption, and encryption keys sealed for each member.
 *
 * Built on libsodium (sodium-native). Nothing here sends a password or a
 * workspace name anywhere: the discovery network only ever sees a 32-byte
 * topic derived from the name with Argon2id.
 */
import sodium from 'sodium-native';
import { canonicalJson } from '../lib/collab/canonical.js';

const b4 = (size) => Buffer.alloc(size);
const utf8 = (text) => Buffer.from(String(text), 'utf8');
export const toHex = (buffer) => Buffer.from(buffer).toString('hex');
export const fromHex = (text) => Buffer.from(String(text), 'hex');
export const toB64 = (buffer) => Buffer.from(buffer).toString('base64');
export const fromB64 = (text) => Buffer.from(String(text), 'base64');

export function randomBytes(size) {
  const buffer = b4(size);
  sodium.randombytes_buf(buffer);
  return buffer;
}

export function hash(parts, size = 32, key = null) {
  const out = b4(size);
  const input = Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : utf8(part))));
  if (key) sodium.crypto_generichash(out, input, key);
  else sodium.crypto_generichash(out, input);
  return out;
}

/** Length-prefixed concatenation, so different splits of the same bytes never collide. */
function framed(parts) {
  return Buffer.concat(parts.flatMap((part) => {
    const bytes = Buffer.isBuffer(part) ? part : utf8(part);
    const length = b4(4);
    length.writeUInt32BE(bytes.length);
    return [length, bytes];
  }));
}

/* Identities ---------------------------------------------------------------- */

/**
 * A person's identity on this device: an Ed25519 signing key (their member
 * id is its public key) and an X25519 key that workspace keys are sealed to.
 */
export function generateIdentity() {
  const publicKey = b4(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = b4(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_keypair(publicKey, secretKey);
  const boxPublicKey = b4(sodium.crypto_box_PUBLICKEYBYTES);
  const boxSecretKey = b4(sodium.crypto_box_SECRETKEYBYTES);
  sodium.crypto_box_keypair(boxPublicKey, boxSecretKey);
  return { publicKey, secretKey, boxPublicKey, boxSecretKey };
}

export function identityToJson(identity) {
  return {
    publicKey: toHex(identity.publicKey),
    secretKey: toHex(identity.secretKey),
    boxPublicKey: toHex(identity.boxPublicKey),
    boxSecretKey: toHex(identity.boxSecretKey),
  };
}

export function identityFromJson(json) {
  return {
    publicKey: fromHex(json.publicKey),
    secretKey: fromHex(json.secretKey),
    boxPublicKey: fromHex(json.boxPublicKey),
    boxSecretKey: fromHex(json.boxSecretKey),
  };
}

export function sign(message, secretKey) {
  const signature = b4(sodium.crypto_sign_BYTES);
  sodium.crypto_sign_detached(signature, Buffer.isBuffer(message) ? message : utf8(message), secretKey);
  return signature;
}

export function verify(message, signature, publicKey) {
  try {
    const sig = Buffer.isBuffer(signature) ? signature : fromHex(signature);
    const key = Buffer.isBuffer(publicKey) ? publicKey : fromHex(publicKey);
    if (sig.length !== sodium.crypto_sign_BYTES || key.length !== sodium.crypto_sign_PUBLICKEYBYTES) return false;
    return sodium.crypto_sign_verify_detached(sig, Buffer.isBuffer(message) ? message : utf8(message), key);
  } catch {
    return false;
  }
}

/* Workspace credentials ------------------------------------------------------ */

/** The same name however it was typed: Unicode-normalised, spaces collapsed, case ignored. */
export function normalizeWorkspaceName(name) {
  return String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Argon2id cost. The protocol fixes it (joiners and members must agree);
// CLASSACT_KDF=fast lowers it for automated tests only.
function kdfLimits() {
  if (process.env.CLASSACT_KDF === 'fast') return { ops: sodium.crypto_pwhash_OPSLIMIT_MIN, mem: 8192 * 1024 };
  return { ops: 3, mem: 64 * 1024 * 1024 };
}

function argon2id(password, saltText, size = 32) {
  const out = b4(size);
  const salt = hash([saltText], sodium.crypto_pwhash_SALTBYTES);
  const { ops, mem } = kdfLimits();
  return new Promise((resolve, reject) => {
    sodium.crypto_pwhash_async(out, Buffer.isBuffer(password) ? password : utf8(password), salt, ops, mem, sodium.crypto_pwhash_ALG_ARGON2ID13, (error) => {
      if (error) reject(error);
      else resolve(out);
    });
  });
}

/**
 * Where people who know a workspace's name look for its members. Only this
 * 32-byte value reaches the discovery network. Derived with Argon2id so that
 * testing guesses of names is slow.
 */
export async function rendezvousTopic(name) {
  const stretched = await argon2id(normalizeWorkspaceName(name), 'classact/rendezvous/v1');
  return hash(['classact/rendezvous-topic/v1', stretched]);
}

/**
 * The password-derived secret members hold to let people join. Not the
 * password: it cannot be turned back into it, and it is never sent; the
 * join handshake proves knowledge of it without revealing it.
 */
export async function passwordSecret(name, password) {
  const normalized = normalizeWorkspaceName(name);
  return argon2id(framed(['classact/prs/v1', normalized, String(password)]), `classact/prs-salt/v1/${normalized}`);
}

/** A workspace has one password and up to four more, all needed to join. */
export const MAX_PASSWORDS = 5;

/**
 * A workspace's passwords as a set: they may be entered in any order, and
 * empty entries are ignored. (Insisting on an order would add only a few
 * bits, and the joiner would have to learn the setting before the
 * handshake, which would reveal it.)
 */
export function passwordSet(passwords) {
  const list = (Array.isArray(passwords) ? passwords : [passwords]).map((entry) => String(entry ?? '')).filter((entry) => entry.length > 0);
  return [...new Set(list)].sort();
}

/* Organisations --------------------------------------------------------------------- */

/**
 * An organisation is a name and a 32-byte key a firm gives its people. A
 * workspace can require it: the joiner's organisation name and key are then
 * part of the join secret, so without them the password handshake fails
 * exactly as a wrong password does, and the key itself is never sent.
 */
export function parseOrganisationKey(text) {
  const hex = String(text || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return hex.length === 64 ? fromHex(hex) : null;
}

/** For sharing: eight groups of eight hexadecimal digits. */
export function formatOrganisationKey(key) {
  return toHex(key).match(/.{8}/g).join('-');
}

/**
 * A short code for a member identity (their public key). Someone asking to
 * join sees theirs; whoever admits them sees the same code beside the
 * request, and can check it with the person before letting them in.
 */
export function identityFingerprint(memberId) {
  const digest = toHex(hash(['classact/identity-fingerprint/v1', fromHex(memberId)], 16)).toUpperCase();
  return `${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
}

/** A short code colleagues can compare to check they hold the same organisation, without revealing the key. */
export function organisationFingerprint(name, key) {
  const digest = toHex(hash(['classact/org-fingerprint/v1', normalizeWorkspaceName(name), Buffer.from(key)], 16)).toUpperCase();
  return `${digest.slice(0, 4)}-${digest.slice(4, 8)}`;
}

/**
 * Join secrets, version 2: one Argon2id over the workspace's name, its
 * passwords (as a set) and, when the workspace requires one, its
 * organisation's name and key. From it come the secret members hold for the
 * handshake (prs) and the hidden rendezvous topic: members of a hidden
 * workspace wait only there, so nobody without every secret can find them,
 * or tell a wrong guess from a workspace that does not exist.
 */
export async function joinSecrets(name, passwords, organisation = null) {
  const normalized = normalizeWorkspaceName(name);
  const set = passwordSet(passwords);
  const stretched = await argon2id(framed([
    'classact/join/v2', normalized, String(set.length), ...set,
    organisation ? normalizeWorkspaceName(organisation.name) : '',
    organisation ? Buffer.from(organisation.key) : '',
  ]), `classact/join-salt/v2/${normalized}`);
  try {
    return { prs: hash(['classact/prs/v2', stretched]), hiddenTopic: hash(['classact/hidden-topic/v1', stretched]) };
  } finally {
    wipe(stretched);
  }
}

/* Join handshake (CPace over Ed25519) ---------------------------------------- */

/**
 * A balanced password-authenticated key exchange. Both sides derive a
 * generator from the password secret, the connection's Noise handshake hash
 * (so a transcript is useless on any other connection) and both peers'
 * keys. Each sends a random multiple of it; only someone with the same
 * password secret reaches the same session key. A wrong guess teaches an
 * attacker nothing that lets them test further guesses offline, and each
 * attempt needs a live connection the member can refuse.
 */
export class JoinHandshake {
  constructor({ secret, sessionId, localKey, remoteKey, role }) {
    if (!['joiner', 'member'].includes(role)) throw new Error('Unknown handshake role');
    this.role = role;
    this.sessionId = Buffer.from(sessionId);
    const channel = [Buffer.from(localKey), Buffer.from(remoteKey)].sort(Buffer.compare);
    const seed = hash([framed(['classact/cpace/v1', secret, this.sessionId, ...channel])]);
    this.generator = b4(sodium.crypto_core_ed25519_BYTES);
    sodium.crypto_core_ed25519_from_uniform(this.generator, seed);
    this.scalar = b4(sodium.crypto_core_ed25519_SCALARBYTES);
    sodium.crypto_core_ed25519_scalar_random(this.scalar);
    this.share = b4(sodium.crypto_core_ed25519_BYTES);
    sodium.crypto_scalarmult_ed25519_noclamp(this.share, this.scalar, this.generator);
    this.key = null;
  }

  /** Takes the other side's share; returns false if it is not a valid point. */
  receive(remoteShare) {
    const share = Buffer.from(remoteShare || []);
    if (share.length !== sodium.crypto_core_ed25519_BYTES || !sodium.crypto_core_ed25519_is_valid_point(share)) return false;
    const shared = b4(sodium.crypto_core_ed25519_BYTES);
    try {
      sodium.crypto_scalarmult_ed25519_noclamp(shared, this.scalar, share);
    } catch {
      return false;
    }
    const [joinerShare, memberShare] = this.role === 'joiner' ? [this.share, share] : [share, this.share];
    this.key = hash([framed(['classact/cpace/isk/v1', this.sessionId, joinerShare, memberShare])], 64, hash([shared], 32));
    sodium.sodium_memzero(this.scalar);
    sodium.sodium_memzero(shared);
    return true;
  }

  confirmation(role = this.role) {
    if (!this.key) throw new Error('Handshake incomplete');
    return hash([`classact/cpace/confirm/${role}`], 32, this.key);
  }

  checkConfirmation(value) {
    const other = this.role === 'joiner' ? 'member' : 'joiner';
    const expected = this.confirmation(other);
    const given = Buffer.from(value || []);
    return given.length === expected.length && sodium.sodium_memcmp(given, expected);
  }

  seal(message) {
    return aeadEncrypt(Buffer.from(JSON.stringify(message)), hash(['classact/cpace/box'], 32, this.key), 'classact/welcome/v1');
  }

  open(sealed) {
    const plain = aeadDecrypt(sealed, hash(['classact/cpace/box'], 32, this.key), 'classact/welcome/v1');
    return plain ? JSON.parse(plain.toString('utf8')) : null;
  }
}

/* Encryption ------------------------------------------------------------------ */

export function aeadEncrypt(plaintext, key, associated = '') {
  const nonce = randomBytes(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ciphertext = b4(plaintext.length + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES);
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(ciphertext, plaintext, utf8(associated), null, nonce, key);
  return Buffer.concat([nonce, ciphertext]);
}

export function aeadDecrypt(sealed, key, associated = '') {
  try {
    const bytes = Buffer.from(sealed);
    const nonceSize = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
    if (bytes.length < nonceSize + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES) return null;
    const nonce = bytes.subarray(0, nonceSize);
    const ciphertext = bytes.subarray(nonceSize);
    const plaintext = b4(ciphertext.length - sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES);
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(plaintext, null, ciphertext, utf8(associated), nonce, key);
    return plaintext;
  } catch {
    return null;
  }
}

/** Seals a key so only the holder of `boxPublicKey`'s secret can open it. */
export function sealFor(message, boxPublicKey) {
  const bytes = Buffer.from(message);
  const sealed = b4(bytes.length + sodium.crypto_box_SEALBYTES);
  sodium.crypto_box_seal(sealed, bytes, Buffer.isBuffer(boxPublicKey) ? boxPublicKey : fromHex(boxPublicKey));
  return sealed;
}

export function openSealed(sealed, boxPublicKey, boxSecretKey) {
  try {
    const bytes = Buffer.from(sealed);
    if (bytes.length < sodium.crypto_box_SEALBYTES) return null;
    const out = b4(bytes.length - sodium.crypto_box_SEALBYTES);
    return sodium.crypto_box_seal_open(out, bytes, boxPublicKey, boxSecretKey) ? out : null;
  } catch {
    return null;
  }
}

/* Operations -------------------------------------------------------------------- */

/** Signs an operation with the author's identity key (`by` is their public key). */
export function signOperation(op, identity) {
  const body = { ...op, by: toHex(identity.publicKey) };
  delete body.sig;
  return { ...body, sig: toHex(sign(canonicalJson(body), identity.secretKey)) };
}

export function verifyOperation(op) {
  if (!op || typeof op.sig !== 'string' || typeof op.by !== 'string') return false;
  const { sig, ...body } = op;
  return verify(canonicalJson(body), sig, op.by);
}

/**
 * The form an operation is stored and replicated in: encrypted with the
 * workspace key of the current epoch, so someone removed from the
 * workspace cannot read anything written after the key changed.
 */
export function sealOperation(op, epochId, epochKey) {
  const sealed = aeadEncrypt(Buffer.from(JSON.stringify(op)), epochKey, `classact/op/v1/${epochId}`);
  return { v: 1, e: epochId, c: toB64(sealed) };
}

export function openOperation(envelope, epochKey) {
  if (!envelope || envelope.v !== 1 || typeof envelope.c !== 'string') return null;
  const plain = aeadDecrypt(fromB64(envelope.c), epochKey, `classact/op/v1/${envelope.e}`);
  if (!plain) return null;
  try {
    return JSON.parse(plain.toString('utf8'));
  } catch {
    return null;
  }
}

/** Proof, bound to one connection, that its sender holds a member identity. */
export function memberProof(identity, sessionId, workspaceKey) {
  return sign(framed(['classact/member-proof/v1', sessionId, workspaceKey]), identity.secretKey);
}

export function checkMemberProof(publicKey, signature, sessionId, workspaceKey) {
  return verify(framed(['classact/member-proof/v1', sessionId, workspaceKey]), signature, publicKey);
}

export function joinProof(identity, sessionId, writerKey) {
  return sign(framed(['classact/join-proof/v1', sessionId, writerKey]), identity.secretKey);
}

export function checkJoinProof(publicKey, signature, sessionId, writerKey) {
  return verify(framed(['classact/join-proof/v1', sessionId, writerKey]), signature, publicKey);
}

export function memberTopic(workspaceKey) {
  return hash(['classact/member-topic/v1', Buffer.from(workspaceKey)]);
}

export function wipe(buffer) {
  if (Buffer.isBuffer(buffer)) sodium.sodium_memzero(buffer);
}
