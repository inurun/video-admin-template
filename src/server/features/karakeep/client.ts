import type { ServerEnv } from "@/server/core/env";
import {
  KARAKEEP_PAGE_SIZE,
  karakeepApiBookmarksSchema,
  type KarakeepApiBookmarks,
} from "./contract";

export type KarakeepConfig = { address: string; apiKey: string };

export class KarakeepError extends Error {}

export function getKarakeepConfig(serverEnv: ServerEnv): KarakeepConfig | null {
  const address = serverEnv.KARAKEEP_API_ADDR?.replace(/\/+$/u, "");
  const apiKey = serverEnv.KARAKEEP_API_KEY;
  return address && apiKey ? { address, apiKey } : null;
}

/** Newest first, one page of `KARAKEEP_PAGE_SIZE`. */
export async function fetchKarakeepBookmarks(config: KarakeepConfig, cursor?: string) {
  const url = new URL(`${config.address}/api/v1/bookmarks`);
  url.searchParams.set("limit", String(KARAKEEP_PAGE_SIZE));
  url.searchParams.set("sortOrder", "desc");
  url.searchParams.set("includeContent", "false");
  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }

  // A suspended Karakeep host can take a few seconds to wake.
  const response = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new KarakeepError(`Failed to fetch Karakeep bookmarks (${response.status})`);
  }

  return karakeepApiBookmarksSchema.parse(await response.json());
}

/** Link bookmarks only: notes and uploaded files have no URL to introduce. */
export function toLinkBookmarks(page: KarakeepApiBookmarks) {
  return page.bookmarks.flatMap((bookmark) => {
    const { url } = bookmark.content;
    if (bookmark.content.type !== "link" || !url) {
      return [];
    }

    return [
      {
        id: bookmark.id,
        url,
        title: bookmark.title || bookmark.content.title || "",
        note: bookmark.note ?? "",
        createdAt: bookmark.createdAt,
      },
    ];
  });
}
