/**
 * Read models for the workspace shell (sidebar "Needs you", team live
 * status, project badges, usage meter). Every read is index-backed and
 * bounded with `.take()`; global feeds are scoped to the projects the
 * caller may see (core H5), project feeds assert project access.
 */
import { cenvRaw } from "@fhara/config/runtime";
import { query, type QueryCtx } from "@fhara/runtime/functions";
import { v } from "@fhara/runtime/values";
import type { Doc, Id } from "@fhara/runtime/data";
import { assertProjectAccess, canViewProject, getViewerId, visibleProjects } from "./lib/authz";
import { isChatUserMessage } from "./lib/chat/replyLifecycle";
import { isAwaitingUserAnswer } from "./lib/taskWaiting";
import { threadTaskRows } from "./lib/threadTaskRows";

const APPROVAL_LIMIT = 100;
const TASK_STATUS_LIMIT = 100;
const EXECUTION_LIMIT = 200;
const NEEDS_YOU_LIMIT = 50;
const USAGE_ROW_LIMIT = 5000;
const WORKER_LIMIT = 50;
/** A worker whose last heartbeat is older than this is not counted as live. */
const WORKER_FRESH_MS = 90_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const TERMINAL = new Set(["done", "failed", "rejected", "cancelled"]);

// ─── Needs you ─────────────────────────────────────────────────────────────
//
// ONE definition of "waits on the user", shared by every surface (live test
// 4 showed 1 / 0 / 17 at the same moment):
//   - sidebar "Needs you" and the Overview "N things need you": all of it,
//     across the projects the viewer can see (`needsYou`, `collectNeedsYou`);
//   - the chat header bell: the same items for the open project only
//     (`needsYou({ projectId })`);
//   - Inbox: its "N things wait on you" is this same total; it also lists
//     recent failed tasks as information ("Recent failures"), never counted.
// An item is: a pending approval on a task that is still open, an open
// agent question (task waiting_input), a push waiting for the Push click, an
// open PR notification, or a legacy needs_approval task with no approval
// rows at all. A decided (approved/rejected) approval leaves at once, even
// while its task sits in needs_approval until a worker resumes it.

export type NeedsYouKind =
  | "push"
  | "changes"
  | "command"
  | "merge"
  | "question"
  | "review"
  | "options"
  | "pr";

export type NeedsYouItem = {
  /** Stable key: one row per (source, record). */
  key: string;
  kind: NeedsYouKind;
  title: string;
  /** Raw role of the agent that is waiting (client maps it to a label). */
  agentRole: string | null;
  /** Short status shown instead of a time ("draft ready", "question"). */
  note: string | null;
  projectId: Id<"projects">;
  projectName: string;
  taskId: Id<"tasks"> | null;
  approvalId: Id<"approvals"> | null;
  at: number;
};

type SourceCtx = {
  ctx: QueryCtx;
  visible: Map<string, Doc<"projects">>;
  agentRole: (id: Id<"agents"> | undefined | null) => Promise<string | null>;
};

type NeedsYouSource = (s: SourceCtx) => Promise<NeedsYouItem[]>;

const APPROVAL_KIND: Record<string, NeedsYouKind> = {
  git_push: "push",
  apply_changes: "changes",
  run_command: "command",
  merge_pr: "merge",
};

/** Pending approvals: push, apply-changes, run-command, merge. */
const pendingApprovals: NeedsYouSource = async ({ ctx, visible, agentRole }) => {
  const rows = await ctx.db
    .query("approvals")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(APPROVAL_LIMIT);
  const items: NeedsYouItem[] = [];
  for (const a of rows) {
    const project = visible.get(a.projectId as string);
    if (!project) continue;
    // A finished task's leftover approval is not actionable (same rule as
    // the chat's decisions tray).
    const task = await ctx.db.get(a.taskId);
    if (task && TERMINAL.has(task.status)) continue;
    items.push({
      key: `approval:${a._id}`,
      kind: APPROVAL_KIND[a.kind] ?? "review",
      title: a.summary,
      agentRole: await agentRole(a.requestedByAgentId ?? a.principalAgentId),
      note: null,
      projectId: a.projectId,
      projectName: project.name,
      taskId: a.taskId,
      approvalId: a._id,
      at: a._creationTime,
    });
  }
  return items;
};

