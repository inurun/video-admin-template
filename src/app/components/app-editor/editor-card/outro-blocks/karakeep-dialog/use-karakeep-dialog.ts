import type { OutroBlock } from "@/_schemas";
import type { PageFormValues } from "@/app/features/page/model/page-form-schema";
import { useCallback, useMemo, useRef, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { toUrlKey } from "@/_shared/lib/url-key";
import { fetchKarakeepBookmarks, type KarakeepBookmark } from "@/app/features/karakeep";
import { fetchOgp } from "@/app/features/ogp";
import { useProjectRoute } from "@/app/features/project/context/project-route-context";
import {
  appendBookmarks,
  bookmarkStatus,
  selectedInSavedOrder,
  toOutroBlock,
} from "./karakeep-dialog.lib";

export function useKarakeepDialog(onAdd: (blocks: OutroBlock[]) => void) {
  const { projectPath } = useProjectRoute();
  const { control } = useFormContext<PageFormValues>();
  const pageBlocks = useWatch({ control, name: "meta.blocks" }) as OutroBlock[] | undefined;
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<KarakeepBookmark[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pageUrlKeys = useMemo(
    () => new Set((pageBlocks ?? []).map((block) => toUrlKey(block.url))),
    [pageBlocks],
  );

  const rows = useMemo(
    () =>
      bookmarks.map((bookmark) => ({ bookmark, status: bookmarkStatus(bookmark, pageUrlKeys) })),
    [bookmarks, pageUrlKeys],
  );

  const loadPage = useCallback(
    async (cursor?: string) => {
      if (!projectPath) {
        return;
      }
      const current = generation.current;
      setLoading(true);
      setError(null);
      try {
        const page = await fetchKarakeepBookmarks(projectPath, cursor);
        if (current !== generation.current) {
          return;
        }
        setBookmarks((listed) => appendBookmarks(cursor ? listed : [], page.bookmarks));
        setNextCursor(page.nextCursor);
      } catch (fetchError) {
        if (current === generation.current) {
          setError(fetchError instanceof Error ? fetchError.message : "Failed to load Karakeep");
        }
      } finally {
        if (current === generation.current) {
          setLoading(false);
        }
      }
    },
    [projectPath],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      generation.current += 1;
      setOpen(nextOpen);
      setBookmarks([]);
      setNextCursor(null);
      setSelectedIds(new Set());
      setError(null);
      setLoading(false);
      setAdding(false);
      if (nextOpen) {
        void loadPage();
      }
    },
    [loadPage],
  );

  const loadMore = useCallback(() => {
    if (nextCursor) {
      void loadPage(nextCursor);
    }
  }, [loadPage, nextCursor]);

  const toggle = useCallback((id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  const add = useCallback(async () => {
    const chosen = selectedInSavedOrder(bookmarks, selectedIds);
    if (chosen.length === 0) {
      return;
    }

    setAdding(true);
    const ogps = await Promise.all(
      chosen.map((bookmark) => fetchOgp(bookmark.url).catch(() => null)),
    );
    onAdd(chosen.map((bookmark, index) => toOutroBlock(bookmark, ogps[index] ?? null)));

    const failed = ogps.filter((ogp) => ogp === null).length;
    if (failed > 0) {
      toast.warning(`OGP failed for ${failed} of ${chosen.length}; added with the Karakeep title`);
    }
    handleOpenChange(false);
  }, [bookmarks, handleOpenChange, onAdd, selectedIds]);

  return {
    open,
    rows,
    selectedIds,
    hasMore: nextCursor !== null,
    loading,
    adding,
    error,
    handleOpenChange,
    loadMore,
    toggle,
    add,
  };
}
