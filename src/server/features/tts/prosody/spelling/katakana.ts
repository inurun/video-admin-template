import { normalizeReading, wordsOf } from "../reading-check";
import { matchSurfaces } from "./surface-spans";

/**
 * Spells the words of `readings` (by kana word index) in katakana inside the text; words are
 * matched in the text by surface (see `matchSurfaces`), and a word not found stays as written.
 */
export function katakanaSpell(text: string, kana: string, readings: ReadonlyMap<number, string>) {
  const words = wordsOf(kana);
  let out = "";
  let written = 0;
  for (const span of matchSurfaces(
    text,
    words.map((word) => word.surface),
  )) {
    const group = words.slice(span.first, span.last + 1);
    if (!group.some((word) => readings.has(word.index))) {
      continue;
    }
    const spelled = group.map((word) => normalizeReading(readings.get(word.index) ?? word.reading));
    out += text.slice(written, span.at) + spelled.join("");
    written = span.end;
  }
  return out + text.slice(written);
}