/** Agent questions the user has not answered yet (task `waiting_input`). */
const openQuestions: NeedsYouSource = async ({ ctx, visible, agentRole }) => {
  const rows = await ctx.db
    .query("tasks")
    .withIndex("by_status", (q) => q.eq("status", "waiting_input"))
    .order("desc")
    .take(TASK_STATUS_LIMIT);
  const items: NeedsYouItem[] = [];
  for (const t of rows) {
    const project = visible.get(t.projectId as string);
    if (!project) continue;
    if (!isAwaitingUserAnswer(t)) continue;
    const question = t.pendingQuestion?.trim();
    items.push({
      key: `question:${t._id}`,
      kind: "question",
      title: question ? truncate(question, 90) : `Answer: ${t.title}`,
      agentRole: await agentRole(t.assignedAgentIds?.[0]),
      note: "question",
      projectId: t.projectId,
      projectName: project.name,
      taskId: t._id,
      approvalId: null,
      at: t.updatedAt ?? t._creationTime,
    });
  }
  return items;
};

/**
 * Whether a `needs_approval` task is still the user's move: it has a pending
 * approval, or it pre-dates approval rows (none at all). A task whose
 * approvals are all decided is waiting on the worker to resume it, not on
 * the user (live test 4: a rejected change stayed in Needs you ~10 min).
 */
export async function taskAwaitsUserApproval(ctx: QueryCtx, taskId: Id<"tasks">): Promise<boolean> {
  const rows = await ctx.db
    .query("approvals")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .take(APPROVAL_LIMIT);
  return rows.length === 0 || rows.some((r) => r.status === "pending");
}

/** Tasks parked in `needs_approval` that still wait on the user (see
 *  taskAwaitsUserApproval); deduped against approvals below. */
const tasksAwaitingApproval: NeedsYouSource = async ({ ctx, visible, agentRole }) => {
  const rows = await ctx.db
    .query("tasks")
    .withIndex("by_status", (q) => q.eq("status", "needs_approval"))
    .order("desc")
    .take(TASK_STATUS_LIMIT);
  const items: NeedsYouItem[] = [];
  for (const t of rows) {
    const project = visible.get(t.projectId as string);
    if (!project) continue;
    if (!(await taskAwaitsUserApproval(ctx, t._id))) continue;
    items.push({
      key: `task:${t._id}`,
      kind: "review",
      title: `Review ${t.title}`,
      agentRole: await agentRole(t.assignedAgentIds?.[0]),
      note: "draft ready",
      projectId: t.projectId,
      projectName: project.name,
      taskId: t._id,
      approvalId: null,
      at: t.updatedAt ?? t._creationTime,
    });
  }
  return items;
};

const PUSH_LIMIT = 100;

/**
 * Committed task branches waiting on the user's Push click (plan 019
 * `taskPushes`): `ready` rows (held or not) and pushes that failed. A
 * `requested`/`pushing` row is already in the worker's hands.
 */
const pendingPushes: NeedsYouSource = async ({ ctx, visible }) => {
  const items: NeedsYouItem[] = [];
  for (const status of ["ready", "failed"] as const) {
    const rows = await ctx.db
      .query("taskPushes")
      .withIndex("by_status_and_requested", (q) => q.eq("status", status))
      .order("desc")
      .take(PUSH_LIMIT);
    for (const p of rows) {
      const project = visible.get(p.projectId as string);
      if (!project) continue;
      const task = await ctx.db.get(p.taskId);
      // A finished-then-rejected/abandoned task no longer asks for a push.
      if (task?.status === "rejected") continue;
      items.push({
        key: `push:${p._id}`,
        kind: "push",
        title: `Push ${task?.title ?? p.branchName}`,
        agentRole: null,
        note: status === "failed" ? "push failed" : p.heldAt ? "on hold" : `${p.filesChanged} file${p.filesChanged === 1 ? "" : "s"} ready`,
        projectId: p.projectId,
        projectName: project.name,
        taskId: p.taskId,
        approvalId: null,
        at: p.updatedAt ?? p.createdAt,
      });
    }
  }
  return items;
};

const NOTIFICATION_LIMIT = 100;

/**
 * Stored PR notifications (post-push feedback loop): ready to merge, or a
 * CI failure / review / conflict Fhara will not fix itself. They resolve
 * themselves when the PR or task state changes (prFeedback.syncPrNotifications).
 */
