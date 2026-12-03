import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { AutoReviewRequest } from "./lib/autoReview";

const INSTRUCTION_MAX = 2000;
const MAX_STEERS = 5;
const MAX_FACT_COMMANDS = 20;

/**
 * What the Reviewer judges against: the user's own words for the task (its
 * request, then steers) as instructions, and the task title plus earlier
 * commands of the task as facts (they can prove a task-created object,
 * never authorize).
 */
export async function reviewRequestFor(
  ctx: MutationCtx,
  task: Doc<"tasks">,
  project: Doc<"projects">,
  args: { command: string; args: string[]; workspaceRoot?: string },
  line: string,
  danger: string | null,
  mode: string
): Promise<AutoReviewRequest> {
  const steers = (
    await ctx.db
      .query("taskInputs")
      .withIndex("by_task_and_delivered", (q) => q.eq("taskId", task._id))
      .take(200)
  )
    .filter((input) => input.kind === "steer")
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_STEERS)
    .map((input) => input.text.slice(0, INSTRUCTION_MAX));
  const earlier = (
    await ctx.db
      .query("approvals")
      .withIndex("by_task", (q) => q.eq("taskId", task._id))
      .take(200)
  )
    .filter((row) => row.kind === "run_command" && row.status === "approved")
    .sort((a, b) => (a.resolvedAt ?? a._creationTime) - (b.resolvedAt ?? b._creationTime))
    .slice(-MAX_FACT_COMMANDS)
    .map((row) => `Ran earlier in this task: ${String((row.payload as { command?: unknown } | undefined)?.command ?? row.summary)}`);
  return {
    environment: { workspaceRoot: args.workspaceRoot ?? project.workspacePath ?? null, permissionMode: mode },
    instructions: [task.command.slice(0, INSTRUCTION_MAX), ...steers].filter((text) => text.trim().length > 0),
    facts: [`Task title: ${task.title.slice(0, 300)}`, ...earlier],
    pending: { command: args.command, args: [...args.args], line, danger },
  };
}
