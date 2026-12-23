import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { resetIdb, storedIn } from "../../test/fake-idb";
import { at, FakeFile, installOpfs, put, removeOpfs } from "../../test/fake-opfs";
import { recoverTakes } from "./recover";

const locks = Object.getOwnPropertyDescriptor(globalThis.navigator, "locks");

beforeEach(() => {
  installOpfs();
  resetIdb();
  Object.defineProperty(globalThis.navigator, "locks", {
    configurable: true,
    // Nobody else is recording.
    value: { request: (_: string, __: unknown, run: (lock: unknown) => unknown) => run({}) },
  });
});
afterEach(() => {
  removeOpfs();
  if (locks) Object.defineProperty(globalThis.navigator, "locks", locks);
  else delete (globalThis.navigator as { locks?: unknown }).locks;
});

/** What a tab leaves when it closes on a take: its note, as written when the take started. */
async function leaveNote() {
  const screen = { key: "c1-screen", type: "video/mp4" };
  const note = { title: "Closed", clip: { id: "c1", duration: 0, screen } };
  await put(["takeone", "projects", "p1", "c1-take"], JSON.stringify(note));
}
const file = (name: string) => at("takeone", "projects", "p1", name);

describe("a take left by a closed tab", () => {
  it("keeps its files when their length cannot be read", async () => {
    await leaveNote();
    await put(["takeone", "projects", "p1", "c1-screen"], "a video this version cannot measure");
    expect(await recoverTakes()).toEqual([]);
    expect(file("c1-screen")).toBeInstanceOf(FakeFile);
    // The note too: the next visit tries again.
    expect(file("c1-take")).toBeInstanceOf(FakeFile);
    expect(storedIn("projects").size).toBe(0);
  });

  it("is forgotten when nothing of it was written", async () => {
    await leaveNote();
    await put(["takeone", "projects", "p1", "c1-screen"], "");
    expect(await recoverTakes()).toEqual([]);
    expect(file("c1-screen")).toBeUndefined();
    expect(file("c1-take")).toBeUndefined();
  });
});
