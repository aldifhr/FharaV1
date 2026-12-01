/**
 * Plan 050: the worktree card in the task thread. Every row comes from an
 * event Fhara already persists during a run; this component is read-only and
 * does not create a second progress channel.
 */
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { GitBranch, FolderGit2 } from "lucide-react";

type SetupTask = {
  branchName?: string | null;
  worktreePath?: string | null;
  workspaceStrategy?: "local" | "worktree" | null;
};

type TaskEvent = {
  _id: string;
  type: string;
  level?: string;
  payload?: unknown;
};

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function Stage({ label, detail, failed }: { label: string; detail: string; failed?: boolean }) {
  return (
    <li className="flex items-start gap-2 text-[13px]">
      <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${failed ? "bg-danger" : "bg-ink-3"}`} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="text-ink">{label}</span>
        <span className="ml-2 break-words text-[12px] text-ink-3">{detail}</span>
      </span>
    </li>
  );
}

export default function WorktreeSetup({ taskId, task }: { taskId: string; task: SetupTask | null }) {
  const events = useQuery(api.taskEvents.listByTask, { taskId: taskId as never });
  const rows = (events ?? []) as TaskEvent[];
  const isolation = rows.find((event) => event.type === "task.isolation");
  const branch = rows.find((event) => event.type === "branch.created");
  const setup = rows.find((event) => event.type === "task.setup_script");

  const isolationPayload = objectOf(isolation?.payload);
  const branchPayload = objectOf(branch?.payload);
  const setupPayload = objectOf(setup?.payload);
  const branchName = typeof branchPayload.branchName === "string" ? branchPayload.branchName : task?.branchName;
  const worktreePath = task?.worktreePath;
  const hasWorktree = Boolean(branchName ?? worktreePath ?? isolation);
  const failedSetup = setup?.level === "warn" || setupPayload.status === "failed";

  return (
    <section className="rounded-card border border-line bg-hover/40">
      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <FolderGit2 size={14} className="text-ink-3" aria-hidden="true" />
        <h3 className="text-[13px] font-medium text-ink-2">Worktree</h3>
        <span className="ml-auto text-[12px] text-ink-3">
          {task?.workspaceStrategy === "local" ? "Current checkout" : task?.workspaceStrategy === "worktree" ? "New worktree" : "Auto"}
        </span>
      </div>
      {events === undefined ? (
        <p className="border-t border-line px-3.5 py-2 text-[13px] text-ink-3">Loading worktree state…</p>
      ) : !hasWorktree && task?.workspaceStrategy !== "local" ? (
        <p className="border-t border-line px-3.5 py-2 text-[13px] text-ink-3">Waiting for the worker to claim this task.</p>
      ) : (
        <div className="border-t border-line px-3.5 py-2.5">
          {task?.workspaceStrategy === "local" ? (
            <p className="text-[13px] text-ink-2">This chat runs tasks in the project folder. No branch was created.</p>
          ) : (
            <ul className="space-y-1.5">
              <Stage
                label="Isolation"
                detail={
                  isolation
                    ? `${isolationPayload.mode ?? "auto"} · ${isolationPayload.reason ?? "decided"}${isolationPayload.isolate === false ? " · sequential" : ""}`
                    : "not recorded"
                }
              />
              <Stage label="Branch" detail={branchName ?? "not created"} />
              {worktreePath && <Stage label="Worktree" detail={worktreePath} />}
              <Stage
                label="Setup script"
                failed={failedSetup}
                detail={
                  setup
                    ? `${String(setupPayload.status ?? "recorded")}${setupPayload.command ? ` · ${String(setupPayload.command)}` : ""}`
                    : "none configured"
                }
              />
            </ul>
          )}
          {branchName && (
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-3">
              <GitBranch size={12} aria-hidden="true" />
              {branchName}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
