import { describe, expect, it } from "vitest";
import { matchSurfaces } from "../surface-spans";

describe("matchSurfaces", () => {
  it("matches full-width and case-folded Latin past the spaces between words", () => {
    expect(matchSurfaces("Google AI Proを", ["Ｇｏｏｇｌｅ", "ＡＩ", "Ｐｒｏ", "を"])).toEqual([
      { at: 0, end: 6, first: 0, last: 0 },
      { at: 7, end: 9, first: 1, last: 1 },
      { at: 10, end: 13, first: 2, last: 2 },
      { at: 13, end: 14, first: 3, last: 3 },
    ]);
  });

  it("gives a number in kanji over several words the digits it reads", () => {
    expect(matchSurfaces("1600円", ["千", "六", "百", "円"])).toEqual([
      { at: 0, end: 4, first: 0, last: 2 },
      { at: 4, end: 5, first: 3, last: 3 },
    ]);
    expect(matchSurfaces("3.8倍、10,000人", ["三", "．", "八", "倍", "一", "万", "人"])).toEqual([
      { at: 0, end: 3, first: 0, last: 2 },
      { at: 3, end: 4, first: 3, last: 3 },
      { at: 5, end: 11, first: 4, last: 5 },
      { at: 11, end: 12, first: 6, last: 6 },
    ]);
    expect(matchSurfaces("5TB", ["五", "ＴＢ"])).toEqual([
      { at: 0, end: 1, first: 0, last: 0 },
      { at: 1, end: 3, first: 1, last: 1 },
    ]);
  });

  it("leaves out a word the text does not have", () => {
    expect(matchSurfaces("Google AIを", ["Ｇｏｏｇｌｅ", "ＡＩ", "Ｐｒｏ", "を"])).toEqual([
      { at: 0, end: 6, first: 0, last: 0 },
      { at: 7, end: 9, first: 1, last: 1 },
      { at: 9, end: 10, first: 3, last: 3 },
    ]);
  });
});
