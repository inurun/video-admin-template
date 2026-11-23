import { z } from "zod";

export const KARAKEEP_PAGE_SIZE = 50;

export const karakeepBookmarksRequestSchema = z.object({
  /** The project being edited; its own outro blocks don't count as "used". */
  projectPath: z.string().min(1),
  cursor: z.string().min(1).optional(),
});

/** The part of Karakeep's `GET /api/v1/bookmarks` response this feature reads. */
export const karakeepApiBookmarksSchema = z.object({
  bookmarks: z.array(
    z.object({
      id: z.string(),
      createdAt: z.string(),
      title: z.string().nullish(),
      note: z.string().nullish(),
      content: z.object({
        type: z.string(),
        url: z.string().optional(),
        title: z.string().nullish(),
      }),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const karakeepBookmarkSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  note: z.string(),
  createdAt: z.string(),
  /** Other projects whose outro already has this URL. */
  usedIn: z.array(z.string()),
});

export const karakeepBookmarksResponseSchema = z.object({
  bookmarks: z.array(karakeepBookmarkSchema),
  nextCursor: z.string().nullable(),
});

export const karakeepStatusResponseSchema = z.object({
  enabled: z.boolean(),
});

export type KarakeepApiBookmarks = z.infer<typeof karakeepApiBookmarksSchema>;
export type KarakeepBookmark = z.infer<typeof karakeepBookmarkSchema>;
export type KarakeepBookmarksResponse = z.infer<typeof karakeepBookmarksResponseSchema>;
export type KarakeepStatusResponse = z.infer<typeof karakeepStatusResponseSchema>;
