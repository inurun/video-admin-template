import { api } from "@/app/lib/api-client";
import { parseApiJson } from "@/app/lib/fetch-json";
import type {
  KarakeepBookmark,
  KarakeepBookmarksResponse,
  KarakeepStatusResponse,
} from "@/server/features/karakeep/contract";

export type { KarakeepBookmark };

export const karakeepKeys = {
  status: () => ["karakeep", "status"] as const,
};

export async function fetchKarakeepStatus() {
  return parseApiJson<KarakeepStatusResponse>(await api.karakeep.status.$get());
}

export async function fetchKarakeepBookmarks(projectPath: string, cursor?: string) {
  return parseApiJson<KarakeepBookmarksResponse>(
    await api.karakeep.bookmarks.$post({ json: { projectPath, cursor } }),
  );
}
