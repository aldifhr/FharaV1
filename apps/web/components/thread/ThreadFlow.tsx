import { Check, Circle, Loader, TriangleAlert } from "lucide-react";
import { threadFlow, threadFlowProgress, type ThreadFlowStepState } from "@/lib/threadFlow";

/** One dot per state: a real check, a spinning run, a warn ring, or a plain dot. */
const DOT: Record<ThreadFlowStepState, string> = {
  done: "text-ok",
  active: "text-brand",
  waiting: "text-warn",
  failed: "text-danger",
  todo: "text-ink-3",
  skipped: "text-ink-3",
  unreached: "text-ink-3",
};

function StepDot({ state }: { state: ThreadFlowStepState }) {
  if (state === "done") return <Check size={12} aria-hidden="true" />;
  if (state === "active") return <Loader size={12} aria-hidden="true" className="animate-spin" />;
  if (state === "failed") return <TriangleAlert size={12} aria-hidden="true" />;
  return <Circle size={12} aria-hidden="true" />;
}

/**
 * The thread's flow, above its timeline: instruction, decision, agents,
 * execution, verification, your approval, completed. Every step comes from the
 * task's own rows (see lib/threadFlow.ts), so it never shows progress the
 * backend did not record, a parked step says what it waits on, and a failed
 * step ends the strip instead of letting later steps read as done.
 */
export default function ThreadFlow({
  status,
  hasRequest,
  assignedCount,
  subtasks,
  approvals,
}: {
  status: string;
  hasRequest: boolean;
  assignedCount: number;
  subtasks?: ReadonlyArray<{ kind: string; status: string }>;
  approvals?: ReadonlyArray<{ status: string }>;
}) {
  const { steps, failed } = threadFlow({ status, hasRequest, assignedCount, subtasks, approvals });
  const progress = threadFlowProgress(steps);
  return (
    <section
      aria-label="Thread flow"
      className="border-b border-line bg-panel px-4 py-2.5 sm:px-9 lg:px-11"
    >
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1.5">
        {steps.map((step, index) => (
          <li key={step.id} className="flex min-w-0 items-center gap-1.5">
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${
                step.state === "done"
                  ? "bg-ok/10 ring-ok/30"
                  : step.state === "failed"
                    ? "bg-danger/10 ring-danger/30"
                    : step.state === "waiting"
                      ? "bg-warn/10 ring-warn/30"
                      : step.state === "active"
                        ? "bg-brand/10 ring-brand/30"
                        : "bg-panel ring-line"
              } ${DOT[step.state]}`}
            >
              <StepDot state={step.state} />
            </span>
            <span
              className={`whitespace-nowrap text-[11.5px] ${
                step.state === "done"
                  ? "font-medium text-ink-2"
                  : step.state === "active"
                    ? "font-semibold text-ink"
                    : step.state === "waiting"
                      ? "font-medium text-warn"
                      : step.state === "failed"
                        ? "font-medium text-danger"
                        : "text-ink-3"
              }`}
            >
              {step.label}
              {step.state === "skipped" ? " · not needed" : ""}
              {step.state === "unreached" ? " · not reached" : ""}
            </span>
            {index < steps.length - 1 && <span aria-hidden="true" className="text-ink-3">›</span>}
          </li>
        ))}
      </ol>
      {/* The strip already shows every step: the count is only worth a line
          while steps are still missing. */}
      {failed || progress.done < progress.total ? (
        <p className="mt-1 text-[11px] text-ink-3">
          {failed
            ? "This run ended without completing. Retry it, or send this thread a new instruction."
            : `${progress.done} of ${progress.total} steps recorded`}
        </p>
      ) : null}
    </section>
  );
}
