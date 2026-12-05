/**
 * Compares the aligner reading check with the Gemini one, using the settled kana the Gemini
 * check left in cache/prosody/settled as a stand-in for labels.
 *
 *   pnpm reading-check:eval prepare            # free: analyze again, match settled entries
 *   pnpm reading-check:eval review [--limit 25]  # paid (luna): review only, no audio
 *   pnpm reading-check:eval full [--limit 25]    # paid (Gemini, luna); reference on free S3 Pro only
 *
 * Results go to cache/eval/reading-check/.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import { prosodySettledSchema } from "@/_schemas";
import { analyzeTextsWithDictionary } from "@/server/features/haqumei-api/analyze";
import { chunkItems } from "@/server/features/tts/llm-g2p-profile";
import { prosodySettledPath } from "@/server/features/tts/prosody/cache";
import {
  changedReadings,
  sameSpoken,
  wordsOf,
  type ReadingCorrection,
} from "@/server/features/tts/prosody/reading-check";
import { READING_CHECKERS } from "@/server/features/tts/prosody/reading-checkers";
import { reviewReadings } from "@/server/features/tts/prosody/reading-review";
import { prosodySourceFor, type ProsodySource } from "@/server/features/tts/prosody/source-config";
import { fishSource } from "@/server/features/tts/prosody/sources/fish";
import { PROSODY_CACHE_DIR } from "@/server/_shared/storage";

config({ path: [".env.local", ".env"], quiet: true });

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { limit: { type: "string", default: "25" } },
});
const mode = positionals[0];
const limit = Math.min(29, Math.max(1, Number(values.limit)));
const serverEnv = {
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  HAQUMEI_API_URL: process.env.HAQUMEI_API_URL,
};
const OUT = path.join("cache", "eval", "reading-check");
const SET = path.join(OUT, "set.json");
const source = prosodySourceFor({ provider: "voicevox" });
/** The sources settled entries may have been made with: today's, then earlier configs. */
const SETTLED_SOURCES: ProsodySource[] = [
  source,
  { source: "s3-pro", version: "s3-pro-v1", voice: "bf5634e34ee5489991fe687ad0d202c5", tag: "" },
  {
    source: "eleven-v4-turbo",
    version: "eleven-v4-turbo-v1",
    voice: "mDxkcO3nsRCNeB4si9qg",
    tag: "",
  },
];

/** One settled entry: the analyzer kana now, and what the Gemini check settled it to. */
type EvalItem = {
  id: string;
  text: string;
  analyzed: string;
  settled: string;
  fixed: number[];
  /** Words Gemini changed, by index: the settled reading. */
  gemini: Record<number, string>;
  /** Whether the analyzer kana is the one Gemini checked. */
  keyed: boolean;
};

async function prepare() {
  const dir = path.join(PROSODY_CACHE_DIR, "settled");
  const files = new Set(await fs.readdir(dir));
  const settled = await Promise.all(
    [...files].map(
      async (file) =>
        prosodySettledSchema.parse(JSON.parse(await fs.readFile(path.join(dir, file), "utf8"))).g2p,
    ),
  );
  const analyzed = await analyzeTextsWithDictionary(
    serverEnv,
    settled.map((g2p) => g2p.text),
  );
  const items: EvalItem[] = [];
  const seen = new Set<string>();
  let unmatched = 0;
  settled.forEach((g2p, index) => {
    const base = analyzed[index]!;
    // The same text settled for several sources: one is enough.
    if (seen.has(g2p.text)) {
      return;
    }
    seen.add(g2p.text);
    // The file name is keyed by the analyzer kana and source: a changed analyzer (dictionary)
    // or another source does not match, and the entry is left out.
    // Keyed by the analyzer kana and source when it was settled. Most were settled with an
    // earlier analyzer (accent or dictionary), so readings are compared: a word whose analyzer
    // reading changed since also counts as Gemini's, which `keyed` tells apart.
    const keyed = SETTLED_SOURCES.some((candidate) =>
      files.has(path.basename(prosodySettledPath(base.g2p, candidate))),
    );
    if (!keyed) {
      unmatched += 1;
    }
    const baseWords = wordsOf(base.g2p.kana);
    const gemini = [...changedReadings(wordsOf(g2p.kana), baseWords)].filter(
      ([index, reading]) => !sameSpoken(reading, baseWords[index]?.reading ?? ""),
    );
    items.push({
      id: String(items.length),
      text: g2p.text,
      analyzed: base.g2p.kana,
      settled: g2p.kana,
      fixed: base.dictionaryWords.filter((w) => w.kind === "fixed").map((w) => w.index),
      gemini: Object.fromEntries(gemini),
      keyed,
    });
  });
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(SET, `${JSON.stringify(items, null, 2)}\n`);
  const changed = items.filter((item) => Object.keys(item.gemini).length > 0);
  console.log(
    `settled ${settled.length} (analyzer changed since for ${unmatched}), Gemini changed ${changed.length}`,
  );
  for (const item of changed) {
    const words = wordsOf(item.analyzed);
    console.log(
      `  #${item.id}${item.keyed ? "" : "*"} ${item.text}: ${Object.entries(item.gemini)
        .map(
          ([index, reading]) =>
            `${words[Number(index)]?.surface} ${words[Number(index)]?.reading}→${reading}`,
        )
        .join(", ")}`,
    );
  }
}

