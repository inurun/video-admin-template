import type { OpenRouterProfile } from "@/server/core/openrouter";

export const LLM_AVATAR_PROFILE = {
  id: "gemini-3.8-flash-low-v1",
  model: "google/gemini-3.8-flash",
  reasoningEffort: "low",
  timeoutMs: 60_000,
  maxTokens: 4_096,
  retryLimit: 3,
  /** Past examples per avatar × field × label. */
  examplesPerLabel: 1,
} as const satisfies OpenRouterProfile & { examplesPerLabel: number };

export type AvatarExpressionProfile = OpenRouterProfile & { examplesPerLabel: number };
