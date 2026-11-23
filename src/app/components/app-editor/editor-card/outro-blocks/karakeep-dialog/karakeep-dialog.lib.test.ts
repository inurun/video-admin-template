import { describe, expect, it } from "vitest";
import type { KarakeepBookmark } from "@/app/features/karakeep";
import {
  appendBookmarks,
  bookmarkStatus,
  selectedInSavedOrder,
  toOutroBlock,
} from "./karakeep-dialog.lib";

const bookmark = (id: string, partial: Partial<KarakeepBookmark> = {}): KarakeepBookmark => ({
  id,
  url: `https://example.com/${id}`,
  title: `Title ${id}`,
  note: "",
  createdAt: "2026-11-22T00:00:00.000Z",
  usedIn: [],
  ...partial,
});

describe("bookmarkStatus", () => {
  it("prefers in-page over used", () => {
    const used = bookmark("a", { usedIn: ["2026-11-20"] });
    expect(bookmarkStatus(used, new Set(["https://example.com/a"]))).toBe("in-page");
    expect(bookmarkStatus(used, new Set())).toBe("used");
    expect(bookmarkStatus(bookmark("b"), new Set())).toBe("new");
  });

  it("matches page URLs by key", () => {
    const withRef = bookmark("a", { url: "https://example.com/a?ref=top" });
    expect(bookmarkStatus(withRef, new Set(["https://example.com/a"]))).toBe("in-page");
  });
});

describe("appendBookmarks", () => {
  it("skips bookmarks already listed", () => {
    const listed = [bookmark("a"), bookmark("b")];
    expect(appendBookmarks(listed, [bookmark("b"), bookmark("c")]).map((b) => b.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("selectedInSavedOrder", () => {
  it("returns the selection oldest first", () => {
    const bookmarks = [
      bookmark("new", { createdAt: "2026-11-22T12:00:00.000Z" }),
      bookmark("skip", { createdAt: "2026-11-22T11:00:00.000Z" }),
      bookmark("old", { createdAt: "2026-11-22T10:00:00.000Z" }),
    ];
    expect(selectedInSavedOrder(bookmarks, new Set(["new", "old"])).map((item) => item.id)).toEqual(
      ["old", "new"],
    );
  });
});

describe("toOutroBlock", () => {
  it("fills from the OGP and takes the note as the impression", () => {
    const block = toOutroBlock(bookmark("a", { note: "good" }), {
      url: "https://example.com/canonical",
      title: "OGP title",
      description: "desc",
      image: "https://example.com/image.png",
      logo: null,
      favicon: null,
      author: "",
      date: "",
      publisher: "Example",
      lang: "",
      audio: null,
      video: null,
      iframe: "",
      feed: "",
    });
    expect(block).toMatchObject({
      url: "https://example.com/canonical",
      title: "OGP title",
      publisher: "Example",
      impression: "good",
    });
  });

  it("falls back to the bookmark when the OGP fetch failed", () => {
    expect(toOutroBlock(bookmark("a", { note: "n" }), null)).toMatchObject({
      url: "https://example.com/a",
      title: "Title a",
      description: "",
      impression: "n",
    });
  });
});
