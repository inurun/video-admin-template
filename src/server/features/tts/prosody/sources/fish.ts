import { phonemeSpell } from "../spelling/fish-phonemes";
import { openRouterSpeech, taggedText } from "./openrouter-speech";
import type { ProsodySourceAdapter } from "./types";

const FISH_PROFILE = { sampleRate: 44_100, timeoutMs: 120_000, retryLimit: 3 } as const;

/**
 * Fish Audio through OpenRouter. Words are respelled as Fish phoneme tags with the pitch of each
 * mora. No previous / next text, no seed. `response_format: "pcm"` is 44.1 kHz mono s16le.
 * Fish Official voices: Hina `bf5634e34ee5489991fe687ad0d202c5`, Shiori
 * `5da7f24e9e274f91b2b677669c818ce9`.
 *
 * `models` are tried in order with the same request: every Fish model takes the same voice ids,
 * phoneme tags and format. A model with a next one is asked once (no retry wait) and its error
 * moves on; the last one retries as usual. The audio is kept under `version` whichever model read it.
 */
export const fishSource = (
  models: readonly [string, ...string[]],
  version: string,
): ProsodySourceAdapter => ({
  version,
  takesContext: false,
  spell: phonemeSpell,
  synthesize: async (serverEnv, { text, voice, tag }) => {
    const input = taggedText(text, tag);
    for (const [index, model] of models.entries()) {
      const last = index === models.length - 1;
      const profile = last ? FISH_PROFILE : { ...FISH_PROFILE, retryLimit: 0 };
      try {
        return await openRouterSpeech(serverEnv, profile, { model, input, voice });
      } catch (error) {
        if (last) {
          throw error;
        }
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[prosody] ${model} failed (${reason}); trying ${models[index + 1]}`);
      }
    }
    throw new Error("unreachable");
  },
});

/** Drama 3: $10 / M UTF-8 bytes until 2026-12-14, then $50. */
export const drama3Source = fishSource(["fish-audio/drama-3"], "drama3-v1");

/**
 * S3 Pro: $15 / M UTF-8 bytes on Fish. OpenRouter lists only the free endpoint (20 requests a
 * minute) so far; past it, Drama 3 reads the line (billed). The paid `fish-audio/s3-pro` is the
 * same model, so swapping to it keeps the version.
 */
export const s3ProSource = fishSource(
  ["fish-audio/s3-pro:free", "fish-audio/drama-3"],
  "s3-pro-v1",
);
