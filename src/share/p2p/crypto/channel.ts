/**
 * Application-layer protection for the ordered, reliable DataChannel.
 * The independent 256-bit media root is established with a hybrid PQ KEM.
 * Derive separate keys from the signed sender/receiver identities and fresh
 * negotiation id. Use PQBox's versioned AEAD with a sequence in AAD; no
 * plaintext, unverified frame or replay is delivered to the application.
 */
import { decrypt, encrypt, hkdfSha256 } from "pqbox";
import { type Bytes, concat, fromHex, fromUtf8, utf8 } from "./bytes";
import { isPeerId } from "./identity";

/** PQBox AEAD header (6), XChaCha nonce (24), tag (16), encrypted type byte (1). */
export const FRAME_OVERHEAD = 47;
export const MAX_FRAME_BYTES = 256 * 1024 + 8 + FRAME_OVERHEAD;

function seqBytes(seq: number): Bytes {
  if (!Number.isSafeInteger(seq) || seq < 0) throw new Error("channel sequence exhausted");
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(seq));
  return out;
}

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
  const aad = (seq: number) => concat(utf8("takeone/v4/channel-frame"), ctx, seqBytes(seq));
  let sent = 0;
  let received = 0;
  let closed = false;
  return {
    seal(data) {
      if (closed) throw new Error("channel closed");
      const text = typeof data === "string";
      const body = text ? utf8(data) : data;
      if (body.byteLength + FRAME_OVERHEAD > MAX_FRAME_BYTES) throw new Error("frame too large");
      const plain = concat(new Uint8Array([text ? 0 : 1]), body);
      try {
        const sealed = encrypt(outgoing, plain, { aad: aad(sent) }) as Bytes;
        sent++;
        return sealed;
      } finally {
        plain.fill(0);
      }
    },
    open(frame) {
      if (closed || frame.byteLength < FRAME_OVERHEAD || frame.byteLength > MAX_FRAME_BYTES)
        throw new Error("invalid encrypted frame");
      const plain = decrypt(incoming, new Uint8Array(frame), { aad: aad(received) });
      try {
        if (plain[0] === 0) {
          const text = fromUtf8(plain.subarray(1));
          received++;
          return text;
        }
        if (plain[0] !== 1) throw new Error("invalid frame type");
        const data = new Uint8Array(plain.subarray(1)).buffer;
        received++;
        return data;
      } finally {
        plain.fill(0);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      outgoing.fill(0);
      incoming.fill(0);
    },
  };
}
