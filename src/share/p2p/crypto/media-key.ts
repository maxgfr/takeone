/** PQBox hybrid KEM establishes an independent key for each viewer connection.
 * The room link only authorizes signaling; the signed offer carries a sealed
 * media key that other authorized viewers cannot open.
 */
import { generateKey, kemKeygen, open, seal } from "pqbox";
import { type Bytes, fromB64u, toB64u } from "./bytes";

export const KEM_PUBLIC_LENGTH = 2228;
export const MEDIA_BOX_LENGTH = 2324;

function decode(text: string, length: number): Bytes {
  if (text.length !== length) throw new Error("Invalid media key");
  return fromB64u(text);
}

export function createJoinKey() {
  const pair = kemKeygen("pqbox-max");
  return { publicText: toB64u(pair.publicKey), secret: pair.secretKey };
}

export function createMediaBox(publicText: string) {
  const key = generateKey();
  try {
    return { key, box: toB64u(seal(decode(publicText, KEM_PUBLIC_LENGTH), key)) };
  } catch (error) {
    key.fill(0);
    throw error;
  }
}

export function openMediaBox(secret: Uint8Array, text: string): Uint8Array {
  const key = open(secret, decode(text, MEDIA_BOX_LENGTH));
  if (key.length !== 32) {
    key.fill(0);
    throw new Error("Invalid media key");
  }
  return key;
}
