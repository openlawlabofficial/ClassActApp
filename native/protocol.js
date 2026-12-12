/**
 * Message channels on a peer connection (Protomux over Hyperswarm's
 * encrypted Noise stream):
 *
 *  classact/member/v1  members prove who they are; replication starts only
 *                      after both sides accept the other as a current member.
 *  classact/join/v1    a newcomer and a member run the password handshake.
 */
import Protomux from 'protomux';
import c from 'compact-encoding';

export const MEMBER_PROTOCOL = 'classact/member/v1';
export const JOIN_PROTOCOL = 'classact/join/v1';

/** Opens a JSON message channel; `handlers.onmessage(message)` and `handlers.onclose()`. */
export function openChannel(connection, protocol, id, handlers) {
  const mux = Protomux.from(connection);
  const channel = mux.createChannel({
    protocol,
    id: id || null,
    unique: true,
    onopen: () => handlers.onopen?.(),
    onclose: () => handlers.onclose?.(),
  });
  if (!channel) return null;
  const message = channel.addMessage({
    encoding: c.json,
    onmessage: (value) => {
      try {
        handlers.onmessage?.(value);
      } catch (error) {
        handlers.onerror?.(error);
      }
    },
  });
  channel.open();
  return {
    send: (value) => {
      if (!channel.closed) message.send(value);
    },
    close: () => channel.close(),
    get closed() {
      return channel.closed;
    },
  };
}

/** Calls `create()` when the remote side opens a channel of this protocol first. */
export function onRemoteChannel(connection, protocol, id, create) {
  const mux = Protomux.from(connection);
  mux.pair({ protocol, id: id || null }, () => create());
}

export function sessionOf(connection) {
  return {
    sessionId: connection.handshakeHash,
    localKey: connection.publicKey,
    remoteKey: connection.remotePublicKey,
    remoteId: connection.remotePublicKey?.toString('hex') || '',
  };
}
