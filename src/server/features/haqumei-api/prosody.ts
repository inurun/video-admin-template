import { prosodyExtractSchema, type G2pItem, type ProsodyExtract } from "@/_schemas";
import type { ServerEnv } from "@/server/core/env";
import { limitConcurrency } from "@/server/_shared/run-pool";
import { toG2pItem } from "@/server/features/tts/g2p-item";
import type { components } from "@/server/generated/haqumei-api/schema";
import { getHaqumeiApiClient, unwrapHaqumeiData } from "./client";
import { HAQUMEI_SCHEMA_VERSION } from "./limits";

/** How far the reference reads one kana word differently from it (see haqumei-api docs). */
export type ProsodyWordCheck = components["schemas"]["ProsodyWordCheck"];

export type CheckedProsodyExtract = { prosody: ProsodyExtract; words: ProsodyWordCheck[] };

/**
 * Aligner calls (extract, score) on haqumei-api (the mini PC) at once, across every batch.
 * Measured: 20 at once only queue there (about 3 a second either way), no errors.
 */
const limitAligner = limitConcurrency(20);

function assertSchemaVersion(version: string, endpoint: string) {
  if (version !== HAQUMEI_SCHEMA_VERSION) {
    throw new Error(`haqumei-api prosody ${endpoint} returned schema_version ${version}`);
  }
}

/**
 * Aligns the reference WAV to the kana's moras and returns their timing and log F0, with how far
 * each kana word is from what the reference reads.
 */
export async function extractCheckedProsody(
  serverEnv: ServerEnv,
  item: G2pItem,
  wav: Buffer,
): Promise<CheckedProsodyExtract> {
  const data = await limitAligner(async () =>
    unwrapHaqumeiData(
      await getHaqumeiApiClient(serverEnv).POST("/v1/prosody/extract", {
        body: {
          schema_version: HAQUMEI_SCHEMA_VERSION,
          item: toG2pItem(item),
          audio: { wav_base64: wav.toString("base64") },
        },
      }),
    ),
  );
  assertSchemaVersion(data.schema_version, "extract");
  return { prosody: prosodyExtractSchema.parse(data), words: data.words };
}

/** Aligns the reference WAV to the kana's moras and returns their timing and log F0. */
export async function extractProsody(
  serverEnv: ServerEnv,
  item: G2pItem,
  wav: Buffer,
): Promise<ProsodyExtract> {
  return (await extractCheckedProsody(serverEnv, item, wav)).prosody;
}

/** Readings to try for one kana word (by word index). */
export type ReadingCandidates = { index: number; readings: string[] };

/**
 * The word's GOP under each reading, in the order given: lower fits the audio better; `null`
 * when the reading cannot be aligned to it.
 */
export async function scoreReadings(
  serverEnv: ServerEnv,
  item: G2pItem,
  wav: Buffer,
  candidates: readonly ReadingCandidates[],
): Promise<(number | null)[][]> {
  const data = await limitAligner(async () =>
    unwrapHaqumeiData(
      await getHaqumeiApiClient(serverEnv).POST("/v1/prosody/score", {
        body: {
          schema_version: HAQUMEI_SCHEMA_VERSION,
          item: toG2pItem(item),
          audio: { wav_base64: wav.toString("base64") },
          candidates: [...candidates],
        },
      }),
    ),
  );
  assertSchemaVersion(data.schema_version, "score");
  return data.candidates.map((candidate) => candidate.gop.map((gop) => gop ?? null));
}
