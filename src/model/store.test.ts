import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { failCommits, resetIdb, storedIn } from "../../test/fake-idb";
import { at, FakeDir, FakeFile, installOpfs, put, removeOpfs } from "../../test/fake-opfs";
import { emptyProject, parseProject } from "./project";
import {
  deleteMedia,
  deleteProject,
  getMedia,
  mediaKeys,
  mediaWriter,
  migrateMedia,
  putMedia,
  saveProject,
  sweepOrphanMedia,
  sweepVoiceovers,
} from "./store";

let root: FakeDir;
beforeEach(() => {
  root = installOpfs();
  resetIdb();
});
afterEach(removeOpfs);

describe("media on an origin shared by several sites", () => {
  it("moves our projects' files out of the root's generic projects/ folder", async () => {
    await put(["projects", "p1", "c1-screen"], "screen");
    await put(["projects", "p1", "c1-poster"], "poster");
    await put(["projects", "elsewhere", "x"], "another site's");
    await migrateMedia(["p1"]);
    expect(at("takeone", "projects", "p1", "c1-screen")).toBeInstanceOf(FakeFile);
    expect(at("takeone", "projects", "p1", "c1-poster")).toBeInstanceOf(FakeFile);
    // Our emptied folder goes; another site's folder and projects/ itself stay.
    expect(at("projects", "p1")).toBeUndefined();
    expect(at("projects", "elsewhere", "x")).toBeInstanceOf(FakeFile);
    expect(at("projects")).toBeInstanceOf(FakeDir);
    expect(await (await getMedia("p1", "c1-screen"))?.text()).toBe("screen");
    // Again: nothing left to move, nothing breaks.
    await migrateMedia(["p1"]);
    expect(at("takeone", "projects", "p1", "c1-screen")).toBeInstanceOf(FakeFile);
  });

  it("touches only its own files in a folder another site uses too", async () => {
    await put(["projects", "p1", "c1abc-screen-r.2"], "ours");
    await put(["projects", "p1", "main.ts"], "another site's");
    await put(["projects", "p1", "voice notes.txt"], "another site's");
    await migrateMedia(["p1"]);
    expect(at("takeone", "projects", "p1", "c1abc-screen-r.2")).toBeInstanceOf(FakeFile);
    expect(at("takeone", "projects", "p1", "main.ts")).toBeUndefined();
    expect(at("projects", "p1", "main.ts")).toBeInstanceOf(FakeFile);

    // One that could not move goes with its project; the rest stays.
    await put(["projects", "p1", "vo1abc-r"], "ours", false);
    await deleteProject("p1");
    expect(at("takeone", "projects", "p1")).toBeUndefined();
    expect([...(at("projects", "p1") as FakeDir).children.keys()]).toEqual([
      "main.ts",
      "voice notes.txt",
    ]);
  });

  it("still reads a file that could not move from where it was", async () => {
    await put(["projects", "p1", "c1-mic"], "voice", false);
    await migrateMedia(["p1"]);
    expect(at("projects", "p1", "c1-mic")).toBeInstanceOf(FakeFile);
    expect(await (await getMedia("p1", "c1-mic", "audio/webm"))?.text()).toBe("voice");
  });

  it("reads whole a recording only part of which could move", async () => {
    await put(["projects", "p1", "c1-mic"], "one;");
    await put(["projects", "p1", "c1-mic.1"], "two;", false);
    await put(["projects", "p1", "c1-mic.2"], "three;");
    await migrateMedia(["p1"]);
    expect(at("projects", "p1", "c1-mic.1")).toBeInstanceOf(FakeFile);
    expect(await (await getMedia("p1", "c1-mic", "audio/webm"))?.text()).toBe("one;two;three;");
    await deleteMedia("p1", "c1-mic");
    expect(at("projects", "p1", "c1-mic.1")).toBeUndefined();
    expect(at("takeone", "projects", "p1", "c1-mic.2")).toBeUndefined();
  });

  it("removes the files of takes no project kept, once they are a day old", async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    (await put(["takeone", "projects", "gone", "c1-screen"], "x")).lastModified = now - 2 * day;
    (await put(["takeone", "projects", "recording", "c2-screen"], "x")).lastModified = now - 60_000;
    (await put(["takeone", "projects", "kept", "c3-screen"], "x")).lastModified = now - 30 * day;
    await sweepOrphanMedia(["kept"], now);
    expect(at("takeone", "projects", "gone")).toBeUndefined();
    expect(at("takeone", "projects", "recording")).toBeInstanceOf(FakeDir);
    expect(at("takeone", "projects", "kept")).toBeInstanceOf(FakeDir);
  });

  it("keeps the files of a take still to recover, however old", async () => {
    const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
    (await put(["takeone", "projects", "p1", "c1-screen"], "x")).lastModified = old;
    (await put(["takeone", "projects", "p1", "c1-take"], "{}")).lastModified = old;
    await sweepOrphanMedia([]);
    expect(at("takeone", "projects", "p1", "c1-screen")).toBeInstanceOf(FakeFile);
  });

  it("removes the voice-overs no take plays, once they are a day old", async () => {
    const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const piece = { key: "vo2-r", type: "audio/webm", start: 0, end: 2, at: 0 };
    const clips = [{ id: "c1", duration: 5, voiceover: { pieces: [piece] } }];
    const res = parseProject({ id: "p1", clips });
    if (!res.ok) throw new Error(res.error);
    await saveProject(res.project);
    for (const f of ["vo1-r", "vo1-r.1", "vo2-r", "vo2-r.1", "c1-mic"])
      (await put(["takeone", "projects", "p1", f], "x")).lastModified = old;
    await put(["takeone", "projects", "p1", "vo3"], "being recorded");
    await sweepVoiceovers();
    const left = [...(at("takeone", "projects", "p1") as FakeDir).children.keys()];
    expect(left).toEqual(["vo2-r", "vo2-r.1", "c1-mic", "vo3"]);
  });

  it("leaves no empty file behind when the storage refuses to open one", async () => {
    const projects = await (
      await root.getDirectoryHandle("takeone", { create: true })
    ).getDirectoryHandle("projects", { create: true });
    projects.failOpen = true;
    await expect(mediaWriter("p1", "c1-screen")).rejects.toThrow();
    expect(at("takeone", "projects", "p1", "c1-screen")).toBeUndefined();
  });

  it("reads back from IndexedDB what the browser cannot write to a file", async () => {
    root.readOnly = true;
    const writer = await mediaWriter("p1", "c1-screen");
    await writer.write(new Blob(["one;"]));
    await writer.write(new Blob(["two;"]));
    await writer.close("video/mp4");
    expect(await (await getMedia("p1", "c1-screen", "video/mp4"))?.text()).toBe("one;two;");
    await putMedia("p1", "c1-poster", new Blob(["still"]));
    expect(await (await getMedia("p1", "c1-poster"))?.text()).toBe("still");
    expect(at("takeone", "projects", "p1", "c1-screen")).toBeUndefined();
    // They are found there too: a take to recover may be one of them.
    await putMedia("p1", "c1-take", new Blob(["{}"]));
    expect(await mediaKeys("-take")).toEqual([{ projectId: "p1", key: "c1-take" }]);
    // One recorded when an empty file was left in its place.
    await put(["takeone", "projects", "p1", "c1-screen"], "");
    expect(await (await getMedia("p1", "c1-screen", "video/mp4"))?.text()).toBe("one;two;");
  });

  it("lets go of a file whose writes failed", async () => {
    const writer = await mediaWriter("p1", "c1-screen");
    const file = at("takeone", "projects", "p1", "c1-screen") as FakeFile;
    file.failWrites = true;
    void writer.write(new Blob(["chunk"])).catch(() => undefined);
    await expect(writer.close("video/webm")).rejects.toThrow();
  });

  it("keeps what was written of a recording when the disk fills up", async () => {
    const writer = await mediaWriter("p1", "c1-screen");
    for (let i = 0; i < 12; i++) await writer.write(new Blob([`${i};`]));
    // Closed parts are on the disk already, should the tab close now.
    expect(writer.saved).toBe("0;1;2;3;4;5;6;7;8;9;".length);
    expect(await (await getMedia("p1", "c1-screen"))?.text()).toStartWith("0;1;2;3;4;5;6;7;8;9;");
    const last = at("takeone", "projects", "p1", "c1-screen.2") as FakeFile;
    last.failWrites = true;
    await expect(writer.write(new Blob(["12;"]))).rejects.toThrow();
    await expect(writer.close("video/webm")).rejects.toThrow();
    expect(at("takeone", "projects", "p1", "c1-screen.2")).toBeUndefined();
    const kept = await getMedia("p1", "c1-screen", "video/webm");
    expect(await kept?.text()).toBe("0;1;2;3;4;5;6;7;8;9;");
    expect(kept?.type).toBe("video/webm");
  });

  it("writes a recording in parts, read back as one file", async () => {
    const writer = await mediaWriter("p1", "c1-mic");
    for (let i = 0; i < 7; i++) void writer.write(new Blob([`${i};`]));
    await writer.close("audio/webm");
    expect(await (await getMedia("p1", "c1-mic", "audio/webm"))?.text()).toBe("0;1;2;3;4;5;6;");
    await put(["takeone", "projects", "p2", "c9-take"], "{}");
    expect(await mediaKeys("-take")).toEqual([{ projectId: "p2", key: "c9-take" }]);
  });
});

describe("saving a project", () => {
  it("never replaces what another version saved and this one cannot read", async () => {
    const p = emptyProject("Mine");
    const newer = { ...p, version: 99, title: "From later" };
    storedIn("projects").set(p.id, newer);
    await expect(saveProject(p)).rejects.toThrow(/Another version/);
    expect(storedIn("projects").get(p.id)).toEqual(newer);
    // A project never stored is.
    const fresh = await saveProject(emptyProject("New"));
    expect(storedIn("projects").get(fresh.id)).toMatchObject({ title: "New" });
  });

  it("is not done until it is really stored", async () => {
    const p = await saveProject(emptyProject("Kept"));
    failCommits(true);
    await expect(saveProject({ ...p, title: "Lost" })).rejects.toThrow("full");
    expect(storedIn("projects").get(p.id)).toMatchObject({ title: "Kept" });
    failCommits(false);
    await saveProject({ ...p, title: "Again" });
    expect(storedIn("projects").get(p.id)).toMatchObject({ title: "Again" });
  });
});
