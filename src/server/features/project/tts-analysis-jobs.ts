import {
  savedProjectSchema,
  type G2pItem,
  type ProsodyExtract,
  type SavedProject,
  type SavedTts,
} from "@/_schemas";
import {
  readSavedProject,
  readSavedProjectDocument,
  writeSavedProject,
} from "@/server/_shared/storage";
import type { ServerEnv } from "@/server/core/env";
import { AUDIO_PADDING_SECONDS } from "@/constants";
import { enqueueProjectMutation } from "./project-mutation-queue";
import {
  sanitizeSynthesisError,
  startSynthesisBatch,
  type SynthesisJob,
} from "./tts-synthesis-jobs";
import { buildG2pContext, type G2pTarget } from "@/server/features/tts/g2p-context";
import { generateG2pWithCache } from "@/server/features/tts/llm-g2p";
import { resolveTtsSynthesisSettings } from "@/server/features/tts/synthesis-settings";
import {
  createPreviousTtsComparisonInput,
  getTtsProvider,
} from "@/server/features/tts/providers/registry";
import { readCachedWav } from "@/server/features/tts/wav-cache";
import { stableStringify } from "@/server/_shared/stable-stringify";
import type { SpeechPipeline } from "@/video-host/contract";
import { getEffectiveReadText, getUsableG2p } from "@/server/features/tts/providers/comparison";
import { getSpeechPipeline, toSynthesisProsody } from "@/server/features/tts/speech-pipeline";
import { analyzeProsody, type ProsodyTarget } from "@/server/features/tts/prosody/pipeline";
import { prosodyContexts } from "@/server/features/tts/prosody/context";
import { prosodySourceFor } from "@/server/features/tts/prosody/source-config";
import { speechVoiceConfig } from "@/video/config";

const inFlightJobs = new Map<string, Promise<void>>();
const pendingBatches = new Set<Promise<void>>();

export type AnalysisJobTarget = {
  pageId: string;
  ttsId: string;
  analysisKey: string;
};

function jobKey(projectPath: string, analysisKey: string) {
  return `${projectPath}\0${analysisKey}`;
}

export function hasInFlightAnalysisJob(projectPath: string, analysisKey: string) {
  return inFlightJobs.has(jobKey(projectPath, analysisKey));
}

/**
 * The kana to save, and the reference prosody when the engine runs the prosody pipeline; or why
 * there is no kana (the item is saved as failed, and the next save tries it again).
 */
type AnalysisResult = { g2p: G2pItem; prosody?: ProsodyExtract } | { error: string };

type AnalyzeTarget = G2pTarget & { item: SavedTts };

function planTtsWav(
  serverEnv: ServerEnv,
  projectPath: string,
  item: SavedTts,
  result: Exclude<AnalysisResult, { error: string }>,
  presets: SavedProject["voicePresets"],
) {
  const provider = getTtsProvider(item.provider);
  const resolved = resolveTtsSynthesisSettings(item, presets);
  const prosody = toSynthesisProsody(item.provider, result.prosody);
  return provider.plan(serverEnv, {
    ...createPreviousTtsComparisonInput(resolved),
    g2p: result.g2p,
    projectPath,
    ...(prosody ? { prosody } : {}),
  } as never);
}

function collectAnalyzeTargets(
  project: SavedProject,
  requested: AnalysisJobTarget[],
): AnalyzeTarget[] {
  const pagesById = new Map(
    project.pages.filter((page) => page.type !== "transition").map((page) => [page.id, page]),
  );

  return requested.flatMap((request) => {
    const page = pagesById.get(request.pageId);
    const item = page?.tts.find((tts) => tts.id === request.ttsId);
    if (
      !item ||
      item.audio.status !== "analyzing" ||
      item.audio.analysisKey !== request.analysisKey
    ) {
      return [];
    }
    return [{ pageId: request.pageId, ttsId: item.id, item }];
  });
}

async function applyAnalysisResults(
  serverEnv: ServerEnv,
  projectPath: string,
  requested: AnalysisJobTarget[],
  resultByTtsId: Map<string, AnalysisResult>,
) {
  const project = await readSavedProject(projectPath);
  const requestedByTtsId = new Map(requested.map((target) => [target.ttsId, target]));
  const jobs: SynthesisJob[] = [];
  const affectedPageIds = new Set<string>();

  const pages: SavedProject["pages"] = [];
  for (const page of project.pages) {
    if (page.type === "transition") {
      pages.push(page);
      continue;
    }

    let changed = false;
    const tts: SavedTts[] = [];
    for (const item of page.tts) {
      const request = requestedByTtsId.get(item.id);
      const result = resultByTtsId.get(item.id);
      if (
        !request ||
        !result ||
        request.pageId !== page.id ||
        item.audio.status !== "analyzing" ||
        item.audio.analysisKey !== request.analysisKey
      ) {
        tts.push(item);
        continue;
      }

      changed = true;
      affectedPageIds.add(page.id);
      if ("error" in result) {
        tts.push({
          ...item,
          audio: {
            status: "failed",
            src: "",
            error: sanitizeSynthesisError(new Error(result.error)),
          },
        } as SavedTts);
        continue;
      }

      const { g2p } = result;
      const planned = planTtsWav(serverEnv, projectPath, item, result, project.voicePresets);
      const cached = await readCachedWav(planned.wav);

      if (cached) {
        tts.push({
          ...item,
          speech: { g2p },
          audio: {
            status: "ready",
            src: cached.audioSrc,
            durationSec: cached.durationSec + AUDIO_PADDING_SECONDS,
          },
        } as SavedTts);
        continue;
      }

      jobs.push({
        pageId: page.id,
        ttsId: item.id,
        wav: planned.wav,
        run: planned.run,
      });
      tts.push({
        ...item,
        speech: { g2p },
        audio: {
          status: "pending",
          src: planned.wav.audioSrc,
        },
      } as SavedTts);
    }

    pages.push(changed ? { ...page, tts } : page);
  }

  if (affectedPageIds.size === 0) {
    return;
  }

  const next = savedProjectSchema.parse({
    ...project,
    pages,
  });
  const { timeline } = await readSavedProjectDocument(projectPath);
  await writeSavedProject(projectPath, next, timeline);
  startSynthesisBatch(projectPath, jobs);
}

