import { z } from "zod";
import type { ServerEnv } from "@/server/core/env";
import { requestOpenRouterJson } from "@/server/core/openrouter";
import type { ProsodyWordCheck } from "@/server/features/haqumei-api/prosody";
import { ALIGNER_SUSPECT, READING_JUDGE_PROFILE } from "./profiles";
import { normalizeReading, numberedKanaLine, sameSpoken } from "./reading-check";

const SYSTEM = `You judge the readings of Japanese words where three sources disagree: a text-to-speech analyzer, a proofreader, and a speech recognizer that listened to a recording of the text.
Each utterance comes as "#<id>", its text, its kana (numbered words "[n]surface:reading", with the proofreader's readings), and the words in question with each source's reading. The recognizer makes phoneme errors, so its reading may be noise.
For each listed word give:
- candidates: up to 3 readings this word really has in some context (on/kun readings, number and counter readings, rendaku, names, particle は/へ as ハ/ヘ). Include the recognizer's reading only if it is a real reading of the word.
- correct: the reading a native speaker would use for this word in this context.
Return every utterance and every listed word.
- Readings are katakana as pronounced. Particle は→ワ, へ→エ, を→ヲ. Long vowels as ー.
- A reading covers its own surface only, never the words after it (主 in 主に is オモ, not オモニ).
- Judge the sounds (moras) only. Ignore pitch accent.
`;

const outputSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      words: z.array(
        z.object({
          index: z.number().int(),
          candidates: z.array(z.string()),
          correct: z.string(),
        }),
      ),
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
              required: ["index", "candidates", "correct"],
              properties: {
                index: { type: "integer" },
                candidates: { type: "array", items: { type: "string" } },
                correct: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const;

/** Whether the aligner takes the word as read differently from the kana. */
export function isSuspect({ gop, edit }: Pick<ProsodyWordCheck, "gop" | "edit">) {
  return (
    gop >= ALIGNER_SUSPECT.gop || (edit >= ALIGNER_SUSPECT.edit && gop >= ALIGNER_SUSPECT.editGop)
  );
}

/** A word the aligner hears differently from the reviewed kana. */
export type DisputedWord = {
  index: number;
  surface: string;
  /** The analyzer's reading. */
  analyzer: string;
  /** The reviewed kana's reading (the analyzer's unless the review changed it). */
  reviewed: string;
  /** The recognizer's greedy reading. */
  heard: string;
};

export type JudgeItem = { id: string; text: string; kana: string; words: DisputedWord[] };

export type JudgedWord = { candidates: string[]; correct: string };

/**
 * Asks the LLM, for a chunk of utterances in one request, the readings each disputed word can
 * have and the one its context takes. Returns them by item id and word index; a word the LLM
 * leaves out is missing (taken as no change).
 */
export async function judgeReadings(
  serverEnv: ServerEnv,
  items: readonly JudgeItem[],
): Promise<Map<string, Map<number, JudgedWord>>> {
  const aliases = items.map((_, index) => String(index + 1));
  const result = await requestOpenRouterJson(serverEnv, {
    profile: READING_JUDGE_PROFILE,
    system: SYSTEM,
    user: items
      .map((item, index) =>
        [
          `#${aliases[index]}`,
          `text: ${item.text}`,
          `kana: ${numberedKanaLine(item.kana)}`,
          "words:",
          ...item.words.map(
            (word) =>
              `- [${word.index}] ${word.surface}: analyzer ${word.analyzer}, proofreader ${word.reviewed}, recognizer ${word.heard || "(nothing)"}`,
          ),
        ].join("\n"),
      )
      .join("\n\n"),
    schemaName: "reading_judge",
    jsonSchema: outputJsonSchema,
    output: outputSchema,
  });

  const judged = new Map(items.map((item) => [item.id, new Map<number, JudgedWord>()]));
  const byAlias = new Map(items.map((item, index) => [aliases[index]!, item]));
  for (const entry of result.output.items) {
    const item = byAlias.get(entry.id);
    if (!item) {
      continue;
    }
    const listed = new Set(item.words.map((word) => word.index));
    for (const word of entry.words) {
      if (listed.has(word.index)) {
        judged.get(item.id)!.set(word.index, {
          candidates: word.candidates.map(normalizeReading),
          correct: normalizeReading(word.correct),
        });
      }
    }
  }
  return judged;
}

const KATAKANA_READING = /^[ァ-ヴー]+$/u;

/**
 * Readings to score for a disputed word: the reviewed one first, then the analyzer's, the
 * judge's candidates and correct one; katakana only, one per sound.
 */
export function candidateReadings(word: DisputedWord, judged: JudgedWord) {
  const readings: string[] = [];
  for (const reading of [word.reviewed, word.analyzer, ...judged.candidates, judged.correct]) {
    const normal = normalizeReading(reading);
    if (KATAKANA_READING.test(normal) && !readings.some((other) => sameSpoken(other, normal))) {
      readings.push(normal);
    }
  }
  return readings;
}

/**
 * The reading the audio has among `readings` (the reviewed one first) by their GOP: the
 * reviewed reading unless another fits by more than the margin. `null` scores never win.
 */
export function heardReading(readings: readonly string[], gops: readonly (number | null)[]) {
  const reviewed = gops[0] ?? Number.POSITIVE_INFINITY;
  let best = 0;
  gops.forEach((gop, index) => {
    if (gop !== null && gop < (gops[best] ?? Number.POSITIVE_INFINITY)) {
      best = index;
    }
  });
  const bestGop = gops[best] ?? Number.POSITIVE_INFINITY;
  return bestGop < reviewed - ALIGNER_SUSPECT.margin ? readings[best]! : readings[0]!;
}
