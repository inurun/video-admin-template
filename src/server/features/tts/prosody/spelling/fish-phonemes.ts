import { pitchesForAccent, splitKanaMoras } from "@/_schemas";
import { applyReadings } from "../reading-check";
import { isGap, matchSurfaces, type SurfaceSpan } from "./surface-spans";

/**
 * Fish Audio phoneme tags for the reference TTS: OpenJTalk romaji with a pitch digit after each
 * mora (1 high, 0 low), as in Fish's Japanese phoneme control. `ッ` is `cl` with no digit.
 */
const PHONEME_START = "<|phoneme_start|>";
const PHONEME_END = "<|phoneme_end|>";

const ROWS: Record<string, string> = {
  "": "アイウエオ",
  k: "カキクケコ",
  g: "ガギグゲゴ",
  s: "サ.スセソ",
  z: "ザ.ズゼゾ",
  t: "タ..テト",
  d: "ダ..デド",
  n: "ナニヌネノ",
  h: "ハヒ.ヘホ",
  b: "バビブベボ",
  p: "パピプペポ",
  m: "マミムメモ",
  y: "ヤ.ユ.ヨ",
  r: "ラリルレロ",
  w: "ワ...",
};
const VOWELS = "aiueo";
const YOON: Record<string, string> = {
  キ: "ky",
  ギ: "gy",
  ニ: "ny",
  ヒ: "hy",
  ビ: "by",
  ピ: "py",
  ミ: "my",
  リ: "ry",
  シ: "sh",
  ジ: "j",
  ヂ: "j",
  チ: "ch",
  テ: "ty",
  デ: "dy",
  フ: "fy",
};

const MORA_PHONEMES = new Map<string, string>([
  ...Object.entries(ROWS).flatMap(([consonant, row]) =>
    [...row].flatMap((kana, i): [string, string][] =>
      kana === "." ? [] : [[kana, `${consonant}${VOWELS[i]}`]],
    ),
  ),
  ["シ", "shi"],
  ["ジ", "ji"],
  ["チ", "chi"],
  ["ツ", "tsu"],
  ["ヂ", "ji"],
  ["ヅ", "zu"],
  ["フ", "fu"],
  ["ヲ", "o"],
  ["ヰ", "i"],
  ["ヱ", "e"],
  ["ヴ", "vu"],
  ["ン", "N"],
  ["ッ", "cl"],
  ...[..."ァィゥェォ"].map((kana, i) => [kana, VOWELS[i]!] as [string, string]),
  ...Object.entries(YOON).flatMap(([kana, consonant]) =>
    [
      ["ャ", "a"],
      ["ュ", "u"],
      ["ョ", "o"],
      ["ェ", "e"],
    ].map(([small, vowel]) => [`${kana}${small}`, `${consonant}${vowel}`] as [string, string]),
  ),
  ["ティ", "ti"],
  ["ディ", "di"],
  ["トゥ", "tu"],
  ["ドゥ", "du"],
  ["ファ", "fa"],
  ["フィ", "fi"],
  ["フェ", "fe"],
  ["フォ", "fo"],
  ["ウィ", "wi"],
  ["ウェ", "we"],
  ["ウォ", "wo"],
  ["ヴァ", "va"],
  ["ヴィ", "vi"],
  ["ヴェ", "ve"],
  ["ヴォ", "vo"],
  ["ツァ", "tsa"],
  ["ツィ", "tsi"],
  ["ツェ", "tse"],
  ["ツォ", "tso"],
  ["イェ", "ye"],
]);

/**
 * One accent phrase as Fish phonemes; `accent` is the number of moras before the nucleus mark
 * (a mark after the last mora is a flat phrase). `undefined` when a mora has no phoneme.
 */
export function fishPhrasePhonemes(moras: readonly string[], accent: number | undefined) {
  const nucleus = accent === undefined || accent >= moras.length ? 0 : accent;
  const pitches = pitchesForAccent(moras.length, nucleus);
  let out = "";
  let vowel: string | undefined;
  for (const [index, mora] of moras.entries()) {
    const phoneme = mora === "ー" ? vowel : MORA_PHONEMES.get(mora);
    if (!phoneme) {
      return undefined;
    }
    if (phoneme === "cl") {
      out += phoneme;
      vowel = undefined;
      continue;
    }
    out += `${phoneme}${pitches[index] === "high" ? 1 : 0}`;
    vowel = phoneme === "N" ? undefined : phoneme.at(-1);
  }
  return out;
}

