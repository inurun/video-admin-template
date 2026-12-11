import { describe, expect, it } from "vitest";
import {
  BGM_TRACK_ID,
  SEQUENCE_TRACK_ID,
  type SavedSequenceItem,
  type SavedTimeline,
} from "@/_schemas";
import {
  TIMELINE_MIN_PIXELS_PER_SECOND,
  buildTimelineLanes,
  frameToX,
  getTimelinePixelsPerSecond,
  stepFrame,
  xToFrame,
} from "../timeline-view.lib";

describe("timeline view", () => {
  it("builds one page lane per track, leaving out nested clips and BGM plays", () => {
    const timeline: SavedTimeline = {
      durationSec: 5,
      tracks: [
        {
          id: SEQUENCE_TRACK_ID,
          clips: [
            {
              id: "page-1",
              startSec: 0,
              durationSec: 5,
              clips: [{ id: "tts-1", startSec: 1, durationSec: 2, clips: [] }],
            },
          ],
        },
        {
          id: BGM_TRACK_ID,
          clips: [
            {
              id: "bgm-0",
              startSec: 0,
              durationSec: 5,
              clips: [{ id: "bgm-0-0", startSec: 0, durationSec: 5, clips: [] }],
            },
          ],
        },
      ],
    };
    const itemsById: Record<string, SavedSequenceItem> = {
      "page-1": {
        id: "page-1",
        title: "Page 1",
        type: "main",
        meta: { tags: [] },
        padBeforeSec: 0,
        padAfterSec: 0,
        richText: "<p>Hello</p>",
        tts: [
          {
            id: "tts-1",
            provider: "voisona",
            text: "Hello",
            voiceName: "voice",
            padBeforeSec: 0,
            padAfterSec: 0,
            volume: 1,
            audio: { status: "ready", src: "/tts/hello.wav", durationSec: 2 },
            speech: {},
          },
        ],
      },
    };

    const lanes = buildTimelineLanes(timeline, itemsById);
    expect(lanes.map((lane) => ({ id: lane.id, label: lane.label }))).toEqual([
      { id: "sequence:root", label: "sequence" },
    ]);
    expect(lanes[0]?.clips).toEqual([
      {
        id: "page-1",
        startSec: 0,
        durationSec: 5,
        label: "Page 1",
        kind: "page",
        pageType: "main",
      },
    ]);
  });

  it("maps frames across the content width", () => {
    expect(frameToX(0, 100, 11)).toBe(0);
    expect(frameToX(10, 100, 11)).toBe(100);
    expect(xToFrame(50, 100, 11)).toBe(5);
    expect(xToFrame(-10, 100, 11)).toBe(0);
    expect(xToFrame(1000, 100, 11)).toBe(10);
  });

  it("steps one frame and clamps to the duration", () => {
    expect(stepFrame(5, 1, 11)).toBe(6);
    expect(stepFrame(5, -1, 11)).toBe(4);
    expect(stepFrame(0, -1, 11)).toBe(0);
    expect(stepFrame(10, 1, 11)).toBe(10);
  });

  it("keeps a minimum pixels-per-second when the viewport is narrow", () => {
    expect(getTimelinePixelsPerSecond(10, 100)).toBe(TIMELINE_MIN_PIXELS_PER_SECOND);
    expect(getTimelinePixelsPerSecond(10, 400)).toBe(40);
  });
});