const prNotifications: NeedsYouSource = async ({ ctx, visible }) => {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_status_and_updated", (q) => q.eq("status", "open"))
    .order("desc")
    .take(NOTIFICATION_LIMIT);
  const items: NeedsYouItem[] = [];
  for (const n of rows) {
    const project = visible.get(n.projectId as string);
    if (!project) continue;
    items.push({
      key: `notification:${n._id}`,
      kind: "pr",
      title: n.title,
      agentRole: null,
      note: n.detail ? truncate(n.detail, 60) : null,
      projectId: n.projectId,
      projectName: project.name,
      taskId: n.taskId,
      approvalId: null,
      at: n.updatedAt,
    });
  }
  return items;
};

/**
 * Ordered sources. Add a new kind of "needs you" by appending one function
 * here; a "review" item whose task is already covered by an earlier source
 * is dropped.
 */
/** Options reviews (show_options) waiting for the user's pick. */
const pendingOptionReviews: NeedsYouSource = async ({ ctx, visible, agentRole }) => {
  const rows = await ctx.db
    .query("optionReviews")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(APPROVAL_LIMIT);
  const items: NeedsYouItem[] = [];
  for (const r of rows) {
    const project = visible.get(r.projectId as string);
    if (!project) continue;
    const task = await ctx.db.get(r.taskId);
    if (task && TERMINAL.has(task.status)) continue;
    items.push({
      key: `options:${r._id}`,
      kind: "options",
      title: truncate(`Pick: ${r.title}`, 90),
      agentRole: (await agentRole(r.agentId)) ?? r.role,
      note: "options",
      projectId: r.projectId,
      projectName: project.name,
      taskId: r.taskId,
      approvalId: null,
      at: r.createdAt,
    });
  }
  return items;
};

export const NEEDS_YOU_SOURCES: NeedsYouSource[] = [
  pendingApprovals,
  pendingOptionReviews,
  pendingPushes,
  prNotifications,
  openQuestions,
  tasksAwaitingApproval,
];

/**
 * Every item waiting on the user across `visible` projects, newest first
 * (the shared definition above). Also read by overview.get and inbox.list
 * so their counts match the sidebar.
 */
export async function collectNeedsYou(
  ctx: QueryCtx,
  visible: Map<string, Doc<"projects">>,
  limit = NEEDS_YOU_LIMIT
): Promise<{ items: NeedsYouItem[]; total: number }> {
  const roleCache = new Map<string, string | null>();
  const agentRole = async (id: Id<"agents"> | undefined | null) => {
    if (!id) return null;
    const key = id as string;
    if (!roleCache.has(key)) roleCache.set(key, (await ctx.db.get(id))?.role ?? null);
    return roleCache.get(key) ?? null;
  };
  const items: NeedsYouItem[] = [];
  const coveredTasks = new Set<string>();
  for (const source of NEEDS_YOU_SOURCES) {
    const batch = await source({ ctx, visible, agentRole });
    const fresh = batch.filter((item) => !(item.kind === "review" && item.taskId && coveredTasks.has(item.taskId as string)));
    for (const item of fresh) if (item.taskId) coveredTasks.add(item.taskId as string);
    items.push(...fresh);
  }
  items.sort((a, b) => b.at - a.at);
  return { items: items.slice(0, limit), total: items.length };
}

/**
 * "Needs you" (sidebar, Overview). With `projectId`: the same items for
 * that project only (the chat header bell).
 */
export const needsYou = query({
  args: { projectId: v.optional(v.id("projects")) },
  handler: async (ctx, args) => {
    const projects = await visibleProjects(ctx);
    const visible = new Map(
      projects.filter((p) => !args.projectId || p._id === args.projectId).map((p) => [p._id as string, p])
    );
    return await collectNeedsYou(ctx, visible);
  },
});

// ─── Decisions tray (chat composer dock) ──────────────────────────────────

const TRAY_QUEUE_LIMIT = 50;

/**
 * One thread's "Needs you" for the chat's "Decision needed" tray: the pending
 * approvals of the tasks this thread started (index by_task, never the
 * unfiltered pending scan), the thread's tasks waiting on an answer
 * (questions and escalations), and whether queued work has a live worker to
 * pick it up. Option prompts come from the thread's own timeline, so a thread
 * never asks about another thread's work.
 */
