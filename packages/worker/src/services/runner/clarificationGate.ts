import type { ExecutionPlan, SharedTaskContext } from "@/types";
import type { RunnerDeps } from "./types";

/**
 * Plan 068: a plan may declare that its requirement cannot be judged without
 * concrete acceptance criteria. In that case the runner parks the task before
 * any subtask runs. The planner owns the decision; this gate only executes it
 * through the existing `pauseForInput` lifecycle.
 */
export async function clarificationGate(input: {
  deps: RunnerDeps;
  taskId: string;
  projectId: string;
  planVersion: number;
  plan: ExecutionPlan;
  sharedContext: SharedTaskContext;
}): Promise<boolean> {
  const { deps, taskId, projectId, planVersion, plan, sharedContext } = input;
  const questions = (plan.needsClarification ?? [])
    .map((entry) => (typeof entry === "string" ? { question: entry } : entry))
    .filter((entry) => entry.question?.trim())
    .slice(0, 3);
  if (questions.length === 0) return false;
  // A stored plan may still carry the questions after the user answered; the
  // answer is threaded into sharedContext on requeue. Never ask twice.
  if (sharedContext.decisions.some((decision) => decision.decision === "user_answer" && decision.reason)) {
    return false;
  }
  const question = `Before implementation, please give concrete acceptance criteria:\n${questions
    .map((entry, index) => `${index + 1}. ${entry.question.trim()}`)
    .join("\n")}\nAnswer in one message; the plan will be built from your answer.`;
  // The backend card supports one option set per question. Offer it when the
  // plan asked a single multiple-choice question; otherwise answer in free text.
  const options = questions.length === 1 ? questions[0].options : undefined;
  const result = await deps.api.pauseForInput({
    taskId: taskId as never,
    question,
    ...(options ? { options } : {}),
    workerId: deps.workerId,
  });
  await deps.api
    .logEvent({
      taskId: taskId as never,
      projectId: projectId as never,
      type: "plan.clarification_asked",
      payload: {
        planVersion,
        questions,
        options: options ?? [],
        applied: result.applied,
        reason: result.applied ? undefined : result.reason,
      },
      level: result.applied ? "info" : "warn",
    })
    .catch(() => undefined);
  // Both a refused pause (terminal / lease lost) and a successful pause stop
  // this invocation: no subtask may run before the criteria are answered.
  return true;
}
