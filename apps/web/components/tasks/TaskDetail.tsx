import { useMutation } from "convex/react";
import { api } from "../../../api/functions/_generated/api";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import AgentAvatar from "@/components/AgentAvatar";
import { Link } from "@/lib/spaRouter";
import { useToast } from "@/components/Toasts";
import { useOptionalWorkspace } from "@/app/WorkspaceContext";
import { BOARD_COLUMN_LABEL } from "@/api/functions/lib/taskBoard";
import {
  boardTaskHref,
  canReassign,
  evidenceLine,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  progressLine,
  type BoardPriority,
  type BoardTask,
} from "@/lib/taskBoardModel";

const FIELD =
  "h-7 w-full rounded-field border border-line bg-panel px-2 text-[12.5px] text-ink outline-none focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4 flex flex-col gap-1">
      <h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
      {children}
    </section>
  );
}

/**
 * One task in full: what was asked, who has it, what it waits on, its
 * acceptance criteria, how far its own DAG got, what changed, what QA evidence
 * exists and what went wrong.
 *
 * The panel writes only what the task board owns — the user's priority and the
 * assignment — and links to the thread where the work is discussed. Status,
 * dependencies and evidence are the orchestrator's and the scheduler's record;
 * nothing here can set them.
 */
export default function TaskDetail({
  task,
  projectId,
  onClose,
}: {
  task: BoardTask;
  projectId: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const workspace = useOptionalWorkspace();
  const setPriority = useMutation(api.taskBoard.setPriority);
  const assign = useMutation(api.taskBoard.assign);
  const reassignable = canReassign(task);

  const onPriority = async (priority: BoardPriority) => {
    try {
      await setPriority({ taskId: task.id as never, priority });
    } catch (err) {
      toast("error", "Couldn't set the priority", err instanceof Error ? err.message : undefined);
    }
  };

  const onAssignee = async (agentId: string) => {
    try {
      await assign({ taskId: task.id as never, agentIds: (agentId ? [agentId] : []) as never });
    } catch (err) {
      toast("error", "Couldn't reassign the task", err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12 }}
      transition={{ duration: 0.18 }}
      className="hidden min-h-0 w-[380px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel px-4 py-4 lg:flex"
      aria-label="Task detail"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">
            {BOARD_COLUMN_LABEL[task.column]} · {task.status}
          </p>
          <h2 className="mt-0.5 text-[14px] font-semibold leading-snug text-ink">{task.title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close task detail"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-3 outline-none transition hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
        >
          <X size={14} />
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">Priority</span>
          <select
            value={task.priority}
            onChange={(event) => void onPriority(event.target.value as BoardPriority)}
            className={FIELD}
            aria-label="Priority"
          >
            {PRIORITY_ORDER.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABEL[priority]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">Assigned agent</span>
          <select
            value={task.assigned[0]?.id ?? ""}
            onChange={(event) => void onAssignee(event.target.value)}
            disabled={!reassignable}
            className={FIELD}
            aria-label="Assigned agent"
          >
            <option value="">Unassigned</option>
            {(workspace?.agents ?? []).map((agent) => (
              <option key={agent._id} value={agent._id}>
                {agent.name} · {agent.role}
              </option>
            ))}
          </select>
          {!reassignable && (
            <span className="text-[11px] text-ink-3">The run has started; pause it before reassigning.</span>
          )}
        </label>
      </div>

      {task.assigned.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {task.assigned.map((agent) => (
            <span key={agent.id} className="flex items-center gap-1.5 rounded-field bg-panel-2 px-1.5 py-1">
              <AgentAvatar name={agent.name} size={18} avatarParams={agent.avatarParams} />
              <span className="text-[11.5px] text-ink-2">{agent.name}</span>
            </span>
          ))}
        </div>
      )}

      {task.description && (
        <Section title="Requested">
          <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">{task.description}</p>
        </Section>
      )}

      <Section title="Where it is discussed">
        <Link
          href={boardTaskHref(projectId, task)}
          className="w-fit text-[12.5px] text-ink underline decoration-line underline-offset-2 hover:text-ink-2"
        >
          Open the thread
        </Link>
        {task.parentTaskId && (
          <p className="text-[11.5px] text-ink-3">
            Follow-up of an earlier task ({String(task.parentTaskId).slice(-8)})
          </p>
        )}
      </Section>

      {task.requirements.length > 0 && (
        <Section title={`Acceptance criteria (${task.requirements.length})`}>
          <ul className="flex flex-col gap-1">
            {task.requirements.map((requirement) => (
              <li key={requirement.id} className="flex gap-1.5 text-[12px] leading-snug text-ink-2">
                <span aria-hidden="true" className="text-ink-3">
                  ·
                </span>
                <span className="min-w-0">{requirement.text}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Progress">
        <p className="text-[12.5px] text-ink-2">{progressLine(task)}</p>
        {task.progress.failed > 0 && (
          <p className="text-[11.5px] text-danger">
            {task.progress.failed} {task.progress.failed === 1 ? "step failed" : "steps failed"}
          </p>
        )}
      </Section>

      <Section title="Evidence">
        <p className="text-[12.5px] text-ink-2">{evidenceLine(task)}</p>
        {task.evidence.files.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {task.evidence.files.map((path) => (
              <li key={path} className="truncate text-[11.5px] text-ink-3">
                {path}
              </li>
            ))}
            {task.evidence.changedFiles > task.evidence.files.length && (
              <li className="text-[11.5px] text-ink-3">
                +{task.evidence.changedFiles - task.evidence.files.length} more
              </li>
            )}
          </ul>
        )}
        {task.evidence.qaTotal > 0 && task.evidence.qaPassed === 0 && (
          <p className="text-[11.5px] text-warn">No QA pass has finished yet.</p>
        )}
      </Section>

      {(task.blockedReason || task.error || task.warning) && (
        <Section title={task.blockedReason ? "Blocked" : task.error ? "Error" : "Note"}>
          <p
            className={`whitespace-pre-wrap text-[12px] leading-relaxed ${
              task.blockedReason || task.error ? "text-danger" : "text-warn"
            }`}
          >
            {task.blockedReason ?? task.error ?? task.warning}
          </p>
        </Section>
      )}

      {task.dueAt && (
        <Section title="Due">
          <p className="text-[12.5px] text-ink-2">{new Date(task.dueAt).toLocaleString()}</p>
        </Section>
      )}
    </motion.aside>
  );
}
