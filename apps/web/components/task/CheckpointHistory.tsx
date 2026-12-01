/**
 * Phase 1 of plan 038 (T3 Code parity): the checkpoint surface of a task
 * thread. Fhara already captures hidden-ref checkpoints and exposes restore
 * and diff actions; this component makes them reachable from the durable
 * thread instead of leaving them backend-only.
 *
 * Restoring rewrites the worktree, so every action asks for confirmation and
 * reports the backend result. It never bypasses an active-task or pushed-branch
 * refusal.
 */
import { useState } from "react";
import { useAction, useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import type { Id } from "@fhara/runtime/data";
import { ChevronDown, History, Loader2 } from "lucide-react";
import { clockTime } from "@/lib/format";
import { useToast } from "../Toasts";

type RestoreStatus = {
  status: string;
  detail?: string;
  error?: string;
  remoteRef?: string;
};

function restoreMessage(result: RestoreStatus): string {
  switch (result.status) {
    case "ok":
      return "Worktree restored to the checkpoint.";
    case "unchanged":
      return "The worktree is already at that checkpoint.";
    case "pushed":
      return "That branch was pushed. Use Revert with commit to keep history.";
    case "missing":
      return `Checkpoint commit unavailable: ${result.detail ?? "unknown"}.`;
    case "failed":
      return result.error ?? "Restore failed.";
    case "task-active":
      return "Wait until the task stops running before restoring.";
    case "no-worktree":
      return "This task has no worktree to restore.";
    case "no-apply":
      return "There is no apply checkpoint to undo.";
    case "no-earlier-checkpoint":
      return "There is no checkpoint before the last apply.";
    case "refs-gone":
      return "The checkpoint refs were cleaned up.";
    default:
      return "Checkpoint not found.";
  }
}

type PendingRestore = { kind: "restore" | "undo" | "revert-commit" | "revert-commit-undo"; n?: number };

export default function CheckpointHistory({ taskId }: { taskId: string }) {
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<PendingRestore | null>(null);
  const [busy, setBusy] = useState(false);
  const [patchFor, setPatchFor] = useState<number | null>(null);
  const [patch, setPatch] = useState<string | null>(null);

  const checkpoints = useQuery(api.checkpoints.forTask, { taskId: taskId as Id<"tasks"> });
  const loadDiff = useAction(api.checkpoints.diff);
  const revertToCheckpoint = useAction(api.checkpointRestore.revertToCheckpoint);
  const undoLastApply = useAction(api.checkpointRestore.undoLastApply);

  const rows = checkpoints ?? [];
  const showPatch = async (n: number) => {
    if (patchFor === n) {
      setPatchFor(null);
      setPatch(null);
      return;
    }
    setPatchFor(n);
    setPatch(null);
    const result = await loadDiff({ taskId: taskId as Id<"tasks">, from: Math.max(0, n - 1), to: n });
    if (result.status !== "ok") {
      setPatch(result.status === "refs-gone" ? "Checkpoint refs were cleaned up." : "Patch unavailable.");
      return;
    }
    setPatch(result.patch || "No changes in this checkpoint.");
  };

  const confirmRestore = async () => {
    const request = pending;
    if (!request) return;
    setPending(null);
    setBusy(true);
    try {
      const result =
        request.kind === "undo" || request.kind === "revert-commit-undo"
          ? await undoLastApply({
              taskId: taskId as Id<"tasks">,
              ...(request.kind === "revert-commit-undo" ? { mode: "revert-commit" as const } : {}),
            })
          : await revertToCheckpoint({
              taskId: taskId as Id<"tasks">,
              n: request.n ?? 1,
              ...(request.kind === "revert-commit" ? { mode: "revert-commit" as const } : {}),
            });
      if (result.status === "pushed") {
        setPending(
          request.kind === "undo" || request.kind === "revert-commit-undo"
            ? { kind: "revert-commit-undo" }
            : { kind: "revert-commit", n: request.n },
        );
        toast("info", "Checkpoint", "Branch was pushed — confirm Revert with commit instead.");
        return;
      }
      const message = restoreMessage(result);
      toast(result.status === "ok" ? "success" : "error", "Checkpoint", message);
    } catch (error) {
      toast("error", "Checkpoint", error instanceof Error ? error.message : "Restore failed.");
    } finally {
      setBusy(false);
    }
  };

  const restoreButton = (label: string, request: PendingRestore, className: string) => (
    <button
      type="button"
      disabled={busy}
      onClick={() => setPending(request)}
      className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition disabled:opacity-50 ${className}`}
    >
      {label}
    </button>
  );

  return (
    <section className="rounded-card border border-line bg-hover/40">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[13px] font-medium text-ink-2"
      >
        <History size={14} className="text-ink-3" />
        Checkpoints
        <span className="text-[12px] font-normal text-ink-3">{rows.length}</span>
        <ChevronDown size={14} className={`ml-auto text-ink-3 transition ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <div className="space-y-2 border-t border-line px-3.5 py-3">
          {rows.length === 0 ? (
            <p className="text-[13px] text-ink-3">No checkpoints captured for this task yet.</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 pb-1">
                <p className="text-[12px] text-ink-3">Restore rewrites the worktree and drops uncommitted changes.</p>
                {restoreButton("Undo last apply", { kind: "undo" }, "border border-line-strong text-ink-2 hover:bg-hover")}
              </div>
              {rows.map((row) => (
                <div key={row._id} className="rounded-lg border border-line bg-panel px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    <span className="font-medium text-ink">#{row.n}</span>
                    <span className="text-ink-2">{row.kind === "apply" ? "Apply" : "Subtask"}</span>
                    {row.subtaskKey ? <span className="text-ink-3">{row.subtaskKey}</span> : null}
                    <span className="text-ink-3">
                      {row.filesChanged} {row.filesChanged === 1 ? "file" : "files"} · +{row.additions} −{row.deletions}
                    </span>
                    <span className="ml-auto text-[12px] text-ink-3">{clockTime(row.createdAt)}</span>
                  </div>
                  {row.refDeletedAt !== undefined && (
                    <p className="mt-1 text-[12px] text-ink-3">Ref cleaned up — restore unavailable.</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void showPatch(row.n)}
                      className="rounded-lg border border-line-strong px-2.5 py-1 text-[12px] font-medium text-ink-2 transition hover:bg-hover disabled:opacity-50"
                    >
                      {patchFor === row.n ? "Hide patch" : "View patch"}
                    </button>
                    {row.refDeletedAt === undefined &&
                      restoreButton("Restore", { kind: "restore", n: row.n }, "border border-line-strong text-ink-2 hover:bg-hover")}
                  </div>
                  {patchFor === row.n && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-canvas p-2.5 text-[12px] leading-relaxed text-ink-2">
                      {patch === null ? <Loader2 size={14} className="animate-spin" /> : patch}
                    </pre>
                  )}
                </div>
              ))}
            </>
          )}
          {pending && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-panel px-3 py-2 text-[12px] text-ink-2">
              <span className="mr-auto">
                {pending.kind === "undo"
                  ? "Undo the last apply? Uncommitted work in this worktree will be replaced."
                  : pending.kind === "revert-commit"
                    ? `Add a commit that restores checkpoint #${pending.n}? The pushed history stays intact.`
                    : pending.kind === "revert-commit-undo"
                      ? "Add a commit that undoes the last apply? The pushed history stays intact."
                      : `Restore checkpoint #${pending.n}? Uncommitted work in this worktree will be replaced.`}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmRestore()}
                className="rounded-lg bg-ink px-2.5 py-1 font-medium text-canvas hover:bg-ink/85 disabled:opacity-50"
              >
                Confirm
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPending(null)}
                className="rounded-lg border border-line-strong px-2.5 py-1 hover:bg-hover disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
