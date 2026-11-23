import { describe, expect, it } from "vitest";
import { getKarakeepConfig, toLinkBookmarks } from "../client";
import { toOutroUsage } from "../outro-usage";

describe("getKarakeepConfig", () => {
  it("needs both the address and the key", () => {
    expect(getKarakeepConfig({ KARAKEEP_API_ADDR: "https://k.example/" })).toBeNull();
    expect(getKarakeepConfig({ KARAKEEP_API_KEY: "key" })).toBeNull();
    expect(
      getKarakeepConfig({ KARAKEEP_API_ADDR: "https://k.example/", KARAKEEP_API_KEY: "key" }),
    ).toEqual({ address: "https://k.example", apiKey: "key" });
  });
});

describe("toLinkBookmarks", () => {
  it("keeps link bookmarks, falling back to the crawled title and an empty note", () => {
    expect(
      toLinkBookmarks({
        nextCursor: null,
        bookmarks: [
          {
            id: "a",
            createdAt: "2026-11-22T10:00:00.000Z",
            title: null,
            note: null,
            content: { type: "link", url: "https://example.com/a", title: "Crawled" },
          },
          {
            id: "b",
            createdAt: "2026-11-22T11:00:00.000Z",
            title: "Mine",
            note: "good",
            content: { type: "link", url: "https://example.com/b", title: "Crawled" },
          },
          { id: "c", createdAt: "2026-11-22T12:00:00.000Z", content: { type: "text" } },
        ],
      }),
    ).toEqual([
      {
        id: "a",
        url: "https://example.com/a",
        title: "Crawled",
        note: "",
        createdAt: "2026-11-22T10:00:00.000Z",
      },
      {
        id: "b",
        url: "https://example.com/b",
        title: "Mine",
        note: "good",
        createdAt: "2026-11-22T11:00:00.000Z",
      },
    ]);
  });
});

describe("toOutroUsage", () => {
  const outro = (...urls: string[]) => ({
    type: "outro" as const,
    meta: { tags: [], blocks: urls.map((url) => ({ url })) },
  });

  it("maps each outro URL key to the projects that use it", () => {
    const usage = toOutroUsage([
      { path: "2026-11-20", project: { pages: [outro("https://a.example/x?ref=top")] } },
      {
        path: "2026-11-21",
        project: { pages: [outro("https://a.example/x", "https://a.example/x#c")] },
      },
    ] as never);

    expect(usage.get("https://a.example/x")).toEqual(["2026-11-20", "2026-11-21"]);
  });
});