export const decisionsForThread = query({
  args: { projectId: v.id("projects"), conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const viewerId = await getViewerId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!canViewProject(viewerId, project)) return null;
    const roleCache = new Map<string, string | null>();
    const agentRole = async (id: Id<"agents"> | undefined | null) => {
      if (!id) return null;
      const key = id as string;
      if (!roleCache.has(key)) roleCache.set(key, (await ctx.db.get(id))?.role ?? null);
      return roleCache.get(key) ?? null;
    };
    const tasks = (await threadTaskRows(ctx, args.conversationId)).filter(
      (task) => task.projectId === args.projectId
    );
    const taskCache = new Map<string, Doc<"tasks"> | null>();
    for (const task of tasks) taskCache.set(task._id as string, task);
    const taskOf = async (id: Id<"tasks">) => {
      const key = id as string;
      if (!taskCache.has(key)) taskCache.set(key, await ctx.db.get(id));
      return taskCache.get(key) ?? null;
    };

    const approvals: any[] = [];
    for (const task of tasks) {
      const rows = await ctx.db
        .query("approvals")
        .withIndex("by_task", (q) => q.eq("taskId", task._id))
        .collect();
      for (const a of rows) {
        if (a.status !== "pending") continue;
        const owner = await taskOf(a.taskId);
        if (owner && TERMINAL.has(owner.status)) continue;
        approvals.push({
          _id: a._id,
          _creationTime: a._creationTime,
          kind: a.kind,
          summary: a.summary,
          status: a.status,
          taskId: a.taskId,
          payload: a.payload,
          offerAlways: a.offerAlways === true,
          subtaskKey: a.subtaskKey ?? null,
          requestedByAgentId: a.requestedByAgentId ?? null,
          agentRole: await agentRole(a.requestedByAgentId ?? a.principalAgentId),
          taskTitle: owner?.title ?? null,
          conversationId: owner?.conversationId ?? null,
        });
      }
    }
    approvals.sort((a, b) => a._creationTime - b._creationTime);

    const questions: any[] = [];
    for (const t of tasks) {
      if (t.status !== "waiting_input") continue;
      if (!isAwaitingUserAnswer(t)) continue;
      questions.push({
        taskId: t._id,
        title: t.title,
        question: t.pendingQuestion?.trim() || null,
        options: t.pendingOptions ?? [],
        agentRole: await agentRole(t.assignedAgentIds?.[0]),
        conversationId: t.conversationId ?? null,
        at: t.updatedAt ?? t._creationTime,
      });
    }
    questions.sort((a, b) => a.at - b.at);

    // Pickup line: queued work and no worker heartbeat inside WORKER_FRESH_MS.
    const now = Date.now();
    const queuedTasks = (
      await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", "queued"))
        .take(TRAY_QUEUE_LIMIT)
    ).filter((t) => t.projectId === args.projectId).length;
    // Worker-queue messages only: chat messages are answered by the chat
    // action (replyStatus), never by a worker, so legacy chat rows still
    // parked as queueStatus "pending" must not count here.
    const pendingMessages = (
      await ctx.db
        .query("messages")
        .withIndex("by_queue", (q) => q.eq("queueStatus", "pending").eq("projectId", args.projectId))
        .take(TRAY_QUEUE_LIMIT)
    ).filter((m) => !isChatUserMessage(m)).length;
    const liveWorkers = await ctx.db
      .query("workers")
      .withIndex("by_status_and_heartbeat", (q) => q.eq("status", "online").gte("lastHeartbeatAt", now - WORKER_FRESH_MS))
      .take(1);

    return {
      approvals,
      questions,
      pickup: { workerOnline: liveWorkers.length > 0, queuedTasks, pendingMessages },
    };
  },
});

// ─── Project badges ────────────────────────────────────────────────────────

/**
 * Per visible project: tasks in flight, and its share of "Needs you" (the
 * shared definition, so a project badge never disagrees with the sidebar).
 */
export const projectCounts = query({
  args: {},
  handler: async (ctx) => {
    const projects = await visibleProjects(ctx);
    const visible = new Set(projects.map((p) => p._id as string));
    const counts: Record<string, { open: number; needsYou: number }> = {};
    const bump = (projectId: string, field: "open" | "needsYou") => {
      if (!visible.has(projectId)) return;
      counts[projectId] ??= { open: 0, needsYou: 0 };
      counts[projectId][field] += 1;
    };
    for (const status of ["queued", "running", "needs_approval", "waiting_input"] as const) {
      const rows = await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(500);
      for (const t of rows) bump(t.projectId as string, "open");
    }
    const { items } = await collectNeedsYou(ctx, new Map(projects.map((p) => [p._id as string, p])), Number.POSITIVE_INFINITY);
    for (const item of items) bump(item.projectId as string, "needsYou");
    return counts;
  },
});

