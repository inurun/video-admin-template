import type { OutroBlock } from "@/_schemas";
import { Bookmark } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogMain,
  DialogTitle,
  DialogTrigger,
} from "@/app/components/ui/dialog";
import { FieldError } from "@/app/components/ui/field";
import { cn } from "@/_shared/lib/utils";
import type { BookmarkStatus } from "./karakeep-dialog.lib";
import { useKarakeepDialog } from "./use-karakeep-dialog";

const savedAtFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function StatusMark({ status, usedIn }: { status: BookmarkStatus; usedIn: string[] }) {
  if (status === "in-page") {
    return (
      <span className="shrink-0 rounded bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground">
        In page
      </span>
    );
  }
  if (status === "used") {
    return (
      <span
        className="shrink-0 rounded bg-amber-500/15 px-1.5 text-xs whitespace-nowrap text-amber-600"
        title={usedIn.join("\n")}
      >
        Used {usedIn.at(-1)}
      </span>
    );
  }
  return null;
}

export function KarakeepDialog({ onAdd }: { onAdd: (blocks: OutroBlock[]) => void }) {
  const dialog = useKarakeepDialog(onAdd);
  const selectedCount = dialog.selectedIds.size;

  return (
    <Dialog open={dialog.open} onOpenChange={dialog.handleOpenChange}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" />}>
        <Bookmark />
        Karakeep
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-[min(92vw,720px)]">
        <DialogHeader>
          <DialogTitle>Karakeep</DialogTitle>
        </DialogHeader>
        <DialogMain className="grid min-h-0 gap-2 overflow-auto">
          {dialog.error ? <FieldError>{dialog.error}</FieldError> : null}
          <ul className="grid gap-1">
            {dialog.rows.map(({ bookmark, status }) => (
              <li key={bookmark.id}>
                <label
                  className={cn(
                    "flex gap-3 rounded-md border border-border p-2 text-sm",
                    status === "in-page" ? "opacity-50" : "cursor-pointer hover:bg-muted/50",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    disabled={status === "in-page"}
                    checked={dialog.selectedIds.has(bookmark.id)}
                    onChange={(event) => dialog.toggle(bookmark.id, event.target.checked)}
                  />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{bookmark.title || bookmark.url}</span>
                      <StatusMark status={status} usedIn={bookmark.usedIn} />
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {savedAtFormat.format(new Date(bookmark.createdAt))}
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">{bookmark.url}</span>
                    {bookmark.note ? (
                      <span className="line-clamp-2 text-xs whitespace-pre-wrap">
                        {bookmark.note}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {!dialog.loading && dialog.rows.length === 0 && !dialog.error ? (
            <p className="text-sm text-muted-foreground">No bookmarks</p>
          ) : null}
          {dialog.hasMore || dialog.loading ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={dialog.loading}
              onClick={dialog.loadMore}
            >
              {dialog.loading ? "Loading..." : "Load more"}
            </Button>
          ) : null}
        </DialogMain>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" disabled={dialog.adding} />}>
            Cancel
          </DialogClose>
          <Button
            type="button"
            disabled={selectedCount === 0 || dialog.adding}
            onClick={() => void dialog.add()}
          >
            {dialog.adding ? "Adding..." : `Add ${selectedCount}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