type Phrase = {
  /** Global word indexes, counted like `wordsOf`. */
  words: { index: number; surface: string; reading: string }[];
  moras: string[];
  accent: number | undefined;
};

const CLOSER = /[/、？！]/u;

function phrasesOf(kana: string): Phrase[] {
  const phrases: Phrase[] = [];
  let index = 0;
  for (const body of kana.split(CLOSER)) {
    if (!body) {
      continue;
    }
    const phrase: Phrase = { words: [], moras: [], accent: undefined };
    for (const word of body.split("|")) {
      if (!word) {
        continue;
      }
      const colon = word.indexOf(":");
      const reading = colon < 0 ? word : word.slice(colon + 1);
      const plain = reading.replaceAll("'", "");
      const quote = reading.indexOf("'");
      if (quote >= 0 && phrase.accent === undefined) {
        phrase.accent = phrase.moras.length + splitKanaMoras(reading.slice(0, quote)).length;
      }
      phrase.words.push({
        index: index++,
        surface: colon < 0 ? plain : word.slice(0, colon),
        reading: plain,
      });
      phrase.moras.push(...splitKanaMoras(plain));
    }
    phrases.push(phrase);
  }
  return phrases;
}

/** Neighboring phrases joined where a number spelled over several words crosses their edge. */
function unitsOf(phrases: readonly Phrase[], spans: readonly SurfaceSpan[]) {
  const units: Phrase[][] = [];
  for (const phrase of phrases) {
    const edge = phrase.words[0]!.index - 1;
    const previous = units.at(-1);
    if (previous && spans.some((span) => span.first <= edge && span.last > edge)) {
      previous.push(phrase);
    } else {
      units.push([phrase]);
    }
  }
  return units;
}

/**
 * The text spans that read exactly the unit's words, in order; `undefined` when a word was not
 * found or other text sits between them.
 */
function unitSpans(text: string, unit: readonly Phrase[], spans: readonly SurfaceSpan[]) {
  const words = unit.flatMap((phrase) => phrase.words);
  const first = words[0]!.index;
  const last = words.at(-1)!.index;
  const inside = spans.filter((span) => span.last >= first && span.first <= last);
  const covered = inside.reduce((count, span) => count + span.last - span.first + 1, 0);
  if (
    covered !== words.length ||
    inside.some((span, i) => i > 0 && !isGap(text.slice(inside[i - 1]!.end, span.at)))
  ) {
    return undefined;
  }
  return inside;
}

/**
 * The text the reference TTS reads: every accent phrase holding one of the given words is
 * replaced by Fish phonemes of the kana with those readings put in (the pitch of a word only
 * exists within its phrase). A phrase whose moras have no phoneme falls back to the words in
 * katakana. Words are matched in the text by surface (see `matchSurfaces`); phrases sharing a
 * number are replaced together, and a phrase whose words are not all found stays as written.
 */
export function phonemeSpell(text: string, kana: string, readings: ReadonlyMap<number, string>) {
  if (readings.size === 0) {
    return text;
  }
  const phrases = phrasesOf(applyReadings(kana, new Map(readings)));
  const words = phrases.flatMap((phrase) => phrase.words);
  const spans = matchSurfaces(
    text,
    words.map((word) => word.surface),
  );
  let out = "";
  let written = 0;
  for (const unit of unitsOf(phrases, spans)) {
    if (!unit.some((phrase) => phrase.words.some((word) => readings.has(word.index)))) {
      continue;
    }
    const inside = unitSpans(text, unit, spans);
    if (!inside) {
      continue;
    }
    const phonemes = unit.map((phrase) => fishPhrasePhonemes(phrase.moras, phrase.accent));
    if (phonemes.every((phrase) => phrase !== undefined)) {
      out += `${text.slice(written, inside[0]!.at)}${PHONEME_START}${phonemes.join("")}${PHONEME_END}`;
      written = inside.at(-1)!.end;
      continue;
    }
    for (const span of inside) {
      const group = words.slice(span.first, span.last + 1);
      if (group.some((word) => readings.has(word.index))) {
        out += `${text.slice(written, span.at)}${group.map((word) => word.reading).join("")}`;
        written = span.end;
      }
    }
  }
  return out + text.slice(written);
}
