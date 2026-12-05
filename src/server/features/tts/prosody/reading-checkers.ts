import type { ProsodyExtract } from "@/_schemas";
import type { ServerEnv } from "@/server/core/env";
import { runPool } from "@/server/_shared/run-pool";
import {
  extractCheckedProsody,
  scoreReadings,
  type CheckedProsodyExtract,
} from "@/server/features/haqumei-api/prosody";
import { toG2pItem } from "@/server/features/tts/g2p-item";
import { chunkItems } from "@/server/features/tts/llm-g2p-profile";
import {
  LLM_READING_CHECK_PROFILE,
  READING_CHECK,
  READING_JUDGE_PROFILE,
  READING_REVIEW_PROFILE,
} from "./profiles";
import {
  applyReadings,
  sameSpoken,
  wordsOf,
  type KanaWord,
  type ReadingCorrection,
} from "./reading-check";
import { checkReadings } from "./reading-check-gemini";
import {
  candidateReadings,
  heardReading,
  isSuspect,
  judgeReadings,
  type DisputedWord,
  type JudgedWord,
  type JudgeItem,
} from "./reading-judge";
import { reviewReadings, type ReviewItem } from "./reading-review";

/**
 * A reference recording of an analyzer kana to check. `expected` holds the readings the kana
 * should have where they differ from the analyzer's (the review's, or a retry's corrections).
 */
export type CheckTarget = {
  id: string;
  text: string;
  kana: string;
  words: KanaWord[];
  fixed: ReadonlySet<number>;
  expected: ReadonlyMap<number, string>;
  wav: Buffer;
};

/**
 * The corrections against the analyzer kana, and the extract the check already made when it
 * aligned the recording (`kana` is the kana it was made for).
 */
export type CheckOutcome = {
  corrections: ReadingCorrection[];
  extract?: { kana: string; prosody: ProsodyExtract };
};

/**
 * A reading check. `review` reads the analyzer kana before the reference is made; `check` reads
 * the reference. An item left out of a result could not be checked (each checker logs why).
 */
