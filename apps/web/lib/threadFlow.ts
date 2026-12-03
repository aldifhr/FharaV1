/**
 * The thread's flow, derived from what the backend recorded — never a progress
 * animation. The shape is the workspace's one path:
 *
 *   instruction → decision → agents → execution → verification → approval → completed
 *
 * "Decision" is already behind us once a task exists: the orchestrator read the
 * request and chose execution over a plain conversation. Everything after it
 * comes from the task's own rows (`subtasks`, `approvals`, `status`), so a
 * stage only reads done when the work behind it actually finished.
 *
 * A stage that failed ends the flow: the stages after it were never reached and
 * read "unreached", never done, so the strip stops where the run stopped.
 *
 * Pure on purpose (unit tested in tests/unit/threadFlow.test.mjs).
 */

export type ThreadFlowStepId =
  | "instruction"
  | "decision"
  | "agents"
  | "execution"
  | "verification"
  | "approval"
  | "completed";

export type ThreadFlowStepState =
  | "done"
  | "active"
  | "waiting"
  | "todo"
  | "failed"
  | "skipped"
  | "unreached";

export interface ThreadFlowStep {
  id: ThreadFlowStepId;
  label: string;
  state: ThreadFlowStepState;
}

export interface ThreadFlowInput {
  /** The task's status. */
  status: string;
  /** The thread holds the user's request (its first message). */
  hasRequest: boolean;
  /** Agents the task carries (`task.assignedAgentIds`). */
  assignedCount: number;
  subtasks?: ReadonlyArray<{ kind: string; status: string }>;
  approvals?: ReadonlyArray<{ status: string }>;
}

/** Statuses that end a task without finishing it. */
const ENDED_BADLY = new Set(["failed", "rejected", "blocked", "cancelled"]);
/** A task a worker is running, or one about to be. */
const IN_FLIGHT = new Set(["queued", "running"]);
/** A task parked on something the user or a provider owns. */
const PARKED = new Set(["paused", "needs_approval", "waiting_input"]);

const LABELS: Record<ThreadFlowStepId, string> = {
  instruction: "Instruction",
  decision: "Decision",
  agents: "Agents",
  execution: "Execution",
  verification: "Verification",
  approval: "Your approval",
  completed: "Completed",
};

export function threadFlow(input: ThreadFlowInput): { steps: ThreadFlowStep[]; failed: boolean } {
  const status = input.status;
  const subtasks = input.subtasks ?? [];
  const approvals = input.approvals ?? [];
  const failed = ENDED_BADLY.has(status);
  const failedOrBlocked = (step: { status: string }) => step.status === "failed" || step.status === "blocked";
  const completed = subtasks.filter((step) => step.status === "completed").length;
  const executionDone = subtasks.length > 0 && completed === subtasks.length;
  const verifySubtasks = subtasks.filter((step) => step.kind === "review" || step.kind === "qa");
  const workSubtasks = subtasks.filter((step) => step.kind !== "review" && step.kind !== "qa");
  const workFailed = workSubtasks.some(failedOrBlocked);
  const workDone = workSubtasks.length > 0 && workSubtasks.every((step) => step.status === "completed");
  const workRunning = workSubtasks.some((step) => step.status === "running");
  const verifyDone = verifySubtasks.length > 0 && verifySubtasks.every((step) => step.status === "completed");
  const verifyRunning = verifySubtasks.some((step) => step.status === "running");
  const verifyParked = verifySubtasks.some((step) => step.status === "waiting_approval");
  const verifyFailed = verifySubtasks.some(failedOrBlocked);
  const pendingApprovals = approvals.filter((approval) => approval.status === "pending").length;
  const approved = approvals.some((approval) => approval.status === "approved");

  const execution: ThreadFlowStepState =
    workFailed || (failed && !verifyFailed && !verifyDone)
      ? "failed"
      : workDone
        ? "done"
        : workRunning || status === "running"
          ? "active"
          : IN_FLIGHT.has(status) || status === "paused"
            ? "active"
            : PARKED.has(status)
              ? "waiting"
              : "todo";

  const verification: ThreadFlowStepState = verifyFailed
    ? "failed"
    : verifyDone
      ? "done"
      : verifyRunning
        ? "active"
        : verifyParked
          ? "waiting"
          : executionDone
            ? // The plan finished; the QA/review pass either is not planned yet
              // or has not started. It waits on the orchestrator, not the user.
              "active"
            : "todo";
  const approval: ThreadFlowStepState = approved
    ? "done"
    : pendingApprovals > 0 || status === "needs_approval"
      ? "waiting"
      : status === "done"
        ? // Finished without an approval row: nothing needed one.
          "skipped"
        : "todo";

  const draft: Array<{ id: ThreadFlowStepId; state: ThreadFlowStepState }> = [
    { id: "instruction", state: input.hasRequest ? "done" : "active" },
    { id: "decision", state: "done" },
    { id: "agents", state: input.assignedCount > 0 ? "done" : IN_FLIGHT.has(status) ? "active" : "todo" },
    { id: "execution", state: execution },
    { id: "verification", state: verification },
    { id: "approval", state: approval },
    {
      id: "completed",
      state: status === "done" ? "done" : failed ? "failed" : "todo",
    },
  ];
  // The flow stops at the stage that failed: the stages after it were never
  // reached, and "completed" keeps the run's own end rather than a stage.
  const stoppedAt = draft.findIndex((step) => step.state === "failed" && step.id !== "completed");
  const steps: ThreadFlowStep[] = draft.map((step, index) => ({
    ...step,
    state: stoppedAt >= 0 && index > stoppedAt && step.id !== "completed" ? "unreached" : step.state,
    label: LABELS[step.id],
  }));

  return { steps, failed };
}

/** "3 of 5 steps done" for the strip's summary (skipped counts as done). */
export function threadFlowProgress(steps: ReadonlyArray<ThreadFlowStep>): { done: number; total: number } {
  return {
    done: steps.filter((step) => step.state === "done" || step.state === "skipped").length,
    total: steps.length,
  };
}