// ─── Team live status ──────────────────────────────────────────────────────

export type TeamStatusWord =
  | "needs_you"
  | "waiting_on_you"
  | "reviewing"
  | "testing"
  | "working"
  | "queued"
  | "elsewhere"
  | "idle";

export type TeamStatusEntry = {
  status: TeamStatusWord;
  taskId: Id<"tasks"> | null;
  taskTitle: string | null;
  /** Project the agent is busy in when `status` is "elsewhere". */
  projectName: string | null;
  subtaskKey: string | null;
};

const RANK: Record<TeamStatusWord, number> = {
  needs_you: 7,
  waiting_on_you: 6,
  reviewing: 5,
  testing: 5,
  working: 4,
  queued: 3,
  elsewhere: 2,
  idle: 0,
};

/** Status word for a running execution, from its subtask kind/capability. */
export function runningWord(kind: string | undefined, capability: string, subtaskKey?: string): TeamStatusWord {
  const hint = `${kind ?? ""} ${capability} ${subtaskKey ?? ""}`.toLowerCase();
  if (kind === "review" || kind === "audit" || /\breview/.test(hint)) return "reviewing";
  if (kind === "qa" || /\b(qa|test)/.test(hint)) return "testing";
  return "working";
}

/**
 * Live status of every agent, derived from executions, subtasks, approvals
 * and open questions — never the persisted (stale) `agents.status`. Agents
 * with nothing in flight are absent (= idle). With `projectId`, work in other
 * projects shows as "elsewhere"; without it, every project the viewer can see
 * counts (the sidebar and the agent panel outside a project read this view).
 */
export const teamStatus = query({
  args: { projectId: v.optional(v.id("projects")) },
  handler: async (ctx, args) => {
    const scoped = args.projectId ?? null;
    let inScope: (projectId: Id<"projects">) => boolean;
    if (scoped) {
      await assertProjectAccess(ctx, scoped);
      inScope = (id) => (id as string) === (scoped as string);
    } else {
      const visible = new Set((await visibleProjects(ctx)).map((p) => p._id as string));
      inScope = (id) => visible.has(id as string);
    }
    const out = new Map<string, TeamStatusEntry>();
    const set = (agentId: string, entry: TeamStatusEntry) => {
      const prev = out.get(agentId);
      if (!prev || RANK[entry.status] > RANK[prev.status]) out.set(agentId, entry);
    };
    const taskCache = new Map<string, Doc<"tasks"> | null>();
    const getTask = async (id: Id<"tasks">) => {
      if (!taskCache.has(id as string)) taskCache.set(id as string, await ctx.db.get(id));
      return taskCache.get(id as string) ?? null;
    };
    const viewerId = await getViewerId(ctx);
    const projectNames = new Map<string, string | null>();
    const projectName = async (id: Id<"projects">) => {
      if (!projectNames.has(id as string)) {
        const p = await ctx.db.get(id);
        // Another owner's project is never named (core H5).
        projectNames.set(id as string, p && canViewProject(viewerId, p) ? p.name : null);
      }
      return projectNames.get(id as string) ?? null;
    };

    for (const status of ["running", "waiting_approval", "queued"] as const) {
      const rows = await ctx.db
        .query("executions")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(EXECUTION_LIMIT);
      for (const exec of rows) {
        if (!exec.agentId) continue;
        const task = await getTask(exec.taskId);
        if (!task || TERMINAL.has(task.status)) continue;
        const base = {
          taskId: task._id,
          taskTitle: task.title,
          projectName: null,
          subtaskKey: exec.subtaskKey ?? null,
        };
        if (!inScope(task.projectId)) {
          // Global view: a project the viewer can't see is not shown at all.
          if (scoped) set(exec.agentId as string, { ...base, status: "elsewhere", projectName: await projectName(task.projectId) });
          continue;
        }
        if (status === "waiting_approval") {
          set(exec.agentId as string, { ...base, status: "waiting_on_you" });
        } else if (status === "queued") {
          set(exec.agentId as string, { ...base, status: "queued" });
        } else {
          const subtask = exec.subtaskId ? await ctx.db.get(exec.subtaskId) : null;
          set(exec.agentId as string, { ...base, status: runningWord(subtask?.kind, exec.capability, exec.subtaskKey) });
        }
      }
    }

    const approvals = scoped
      ? await ctx.db
          .query("approvals")
          .withIndex("by_project", (q) => q.eq("projectId", scoped))
          .order("desc")
          .take(APPROVAL_LIMIT)
      : await ctx.db
          .query("approvals")
          .withIndex("by_status", (q) => q.eq("status", "pending"))
          .order("desc")
          .take(APPROVAL_LIMIT);
    for (const a of approvals) {
      if (a.status !== "pending" || !inScope(a.projectId)) continue;
      const agentId = a.requestedByAgentId ?? a.principalAgentId;
      if (!agentId) continue;
      const task = await getTask(a.taskId);
      set(agentId as string, {
        status: "waiting_on_you",
        taskId: a.taskId,
        taskTitle: task?.title ?? null,
        projectName: null,
        subtaskKey: a.subtaskKey ?? null,
      });
    }

    const waiting = await ctx.db
      .query("tasks")
      .withIndex("by_status", (q) => q.eq("status", "waiting_input"))
      .order("desc")
      .take(TASK_STATUS_LIMIT);
    for (const t of waiting) {
      if (!inScope(t.projectId)) continue;
      if (!isAwaitingUserAnswer(t)) continue;
      for (const agentId of t.assignedAgentIds ?? []) {
        set(agentId as string, { status: "needs_you", taskId: t._id, taskTitle: t.title, projectName: null, subtaskKey: null });
      }
    }

    return Object.fromEntries(out);
  },
});

