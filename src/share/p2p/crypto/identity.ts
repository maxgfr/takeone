/**
 * Ephemeral signing identities, through pqbox: composite pqbox-max signatures
 * (ML-DSA-87 + ECDSA P-384, both must verify). A peer id is the SHA-256
 * fingerprint of the public key, so ids are self-certifying: whoever signs an
 * envelope with the key that hashes to an id speaks for that id, and nobody
 * else can. The share link carries the host's peer id, which is how a viewer
 * knows it talks to the author's tab and not to another viewer holding the
 * same link.
 */
import { DEFAULT_SUITE, sha256, sign, signKeygen, verify } from "pqbox";
import { type Bytes, concat, toHex, utf8 } from "./bytes";

export interface Identity {
  peerId: string;
  publicKey: Bytes;
  sign(data: Uint8Array): Bytes;
}

/** The suite every identity uses; pqbox reads no other unless told to. */
export const SUITE = DEFAULT_SUITE;
/** Serialized pqbox-max signing public key and signature sizes. */
export const PUBLIC_KEY_BYTES = 2695;
export const SIGNATURE_BYTES = 4729;
/** A peer id is a full SHA-256 fingerprint, in hex. */
export const PEER_ID_BYTES = 32;
export const PEER_ID_LENGTH = PEER_ID_BYTES * 2;

const PEER_ID_RE = new RegExp(`^[0-9a-f]{${PEER_ID_LENGTH}}$`);

export function peerIdOf(publicKey: Uint8Array): string {
  return toHex(sha256(concat(utf8("takeone/id/v2"), publicKey)));
}

export function isPeerId(s: unknown): s is string {
  return typeof s === "string" && PEER_ID_RE.test(s);
}

export function createIdentity(): Identity {
  const { publicKey, secretKey } = signKeygen(SUITE);
  return {
    peerId: peerIdOf(publicKey),
    publicKey: publicKey as Bytes,
    sign: (data) => sign(secretKey, data) as Bytes,
  };
}

/** True only for a valid pqbox-max signature of `data` by `publicKey`. Never throws. */
export function verifySignature(publicKey: Uint8Array, sig: Uint8Array, data: Uint8Array): boolean {
  if (publicKey.length !== PUBLIC_KEY_BYTES || sig.length !== SIGNATURE_BYTES) return false;
  try {
    return verify(publicKey, data, sig);
  } catch {
    return false;
  }
}
