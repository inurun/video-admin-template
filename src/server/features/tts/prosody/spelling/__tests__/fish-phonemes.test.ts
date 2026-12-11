import { describe, expect, it } from "vitest";
import { splitKanaMoras } from "@/_schemas";
import { fishPhrasePhonemes, phonemeSpell } from "../fish-phonemes";

const phrase = (kana: string, accent?: number) => fishPhrasePhonemes(splitKanaMoras(kana), accent);
const ph = (...phrases: (string | undefined)[]) =>
  `<|phoneme_start|>${phrases.join("")}<|phoneme_end|>`;

describe("fishPhrasePhonemes", () => {
  it("tells 箸が, 橋が and 端が apart by pitch, as in Fish's examples", () => {
    expect(phrase("ハシガ", 1)).toBe("ha1shi0ga0");
    expect(phrase("ハシガ", 2)).toBe("ha0shi1ga0");
    // A mark after the last mora is a flat phrase.
    expect(phrase("ハシガ", 3)).toBe("ha0shi1ga1");
    expect(phrase("ハシガ")).toBe("ha0shi1ga1");
  });

  it("writes ッ as cl without a digit, ン as N, and ー as the vowel before it", () => {
    expect(phrase("サッキューニ", 4)).toBe("sa0clkyu1u1ni0");
    expect(phrase("キャンペーン", 3)).toBe("kya0N1pe1e0N0");
  });

  it("reads special moras", () => {
    expect(phrase("ティーシャツ", 1)).toBe("ti1i0sha0tsu0");
    expect(phrase("フォーク", 1)).toBe("fo1o0ku0");
    expect(phrase("ジャズ", 1)).toBe("ja1zu0");
    expect(phrase("ヲ", 1)).toBe("o1");
  });

  it("gives up on a mora it has no phoneme for", () => {
    expect(phrase("ンー", 1)).toBeUndefined();
    expect(phrase("ABC", 1)).toBeUndefined();
  });
});

