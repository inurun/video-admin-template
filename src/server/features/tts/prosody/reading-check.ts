import { splitKanaMoras } from "@/_schemas";

/** One kana word: `index` counts words across the whole kana, `reading` has no accent marks. */
export type KanaWord = { index: number; surface: string; reading: string };

export type ReadingCorrection = { index: number; surface: string; heard: string; correct: string };

const KANA_WORD = /[^/、？！|]+/gu;

export function splitWord(word: string) {
  const colon = word.indexOf(":");
  return colon < 0
    ? { surface: undefined, reading: word }
    : { surface: word.slice(0, colon), reading: word.slice(colon + 1) };
}

/** Katakana, no accent marks: the form readings are compared and written in. */
export function normalizeReading(reading: string) {
  return splitKanaMoras(reading.replaceAll("'", "")).join("");
}

export function wordsOf(kana: string): KanaWord[] {
  return [...kana.matchAll(KANA_WORD)].map(([word], index) => {
    const { surface, reading } = splitWord(word);
    const plain = reading.replaceAll("'", "");
    return { index, surface: surface ?? plain, reading: plain };
  });
}

const VOWEL_ROWS = [
  ["ア", "アカガサザタダナハバパマヤラワァャヮ"],
  ["イ", "イキギシジチヂニヒビピミリィ"],
  ["ウ", "ウクグスズツヅヌフブプムユルゥュヴ"],
  ["エ", "エケゲセゼテデネヘベペメレェ"],
  ["オ", "オコゴソゾトドノホボポモヨロヲォョ"],
] as const;

function vowelOf(mora: string) {
  const last = mora.at(-1) ?? "";
  return VOWEL_ROWS.find(([, row]) => row.includes(last))?.[0];
}

/** Moras with each ー spelled as the vowel before it, so length counts but spelling does not. */
function soundMoras(reading: string) {
  const moras = splitKanaMoras(normalizeReading(reading));
  return moras.map((mora, index) =>
    mora === "ー" && index > 0 ? (vowelOf(moras[index - 1]!) ?? mora) : mora,
  );
}

/**
 * Same moras when read aloud: オー and オオ match, but オーケ and オーケー do not (the reference
 * is aligned mora by mora, so a missing long vowel matters).
 */
export function sameSound(a: string, b: string) {
  return soundMoras(a).join("") === soundMoras(b).join("");
}

/**
 * Same sounds when spoken: like `sameSound`, and a ウ after an o/u mora or an イ after an e mora
 * is the long vowel it is read as (ソウ = ソー, セイ = セー).
 */
export function sameSpoken(a: string, b: string) {
  const spoken = (reading: string) =>
    soundMoras(reading).map((mora, index, moras) => {
      const previous = index > 0 ? vowelOf(moras[index - 1]!) : undefined;
      return (mora === "ウ" && (previous === "オ" || previous === "ウ")) ||
        (mora === "イ" && previous === "エ")
        ? previous
        : mora;
    });
  return spoken(a).join("") === spoken(b).join("");
}

/** Puts readings back into the kana, keeping its phrases; a changed word keeps its nucleus offset. */
export function applyReadings(kana: string, readings: Map<number, string>) {
  let index = -1;
  return kana.replace(KANA_WORD, (word) => {
    index += 1;
    const next = readings.get(index);
    if (!next) {
      return word;
    }
    const { surface, reading } = splitWord(word);
    const moras = splitKanaMoras(normalizeReading(next));
    const quote = reading.indexOf("'");
    if (quote >= 0) {
      moras.splice(Math.min(splitKanaMoras(reading.slice(0, quote)).length, moras.length), 0, "'");
    }
    return surface === undefined ? moras.join("") : `${surface}:${moras.join("")}`;
  });
}

/**
 * Words whose reading differs from the base kana (an analyzer's), matched by surface in order.
 * The values are the new readings.
 */
/** For each word, the next base word with the same surface, in order; `undefined` when none. */
export function alignWords(words: KanaWord[], baseWords: KanaWord[]) {
  let cursor = 0;
  return words.map((word) => {
    const at = baseWords.findIndex((base, i) => i >= cursor && base.surface === word.surface);
    if (at < 0) {
      return undefined;
    }
    cursor = at + 1;
    return baseWords[at];
  });
}

export function changedReadings(words: KanaWord[], baseWords: KanaWord[]) {
  const aligned = alignWords(words, baseWords);
  const changed = new Map<number, string>();
  words.forEach((word, i) => {
    const base = aligned[i];
    if (!base || !sameSound(base.reading, word.reading)) {
      changed.set(word.index, word.reading);
    }
  });
  return changed;
}

/** The kana as the check reads and writes it: words "surface:reading" and punctuation, spaced. */
export function kanaLine(kana: string) {
  return kana
    .replaceAll("'", "")
    .split(/[/|]|([、？！])/u)
    .filter(Boolean)
    .join(" ");
}

/** The kana line with each word numbered by its `KanaWord.index`: "[0]早急:ソーキュー [1]に:ニ 、". */
export function numberedKanaLine(kana: string) {
  let index = -1;
  return kanaLine(kana)
    .split(" ")
    .map((token) => (/^[、？！]$/u.test(token) ? token : `[${(index += 1)}]${token}`))
    .join(" ");
}
