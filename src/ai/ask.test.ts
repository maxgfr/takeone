import { describe, expect, it } from "bun:test";
import { reword } from "../edit/transcribe";
import {
  type Clip,
  type ClipTranscript,
  type Cut,
  type Project,
  parseProject,
  withTranscript,
  withVoice,
} from "../model/project";
import { type AskAnswer, applyAsk, askInput, planFromAsk, planNow, uncut } from "./ask";

const WORDS = ["So", "this", "is", "the—", "so", "this", "is", "the", "dashbord.", "Bye."];

function project(cuts: Cut[] = []): Project {
  const words = WORDS.map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const transcript = { text: WORDS.join(" "), segments: [], words, wordTimings: "exact" };
  const res = parseProject({
    id: "p",
    clips: [{ id: "a", duration: 6, transcript, screen: { key: "s", type: "video/webm" } }],
    cuts,
  });
  if (!res.ok) throw new Error(res.error);
  return res.project;
}

const none: AskAnswer = {
  reply: "",
  cut: [],
  restore: [],
  fix: [],
  zooms: [],
  layouts: [],
  blurs: [],
  chapters: null,
};

describe("askInput", () => {
  it("shows the cut words marked, the length, and the request", () => {
    const p = project([{ id: "x", clip: "a", start: 0, end: 2, reason: "text" }]);
    const text = askInput(p, [], "bring back the start", [{ request: "cut it", reply: "Cut." }]);
    expect(text).toContain("[0|0.0s]~So~ [1]~this~");
    expect(text).toContain("[4]so [5]this");
    expect(text).toContain("EDITED VIDEO: 0:04");
    expect(text).toContain('- "cut it" → "Cut."');
    expect(text.trim().endsWith("REQUEST: bring back the start")).toBe(true);
  });
});

describe("planFromAsk", () => {
  it("turns cuts into ranges of the take, and never cuts the whole video", () => {
    const p = project();
    const plan = planFromAsk(
      p,
      { ...none, cut: [{ take: 1, from: 0, to: 3, why: "false start" }] },
      [],
    );
    expect(plan.cuts).toHaveLength(1);
    expect(plan.cuts[0]?.reason).toBe("ai");
    expect(plan.notes[0]?.what).toBe("Cut “So this is the—”");
    const next = applyAsk(p, plan);
    expect(next.cuts).toHaveLength(1);
    // Out of range, or everything: dropped, or refused.
    expect(
      planFromAsk(p, { ...none, cut: [{ take: 2, from: 0, to: 1, why: "" }] }, []).cuts,
    ).toEqual([]);
    expect(() =>
      planFromAsk(p, { ...none, cut: [{ take: 1, from: 0, to: 9, why: "" }] }, []),
    ).toThrow(/whole video/);
  });

  it("brings cut words back, splitting the cut around them", () => {
    const p = project([{ id: "x", clip: "a", start: 0, end: 4, reason: "text" }]);
    const plan = planFromAsk(p, { ...none, restore: [{ take: 1, from: 2, to: 3 }] }, []);
    expect(plan.notes[0]?.what).toBe("Brought back “is the—”");
    const cuts = applyAsk(p, plan).cuts;
    expect(cuts.map((c) => [c.start, c.end])).toEqual([
      [0, 0.98],
      [2, 4],
    ]);
  });

  it("corrects the words recognised wrong, from the last one back", () => {
    const p = project();
    const plan = planFromAsk(
      p,
      {
        ...none,
        fix: [
          { take: 1, word: 3, text: "the" },
          { take: 1, word: 8, text: "dash board." },
          { take: 1, word: 9, text: "Bye." },
        ],
      },
      [],
    );
    const fixed = plan.fixes[0]?.after.words.map((w) => w.text);
    expect(fixed).toEqual([
      "So",
      "this",
      "is",
      "the",
      "so",
      "this",
      "is",
      "the",
      "dash",
      "board.",
      "Bye.",
    ]);
    expect(plan.notes.find((n) => n.kind === "fix")?.what).toBe("2 words corrected");
    expect(plan.fixes[0]?.before === p.clips[0]?.transcript).toBe(true);
  });
});

describe("an answer that comes after the text changed", () => {
  const fix = [
    { take: 1, word: 3, text: "the" },
    { take: 1, word: 8, text: "dash board." },
  ];
  const plan = () => planFromAsk(project(), { ...none, fix }, []);
  const said = (p: Project) => p.clips[0]?.transcript?.words.map((w) => w.text).join(" ");
  const change = (fn: (c: Clip) => Clip): Project => {
    const p = project();
    return { ...p, clips: p.clips.map(fn) };
  };

  it("keeps the words corrected by hand meanwhile", () => {
    // "the—" is corrected by hand, and one word more is typed in the first one.
    const now = change((c) => {
      const t = c.transcript as ClipTranscript;
      return withTranscript(c, "take", reword(reword(t, 3, "their"), 0, "And so"));
    });
    const late = planNow(now, plan());
    expect(said(applyAsk(now, late))).toBe("And so this is their so this is the dash board. Bye.");
    expect(late.notes.map((n) => [n.what, n.why])).toEqual([
      ["1 word corrected", "dashbord. → dash board."],
    ]);
    // Dropping the correction does not take the other words back.
    expect(late.fixes[0]?.before).toBe(now.clips[0]?.transcript as ClipTranscript);
  });

  it("does not put the take's words on a voice-over recorded meanwhile", () => {
    const over: ClipTranscript = {
      text: "Hello.",
      segments: [],
      words: [{ text: "Hello.", start: 0, end: 1 }],
      wordTimings: "exact",
    };
    const now = change((c) => withVoice(withTranscript(c, "over", over), "over"));
    const next = applyAsk(now, planNow(now, plan()));
    expect(said(next)).toBe("Hello.");
    expect(next.clips[0]?.takeTranscript?.text).toContain("dash board.");
  });
});

describe("uncut", () => {
  it("removes a range from the cuts it touches", () => {
    const cuts: Cut[] = [
      { id: "a", clip: "c", start: 0, end: 10, reason: "manual" },
      { id: "b", clip: "d", start: 0, end: 10, reason: "manual" },
    ];
    expect(uncut(cuts, "c", { start: 0, end: 4 }).map((c) => [c.clip, c.start, c.end])).toEqual([
      ["c", 4, 10],
      ["d", 0, 10],
    ]);
  });
});
