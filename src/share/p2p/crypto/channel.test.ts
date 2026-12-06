import { describe, expect, test } from "bun:test";
import { channelCipher, FRAME_OVERHEAD } from "./channel";
import { newRoomKey } from "./room";

const HOST = "12".repeat(32);
const VIEWER = "34".repeat(32);
const SESSION = "0123456789abcdef";

describe("PQBox application data channel", () => {
  test("round trips strings and binary, with no plaintext on the wire", () => {
    const key = newRoomKey();
    const h = channelCipher(key, HOST, VIEWER, SESSION, true);
    const v = channelCipher(key, HOST, VIEWER, SESSION, false);
    const text = "private video metadata";
    const sealed = h.seal(text);
    expect(sealed.length).toBe(new TextEncoder().encode(text).length + FRAME_OVERHEAD);
    expect(new TextDecoder().decode(sealed)).not.toContain(text);
    expect(v.open(sealed.buffer)).toBe(text);
    const bytes = new Uint8Array([0, 1, 2, 255]);
    expect(new Uint8Array(v.open(h.seal(bytes).buffer) as ArrayBuffer)).toEqual(bytes);
    expect(h.open(v.seal("get").buffer)).toBe("get");
    h.close();
    v.close();
  });

  test("rejects modified, wrong-session and replayed frames without consuming the counter", () => {
    const key = newRoomKey();
    const h = channelCipher(key, HOST, VIEWER, SESSION, true);
    const v = channelCipher(key, HOST, VIEWER, SESSION, false);
    const another = channelCipher(key, HOST, VIEWER, "fedcba9876543210", false);
    const differentViewer = channelCipher(key, HOST, "56".repeat(32), SESSION, false);
    const frame = h.seal("private");
    const corrupt = frame.slice();
    corrupt[corrupt.length - 1] = (corrupt[corrupt.length - 1] ?? 0) ^ 1;
    expect(() => v.open(corrupt.buffer)).toThrow();
    expect(() => another.open(frame.buffer)).toThrow();
    expect(() => differentViewer.open(frame.buffer)).toThrow();
    expect(() => h.open(frame.buffer)).toThrow();
    expect(v.open(frame.buffer)).toBe("private");
    expect(() => v.open(frame.buffer)).toThrow();
    expect(v.open(h.seal("next").buffer)).toBe("next");
    v.close();
    expect(() => v.open(h.seal("after close").buffer)).toThrow();
  });
});
