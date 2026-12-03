import type { ProsodySourceId } from "@/video-host/contract";
import { elevenV4TurboSource } from "./eleven";
import { drama3Source, s3ProSource } from "./fish";
import type { ProsodySourceAdapter } from "./types";

export const prosodySources = {
  "eleven-v4-turbo": elevenV4TurboSource,
  "drama-3": drama3Source,
  "s3-pro": s3ProSource,
} satisfies Record<ProsodySourceId, ProsodySourceAdapter>;

export function getProsodySourceAdapter(id: ProsodySourceId): ProsodySourceAdapter {
  return prosodySources[id];
}
