import type { OpenRouterProfile } from "@/server/core/openrouter";

type ChunkedProfile = OpenRouterProfile & { chunkSize: number; concurrency: number };

/**
 * Listens to the reference audio and reports words read differently from the analyzer.
 * Utterances are checked `chunkSize` at a time in one request, like the LLM G2P chunks.
 */
export const LLM_READING_CHECK_PROFILE = {
  id: "gemini-3.8-flash-reading-check-v2",
  model: "google/gemini-3.8-flash",
  reasoningEffort: "low",
  timeoutMs: 180_000,
  maxTokens: 16_384,
  chunkSize: 12,
  concurrency: 3,
  retryLimit: 3,
} as const satisfies ChunkedProfile;

/** Reads every analyzer kana as text and names the words read wrong for their context. */
export const READING_REVIEW_PROFILE = {
  id: "gpt-6-luna-reading-review-v1",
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
  id: "gpt-6-luna-reading-judge-v1",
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

/**
 * Which reading check runs: `gemini` listens to the reference with Gemini; `aligner` has luna
 * review the kana as text and the aligner compare the reference with it.
 */
export const READING_CHECK: "gemini" | "aligner" = "gemini";
