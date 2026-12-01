import { query } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import type { Id } from "@fhara/runtime/data";
import { visibleProjects } from "./lib/authz";
import { collectNeedsYou } from "./shell";

/** Bounded reads (core M7): the dashboard must not scan whole tables. */
const OVERVIEW_TASK_LIMIT = 1000;
const OVERVIEW_APPROVAL_LIMIT = 200;
const OVERVIEW_AGENT_LIMIT = 200;

/**
 * The Overview ledger. Without `projectId` it covers every visible project;
 * with one, the tab strip still lists them all while the sections below show
 * only that project's decisions, tasks and run log.
 */
export const get = query({
  args: { projectId: v.optional(v.id("projects")) },
  handler: async (ctx, args) => {
    // Scoped to the projects the caller may see (core H5).
    const projects = (await visibleProjects(ctx)).sort(
      (a, b) => b._creationTime - a._creationTime
    );
    const visible = new Set(projects.map((p) => p._id as string));
    const scoped = args.projectId ? new Set([args.projectId as string]) : null;
    const inScope = (projectId: unknown) => !scoped || scoped.has(projectId as string);
    const agents = await ctx.db.query("agents").take(OVERVIEW_AGENT_LIMIT);
    const approvals = (
      await ctx.db
        .query("approvals")
        .withIndex("by_status", (q) => q.eq("status", "pending"))
        .order("desc")
        .take(OVERVIEW_APPROVAL_LIMIT)
    ).filter((a) => visible.has(a.projectId as string) && inScope(a.projectId));
    // Counts cover the most recent OVERVIEW_TASK_LIMIT tasks.
    const recent = await ctx.db.query("tasks").order("desc").take(OVERVIEW_TASK_LIMIT);
    const tasksTruncated = recent.length >= OVERVIEW_TASK_LIMIT;
    const visibleTasks = recent.filter((t) => visible.has(t.projectId as string));
    const tasks = visibleTasks.filter((t) => inScope(t.projectId));

    const byStatus: Record<string, number> = {};
    for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;

    const projectNameById = new Map<string, string>();
    for (const p of projects) projectNameById.set(p._id as string, p.name);

    const recentTasks = tasks.slice(0, 8).map((t) => ({
      ...t,
      projectName: projectNameById.get(t.projectId as string) ?? "—",
    }));

    // The tab strip keeps every project's counts, even while scoped, so it
    // stays the index you switch from.
    const perProject = projects.map((p) => {
      const ptasks = visibleTasks.filter((t) => t.projectId === p._id);
      return {
        ...p,
        totalTasks: ptasks.length,
        running: ptasks.filter((t) => t.status === "running").length,
        needsApproval: ptasks.filter((t) => t.status === "needs_approval").length,
        failed: ptasks.filter((t) => t.status === "failed").length,
        done: ptasks.filter((t) => t.status === "done").length,
        pendingApprovals: approvals.filter((a) => a.projectId === p._id).length,
        // tasks are newest first, so the first match is the latest activity
        lastActivityAt: ptasks[0]?._creationTime ?? null,
      };
    });

    const agentByStatus: Record<string, number> = {};
    for (const a of agents) agentByStatus[a.status] = (agentByStatus[a.status] ?? 0) + 1;

    const enrich = (a: typeof approvals[number]) => ({
      ...a,
      projectName: projectNameById.get(a.projectId as string) ?? "—",
    });

    const taskTitleById = new Map<string, string>();
    // ponytail: fetch task titles only for pending approvals
    const taskIds = [...new Set(approvals.map((a) => a.taskId as string))] as Id<"tasks">[];
    for (const id of taskIds) {
      const t = await ctx.db.get(id);
      if (t) taskTitleById.set(t._id as string, t.title);
    }

    // "N things need you": the sidebar's Needs you, same definition and
    // count (shell.ts). Failed tasks are listed apart and never counted.
    const scopeProjects = scoped ? projects.filter((p) => inScope(p._id)) : projects;
    const needsYou = await collectNeedsYou(ctx, new Map(scopeProjects.map((p) => [p._id as string, p])));

    return {
      needsYou,
      projects,
      projectId: args.projectId ?? null,
      perProject,
      agents,
      agentByStatus,
      approvals: approvals.map((a) => ({ ...enrich(a), taskTitle: taskTitleById.get(a.taskId as string) ?? null })),
      recentTasks,
      // Recently failed tasks: information, not counted in needsYou
      // (questions — waiting_input — are needsYou items).
      attentionTasks: tasks
        .filter((t) => t.status === "failed")
        .slice(0, 5)
        .map((t) => ({ ...t, projectName: projectNameById.get(t.projectId as string) ?? "—" })),
      taskCounts: { total: tasks.length, byStatus, truncated: tasksTruncated },
    };
  },
});
