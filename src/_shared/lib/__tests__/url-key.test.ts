import { describe, expect, it } from "vitest";
import { toUrlKey } from "../url-key";

describe("toUrlKey", () => {
  it("ignores fragments, tracking and position params", () => {
    expect(toUrlKey("https://www.nicovideo.jp/watch/sm1?ref=pc_top&from=30#comment")).toBe(
      "https://www.nicovideo.jp/watch/sm1",
    );
    expect(toUrlKey("https://example.com/a/?utm_source=x&utm_medium=y")).toBe(
      "https://example.com/a",
    );
  });

  it("keeps params that pick the page, in a stable order", () => {
    expect(toUrlKey("https://www.youtube.com/watch?v=abc&list=L")).toBe(
      toUrlKey("https://www.youtube.com/watch?list=L&v=abc"),
    );
    expect(toUrlKey("https://www.youtube.com/watch?v=abc")).not.toBe(
      toUrlKey("https://www.youtube.com/watch?v=def"),
    );
  });

  it("lowercases the host and keeps the root path", () => {
    expect(toUrlKey("https://Example.COM")).toBe("https://example.com/");
  });

  it("returns unparseable input trimmed", () => {
    expect(toUrlKey("  not a url ")).toBe("not a url");
  });
});