describe("phonemeSpell", () => {
  const text = "早急に相殺した";
  const kana = "早急:ソーキュー'|に:ニ/相殺:ソーサイ'|した:シタ";

  it("replaces the whole accent phrase of a given word, with its new reading", () => {
    expect(phonemeSpell(text, kana, new Map([[0, "サッキュー"]]))).toBe(
      `${ph("sa0clkyu1u1ni0")}相殺した`,
    );
    expect(phonemeSpell(text, kana, new Map([[2, "ソーサイ"]]))).toBe(
      `早急に${ph("so0o1sa1i1shi0ta0")}`,
    );
  });

  it("keeps punctuation and the words of other phrases", () => {
    const sentence = "猫が、窓から外を見ている！";
    const words = "猫:ネ'コ|が:ガ、窓:マ'ド|から:カラ/外:ソ'ト|を:ヲ/見:ミ'|て:テ|いる:イル！";
    expect(phonemeSpell(sentence, words, new Map([[2, "マド"]]))).toBe(
      `猫が、${ph("ma1do0ka0ra0")}外を見ている！`,
    );
  });

  it("falls back to katakana words when a phrase has no phonemes", () => {
    expect(phonemeSpell("ABCです", "ABC:エービーシー|です:デ'ス", new Map([[0, "ABC"]]))).toBe(
      "ABCです",
    );
  });

  it("finds Latin words the analyzer wrote full-width, spaces between them included", () => {
    const kana =
      "Ｇｏｏｇｌｅ:グーグル|ＡＩ:エーアイ|Ｐｒｏ:プロ|を:ヲ'/契約:ケーヤク|し:シ|た:タ'|の:ノ|だ:ダ";
    expect(phonemeSpell("Google AI Proを契約したのだ", kana, new Map([[0, "グーグル"]]))).toBe(
      `${ph(phrase("グーグルエーアイプロヲ"))}契約したのだ`,
    );
    expect(
      phonemeSpell(
        "今後はGoogle AI Proに含まれるYoutubeLiteにする",
        "今後:コンゴ|は:ワ'/Ｇｏｏｇｌｅ:グーグル|ＡＩ:エーアイ|Ｐｒｏ:プロ|に:ニ'/含ま:フクマ|れる:レ'ル|ＹｏｕｔｕｂｅＬｉｔｅ:ユーチューブリット|に:ニ|する:スル",
        new Map([[8, "ユーチューブライト"]]),
      ),
    ).toBe(`今後はGoogle AI Proに${ph(phrase("フクマレルユーチューブライトニスル", 4))}`);
    expect(
      phonemeSpell(
        "ショートとYoutubeMusicで広告が出る",
        "ショート:ショ'ート|と:ト/Ｙｏｕｔｕｂｅ:ユーチューブ|Ｍｕｓｉｃ:ミュ'ージック|で:デ/広告:コーコク|が:ガ'/出:デ|る:ル'",
        new Map([[3, "ミュージック"]]),
      ),
    ).toBe(`ショートと${ph(phrase("ユーチューブミュージックデ", 6))}広告が出る`);
    expect(
      phonemeSpell(
        "NanoBanana3に移行するのだ",
        "ＮａｎｏＢａｎａｎａ３:ナノバナナサン|に:ニ'/移行:イコー|する:スル'|の:ノ|だ:ダ",
        new Map([[0, "ナノバナナスリー"]]),
      ),
    ).toBe(`${ph(phrase("ナノバナナスリーニ"))}移行するのだ`);
    expect(phonemeSpell("Google", "Ｇｏｏｇｌｅ:グーグル'", new Map([[0, "グーグル"]]))).toBe(
      ph(phrase("グーグル")),
    );
  });

  it("finds numbers the analyzer spelled in kanji", () => {
    const text = "そこにおまけでAntigravityと5TBのストレージがついてくる";
    const words =
      "そこ:ソコ|に:ニ'/おまけ:オマケ|で:デ'/Ａｎｔｉｇｒａｖｉｔｙ:アンティグラビティ|と:ト'/五:ゴ|ＴＢ:テラバ'イト|の:ノ/ストレージ:ストレ'ージ|が:ガ/つい:ツ'イ|て:テ|くる:クル";
    expect(phonemeSpell(text, words, new Map([[4, "アンチグラビティ"]]))).toBe(
      `そこにおまけで${ph(phrase("アンチグラビティト"))}5TBのストレージがついてくる`,
    );
    expect(phonemeSpell(text, words, new Map([[7, "テラバイト"]]))).toBe(
      `そこにおまけでAntigravityと${ph(phrase("ゴテラバイトノ", 4))}ストレージがついてくる`,
    );
  });

  it("replaces together the phrases a number in kanji spans", () => {
    const text = "1600円で3.8倍、10,000人";
    const words =
      "千:セ'ン/六:ロッ|百:ピャク'|円:エン|で:デ/三:サン|．:テン'/八:ハチ'|倍:バイ、一:イチ|万:マン|人:ニ'ン";
    expect(phonemeSpell(text, words, new Map([[3, "エン"]]))).toBe(
      `${ph(phrase("セン", 1), phrase("ロッピャクエンデ", 4))}3.8倍、10,000人`,
    );
    expect(phonemeSpell(text, words, new Map([[8, "バイ"]]))).toBe(
      `1600円で${ph(phrase("サンテン", 4), phrase("ハチバイ", 2))}、10,000人`,
    );
    expect(phonemeSpell(text, words, new Map([[11, "ニン"]]))).toBe(
      `1600円で3.8倍、${ph(phrase("イチマンニン", 5))}`,
    );
  });

  it("leaves a phrase alone when one of its words is not in the text", () => {
    const text = "Google AIを使う";
    const words = "Ｇｏｏｇｌｅ:グーグル|ＡＩ:エーアイ|Ｐｒｏ:プロ|を:ヲ'/使う:ツカウ";
    expect(phonemeSpell(text, words, new Map([[3, "オ"]]))).toBe(text);
  });

  it("leaves the text alone without readings", () => {
    expect(phonemeSpell(text, kana, new Map())).toBe(text);
  });
});
