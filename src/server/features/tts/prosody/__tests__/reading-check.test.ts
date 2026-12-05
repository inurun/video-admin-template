import { describe, expect, it } from "vitest";
import {
  applyReadings,
  changedReadings,
  kanaLine,
  numberedKanaLine,
  sameSound,
  sameSpoken,
  wordsOf,
} from "../reading-check";

const kana = "出納係:スイトーガカリ'|が:ガ、差額:サガク'|を:ヲ/早急:ソーキュー'|に:ニ";

describe("wordsOf", () => {
  it("numbers words across phrases and drops accent marks", () => {
    expect(wordsOf(kana)).toEqual([
      { index: 0, surface: "出納係", reading: "スイトーガカリ" },
      { index: 1, surface: "が", reading: "ガ" },
      { index: 2, surface: "差額", reading: "サガク" },
      { index: 3, surface: "を", reading: "ヲ" },
      { index: 4, surface: "早急", reading: "ソーキュー" },
      { index: 5, surface: "に", reading: "ニ" },
    ]);
  });
});

describe("applyReadings", () => {
  it("keeps the nucleus offset of a changed word", () => {
    expect(applyReadings(kana, new Map([[4, "サッキュー"]]))).toBe(
      "出納係:スイトーガカリ'|が:ガ、差額:サガク'|を:ヲ/早急:サッキュー'|に:ニ",
    );
    expect(applyReadings("境内:ケ'ーナイ|の:ノ", new Map([[0, "ケイダイ"]]))).toBe(
      "境内:ケ'イダイ|の:ノ",
    );
  });

  it("leaves unchanged words as they are", () => {
    expect(applyReadings(kana, new Map())).toBe(kana);
  });
});

describe("sameSound", () => {
  it("spells long vowel marks as the vowel before them", () => {
    expect(sameSound("オオキイ", "オーキー")).toBe(true);
    expect(sameSound("ソーキュー", "ソオキュウ")).toBe(true);
    expect(sameSound("さがく", "サガク")).toBe(true);
  });

  it("tells readings apart by their mora count", () => {
    expect(sameSound("オーケ", "オーケー")).toBe(false);
    expect(sameSound("ソーキュー", "ソキュ")).toBe(false);
    expect(sameSound("ソーキュー", "そうきゅう")).toBe(false);
  });
});

describe("changedReadings", () => {
  it("finds words read differently from the analyzer by surface", () => {
    const edited = "出納係:シュツノーガカリ'|が:ガ、差額:サガク'|を:ヲ/早急:ソーキュー'|に:ニ";
    expect(changedReadings(wordsOf(edited), wordsOf(kana))).toEqual(
      new Map([[0, "シュツノーガカリ"]]),
    );
  });

  it("treats a word the analyzer split differently as changed", () => {
    expect(changedReadings(wordsOf("本当に:ホント'ニ"), wordsOf("本当:ホント'|に:ニ"))).toEqual(
      new Map([[0, "ホントニ"]]),
    );
  });
});

describe("kanaLine", () => {
  it("spaces words and punctuation and drops accent marks", () => {
    expect(kanaLine(kana)).toBe(
      "出納係:スイトーガカリ が:ガ 、 差額:サガク を:ヲ 早急:ソーキュー に:ニ",
    );
  });
});

describe("numberedKanaLine", () => {
  it("numbers words by their index and leaves punctuation alone", () => {
    expect(numberedKanaLine(kana)).toBe(
      "[0]出納係:スイトーガカリ [1]が:ガ 、 [2]差額:サガク [3]を:ヲ [4]早急:ソーキュー [5]に:ニ",
    );
  });
});

describe("sameSpoken", () => {
  it("reads ウ after o/u and イ after e as the long vowel", () => {
    expect(sameSpoken("ソウ", "ソー")).toBe(true);
    expect(sameSpoken("セイト", "セート")).toBe(true);
    expect(sameSpoken("ユウキ", "ユーキ")).toBe(true);
    expect(sameSpoken("カイ", "カー")).toBe(false);
    expect(sameSpoken("ソウ", "ソ")).toBe(false);
    expect(sameSpoken("カ", "ガ")).toBe(false);
  });
});
