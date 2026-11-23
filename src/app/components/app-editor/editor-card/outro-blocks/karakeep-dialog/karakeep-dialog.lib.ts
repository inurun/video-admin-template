import type { OgpMetadata, OutroBlock } from "@/_schemas";
import { toUrlKey } from "@/_shared/lib/url-key";
import type { KarakeepBookmark } from "@/app/features/karakeep";
import { createBlankOutroBlock } from "@/app/features/page/lib/outro-block";

/** `in-page`: already a block of this outro. `used`: in another project's outro. */
export type BookmarkStatus = "new" | "used" | "in-page";

export function bookmarkStatus(
  bookmark: KarakeepBookmark,
  pageUrlKeys: ReadonlySet<string>,
): BookmarkStatus {
  if (pageUrlKeys.has(toUrlKey(bookmark.url))) {
    return "in-page";
  }
  return bookmark.usedIn.length > 0 ? "used" : "new";
}

/** Appends a page, skipping bookmarks already listed. */
export function appendBookmarks(listed: KarakeepBookmark[], page: KarakeepBookmark[]) {
  const ids = new Set(listed.map((bookmark) => bookmark.id));
  return [...listed, ...page.filter((bookmark) => !ids.has(bookmark.id))];
}

/** The chosen bookmarks in the order they were saved (oldest first). */
export function selectedInSavedOrder(
  bookmarks: KarakeepBookmark[],
  selectedIds: ReadonlySet<string>,
) {
  return bookmarks
    .filter((bookmark) => selectedIds.has(bookmark.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The OGP fills the card; the bookmark's note becomes the impression. */
export function toOutroBlock(bookmark: KarakeepBookmark, ogp: OgpMetadata | null): OutroBlock {
  return createBlankOutroBlock({
    ...ogp,
    url: ogp?.url || bookmark.url,
    title: ogp?.title || bookmark.title,
    impression: bookmark.note,
  });
}
