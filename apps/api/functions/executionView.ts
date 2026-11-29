import { query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import { getViewerId, getVisibleTask, canViewProject } from "./lib/authz";

export const getForTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return null;

    const plans = await ctx.db
      .query("plans")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(1);

    const subtasks = await ctx.db
      .query("subtasks")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("asc")
      .collect();

    const executions = await ctx.db
      .query("executions")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .collect();
    executions.sort((a, b) => a.createdAt - b.createdAt);

    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .collect();

    const fileChanges = await ctx.db
      .query("fileChanges")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .collect();

    const evaluations = await ctx.db
      .query("evaluations")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(1);

    return {
      task,
      plan: plans[0] ?? null,
      subtasks,
      executions,
      approvals,
      fileChanges,
      evaluation: evaluations[0] ?? null,
    };
  },
});

/**
 * Event types the thread's live block reads: the tool calls, checks and edits
 * a running node produces, plus the decision reasoning behind it. Tool events
 * are not part of the canonical `agentEvents` vocabulary, so `taskEvents` is
 * the only stream that carries them.
 */
const LIVE_EVENT_TYPES = new Set<string>([
  "native.tool",
  "shell.command",
  "command.waiting_approval",
  "options.waiting",
  "task.check",
  "fileChanges.updated",
  "fileChanges.applied",
  "agent.context",
  "orchestrator.decision",
]);

/** Events scanned per read, and the older ones the block keeps. */
const LIVE_EVENT_SCAN = 120;
const LIVE_EVENT_KEEP = 24;

/**
 * What the task is doing right now: the nodes that are running or waiting, the
 * plan's progress, and their newest tool and decision events (`TaskLiveActivity`
 * in the task thread). The panel skips it once the task is terminal, so the
 * read only exists while a task runs.
 */
export const liveSteps = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await getVisibleTask(ctx, args.taskId);
    if (!task) return null;

    const subtasks = await ctx.db
      .query("subtasks")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("asc")
      .collect();
    const done = subtasks.filter((s) => s.status === "completed" || s.status === "skipped").length;
    const active = subtasks
      .filter((s) => s.status === "running" || s.status === "waiting_approval")
      .map((s) => ({
        key: s.key,
        title: s.title,
        agentId: s.assignedAgentId ?? null,
        status: s.status,
        activity: s.activity ?? null,
        activityAt: s.activityAt ?? null,
        startedAt: s.startedAt ?? null,
      }));

    // Newest window of the task's events, filtered to the ones the block
    // shows; reading the index range keeps this to one indexed read.
    const scanned = await ctx.db
      .query("taskEvents")
      .withIndex("by_task_and_sequence", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(LIVE_EVENT_SCAN);
    const events: Array<{
      id: string;
      type: string;
      level: string;
      subtaskKey: string | null;
      at: number;
      payload: unknown;
    }> = [];
    for (const row of scanned) {
      if (events.length >= LIVE_EVENT_KEEP) break;
      if (!LIVE_EVENT_TYPES.has(row.type)) continue;
      events.push({
        id: row._id,
        type: row.type,
        level: row.level ?? "info",
        subtaskKey: row.subtaskKey ?? null,
        at: row.createdAt ?? row._creationTime,
        payload: row.payload ?? null,
      });
    }
    events.reverse();

    return { progress: { done, total: subtasks.length }, active, events };
  },
});

export const activeByAgent = query({
  args: {},
  handler: async (ctx) => {
    // Bounded per status (orphaned rows from old cancelled tasks must not
    // grow this read) and scoped to visible projects (core H5).
    const viewerId = await getViewerId(ctx);
    const active = await ctx.db
      .query("executions")
      .withIndex("by_status", (q) => q.eq("status", "running"))
      .order("desc")
      .take(200);
    const waiting = await ctx.db
      .query("executions")
      .withIndex("by_status", (q) => q.eq("status", "waiting_approval"))
      .order("desc")
      .take(200);
    const queued = await ctx.db
      .query("executions")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .order("desc")
      .take(200);
    const projectVisible = new Map<string, boolean>();
    const map = new Map<string, { taskId: string; projectId: string; taskTitle: string; subtaskKey?: string; status: string }>();
    for (const exec of [...active, ...waiting, ...queued]) {
      if (!exec.agentId) continue;
      const task = await ctx.db.get(exec.taskId);
      if (!task) continue;
      // Only executions whose task is still live count as active — a
      // cancelled/terminal task leaves orphaned queued/running executions
      // that must not surface as "X is thinking" in an unrelated project.
      if (task.status === "failed" || task.status === "done" || task.status === "rejected" || task.status === "cancelled") continue;
      const projectKey = task.projectId as string;
      if (!projectVisible.has(projectKey)) {
        projectVisible.set(projectKey, canViewProject(viewerId, await ctx.db.get(task.projectId)));
      }
      if (!projectVisible.get(projectKey)) continue;
      map.set(exec.agentId as string, {
        taskId: exec.taskId as string,
        projectId: task.projectId as string,
        taskTitle: task.title,
        subtaskKey: exec.subtaskKey,
        status: exec.status,
      });
    }
    return Object.fromEntries(map);
  },
});