// ─── Usage meter ───────────────────────────────────────────────────────────

/** Weekly budget in tokens from the deployment env; null = not configured. */
function weeklyBudget(): number | null {
  const raw = Number(cenvRaw("MOAGENT_WEEKLY_TOKEN_BUDGET"));
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
}

/**
 * Token usage since `since` (the client's last weekly reset, computed in the
 * user's own timezone) plus live worker slots. Clamped to the last 8 days so
 * a bogus cursor can never scan the whole table.
 */
export const usage = query({
  args: { since: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const since = Math.min(now, Math.max(args.since, now - 8 * DAY_MS));
    const visible = new Set((await visibleProjects(ctx)).map((p) => p._id as string));
    const rows = await ctx.db
      .query("tokenUsage")
      .withIndex("by_created_at", (q) => q.gte("createdAt", since))
      .take(USAGE_ROW_LIMIT);
    let inputTokens = 0;
    let outputTokens = 0;
    const byModel = new Map<string, { tokens: number; providerId?: Id<"llmProviders"> }>();
    for (const row of rows) {
      if (!visible.has(row.projectId as string)) continue;
      inputTokens += row.inputTokens;
      outputTokens += row.outputTokens;
      const entry = byModel.get(row.model) ?? { tokens: 0, providerId: row.providerId };
      entry.tokens += row.inputTokens + row.outputTokens;
      byModel.set(row.model, entry);
    }
    let topModel: string | null = null;
    let topProviderId: Id<"llmProviders"> | undefined;
    let best = -1;
    for (const [model, entry] of byModel) {
      if (entry.tokens > best) {
        best = entry.tokens;
        topModel = model;
        topProviderId = entry.providerId;
      }
    }
    let providerName: string | null = null;
    let providerKind: string | null = null;
    const provider = topProviderId
      ? await ctx.db.get(topProviderId)
      : (await ctx.db.query("llmProviders").take(50))
          .filter((p) => p.isEnabled !== false)
          .sort((a, b) => a.priority - b.priority)[0];
    if (provider) {
      providerName = provider.name;
      providerKind = provider.provider;
      topModel ??= provider.model || null;
    }

    const workers = await ctx.db
      .query("workers")
      .withIndex("by_status_and_heartbeat", (q) =>
        q.eq("status", "online").gte("lastHeartbeatAt", now - WORKER_FRESH_MS)
      )
      .take(WORKER_LIMIT);
    const slots = workers.reduce(
      (acc, w) => ({ total: acc.total + Math.max(0, w.capacity), busy: acc.busy + Math.max(0, w.activeTasks) }),
      { total: 0, busy: 0 }
    );

    return {
      since,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      truncated: rows.length >= USAGE_ROW_LIMIT,
      budget: weeklyBudget(),
      topModel,
      providerName,
      providerKind,
      slots: { busy: Math.min(slots.busy, slots.total || slots.busy), total: slots.total, workers: workers.length },
    };
  },
});

function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
