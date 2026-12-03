import { describe, expect, test } from "bun:test";
import { sign, signKeygen } from "pqbox";
import { utf8 } from "./bytes";
import {
  createIdentity,
  isPeerId,
  PEER_ID_LENGTH,
  PUBLIC_KEY_BYTES,
  peerIdOf,
  SIGNATURE_BYTES,
  verifySignature,
} from "./identity";

describe("identity", () => {
  test("peer ids are the SHA-256 fingerprint of the identity key", () => {
    const id = createIdentity();
    expect(PEER_ID_LENGTH).toBe(64);
    expect(id.peerId).toMatch(/^[0-9a-f]{64}$/);
    expect(isPeerId(id.peerId)).toBe(true);
    expect(peerIdOf(id.publicKey)).toBe(id.peerId);
    expect(createIdentity().peerId).not.toBe(id.peerId);
    expect(isPeerId("not-a-peer-id")).toBe(false);
    expect(isPeerId(id.peerId.slice(1))).toBe(false);
    expect(isPeerId(id.peerId.toUpperCase())).toBe(false);
  });

  test("keys and signatures have the pqbox-max sizes", () => {
    const id = createIdentity();
    expect(id.publicKey.length).toBe(PUBLIC_KEY_BYTES);
    expect(id.sign(utf8("x")).length).toBe(SIGNATURE_BYTES);
  });

  test("signatures verify with the right key and message only", () => {
    const a = createIdentity();
    const b = createIdentity();
    const sig = a.sign(utf8("hello"));
    expect(verifySignature(a.publicKey, sig, utf8("hello"))).toBe(true);
    expect(verifySignature(a.publicKey, sig, utf8("hellO"))).toBe(false);
    expect(verifySignature(b.publicKey, sig, utf8("hello"))).toBe(false);
  });

  test("tampered, truncated or garbage signatures and keys are refused without throwing", () => {
    const a = createIdentity();
    const sig = a.sign(utf8("hello"));
    for (const i of [0, 10, 100, sig.length - 1]) {
      const bad = sig.slice();
      bad[i] = (bad[i] as number) ^ 1;
      expect(verifySignature(a.publicKey, bad, utf8("hello"))).toBe(false);
    }
    expect(verifySignature(a.publicKey, sig.slice(1), utf8("hello"))).toBe(false);
    expect(verifySignature(a.publicKey, new Uint8Array(SIGNATURE_BYTES), utf8("hello"))).toBe(
      false,
    );
    expect(verifySignature(new Uint8Array(PUBLIC_KEY_BYTES), sig, utf8("hello"))).toBe(false);
  });

  test("a key from another suite is refused", () => {
    const legacy = signKeygen("xwing");
    const sig = sign(legacy.secretKey, utf8("hello"), { allowSuites: ["xwing"] });
    expect(verifySignature(legacy.publicKey, sig, utf8("hello"))).toBe(false);
  });
});
