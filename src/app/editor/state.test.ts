import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { resetIdb, storedIn } from "../../../test/fake-idb";
import { applyAsk } from "../../ai/ask";
import {
  type ClipTranscript,
  type Project,
  parseProject,
  withTranscript,
} from "../../model/project";
import { getProject, saveProject } from "../../model/store";
import {
  closeProject,
  flushSave,
  history,
  openProject,
  project,
  redo,
  refreshProject,
  saveError,
  undo,
  update,
  updateClip,
  updateClipOf,
  updateProject,
} from "./state";

const box = { x: 0, y: 0, w: 0.5, h: 0.5 };
const cut = { id: "x1", clip: "a", start: 1, end: 2, reason: "manual" as const };

function make(o: Record<string, unknown> = {}): Project {
  const res = parseProject({ id: "p1", title: "One", clips: [{ id: "a", duration: 5 }], ...o });
  if (!res.ok) throw new Error(res.error);
  return res.project;
}

/** What another tab does: reads the project and saves it changed, a little later. */
async function elsewhere(fn: (p: Project) => Project): Promise<void> {
  const p = await getProject("p1");
  if (!p) throw new Error("not stored");
  await new Promise((r) => setTimeout(r, 2));
  await saveProject(fn(p));
}

beforeEach(async () => {
  resetIdb();
  await saveProject(make());
  await openProject("p1");
});
afterEach(async () => {
  closeProject();
  // What it saves on closing is done before the next test starts.
  await new Promise((r) => setTimeout(r, 5));
});

describe("one project open in two tabs", () => {
  it("a tab with no edits of its own never saves over the other's", async () => {
    await elsewhere((p) => ({ ...p, title: "Renamed", cuts: [cut] }));
    await flushSave();
    expect(await getProject("p1")).toMatchObject({ title: "Renamed", cuts: [cut] });
    // And takes them up when it is looked at again.
    await refreshProject();
    expect(project.value).toMatchObject({ title: "Renamed", cuts: [cut] });
    update((p) => ({ ...p, title: "Then here" }));
    await flushSave();
    expect(await getProject("p1")).toMatchObject({ title: "Then here", cuts: [cut] });
  });

  it("a tab keeps the edits it has not saved yet", async () => {
    update((p) => ({ ...p, title: "Typing" }));
    await elsewhere((p) => ({ ...p, title: "Renamed" }));
    await refreshProject();
    expect(project.value?.title).toBe("Typing");
    expect(history.value.undo).toBe(1);
  });

  it("does not bring back a project the other tab deleted", async () => {
    update((p) => ({ ...p, title: "Still here" }));
    storedIn("projects").delete("p1");
    await flushSave();
    expect(storedIn("projects").size).toBe(0);
    expect(saveError.value).toContain("deleted");
  });

  it("undoing a step from before a take came keeps the take's zooms", async () => {
    update((p) => ({ ...p, title: "Renamed" }));
    const zoom = { id: "z1", clip: "b", start: 0, end: 2, box, auto: true };
    const take = make({ clips: [{ id: "b", duration: 3 }] }).clips;
    await elsewhere((p) => ({ ...p, clips: [...p.clips, ...take], zooms: [zoom] }));
    await flushSave();
    expect(project.value?.clips.map((c) => c.id)).toEqual(["a", "b"]);
    undo();
    expect(project.value).toMatchObject({ title: "One", zooms: [zoom] });
    expect(project.value?.clips.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("an answer that comes once another project is open", () => {
  it("goes to the project it was asked for", async () => {
    await saveProject(make({ id: "p2", title: "Two", clips: [{ id: "b", duration: 3 }] }));
    await openProject("p2");
    const changed = await updateProject("p1", (p) => ({ ...p, title: "Written", cuts: [cut] }));
    expect(changed?.title).toBe("Written");
    await updateClipOf("p1", "a", (c) => ({ ...c, voice: "none" }));
    expect(project.value?.title).toBe("Two");
    expect(history.value.undo).toBe(0);
    expect(await getProject("p1")).toMatchObject({ title: "Written", cuts: [cut] });
    expect((await getProject("p1"))?.clips[0]?.voice).toBe("none");
    // The one open takes it as an edit, and one deleted since stays deleted.
    await updateProject("p2", (p) => ({ ...p, title: "Written too" }));
    expect(project.value?.title).toBe("Written too");
    expect(history.value.undo).toBe(1);
    expect(await updateProject("p3", (p) => p)).toBeNull();
    expect(await getProject("p3")).toBeNull();
  });
});

describe("undoing a request that corrected the transcript", () => {
  const said = (text: string): ClipTranscript => ({
    text,
    segments: [],
    words: [{ text, start: 0, end: 1 }],
    wordTimings: "exact",
  });
  const words = () => project.value?.clips.map((c) => c.transcript?.text);
  const plan = (after: string) => ({
    ...{ cuts: [cut], restore: [], zooms: [], layouts: [], blurs: [], chapters: null },
    fixes: [{ clip: "a", before: said("dashbord"), after: said(after) }],
  });

  it("brings back the words and the edit in one step, and again with redo", async () => {
    updateClip("a", (c) => withTranscript(c, "take", said("dashbord")));
    update((p) => applyAsk(p, plan("dashboard")));
    expect(words()).toEqual(["dashboard"]);
    // Saving in between changes nothing to it.
    await flushSave();
    expect(history.value.undo).toBe(1);
    undo();
    expect(words()).toEqual(["dashbord"]);
    expect(project.value?.cuts).toEqual([]);
    redo();
    expect(words()).toEqual(["dashboard"]);
    expect(project.value?.cuts).toEqual([cut]);
    undo();
    expect(words()).toEqual(["dashbord"]);
  });

  it("leaves a word corrected by hand since", () => {
    updateClip("a", (c) => withTranscript(c, "take", said("dashbord")));
    update((p) => applyAsk(p, plan("dashboard")));
    updateClip("a", (c) => withTranscript(c, "take", said("homepage")));
    undo();
    expect(words()).toEqual(["homepage"]);
    expect(project.value?.cuts).toEqual([]);
  });
});
