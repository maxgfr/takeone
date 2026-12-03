/**
 * Authenticated encryption for signaling envelopes, through pqbox:
 * XChaCha20-Poly1305 with a random 192-bit nonce, so one room key can seal
 * any number of envelopes. `sealed` is pqbox's versioned AEAD format (header,
 * nonce, ciphertext and tag).
 */
import { decrypt, encrypt } from "pqbox";
import type { Bytes } from "./bytes";

export const KEY_BYTES = 32;

export class AeadError extends Error {
  constructor() {
    super("decryption failed");
    this.name = "AeadError";
  }
}

function checkKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) throw new Error("AEAD key must be 32 bytes");
}

export function seal(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Bytes {
  checkKey(key);
  return encrypt(key, plaintext, aad ? { aad } : {}) as Bytes;
}

/** Opens what `seal` produced; throws AeadError for anything forged, tampered or truncated. */
export function open(key: Uint8Array, sealed: Uint8Array, aad?: Uint8Array): Bytes {
  checkKey(key);
  try {
    return decrypt(key, sealed, aad ? { aad } : {}) as Bytes;
  } catch {
    throw new AeadError();
  }
}
