import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createG2pItem } from "@/_schemas/__tests__/g2p-fixture";
import { HaqumeiApiError } from "@/server/features/haqumei-api/error";
import type { ProsodySourceId } from "@/video-host/contract";

const mocks = vi.hoisted(() => ({
  cacheDir: "",
  analyzeTexts: vi.fn(),
  /** Dictionary words per analyzed item. */
  dictionaryWords: [] as { index: number; kind: "fixed" | "contextual" }[][],
  validateG2pItem: vi.fn(),
  extractProsody: vi.fn(),
  synthesizeProsodySource: vi.fn(),
  /** Corrections per item id for one check call (the fake checker wraps them). */
  checkReadings: vi.fn(),
  /** Extracts the checker made, per item id. */
  checkExtracts: new Map<string, { kana: string; prosody: unknown }>(),
  review: vi.fn(),
}));

vi.mock("@/server/_shared/storage", () => ({
  get PROSODY_CACHE_DIR() {
    return mocks.cacheDir;
  },
}));
vi.mock("@/server/features/haqumei-api/analyze", () => ({
  analyzeTextsWithDictionary: async (env: unknown, texts: string[]) =>
    ((await mocks.analyzeTexts(env, texts)) as unknown[]).map((g2p, index) => ({
      g2p,
      dictionaryWords: mocks.dictionaryWords[index] ?? [],
    })),
}));
vi.mock("@/server/features/haqumei-api/validate", () => ({
  validateG2pItem: mocks.validateG2pItem,
}));
vi.mock("@/server/features/haqumei-api/prosody", () => ({ extractProsody: mocks.extractProsody }));
// The real adapters (their spelling and context support) with the TTS call mocked.
vi.mock("../sources/registry", async () => {
  const actual = await vi.importActual<typeof import("../sources/registry")>("../sources/registry");
  return {
    ...actual,
    getProsodySourceAdapter: (id: ProsodySourceId) => ({
      ...actual.getProsodySourceAdapter(id),
      synthesize: (env: unknown, request: { text: string; context?: unknown }) =>
        mocks.synthesizeProsodySource(env, request.text, id, request.context),
    }),
  };
});
vi.mock("../reading-checkers", async () => ({
  ...(await vi.importActual<typeof import("../reading-checkers")>("../reading-checkers")),
  getReadingChecker: () => ({
    review: mocks.review,
    check: async (env: unknown, items: { id: string }[]) => {
      const corrections = (await mocks.checkReadings(env, items)) as Map<string, unknown[]>;
      return new Map(
        [...corrections].map(([id, list]) => {
          const extract = mocks.checkExtracts.get(id);
          return [id, { corrections: list, ...(extract ? { extract } : {}) }];
        }),
      );
    },
  }),
}));

import { analyzeProsody } from "../pipeline";
import type { ProsodySource } from "../source-config";
import {
  prosodyExtractPath,
  prosodySettledPath,
  readCachedProsody,
  readSettledG2p,
} from "../cache";

const env = { OPENROUTER_API_KEY: "secret" };
const source: ProsodySource = {
  source: "eleven-v4-turbo",
  version: "eleven-v4-turbo-v1",
  voice: "bella",
  tag: "",
};
const text = "早急に相殺した";
const context = { previous: "前の文。", next: "次の文。" };
const analyzed = createG2pItem(text, "早急:ソーキュー'|に:ニ/相殺:ソーサイ'|した:シタ");
const extract = {
  schema_version: "3",
  aligner_version: "mms-fa-1",
  score: 0.7,
  moras: [{ start: 0, vowel_start: 0.05, end: 0.1, log_f0: 5.4 }],
  pauses: [],
};

function wav(label: string) {
  return Buffer.from(`RIFF-${label}`);
}

/** Result of one batched check for the single target (item id "0"). */
function checked(corrections: unknown[]) {
  return new Map([["0", corrections]]);
}

