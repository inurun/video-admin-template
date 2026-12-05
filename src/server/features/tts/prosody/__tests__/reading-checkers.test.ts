import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkReadings: vi.fn(),
  reviewReadings: vi.fn(),
  judgeReadings: vi.fn(),
  extractCheckedProsody: vi.fn(),
  scoreReadings: vi.fn(),
}));

vi.mock("../reading-check-gemini", () => ({ checkReadings: mocks.checkReadings }));
vi.mock("../reading-review", () => ({ reviewReadings: mocks.reviewReadings }));
vi.mock("../reading-judge", async () => ({
  ...(await vi.importActual<typeof import("../reading-judge")>("../reading-judge")),
  judgeReadings: mocks.judgeReadings,
}));
vi.mock("@/server/features/haqumei-api/prosody", () => ({
  extractCheckedProsody: mocks.extractCheckedProsody,
  scoreReadings: mocks.scoreReadings,
}));

import { wordsOf } from "../reading-check";
import { READING_CHECKERS, type CheckTarget } from "../reading-checkers";

const env = { OPENROUTER_API_KEY: "secret" };
const text = "早急に相殺した";
const kana = "早急:ソーキュー'|に:ニ/相殺:ソーサイ'|した:シタ";
const prosody = {
  schema_version: "3",
  aligner_version: "beatrice-v4-2",
  score: 0.9,
  moras: [],
  pauses: [],
};

function target(overrides: Partial<CheckTarget> = {}): CheckTarget {
  return {
    id: "0",
    text,
    kana,
    words: wordsOf(kana),
    fixed: new Set(),
    expected: new Map(),
    wav: Buffer.from("RIFF"),
    ...overrides,
  };
}

/** Aligner words for `kana`: gop 0 except the given ones. */
function wordChecks(gops: Record<number, number> = {}, heard: Record<number, string> = {}) {
  return wordsOf(kana).map((word) => ({
    index: word.index,
    surface: word.surface,
    gop: gops[word.index] ?? 0,
    edit: 0,
    heard: heard[word.index] ?? word.reading,
  }));
}

