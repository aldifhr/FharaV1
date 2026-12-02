
import { ArrowLeft, ArrowUpRight, Minimize2 } from "lucide-react";
import { InspectorHeader } from "@/components/ui/inspector";
import { StatusTag } from "@/components/ui/status-tag";
import { EditableTitle } from "./ThreadRename";
import PauseResumeButton from "./PauseResumeButton";
import TaskStopButton from "./TaskStopButton";
import { taskStatusLabel } from "@/lib/taskStatus";
import { taskStatusTone } from "@/lib/taskStatusTone";
import { isWidePanel, toggledPanelWidth } from "@/lib/useResizablePanel";

const HEADER_BUTTON =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30";

/** The thread's status label (the tone comes from taskStatusTone). */
function statusLabel(status: string): string {
  if (status === "running") return "In progress";
  if (status === "paused") return "Paused";
  if (status === "done") return "Done";
  return taskStatusLabel(status);
}

/**
 * Task thread header on the Inspector shell: editable title, project context,
 * status, task controls, resize and close actions.
 * `task` undefined is loading, null is gone.
 */
export default function TaskThreadHeader({
  task,
  projectName,
  needsYou = false,
  reviewRequired = false,
  bare,
  width,
  maxWidth,
  onWidthChange,
  onClose,
}: {
  task: any;
  projectName?: string;
  needsYou?: boolean;
  /** A review/QA pass of this thread is parked on the user. */
  reviewRequired?: boolean;
  /** No surface of its own: no resize and no close, only the Back arrow. */
  bare: boolean;
  width: number;
  maxWidth: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
}) {
  const back = bare ? (
    <button type="button" onClick={onClose} aria-label="Back to chat" className={`-ml-1 ${HEADER_BUTTON}`}>
      <ArrowLeft size={18} />
    </button>
  ) : undefined;
  const wide = isWidePanel(width, maxWidth);
  const widen = bare ? null : (
    <button
      type="button"
      onClick={() => onWidthChange(toggledPanelWidth(width, maxWidth))}
      title={wide ? "Narrow the thread" : "Widen the thread"}
      aria-label={wide ? "Narrow the thread" : "Widen the thread"}
      className={HEADER_BUTTON}
    >
      {wide ? <Minimize2 size={15} /> : <ArrowUpRight size={16} />}
    </button>
  );
  const close = bare ? undefined : onClose;

  if (!task) {
    return (
      <InspectorHeader
        divider
        icon={back}
        title={task === null ? "Task not found" : "Loading task…"}
        actions={widen}
        onClose={close}
        closeLabel="Close task thread"
      />
    );
  }

  const status = task.status as string;
  const running = status === "running" || status === "queued" || status === "paused";
  return (
    <InspectorHeader
      icon={back}
      title={<EditableTitle title={task.title} renameRef={{ taskId: String(task._id) }} label="task" />}
      subtitle={`Thread · ${projectName ?? "Workspace"}`}
      status={
        // Review Required comes from the stored subtask state: an approval the
        // user owns inside a running task must not read "In progress".
        reviewRequired ? (
          <StatusTag tone="warn">Review required</StatusTag>
        ) : (
          <StatusTag tone={taskStatusTone(status, needsYou)}>{needsYou ? "Needs you" : statusLabel(status)}</StatusTag>
        )
      }
      actions={
        <>
          {/* Plan 022: Pause / Resume beside Stop. Only Stop confirms. */}
          {/* legacy direct threads (removed 2026-11-12) are read-only: no controls */}
          {running && task.mode !== "direct" && (
            <>
              <PauseResumeButton task={{ _id: task._id, title: task.title, status }} size={15} />
            </>
          )}
          {/* Stop confirms in its own ConfirmDialog (TaskStopButton). */}
          <TaskStopButton task={task} />
          {widen}
        </>
      }
      onClose={close}
      closeLabel="Close task thread"
    />
  );
}