describe("analyzeProsody", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "prosody-"));
    mocks.analyzeTexts.mockResolvedValue([analyzed]);
    mocks.dictionaryWords = [];
    mocks.validateG2pItem.mockImplementation(async (_env, item) =>
      createG2pItem(item.text, item.kana),
    );
    mocks.extractProsody.mockResolvedValue(extract);
    mocks.synthesizeProsodySource.mockImplementation(async (_env, input: string) => wav(input));
    mocks.checkExtracts = new Map();
    mocks.review.mockImplementation(
      async (_env, items: { id: string }[]) => new Map(items.map((item) => [item.id, new Map()])),
    );
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    warn.mockRestore();
    await fs.rm(mocks.cacheDir, { recursive: true, force: true });
  });

  it("keeps the analyzer kana when the recording matches and caches the settled kana and extract", async () => {
    mocks.checkReadings.mockResolvedValueOnce(checked([]));

    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([
      { g2p: analyzed, prosody: extract },
    ]);
    expect(mocks.extractProsody).toHaveBeenCalledWith(env, analyzed, wav(text));
    expect(mocks.validateG2pItem).not.toHaveBeenCalled();
    await expect(readSettledG2p(analyzed, source)).resolves.toEqual(analyzed);
    await expect(readCachedProsody(analyzed, source)).resolves.toEqual(extract);

    // A second run (in any project) reuses the settled kana and extract: no TTS and no LLM.
    await analyzeProsody(env, [{ readText: text, source }]);
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(1);
    expect(mocks.checkReadings).toHaveBeenCalledTimes(1);
  });

  it("takes the heard reading where the analyzer was wrong", async () => {
    mocks.checkReadings.mockResolvedValueOnce(
      checked([{ index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" }]),
    );
    const kana = "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ";

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(result).toEqual({ g2p: createG2pItem(text, kana), prosody: extract });
    expect(mocks.validateG2pItem).toHaveBeenCalledWith(env, { text, kana });
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(1);

    // The corrected kana is settled for this analyzer kana: no TTS and no LLM next time.
    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([result]);
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(1);
    expect(mocks.checkReadings).toHaveBeenCalledTimes(1);
  });

  it("reads a settled kana again without a check when its extract is gone", async () => {
    mocks.checkReadings.mockResolvedValueOnce(
      checked([{ index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" }]),
    );
    const settled = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ");
    await analyzeProsody(env, [{ readText: text, source }]);
    await fs.rm(prosodyExtractPath(settled, source));

    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([
      { g2p: settled, prosody: extract },
    ]);
    expect(mocks.synthesizeProsodySource).toHaveBeenLastCalledWith(
      env,
      "サッキューに相殺した",
      source.source,
      undefined,
    );
    expect(mocks.checkReadings).toHaveBeenCalledTimes(1);
  });

  it("respells a word the recording misread and checks once more", async () => {
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([{ index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" }]),
      )
      .mockResolvedValueOnce(checked([]));

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.synthesizeProsodySource).toHaveBeenNthCalledWith(
      2,
      env,
      "早急にソーサイした",
      source.source,
      undefined,
    );
    expect(mocks.extractProsody).toHaveBeenCalledWith(env, analyzed, wav("早急にソーサイした"));
    expect(result).toEqual({ g2p: analyzed, prosody: extract });
  });

  it("passes the context to the first reading and to the respelled one", async () => {
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([{ index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" }]),
      )
      .mockResolvedValueOnce(checked([]));

    await analyzeProsody(env, [{ readText: text, source, context }]);

    expect(mocks.synthesizeProsodySource.mock.calls).toEqual([
      [env, text, source.source, context],
      [env, "早急にソーサイした", source.source, context],
    ]);
  });

  it("passes the context when reading an edited kana", async () => {
    const edited = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ");

    await analyzeProsody(env, [{ readText: text, g2p: edited, source, context }]);

    expect(mocks.synthesizeProsodySource).toHaveBeenCalledWith(
      env,
      "サッキューに相殺した",
      source.source,
      context,
    );
  });

  it("reads with Drama 3: phrases as Fish phonemes and no context", async () => {
    const drama: ProsodySource = { ...source, source: "drama-3", version: "drama3-v1" };
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([{ index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" }]),
      )
      .mockResolvedValueOnce(checked([]));

    await analyzeProsody(env, [{ readText: text, source: drama, context }]);

    const calls = mocks.synthesizeProsodySource.mock.calls;
    expect(calls[0]).toEqual([env, text, "drama-3", undefined]);
    expect(calls[1]![1]).toContain("<|phoneme_start|>");
    expect(calls[1]![1]).not.toContain("ソーサイ");
    expect(calls[1]![3]).toBeUndefined();
  });

  it("drops the prosody but keeps the correct reading when the retry still misreads", async () => {
    const misread = { index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" };
    mocks.checkReadings
      .mockResolvedValueOnce(checked([misread]))
      .mockResolvedValueOnce(checked([misread]));

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(result).toEqual({ g2p: analyzed });
    expect(mocks.extractProsody).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("still misreads"));
    await expect(fs.access(prosodySettledPath(analyzed, source))).rejects.toThrow();
  });

  it("drops the prosody when the extract fails", async () => {
    mocks.checkReadings.mockResolvedValueOnce(checked([]));
    mocks.extractProsody.mockRejectedValueOnce(
      HaqumeiApiError.fromUnknown({ code: "alignment_failed", detail: "too short" }, 422),
    );

    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([
      { g2p: analyzed },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("extract failed"));
  });

  it("drops the prosody when the reference TTS fails", async () => {
    mocks.synthesizeProsodySource.mockRejectedValueOnce(new Error("HTTP 500"));

    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([
      { g2p: analyzed },
    ]);
    expect(mocks.checkReadings).not.toHaveBeenCalled();
  });

  it("checks the recordings of several utterances in one request", async () => {
    const texts = ["早急に相殺した", "出納係", "境内"];
    const items = texts.map((t) => createG2pItem(t, `${t}:ア'`));
    mocks.analyzeTexts.mockResolvedValueOnce(items);
    mocks.checkReadings.mockImplementationOnce(
      async (_env, chunk: { id: string }[]) => new Map(chunk.map((item) => [item.id, []])),
    );

    const results = await analyzeProsody(
      env,
      texts.map((readText) => ({ readText, source })),
    );

    expect(mocks.checkReadings).toHaveBeenCalledTimes(1);
    const [, chunk] = mocks.checkReadings.mock.calls[0]!;
    expect(chunk.map((item: { text: string; wav: Buffer }) => [item.text, item.wav])).toEqual(
      texts.map((t) => [t, wav(t)]),
    );
    expect(results).toEqual(items.map((g2p) => ({ g2p, prosody: extract })));
  });

  it("respells edited readings for a saved kana without a reading check", async () => {
    const edited = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ");

    await expect(analyzeProsody(env, [{ readText: text, g2p: edited, source }])).resolves.toEqual([
      { g2p: edited, prosody: extract },
    ]);
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledWith(
      env,
      "サッキューに相殺した",
      source.source,
      undefined,
    );
    expect(mocks.checkReadings).not.toHaveBeenCalled();
    expect(mocks.extractProsody).toHaveBeenCalledWith(env, edited, wav("サッキューに相殺した"));

    // The same kana reuses the extract; an accent edit reads again (the audio is not kept).
    await analyzeProsody(env, [{ readText: text, g2p: edited, source }]);
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(1);
    const accent = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソ'ーサイ|した:シタ");
    await analyzeProsody(env, [{ readText: text, g2p: accent, source }]);
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(2);
    expect(mocks.extractProsody).toHaveBeenLastCalledWith(env, accent, wav("サッキューに相殺した"));
  });

  it("reads dictionary words in katakana and keeps their reading through the check", async () => {
    mocks.dictionaryWords = [[{ index: 2, kind: "fixed" }]];
    mocks.checkReadings.mockResolvedValueOnce(
      checked([{ index: 2, surface: "相殺", heard: "ソーサイ", correct: "ソーサツ" }]),
    );

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.synthesizeProsodySource.mock.calls).toEqual([
      [env, "早急にソーサイした", source.source, undefined],
    ]);
    expect(mocks.checkReadings.mock.calls[0]![1][0]).toMatchObject({ text });
    expect(result).toEqual({ g2p: analyzed, prosody: extract });
  });

  it("lets the check correct a contextual dictionary word", async () => {
    mocks.dictionaryWords = [[{ index: 2, kind: "contextual" }]];
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([{ index: 2, surface: "相殺", heard: "ソーサイ", correct: "ソーサツ" }]),
      )
      .mockResolvedValueOnce(
        checked([{ index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサツ" }]),
      );
    const kana = "早急:ソーキュー'|に:ニ/相殺:ソーサツ'|した:シタ";

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.synthesizeProsodySource.mock.calls).toEqual([
      [env, "早急にソーサイした", source.source, undefined],
      [env, "早急にソーサツした", source.source, undefined],
    ]);
    expect(result).toEqual({ g2p: createG2pItem(text, kana), prosody: extract });
  });

  it("keeps dictionary words in katakana when respelling a misread", async () => {
    mocks.dictionaryWords = [[{ index: 2, kind: "fixed" }]];
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([{ index: 0, surface: "早急", heard: "ハヤキュー", correct: "ソーキュー" }]),
      )
      .mockResolvedValueOnce(checked([]));

    await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.synthesizeProsodySource).toHaveBeenLastCalledWith(
      env,
      "ソーキューにソーサイした",
      source.source,
      undefined,
    );
  });

  it("reads the dictionary words of a saved kana in katakana", async () => {
    mocks.dictionaryWords = [[{ index: 2, kind: "fixed" }]];
    const edited = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ");

    await analyzeProsody(env, [{ readText: text, g2p: edited, source }]);

    expect(mocks.synthesizeProsodySource).toHaveBeenCalledWith(
      env,
      "サッキューにソーサイした",
      source.source,
      undefined,
    );
  });

  it("analyzes, reads and checks again when fresh, over the saved kana and caches", async () => {
    mocks.checkReadings.mockResolvedValue(checked([]));
    await analyzeProsody(env, [{ readText: text, source }]);
    const edited = createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ");
    mocks.synthesizeProsodySource.mockResolvedValueOnce(wav("again"));

    const [result] = await analyzeProsody(env, [{ readText: text, g2p: edited, source }], {
      fresh: true,
    });

    expect(result).toEqual({ g2p: analyzed, prosody: extract });
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledTimes(2);
    expect(mocks.checkReadings).toHaveBeenCalledTimes(2);
    expect(mocks.extractProsody).toHaveBeenLastCalledWith(env, analyzed, wav("again"));
  });

  it("checks against the reviewed readings and keeps the extract the check made", async () => {
    const kana = "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ";
    const prosody = { ...extract, score: 0.9 };
    mocks.review.mockResolvedValueOnce(new Map([["0", new Map([[0, "サッキュー"]])]]));
    mocks.checkReadings.mockResolvedValueOnce(
      checked([{ index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" }]),
    );
    mocks.checkExtracts.set("0", { kana, prosody });

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.review).toHaveBeenCalledWith(env, [
      { id: "0", text, kana: analyzed.kana, fixed: new Set() },
    ]);
    expect(mocks.checkReadings.mock.calls[0]![1][0]).toMatchObject({
      id: "0",
      kana: analyzed.kana,
      expected: new Map([[0, "サッキュー"]]),
      wav: wav(text),
    });
    // The reference reads the analyzer's text: the review is not spelled into it.
    expect(mocks.synthesizeProsodySource).toHaveBeenCalledWith(env, text, source.source, undefined);
    expect(result).toEqual({ g2p: createG2pItem(text, kana), prosody });
    expect(mocks.extractProsody).not.toHaveBeenCalled();
    await expect(readCachedProsody(createG2pItem(text, kana), source)).resolves.toEqual(prosody);
  });

  it("extracts again when the settled kana is not the one the check aligned", async () => {
    mocks.checkReadings.mockResolvedValueOnce(
      checked([{ index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" }]),
    );
    mocks.checkExtracts.set("0", { kana: analyzed.kana, prosody: { ...extract, score: 0.9 } });

    const [result] = await analyzeProsody(env, [{ readText: text, source }]);

    expect(result).toEqual({
      g2p: createG2pItem(text, "早急:サッキュー'|に:ニ/相殺:ソーサイ'|した:シタ"),
      prosody: extract,
    });
    expect(mocks.extractProsody).toHaveBeenCalledTimes(1);
  });

  it("expects the first check's readings when checking a respelled reference", async () => {
    mocks.checkReadings
      .mockResolvedValueOnce(
        checked([
          { index: 0, surface: "早急", heard: "サッキュー", correct: "サッキュー" },
          { index: 2, surface: "相殺", heard: "ソーサツ", correct: "ソーサイ" },
        ]),
      )
      .mockResolvedValueOnce(checked([]));

    await analyzeProsody(env, [{ readText: text, source }]);

    expect(mocks.checkReadings.mock.calls[1]![1][0]).toMatchObject({
      expected: new Map([[0, "サッキュー"]]),
      wav: wav("早急にソーサイした"),
    });
  });

  it("leaves an item the review could not read unchecked", async () => {
    mocks.review.mockResolvedValueOnce(new Map());

    await expect(analyzeProsody(env, [{ readText: text, source }])).resolves.toEqual([
      { g2p: analyzed },
    ]);
    expect(mocks.checkReadings).not.toHaveBeenCalled();
  });

  it("analyzes one by one when the batch is rejected, failing only the text it cannot analyze", async () => {
    const other = createG2pItem("犬", "犬:イヌ'");
    mocks.analyzeTexts.mockImplementation(async (_env, texts: string[]) => {
      if (texts.includes("あぅ……")) {
        throw HaqumeiApiError.fromUnknown(
          { code: "analysis_failed", detail: "mora mismatch" },
          500,
        );
      }
      return texts.map((t) => (t === text ? analyzed : other));
    });
    mocks.checkReadings.mockResolvedValue(
      new Map([
        ["0", []],
        ["2", []],
      ]),
    );

    const results = await analyzeProsody(env, [
      { readText: text, source },
      { readText: "あぅ……", source },
      { readText: "犬", source },
    ]);

    expect(results[0]).toEqual({ g2p: analyzed, prosody: extract });
    expect(results[1]).toEqual({ error: expect.stringContaining("mora mismatch") });
    expect(results[2]).toEqual({ g2p: other, prosody: extract });
    expect(mocks.analyzeTexts).toHaveBeenCalledTimes(4);
  });
});

describe("prosody cache keys", () => {
  const base = createG2pItem(text, "早急:ソーキュー'|に:ニ/相殺:ソーサイ'|した:シタ");
  const accent = createG2pItem(text, "早急:ソ'ーキュー|に:ニ、相殺:ソーサイ'|した:シタ");

  it("keys the extract by the whole kana", () => {
    expect(prosodyExtractPath(accent, source)).not.toBe(prosodyExtractPath(base, source));
    expect(prosodyExtractPath(base, source)).toBe(
      prosodyExtractPath(createG2pItem(text, base.kana), source),
    );
  });

  it("keys the settled kana by the analyzer kana and source", () => {
    expect(prosodySettledPath(accent, source)).not.toBe(prosodySettledPath(base, source));
    expect(prosodySettledPath(base, { ...source, tag: "[tired]" })).not.toBe(
      prosodySettledPath(base, source),
    );
  });
});
