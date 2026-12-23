import { describe, expect, it } from "bun:test";
import {
  emptyProject,
  parseProject,
  rawDuration,
  shownOf,
  withStoredTakes,
  withTranscript,
  withVoice,
} from "./project";

describe("parseProject", () => {
  it("fills every default from an id", () => {
    const res = parseProject({ id: "p1" });
    if (!res.ok) throw new Error(res.error);
    const p = res.project;
    expect(p.title).toBe("Untitled video");
    expect(p.style.aspect).toBe("16:9");
    expect(p.style.bubble.corner).toBe("bottom-right");
    expect(p.style.captions.enabled).toBe(false);
    expect(p.style.audio.denoise).toBe(true);
    expect(p.clips).toEqual([]);
  });

  it("fills a clip's sources and says where a project is wrong", () => {
    const res = parseProject({
      id: "p1",
      clips: [{ id: "c1", duration: 4, screen: { key: "c1-screen", type: "video/webm" } }],
    });
    if (!res.ok) throw new Error(res.error);
    expect(res.project.clips[0]?.screen?.offset).toBe(0);
    expect(res.project.clips[0]?.camera).toBeNull();
    expect(rawDuration(res.project)).toBe(4);
    const bad = parseProject({ id: "p1", clips: [{ id: "c1" }] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("clips.0.duration");
  });

  it("keeps the take's text apart from the voice-over's, showing the one heard", () => {
    const said = { text: "said", segments: [], words: [], wordTimings: "exact" as const };
    const dubbed = { ...said, text: "dubbed" };
    // An older project: the take's text was in `transcript` alone.
    const res = parseProject({ id: "p1", clips: [{ id: "c1", duration: 4, transcript: said }] });
    if (!res.ok) throw new Error(res.error);
    const c = res.project.clips[0];
    if (!c) throw new Error("no clip");
    expect(c.voice).toBe("take");
    expect(c.takeTranscript?.text).toBe("said");
    const over = withTranscript(withVoice(c, "over"), "over", dubbed);
    expect(over.transcript?.text).toBe("dubbed");
    expect(shownOf(over)).toBe("over");
    expect(withVoice(over, "take").transcript?.text).toBe("said");
    // Muted, the text stays: it was only said for the transcript.
    expect(withVoice(over, "none").transcript?.text).toBe("said");
    // Heard but not transcribed yet: the take's text shows meanwhile.
    expect(withTranscript(over, "over", null).transcript?.text).toBe("said");
  });

  it("makes empty projects with fresh ids", () => {
    expect(emptyProject().id).not.toBe(emptyProject().id);
    expect(emptyProject("Demo").title).toBe("Demo");
  });

  it("keeps the takes another tab added, with their zooms, and this tab's edits", () => {
    const of = (...ids: string[]) => {
      const res = parseProject({
        id: "p1",
        title: ids.join("+"),
        clips: ids.map((id) => ({ id, duration: 4 })),
        zooms: ids.map((clip) => ({
          id: `z-${clip}`,
          clip,
          start: 0,
          end: 1,
          box: { x: 0, y: 0, w: 0.5, h: 0.5 },
        })),
      });
      if (!res.ok) throw new Error(res.error);
      return res.project;
    };
    const edited = { ...of("a", "b"), title: "Mine", zooms: [] };
    const merged = withStoredTakes(edited, of("a", "b", "c"));
    expect(merged.clips.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(merged.title).toBe("Mine");
    // A zoom removed here stays removed; the new take's come with it.
    expect(merged.zooms.map((z) => z.id)).toEqual(["z-c"]);
    expect(withStoredTakes(edited, of("a"))).toBe(edited);
  });
});
