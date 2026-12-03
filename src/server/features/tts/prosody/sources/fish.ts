import { phonemeSpell } from "../spelling/fish-phonemes";
import { openRouterSpeech, taggedText } from "./openrouter-speech";
import type { ProsodySourceAdapter } from "./types";

/**
 * Fish Audio through OpenRouter. Words are respelled as Fish phoneme tags with the pitch of each
 * mora. No previous / next text, no seed. `response_format: "pcm"` is 44.1 kHz mono s16le.
 * Fish Official voices: Hina `bf5634e34ee5489991fe687ad0d202c5`, Shiori
 * `5da7f24e9e274f91b2b677669c818ce9`.
 */
const fishSource = (model: string, version: string): ProsodySourceAdapter => {
  const profile = { sampleRate: 44_100, timeoutMs: 120_000, retryLimit: 3 } as const;
  return {
    version,
    takesContext: false,
    spell: phonemeSpell,
    synthesize: (serverEnv, { text, voice, tag }) =>
      openRouterSpeech(serverEnv, profile, { model, input: taggedText(text, tag), voice }),
  };
};

/** Drama 3: $10 / M UTF-8 bytes until 2026-12-14, then $50. */
export const drama3Source = fishSource("fish-audio/drama-3", "drama3-v1");

/**
 * S3 Pro: $15 / M UTF-8 bytes on Fish. OpenRouter lists only the free endpoint (rate limited) so
 * far; the paid `fish-audio/s3-pro` is the same model, so swapping to it keeps the version.
 */
export const s3ProSource = fishSource("fish-audio/s3-pro:free", "s3-pro-v1");
