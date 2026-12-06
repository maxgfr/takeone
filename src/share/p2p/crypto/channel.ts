/**
 * Application-layer protection for the ordered, reliable DataChannel.
 * The independent 256-bit media root is established with a hybrid PQ KEM.
 * Derive separate keys from the signed sender/receiver identities and fresh
 * negotiation id. Use PQBox's versioned AEAD with a sequence in AAD; no
 * plaintext, unverified frame or replay is delivered to the application.
 */
import {
  createFrameOpener,
  createFrameSealer,
  hkdfSha256,
  FRAME_OVERHEAD as PQBOX_FRAME_OVERHEAD,
} from "pqbox";
import { type Bytes, concat, fromHex, fromUtf8, utf8 } from "./bytes";
import { isPeerId } from "./identity";

/** PQBox frame overhead and encrypted type byte. */
export const FRAME_OVERHEAD = PQBOX_FRAME_OVERHEAD + 1;
export const MAX_FRAME_BYTES = 256 * 1024 + 8 + FRAME_OVERHEAD;

function context(host: string, viewer: string, session: string): Bytes {
  if (!isPeerId(host) || !isPeerId(viewer) || !/^[A-Za-z0-9_-]{16}$/.test(session)) {
    throw new Error("invalid authenticated channel context");
  }
  // Both peer ids and the negotiation id have fixed widths.
  return concat(fromHex(host), fromHex(viewer), utf8(session));
}

export interface ChannelCipher {
  seal(data: string | Bytes): Bytes;
  open(frame: ArrayBuffer): string | ArrayBuffer;
  close(): void;
}

export function channelCipher(
  sessionKey: Uint8Array,
  host: string,
  viewer: string,
  session: string,
  initiator: boolean,
): ChannelCipher {
  if (sessionKey.length !== 32) throw new Error("invalid media key");
  const ctx = context(host, viewer, session);
  const key = (direction: string) =>
    hkdfSha256(sessionKey, {
      salt: utf8("takeone/v4/channel-key"),
      info: concat(utf8(direction), ctx),
      length: 32,
    }) as Bytes;
  const outgoing = key(initiator ? "host" : "viewr");
  const incoming = key(initiator ? "viewr" : "host");
  const frameContext = concat(utf8("takeone/v4/channel-frame"), ctx);
  const sealer = createFrameSealer(outgoing, {
    context: frameContext,
    maxPayloadBytes: MAX_FRAME_BYTES - PQBOX_FRAME_OVERHEAD,
  });
  const opener = createFrameOpener(incoming, {
    context: frameContext,
    maxPayloadBytes: MAX_FRAME_BYTES - PQBOX_FRAME_OVERHEAD,
  });
  outgoing.fill(0);
  incoming.fill(0);
  let closed = false;
  return {
    seal(data) {
      if (closed) throw new Error("channel closed");
      const text = typeof data === "string";
      const body = text ? utf8(data) : data;
      if (body.byteLength + FRAME_OVERHEAD > MAX_FRAME_BYTES) throw new Error("frame too large");
      const plain = concat(new Uint8Array([text ? 0 : 1]), body);
      try {
        return sealer.seal(plain);
      } finally {
        plain.fill(0);
      }
    },
    open(frame) {
      if (closed || frame.byteLength < FRAME_OVERHEAD || frame.byteLength > MAX_FRAME_BYTES)
        throw new Error("invalid encrypted frame");
      const plain = opener.open(new Uint8Array(frame));
      try {
        if (plain[0] === 0) {
          const text = fromUtf8(plain.subarray(1));
          return text;
        }
        if (plain[0] !== 1) throw new Error("invalid frame type");
        const data = new Uint8Array(plain.subarray(1)).buffer;
        return data;
      } finally {
        plain.fill(0);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      sealer.close();
      opener.close();
    },
  };
}
