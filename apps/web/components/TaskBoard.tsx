
import { useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "@fhara/runtime/react";
import { useSearchParams } from "@/lib/spaRouter";
import { Loader2, Plus } from "lucide-react";
import { api } from "@fhara/runtime/api";
import { useToast } from "./Toasts";
import { TASK_STATUSES, isClosedStatus, taskStatusLabel } from "@/lib/taskStatus";
import { SectionLoading, useWorkspace } from "@/app/WorkspaceContext";
import ConfirmDialog from "./ConfirmDialog";
import BoardTaskCard from "./board/BoardTaskCard";
import { phaseOf, type PrLaneRow } from "./board/boardModel";
import { taskCreationAttempt } from "./taskCreationAttempt";

type TaskRow = any;

const BOARD_GROUPS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "review", label: "Review" },
  { key: "done", label: "Done" },
];

export default function TaskBoard({
  projectId,
  selectedTaskId,
  onSelectTask,
}: {
  projectId: string;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
}) {
  const tasks = useQuery(api.tasks.listByProject, { projectId: projectId as any });
  const subtasksByTask = useQuery(api.workspace.listSubtasksByProject, { projectId: projectId as any });
  const plansByTask = useQuery(api.workspace.listPlansByProject, { projectId: projectId as any });
  const pendingApprovals = useQuery(api.approvals.listPendingAll, {});
  const agents = useQuery(api.agents.list, {});
  const prLanes = useQuery(api.prFeedback.lanesByProject, { projectId: projectId as any });
  // Plan 064: one totals query feeds every card's Context metric.
  const contextTotals = useQuery(api.contextSnapshots.contextTotals, { projectId: projectId as any });
  const contextByTask = useMemo(
    () => new Map((contextTotals?.tasks ?? []).map((t) => [String(t.taskId), t.promptTokens] as const)),
    [contextTotals]
  );
  const { deleteTask } = useWorkspace();
  // A typed command never passed through a chat turn: the server classifies it
  // once and stores the owner and hint chat would have stored (plan 021).
  const createTask = useAction(api.tasks.createFromCommandRouted);
  const cancelTask = useMutation(api.tasks.cancel);
  // Stop asks in the app's own modal (window.confirm looked like a
  // browser error: "localhost:3000 says").
  const [stopReq, setStopReq] = useState<{ _id: string; title: string } | null>(null);
  const [stopping, setStopping] = useState(false);
  const stopTask = (t: { _id: string; title: string }) => setStopReq(t);
  const confirmStop = async () => {
    if (!stopReq) return;
    setStopping(true);
    try {
      await cancelTask({ taskId: stopReq._id as never });
      toast("success", "Task stopped");
    } catch (err) {
      toast("error", "Failed to stop task", err instanceof Error ? err.message : "Failed");
    } finally {
      setStopping(false);
      setStopReq(null);
    }
  };
  const toast = useToast();

  const [filter, setFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState("");
  const [creating, setCreating] = useState(false);
  const pendingTaskAttempt = useRef<ReturnType<typeof taskCreationAttempt> | null>(null);
  // ⌘K "New task" opens this page with ?compose=1: focus the create field.
  const compose = useSearchParams().get("compose") === "1";

  const subtasksOf = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const row of subtasksByTask ?? []) map.set(row.taskId, row.subtasks);
    return map;
  }, [subtasksByTask]);

  const planOf = useMemo(() => {
    const map = new Map<string, any>();
    for (const row of plansByTask ?? []) map.set(row.taskId, row);
    return map;
  }, [plansByTask]);

  const prOf = useMemo(() => {
    const map = new Map<string, PrLaneRow>();
    for (const row of (prLanes ?? []) as PrLaneRow[]) map.set(row.taskId, row);
    return map;
  }, [prLanes]);

  const agentNameById = useMemo(() => {
    const map = new Map<string, any>();
    for (const a of agents ?? []) map.set(a._id, a);
    return map;
  }, [agents]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (tasks ?? []).filter((t: TaskRow) => {
      if (filter !== "all" && t.status !== filter) return false;
      if (!q) return true;
      const plan = planOf.get(t._id);
      const subtasks = subtasksOf.get(t._id) ?? [];
      const haystack = [
        t.title,
        t.status,
        plan?.strategy ?? "",
        ...subtasks.map((s) => `${s.title} ${s.capability} ${s.assignedAgentId ? (agentNameById.get(s.assignedAgentId)?.role ?? "") : ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tasks, filter, query, subtasksOf, planOf, agentNameById]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: (tasks ?? []).length };
    for (const t of tasks ?? []) c[t.status] = (c[t.status] ?? 0) + 1;
    return c;
  }, [tasks]);

  const handleCreate = async () => {
    const text = manual.trim();
    if (!text || creating) return;
    setCreating(true);
    const attempt = taskCreationAttempt(pendingTaskAttempt.current, projectId, text);
    pendingTaskAttempt.current = attempt;
    try {
      const taskId = await createTask({
        projectId: projectId as any,
        command: text,
        idempotencyKey: attempt.idempotencyKey,
      });
      if (pendingTaskAttempt.current === attempt) pendingTaskAttempt.current = null;
      setManual("");
      onSelectTask(taskId as any);
    } catch (err) {
      toast("error", "Failed to create task", err instanceof Error ? err.message : "Failed");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
    <ConfirmDialog
      request={stopReq ? { title: "Stop this task?", message: `"${stopReq.title}" stops now. You can delete it once it has stopped.`, confirmLabel: "Stop task", icon: "stop" } : null}
      pending={stopping}
      onCancel={() => setStopReq(null)}
      onConfirm={() => void confirmStop()}
    />
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter tasks…"
          aria-label="Filter tasks"
          className="min-w-0 flex-1 rounded-field border border-line bg-panel px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ink/30 sm:text-sm"
        />
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter by status"
          className="rounded-field border border-line bg-panel px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ink/30 sm:text-sm"
        >
          {["all", ...TASK_STATUSES].map((s) => (
            <option key={s} value={s}>
              {s === "all" ? `All (${counts.all ?? 0})` : `${taskStatusLabel(s)} (${counts[s] ?? 0})`}
            </option>
          ))}
        </select>
      </div>

      <div className="flex gap-2">
        <input
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleCreate();
            }
          }}
          placeholder="Create a task manually…"
          aria-label="New task"
          autoFocus={compose}
          className="min-w-0 flex-1 rounded-field border border-line bg-panel px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ink/30 sm:text-sm"
        />
        <button
          type="button"
          onClick={() => void handleCreate()}
          disabled={creating || !manual.trim()}
          className="flex items-center gap-1 rounded-field bg-ink px-3 py-2 text-sm font-medium text-canvas outline-none hover:bg-ink/85 focus-visible:ring-2 focus-visible:ring-ink/30 disabled:opacity-50"
        >
          {creating ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
          Create
        </button>
      </div>

      {tasks === undefined ? (
        <SectionLoading />
      ) : tasks.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-3">No tasks yet. Ask the team in Chat, or create one above.</p>
      ) : visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-3">No tasks match this filter.</p>
      ) : null}

      {/* Keep the board focused: detailed phases and PR state stay on each card. */}
      <div
        className={`flex min-h-[55vh] items-stretch gap-3 overflow-x-auto pb-3 ${visible.length ? "" : "hidden"}`}
        data-testid="task-board-canvas"
      >
        {BOARD_GROUPS.map((phase) => {
          const groupOf = (t: TaskRow, subtasks: any[]) => {
            const pr = prOf.get(t._id);
            if (pr && isClosedStatus(t.status)) return pr.lane === "merged" ? "done" : "review";
            const phase = phaseOf(t, subtasks);
            if (phase === "planning") return "todo";
            if (phase === "review") return "review";
            if (phase === "done") return "done";
            return "in_progress";
          };
          const inPhase = visible
            .map((t) => ({ t, subtasks: subtasksOf.get(t._id) ?? [] }))
            .filter(({ t, subtasks }) => groupOf(t, subtasks) === phase.key);
          return (
            <section
              key={phase.key}
              aria-label={`${phase.label} tasks`}
              className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-panel-2/70"
            >
              <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-3">
                <h3 className="truncate text-[12.5px] font-semibold text-ink">{phase.label}</h3>
                <span className="shrink-0 rounded-md bg-panel px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-3">
                  {inPhase.length}
                </span>
              </header>
              <div className="flex-1 space-y-2 p-2">
                {inPhase.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11.5px] text-ink-3">
                    No tasks
                  </p>
                ) : (
                  inPhase.map(({ t, subtasks }) => (
                    <BoardTaskCard
                      key={t._id}
                      task={t}
                      subtasks={subtasks}
                      plan={planOf.get(t._id)}
                      pendingCount={(pendingApprovals ?? []).filter((a: any) => a.taskId === t._id && a.status === "pending").length}
                      pr={prOf.get(t._id)}
                      laneLabel={phase.label}
                      selected={selectedTaskId === t._id}
                      // The user's own toggle wins; with none, the selected task starts open.
                      isOpen={expanded[t._id] ?? selectedTaskId === t._id}
                      agentById={agentNameById}
                      contextPromptTokens={contextByTask.get(t._id) as number}
                      onSelect={() => onSelectTask(t._id)}
                      onToggle={() => setExpanded((prev) => ({ ...prev, [t._id]: !(prev[t._id] ?? selectedTaskId === t._id) }))}
                      onStop={() => stopTask({ _id: t._id, title: t.title })}
                      onDelete={() => deleteTask({ _id: t._id, title: t.title, status: t.status })}
                    />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

    </div>
    </>
  );
}
