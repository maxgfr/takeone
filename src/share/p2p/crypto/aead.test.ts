import { describe, expect, test } from "bun:test";
import { generateKey } from "pqbox";
import { AeadError, open, seal } from "./aead";
import { fromUtf8, utf8 } from "./bytes";

describe("aead", () => {
  test("seal/open round-trip with AAD", () => {
    const key = generateKey();
    const sealed = seal(key, utf8("hello"), utf8("aad"));
    expect(fromUtf8(open(key, sealed, utf8("aad")))).toBe("hello");
  });

  test("nonces are random: sealing twice gives different ciphertexts", () => {
    const key = generateKey();
    expect(seal(key, utf8("x"))).not.toEqual(seal(key, utf8("x")));
  });

  test("tampered header, nonce, ciphertext, tag or AAD is rejected", () => {
    const key = generateKey();
    const sealed = seal(key, utf8("secret"), utf8("topic"));
    for (const i of [0, 3, 10, 30, sealed.length - 1]) {
      const bad = sealed.slice();
      bad[i] = (bad[i] as number) ^ 1;
      expect(() => open(key, bad, utf8("topic"))).toThrow(AeadError);
    }
    expect(() => open(key, sealed, utf8("other"))).toThrow(AeadError);
    expect(() => open(key, sealed)).toThrow(AeadError);
    expect(() => open(key, sealed.slice(0, 10))).toThrow(AeadError);
  });

  test("wrong key fails to open", () => {
    const sealed = seal(generateKey(), utf8("secret"));
    expect(() => open(generateKey(), sealed)).toThrow(AeadError);
  });

  test("keys of the wrong size are refused", () => {
    expect(() => seal(new Uint8Array(16), utf8("x"))).toThrow();
    expect(() => open(new Uint8Array(16), new Uint8Array(64))).toThrow();
  });
});
