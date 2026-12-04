import { describe, expect, it } from "vitest";
import { limitConcurrency } from "../run-pool";

describe("limitConcurrency", () => {
  it("runs at most the limit at once, the rest in order, and frees a slot on failure", async () => {
    const limit = limitConcurrency(2);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const task = (id: number, fail = false) =>
      limit(async () => {
        started.push(id);
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        if (fail) {
          throw new Error(`task ${id}`);
        }
        return id;
      });

    const settled = await Promise.allSettled([task(1, true), task(2), task(3), task(4), task(5)]);

    expect(peak).toBe(2);
    expect(started).toEqual([1, 2, 3, 4, 5]);
    expect(settled.map((s) => s.status)).toEqual([
      "rejected",
      "fulfilled",
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
  });
});
