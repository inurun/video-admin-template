import {
  BGM_TRACK_ID,
  type PageType,
  type SavedSequenceItem,
  type SavedTimeline,
  type SavedTimelineClip,
} from "@/_schemas";
import { PAGE_TYPE_THUMBNAIL_GRADIENT } from "@/app/components/app-editor/editor-card/page-list/page-list.lib";
import { clampFrame } from "@/app/components/app-editor/preview-card/preview-card.lib";

export const TIMELINE_TRACK_LABEL_WIDTH_PX = 88;
export const TIMELINE_MIN_PIXELS_PER_SECOND = 24;
export const TIMELINE_LANE_HEIGHT_PX = 28;

export type TimelineLaneClipKind = "page" | "transition";

export type TimelineLaneClip = {
  id: string;
  startSec: number;
  durationSec: number;
  label: string;
  kind: TimelineLaneClipKind;
  pageType?: PageType;
};

export type TimelineLane = {
  id: string;
  label: string;
  clips: TimelineLaneClip[];
};

function toLaneClip(
  clip: SavedTimelineClip,
  itemsById: Record<string, SavedSequenceItem>,
): TimelineLaneClip {
  const base = { id: clip.id, startSec: clip.startSec, durationSec: clip.durationSec };
  const item = itemsById[clip.id];
  if (!item) {
    return { ...base, label: clip.id, kind: "page" };
  }
  if (item.type === "transition") {
    return { ...base, label: item.variant, kind: "transition" };
  }
  const title = item.title.trim();
  return { ...base, label: title === "" ? item.type : title, kind: "page", pageType: item.type };
}

export function buildTimelineLanes(
  timeline: SavedTimeline,
  itemsById: Record<string, SavedSequenceItem>,
): TimelineLane[] {
  // BGM plays are audio-manifest input, not something the editor timeline shows.
  return timeline.tracks
    .filter((track) => track.id !== BGM_TRACK_ID)
    .map((track) => ({
      id: `${track.id}:root`,
      label: track.id,
      clips: track.clips.map((clip) => toLaneClip(clip, itemsById)),
    }));
}

export function getTimelinePixelsPerSecond(durationSec: number, viewportWidth: number) {
  const duration = Math.max(durationSec, 0.001);
  return Math.max(TIMELINE_MIN_PIXELS_PER_SECOND, viewportWidth / duration);
}

export function getTimelineContentWidth(durationSec: number, pixelsPerSecond: number) {
  return Math.max(durationSec, 0.001) * pixelsPerSecond;
}

export function frameToX(frame: number, contentWidth: number, durationInFrames: number) {
  const maxFrame = Math.max(0, durationInFrames - 1);
  if (maxFrame === 0 || contentWidth <= 0) {
    return 0;
  }
  return (clampFrame(frame, durationInFrames) / maxFrame) * contentWidth;
}

export function xToFrame(x: number, contentWidth: number, durationInFrames: number) {
  if (contentWidth <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, x / contentWidth));
  return clampFrame(Math.round(ratio * Math.max(0, durationInFrames - 1)), durationInFrames);
}

export function stepFrame(frame: number, delta: number, durationInFrames: number) {
  return clampFrame(frame + delta, durationInFrames);
}

export function getRulerStepSec(pixelsPerSecond: number) {
  if (pixelsPerSecond >= 80) {
    return 0.5;
  }
  if (pixelsPerSecond >= 40) {
    return 1;
  }
  if (pixelsPerSecond >= 20) {
    return 2;
  }
  return 5;
}

export function getRulerTicks(durationSec: number, pixelsPerSecond: number) {
  const stepSec = getRulerStepSec(pixelsPerSecond);
  const ticks: { sec: number; x: number }[] = [];
  const endSec = Math.max(durationSec, 0);
  for (let sec = 0; sec <= endSec + 1e-9; sec += stepSec) {
    ticks.push({ sec, x: sec * pixelsPerSecond });
  }
  return ticks;
}

export function getClipBarStyle(clip: TimelineLaneClip, pixelsPerSecond: number) {
  return {
    left: clip.startSec * pixelsPerSecond,
    width: Math.max(2, clip.durationSec * pixelsPerSecond),
  };
}

export function getClipBarClassName(clip: TimelineLaneClip) {
  if (clip.kind === "transition") {
    return "bg-muted-foreground/40";
  }
  return "bg-slate-600";
}

export function getClipBarBackground(clip: TimelineLaneClip) {
  if (clip.kind === "page" && clip.pageType) {
    return PAGE_TYPE_THUMBNAIL_GRADIENT[clip.pageType];
  }
  return undefined;
}
