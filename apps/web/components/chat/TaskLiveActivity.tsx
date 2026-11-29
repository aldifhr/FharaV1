import { useEffect, useState } from "react";
import { useQuery } from "@fhara/runtime/react";
import { api } from "@fhara/runtime/api";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { roleLabel } from "@/lib/agentRoles";
import {
  activityOf,
  currentSubtask,
  elapsedLabel,
  latestReasoning,
  liveStepsOf,
  type ActiveSubtask,
  type LiveStep,
} from "@/lib/liveSteps";
import { reasoningForDisplay } from "@/api/functions/lib/chat/reasoningDisplay";
import SubtaskLiveOutput from "@/components/SubtaskLiveOutput";

/** Step rows kept under the headline: the block stays about one screen tall. */
const STEP_ROWS = 6;

function StepRow({ step }: { step: LiveStep }) {
  const dot =
    step.state === "failed"
      ? "bg-destructive"
      : step.state === "active"
        ? "border border-ink-3 bg-panel"
        : "bg-ink-3";
  return (
    <li className="flex min-w-0 items-baseline gap-2 text-[13px] leading-5">
      <span aria-hidden="true" className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      <span className={`min-w-0 break-words ${step.state === "failed" ? "text-danger" : "text-ink-2"}`}>
        {step.label}
        {step.detail && <span className="text-ink-3"> · {step.detail}</span>}
      </span>
    </li>
  );
}

/**
 * The task's live processing: which node runs, what the agent reports it is
 * doing (`subtasks.activity`), its newest tool calls and checks
 * (`executionView.liveSteps`, from `taskEvents`), the streamed model output
 * (`subtaskLive`) and the orchestrator's last decision reasoning.
 *
 * Rendered at the end of the thread only while the task is not terminal; the
 * query is skipped otherwise, so a finished task costs nothing.
 */
export default function TaskLiveActivity({ taskId, live }: { taskId: string; live: boolean }) {
  const data = useQuery(api.executionView.liveSteps, live ? { taskId: taskId as never } : "skip");
  const agents = useQuery(api.agents.list, {});
  const [now, setNow] = useState(() => Date.now());
  const [showReasoning, setShowReasoning] = useState(false);

  // The elapsed line ticks on its own; the query subscription is what
  // actually moves this block.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);

  if (!live || data === undefined || data === null) return null;

  const active: ActiveSubtask[] = data.active ?? [];
  const events = data.events ?? [];
  const subtask = currentSubtask(active);
  const steps = liveStepsOf(events, STEP_ROWS);
  const reasoning = reasoningForDisplay(latestReasoning(events)?.text);
  const agent = subtask?.agentId
    ? ((agents as any[]) ?? []).find((row: any) => row._id === subtask.agentId)
    : undefined;
  const headline = subtask ? roleLabel(agent?.role) : "Task";
  const activity = activityOf(subtask);
  const startedAt = subtask?.startedAt ?? subtask?.activityAt;
  const elapsed = startedAt ? elapsedLabel(now - startedAt) : "";
  const done = data.progress?.done ?? 0;
  const total = data.progress?.total ?? 0;

  return (
    <section
      aria-label="Live activity"
      aria-live="polite"
      className="rounded-card border border-line bg-panel p-3.5"
    >
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <Loader2 size={13} className="shrink-0 animate-spin text-ink-3" aria-hidden="true" />
        <span className="shrink-0 font-medium text-ink">{headline}</span>
        <span className="min-w-0 flex-1 truncate text-ink-2" title={activity || undefined}>
          {activity || "Starting the run"}
        </span>
        {total > 0 && (
          <span className="shrink-0 tabular-nums text-[12px] text-ink-3">
            {done}/{total}
          </span>
        )}
        {elapsed && <span className="shrink-0 tabular-nums text-[12px] text-ink-3">{elapsed}</span>}
      </div>
      {active.length > 1 && (
        <p className="mt-1 text-[12px] text-ink-3">{active.length} subtasks running at once</p>
      )}
      {subtask && (
        <SubtaskLiveOutput taskId={taskId} subtaskKey={subtask.key} className="mt-2" />
      )}
      {steps.length > 0 && (
        <ol className="mt-2 space-y-1 border-t border-line pt-2">
          {steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
        </ol>
      )}
      {reasoning && (
        <div className="mt-2 border-t border-line pt-2 text-[13px]">
          <button
            type="button"
            onClick={() => setShowReasoning((open) => !open)}
            aria-expanded={showReasoning}
            className="flex items-center gap-1.5 rounded-md text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ink/30"
          >
            {showReasoning ? (
              <ChevronDown size={13} aria-hidden="true" />
            ) : (
              <ChevronRight size={13} aria-hidden="true" />
            )}
            Reasoning
          </button>
          {showReasoning && (
            <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-canvas px-3 py-2 font-sans text-[12px] leading-relaxed text-ink-2">
              {reasoning}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
