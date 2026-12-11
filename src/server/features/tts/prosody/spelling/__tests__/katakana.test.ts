import { describe, expect, it } from "vitest";
import { katakanaSpell } from "../katakana";

const kana = "出納係:スイトーガカリ'|が:ガ、差額:サガク'|を:ヲ/早急:ソーキュー'|に:ニ";

describe("katakanaSpell", () => {
  it("spells only the given words in katakana", () => {
    const text = "出納係が、差額を早急に相殺した";
    expect(katakanaSpell(text, kana, new Map([[4, "さっきゅう"]]))).toBe(
      "出納係が、差額をサッキュウに相殺した",
    );
  });

  it("finds full-width Latin words and numbers in kanji", () => {
    const text = "そこにおまけでAntigravityと5TBのストレージがついてくる";
    const words =
      "そこ:ソコ|に:ニ'/おまけ:オマケ|で:デ'/Ａｎｔｉｇｒａｖｉｔｙ:アンティグラビティ|と:ト'/五:ゴ|ＴＢ:テラバ'イト|の:ノ/ストレージ:ストレ'ージ|が:ガ/つい:ツ'イ|て:テ|くる:クル";
    expect(katakanaSpell(text, words, new Map([[4, "あんちぐらびてぃ"]]))).toBe(
      "そこにおまけでアンチグラビティと5TBのストレージがついてくる",
    );
    expect(katakanaSpell(text, words, new Map([[7, "テラバイト"]]))).toBe(
      "そこにおまけでAntigravityと5テラバイトのストレージがついてくる",
    );
    expect(
      katakanaSpell(
        "Google AI Proを契約したのだ",
        "Ｇｏｏｇｌｅ:グーグル|ＡＩ:エーアイ|Ｐｒｏ:プロ|を:ヲ'/契約:ケーヤク|し:シ|た:タ'|の:ノ|だ:ダ",
        new Map([[2, "プロ"]]),
      ),
    ).toBe("Google AI プロを契約したのだ");
  });

  it("spells a number in kanji as a whole", () => {
    const words = "千:セ'ン/六:ロッ|百:ピャク'|円:エン|で:デ";
    expect(katakanaSpell("1600円で", words, new Map([[1, "ロク"]]))).toBe("センロクピャク円で");
  });
});
