import { mutation, query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import type { Id } from "@fhara/runtime/data";
import { assertProjectAccess, assertTaskAccess } from "./lib/authz";
import { projectTeamIds } from "./lib/projectTeam";
import { boardEvidence, boardProgress, taskBoardColumn } from "./lib/taskBoard";
import { taskPriority } from "./schema";

/**
 * Central task management: one project's tasks as the board reads them.
 *
 * The board is a reader. Execution stays where it already is — the orchestrator
 * owns the decision and the plan, the DAG scheduler owns ordering and
 * concurrency, the worker owns the run — so the board shows what they recorded
 * and can never contradict them (`lib/taskBoard.ts` derives the column, nothing
 * is stored). Two small writes are all it owns: the user's priority and an
 * assignment, both refused once the run has claimed the task.
 */

/** Most tasks one board read returns; the newest by activity. */
const BOARD_LIMIT = 300;
/** Bound on the side tables read for the whole board (not per task). */
const SIDE_LIMIT = 2000;
/** Paths a card names before the count has to speak for the rest. */
const FILES_SHOWN = 5;

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = groups.get(id);
    if (list) list.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

/**
 * The project's tasks, each with its column, who has it, what it waits on, how
 * far its own DAG got, what changed and what QA evidence exists. One round
 * trip: the subtasks, file changes and agents of the whole board are read once
 * and grouped here, not queried per card.
 */
export const board = query({
  args: { projectId: v.id("projects"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await assertProjectAccess(ctx, args.projectId);
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(Math.min(Math.max(args.limit ?? BOARD_LIMIT, 1), BOARD_LIMIT));
    const subtasks = await ctx.db
      .query("subtasks")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(SIDE_LIMIT);
    const fileChanges = await ctx.db
      .query("fileChanges")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(SIDE_LIMIT);
    const agents = await ctx.db.query("agents").take(200);
    const agentById = new Map(agents.map((agent) => [agent._id as string, agent]));
    const subtasksByTask = groupBy(subtasks, (row) => row.taskId as string);
    const filesByTask = groupBy(fileChanges, (row) => row.taskId as string);

    return tasks.map((task) => {
      const taskId = task._id as string;
      const own = subtasksByTask.get(taskId) ?? [];
      const qa = own.filter((subtask) => subtask.kind === "qa");
      const needsReview = own.some(
        (subtask) =>
          (subtask.kind === "review" || subtask.kind === "qa") && subtask.status === "waiting_approval"
      );
      return {
        id: task._id,
        title: task.title,
        /** What was asked, as the composer recorded it. */
        description: task.command,
        column: taskBoardColumn({
          status: task.status,
          queueHeld: task.queueHeld ?? false,
          pausedBy: task.pausedBy,
          phase: task.phase,
          needsReview,
        }),
        /** The execution word itself (`tasks.status`), for the detail panel. */
        status: task.status,
        priority: task.priority ?? "normal",
        phase: task.phase ?? null,
        assigned: (task.assignedAgentIds ?? []).map((agentId) => {
          const agent = agentById.get(agentId as string);
          return {
            id: agentId,
            name: agent?.name ?? "Agent",
            role: agent?.role ?? null,
            avatarParams: agent?.avatarParams ?? null,
          };
        }),
        /** Where this task is discussed: the thread its cards and updates land in. */
        thread: { conversationId: task.conversationId ?? null, taskId: task._id },
        parentTaskId: task.parentTaskId ?? null,
        /** Acceptance criteria the plan extracted from the request. */
        requirements: (task.requirements ?? []).map((requirement) => ({
          id: requirement.id,
          text: requirement.text,
        })),
        progress: boardProgress(own),
        evidence: boardEvidence({
          changedPaths: (filesByTask.get(taskId) ?? []).map((row) => row.filePath),
          qa: qa.map((subtask) => ({ status: subtask.status, acceptanceStatus: subtask.acceptanceStatus })),
          shown: FILES_SHOWN,
        }),
        error: task.errorMessage ?? null,
        blockedReason: task.blockedReason ?? null,
        warning: task.completionWarning ?? null,
        dueAt: task.dueAt ?? null,
        sprint: task.sprint ?? null,
        createdAt: task._creationTime,
        updatedAt: task.updatedAt ?? task._creationTime,
      };
    });
  },
});

/** Set the user's priority. A view-level ordering: it never reorders the DAG. */
export const setPriority = mutation({
  args: { taskId: v.id("tasks"), priority: taskPriority },
  handler: async (ctx, args) => {
    await assertTaskAccess(ctx, args.taskId);
    await ctx.db.patch(args.taskId, { priority: args.priority });
    return { priority: args.priority };
  },
});

/**
 * Statuses where the run has not claimed the task, or is parked: a new
 * assignment still reaches the work. A running or finished task is refused
 * rather than silently keeping the agents it started with.
 */
const REASSIGNABLE = new Set(["queued", "paused", "needs_approval", "waiting_input"]);

/** Reassign a task to agents of the project's own team. */
export const assign = mutation({
  args: { taskId: v.id("tasks"), agentIds: v.array(v.id("agents")) },
  handler: async (ctx, args) => {
    const task = await assertTaskAccess(ctx, args.taskId);
    if (!REASSIGNABLE.has(task.status)) {
      throw new Error("A running or finished task cannot be reassigned; pause it first");
    }
    const project = await ctx.db.get(task.projectId);
    const team = new Set<string>(await projectTeamIds(ctx, project));
    const ids: Id<"agents">[] = [];
    for (const agentId of args.agentIds) {
      // Fail closed: an agent outside the project's team is refused, never
      // quietly dropped, so the caller learns its list was wrong.
      if (!team.has(agentId as string)) throw new Error("Agent is not on this project's team");
      if (!ids.includes(agentId)) ids.push(agentId);
    }
    await ctx.db.patch(args.taskId, { assignedAgentIds: ids.length > 0 ? ids : undefined });
    return { agentIds: ids };
  },
});
