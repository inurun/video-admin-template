import { afterEach, describe, expect, it, vi } from "vitest";
import { reviewReadings } from "../reading-review";

const env = { OPENROUTER_API_KEY: "secret" };

function stubOutput(output: unknown) {
  const fetchMock = vi.fn(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("reviewReadings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends numbered kana as text and keeps the changed readings", async () => {
    const fetchMock = stubOutput({
      items: [
        {
          id: "1",
          words: [
            { index: 0, correct: "さっきゅう" },
            { index: 2, correct: "ソウサイ" },
            { index: 3, correct: "シタ" },
          ],
        },
        { id: "2", words: [{ index: 0, correct: "keidai" }] },
        { id: "3", words: [{ index: 0, correct: "ソーサツ" }] },
      ],
    });

    const result = await reviewReadings(env, [
      {
        id: "a",
        text: "早急に相殺した",
        kana: "早急:ソーキュー'|に:ニ/相殺:ソーサツ'|した:シタ",
        fixed: new Set(),
      },
      { id: "b", text: "境内", kana: "境内:ケ'イダイ", fixed: new Set() },
      { id: "c", text: "相殺", kana: "相殺:ソーサイ'", fixed: new Set([0]) },
      { id: "d", text: "犬", kana: "犬:イヌ'", fixed: new Set() },
    ]);

    expect(result).toEqual(
      new Map([
        [
          "a",
          new Map([
            [0, "サッキュウ"],
            [2, "ソウサイ"],
          ]),
        ],
        ["b", new Map()],
        ["c", new Map()],
        ["d", new Map()],
      ]),
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: "google/gemini-3.8-flash",
      reasoning: { effort: "low" },
      response_format: { json_schema: { name: "reading_review", strict: true } },
    });
    expect(body.messages[1].content).toBe(
      [
        "#1\ntext: 早急に相殺した\nkana: [0]早急:ソーキュー [1]に:ニ [2]相殺:ソーサツ [3]した:シタ",
        "#2\ntext: 境内\nkana: [0]境内:ケイダイ",
        "#3\ntext: 相殺\nkana: [0]相殺:ソーサイ",
        "#4\ntext: 犬\nkana: [0]犬:イヌ",
      ].join("\n\n"),
    );
  });
});
