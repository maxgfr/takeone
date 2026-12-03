// Copied from veil (github.com/maxgfr/veil, MIT): src/signal/torrent.test.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { serveApp } from "../../../../test/serve";
import { randomBytes } from "../crypto/bytes";
import { infoHash, TorrentTransport, trackerId } from "./torrent";

const server = serveApp({ port: 0, dir: "/nonexistent" });
const url = `ws://localhost:${server.port}/tracker`;
afterAll(() => server.stop());
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(peerId: string) {
  const got: string[] = [];
  let resolveOnline: () => void = () => {};
  const online = new Promise<void>((r) => {
    resolveOnline = r;
  });
  const t = new TorrentTransport([url], peerId, {
    onEnvelope: (wire) => got.push(wire),
    onStatus: (s) => {
      if (s.state === "online") resolveOnline();
    },
  });
  return { t, got, online };
}

describe("torrent transport", () => {
  test("broadcast reaches the swarm and direct messages reach only their target", async () => {
    const topic = randomBytes(32);
    const A = "a".repeat(64);
    const a = client(A);
    const b = client("b".repeat(64));
    const c = client("c".repeat(64));
    await Promise.all([a.online, b.online, c.online]);
    for (const x of [a, b, c]) x.t.join(topic);
    await wait(80);
    a.t.send(topic, "hello-wire");
    await wait(80);
    expect(b.got).toEqual(["hello-wire"]);
    expect(c.got).toEqual(["hello-wire"]);
    expect(a.got).toEqual([]);
    b.t.send(topic, "direct-wire", A);
    await wait(80);
    expect(a.got).toEqual(["direct-wire"]);
    expect(c.got).toEqual(["hello-wire"]);
    for (const x of [a, b, c]) x.t.close();
  });

  test("info_hash is the first 20 bytes of the topic", () => {
    const topic = randomBytes(32);
    const h = infoHash(topic);
    expect(h.length).toBe(20);
    expect(h.charCodeAt(19)).toBe(topic[19] as number);
  });

  test("broadcasts of large envelopes send fewer copies", async () => {
    const topic = randomBytes(32);
    const a = client("d".repeat(64));
    await a.online;
    a.t.join(topic);
    await wait(50);
    const before = server.tracker.seen.length;
    a.t.send(topic, "x".repeat(20_000));
    await wait(80);
    const frames = server.tracker.seen.slice(before) as { offers?: unknown[] }[];
    const offers = frames.flatMap((f) => f.offers ?? []);
    expect(offers.length).toBe(3);
    a.t.close();
  });

  test("the tracker peer_id is the first 20 characters of the peer id", () => {
    expect(trackerId("f".repeat(64))).toBe("f".repeat(20));
    expect(() => new TorrentTransport([], "short", { onEnvelope() {}, onStatus() {} })).toThrow();
  });
});
