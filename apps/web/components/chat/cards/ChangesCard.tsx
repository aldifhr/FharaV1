
import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { FileDiff } from "lucide-react";
import { api } from "../../../../api/functions/_generated/api";
import type { ChangesCardData } from "@/api/functions/cardTypes";
import DiffCard from "../../DiffCard";
import { CARD_SURFACE, MUTED } from "./primitives";
import { useUiPref } from "@/lib/uiPrefs";
import { requestOpenChanges } from "@/lib/changesView";
import { useRouter } from "@/lib/spaRouter";
import { threadPath } from "@/lib/threadTree";
import { useOptionalWorkspace } from "@/app/WorkspaceContext";

/** Files beyond this start collapsed so a big change set stays scannable. */
const EXPANDED_FILES = 3;

/**
 * "Changed N files +x −y": the summary comes from the card; the diffs are
 * read live from the task's stored file changes (never copied into chat).
 */
export default function ChangesCard({ data }: { data: ChangesCardData }) {
  const changes = useQuery(api.fileChanges.listByTask, data.taskId ? { taskId: data.taskId as any } : "skip");
  const files = Array.isArray(data.files) ? data.files : [];
  const byPath = useMemo(() => {
    const map = new Map<string, any>();
    for (const change of changes ?? []) {
      if (data.subtaskKey && change.subtaskKey && change.subtaskKey !== data.subtaskKey) continue;
      // Latest row per path wins (a fix round may restage a file).
      const prior = map.get(change.filePath);
      if (!prior || (prior._creationTime ?? 0) < (change._creationTime ?? 0)) map.set(change.filePath, change);
    }
    return map;
  }, [changes, data.subtaskKey]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Settings → Diffs & pull requests: collapsed by default when turned off.
  const [diffExpanded] = useUiPref("diffExpanded");
  // "Open changes": the task's thread, where its Changes tab shows the diff
  // (inside a project only).
  const workspace = useOptionalWorkspace();
  const router = useRouter();
  const openChanges =
    workspace && data.taskId
      ? () => {
          requestOpenChanges(String(data.taskId));
          router.push(threadPath(workspace.projectId, { taskId: String(data.taskId), conversationId: null }));
        }
      : null;

  return (
    <div className={CARD_SURFACE}>
      <div className="flex items-center gap-2.5 px-4 py-3">
        <FileDiff size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[14px] font-semibold text-ink">
          Changed {files.length} {files.length === 1 ? "file" : "files"}
        </p>
        <span className="flex shrink-0 gap-1.5 tabular-nums text-[12px] font-semibold">
          <span className="text-ok">+{data.additions ?? 0}</span>
          <span className="text-danger">−{data.deletions ?? 0}</span>
        </span>
        {openChanges && (
          <button
            type="button"
            onClick={openChanges}
            className="shrink-0 rounded-md px-2 py-1 text-[12.5px] font-medium text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
          >
            Open changes
          </button>
        )}
      </div>
      {files.map((file, index) => {
        const change = byPath.get(file.path);
        const expanded = open[file.path] ?? (diffExpanded && index < EXPANDED_FILES);
        if (!change) {
          return (
            <div key={file.path} className="flex items-center gap-2 border-t border-line px-4 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-2">{file.path}</span>
              <span className={`text-[11px] ${MUTED}`}>{changes === undefined ? "loading diff…" : "diff no longer stored"}</span>
            </div>
          );
        }
        return (
          <DiffCard
            key={file.path}
            variant="flush"
            forceUnified
            filePath={file.path}
            diff={change.diff ?? ""}
            changeType={file.changeType}
            expanded={expanded}
            onExpandedChange={(value) => setOpen((prev) => ({ ...prev, [file.path]: value }))}
          />
        );
      })}
    </div>
  );
}
