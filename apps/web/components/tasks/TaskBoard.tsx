import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { AnimatePresence, motion } from "framer-motion";
import { Link } from "@/lib/spaRouter";
import AgentAvatar from "@/components/AgentAvatar";
import Segmented from "@/components/ui/segmented";
import { shortDate } from "@/lib/format";
import {
  boardSummary,
  boardTaskHref,
  evidenceLine,
  groupBoard,
  progressLine,
  type BoardTask,
  type BoardView,
} from "@/lib/taskBoardModel";
import TaskDetail from "./TaskDetail";

const TONE: Partial<Record<string, string>> = {
  failed: "text-danger",
  blocked: "text-warn",
  in_review: "text-warn",
  completed: "text-ok",
  running: "text-brand",
};

/** One line of the project overview. */
function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="min-w-0 rounded-card border border-line bg-panel px-3 py-2">
      <dt className="truncate text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className={`mt-0.5 text-[17px] font-semibold tabular-nums leading-none ${tone ?? "text-ink"}`}>{value}</dd>
    </div>
  );
}

function Assignees({ task }: { task: BoardTask }) {
  if (task.assigned.length === 0) return <span className="text-ink-3">Unassigned</span>;
  return (
    <span className="flex min-w-0 items-center gap-1">
      {task.assigned.slice(0, 3).map((agent) => (
        <span key={agent.id} className="flex min-w-0 items-center gap-1">
          <AgentAvatar name={agent.name} size={16} avatarParams={agent.avatarParams} />
          <span className="truncate text-[11.5px] text-ink-2">{agent.name}</span>
        </span>
      ))}
      {task.assigned.length > 3 && <span className="text-[11.5px] text-ink-3">+{task.assigned.length - 3}</span>}
    </span>
  );
}

/** Why a card wants you, in the shortest form that is still the record's own words. */
function attention(task: BoardTask): string | null {
  if (task.blockedReason) return task.blockedReason;
  if (task.error) return task.error;
  if (task.warning) return task.warning;
  return null;
}

/** One card in a column. It enters with a short stagger and keeps its place when the board reorders. */
function TaskCard({
  task,
  index,
  selected,
  onSelect,
}: {
  task: BoardTask;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const why = attention(task);
  return (
    <motion.button
      type="button"
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(index * 0.02, 0.14) }}
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={`flex w-full min-w-0 flex-col gap-1.5 rounded-card border px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 ${
        selected ? "border-brand/40 bg-hover" : "border-line bg-panel hover:bg-hover"
      }`}
    >
      <span className="flex min-w-0 items-start gap-1.5">
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-ink">{task.title}</span>
        {task.priority !== "normal" && (
          <span className="shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
            {task.priority}
          </span>
        )}
      </span>
      <Assignees task={task} />
      <span className="truncate text-[11px] text-ink-3">
        {progressLine(task)} · {evidenceLine(task)}
      </span>
      {why && <span className={`line-clamp-2 text-[11px] ${TONE[task.column] ?? "text-ink-3"}`}>{why}</span>}
    </motion.button>
  );
}

/**
 * Central task management for one project: the overview, the board (columns)
 * and the list, with the task in the detail panel beside it.
 *
 * The board reads `taskBoard.board` — one query for the whole project — and
 * writes nothing but the user's priority and an assignment. Execution stays
 * with the orchestrator, the scheduler and the worker: every card here is a
 * view of what they recorded, and its thread is where it is discussed.
 */