export type ReadingChecker = {
  review: (
    serverEnv: ServerEnv,
    items: readonly ReviewItem[],
  ) => Promise<Map<string, Map<number, string>>>;
  check: (
    serverEnv: ServerEnv,
    items: readonly CheckTarget[],
  ) => Promise<Map<string, CheckOutcome>>;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function warn(text: string, reason: string) {
  console.warn(`[prosody] ${text}: ${reason}; synthesizing without prosody`);
}

/** Runs `task` on `chunkSize` items at a time; a chunk that throws is logged per item. */
async function inChunks<T extends { text: string }>(
  items: readonly T[],
  profile: { chunkSize: number; concurrency: number },
  step: string,
  task: (chunk: T[]) => Promise<void>,
) {
  await runPool(chunkItems(items, profile.chunkSize), profile.concurrency, async (chunk) => {
    try {
      await task(chunk);
    } catch (error) {
      for (const item of chunk) {
        warn(item.text, `${step} failed: ${errorMessage(error)}`);
      }
    }
  });
}

/** Gemini listens to each recording against the analyzer kana; there is no review. */
const geminiChecker: ReadingChecker = {
  review: async (_serverEnv, items) => new Map(items.map((item) => [item.id, new Map()])),
  check: async (serverEnv, items) => {
    const results = new Map<string, CheckOutcome>();
    await inChunks(items, LLM_READING_CHECK_PROFILE, "reading check", async (chunk) => {
      const checked = await checkReadings(serverEnv, chunk);
      for (const item of chunk) {
        const corrections = checked.get(item.id);
        if (corrections) {
          results.set(item.id, { corrections });
        } else {
          warn(item.text, "reading check returned readings that do not match the kana's words");
        }
      }
    });
    return results;
  },
};

/** A recording aligned to its reviewed kana, with the words it reads differently. */
type Aligned = {
  item: CheckTarget;
  kana: string;
  extract: CheckedProsodyExtract;
  disputed: DisputedWord[];
};

async function align(serverEnv: ServerEnv, item: CheckTarget): Promise<Aligned | undefined> {
  const kana = applyReadings(item.kana, new Map(item.expected));
  let extract: CheckedProsodyExtract;
  try {
    extract = await extractCheckedProsody(
      serverEnv,
      toG2pItem({ text: item.text, kana }),
      item.wav,
    );
  } catch (error) {
    warn(item.text, `extract failed: ${errorMessage(error)}`);
    return undefined;
  }
  if (extract.words.length !== wordsOf(kana).length) {
    warn(item.text, "extract returned words that do not match the kana's words");
    return undefined;
  }
  const disputed = extract.words.flatMap((check) => {
    const word = item.words[check.index];
    if (!word || item.fixed.has(check.index) || !isSuspect(check)) {
      return [];
    }
    const reviewed = item.expected.get(check.index) ?? word.reading;
    return [
      {
        index: check.index,
        surface: word.surface,
        analyzer: word.reading,
        reviewed,
        heard: check.heard,
      },
    ];
  });
  return { item, kana, extract, disputed };
}

/** The reading the recording has for each judged word, by the aligner's score. */
async function settleDisputes(
  serverEnv: ServerEnv,
  aligned: Aligned,
  judged: ReadonlyMap<number, JudgedWord>,
) {
  const words = aligned.disputed.flatMap((word) => {
    const judgedWord = judged.get(word.index);
    return judgedWord
      ? [{ word, judged: judgedWord, readings: candidateReadings(word, judgedWord) }]
      : [];
  });
  const heard = new Map<number, { heard: string; correct: string }>();
  if (words.length === 0) {
    return heard;
  }
  const scores = await scoreReadings(
    serverEnv,
    toG2pItem({ text: aligned.item.text, kana: aligned.kana }),
    aligned.item.wav,
    words.map(({ word, readings }) => ({ index: word.index, readings })),
  );
  words.forEach(({ word, judged: judgedWord, readings }, position) => {
    const correct = readings.find((reading) => sameSpoken(reading, judgedWord.correct));
    heard.set(word.index, {
      heard: heardReading(readings, scores[position] ?? []),
      correct: correct ?? word.reviewed,
    });
  });
  return heard;
}

/** Corrections from the expected readings, with the settled disputes over them. */
function correctionsOf(
  item: CheckTarget,
  settled: ReadonlyMap<number, { heard: string; correct: string }>,
) {
  const indexes = [...new Set([...item.expected.keys(), ...settled.keys()])].sort((a, b) => a - b);
  return indexes.flatMap((index): ReadingCorrection[] => {
    const word = item.words[index];
    if (!word) {
      return [];
    }
    const expected = item.expected.get(index);
    const { heard, correct } = settled.get(index) ?? { heard: expected!, correct: expected! };
    return sameSpoken(heard, word.reading) && sameSpoken(correct, word.reading)
      ? []
      : [{ index, surface: word.surface, heard, correct }];
  });
}

/**
 * luna reviews every analyzer kana as text; the aligner compares each recording with the
 * reviewed kana, and only the words it hears differently go to luna again and to the aligner's
 * score (see `docs` of haqumei-api `/v1/prosody/score`).
 */
const alignerChecker: ReadingChecker = {
  review: async (serverEnv, items) => {
    const reviews = new Map<string, Map<number, string>>();
    await inChunks(items, READING_REVIEW_PROFILE, "reading review", async (chunk) => {
      for (const [id, readings] of await reviewReadings(serverEnv, chunk)) {
        reviews.set(id, readings);
      }
    });
    return reviews;
  },
  check: async (serverEnv, items) => {
    const aligned = (await Promise.all(items.map((item) => align(serverEnv, item)))).filter(
      (entry): entry is Aligned => entry !== undefined,
    );

    const disputed = aligned.filter((entry) => entry.disputed.length > 0);
    const judged = new Map<string, Map<number, JudgedWord>>();
    const judgeItems: JudgeItem[] = disputed.map((entry) => ({
      id: entry.item.id,
      text: entry.item.text,
      kana: entry.kana,
      words: entry.disputed,
    }));
    await inChunks(judgeItems, READING_JUDGE_PROFILE, "reading judge", async (chunk) => {
      for (const [id, words] of await judgeReadings(serverEnv, chunk)) {
        judged.set(id, words);
      }
    });

    const results = new Map<string, CheckOutcome>();
    await Promise.all(
      aligned.map(async (entry) => {
        const { item } = entry;
        const judgedWords = judged.get(item.id);
        if (entry.disputed.length > 0 && !judgedWords) {
          return;
        }
        let settled: Map<number, { heard: string; correct: string }>;
        try {
          settled = await settleDisputes(serverEnv, entry, judgedWords ?? new Map());
        } catch (error) {
          warn(item.text, `reading score failed: ${errorMessage(error)}`);
          return;
        }
        results.set(item.id, {
          corrections: correctionsOf(item, settled),
          extract: { kana: entry.kana, prosody: entry.extract.prosody },
        });
      }),
    );
    return results;
  },
};

export const READING_CHECKERS = {
  gemini: geminiChecker,
  aligner: alignerChecker,
} as const satisfies Record<typeof READING_CHECK, ReadingChecker>;

export function getReadingChecker(): ReadingChecker {
  return READING_CHECKERS[READING_CHECK];
}
