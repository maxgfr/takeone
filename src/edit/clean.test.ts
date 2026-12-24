import { describe, expect, it } from "bun:test";
import { parseProject } from "../model/project";
import { bare, fillerCuts, isCut, isFiller, silenceCuts, wordsRange } from "./clean";

const w = (text: string, start: number, end: number) => ({ text, start, end });
const words = [
  w("So,", 2, 2.3),
  w("um,", 2.4, 2.7),
  w("this", 2.8, 3),
  w("is", 3.05, 3.2),
  w("it.", 3.25, 3.6),
  w("Euh", 6, 6.3),
  w("done.", 6.4, 6.8),
];

function clip(language = "en") {
  const res = parseProject({
    id: "p",
    clips: [
      {
        id: "c",
        duration: 9,
        transcript: {
          text: "",
          language,
          segments: [],
          words,
          wordTimings: "exact",
        },
      },
    ],
  });
  if (!res.ok) throw new Error(res.error);
  return res.project.clips[0] as NonNullable<(typeof res.project.clips)[number]>;
}

describe("fillers", () => {
  it("knows hesitations in the take's language, and English ones anywhere", () => {
    expect(bare("Um,")).toBe("um");
    expect(isFiller("Um,")).toBe(true);
    expect(isFiller("Euh", "fr")).toBe(true);
    expect(isFiller("like")).toBe(false);
    expect(isFiller("uh", "de")).toBe(true);
  });

  it("leaves the words of a language that sound like a hesitation", () => {
    // He, around; a; there; is.
    for (const [word, language] of [
      ["er", "de"],
      ["um", "de-DE"],
      ["um", "pt"],
      ["er", "nl"],
      ["er", "da"],
      // This, that, thing.
      ["este", "es"],
      ["那个", "zh"],
      ["あの", "ja"],
      ["그", "ko"],
      ["şey", "tr"],
    ] as const)
      expect([word, language, isFiller(word, language)]).toEqual([word, language, false]);
    expect(isFiller("er")).toBe(true);
    expect(isFiller("um", "fr")).toBe(true);
    expect(isFiller("ähm", "de")).toBe(true);
  });

  it("knows the longer spellings of Spanish, Turkish, Japanese, Chinese and Korean", () => {
    for (const [word, language] of [
      ["Ehh...", "es"],
      ["Emm,", "es"],
      ["Iıı,", "tr"],
      ["Hımm", "tr"],
      ["えっと、", "ja"],
      ["えーっと", "ja"],
      ["ええと", "ja"],
      ["んー", "ja"],
      ["呃呃", "zh"],
      ["으음", "ko"],
      ["흠", "ko"],
    ] as const)
      expect([word, language, isFiller(word, language)]).toEqual([word, language, true]);
    // Yes, in each.
    for (const [word, language] of [
      ["ええ", "ja"],
      ["うん", "ja"],
      ["嗯嗯", "zh"],
      ["응", "ko"],
    ] as const)
      expect([word, language, isFiller(word, language)]).toEqual([word, language, false]);
  });

  it("finds a Japanese hesitation that Whisper timed in pieces", () => {
    const take = (...list: [string, number, number][]) => {
      const c = clip("ja");
      const transcript = c.transcript as NonNullable<typeof c.transcript>;
      return { ...c, transcript: { ...transcript, words: list.map((x) => w(...x)) } };
    };
    const pieces = take(["え", 0, 0.2], ["ー", 0.2, 0.4], ["と、", 0.4, 0.6], ["今日", 0.6, 1]);
    expect(fillerCuts(pieces).map((c) => [c.start, c.end])).toEqual([[0, 0.6]]);
    // The end of "ねえー", in the middle of a sentence.
    const inside = take(["ね", 0, 0.2], ["え", 0.2, 0.3], ["ー", 0.3, 0.4], ["今日", 0.4, 1]);
    expect(fillerCuts(inside)).toEqual([]);
  });

  it("cuts each filler with the gap after it", () => {
    const cuts = fillerCuts(clip("fr"));
    expect(cuts.map((c) => [c.start, c.end, c.reason])).toEqual([
      [2.38, 2.8, "filler"],
      [5.98, 6.4, "filler"],
    ]);
    expect(fillerCuts(clip("fr"), cuts)).toEqual([]);
  });
});

describe("words to time", () => {
  it("closes up the sentence, but not across a long pause", () => {
    expect(wordsRange(words, 2, 3)).toEqual({ start: 2.78, end: 3.25 });
    const end = wordsRange(words, 4, 4);
    expect(end?.end).toBeCloseTo(3.72);
    expect(wordsRange(words, 9, 9)).toBeNull();
  });

  it("tells whether a word was cut", () => {
    const cuts = [{ id: "x", clip: "c", start: 2.38, end: 2.8, reason: "filler" as const }];
    expect(isCut(cuts, "c", words[1] as (typeof words)[number])).toBe(true);
    expect(isCut(cuts, "c", words[2] as (typeof words)[number])).toBe(false);
    expect(isCut(cuts, "other", words[1] as (typeof words)[number])).toBe(false);
  });
});

describe("silences", () => {
  it("trims pauses longer than a second, keeping a breath", () => {
    const cuts = silenceCuts(clip());
    expect(cuts.map((c) => [c.start, c.end])).toEqual([
      [0, 1.85],
      [3.75, 5.85],
      [6.95, 9],
    ]);
    expect(silenceCuts(clip(), cuts)).toEqual([]);
  });
});