export default function TaskBoard({ projectId }: { projectId: string }) {
  const [view, setView] = useState<BoardView>("board");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const tasks = useQuery(api.taskBoard.board, { projectId: projectId as never }) as BoardTask[] | undefined;
  const groups = useMemo(() => groupBoard(tasks), [tasks]);
  const summary = useMemo(() => boardSummary(tasks), [tasks]);
  const selected = useMemo(
    () => (selectedId ? tasks?.find((task) => task.id === selectedId) ?? null : null),
    [selectedId, tasks]
  );

  return (
    <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-panel" aria-label="Tasks">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-5 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="min-w-0 flex-1 text-[15px] font-semibold text-ink">Tasks</h1>
          <Segmented
            value={view}
            onChange={setView}
            label="Task view"
            options={[
              { value: "board", label: "Board" },
              { value: "list", label: "List" },
            ]}
          />
        </div>

        {/* Project overview: what waits, what runs, what ended, and the QA evidence behind it. */}
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Total" value={summary.total} />
          <Stat label="Active" value={summary.active} />
          <Stat label="Needs you" value={summary.needsYou} tone={summary.needsYou > 0 ? "text-warn" : undefined} />
          <Stat label="Completed" value={summary.completed} tone="text-ok" />
          <Stat label="Failed" value={summary.failed} tone={summary.failed > 0 ? "text-danger" : undefined} />
          <Stat label="QA passed" value={`${summary.qaPassed}/${summary.qaTotal}`} />
        </dl>

        {tasks === undefined ? (
          <p role="status" aria-live="polite" className="mt-6 text-[12.5px] text-ink-3">
            Loading tasks…
          </p>
        ) : tasks.length === 0 ? (
          <p className="mt-6 max-w-md text-[13px] leading-relaxed text-ink-3">
            Nothing to execute yet. Discuss the work in a thread; when the orchestrator finds concrete work, its task
            appears here with who has it, what it waits on and what it changed.
          </p>
        ) : view === "board" ? (
          <div className="mt-4 flex min-h-0 gap-3 overflow-x-auto pb-2">
            {groups.map((group) => (
              <section
                key={group.id}
                aria-label={`${group.label} tasks`}
                className="flex w-[240px] shrink-0 flex-col gap-2"
              >
                <h2
                  className={`flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wide ${
                    group.wantsYou ? "text-warn" : "text-ink-3"
                  }`}
                >
                  {group.label}
                  <span aria-hidden="true" className="font-normal tabular-nums">
                    ({group.rows.length})
                  </span>
                </h2>
                <div className="flex flex-col gap-2">
                  {group.rows.map((task, index) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      index={index}
                      selected={task.id === selectedId}
                      onSelect={() => setSelectedId(task.id)}
                    />
                  ))}
                  {group.rows.length === 0 && (
                    <p className="rounded-card border border-dashed border-line px-3 py-2 text-[11.5px] text-ink-3">
                      Nothing here
                    </p>
                  )}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <ul className="mt-4 flex flex-col gap-px">
            {[...(tasks ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).map((task) => (
              <li key={task.id}>
                <div
                  className={`flex flex-wrap items-center gap-2 rounded-card px-2 py-1.5 ${
                    task.id === selectedId ? "bg-hover" : "hover:bg-hover"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(task.id)}
                    aria-current={task.id === selectedId ? "true" : undefined}
                    className={`min-w-0 flex-1 truncate text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
                      TONE[task.column] ?? "text-ink"
                    }`}
                  >
                    {task.title}
                  </button>
                  <span className="w-[92px] shrink-0 text-[11.5px] text-ink-2">{groups.find((g) => g.id === task.column)?.label}</span>
                  <span className="hidden w-[140px] shrink-0 truncate text-[11.5px] text-ink-3 sm:block">
                    {task.assigned.map((agent) => agent.name).join(", ") || "Unassigned"}
                  </span>
                  <span className="w-[150px] shrink-0 truncate text-[11.5px] text-ink-3">{progressLine(task)}</span>
                  <span className="w-[70px] shrink-0 text-right text-[11px] text-ink-3">{shortDate(task.updatedAt)}</span>
                  <Link
                    href={boardTaskHref(projectId, task)}
                    className="shrink-0 text-[11.5px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink"
                  >
                    Thread
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AnimatePresence>
        {selected && (
          <TaskDetail
            key={selected.id}
            task={selected}
            projectId={projectId}
            onClose={() => setSelectedId(null)}
          />
        )}
      </AnimatePresence>
    </main>
  );
}