async function runAnalysisBatch(
  serverEnv: ServerEnv,
  projectPath: string,
  requested: AnalysisJobTarget[],
) {
  const project = await readSavedProject(projectPath);
  const targets = collectAnalyzeTargets(project, requested);
  if (targets.length === 0) {
    return;
  }

  const withPipeline = (pipeline: SpeechPipeline) =>
    targets.filter((target) => getSpeechPipeline(target.item.provider).pipeline === pipeline);
  // One pipeline failing fails its items; the other still goes on to synthesis.
  const runs = [
    { targets: withPipeline("llm-g2p"), run: runLlmG2p.bind(null, serverEnv, project) },
    {
      targets: withPipeline("prosody"),
      run: runProsody.bind(null, serverEnv, projectPath, project),
    },
  ];
  const settled = await Promise.allSettled(runs.map(({ targets, run }) => run(targets)));
  const results = new Map<string, AnalysisResult>();
  for (const [index, outcome] of settled.entries()) {
    if (outcome.status === "rejected") {
      console.error("[tts-analysis]", outcome.reason);
      const error =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      for (const { item } of runs[index]!.targets) {
        results.set(item.id, { error });
      }
      continue;
    }
    for (const [ttsId, result] of outcome.value) {
      results.set(ttsId, result);
    }
  }

  await enqueueProjectMutation(projectPath, () =>
    applyAnalysisResults(serverEnv, projectPath, requested, results),
  );
}

async function runLlmG2p(
  serverEnv: ServerEnv,
  project: SavedProject,
  targets: AnalyzeTarget[],
): Promise<Map<string, AnalysisResult>> {
  if (targets.length === 0) {
    return new Map();
  }
  const generated = await generateG2pWithCache(serverEnv, {
    mode: "page",
    pages: buildG2pContext(project.pages, targets),
  });
  return new Map([...generated].map(([ttsId, result]) => [ttsId, { g2p: result.g2p }]));
}

/**
 * Same read text, saved kana and reference TTS run once, with the context of the first one:
 * the context is not part of any cache key.
 */
async function runProsody(
  serverEnv: ServerEnv,
  projectPath: string,
  project: SavedProject,
  targets: AnalyzeTarget[],
): Promise<Map<string, AnalysisResult>> {
  if (targets.length === 0) {
    return new Map();
  }
  const contexts = prosodyContexts(
    project.pages,
    new Set(targets.map(({ item }) => item.id)),
    speechVoiceConfig.context,
  );
  const prosodyTargets = new Map<string, ProsodyTarget>();
  const keyByTtsId = new Map<string, string>();
  for (const { item } of targets) {
    const readText = getEffectiveReadText(item);
    const g2p = getUsableG2p(item.speech.g2p, readText);
    const source = prosodySourceFor(item);
    const key = stableStringify({ readText, kana: g2p?.kana ?? null, source });
    keyByTtsId.set(item.id, key);
    if (!prosodyTargets.has(key)) {
      const context = contexts.get(item.id);
      prosodyTargets.set(key, {
        readText,
        source,
        ...(g2p ? { g2p } : {}),
        ...(context ? { context } : {}),
      });
    }
  }
  const keys = [...prosodyTargets.keys()];
  const analyses = await analyzeProsody(serverEnv, [...prosodyTargets.values()]);
  const byKey = new Map(keys.map((key, index) => [key, analyses[index]!]));
  return new Map([...keyByTtsId].map(([ttsId, key]) => [ttsId, byKey.get(key)!] as const));
}

export function startAnalysisBatch(
  serverEnv: ServerEnv,
  projectPath: string,
  jobs: AnalysisJobTarget[],
) {
  const pending = jobs.filter((job) => !hasInFlightAnalysisJob(projectPath, job.analysisKey));
  if (pending.length === 0) {
    return;
  }

  const keys = pending.map((job) => jobKey(projectPath, job.analysisKey));
  const task = Promise.resolve()
    .then(() => runAnalysisBatch(serverEnv, projectPath, pending))
    .catch((error: unknown) => {
      console.error("[tts-analysis]", error);
    })
    .finally(() => {
      for (const key of keys) {
        if (inFlightJobs.get(key) === task) {
          inFlightJobs.delete(key);
        }
      }
    })
    .then(() => undefined);

  for (const key of keys) {
    inFlightJobs.set(key, task);
  }

  pendingBatches.add(task);
  void task.finally(() => {
    pendingBatches.delete(task);
  });
}

export async function flushAnalysisJobsForTests() {
  await Promise.all(pendingBatches);
}

export function resetAnalysisJobsForTests() {
  inFlightJobs.clear();
  pendingBatches.clear();
}
