import { z } from "zod";
import type { ServerEnv } from "@/server/core/env";
import { requestOpenRouterJson } from "@/server/core/openrouter";
import { READING_REVIEW_PROFILE } from "./profiles";
import { normalizeReading, numberedKanaLine, sameSpoken, wordsOf } from "./reading-check";

const SYSTEM = `You proofread the readings a Japanese text-to-speech analyzer gave to each word.
Each utterance comes as "#<id>", its text, and its kana: the analyzer's reading of the text as numbered words "[n]surface:reading" separated by spaces (punctuation stands alone).
For every word, decide the reading a native speaker would use for it in this context (on/kun readings, number and counter readings, rendaku, names, particles). List only the words whose reading should change, as their number and the correct reading. Return every utterance; one with nothing to change has an empty list.
- Readings are katakana as pronounced. Particle は→ワ, へ→エ, を→ヲ. Long vowels as ー.
- A reading covers its own surface only, never the words after it (主 in 主に is オモ, not オモニ).
- Judge the sounds (moras) only. Ignore pitch accent.
- Same sounds written differently (オウ vs オー, エイ vs エー) are not a change, but a missing or extra long vowel is (オーケ vs オーケー), and so is a voicing difference (カ vs ガ).
`;

const outputSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      words: z.array(z.object({ index: z.number().int(), correct: z.string() })),
    }),
  ),
});

const outputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "words"],
        properties: {
          id: { type: "string" },
          words: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["index", "correct"],
              properties: { index: { type: "integer" }, correct: { type: "string" } },
            },
          },
        },
      },
    },
  },
} as const;

/** One analyzer kana to review; the `fixed` words (user dictionary) keep their reading. */
export type ReviewItem = { id: string; text: string; kana: string; fixed: ReadonlySet<number> };

const KATAKANA_READING = /^[ァ-ヴー]+$/u;

/**
 * Asks the LLM, for a chunk of analyzer kana in one request, which words read wrong for their
 * context, as text only (no audio). Returns the correct readings by word index for every item;
 * an item the LLM leaves out, a reading that is not katakana, a fixed word and a reading that
 * sounds like the analyzer's are taken as no change.
 */
export async function reviewReadings(
  serverEnv: ServerEnv,
  items: readonly ReviewItem[],
): Promise<Map<string, Map<number, string>>> {
  const aliases = items.map((_, index) => String(index + 1));
  const result = await requestOpenRouterJson(serverEnv, {
    profile: READING_REVIEW_PROFILE,
    system: SYSTEM,
    user: items
      .map(
        (item, index) =>
          `#${aliases[index]}\ntext: ${item.text}\nkana: ${numberedKanaLine(item.kana)}`,
      )
      .join("\n\n"),
    schemaName: "reading_review",
    jsonSchema: outputJsonSchema,
    output: outputSchema,
  });

  const reviews = new Map(items.map((item) => [item.id, new Map<number, string>()]));
  const byAlias = new Map(items.map((item, index) => [aliases[index]!, item]));
  for (const entry of result.output.items) {
    const item = byAlias.get(entry.id);
    if (!item) {
      continue;
    }
    const words = wordsOf(item.kana);
    const readings = reviews.get(item.id)!;
    for (const { index, correct } of entry.words) {
      const word = words[index];
      const reading = normalizeReading(correct);
      if (
        word &&
        !item.fixed.has(index) &&
        KATAKANA_READING.test(reading) &&
        !sameSpoken(reading, word.reading)
      ) {
        readings.set(index, reading);
      }
    }
  }
  return reviews;
}