describe("gemini checker", () => {
  const checker = READING_CHECKERS.gemini;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it("has no review", async () => {
    await expect(checker.review(env, [{ id: "0", text, kana, fixed: new Set() }])).resolves.toEqual(
      new Map([["0", new Map()]]),
    );
  });

  it("leaves every item of a failed chunk unchecked", async () => {
    mocks.checkReadings.mockRejectedValueOnce(new Error("HTTP 500"));

    await expect(checker.check(env, [target(), target({ id: "1" })])).resolves.toEqual(new Map());
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reading check failed"));
  });

  it("leaves an item the check could not match unchecked", async () => {
    const correction = { index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" };
    mocks.checkReadings.mockResolvedValueOnce(new Map([["1", [correction]]]));

    await expect(checker.check(env, [target(), target({ id: "1" })])).resolves.toEqual(
      new Map([["1", { corrections: [correction] }]]),
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("do not match"));
  });
});

describe("aligner checker", () => {
  const checker = READING_CHECKERS.aligner;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.extractCheckedProsody.mockResolvedValue({ prosody, words: wordChecks() });
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it("reviews in chunks, leaving the items of a failed chunk out", async () => {
    const items = Array.from({ length: 21 }, (_, index) => ({
      id: String(index),
      text,
      kana,
      fixed: new Set<number>(),
    }));
    mocks.reviewReadings
      .mockImplementationOnce(
        async (_env, chunk: { id: string }[]) =>
          new Map(chunk.map((item) => [item.id, new Map([[0, "サッキュー"]])])),
      )
      .mockRejectedValueOnce(new Error("HTTP 500"));

    const reviews = await checker.review(env, items);

    expect(reviews.size).toBe(20);
    expect(reviews.get("0")).toEqual(new Map([[0, "サッキュー"]]));
    expect(reviews.has("20")).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reading review failed"));
  });

  it("takes the reviewed readings when the recording agrees, keeping the extract", async () => {
    const reviewed = "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ";

    const result = await checker.check(env, [target({ expected: new Map([[0, "サッキュー"]]) })]);

    expect(mocks.extractCheckedProsody).toHaveBeenCalledWith(
      env,
      { text, kana: reviewed, warnings: [] },
      Buffer.from("RIFF"),
    );
    expect(mocks.judgeReadings).not.toHaveBeenCalled();
    expect(result).toEqual(
      new Map([
        [
          "0",
          {
            corrections: [
              { index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" },
            ],
            extract: { kana: reviewed, prosody },
          },
        ],
      ]),
    );
  });

  it("finds what the recording reads where it differs from the reviewed kana", async () => {
    // The analyzer and review read 相殺 as ソーサイ; the recording says ソーサツ.
    mocks.extractCheckedProsody.mockResolvedValueOnce({
      prosody,
      words: wordChecks({ 2: 10 }, { 2: "ソーサツ" }),
    });
    mocks.judgeReadings.mockResolvedValueOnce(
      new Map([
        ["0", new Map([[2, { candidates: ["ソーサイ", "ソーサツ"], correct: "ソーサイ" }]])],
      ]),
    );
    mocks.scoreReadings.mockResolvedValueOnce([[10, 0.5]]);

    const result = await checker.check(env, [target()]);

    expect(mocks.judgeReadings).toHaveBeenCalledWith(env, [
      {
        id: "0",
        text,
        kana,
        words: [
          {
            index: 2,
            surface: "相殺",
            analyzer: "ソーサイ",
            reviewed: "ソーサイ",
            heard: "ソーサツ",
          },
        ],
      },
    ]);
    expect(mocks.scoreReadings).toHaveBeenCalledWith(
      env,
      { text, kana, warnings: [] },
      Buffer.from("RIFF"),
      [{ index: 2, readings: ["ソーサイ", "ソーサツ"] }],
    );
    // A misread of the recording: the pipeline respells it.
    expect(result.get("0")?.corrections).toEqual([
      { index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" },
    ]);
  });

  it("lets the judge side with the recording against the review", async () => {
    // The review changed 相殺 to ソーサツ; the recording and the judge keep ソーサイ.
    mocks.extractCheckedProsody.mockResolvedValueOnce({ prosody, words: wordChecks({ 2: 10 }) });
    mocks.judgeReadings.mockResolvedValueOnce(
      new Map([["0", new Map([[2, { candidates: ["ソーサイ"], correct: "ソーサイ" }]])]]),
    );
    mocks.scoreReadings.mockResolvedValueOnce([[10, 0.2]]);

    const result = await checker.check(env, [target({ expected: new Map([[2, "ソーサツ"]]) })]);

    expect(result.get("0")?.corrections).toEqual([]);
    expect(result.get("0")?.extract?.kana).toBe("早急:ソーキュー'|に:ニ/相殺:ソーサツ'|した:シタ");
  });

  it("keeps the reviewed reading when the dispute was recognition noise", async () => {
    mocks.extractCheckedProsody.mockResolvedValueOnce({ prosody, words: wordChecks({ 0: 9 }) });
    mocks.judgeReadings.mockResolvedValueOnce(
      new Map([["0", new Map([[0, { candidates: ["サッキュー"], correct: "ソーキュー" }]])]]),
    );
    mocks.scoreReadings.mockResolvedValueOnce([[9, 8.5]]);

    const result = await checker.check(env, [target()]);

    expect(result.get("0")?.corrections).toEqual([]);
  });

  it("never disputes a fixed dictionary word", async () => {
    mocks.extractCheckedProsody.mockResolvedValueOnce({ prosody, words: wordChecks({ 2: 30 }) });

    const result = await checker.check(env, [target({ fixed: new Set([2]) })]);

    expect(mocks.judgeReadings).not.toHaveBeenCalled();
    expect(result.get("0")?.corrections).toEqual([]);
  });

  it("leaves an item unchecked when its extract, judge or score fails", async () => {
    mocks.extractCheckedProsody
      .mockRejectedValueOnce(new Error("alignment_failed"))
      .mockResolvedValueOnce({ prosody, words: wordChecks().slice(1) })
      .mockResolvedValueOnce({ prosody, words: wordChecks({ 0: 9 }) })
      .mockResolvedValueOnce({ prosody, words: wordChecks({ 0: 9 }) })
      .mockResolvedValueOnce({ prosody, words: wordChecks() });
    mocks.judgeReadings.mockImplementationOnce(
      async () =>
        new Map([
          ["2", new Map()],
          ["3", new Map([[0, { candidates: ["サッキュー"], correct: "サッキュー" }]])],
        ]),
    );
    mocks.scoreReadings.mockRejectedValueOnce(new Error("HTTP 503"));

    const result = await checker.check(
      env,
      ["0", "1", "2", "3", "4"].map((id) => target({ id })),
    );

    // 2: the judge left its word out (no change); 4: nothing disputed.
    expect([...result.keys()].sort()).toEqual(["2", "4"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("extract failed"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("do not match"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reading score failed"));
  });

  it("leaves the disputed items of a failed judge chunk unchecked", async () => {
    mocks.extractCheckedProsody
      .mockResolvedValueOnce({ prosody, words: wordChecks({ 0: 9 }) })
      .mockResolvedValueOnce({ prosody, words: wordChecks() });
    mocks.judgeReadings.mockRejectedValueOnce(new Error("HTTP 500"));

    const result = await checker.check(env, [target(), target({ id: "1" })]);

    expect([...result.keys()]).toEqual(["1"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("reading judge failed"));
  });
});
