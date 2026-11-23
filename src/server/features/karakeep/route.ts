import { Hono } from "hono";
import { toUrlKey } from "@/_shared/lib/url-key";
import { jsonError } from "@/server/_shared/http";
import { getServerEnv } from "@/server/core/env";
import {
  fetchKarakeepBookmarks,
  getKarakeepConfig,
  KarakeepError,
  toLinkBookmarks,
} from "./client";
import {
  karakeepBookmarksRequestSchema,
  karakeepBookmarksResponseSchema,
  karakeepStatusResponseSchema,
} from "./contract";
import { readOutroUsage } from "./outro-usage";

export const karakeepApp = new Hono()
  .get("/karakeep/status", (c) =>
    c.json(
      karakeepStatusResponseSchema.parse({ enabled: getKarakeepConfig(getServerEnv(c)) !== null }),
    ),
  )
  .post("/karakeep/bookmarks", async (c) => {
    const config = getKarakeepConfig(getServerEnv(c));
    if (!config) {
      return c.json({ error: "KARAKEEP_API_ADDR and KARAKEEP_API_KEY are not set" }, 400);
    }

    try {
      const { projectPath, cursor } = karakeepBookmarksRequestSchema.parse(await c.req.json());
      const [page, usage] = await Promise.all([
        fetchKarakeepBookmarks(config, cursor),
        readOutroUsage(projectPath),
      ]);
      return c.json(
        karakeepBookmarksResponseSchema.parse({
          bookmarks: toLinkBookmarks(page).map((bookmark) => ({
            ...bookmark,
            usedIn: usage.get(toUrlKey(bookmark.url)) ?? [],
          })),
          nextCursor: page.nextCursor,
        }),
      );
    } catch (error) {
      if (error instanceof KarakeepError) {
        return c.json({ error: error.message }, 502);
      }
      return jsonError(c, 500, error, "Failed to fetch Karakeep bookmarks");
    }
  });