/** Every item Gemini changed, then the others, up to the limit. */
async function pick() {
  const items = JSON.parse(await fs.readFile(SET, "utf8")) as EvalItem[];
  const changed = items.filter((item) => Object.keys(item.gemini).length > 0);
  const same = items.filter((item) => Object.keys(item.gemini).length === 0);
  return [...changed, ...same].slice(0, limit);
}

function compare(item: EvalItem, readings: ReadonlyMap<number, string>) {
  const words = wordsOf(item.analyzed);
  const gemini = new Map(Object.entries(item.gemini).map(([k, v]) => [Number(k), v]));
  const indexes = [...new Set([...gemini.keys(), ...readings.keys()])].sort((a, b) => a - b);
  return indexes.map((index) => {
    const g = gemini.get(index);
    const n = readings.get(index);
    const agree = g !== undefined && n !== undefined ? sameSpoken(g, n) : false;
    return {
      index,
      surface: words[index]?.surface,
      analyzer: words[index]?.reading,
      gemini: g ?? null,
      aligner: n ?? null,
      verdict: agree
        ? "same"
        : g === undefined
          ? "aligner-only"
          : n === undefined
            ? "missed"
            : "differ",
    };
  });
}

async function writeReport(name: string, rows: unknown[]) {
  await fs.mkdir(OUT, { recursive: true });
  const file = path.join(OUT, `${name}-${new Date().toISOString().replaceAll(":", "-")}.json`);
  await fs.writeFile(file, `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`wrote ${file}`);
}

async function review() {
  const items = await pick();
  const rows = [];
  for (const chunk of chunkItems(items, 20)) {
    const reviews = await reviewReadings(
      serverEnv,
      chunk.map((item) => ({
        id: item.id,
        text: item.text,
        kana: item.analyzed,
        fixed: new Set(item.fixed),
      })),
    );
    for (const item of chunk) {
      const diff = compare(item, reviews.get(item.id) ?? new Map());
      rows.push({ id: item.id, text: item.text, words: diff });
      for (const word of diff) {
        console.log(
          `#${item.id} ${item.text} [${word.index}]${word.surface} ${word.analyzer}: gemini ${word.gemini ?? "-"}, luna ${word.aligner ?? "-"} (${word.verdict})`,
        );
      }
    }
  }
  await writeReport("review", rows);
}

/** The corrections as the readings the kana would take (heard where it matches correct). */
function applied(corrections: readonly ReadingCorrection[]) {
  return new Map(
    corrections.map((c) => [c.index, sameSpoken(c.heard, c.correct) ? c.heard : c.correct]),
  );
}

async function full() {
  const items = await pick();
  // The free S3 Pro endpoint alone (no Drama 3 fallback), paced under its 20 requests a minute.
  const adapter = fishSource(["fish-audio/s3-pro:free"], "s3-pro-v1");
  const targets = [];
  for (const item of items) {
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    const wav = await adapter.synthesize(serverEnv, {
      text: item.text,
      voice: source.voice,
      tag: source.tag,
    });
    targets.push({
      id: item.id,
      text: item.text,
      kana: item.analyzed,
      words: wordsOf(item.analyzed),
      fixed: new Set(item.fixed),
      wav,
    });
  }
  const gemini = await READING_CHECKERS.gemini.check(
    serverEnv,
    targets.map((target) => ({ ...target, expected: new Map() })),
  );
  const reviews = await READING_CHECKERS.aligner.review(serverEnv, targets);
  const aligner = await READING_CHECKERS.aligner.check(
    serverEnv,
    targets.flatMap((target) => {
      const expected = reviews.get(target.id);
      return expected ? [{ ...target, expected }] : [];
    }),
  );
  const rows = items.map((item) => {
    const g = gemini.get(item.id)?.corrections;
    const a = aligner.get(item.id)?.corrections;
    const misread = (corrections?: ReadingCorrection[]) =>
      corrections?.filter((c) => !sameSpoken(c.heard, c.correct)) ?? null;
    return {
      id: item.id,
      text: item.text,
      settledByGemini: item.gemini,
      gemini: g ?? null,
      aligner: a ?? null,
      kana: a ? compare(item, applied(a)) : null,
      geminiNow: g ? Object.fromEntries(applied(g)) : null,
      misread: { gemini: misread(g), aligner: misread(a) },
    };
  });
  for (const row of rows) {
    console.log(JSON.stringify(row));
  }
  await writeReport("full", rows);
}

const modes: Record<string, () => Promise<void>> = { prepare, review, full };
const run = mode ? modes[mode] : undefined;
if (!run) {
  console.error("usage: pnpm reading-check:eval <prepare|review|full> [--limit 25]");
  process.exit(1);
}
await run();
