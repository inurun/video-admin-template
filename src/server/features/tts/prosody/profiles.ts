import type { OpenRouterProfile } from "@/server/core/openrouter";

type ChunkedProfile = OpenRouterProfile & { chunkSize: number; concurrency: number };

/** Reads every analyzer kana as text and names the words read wrong for their context. */
export const READING_REVIEW_PROFILE = {
  id: "gpt-6-luna-reading-review-v2",
  model: "openai/gpt-6-luna",
  reasoningEffort: "medium",
  timeoutMs: 180_000,
  maxTokens: 16_384,
  chunkSize: 20,
  concurrency: 3,
  retryLimit: 3,
} as const satisfies ChunkedProfile;

/**
 * For the words the aligner hears differently from the reviewed kana: the readings the word can
 * have, and the one this context takes.
 */
export const READING_JUDGE_PROFILE = {
  id: "gpt-6-luna-reading-judge-v2",
  model: "openai/gpt-6-luna",
  reasoningEffort: "low",
  timeoutMs: 180_000,
  maxTokens: 16_384,
  chunkSize: 20,
  concurrency: 3,
  retryLimit: 3,
} as const satisfies ChunkedProfile;

/**
 * When the aligner takes a word as read differently from the kana
 * (`experiments/reading-check` in haqumei-api): `gop >= gop`, or `edit >= edit` with
 * `gop >= editGop`. Among candidate readings the kana's own keeps the word unless another fits
 * the audio by more than `margin` (nats).
 */
export const ALIGNER_SUSPECT = { gop: 8, edit: 2, editGop: 2, margin: 1 } as const;
