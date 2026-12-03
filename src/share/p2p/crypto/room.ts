/**
 * Room secrets for a shared video. A room is a 256-bit random key (pqbox
 * `generateKey`) that only ever travels in the link's #fragment (never sent
 * to any server). The rest is derived from it with pqbox's HKDF-SHA-256:
 *
 *   topic_d = HKDF(key, "topic/<utc day>")   public rendezvous id, rotates daily
 *   sigKey  = HKDF(key, "sig")               XChaCha20-Poly1305 key for signaling envelopes
 */
import { generateKey, hkdfSha256 } from "pqbox";
import { KEY_BYTES } from "./aead";
import { type Bytes, utf8 } from "./bytes";

export const ROOM_KEY_BYTES = 32;
const DAY_MS = 86_400_000;
const SALT = utf8("takeone/share/v2");

export function newRoomKey(): Bytes {
  return generateKey() as Bytes;
}

export function utcDay(ms: number = Date.now()): number {
  return Math.floor(ms / DAY_MS);
}

export function hkdf(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string | Uint8Array,
  length = 32,
): Bytes {
  return hkdfSha256(ikm, {
    salt,
    info: typeof info === "string" ? utf8(info) : info,
    length,
  }) as Bytes;
}

export interface RoomSecrets {
  sigKey: Bytes;
  /** Rendezvous topic for a UTC day (cached). */
  topic(day: number): Bytes;
}

export function deriveRoomSecrets(key: Uint8Array): RoomSecrets {
  if (key.length !== ROOM_KEY_BYTES) throw new Error("room key must be 32 bytes");
  const sigKey = hkdf(key, SALT, "sig", KEY_BYTES);
  const topics = new Map<number, Bytes>();
  return {
    sigKey,
    topic(day) {
      let t = topics.get(day);
      if (!t) {
        t = hkdf(key, SALT, `topic/${day}`);
        topics.set(day, t);
      }
      return t;
    },
  };
}
