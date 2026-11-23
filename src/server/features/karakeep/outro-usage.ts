import type { SavedProject } from "@/_schemas";
import { toUrlKey } from "@/_shared/lib/url-key";
import { listSavedProjects, readSavedProjectFile } from "@/server/_shared/storage";

type ProjectOutro = { path: string; project: Pick<SavedProject, "pages"> };

/** URL key → paths of the projects whose outro has it. */
export function toOutroUsage(projects: ProjectOutro[]) {
  const usage = new Map<string, string[]>();
  for (const { path, project } of projects) {
    for (const page of project.pages) {
      if (page.type !== "outro") {
        continue;
      }
      for (const block of page.meta.blocks) {
        const key = toUrlKey(block.url);
        const paths = usage.get(key) ?? [];
        if (!paths.includes(path)) {
          usage.set(key, [...paths, path]);
        }
      }
    }
  }
  return usage;
}

/** Outro usage across every saved project except `excludePath`. */
export async function readOutroUsage(excludePath: string) {
  const summaries = await listSavedProjects();
  const projects = await Promise.all(
    summaries
      .filter((summary) => summary.path !== excludePath)
      .map(async (summary) => ({
        path: summary.path,
        project: await readSavedProjectFile(summary.path),
      })),
  );
  return toOutroUsage(projects);
}
