import { afterEach, describe, expect, it, vi } from "vitest";
import { candidateReadings, heardReading, isSuspect, judgeReadings } from "../reading-judge";

const env = { OPENROUTER_API_KEY: "secret" };

describe("isSuspect", () => {
  it("takes a high gop, or an edit backed by some gop", () => {
    expect(isSuspect({ gop: 8, edit: 0 })).toBe(true);
    expect(isSuspect({ gop: 7.9, edit: 1.9 })).toBe(false);
    expect(isSuspect({ gop: 2, edit: 2 })).toBe(true);
    expect(isSuspect({ gop: 1.9, edit: 5 })).toBe(false);
  });
});

describe("candidateReadings", () => {
  const word = { index: 2, surface: "前", analyzer: "マエ", reviewed: "ゼン", heard: "ゼミ" };

  it("puts the reviewed reading first and keeps one reading per sound", () => {
    expect(
      candidateReadings(word, { candidates: ["まえ", "ゼン", "zen", "サキ"], correct: "ゼン" }),
    ).toEqual(["ゼン", "マエ", "サキ"]);
    expect(
      candidateReadings(
        { ...word, analyzer: "ソウ", reviewed: "ソウ" },
        { candidates: ["ソー", "ソウ"], correct: "ソウ" },
      ),
    ).toEqual(["ソウ"]);
  });
});

describe("heardReading", () => {
  const readings = ["ゼン", "マエ", "サキ"];

  it("keeps the reviewed reading unless another fits by more than the margin", () => {
    expect(heardReading(readings, [9, 0.5, 12])).toBe("マエ");
    expect(heardReading(readings, [1.4, 0.5, 12])).toBe("ゼン");
    expect(heardReading(readings, [0, 0, 0])).toBe("ゼン");
  });

  it("never picks a reading that could not be aligned", () => {
    expect(heardReading(readings, [null, null, 3])).toBe("サキ");
    expect(heardReading(readings, [null, null, null])).toBe("ゼン");
    expect(heardReading(readings, [5, null, null])).toBe("ゼン");
  });
});

describe("judgeReadings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists each disputed word with every source's reading and reads back the listed ones", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    id: "1",
                    words: [
                      { index: 2, candidates: ["まえ", "ゼン"], correct: "ゼン" },
                      { index: 0, candidates: ["ナ"], correct: "ナ" },
                    ],
                  },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await judgeReadings(env, [
      {
        id: "a",
        text: "名の前",
        kana: "名:ナ'|の:ノ/前:ゼ'ン",
        words: [{ index: 2, surface: "前", analyzer: "マエ", reviewed: "ゼン", heard: "" }],
      },
    ]);

    expect(result).toEqual(
      new Map([["a", new Map([[2, { candidates: ["マエ", "ゼン"], correct: "ゼン" }]])]]),
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: "google/gemini-3.8-flash",
      reasoning: { effort: "low" },
      response_format: { json_schema: { name: "reading_judge", strict: true } },
    });
    expect(body.messages[1].content).toBe(
      "#1\ntext: 名の前\nkana: [0]名:ナ [1]の:ノ [2]前:ゼン\nwords:\n- [2] 前: analyzer マエ, proofreader ゼン, recognizer (nothing)",
    );
  });
});
